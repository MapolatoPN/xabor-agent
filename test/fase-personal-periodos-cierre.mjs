import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import puppeteer from 'puppeteer';
import { pool, actualizarModulosNegocioSuperadmin } from '../src/services/database.js';
import * as P from '../src/services/personalService.js';
import * as C from '../src/services/checadorService.js';
import { crearTokenSesion } from '../src/services/session.js';
import { arrancarServidor } from './lib-servidor.mjs';
const db=new URL(process.env.DATABASE_URL||'postgresql://x@nadie/no');
if(!['localhost','127.0.0.1','::1'].includes(db.hostname)||!db.pathname.startsWith('/test_'))throw Error('Requiere base local test_*');
pool.options.connectionTimeoutMillis=5000;
const uno=async(sql,p)=>(await pool.query(sql,p)).rows[0];
let pasadas=0,fallidas=0,server,browser;
async function t(nombre,fn){try{await fn();pasadas++;console.log('OK '+nombre);}catch(e){fallidas++;console.error('FALLO '+nombre+' '+e.stack);}}
const nid=randomUUID(),uid=randomUUID(),staff=randomUUID(),sup=randomUUID(),suc=randomUUID(),slug='periodos-'+randomUUID().slice(0,8);
await pool.query('INSERT INTO negocios(id,nombre,slug) VALUES($1,$2,$2)',[nid,slug]);
for(const [id,nombre] of [[uid,'Admin'],[staff,'Operador'],[sup,'Superadmin']])await pool.query('INSERT INTO usuarios(id,negocio_id,nombre,email,password_hash) VALUES($1,$2,$3,$4,\'x\')',[id,nid,nombre,slug+id+'@test.local']);
await pool.query("INSERT INTO usuario_negocios(usuario_id,negocio_id,rol) VALUES($1,$3,'admin'),($2,$3,'staff')",[uid,staff,nid]);
await pool.query('INSERT INTO administradores_plataforma(usuario_id,activo) VALUES($1,true)',[sup]);
await actualizarModulosNegocioSuperadmin(nid,{personal:'activo'},sup);
await pool.query("INSERT INTO sucursales(id,negocio_id,nombre) VALUES($1,$2,'Sucursal de prueba')",[suc,nid]);
const crear=async(numero,fecha='2026-01-01')=>{
 const e=await P.crearEmpleado(nid,{numero,nombre:numero===1?'Ana Periodos':'Beto Periodos',sucursal_id:suc,fecha_ingreso:fecha},{actorId:uid});
 await P.asignarJornada(nid,e.id,{tipo:'diurna',vigente_desde:fecha,dias:[1,2,3,4,5,6].map(dia=>({dia,entrada:'08:00',salida:'16:00'}))},{actorId:uid});return e;
};
const e=await crear(1),b=await crear(2,'2026-12-01');
const {pin}=await P.asignarPin(nid,e.id,{actorId:uid});
const tablet=await C.crearDispositivo(nid,{nombre:'Tablet',sucursal_id:suc},{actorId:uid});
const {token}=await C.vincularDispositivo(tablet.codigo);
const cookie=id=>'xabor_sesion='+encodeURIComponent(crearTokenSesion({usuarioId:id,negocioId:nid,rol:id===staff?'staff':'admin'}));
const A='/api/personal/ausencias',V='/api/personal/vacaciones',H='/api/personal/checador';
let permiso,vacaciones,pase,pendiente,cerrada,snapshot;
try{
 server=await arrancarServidor({PORT:'4794'},{timeoutMs:30000});
 const api=async(path,body,actor=uid)=>{
  const r=await fetch(server.base+path,{method:body?'POST':'GET',headers:{'Content-Type':'application/json',...(actor==='tablet'?{Authorization:'Bearer '+token}:{Cookie:cookie(actor)})},body:body?JSON.stringify(body):undefined});
  const texto=await r.text();let datos;try{datos=JSON.parse(texto);}catch{datos=texto;}return {status:r.status,datos,texto};
 };
 const semana=async()=>(await api(H+'/horas?semana=2026-11-02')).datos;
 const solicitud=(extra={})=>({clave:randomUUID(),empleado_id:e.id,categoria:'permiso',desde:'2026-11-02',hasta:'2026-11-04',motivo:'Permiso acordado',...extra});
 const resolver=async(a,accion,motivo='Revisión del administrador')=>api(A+'/'+a.id+'/resolver',{accion,motivo,base:a.version});
 await t('1. tablet solicita para sí misma y no puede aprobar ni elegir otro empleado',async()=>{
  pase=(await api('/api/checador/identificar',{pin},'tablet')).datos.pase;
  const r=await api('/api/checador/ausencias',{...solicitud({empleado_id:b.id,aprobar:true}),pase},'tablet');
  assert.equal(r.status,201);permiso=r.datos.solicitud;assert.equal(permiso.empleado_id,e.id);assert.equal(permiso.estado,'pendiente');
  assert.equal((await api(A+'/'+permiso.id+'/resolver',{accion:'aprobada',motivo:'No autorizado',base:null},staff)).status,403);
 });
 await t('2. el administrador aprueba el periodo completo con días de trabajo',async()=>{
  const r=await resolver(permiso,'aprobada');assert.equal(r.status,201);permiso=r.datos.solicitud;
  assert.deepEqual(permiso.dias,['2026-11-02','2026-11-03','2026-11-04']);
  const h=await semana(),ana=h.empleados.find(x=>x.id===e.id);
  assert.equal(ana.totales.justificadas,3);assert.equal(ana.dias[0].ausencia.categoria,'permiso');assert.equal(ana.totales.trabajado,0);
  assert.equal((await api(H+'/ajustes-dia',{empleado_id:e.id,fecha:'2026-11-02',tipo:'falta',justificada:false,motivo:'Intento de quitar solo un día',base:null})).datos.codigo,'AUSENCIA_APROBADA');
 });
 await t('3. un fin de semana de descanso y fechas imposibles no crean solicitudes',async()=>{
  assert.equal((await api(A,solicitud({desde:'2026-11-08',hasta:'2026-11-08'}))).datos.codigo,'SIN_DIAS_LABORALES');
  for(const desde of ['2026-99-99','2026-02-30','texto'])assert.equal((await api(A,solicitud({desde}))).status,400);
 });
 await t('4. registrar y aprobar es atómico y no duplica una operación',async()=>{
  const datos=solicitud({desde:'2026-11-05',hasta:'2026-11-07',categoria:'vacaciones',aprobar:true});
  const sinSaldo=await api(A,datos);assert.equal(sinSaldo.datos.codigo,'SALDO_INSUFICIENTE');
  assert.equal(Number((await uno('SELECT count(*) FROM xecador_ausencias WHERE negocio_id=$1 AND clave=$2',[nid,datos.clave])).count),0);
  const m=await api(V+'/movimientos',{clave:randomUUID(),empleado_id:e.id,anio:2026,dias:10,motivo:'Días disponibles capturados'});assert.equal(m.status,201);
  const a=await api(A,datos),reintento=await api(A,datos);assert.equal(a.status,201);assert.equal(reintento.status,200);
  vacaciones=a.datos.solicitud;assert.equal(vacaciones.id,reintento.datos.solicitud.id);
  assert.equal((await api(V+'/saldo?empleado_id='+e.id+'&anio=2026')).datos.disponibles,7);
 });
 await t('5. periodos superpuestos se rechazan y las versiones evitan pisar decisiones',async()=>{
  const s=(await api(A,solicitud({desde:'2026-11-03',hasta:'2026-11-03'}))).datos.solicitud;
  assert.equal((await resolver(s,'aprobada')).datos.codigo,'PERIODO_OCUPADO');
  assert.equal((await resolver(s,'rechazada')).status,201);
  assert.equal((await resolver(s,'aprobada')).datos.codigo,'SOLICITUD_CAMBIO');
 });
 await t('6. los cruces de año reservan por año sin descontar festivos ni descanso',async()=>{
  const datos=solicitud({desde:'2026-12-31',hasta:'2027-01-03',categoria:'vacaciones',aprobar:true});
  assert.equal((await api(A,datos)).datos.codigo,'SALDO_INSUFICIENTE');
  await api(V+'/movimientos',{clave:randomUUID(),empleado_id:e.id,anio:2027,dias:1,motivo:'Día disponible de 2027'});
  const r=await api(A,datos);assert.equal(r.status,201);assert.deepEqual(r.datos.solicitud.dias,['2026-12-31','2027-01-02']);
  assert.equal((await api(V+'/saldo?empleado_id='+e.id+'&anio=2027')).datos.disponibles,0);
 });
 await t('7. dos aprobaciones simultáneas no pueden consumir dos veces el mismo saldo',async()=>{
  await api(V+'/movimientos',{clave:randomUUID(),empleado_id:b.id,anio:2026,dias:2,motivo:'Saldo de prueba'});
  const x=(await api(A,solicitud({empleado_id:b.id,desde:'2026-12-07',hasta:'2026-12-08',categoria:'vacaciones'}))).datos.solicitud;
  const y=(await api(A,solicitud({empleado_id:b.id,desde:'2026-12-09',hasta:'2026-12-10',categoria:'vacaciones'}))).datos.solicitud;
  const rs=await Promise.all([resolver(x,'aprobada'),resolver(y,'aprobada')]);assert.deepEqual(rs.map(r=>r.status).sort(),[201,409]);
  const ganadora=rs.find(r=>r.status===201).datos.solicitud;
  assert.equal((await api(V+'/saldo?empleado_id='+b.id+'&anio=2026')).datos.disponibles,0);
  assert.equal((await resolver(ganadora,'cancelada','Vacaciones canceladas')).status,201);
  assert.equal((await api(V+'/saldo?empleado_id='+b.id+'&anio=2026')).datos.disponibles,2);
 });
 await t('8. una solicitud pendiente bloquea el cierre hasta resolverla',async()=>{
  pendiente=(await api(A,solicitud({desde:'2026-11-06',hasta:'2026-11-06'}))).datos.solicitud;
  const h=await semana();assert(h.cierre.bloqueos.some(x=>x.texto.includes('solicitudes')));
  const r=await api(H+'/cierres',{clave:randomUUID(),semana:h.semana.lunes,accion:'cerrada',base:h.cierre.base,huella:h.cierre.huella,motivo:'Revisión semanal',aceptar_sin_respuesta:true});assert.equal(r.datos.codigo,'CIERRE_CON_PENDIENTES');
  await resolver(pendiente,'rechazada');
 });
 await t('9. cerrar sin respuesta necesita confirmación y conserva una copia del reporte',async()=>{
  const h=await semana();assert.deepEqual(h.cierre.bloqueos,[]);
  const datos={clave:randomUUID(),semana:h.semana.lunes,accion:'cerrada',base:h.cierre.base,huella:h.cierre.huella,motivo:'Revisión completa; respuestas pendientes'};
  assert.equal((await api(H+'/cierres',datos)).datos.codigo,'RESPUESTAS_PENDIENTES');
  const r=await api(H+'/cierres',{...datos,aceptar_sin_respuesta:true});assert.equal(r.status,200);cerrada=r.datos.reporte.cierre;assert.equal(cerrada.estado,'cerrada');
  const repetida=await api(H+'/cierres',{...datos,aceptar_sin_respuesta:true});assert.equal(repetida.status,200);assert.equal(repetida.datos.reporte.cierre.base,cerrada.base);
  const copia=await api(H+'/cierres/'+cerrada.base+'.csv');assert.equal(copia.status,200);snapshot=copia.texto;assert.match(snapshot,/Cerrada/);assert.match(snapshot,/Vacaciones aprobadas/);assert.match(snapshot,/Sin respuesta del empleado/);
 });
 await t('10. una aceptación posterior mantiene el cierre; una corrección lo deja para revisar',async()=>{
  const w=(await api('/api/checador/semana',{pase,semana:'2026-11-02'},'tablet')).datos;
  assert.equal((await api('/api/checador/semana/responder',{pase,semana:'2026-11-02',huella:w.empleado.huella,decision:'aceptada',comentario:'=1+1'},'tablet')).status,201);
  assert.equal((await semana()).cierre.estado,'cerrada');
  const vigente=await api(H+'/horas.csv?semana=2026-11-02');assert.match(vigente.texto,/Aceptada por el empleado/);assert.match(vigente.texto,/'=1\+1/);
  const c=await api(H+'/correcciones',{accion:'agregar',empleado_id:e.id,tipo:'entrada',hora:'2026-11-02T08:00',motivo:'Checada que faltaba'});assert.equal(c.status,201);
  assert.equal((await api(H+'/correcciones',{accion:'agregar',empleado_id:e.id,tipo:'salida',hora:'2026-11-02T16:00',motivo:'Salida que faltaba'})).status,201);
  const cambiada=await semana();assert.equal(cambiada.cierre.estado,'requiere_revision');assert(cambiada.cierre.bloqueos.length>0);
  const persona=cambiada.empleados.find(x=>x.id===e.id);assert.equal(persona.totales.incompletos,0);assert(persona.avisos.includes('asistencia_en_ausencia'));
  assert(cambiada.cierre.bloqueos.some(b=>b.texto.includes('ausencia aprobada')));
  assert.equal((await api('/api/checador/semana/responder',{pase,semana:'2026-11-02',huella:persona.huella,decision:'aceptada'},'tablet')).datos.codigo,'SEMANA_PENDIENTE');
  assert.equal((await api(H+'/cierres/'+cerrada.base+'.csv')).texto,snapshot,'la copia aprobada no se reescribe');
 });
 await t('11. reabrir conserva el motivo y dos administradores no pisan un cierre',async()=>{
  const h=await semana(),datos={clave:randomUUID(),semana:h.semana.lunes,accion:'reabierta',base:h.cierre.base,huella:h.cierre.huella,motivo:'Revisar la checada agregada'};
  const rs=await Promise.all([api(H+'/cierres',datos),api(H+'/cierres',{...datos,clave:randomUUID()})]);assert.deepEqual(rs.map(r=>r.status).sort(),[200,409]);
  const abierta=await semana();assert.equal(abierta.cierre.estado,'abierta');assert.equal(abierta.cierre.historial.length,2);
 });
 await t('12. el empleado solo puede cancelar su propia solicitud pendiente',async()=>{
  const r=await api('/api/checador/ausencias',{...solicitud({desde:'2026-12-14',hasta:'2026-12-14'}),pase},'tablet');assert.equal(r.status,201);
  const a=r.datos.solicitud;
  const c=await api('/api/checador/ausencias/'+a.id+'/cancelar',{pase,base:a.version,motivo:'Ya no necesito el permiso'},'tablet');assert.equal(c.status,201);assert.equal(c.datos.solicitud.estado,'cancelada');
  assert.equal((await api('/api/checador/ausencias/'+vacaciones.id+'/cancelar',{pase,base:vacaciones.version,motivo:'Intento de cancelar aprobada'},'tablet')).status,403);
 });
 await t('13. la historia no se borra y las operaciones son privadas y del negocio',async()=>{
  for(const tabla of ['xecador_ausencias','xecador_ausencia_decisiones','xecador_vacaciones_movimientos','xecador_cierres_personal'])await assert.rejects(pool.query('DELETE FROM '+tabla+' WHERE negocio_id=$1',[nid]));
  assert.equal((await api(V+'/saldo?empleado_id='+randomUUID()+'&anio=2026')).status,404);
  assert.equal((await api(H+'/cierres/'+cerrada.base+'.csv',null,staff)).status,403);
  const r=await fetch(server.base+A);assert.equal(r.status,401);
  const listado=await api('/api/checador/ausencias/listar',{pase},'tablet');assert(listado.datos.solicitudes.every(x=>x.empleado_id===e.id));
 });
 browser=await puppeteer.launch({headless:true,args:['--no-sandbox']});
 const capturas=resolve(process.env.XECADOR_CAPTURAS||'informes/personal-periodos');mkdirSync(capturas,{recursive:true});
 const page=await browser.newPage(),errores=[];page.on('pageerror',e=>errores.push(e.message));
 await page.setCookie({name:'xabor_sesion',value:cookie(uid).split('=')[1],url:server.base});
 await page.setViewport({width:390,height:844});
 await page.goto(server.base+'/personal',{waitUntil:'networkidle0'});
 await page.waitForFunction(()=>!!window.XaborPersonalOperacion);
 await t('14. registrar un periodo desde el celular y mostrar textos sin ejecutar HTML',async()=>{
  await page.click('#tab-ausencias');await page.click('#au-nueva');await page.waitForSelector('#op-periodo[open]');
  // Desde el 1-dic-2026 la incapacidad tiene su propio botón (con certificado): aquí, permiso.
  await page.select('#op-empleado',e.id);await page.select('#op-categoria','permiso');
  await page.$eval('#op-desde',e=>e.value='2026-12-21');await page.$eval('#op-hasta',e=>e.value='2026-12-23');
  await page.type('#op-motivo','Reposo <img src=x onerror="window.__xss=1">');await page.click('#op-periodo-guardar');
  await page.waitForFunction(()=>!document.getElementById('op-periodo').open);
  await page.waitForFunction(()=>document.getElementById('au-lista').textContent.includes('Reposo'));
  assert.equal(await page.evaluate(()=>window.__xss),undefined);assert.equal(await page.$$eval('#au-lista img',e=>e.length),0);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await page.screenshot({path:resolve(capturas,'ausencias-390.png'),fullPage:true});
 });
 await t('15. el administrador captura días disponibles desde la misma pantalla',async()=>{
  await page.click('#au-vacaciones');await page.waitForSelector('#op-saldo[open]');await page.select('#op-saldo-empleado',e.id);
  await page.$eval('#op-saldo-anio',e=>{e.value='2028';e.dispatchEvent(new Event('change'));});
  await page.waitForFunction(()=>document.getElementById('op-saldo-resumen').textContent.includes('0 días disponibles'));
  await page.type('#op-saldo-dias','5');await page.type('#op-saldo-motivo','Días disponibles acordados para 2028');await page.click('#op-saldo-guardar');
  await page.waitForFunction(()=>document.getElementById('op-saldo-resumen').textContent.includes('5 días disponibles'));
  await page.screenshot({path:resolve(capturas,'saldo-vacaciones.png')});await page.click('[data-cerrar="op-saldo"]');
 });
 await t('16. revisar y cerrar desde la UI exige confirmar las respuestas pendientes',async()=>{
  await page.click('#tab-checador');await page.waitForFunction(()=>!!HORAS_REPORTE);
  await page.evaluate(()=>{HS_LUNES='2026-11-09';return cargarHoras();});
  await page.waitForFunction(()=>document.getElementById('hs-cierre').textContent.includes('Semana abierta'));
  await page.evaluate(()=>[...document.querySelectorAll('#hs-cierre button')].find(b=>b.textContent==='Cerrar semana').click());
  await page.waitForSelector('#op-cierre[open]');await page.click('#op-cierre-guardar');
  await page.waitForFunction(()=>document.getElementById('op-cierre-error').textContent.includes('respuesta'));
  await page.click('#op-cierre-excepcion');await page.click('#op-cierre-guardar');
  await page.waitForFunction(()=>!document.getElementById('op-cierre').open);
  await page.waitForFunction(()=>document.getElementById('hs-cierre').textContent.includes('Semana cerrada'));
  await page.$eval('#hs-cierre',e=>e.scrollIntoView({block:'center'}));assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await page.screenshot({path:resolve(capturas,'cierre-semana-390.png')});
  await page.setViewport({width:1280,height:1000});await page.$eval('#ch-horas-bloque',e=>e.scrollIntoView());await page.screenshot({path:resolve(capturas,'cierre-semana-1280.png')});
 });
 await t('17. el empleado solicita un periodo y cancela su solicitud pendiente en la tablet',async()=>{
  const tabletPage=await browser.newPage();tabletPage.on('pageerror',e=>errores.push(e.message));await tabletPage.setViewport({width:768,height:1100});
  await tabletPage.evaluateOnNewDocument(t=>localStorage.setItem('xecador_tablet_token',t),token);
  await tabletPage.goto(server.base+'/checador',{waitUntil:'networkidle0'});
  await tabletPage.evaluate(p=>{PIN=p;identificar();},pin);await tabletPage.waitForFunction(()=>document.body.dataset.pantalla==='p-confirmar');
  await tabletPage.click('#c-ausencia');await tabletPage.waitForFunction(()=>document.body.dataset.pantalla==='p-ausencia');
  await tabletPage.select('#ta-categoria','vacaciones');await tabletPage.$eval('#ta-desde',e=>{e.value='2026-12-28';e.dispatchEvent(new Event('change'));});await tabletPage.$eval('#ta-hasta',e=>{e.value='2026-12-30';e.dispatchEvent(new Event('change'));});
  await tabletPage.type('#ta-motivo','Vacaciones de fin de año');await tabletPage.screenshot({path:resolve(capturas,'solicitar-tablet.png')});
  await tabletPage.click('#ta-enviar');await tabletPage.waitForFunction(()=>document.body.dataset.pantalla==='p-resultado');
  assert.equal(await tabletPage.$eval('#r-texto',e=>e.textContent),'Solicitud enviada');
  await tabletPage.evaluate(()=>alInicio());await tabletPage.evaluate(p=>{PIN=p;identificar();},pin);await tabletPage.waitForFunction(()=>document.body.dataset.pantalla==='p-confirmar');await tabletPage.click('#c-ausencia');
  await tabletPage.waitForSelector('#ta-lista button');await tabletPage.$eval('#ta-lista',e=>e.parentElement.open=true);
  await tabletPage.click('#ta-lista button');await tabletPage.waitForFunction(()=>document.getElementById('ta-lista').textContent.includes('Cancelada'));
  await tabletPage.evaluate(()=>alInicio());assert.equal(await tabletPage.$eval('#ta-motivo',e=>e.value),'');assert.equal(await tabletPage.$eval('#ta-lista',e=>e.textContent),'');await tabletPage.close();
 });
 await t('18. no hay errores de JavaScript en los recorridos de administrador y empleado',async()=>assert.deepEqual(errores,[]));
 await page.close();
 await t('19. los reintentos de saldo no duplican días y nunca dejan un saldo negativo',async()=>{
  const datos={clave:randomUUID(),empleado_id:e.id,anio:2029,dias:3,motivo:'Saldo disponible de prueba'};
  const rs=await Promise.all([api(V+'/movimientos',datos),api(V+'/movimientos',datos)]);assert.deepEqual(rs.map(r=>r.status).sort(),[200,201]);
  assert.equal((await api(V+'/saldo?empleado_id='+e.id+'&anio=2029')).datos.disponibles,3);
  assert.equal((await api(V+'/movimientos',{...datos,dias:4})).datos.codigo,'OPERACION_CAMBIO');
  assert.equal((await api(V+'/movimientos',{...datos,clave:randomUUID(),dias:-4})).datos.codigo,'SALDO_INSUFICIENTE');
  assert.equal((await api(V+'/saldo?empleado_id='+e.id+'&anio=2029')).datos.disponibles,3);
 });
 await t('20. cancelar vacaciones devuelve sus días una sola vez',async()=>{
  const antes=(await api(V+'/saldo?empleado_id='+e.id+'&anio=2026')).datos.disponibles;
  assert.equal((await resolver(vacaciones,'cancelada','El empleado no tomará este periodo')).status,201);
  assert.equal((await api(V+'/saldo?empleado_id='+e.id+'&anio=2026')).datos.disponibles,antes+3);
  assert.equal((await resolver(vacaciones,'cancelada','Reintento')).datos.codigo,'SOLICITUD_CAMBIO');
  assert.equal((await api(V+'/saldo?empleado_id='+e.id+'&anio=2026')).datos.disponibles,antes+3);
 });
 await t('21. otro negocio no ve solicitudes, saldos ni copias aprobadas',async()=>{
  const otro=randomUUID(),admin=randomUUID(),otroSlug='otro-'+randomUUID().slice(0,8);
  await pool.query('INSERT INTO negocios(id,nombre,slug) VALUES($1,$2,$2)',[otro,otroSlug]);
  await pool.query("INSERT INTO usuarios(id,negocio_id,nombre,email,password_hash) VALUES($1,$2,'Otro admin',$3,'x')",[admin,otro,otroSlug+'@test.local']);
  await pool.query("INSERT INTO usuario_negocios(usuario_id,negocio_id,rol) VALUES($1,$2,'admin')",[admin,otro]);
  await actualizarModulosNegocioSuperadmin(otro,{personal:'activo'},sup);
  const cookieOtro='xabor_sesion='+encodeURIComponent(crearTokenSesion({usuarioId:admin,negocioId:otro,rol:'admin'}));
  for(const path of [A+'/'+permiso.id,V+'/saldo?empleado_id='+e.id+'&anio=2026',H+'/cierres/'+cerrada.base+'.csv']) {
   const r=await fetch(server.base+path,{headers:{Cookie:cookieOtro}});assert.equal(r.status,404);
  }
  const r=await fetch(server.base+A,{headers:{Cookie:cookieOtro}});assert.equal(r.status,200);assert.deepEqual((await r.json()).solicitudes,[]);
  const resolverOtro=await fetch(server.base+A+'/'+permiso.id+'/resolver',{method:'POST',headers:{Cookie:cookieOtro,'Content-Type':'application/json'},body:JSON.stringify({accion:'cancelada',base:permiso.version,motivo:'Intento entre negocios'})});assert.equal(resolverOtro.status,404);
 });
 await t('22. la reversa se detiene antes de perder solicitudes o cierres',async()=>{
  const count=Number((await uno('SELECT count(*) FROM xecador_ausencias')).count),q=await pool.connect();
  try{await assert.rejects(q.query(readFileSync(new URL('../migrations/168_personal_ausencias_cierres_down.sql',import.meta.url),'utf8')),/conservar la migración 168/);}
  finally{await q.query('ROLLBACK');q.release();}
  assert.equal(Number((await uno('SELECT count(*) FROM xecador_ausencias')).count),count);
 });
 await t('23. Ver periodo encuentra una ausencia antigua aunque haya más de 100 solicitudes nuevas',async()=>{
  await pool.query(`INSERT INTO xecador_ausencias(negocio_id,empleado_id,clave,categoria,desde,hasta,motivo,creado_por)
   SELECT $1,$2,gen_random_uuid(),'permiso','2028-01-03','2028-01-03','Solicitud posterior de prueba',$3 FROM generate_series(1,101)`,[nid,e.id,uid]);
  assert(!(await api(A)).datos.solicitudes.some(a=>a.id===permiso.id));
  const antigua=await api(A+'/'+permiso.id);assert.equal(antigua.status,200);assert.equal(antigua.datos.solicitud.id,permiso.id);
  const vista=await browser.newPage();vista.on('pageerror',e=>errores.push(e.message));
  await vista.setCookie({name:'xabor_sesion',value:cookie(uid).split('=')[1],url:server.base});
  await vista.goto(server.base+'/personal',{waitUntil:'networkidle0'});await vista.waitForFunction(()=>!!window.XaborPersonalOperacion);
  await vista.click('#tab-checador');await vista.waitForFunction(()=>!!HORAS_REPORTE);
  await vista.evaluate(()=>{HS_LUNES='2026-11-02';return cargarHoras();});
  assert.match(await vista.$eval('#hs-lista',e=>e.textContent),/Checada durante una ausencia aprobada/);
  assert(!(await vista.$eval('#hs-lista',e=>e.textContent)).includes('asistencia_en_ausencia'));
  await vista.$eval('#hs-lista details',e=>e.open=true);
  await vista.evaluate(()=>[...document.querySelectorAll('#hs-lista button')].find(b=>b.textContent==='Ver periodo').click());
  await vista.waitForSelector(`[data-ausencia="${permiso.id}"]`);
  assert.match(await vista.$eval(`[data-ausencia="${permiso.id}"]`,e=>e.textContent),/Permiso acordado/);
  assert.deepEqual(errores,[]);await vista.close();
 });
}finally{if(browser)await browser.close();if(server)server.detener();await pool.end();}
console.log(`RESULTADO ${pasadas} pasadas, ${fallidas} fallidas`);process.exit(fallidas?1:0);
