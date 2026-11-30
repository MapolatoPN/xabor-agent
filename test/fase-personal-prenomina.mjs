import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync,readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import puppeteer from 'puppeteer';
import { pool,actualizarModulosNegocioSuperadmin } from '../src/services/database.js';
import * as P from '../src/services/personalService.js';
import { crearTokenSesion } from '../src/services/session.js';
import { centavos,calcularPrenomina } from '../src/services/prenominaPersonalModelo.js';
import { limitesExtra,maximoSemanalHoras,horasDeLaSemana,sumarDias,msLocal } from '../src/services/horasChecador.js';
import { arrancarServidor } from './lib-servidor.mjs';
const db=new URL(process.env.DATABASE_URL||'postgres://x@nadie/no');
if(!['localhost','127.0.0.1','::1'].includes(db.hostname)||!db.pathname.startsWith('/test_'))throw Error('Solo PostgreSQL local test_*');
const uno=async(sql,p)=>(await pool.query(sql,p)).rows[0];
let pasadas=0,fallidas=0,server,browser;
const t=async(nombre,fn)=>{try{await fn();pasadas++;console.log('OK '+nombre);}catch(e){fallidas++;console.error('FALLO '+nombre+' '+e.stack);}};
const nid=randomUUID(),uid=randomUUID(),staff=randomUUID(),sup=randomUUID(),slug='nomina-'+randomUUID().slice(0,8),W='2026-11-02';
await pool.query('INSERT INTO negocios(id,nombre,slug) VALUES($1,$2,$2)',[nid,slug]);
for(const [id,nombre] of [[uid,'Administradora'],[staff,'Operador'],[sup,'Superadmin']])await pool.query("INSERT INTO usuarios(id,negocio_id,nombre,email,password_hash) VALUES($1,$2,$3,$4,'x')",[id,nid,nombre,slug+id+'@test.local']);
await pool.query("INSERT INTO usuario_negocios(usuario_id,negocio_id,rol) VALUES($1,$3,'admin'),($2,$3,'staff')",[uid,staff,nid]);
await pool.query('INSERT INTO administradores_plataforma(usuario_id,activo) VALUES($1,true)',[sup]);await actualizarModulosNegocioSuperadmin(nid,{personal:'activo'},sup);
const ana=await P.crearEmpleado(nid,{numero:1,nombre:'Ana Torres',fecha_ingreso:'2026-01-01'},{actorId:uid});
await P.asignarJornada(nid,ana.id,{tipo:'diurna',vigente_desde:'2026-01-01',dias:[1,2,3,4,5,6].map(dia=>({dia,entrada:'08:00',salida:'16:00'}))},{actorId:uid});
const cookie=id=>'xabor_sesion='+encodeURIComponent(crearTokenSesion({usuarioId:id,negocioId:nid,rol:id===staff?'staff':'admin'}));
const A='/api/personal/prenomina',S='/api/personal/sueldos',H='/api/personal/checador';
let sueldoId,preparada,bodyPreparada;
try{
 server=await arrancarServidor({PORT:'4797'},{timeoutMs:30000});
 const api=async(path,body,actor=uid)=>{const r=await fetch(server.base+path,{method:body?'POST':'GET',headers:{Cookie:cookie(actor),'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});const texto=await r.text();let datos;try{datos=JSON.parse(texto);}catch{datos=texto;}return {status:r.status,datos,texto};};
 const vista=(extra={})=>api(A+'/vista',{semana:W,...extra});
 const sueldo=(extra={})=>({clave:randomUUID(),empleado_id:ana.id,base:null,semana_desde:W,semanal:'2500.00',hora:'50.00',motivo:'Sueldo semanal acordado',...extra});
 await t('1. importes exactos, sin coma flotante ni formatos ambiguos',async()=>{
  assert.equal(centavos('2500.01'),250001);assert.equal(centavos('0.01'),1);assert.equal(centavos('',{opcional:true}),null);
  for(const x of [2500,'1e3','2,500','-1','0','0.001','1000000.01',true])assert.throws(()=>centavos(x),e=>e.codigo==='IMPORTE_INVALIDO');
 });
 await t('2. una semana abierta y un sueldo ausente bloquean la preparación',async()=>{
  const r=await vista();assert.equal(r.status,200,r.texto);assert.equal(r.datos.cierre_estado,'abierta');assert(r.datos.bloqueos.some(x=>x.includes('Cierra')));assert(r.datos.empleados[0].bloqueos.includes('Falta el sueldo semanal'));
 });
 await t('3. guardar sueldo es idempotente y conserva la versión anterior',async()=>{
  const b=sueldo(),r=await api(S,b);assert.equal(r.status,201,r.texto);sueldoId=r.datos.id;assert.equal((await api(S,b)).status,200);
  assert.equal((await api(S,{...b,semanal:'2600'})).datos.codigo,'OPERACION_CAMBIO');
  const h=(await api(S+'/'+ana.id)).datos;assert.equal(h.base,sueldoId);assert.equal(h.historial[0].semanal_centavos,250000);
  assert.equal((await api(S,sueldo())).datos.codigo,'SUELDO_CAMBIO');
 });
 await t('4. permisos de administrador, negocio propio y módulo protegen importes',async()=>{
  for(const path of [A+'/vista',S])assert.equal((await api(path,{semana:W},staff)).status,403);
  assert.equal((await api(S+'/'+randomUUID())).status,404);assert.equal((await fetch(server.base+A+'/1.csv')).status,401);
  await actualizarModulosNegocioSuperadmin(nid,{personal:'suspendido'},sup);try{assert.equal((await vista()).status,403);}finally{await actualizarModulosNegocioSuperadmin(nid,{personal:'activo'},sup);}
 });
 await t('5. las extras provienen de minutos autorizados de una semana cerrada',async()=>{
  for(const [tipo,hora] of [['entrada',W+'T08:00'],['salida',W+'T19:00']]){const r=await api(H+'/correcciones',{accion:'agregar',empleado_id:ana.id,tipo,hora,motivo:'Registro de prueba'});assert.equal(r.status,201,r.texto);}
  const a=await api(H+'/ajustes-dia',{empleado_id:ana.id,fecha:W,tipo:'extra',minutos:180,base:null,motivo:'Tres horas autorizadas'});assert.equal(a.status,201,a.texto);
  const h=(await api(H+'/horas?semana='+W)).datos;
  const r=await api(H+'/cierres',{clave:randomUUID(),semana:W,base:h.cierre.base,huella:h.cierre.huella,accion:'cerrada',motivo:'Semana revisada',aceptar_sin_respuesta:true});assert.equal(r.status,200,r.texto);
  const v=(await vista()).datos,e=v.empleados[0];assert.equal(v.cierre_estado,'cerrada');assert.equal(e.extras_dobles_centavos,30000);
  // Fase 6: solo checó el lunes; de martes a sábado son 5 faltas de $416.67 ($2,500 ÷ 6 días).
  assert.equal(e.faltas,5);assert.equal(e.faltas_centavos,208335);assert.equal(e.total_centavos,71665);assert(e.lineas.some(l=>l.texto==='Falta: martes 3 — no checó'));
  assert.equal(e.alertas,undefined);assert.deepEqual(v.aceptacion,{confirmaron:0,total:1});
 });
 await t('6. ajustes necesitan motivo y descuentos autorización expresa',async()=>{
  const a={empleado_id:ana.id,tipo:'descuento',importe:'100',motivo:'Acuerdo documentado'};
  assert.equal((await vista({ajustes:[a]})).datos.codigo,'DESCUENTO_SIN_AUTORIZACION');assert.equal((await vista({ajustes:[{...a,autorizado:true,motivo:''}]})).datos.codigo,'MOTIVO_INVALIDO');
  const r=await vista({ajustes:[{...a,autorizado:true},{empleado_id:ana.id,tipo:'bono',importe:'50.25',motivo:'Bono autorizado'}],revisados:[ana.id]});assert.equal(r.datos.total_centavos,66690);assert.equal(r.datos.bloqueos.length,0);
 });
 await t('7. preparar requiere revisión individual y una vista previa vigente',async()=>{
  const v=(await vista()).datos,b={clave:randomUUID(),semana:W,base:v.base,huella:v.huella,motivo:'Revisión semanal'};
  assert.equal((await api(A,b)).datos.codigo,'PRENOMINA_CON_PENDIENTES');assert.equal((await api(A,{...b,huella:'a'.repeat(64),revisados:[ana.id]})).datos.codigo,'PRENOMINA_CAMBIO');
  bodyPreparada={...b,revisados:[ana.id],ajustes:[{empleado_id:ana.id,tipo:'bono',importe:'20.01',motivo:'Bono de prueba'}]};const r=await api(A,bodyPreparada);assert.equal(r.status,201,r.texto);preparada=r.datos.id;
 });
 await t('8. reintento concurrente devuelve la misma preparación',async()=>{
  const rs=await Promise.all([api(A,bodyPreparada),api(A,bodyPreparada)]);assert(rs.every(r=>r.status===200&&r.datos.id===preparada));
  assert.equal(Number((await uno('SELECT count(*) FROM xecador_prenominas WHERE negocio_id=$1',[nid])).count),1);
  assert.equal((await api(A,{...bodyPreparada,motivo:'Otro motivo'})).datos.codigo,'OPERACION_CAMBIO');
 });
 await t('9. CSV conserva los importes congelados y explica su alcance',async()=>{
  const r=await api(A+'/'+preparada+'.csv');assert.equal(r.status,200,r.texto);assert.match(r.texto,/736\.66/);assert.match(r.texto,/NO ES RECIBO DE PAGO/);assert.match(r.texto,/Sin ISR, IMSS/);
  assert.equal((await api(A+'/999999999.csv')).status,404);
 });
 await t('10. sueldo futuro no altera una preparación anterior; cambio retroactivo la marca',async()=>{
  let r=await api(S,sueldo({base:sueldoId,semana_desde:'2026-11-30',semanal:'3000'}));assert.equal(r.status,201,r.texto);sueldoId=r.datos.id;
  assert.equal((await vista()).datos.historial[0].estado,'vigente');
  r=await api(S,sueldo({base:sueldoId,semanal:'2600'}));assert.equal(r.status,201,r.texto);sueldoId=r.datos.id;
  assert.equal((await vista()).datos.historial[0].estado,'requiere_revision');const csv=(await api(A+'/'+preparada+'.csv')).texto;assert.match(csv,/REQUIERE REVISIÓN/);assert.match(csv,/736\.66/);
 });
 await t('11. descuentos superiores al total bloquean; sin tarifa acordada, la de las extras sale del horario base',async()=>{
  assert((await vista({revisados:[ana.id],ajustes:[{empleado_id:ana.id,tipo:'descuento',importe:'9000',motivo:'Prueba',autorizado:true}]})).datos.bloqueos.some(x=>x.includes('superan')));
  const r=await api(S,sueldo({base:sueldoId,hora:''}));assert.equal(r.status,201,r.texto);sueldoId=r.datos.id;
  // Fase 5: $2,500 ÷ 6 días ÷ 8 h = $52.08/h; 180 min autorizados a doble = $312.48.
  const v=(await vista()).datos,e=v.empleados[0];assert(!v.bloqueos.some(x=>x.includes('tarifa')),JSON.stringify(v.bloqueos));
  assert.equal(e.hora_origen,'automatica');assert.equal(e.hora_centavos,5208);assert.equal(e.extras_dobles_centavos,31248);
  const s=await api(S,sueldo({base:sueldoId}));assert.equal(s.status,201,s.texto);sueldoId=s.datos.id;
 });
 await t('12. el historial impide UPDATE, DELETE y TRUNCATE, y la reversa no borra datos',async()=>{
  for(const table of ['xecador_sueldos','xecador_prenominas'])for(const sql of [`UPDATE ${table} SET motivo='x'`,`DELETE FROM ${table}`,`TRUNCATE ${table} CASCADE`])await assert.rejects(pool.query(sql),e=>e.code==='P0001');
  await assert.rejects(pool.query(readFileSync(new URL('../migrations/171_personal_prenomina_down.sql',import.meta.url),'utf8')),/Hay historial/);
 });
 await t('13. pantalla de escritorio y móvil permite operar con la estética del panel',async()=>{
  browser=await puppeteer.launch({headless:true,executablePath:process.env.PUPPETEER_EXECUTABLE_PATH,args:['--no-sandbox']});const page=await browser.newPage(),errores=[];page.on('pageerror',e=>errores.push(e.message));
  await page.setCookie({name:'xabor_sesion',value:encodeURIComponent(crearTokenSesion({usuarioId:uid,negocioId:nid,rol:'admin'})),url:server.base});
  for(const width of [1280,390]){
   await page.setViewport({width,height:980});await page.goto(server.base+'/personal.html',{waitUntil:'networkidle0'});await page.waitForSelector('#tab-prenomina');await page.click('#tab-prenomina');
   await page.waitForFunction(()=>!!window.XaborPrenomina&&!!window.XaborFicha);await page.evaluate(w=>window.XaborPrenomina.irASemana(w),W);
   await page.waitForFunction(()=>document.querySelectorAll('#pn-filas tr').length===1&&document.querySelector('#pn-total').textContent==='$716.65');
   assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));assert(await page.$eval('#tab-prenomina',e=>e.getAttribute('aria-selected')==='true'));
   mkdirSync(resolve('informes/personal-prenomina'),{recursive:true});await page.screenshot({path:resolve(`informes/personal-prenomina/prenomina-${width}.png`),fullPage:true});
  }
  await page.click('#pn-filas .pn-nombre');await page.waitForFunction(()=>document.querySelector('#pn-detalle').open);await page.click('#pn-det-sueldo');
  await page.waitForFunction(()=>document.querySelector('#dlg-sueldo').open&&!document.querySelector('#su-guardar').disabled);assert.equal(await page.$eval('#su-desde',e=>e.value),W,'el sueldo se cambia desde la semana que se revisa');
  await page.$eval('#su-semanal',e=>{e.value='2700.10';});await page.$eval('#su-motivo',e=>{e.value='Cambio revisado desde la pantalla';});await page.click('#su-guardar');await page.waitForFunction(()=>!document.querySelector('#dlg-sueldo').open);
  // $2,700.10 − 5 faltas de $450.02 + $300 de extras (tarifa acordada de $50).
  await page.waitForFunction(()=>document.querySelector('#pn-total').textContent==='$750.00',{timeout:10000});assert.equal(errores.length,0,errores.join('\n'));
  await page.close();
 });
 await t('14. una corrección o reapertura vuelve obsoleta la preparación',async()=>{
  const h=(await api(H+'/horas?semana='+W)).datos;
  assert.equal((await api(H+'/cierres',{clave:randomUUID(),semana:W,base:h.cierre.base,huella:h.cierre.huella,accion:'reabierta',motivo:'Nueva revisión'})).status,200);
  assert.equal((await vista()).datos.cierre_estado,'abierta');assert.match((await api(A+'/'+preparada+'.csv')).texto,/REQUIERE REVISIÓN/);
 });
 await t('15. vigencias legales 2026–2030 y cruces de año se calculan expresamente',async()=>{
  assert.deepEqual([2026,2027,2028,2029,2030].map(a=>maximoSemanalHoras(a+'-01-01')),[48,46,44,42,40]);
  assert.deepEqual([2026,2027,2028,2029,2030].map(a=>limitesExtra(a+'-01-01').dobles),[540,540,600,660,720]);
  assert.equal(limitesExtra('2026-04-30').dia,180);assert.equal(limitesExtra('2026-05-01').dia,240);
  const h=horasDeLaSemana({lunes:'2027-12-27',ahora:'2028-01-04T12:00:00Z'});assert(h.avisos.includes('semana_cambio_limites'));
  const hacer=lunes=>horasDeLaSemana({lunes,ahora:sumarDias(lunes,8)+'T12:00:00Z',jornadas:[{vigente_desde:'2020-01-01',tipo:'diurna',dias:[{dia:1,entrada:'08:00',salida:'16:00'}]}],turnos:[{inicio:msLocal(lunes,'08:00'),entrada:msLocal(lunes,'08:00'),salida:msLocal(lunes,'20:00'),descansos:[],eventos:[],notas:new Set()}],ajustes:[{fecha:lunes,tipo:'extra',minutos:240}]});
  assert(hacer('2026-04-20').avisos.includes('extra_mas_de_3_h'));assert(!hacer(W).avisos.includes('extra_mas_de_4_h'));
 });
 await t('16. conceptos especiales se señalan y el redondeo monetario es por concepto',async()=>{
  const reporte=(await api(H+'/horas?semana='+W)).datos;
  reporte.empleados[0].dias[6].fuera=60;reporte.empleados[0].dias[6].notas=['descanso_trabajado'];reporte.empleados[0].dias[0].ausencia={categoria:'vacaciones'};
  reporte.empleados[0].totales.extra_dobles=1;reporte.empleados[0].totales.extra_triples=1;
  reporte.empleados[0].totales.autorizado=1;reporte.empleados[0].dias[0].falta=true;reporte.empleados[0].dias[0].justificada=true;
  const bases=new Map([[ana.id,{laborables:6,turno:{}}]]);
  const r=calcularPrenomina(reporte,[{id:1,empleado_id:ana.id,semanal_centavos:250000,hora_centavos:100}],{revisados:[ana.id],bases}),e=r.empleados[0];
  // Fase 6: el límite de 9 h a doble de 2026 deja el minuto autorizado a doble; prima y descanso se calculan como líneas, no como alertas.
  assert.equal(e.extras_dobles_centavos,3);assert.equal(e.extras_triples_centavos,0);assert.equal(e.alertas,undefined);
  assert(e.lineas.some(l=>l.tipo==='prima_dominical'&&l.centavos===10417));assert(e.lineas.some(l=>l.texto.startsWith('Descanso trabajado')&&l.centavos===83334));assert(e.lineas.some(l=>/prima vacacional/.test(l.detalle||'')));
 });
}finally{if(browser)await browser.close();if(server)server.detener();await pool.end();}
console.log(`Prenómina: ${pasadas} pasadas, ${fallidas} fallidas`);if(fallidas)process.exitCode=1;
