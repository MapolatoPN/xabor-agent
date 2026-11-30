// Regresiones de la auditoría: base LOCAL exclusiva test_*, API y navegador reales.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import puppeteer from 'puppeteer';
import { pool, actualizarModulosNegocioSuperadmin } from '../src/services/database.js';
import * as P from '../src/services/personalService.js';
import * as C from '../src/services/checadorService.js';
import { crearTokenSesion } from '../src/services/session.js';
import { conZonaPersonal } from '../src/services/contextoPersonal.js';
import { local } from '../src/services/exportacionFormato.js';
import { sumarDias, msLocal } from '../src/services/horasChecador.js';
import { arrancarServidor } from './lib-servidor.mjs';
const db=new URL(process.env.DATABASE_URL || 'postgresql://x@nadie/no');
if (!['localhost','127.0.0.1','::1'].includes(db.hostname) || !db.pathname.startsWith('/test_')) throw Error('Requiere una base local test_*');
console.log('Preparando base local de Personal Pro');
pool.options.connectionTimeoutMillis=5000;
const uno=async(sql,p)=>(await pool.query(sql,p)).rows[0];
let ok=0,fallos=0,server,browser;
async function t(nombre,fn) { try {await fn();ok++;console.log('OK '+nombre);} catch(e) {fallos++;console.error('FALLO '+nombre+' '+e.stack);} }
const nid=randomUUID(),uid=randomUUID(),suc=randomUUID(),superid=randomUUID();
const slug='personal-pro-'+randomUUID().slice(0,8);
await pool.query('INSERT INTO negocios(id,nombre,slug) VALUES($1,$2,$2)',[nid,slug]);
await pool.query("INSERT INTO usuarios(id,negocio_id,nombre,email,password_hash) VALUES($1,$2,'Admin de prueba',$3,'x')",[uid,nid,slug+'@test.local']);
await pool.query("INSERT INTO usuario_negocios(usuario_id,negocio_id,rol) VALUES($1,$2,'admin')",[uid,nid]);
await pool.query("INSERT INTO usuarios(id,negocio_id,nombre,email,password_hash) VALUES($1,$2,'Superadmin de prueba',$3,'x')",[superid,nid,slug+'-super@test.local']);
await pool.query('INSERT INTO administradores_plataforma(usuario_id,activo) VALUES($1,true)',[superid]);
await actualizarModulosNegocioSuperadmin(nid,{personal:'activo'},superid);
await pool.query("INSERT INTO sucursales(id,negocio_id,nombre) VALUES($1,$2,'Sucursal de prueba')",[suc,nid]);
const jornada=[1,2,3,4,5,6].map(dia=>({dia,entrada:'08:00',salida:'16:00'}));
const crear=async(numero,nombre)=>{
 const e=await P.crearEmpleado(nid,{numero,nombre,sucursal_id:suc,fecha_ingreso:'2026-01-01'},{actorId:uid});
 await P.asignarJornada(nid,e.id,{tipo:'diurna',vigente_desde:'2026-01-01',dias:jornada},{actorId:uid}); return e;
};
const e=await crear(1,'Ana Prueba');
const {pin}=await P.asignarPin(nid,e.id,{actorId:uid});
const disp=await C.crearDispositivo(nid,{nombre:'Tablet prueba',sucursal_id:suc},{actorId:uid});
const vinculo=await C.vincularDispositivo(disp.codigo);
const tablet=await C.autenticarDispositivo(vinculo.token);
const cookie='xabor_sesion='+encodeURIComponent(crearTokenSesion({usuarioId:uid,negocioId:nid,rol:'admin'}));
const insertar=async(empleado,tipo,hora,revision=[])=>uno(`INSERT INTO xecador_checadas
 (negocio_id,empleado_id,sucursal_id,dispositivo_id,tipo,hora_oficial,clave,foto,revision)
 VALUES($1,$2,$3,$4,$5,$6,$7,'no_requerida',$8) RETURNING id`,[nid,empleado,suc,tablet.id,tipo,hora,randomUUID(),revision]);
