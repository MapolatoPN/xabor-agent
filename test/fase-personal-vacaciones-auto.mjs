import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync,readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import puppeteer from 'puppeteer';
import { pool,actualizarModulosNegocioSuperadmin } from '../src/services/database.js';
import * as P from '../src/services/personalService.js';
import { reconciliarVacaciones,ejecutarVacacionesAutomaticas } from '../src/services/vacacionesPersonal.js';
import { diasPorAntiguedad,aniversario,clasificarAniversarios } from '../src/services/vacacionesPersonalDatos.js';
import { periodosLaborales } from '../src/services/periodosLaborales.js';
import { crearTokenSesion } from '../src/services/session.js';
import { arrancarServidor } from './lib-servidor.mjs';
const db=new URL(process.env.DATABASE_URL||'postgres://x@nadie/no');
if(!['localhost','127.0.0.1','::1'].includes(db.hostname)||!db.pathname.startsWith('/test_'))throw Error('Solo PostgreSQL local test_*');
const uno=async(sql,p)=>(await pool.query(sql,p)).rows[0];
let pasadas=0,fallidas=0,server,browser;
const t=async(nombre,fn)=>{try{await fn();pasadas++;console.log('OK '+nombre);}catch(e){fallidas++;console.error('FALLO '+nombre+' '+e.stack);}};
const nid=randomUUID(),uid=randomUUID(),staff=randomUUID(),sup=randomUUID(),slug='vac-auto-'+randomUUID().slice(0,8);
await pool.query('INSERT INTO negocios(id,nombre,slug) VALUES($1,$2,$2)',[nid,slug]);
for(const [id,nombre] of [[uid,'Administradora'],[staff,'Operador'],[sup,'Superadmin']])await pool.query("INSERT INTO usuarios(id,negocio_id,nombre,email,password_hash) VALUES($1,$2,$3,$4,'x')",[id,nid,nombre,slug+id+'@test.local']);
await pool.query("INSERT INTO usuario_negocios(usuario_id,negocio_id,rol) VALUES($1,$3,'admin'),($2,$3,'staff')",[uid,staff,nid]);
await pool.query('INSERT INTO administradores_plataforma(usuario_id,activo) VALUES($1,true)',[sup]);await actualizarModulosNegocioSuperadmin(nid,{personal:'activo'},sup);
const empleados=[];
for(const [i,nombre] of ['Ana Torres','Beto García','Carla Ruiz'].entries()){
 const e=await P.crearEmpleado(nid,{numero:i+1,nombre,fecha_ingreso:'2025-01-01'},{actorId:uid});empleados.push(e);
 await P.asignarJornada(nid,e.id,{tipo:'diurna',vigente_desde:'2025-01-01',dias:[1,2,3,4,5,6].map(dia=>({dia,entrada:'08:00',salida:'16:00'}))},{actorId:uid});
}
const [ana,beto,carla]=empleados,A='/api/personal/vacaciones/automaticas',V='/api/personal/vacaciones';
const cookie=id=>'xabor_sesion='+encodeURIComponent(crearTokenSesion({usuarioId:id,negocioId:nid,rol:id===staff?'staff':'admin'}));
let politica,solicitud,elena;
try{
 server=await arrancarServidor({PORT:'4798'},{timeoutMs:30000});
 const api=async(path,body,actor=uid)=>{const r=await fetch(server.base+path,{method:body?'POST':'GET',headers:{Cookie:cookie(actor),'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});const texto=await r.text();let datos;try{datos=JSON.parse(texto);}catch{datos=texto;}return {status:r.status,datos,texto};};
 const saldo=async(e,anio)=>(await api(V+'/saldo?empleado_id='+e.id+'&anio='+anio)).datos;
 const cuerpo=(extra={})=>({clave:randomUUID(),base:null,empleado_id:ana.id,activa:true,antiguedad_desde:'2025-01-01',primer_anio:2027,bisiesto:null,trasladar:true,confirmar:true,motivo:'Saldo y antigüedad revisados',...extra});
 const mover=(e,anio,dias,extra={})=>api(V+'/movimientos',{clave:randomUUID(),empleado_id:e.id,anio,dias,motivo:'Saldo inicial revisado',...extra});
 await t('1. la tabla de antigüedad y el 29 de febrero tienen criterio explícito',async()=>{
  assert.deepEqual([0,1,2,3,4,5,6,10,11,15,16,20,21,25,26,30].map(diasPorAntiguedad),[0,12,14,16,18,20,22,22,24,24,26,26,28,28,30,30]);
  assert.equal(aniversario('2024-02-29',2027),null);assert.equal(aniversario('2024-02-29',2027,'feb28'),'2027-02-28');assert.equal(aniversario('2024-02-29',2027,'mar1'),'2027-03-01');assert.equal(aniversario('2024-02-29',2028,'mar1'),'2028-02-29');
 });
 await t('2. nace apagada y no genera días al consultar o reconciliar',async()=>{
  assert.equal((await api(A+'/'+ana.id)).datos.politica,null);assert.equal((await reconciliarVacaciones(nid,ana.id)).creados,0);assert.equal((await saldo(ana,2026)).asignados,0);
 });
 await t('3. no duplica un año con días ya capturados ni acepta aniversarios pasados',async()=>{
  assert.equal((await mover(beto,2027,12)).status,201);
  assert.equal((await api(A,cuerpo({empleado_id:beto.id}))).datos.codigo,'SALDO_INICIAL_PENDIENTE');
  assert.equal((await api(A,cuerpo({primer_anio:2026}))).datos.codigo,'ANIVERSARIO_PASADO');
  assert.equal((await api(A,cuerpo({confirmar:false}))).datos.codigo,'REVISION_REQUERIDA');
 });
 await t('4. activación versionada con reintento y conflicto de otra pantalla',async()=>{
  assert.equal((await mover(ana,2026,10)).status,201);const body=cuerpo(),r=await api(A,body);assert.equal(r.status,201,r.texto);politica=r.datos.id;
  assert.equal((await api(A,body)).status,200);assert.equal((await api(A,{...body,motivo:'Distinto'})).datos.codigo,'OPERACION_CAMBIO');assert.equal((await api(A,cuerpo())).datos.codigo,'POLITICA_CAMBIO');
  const p=(await api(A+'/'+ana.id)).datos;assert.equal(p.proximo.fecha,'2027-01-01');assert.equal(p.proximo.dias,14);assert.equal((await saldo(ana,2026)).disponibles,10);
 });
 await t('5. las vacaciones aprobadas quedan reservadas antes de trasladar',async()=>{
  const r=await api('/api/personal/ausencias',{clave:randomUUID(),empleado_id:ana.id,categoria:'vacaciones',desde:'2026-12-07',hasta:'2026-12-11',motivo:'Vacaciones aprobadas de prueba',aprobar:true});assert.equal(r.status,201,r.texto);solicitud=r.datos.solicitud;
  assert.equal((await saldo(ana,2026)).reservados,5);assert.equal((await saldo(ana,2026)).disponibles,5);
 });
 await t('6. aniversario y traslado concurrentes se aplican una sola vez',async()=>{
  const rs=await Promise.all([reconciliarVacaciones(nid,ana.id,{fecha:'2027-01-01'}),reconciliarVacaciones(nid,ana.id,{fecha:'2027-01-01'})]);assert.equal(rs.reduce((n,r)=>n+r.creados,0),2);
  assert.equal((await saldo(ana,2027)).disponibles,19);assert.equal((await saldo(ana,2026)).disponibles,0);assert.equal((await saldo(ana,2026)).reservados,5);
 });
 await t('7. una cancelación anterior libera días que se trasladan sin caducarlos',async()=>{
  const r=await api('/api/personal/ausencias/'+solicitud.id+'/resolver',{base:solicitud.version,accion:'cancelada',motivo:'No tomará este periodo'});assert.equal(r.status,201,r.texto);
  assert.equal((await saldo(ana,2026)).disponibles,5);assert.equal((await reconciliarVacaciones(nid,ana.id,{fecha:'2027-01-02'})).creados,1);assert.equal((await saldo(ana,2027)).disponibles,24);
 });
 await t('8. recuperación después de reinicio conserva el total y cada origen',async()=>{
  assert.equal((await reconciliarVacaciones(nid,ana.id,{fecha:'2028-01-01'})).creados,2);assert.equal((await saldo(ana,2028)).disponibles,40);
  assert.equal((await reconciliarVacaciones(nid,ana.id,{fecha:'2028-01-01'})).creados,0);
  const eventos=(await api(A+'/'+ana.id)).datos.eventos;assert.equal(eventos.filter(e=>e.tipo==='aniversario').length,2);assert(eventos.some(e=>e.tipo==='traspaso'&&e.anio_origen===2026));
 });
 await t('9. ajustes adicionales requieren revisión si la política ya asignará el año',async()=>{
  assert.equal((await mover(ana,2027,2)).datos.codigo,'AJUSTE_AUTOMATICO_SIN_REVISAR');assert.equal((await mover(ana,2027,2,{confirmar_automatico:true})).status,201);
 });
 await t('10. la API ignora un reloj enviado por el cliente y respeta permisos',async()=>{
  const antes=Number((await uno('SELECT count(*) FROM xecador_vacaciones_automaticas WHERE negocio_id=$1',[nid])).count);
  assert.equal((await api(A+'/'+ana.id+'/actualizar',{fecha:'2030-01-01'})).status,200);assert.equal(Number((await uno('SELECT count(*) FROM xecador_vacaciones_automaticas WHERE negocio_id=$1',[nid])).count),antes);
  assert.equal((await api(A+'/'+ana.id,null,staff)).status,403);assert.equal((await api(A,cuerpo(),staff)).status,403);assert.equal((await api(A+'/'+randomUUID())).status,404);assert.equal((await fetch(server.base+A+'/'+ana.id)).status,401);
 });
 await t('11. suspender el módulo o pausar el motor impide nuevas asignaciones',async()=>{
  await actualizarModulosNegocioSuperadmin(nid,{personal:'suspendido'},sup);try{assert.equal((await reconciliarVacaciones(nid,ana.id,{fecha:'2029-01-01'})).creados,0);assert.equal((await api(A+'/'+ana.id)).status,403);}finally{await actualizarModulosNegocioSuperadmin(nid,{personal:'activo'},sup);}
  process.env.XABOR_VACACIONES_AUTOMATICAS='false';try{await assert.rejects(reconciliarVacaciones(nid,ana.id),e=>e.codigo==='VACACIONES_EN_PAUSA');assert.equal((await ejecutarVacacionesAutomaticas()).procesados,0);}finally{delete process.env.XABOR_VACACIONES_AUTOMATICAS;}
 });
 await t('12. baja y reingreso requieren revisar nuevamente la antigüedad',async()=>{
  const r=await api(A,cuerpo({empleado_id:carla.id}));assert.equal(r.status,201,r.texto);
  await P.darDeBajaEmpleado(nid,carla.id,{tipo:'renuncia',motivo:'Prueba'},{actorId:uid});assert.equal((await reconciliarVacaciones(nid,carla.id,{fecha:'2027-01-01'})).creados,0);
  await P.reactivarEmpleado(nid,carla.id,{actorId:uid});const p=(await api(A+'/'+carla.id)).datos;assert.match(p.requiere_revision,/reingreso/);assert.equal((await reconciliarVacaciones(nid,carla.id,{fecha:'2027-01-01'})).creados,0);
  assert.equal((await api(A,cuerpo({empleado_id:carla.id,base:p.politica.id}))).status,201);assert.equal((await api(A+'/'+carla.id)).datos.requiere_revision,null);
 });
 await t('13. política e historial no se reescriben y la reversa protege lo registrado',async()=>{
  for(const table of ['xecador_vacaciones_politicas','xecador_vacaciones_automaticas'])for(const sql of [`UPDATE ${table} SET empleado_id=empleado_id`,`DELETE FROM ${table}`,`TRUNCATE ${table} CASCADE`])await assert.rejects(pool.query(sql),e=>e.code==='P0001');
  await assert.rejects(pool.query(readFileSync(new URL('../migrations/173_personal_vacaciones_automaticas_down.sql',import.meta.url),'utf8')),/Hay política/);
 });
 await t('14. el ciclo real del trabajo automático corre sin errores ni servicios externos',async()=>{
  const r=await ejecutarVacacionesAutomaticas();assert.equal(r.errores,0);assert(r.procesados>=2);
 });
 await t('15. pantalla móvil muestra la activación y permite pausar por empleado',async()=>{
  browser=await puppeteer.launch({headless:true,executablePath:process.env.PUPPETEER_EXECUTABLE_PATH,args:['--no-sandbox']});const page=await browser.newPage(),errores=[];page.on('pageerror',e=>errores.push(e.message));
  await page.setCookie({name:'xabor_sesion',value:encodeURIComponent(crearTokenSesion({usuarioId:uid,negocioId:nid,rol:'admin'})),url:server.base});
  await page.setViewport({width:390,height:900});await page.goto(server.base+'/personal.html',{waitUntil:'networkidle0'});await page.click('#tab-ausencias');await page.click('#au-vacaciones');await page.waitForSelector('#op-saldo[open]');await page.select('#op-saldo-empleado',ana.id);await page.click('#op-saldo-automaticas');await page.waitForFunction(()=>!document.querySelector('#va-guardar').disabled);
  assert.equal(await page.$eval('#va-primer',el=>el.value),'2027');assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  mkdirSync(resolve('informes/personal-vacaciones-auto'),{recursive:true});await page.screenshot({path:resolve('informes/personal-vacaciones-auto/politica-390.png'),fullPage:true});
  await page.click('#va-activa');await page.$eval('#va-motivo',el=>{el.value='Pausa revisada en la pantalla';});await page.click('#va-guardar');await page.waitForFunction(()=>!document.querySelector('#va-dialog').open);assert.equal((await api(A+'/'+ana.id)).datos.politica.activa,false);assert.equal((await reconciliarVacaciones(nid,ana.id,{fecha:'2029-01-01'})).creados,0);assert.deepEqual(errores,[]);await page.close();
 });
 await t('16. pausar, capturar un año y reactivar no duplica la asignación',async()=>{
  assert.equal((await mover(ana,2029,12)).status,201);const p=(await api(A+'/'+ana.id)).datos.politica;
  const r=await api(A,cuerpo({base:p.id}));assert.equal(r.datos.codigo,'SALDO_INICIAL_PENDIENTE');assert.equal((await api(A+'/'+ana.id)).datos.politica.activa,false);
 });
 await t('17. cada aniversario cumplido queda asignado o a la vista como pendiente',async()=>{
  const per=periodosLaborales({fecha_ingreso:'2024-03-10',estatus:'activo'},[]),b={antiguedad_desde:'2024-03-10',bisiesto:null};
  const pol=[{...b,id:1,activa:true,desde:'2026-06-01',primer_anio:2027},{...b,id:2,activa:false,desde:'2028-01-15',primer_anio:2027},{...b,id:3,activa:true,desde:'2029-06-01',primer_anio:2030}];
  const estados=m=>clasificarAniversarios({politicas:pol,periodos:per,asignados:new Set([2027]),manuales:new Set(m),hasta:'2031-01-01'}).map(a=>`${a.anio}:${a.estado}:${a.dias}`);
  assert.deepEqual(estados([2029]),['2027:asignado:16','2028:pausa:18','2029:capturado:20','2030:por_asignar:22']);
  assert.equal(estados([2029,2030]).at(-1),'2030:manual:22');
  assert.deepEqual(clasificarAniversarios({politicas:[{...b,id:9,activa:false,desde:'2026-01-01',primer_anio:2027}],periodos:per,asignados:new Set(),manuales:new Set(),hasta:'2031-01-01'}),[],'una política que nunca se activó no deja pendientes');
 });
 await t('18. un aniversario con saldo manual no se suma y queda a la vista',async()=>{
  elena=await P.crearEmpleado(nid,{numero:4,nombre:'Elena Prueba',fecha_ingreso:'2025-01-01'},{actorId:uid});
  assert.equal((await mover(elena,2026,10)).status,201);
  await pool.query(`INSERT INTO xecador_vacaciones_politicas(negocio_id,empleado_id,clave,firma,activa,desde,antiguedad_desde,primer_anio,trasladar,motivo,creado_por)
   VALUES($1,$2,$3,$4,true,'2025-06-01','2025-01-01',2026,false,'Política previa de prueba',$5)`,[nid,elena.id,randomUUID(),'a'.repeat(64),uid]);
  assert.equal((await reconciliarVacaciones(nid,elena.id,{fecha:'2026-11-30'})).creados,0);assert.equal((await saldo(elena,2026)).asignados,10);
  const p=(await api(A+'/'+elena.id)).datos,pend=p.pendientes.find(a=>a.anio===2026);assert.equal(p.nombre,'Elena Prueba');
  assert.deepEqual(pend&&[pend.estado,pend.dias,pend.fecha],['manual',12,'2026-01-01']);
 });
 await t('19. el diálogo dice de quién es, muestra lo pendiente y no lo pisa una respuesta tardía',async()=>{
  const page=await browser.newPage(),errores=[];page.on('pageerror',e=>errores.push(e.message));
  await page.setCookie({name:'xabor_sesion',value:encodeURIComponent(crearTokenSesion({usuarioId:uid,negocioId:nid,rol:'admin'})),url:server.base});
  await page.setViewport({width:390,height:900});await page.goto(server.base+'/personal.html',{waitUntil:'networkidle0'});await page.click('#tab-ausencias');await page.click('#au-vacaciones');await page.waitForSelector('#op-saldo[open]');
  await page.select('#op-saldo-empleado',elena.id);await page.click('#op-saldo-automaticas');await page.waitForFunction(()=>!document.querySelector('#va-guardar').disabled);
  assert.equal(await page.$eval('#va-empleado',el=>el.textContent),'Elena Prueba');
  assert.match(await page.$eval('#va-pendientes .alerta',el=>el.textContent),/1 año: no se sumaron 12 días porque 2026 ya tenía días capturados a mano/);
  // El criterio del 29 de febrero solo aparece con un ingreso en 29 de febrero.
  assert.equal(await page.$eval('#va-bisiesto-label',el=>getComputedStyle(el).display),'none');
  await page.$eval('#va-antiguedad',el=>{el.value='2024-02-29';el.dispatchEvent(new Event('change'));});
  assert.notEqual(await page.$eval('#va-bisiesto-label',el=>getComputedStyle(el).display),'none');
  await page.$eval('#va-antiguedad',el=>{el.value='2025-01-01';el.dispatchEvent(new Event('change'));});
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  await page.screenshot({path:resolve('informes/personal-vacaciones-auto/pendiente-390.png'),fullPage:true});
  // Escape también vuelve a leer el saldo de atrás.
  const leido=page.waitForRequest(r=>r.url().includes('/api/personal/vacaciones/saldo?'),{timeout:5000});await page.keyboard.press('Escape');await leido;
  assert.equal(await page.$eval('#va-dialog',el=>el.open),false);
  // Una actualización lenta de Elena no cierra el diálogo que ya es de Ana.
  // Se cierra con «Volver» (el Escape ya se probó arriba) y se espera a verlo
  // cerrado y a Ana cargada: así el fallo solo puede ser la respuesta tardía.
  await page.evaluate(()=>{const original=window.api;window.api=async(ruta,op)=>{if(String(ruta).endsWith('/actualizar'))await new Promise(r=>setTimeout(r,3000));return original(ruta,op);};});
  await page.click('#op-saldo-automaticas');await page.waitForFunction(()=>!document.querySelector('#va-actualizar').disabled);
  await page.click('#va-actualizar');await page.click('#va-cerrar');await page.waitForFunction(()=>!document.querySelector('#va-dialog').open);
  await page.select('#op-saldo-empleado',ana.id);await page.click('#op-saldo-automaticas');
  await page.waitForFunction(()=>document.querySelector('#va-empleado').textContent==='Ana Torres'&&!document.querySelector('#va-guardar').disabled);
  await new Promise(r=>setTimeout(r,4000));
  assert.equal(await page.$eval('#va-dialog',el=>el.open),true,'la respuesta tardía de Elena cerró el diálogo de Ana');
  assert.equal(await page.$eval('#va-empleado',el=>el.textContent),'Ana Torres');assert.deepEqual(errores,[]);await page.close();
 });
}finally{if(browser)await browser.close();if(server)server.detener();await pool.end();}
console.log(`Vacaciones automáticas: ${pasadas} pasadas, ${fallidas} fallidas`);if(fallidas)process.exitCode=1;
