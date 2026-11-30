// Clasificación visual sobre el reporte real; solo PostgreSQL local desechable.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import puppeteer from 'puppeteer';
import { asistenciaDelDia, asistenciaDelEmpleado, coincideAsistencia, fechaDeCorte } from '../panel/personal-asistencia-modelo.js';
import { horasDeLaSemana, sumarDias } from '../src/services/horasChecador.js';
import { pool, actualizarModulosNegocioSuperadmin } from '../src/services/database.js';
import * as P from '../src/services/personalService.js';
import * as C from '../src/services/checadorService.js';
import { crearAusencia } from '../src/services/ausenciasPersonal.js';
import { crearTokenSesion } from '../src/services/session.js';
import { arrancarServidor } from './lib-servidor.mjs';

const db=new URL(process.env.DATABASE_URL||'postgresql://x@nadie/no');
if(!['localhost','127.0.0.1','::1'].includes(db.hostname)||!db.pathname.startsWith('/test_'))throw Error('Requiere base local test_*');
let pasadas=0,fallidas=0,server,browser;
const t=async(nombre,fn)=>{try{await fn();pasadas++;console.log('OK '+nombre);}catch(e){fallidas++;console.error('FALLO '+nombre+' '+e.stack);}};
const W='2026-11-02',hoy='2026-11-30',domingo='2026-11-08';
const jornada=[{vigente_desde:'2026-01-01',tipo:'diurna',dias:[1,2,3,4,5,6].map(dia=>({dia,entrada:'08:00',salida:'16:00'}))}];
const turno=(fecha,entrada='08:00',salida='16:00')=>({inicio:Date.parse(`${fecha}T${entrada}:00-06:00`),entrada:Date.parse(`${fecha}T${entrada}:00-06:00`),salida:Date.parse(`${fecha}T${salida}:00-06:00`),descansos:[],notas:new Set(),eventos:[]});
const turnos=Array.from({length:6},(_,i)=>turno(sumarDias(W,i)));
const calcular=extra=>horasDeLaSemana({lunes:W,ahora:'2026-11-30T12:00:00Z',jornadas:jornada,turnos,...extra});
const resumir=h=>asistenciaDelEmpleado({id:'prueba',dias:h.dias},{hoy,domingo});
try{
 await t('1. semana cumplida exige todas las jornadas y no cuenta el descanso como falta',()=>{
  const r=resumir(calcular());assert.equal(r.tipo,'cumplida');assert.equal(r.asistencias,6);assert.equal(r.programados,6);assert.equal(r.dias[6].tipo,'descanso');
 });
 await t('2. una ausencia sin justificar impide marcar la semana como cumplida',()=>{
  const r=resumir(calcular({turnos:turnos.filter((_,i)=>i!==1)}));assert.equal(r.tipo,'faltas');assert.equal(r.faltas,1);assert.equal(r.asistencias,5);
 });
 await t('3. permiso y vacaciones se separan de la asistencia, también en días futuros',()=>{
  const ausencias=[{id:randomUUID(),categoria:'permiso',motivo:'Permiso acordado',dias:['2026-11-04'],desde:'2026-11-04',hasta:'2026-11-04',version:1}];
  const h=calcular({ausencias,turnos:turnos.filter((_,i)=>i!==2)}),r=resumir(h);
  assert.equal(r.tipo,'justificada');assert.equal(r.asistencias,5);assert.equal(r.justificadas,1);assert.equal(r.faltas,0);assert.equal(r.dias[2].simbolo,'P');
  assert.equal(asistenciaDelDia({...h.dias[2],fecha:'2026-12-04',falta:false,ausencia:{categoria:'vacaciones'}},hoy).simbolo,'V');
  const mixto=resumir(calcular({ausencias,turnos:turnos.filter((_,i)=>i!==1&&i!==2)}));assert.equal(mixto.tipo,'faltas');assert.equal(coincideAsistencia(mixto,'justificada'),true);
 });
 await t('4. retardo, salida anticipada y horas extra no completan la jornada que faltó',()=>{
  const h=calcular({turnos:turnos.map((t,i)=>i===1?turno('2026-11-03','08:15','16:15'):t),ajustes:[{fecha:'2026-11-03',tipo:'extra',minutos:15}]});
  assert.equal(h.dias[1].trabajado,480);assert.equal(resumir(h).tipo,'parcial');assert.equal(resumir(h).dias[1].titulo,'Retardo');
  const temprano=calcular({turnos:turnos.map((t,i)=>i===1?turno('2026-11-03','08:00','15:45'):t)});assert.equal(resumir(temprano).dias[1].titulo,'Salida antes de tiempo');
 });
 await t('5. checadas pendientes o incompletas nunca se muestran como jornada cumplida',()=>{
  const pendientes=structuredClone(turnos);pendientes[0].eventos=[{revisar:['pin_no_valido']}];
  const h=calcular({turnos:pendientes});assert.equal(resumir(h).tipo,'revision');assert.equal(resumir(h).dias[0].tipo,'revision');
  const incompletos=structuredClone(turnos);incompletos[0].salida=null;assert.equal(resumir(calcular({turnos:incompletos})).tipo,'revision');
 });
 await t('6. días futuros, la jornada de hoy y un turno nocturno abierto siguen pendientes',()=>{
  const actual=calcular({ahora:'2026-11-03T15:00:00Z',turnos:[turnos[0]]});
  const r=asistenciaDelEmpleado({dias:actual.dias},{hoy:'2026-11-03',domingo});
  assert.equal(r.faltas,0);assert.equal(r.dias[1].titulo,'Sin entrada todavía');assert.equal(r.dias[2].tipo,'programado');assert.equal(r.tipo,'curso');
  assert.equal(asistenciaDelDia({...actual.dias[0],en_curso:true,falta:false,turnos:[{entrada:'2026-11-03T04:00:00Z',salida:null}]},'2026-11-03').tipo,'curso');
 });
 await t('7. altas, bajas, falta de jornada y festivos conservan su significado',()=>{
  const h=calcular({periodos:[{desde:'2026-11-04',hasta:null}],turnos:turnos.slice(2)}),r=resumir(h);
  assert.equal(r.dias[0].tipo,'no_laboraba');assert.equal(r.faltas,0);assert.equal(r.programados,4);
  assert.equal(resumir(calcular({jornadas:[],turnos:[]})).tipo,'revision');
  const festivo={...h.dias[0],empleado:true,festivo:'Festivo',sin_jornada:false};assert.equal(asistenciaDelDia(festivo,hoy).tipo,'descanso');
  assert.equal(asistenciaDelDia({...festivo,turnos:[{}]},hoy).tipo,'fuera_jornada');
 });
 await t('8. la vista usa la fecha del reporte y no modifica los datos ni las huellas',()=>{
  const h=calcular(),antes=structuredClone(h);resumir(h);assert.deepEqual(h,antes);
  const r={generado:'2026-07-01T05:30:00Z',timezone:'America/Mexico_City'};
  assert.equal(fechaDeCorte(r,'2030-01-01'),'2026-06-30');assert.equal(fechaDeCorte({...r,timezone:'America/Matamoros'},'2030-01-01'),'2026-07-01');
 });

 const nid=randomUUID(),uid=randomUUID(),sup=randomUUID(),suc=randomUUID(),slug='asistencia-'+randomUUID().slice(0,8);
 await pool.query('INSERT INTO negocios(id,nombre,slug) VALUES($1,$2,$2)',[nid,slug]);
 for(const [id,nombre] of [[uid,'Administrador'],[sup,'Superadmin']])await pool.query("INSERT INTO usuarios(id,negocio_id,nombre,email,password_hash) VALUES($1,$2,$3,$4,'x')",[id,nid,nombre,slug+id+'@test.local']);
 await pool.query("INSERT INTO usuario_negocios(usuario_id,negocio_id,rol) VALUES($1,$2,'admin')",[uid,nid]);
 await pool.query('INSERT INTO administradores_plataforma(usuario_id,activo) VALUES($1,true)',[sup]);
 await actualizarModulosNegocioSuperadmin(nid,{personal:'activo'},sup);
 await pool.query("INSERT INTO sucursales(id,negocio_id,nombre) VALUES($1,$2,'Sucursal Centro')",[suc,nid]);
 const disp=await C.crearDispositivo(nid,{nombre:'Tablet Centro',sucursal_id:suc},{actorId:uid});
 const empleados=[];
 for(const [i,nombre] of ['Ana Torres','Luis García','Sofía Méndez','Diego Ruiz','Marina Castro','Elena Hernández','Raúl Vega'].entries()){
  const e=await P.crearEmpleado(nid,{numero:i+1,nombre,sucursal_id:suc,fecha_ingreso:'2026-01-01'},{actorId:uid});empleados.push(e);
  if(i===5)continue;
  await P.asignarJornada(nid,e.id,{...jornada[0]},{actorId:uid});
  for(let dia=0;dia<6;dia++){
   if((i===1&&dia===1)||(i===3&&dia===2))continue;
   for(const [tipo,hora] of [['entrada',i===2&&dia===1?'08:15':'08:00'],['inicio_descanso','12:00'],['fin_descanso','12:30'],['salida',i===6&&dia===1?'15:45':'16:00']]){
    await pool.query(`INSERT INTO xecador_checadas(negocio_id,empleado_id,sucursal_id,dispositivo_id,tipo,hora_oficial,clave,foto,revision)
     VALUES($1,$2,$3,$4,$5,$6,$7,'no_requerida',$8)`,[nid,e.id,suc,disp.dispositivo.id,tipo,`${sumarDias(W,dia)}T${hora}:00-06:00`,randomUUID(),i===4&&dia===1?['pin_no_valido']:[]]);
   }
  }
 }
 await crearAusencia(nid,{clave:randomUUID(),empleado_id:empleados[3].id,categoria:'permiso',desde:'2026-11-04',hasta:'2026-11-04',motivo:'Permiso personal autorizado',aprobar:true},{actorId:uid});
 server=await arrancarServidor({PORT:'4795'},{timeoutMs:30000});browser=await puppeteer.launch({headless:true,args:['--no-sandbox']});
 const page=await browser.newPage(),errores=[];page.on('pageerror',e=>errores.push(e.message));
 await page.setViewport({width:1280,height:1000});
 const cookie='xabor_sesion='+encodeURIComponent(crearTokenSesion({usuarioId:uid,negocioId:nid,rol:'admin'}));
 await page.setCookie({name:'xabor_sesion',value:cookie.split('=')[1],url:server.base});
 await page.goto(server.base+'/personal',{waitUntil:'networkidle0'});await page.waitForFunction(()=>!!window.XaborAsistenciaSemanal);
 await page.click('#tab-checador');await page.waitForFunction(()=>!!HORAS_REPORTE);
 const cambiarSemana=async semana=>{await page.evaluate(semana=>{HS_LUNES=semana;return cargarHoras();},semana);};
 await cambiarSemana(W);
 const fila=id=>`[data-as-empleado="${id}"]`;
 const capturas=resolve('informes/personal-asistencia');mkdirSync(capturas,{recursive:true});
 await t('9. el reporte real distingue completa, falta, retardo, permiso, revisión y salida anticipada',async()=>{
  assert.equal((await page.$$('#as-matriz [data-as-empleado]')).length,7);
  for(const [indice,label] of [[0,'Semana cumplida'],[1,'Con faltas'],[2,'Con incidencias'],[3,'Con ausencia justificada'],[4,'Por revisar'],[5,'Por revisar'],[6,'Con incidencias']])assert.match(await page.$eval(fila(empleados[indice].id),e=>e.textContent),new RegExp(label));
  assert.equal(await page.$eval(fila(empleados[3].id)+' [data-fecha="2026-11-04"] .larga',e=>e.textContent),'Permiso');
  assert.equal((await page.$$eval('#as-contadores strong',els=>els.map(e=>e.textContent))).join(','),'1,1,2');
  assert.equal(await page.$$eval('#as-matriz .as-fila',filas=>filas.every(f=>f.scrollWidth<=f.clientWidth)),true,'las columnas caben dentro del gráfico en escritorio');
  await (await page.$('.asistencia')).screenshot({path:resolve(capturas,'semana-1280.png')});
 });
 await t('10. filtros y búsqueda se aplican al gráfico y a las tarjetas del mismo reporte',async()=>{
  await page.select('#as-filtro','faltas');assert.equal((await page.$$('#as-matriz [data-as-empleado]')).length,1);assert.equal((await page.$$('#hs-lista details')).length,1);
  assert.equal((await page.$$eval('#as-contadores strong',els=>els.map(e=>e.textContent))).join(','),'0,1,0');
  await page.select('#as-filtro','todos');await page.type('#hs-buscar','Sofia');assert.equal((await page.$$('#as-matriz [data-as-empleado]')).length,1);
  assert.match(await page.$eval('#as-matriz',e=>e.textContent),/Sofía/);await page.$eval('#hs-buscar',e=>{e.value='';e.dispatchEvent(new Event('input'));});
  await page.click('#hs-incidencias');assert(await page.$(fila(empleados[6].id)),'Solo con incidencias incluye salidas anticipadas');await page.click('#hs-incidencias');
 });
 await t('11. cada casilla explica la incidencia y el nombre abre las horas de esa persona',async()=>{
  await page.click(fila(empleados[1].id)+' [data-fecha="2026-11-03"]');await page.waitForSelector('#as-detalle:not(.oculto)');
  assert.match(await page.$eval('#as-detalle',e=>e.textContent),/Falta sin justificar/);
  await page.evaluate(()=>[...document.querySelectorAll('#as-detalle button')].find(b=>b.textContent==='Ver horas del empleado').click());
  assert.equal(await page.$eval(`#hs-lista details[data-empleado="${empleados[1].id}"]`,e=>e.open),true);
  await page.click(fila(empleados[3].id)+' [data-fecha="2026-11-04"]');assert.match(await page.$eval('#as-detalle',e=>e.textContent),/Permiso personal autorizado/);
 });
 await t('12. a 390 px los siete días caben y conservan nombres, fechas y etiquetas accesibles',async()=>{
  await page.setViewport({width:390,height:844});await page.evaluate(()=>window.XaborAsistenciaSemanal.limpiar());await page.evaluate(()=>pintarHoras(HORAS_EMPLEADOS));
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  assert.equal(await page.$eval(fila(empleados[0].id),e=>e.scrollWidth<=e.clientWidth),true);
  const geometria=await page.$eval(fila(empleados[0].id),e=>({nombre:e.querySelector('[role=rowheader]').getBoundingClientRect().width,filas:[...e.querySelectorAll('.as-dia')].map(c=>c.getBoundingClientRect().top)}));
  assert(geometria.nombre>270);assert(Math.max(...geometria.filas)-Math.min(...geometria.filas)<1,'los siete días comparten la misma fila');
  assert.match(await page.$eval(fila(empleados[2].id)+' [data-fecha="2026-11-03"]',e=>e.getAttribute('aria-label')),/Sofía Méndez.*Retardo/);
  await (await page.$('.asistencia')).screenshot({path:resolve(capturas,'semana-390.png')});
 });
 await t('13. cambiar de semana descarta una respuesta antigua y limpia el detalle anterior',async()=>{
  const reporte=await page.evaluate(()=>structuredClone(HORAS_REPORTE));let retenida;
  await page.setRequestInterception(true);
  const interceptar=req=>{if(req.url().includes('/checador/horas?semana=2026-11-02'))retenida=req;else req.continue();};
  page.on('request',interceptar);
  await page.evaluate(()=>{HS_LUNES='2026-11-02';void cargarHoras();});
  for(let n=0;n<50&&!retenida;n++)await new Promise(r=>setTimeout(r,20));assert(retenida);
  await cambiarSemana('2026-11-09');await retenida.respond({status:200,contentType:'application/json',body:JSON.stringify(reporte)});
  await page.waitForNetworkIdle();assert.match(await page.$eval('#as-matriz .as-encabezado',e=>e.textContent),/Lun 9/);
  assert.equal(await page.$eval('#as-detalle',e=>e.classList.contains('oculto')),true);
  page.off('request',interceptar);await page.setRequestInterception(false);
 });
 await t('14. un fallo de conexión o una semana vacía no conserva cifras anteriores',async()=>{
  await page.setRequestInterception(true);const interceptar=req=>req.url().includes('/checador/horas?')?req.respond({status:503,contentType:'application/json',body:JSON.stringify({error:'Conexión de prueba no disponible'})}):req.continue();page.on('request',interceptar);
  await cambiarSemana('2026-11-16');assert.equal((await page.$$('#as-matriz [data-as-empleado]')).length,0);assert.equal(await page.$eval('#hs-cierre',e=>e.textContent),'');assert.match(await page.$eval('#hs-error',e=>e.textContent),/Conexión/);
  page.off('request',interceptar);await page.setRequestInterception(false);
  await cambiarSemana('2025-11-24');assert.match(await page.$eval('#as-vacio',e=>e.textContent),/Nadie trabajaba/);
 });
 await t('15. nombres con HTML se muestran como texto y no se ejecutan',async()=>{
  await cambiarSemana(W);await page.evaluate(()=>{const e=structuredClone(HORAS_EMPLEADOS);e[0].nombre='<img src=x onerror="window.__asXss=1">';pintarHoras(e);});
  assert.equal((await page.$$('#as-matriz img')).length,0);assert.equal(await page.evaluate(()=>window.__asXss),undefined);
 });
 await t('16. no hay errores de JavaScript en el recorrido',()=>assert.deepEqual(errores,[]));
}finally{if(browser)await browser.close();if(server)server.detener();await pool.end();}
console.log(`RESULTADO ${pasadas} pasadas, ${fallidas} fallidas`);process.exit(fallidas?1:0);