await insertar(e.id,'entrada','2026-11-02T08:00:00-06:00');
await insertar(e.id,'salida','2026-11-02T16:00:00-06:00');
const p1=await insertar(e.id,'entrada','2026-11-03T08:00:00-06:00',['pin_no_valido']);
const p2=await insertar(e.id,'salida','2026-11-03T16:00:00-06:00',['pin_no_valido']);
try {
 server=await arrancarServidor({PORT:'4793'},{timeoutMs:30000});
 const api=async(ruta,cuerpo,admin=false)=>{
  const r=await fetch(server.base+ruta,{method:cuerpo?'POST':'GET',headers:{'Content-Type':'application/json',...(admin?{Cookie:cookie}:{Authorization:'Bearer '+vinculo.token})},body:cuerpo?JSON.stringify(cuerpo):undefined});
  return {status:r.status,body:await r.json(),headers:r.headers};
 };
 let pase,huella;
 await t('1. pendientes se separan de horas computables en API y CSV',async()=>{
  const r=await api('/api/personal/checador/horas?semana=2026-11-02',null,true);
  assert.equal(r.status,200);const a=r.body.empleados.find(x=>x.id===e.id);
  assert.equal(a.totales.trabajado,480);assert.equal(a.totales.pendientes,480);
  assert(a.avisos.includes('pendiente_revision'));
  const csv=await fetch(server.base+'/api/personal/checador/horas.csv?semana=2026-11-02',{headers:{Cookie:cookie}});
  assert.match(await csv.text(),/Horas pendientes de revisión/);
 });
 await t('2. un reingreso conserva las faltas y horas programadas históricas',async()=>{
  const b=await crear(2,'Baja y reingreso');
  await P.darDeBajaEmpleado(nid,b.id,{fecha:'2026-11-04',tipo:'renuncia',actorId:uid});
  const antes=(await api('/api/personal/checador/horas?semana=2026-11-02',null,true)).body.empleados.find(x=>x.id===b.id);
  assert.equal(antes.totales.programado,960);assert.equal(antes.totales.faltas,2);
  await P.reactivarEmpleado(nid,b.id,{actorId:uid});
  const despues=(await api('/api/personal/checador/horas?semana=2026-11-02',null,true)).body.empleados.find(x=>x.id===b.id);
  assert.equal(despues.totales.programado,960);assert.equal(despues.totales.faltas,2);
 });
 await t('3. la zona horaria se mantiene aislada entre peticiones concurrentes',async()=>{
  const instante='2026-07-01T05:30:00Z';
  const fechas=await Promise.all(['America/Matamoros','America/Mexico_City'].map(z=>conZonaPersonal(z,async()=>{await new Promise(r=>setTimeout(r,15));return local(instante).fecha;})));
  assert.deepEqual(fechas,['2026-07-01','2026-06-30']);
  await pool.query("INSERT INTO configuracion(negocio_id,clave,valor) VALUES($1,'timezone','America/Mexico_City') ON CONFLICT(negocio_id,clave) DO UPDATE SET valor=EXCLUDED.valor",[nid]);
  const c=await insertar(e.id,'entrada',instante);
  const r=await api('/api/personal/checador/checadas?fecha=2026-06-30',null,true);
  assert.equal(r.headers.get('x-xabor-timezone'),'America/Mexico_City');assert(r.body.checadas.some(x=>Number(x.id)===Number(c.id)));
  await pool.query("UPDATE configuracion SET valor='America/Matamoros' WHERE negocio_id=$1 AND clave='timezone'",[nid]);
 });
 await t('4. semana con pendientes no puede aceptarse; desacuerdo pide motivo',async()=>{
  pase=(await api('/api/checador/identificar',{pin})).body.pase;
  const r=await api('/api/checador/semana',{pase,semana:'2026-11-02'});assert.equal(r.status,200);huella=r.body.empleado.huella;
  const aceptar=await api('/api/checador/semana/responder',{pase,semana:'2026-11-02',huella,decision:'aceptada'});
  assert.equal(aceptar.body.codigo,'SEMANA_PENDIENTE');
  const no=await api('/api/checador/semana/responder',{pase,semana:'2026-11-02',huella,decision:'en_desacuerdo'});assert.equal(no.body.codigo,'COMENTARIO_REQUERIDO');
 });
 await t('5. revisar permite aceptar; una corrección exige nueva aceptación',async()=>{
  for(const p of [p1,p2]) await C.marcarRevisada(nid,p.id,{nota:'Registro confirmado',actorId:uid});
  const r=await api('/api/checador/semana',{pase,semana:'2026-11-02'});assert.equal(r.body.empleado.totales.trabajado,960);
  huella=r.body.empleado.huella;
  assert.equal((await api('/api/checador/semana/responder',{pase,semana:'2026-11-02',huella,decision:'aceptada'})).status,201);
  const aceptada=(await api('/api/personal/checador/horas?semana=2026-11-02',null,true)).body.empleados.find(x=>x.id===e.id);
  assert.equal(aceptada.aceptacion.estado,'aceptada');
  const corregir=await api('/api/personal/checador/correcciones',{accion:'modificar',checada_id:Number(p2.id),base:null,tipo:'salida',hora:'2026-11-03T15:45',motivo:'Salida verificada'},true);
  assert.equal(corregir.status,201);
  const cambiada=(await api('/api/personal/checador/horas?semana=2026-11-02',null,true)).body.empleados.find(x=>x.id===e.id);
  assert.equal(cambiada.aceptacion.estado,'requiere_nueva_aceptacion');
  const vieja=await api('/api/checador/semana/responder',{pase,semana:'2026-11-02',huella,decision:'aceptada'});assert.equal(vieja.body.codigo,'SEMANA_CAMBIO');
 });
 await t('6. el desacuerdo llega al administrador y no se borra de la base',async()=>{
  const r=await api('/api/checador/semana',{pase,semana:'2026-11-02'});
  assert.equal((await api('/api/checador/semana/responder',{pase,semana:'2026-11-02',huella:r.body.empleado.huella,decision:'en_desacuerdo',comentario:'Revisar mi salida del martes'})).status,201);
  const semana=(await api('/api/personal/checador/horas?semana=2026-11-02',null,true)).body.empleados.find(x=>x.id===e.id);
  assert.equal(semana.aceptacion.estado,'en_desacuerdo');assert.match(semana.aceptacion.comentario,/martes/);
  await assert.rejects(pool.query('DELETE FROM xecador_aceptaciones WHERE negocio_id=$1',[nid]));
 });
 await t('7. incidencias clasificadas y aislamiento de la tablet',async()=>{
  const r=await api('/api/personal/checador/ajustes-dia',{empleado_id:e.id,fecha:'2026-11-04',tipo:'falta',justificada:true,categoria:'vacaciones',motivo:'Vacaciones acordadas',base:null},true);
  assert.equal(r.status,201);assert.equal(r.body.ajuste.categoria,'vacaciones');
  assert.equal((await api('/api/checador/semana',{pase:'inventado',semana:'2026-11-02'})).status,401);
  assert.equal((await api('/api/checador/semana',{pase,semana:'2099-01-05'})).status,400);
 });
 browser=await puppeteer.launch({headless:true,args:['--no-sandbox']});
 const capturas=resolve(process.env.XECADOR_CAPTURAS || 'informes/personal-pro');mkdirSync(capturas,{recursive:true});
 await t('8. tablet recarga sin internet, conserva y sincroniza su checada una vez',async()=>{
  const page=await browser.newPage();await page.setViewport({width:768,height:1024});
  await page.evaluateOnNewDocument(token=>localStorage.setItem('xecador_tablet_token',token),vinculo.token);
  await page.goto(server.base+'/checador',{waitUntil:'networkidle0'});
  await page.evaluate(async()=>{await navigator.serviceWorker.ready;});
  await page.reload({waitUntil:'networkidle0'});
  await page.setOfflineMode(true);await page.reload({waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>document.body.dataset.pantalla==='p-pin');
  await page.evaluate(p=>{PIN=p;identificar();},pin);
  await page.waitForFunction(()=>document.body.dataset.pantalla==='p-sin-conexion');
  await page.click('#s-acciones [data-accion="entrada"]');
  await page.waitForFunction(()=>document.body.dataset.pantalla==='p-resultado');
  assert.equal(await page.evaluate(async()=>(await leerPendientes()).length),1);
  await page.screenshot({path:resolve(capturas,'tablet-sin-conexion.png')});
  await page.setOfflineMode(false);await page.evaluate(()=>sincronizarPendientes());
  await page.waitForFunction(async()=>(await leerPendientes()).length===0);
  assert.equal(Number((await uno("SELECT count(*) FROM xecador_checadas WHERE negocio_id=$1 AND origen='sin_conexion'",[nid])).count),1);
  await page.close();
 });
 await t('9. reportes legibles y sin desborde en escritorio y celular',async()=>{
  const page=await browser.newPage();const errores=[];page.on('pageerror',e=>errores.push(e.message));
  await page.setCookie({name:'xabor_sesion',value:cookie.split('=')[1],url:server.base});
  for(const width of [1280,390]) {
   await page.setViewport({width,height:1000});await page.goto(server.base+'/personal',{waitUntil:'networkidle0'});
   await page.click('#tab-checador');await page.waitForSelector('.horas-emp');
   await page.evaluate(()=>{HS_LUNES='2026-11-02';return cargarHoras();});
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
   assert.equal(await page.$eval('body',e=>getComputedStyle(e).backgroundColor),'rgb(248, 249, 250)');
   assert.match(await page.$eval('#hs-resumen',e=>e.innerText),/Horas computables/);
   await page.type('#hs-buscar','Ana Prueba');
   assert.equal(await page.$$eval('.horas-emp',es=>es.length),1);
   await page.$eval('#hs-buscar',e=>{e.value='';e.dispatchEvent(new Event('input'));});
   await page.evaluate(()=>document.getElementById('ch-horas-bloque').scrollIntoView());
   await page.screenshot({path:resolve(capturas,`semana-${width}.png`)});
  }
  assert.deepEqual(errores,[]);await page.close();
 });
 await t('10. el empleado revisa y acepta desde la tablet; se limpia su información al salir',async()=>{
  const hoy=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Matamoros'}).format(new Date());
  const dow=new Date(hoy+'T12:00:00Z').getUTCDay() || 7;
  const lunes=sumarDias(hoy,1-dow-7);
  await insertar(e.id,'entrada',new Date(msLocal(lunes,'08:00')).toISOString());
  const salida=await insertar(e.id,'salida',new Date(msLocal(lunes,'16:00')).toISOString());
  const corregir=await api('/api/personal/checador/correcciones',{accion:'modificar',checada_id:Number(salida.id),tipo:'salida',hora: lunes+'T15:50',motivo:'Salida confirmada con el empleado',base:null},true);
  assert.equal(corregir.status,201);
  const page=await browser.newPage();await page.setViewport({width:768,height:1100});
  await page.evaluateOnNewDocument(token=>localStorage.setItem('xecador_tablet_token',token),vinculo.token);
  await page.goto(server.base+'/checador',{waitUntil:'networkidle0'});
  await page.evaluate(p=>{PIN=p;identificar();},pin);
  await page.waitForFunction(()=>document.body.dataset.pantalla==='p-confirmar');
  await page.click('#c-semana');await page.waitForFunction(()=>document.body.dataset.pantalla==='p-semana');
  await page.click('#semana-anterior');
  await page.waitForFunction(l=>SEMANA_EMPLEADO?.semana.lunes!==l,{},lunes);
  await page.click('#semana-siguiente');
  await page.waitForFunction(l=>SEMANA_EMPLEADO?.semana.lunes===l,{},lunes);
  assert.match(await page.$eval('#semana-cambios',e=>e.textContent),/Salida confirmada con el empleado/);
  assert.equal(await page.$eval('#semana-correcciones',e=>e.open),true);
  await page.setViewport({width:390,height:667});
  await page.$eval('#p-semana',e=>e.scrollIntoView({block:'start'}));
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  assert(await page.$eval('#p-semana h1',e=>e.getBoundingClientRect().top>=0),'el inicio de una semana larga debe poder verse en pantalla pequeña');
  await page.setViewport({width:768,height:1100});
  await page.screenshot({path:resolve(capturas,'tablet-revisar-semana.png'),fullPage:true});
  await page.click('#semana-aceptar');await page.waitForFunction(()=>document.body.dataset.pantalla==='p-resultado');
  assert.equal(await page.$eval('#r-texto',e=>e.textContent),'Semana aceptada');
  await page.evaluate(()=>alInicio());
  assert.equal(await page.$eval('#semana-titulo',e=>e.textContent),'');
  assert.equal(await page.evaluate(()=>SEMANA_EMPLEADO),null);
  const semana=(await api('/api/personal/checador/horas?semana='+lunes,null,true)).body.empleados.find(x=>x.id===e.id);
  assert.equal(semana.aceptacion.estado,'aceptada');
  const csv=await fetch(server.base+`/api/personal/checador/exportar.csv?desde=${lunes}&hasta=${sumarDias(lunes,6)}&empleado_id=${e.id}`,{headers:{Cookie:cookie}});
  assert.match(await csv.text(),/Aceptada/);
  await P.darDeBajaEmpleado(nid,e.id,{tipo:'renuncia',actorId:uid});
  const historica=(await api('/api/personal/checador/horas?semana='+lunes,null,true)).body.empleados.find(x=>x.id===e.id);
  assert.equal(historica.aceptacion.estado,'aceptada','una baja posterior no cambia la semana aceptada');
  await P.reactivarEmpleado(nid,e.id,{actorId:uid});
  await page.close();
 });
 await t('11. una respuesta tardía nunca muestra la semana de la persona anterior',async()=>{
  const page=await browser.newPage();
  await page.evaluateOnNewDocument(token=>localStorage.setItem('xecador_tablet_token',token),vinculo.token);
  await page.goto(server.base+'/checador',{waitUntil:'networkidle0'});
  await page.evaluate(p=>{PIN=p;identificar();},pin);
  await page.waitForFunction(()=>document.body.dataset.pantalla==='p-confirmar');
  await page.setRequestInterception(true);
  page.on('request',r=>{if(r.url().endsWith('/api/checador/semana'))setTimeout(()=>r.continue().catch(()=>{}),400);else r.continue().catch(()=>{});});
  await page.evaluate(()=>{abrirMiSemana();alInicio();});
  await page.waitForFunction(()=>!ENVIANDO);
  assert.equal(await page.evaluate(()=>document.body.dataset.pantalla),'p-pin');
  assert.equal(await page.evaluate(()=>SEMANA_EMPLEADO),null);
  await page.close();
 });
 await t('12. la reversa se niega a perder respuestas o incidencias ya utilizadas',async()=>{
  const antes=Number((await uno('SELECT count(*) FROM xecador_aceptaciones')).count);
  const client=await pool.connect();
  try {
   await assert.rejects(client.query(readFileSync(new URL('../migrations/167_personal_semanas_down.sql',import.meta.url),'utf8')),/conservar la migración 167/);
  } finally {await client.query('ROLLBACK');client.release();}
  assert.equal(Number((await uno('SELECT count(*) FROM xecador_aceptaciones')).count),antes);
 });
} finally {if(browser) await browser.close();if(server) server.detener();await pool.end();}
console.log(`RESULTADO ${ok} pasadas, ${fallos} fallidas`);process.exit(fallos?1:0);
