import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import puppeteer from 'puppeteer';
import { pool, actualizarModulosNegocioSuperadmin } from '../src/services/database.js';
import * as P from '../src/services/personalService.js';
import { crearTokenSesion } from '../src/services/session.js';
import { sumarDias, diaIso, descansoObligatorio, horasDeLaSemana, msLocal } from '../src/services/horasChecador.js';
import { local } from '../src/services/exportacionFormato.js';
import { arrancarServidor } from './lib-servidor.mjs';
const db=new URL(process.env.DATABASE_URL||'postgresql://x@nadie/no');
if(!['localhost','127.0.0.1','::1'].includes(db.hostname)||!db.pathname.startsWith('/test_'))throw Error('Requiere PostgreSQL local test_*');
const uno=async(sql,p)=>(await pool.query(sql,p)).rows[0];
const lunesDe=f=>sumarDias(f,1-diaIso(f));
const hoy=(await uno("SELECT to_char(NOW() AT TIME ZONE 'America/Matamoros','YYYY-MM-DD') AS hoy")).hoy;
let W=sumarDias(lunesDe(hoy),14);
while(Array.from({length:7},(_,i)=>descansoObligatorio(sumarDias(W,i))).some(Boolean))W=sumarDias(W,7);
const anterior=sumarDias(lunesDe(hoy),-14),siguiente=sumarDias(W,7);
const nid=randomUUID(),uid=randomUUID(),staff=randomUUID(),sup=randomUUID(),suc=randomUUID(),slug='calendario-'+randomUUID().slice(0,8);
let pasadas=0,fallidas=0,server,browser,antesHuella,antesCsv;
const t=async(nombre,fn)=>{try{await fn();pasadas++;console.log('OK '+nombre);}catch(e){fallidas++;console.error('FALLO '+nombre+' '+e.stack);}};
await pool.query('INSERT INTO negocios(id,nombre,slug) VALUES($1,$2,$2)',[nid,slug]);
for(const [id,nombre] of [[uid,'Administradora'],[staff,'Operador'],[sup,'Superadmin']])await pool.query("INSERT INTO usuarios(id,negocio_id,nombre,email,password_hash) VALUES($1,$2,$3,$4,'x')",[id,nid,nombre,slug+id+'@test.local']);
await pool.query("INSERT INTO usuario_negocios(usuario_id,negocio_id,rol) VALUES($1,$3,'admin'),($2,$3,'staff')",[uid,staff,nid]);
await pool.query('INSERT INTO administradores_plataforma(usuario_id,activo) VALUES($1,true)',[sup]);await actualizarModulosNegocioSuperadmin(nid,{personal:'activo'},sup);
await pool.query("INSERT INTO sucursales(id,negocio_id,nombre) VALUES($1,$2,'Sucursal Centro')",[suc,nid]);
const dias=[1,2,3,4,5,6].map(dia=>({dia,entrada:'08:00',salida:'16:00'}));
const empleados=[];
for(const [i,nombre] of ['Ana Torres','Luis García','Sofía Méndez','Diego Ruiz','Marina Castro'].entries()){
 const e=await P.crearEmpleado(nid,{numero:i+1,nombre,sucursal_id:suc,fecha_ingreso:i===0||i===4?'2026-01-01':W},{actorId:uid});empleados.push(e);
 if(i!==2&&i!==4)await P.asignarJornada(nid,e.id,{tipo:'diurna',vigente_desde:i===0?'2026-01-01':W,dias},{actorId:uid});
}
const [ana,luis,sofia,diego,marina]=empleados;
const cookie=id=>'xabor_sesion='+encodeURIComponent(crearTokenSesion({usuarioId:id,negocioId:nid,rol:id===staff?'staff':'admin'}));
const A='/api/personal/calendario',H='/api/personal/checador/horas',V='/api/personal/vacaciones';
try{
 server=await arrancarServidor({PORT:'4796'},{timeoutMs:30000});
 const api=async(path,body,actor=uid)=>{const r=await fetch(server.base+path,{method:body?'POST':'GET',headers:{Cookie:cookie(actor),'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});const texto=await r.text();let datos;try{datos=JSON.parse(texto);}catch{datos=texto;}return {status:r.status,datos,texto};};
 const semana=async(w=W)=>(await api(A+'?semana='+w)).datos;
 const celda=async(e,fecha)=>{const s=await semana(lunesDe(fecha));return s.empleados.find(x=>x.id===e.id).dias.find(d=>d.fecha===fecha);};
 const cambio=async(e,fecha,extra={})=>{const d=await celda(e,fecha);return {empleado_id:e.id,fecha,base:d.base,huella:d.huella,accion:'turno',tipo:'diurna',entrada:'09:00',salida:'17:00',...extra};};
 const guardar=(cambios,extra={})=>api(A,{clave:randomUUID(),origen:'dia',motivo:'Planeación de prueba',cambios,...extra});
 await t('1. la semana muestra la jornada habitual y los días todavía sin asignar',async()=>{
  const s=await semana();assert.equal(s.empleados.length,5);const a=s.empleados.find(e=>e.id===ana.id);assert.equal(a.dias[0].entrada,'08:00');assert.equal(a.dias[6].estado,'descanso');assert.equal(a.dias[0].origen,'habitual');
  assert.equal(s.empleados.find(e=>e.id===sofia.id).dias[0].estado,'sin_jornada');
  const r=await api(H+'?semana='+anterior);antesHuella=r.datos.cierre.huella;antesCsv=(await api(H+'.csv?semana='+anterior)).texto;
 });
 await t('2. asignar un día conserva el horario habitual y solo cambia esa fecha',async()=>{
  const p=await cambio(ana,W),r=await guardar([p]);assert.equal(r.status,201,r.texto);assert.equal(r.datos.guardados,1);
  const s=await semana(),a=s.empleados.find(e=>e.id===ana.id);assert.equal(a.dias[0].entrada,'09:00');assert.equal(a.dias[1].entrada,'08:00');assert.equal(a.dias[0].autor,'Administradora');
  assert.equal((await P.obtenerJornadas(nid,ana.id)).vigente.dias[0].entrada,'08:00');
 });
 await t('3. dos administradores sobre la misma versión no pisan el calendario',async()=>{
  const p=await cambio(ana,sumarDias(W,2));const rs=await Promise.all([guardar([p]),guardar([{...p,entrada:'10:00',salida:'18:00'}])]);assert.deepEqual(rs.map(r=>r.status).sort(),[201,409]);assert(rs.some(r=>r.datos.codigo==='CALENDARIO_CAMBIO'));
 });
 await t('4. reintentar la misma operación no duplica los días y rechaza otro contenido',async()=>{
  const p=await cambio(ana,sumarDias(W,3)),clave=randomUUID(),body={clave,origen:'dia',motivo:'Operación única',cambios:[p]};
  const rs=await Promise.all([api(A,body),api(A,body)]);assert.deepEqual(rs.map(r=>r.status).sort(),[200,201]);
  assert.equal((await api(A,{...body,motivo:'Otro motivo'})).datos.codigo,'OPERACION_CAMBIO');
  assert.equal(Number((await uno('SELECT count(*) FROM xecador_turnos_calendario WHERE negocio_id=$1 AND operacion_id=$2',[nid,clave])).count),1);
 });
 await t('5. un lote con una versión antigua se revierte completo',async()=>{
  const p=await cambio(ana,sumarDias(W,4)),q=await cambio(ana,sumarDias(W,5));await guardar([q]);
  const r=await guardar([p,q]);assert.equal(r.datos.codigo,'CALENDARIO_CAMBIO');assert.equal((await celda(ana,p.fecha)).base,null);
 });
 await t('6. el pasado, el año siguiente y una jornada ya iniciada no se reprograman',async()=>{
  const pasado=await cambio(ana,anterior);assert.equal((await guardar([pasado])).datos.codigo,'DIA_BLOQUEADO');
  const futuro=await cambio(ana,sumarDias(hoy,370));assert.equal((await guardar([futuro])).datos.codigo,'DIA_BLOQUEADO');
  const hoySinJornada=await cambio(marina,hoy,{entrada:'00:00',salida:'01:00'});assert.equal((await guardar([hoySinJornada])).datos.codigo,'TURNO_YA_EMPEZADO');
  await P.asignarJornada(nid,marina.id,{tipo:'diurna',vigente_desde:hoy,dias:[{dia:diaIso(hoy),entrada:'00:00',salida:'01:00'}]},{actorId:uid});
  assert.equal((await celda(marina,hoy)).editable,false);
 });
 await t('7. una entrada registrada impide mover el horario de hoy',async()=>{
  await api('/api/personal/checador/correcciones',{accion:'agregar',empleado_id:ana.id,tipo:'entrada',hora:hoy+'T00:01',motivo:'Entrada de prueba'});
  assert.match((await celda(ana,hoy)).bloqueo,/registró entrada/);
 });
 await t('8. turnos nocturnos se permiten; cruces de dos días se rechazan',async()=>{
  const mon=await cambio(ana,W,{tipo:'nocturna',entrada:'22:00',salida:'06:00'}),tue=await cambio(ana,sumarDias(W,1),{entrada:'05:00',salida:'13:00'});
  assert.equal((await guardar([mon,tue])).datos.codigo,'TURNOS_SUPERPUESTOS');
  const r=await guardar([mon,{...tue,entrada:'06:00',salida:'14:00'}]);assert.equal(r.status,201,r.texto);
  const h=(await api(H+'?semana='+W)).datos.empleados.find(e=>e.id===ana.id);assert.equal(h.dias[0].jornada.tipo,'nocturna');assert.equal(h.dias[0].jornada.entrada,'22:00');assert(h.dias[0].calendario);
 });
 await t('9. la validación de cruces también cubre domingo y la semana siguiente',async()=>{
  const sun=await cambio(diego,sumarDias(W,6),{tipo:'nocturna',entrada:'22:00',salida:'06:00'}),mon=await cambio(diego,siguiente,{entrada:'05:00',salida:'13:00'});
  assert.equal((await guardar([sun,mon])).datos.codigo,'TURNOS_SUPERPUESTOS');assert.equal((await guardar([sun])).status,201);
  await assert.rejects(P.asignarJornada(nid,diego.id,{tipo:'diurna',vigente_desde:siguiente,dias:dias.map(d=>({...d,entrada:'05:00',salida:'13:00'}))},{actorId:uid}),e=>e.codigo==='TURNOS_SUPERPUESTOS');
 });
 await t('10. horas y retardos usan el turno por fecha, sin alterar los cálculos anteriores',async()=>{
  const h=horasDeLaSemana({lunes:W,jornadas:[{tipo:'diurna',vigente_desde:'2026-01-01',dias}],calendario:[{id:1,fecha:W,accion:'turno',tipo:'diurna',entrada:'10:00',salida:'18:00'}],turnos:[{inicio:Date.parse(W+'T10:00:00-06:00'),entrada:Date.parse(W+'T10:00:00-06:00'),salida:Date.parse(W+'T18:00:00-06:00'),descansos:[],eventos:[],notas:new Set()}],ahora:sumarDias(W,8)+'T12:00:00Z'});
  assert.equal(h.dias[0].dentro,480);assert.equal(h.dias[0].retardo,0);
  assert.match((await api(H+'.csv?semana='+W)).texto,/Turno del calendario/);
  assert.equal((await guardar([await cambio(sofia,W,{entrada:'15:00',salida:'21:00'})])).status,201);
  assert((await api(H+'?semana='+W)).datos.empleados.find(e=>e.id===sofia.id).avisos.includes('sin_jornada'),'un calendario sin completar no oculta días sin jornada');
 });
 await t('11. vacaciones cuentan los días del calendario y no los descansos anteriores',async()=>{
  const cambios=[await cambio(luis,sumarDias(W,1),{accion:'descanso'}),await cambio(luis,sumarDias(W,2),{accion:'descanso'}),await cambio(luis,sumarDias(W,6),{entrada:'10:00',salida:'18:00'})];assert.equal((await guardar(cambios)).status,201);
  await api(V+'/movimientos',{clave:randomUUID(),empleado_id:luis.id,anio:Number(W.slice(0,4)),dias:10,motivo:'Saldo disponible de prueba'});
  const r=await api('/api/personal/ausencias',{clave:randomUUID(),empleado_id:luis.id,categoria:'vacaciones',desde:W,hasta:sumarDias(W,6),motivo:'Vacaciones autorizadas',aprobar:true});assert.equal(r.status,201,r.texto);
  assert.deepEqual(r.datos.solicitud.dias,[0,3,4,5,6].map(i=>sumarDias(W,i)));
  assert.equal((await api(V+'/saldo?empleado_id='+luis.id+'&anio='+W.slice(0,4))).datos.reservados,5);
 });
 await t('12. ni calendario ni jornada habitual pueden mover una ausencia aprobada',async()=>{
  const p=await cambio(luis,sumarDias(W,1),{accion:'turno'});assert.equal((await guardar([p])).datos.codigo,'DIA_BLOQUEADO');
  await assert.rejects(P.asignarJornada(nid,luis.id,{tipo:'diurna',vigente_desde:W,dias:dias.map(d=>({...d,entrada:'09:00',salida:'17:00'}))},{actorId:uid}),e=>e.codigo==='AUSENCIA_APROBADA');
 });
 await t('13. cambiar la jornada habitual invalida una pantalla vieja del calendario',async()=>{
  const fecha=sumarDias(W,21),p=await cambio(ana,fecha);await P.asignarJornada(nid,ana.id,{tipo:'diurna',vigente_desde:fecha,dias:dias.map(d=>({...d,entrada:'09:00',salida:'17:00'}))},{actorId:uid});
  assert.equal((await guardar([p])).datos.codigo,'CALENDARIO_CAMBIO');
 });
 await t('14. copiar prepara una vista previa y por defecto conserva los turnos del destino',async()=>{
  const p=await cambio(ana,sumarDias(siguiente,1),{entrada:'10:00',salida:'18:00'});await guardar([p]);
  const body={desde:W,hasta:siguiente,empleados:[ana.id]},r=await api(A+'/copiar',body);assert.equal(r.status,200,r.texto);assert.equal(r.datos.cambios.length,6);assert.equal(r.datos.omitidos.length,1);assert.equal((await celda(ana,siguiente)).origen,'habitual');
  const reemplazar=await api(A+'/copiar',{...body,reemplazar:true});assert.equal(reemplazar.datos.cambios.length,7);assert.equal(reemplazar.datos.conflictos.length,0);
 });
 await t('15. permisos, roles, módulo e identificadores del negocio se respetan en el calendario',async()=>{
  assert.equal((await api(A+'?semana='+W,null,staff)).status,403);assert.equal((await api(A+'/historial?empleado_id='+randomUUID()+'&fecha='+W)).status,404);
  const sin=await fetch(server.base+A+'?semana='+W);assert.equal(sin.status,401);
  const r=await guardar([await cambio(ana,sumarDias(W,4))],{negocio_id:randomUUID()});assert.equal(r.status,201,r.texto);
  await actualizarModulosNegocioSuperadmin(nid,{personal:'suspendido'},sup);try{assert.equal((await api(A+'?semana='+W)).status,403);}finally{await actualizarModulosNegocioSuperadmin(nid,{personal:'activo'},sup);}
 });
 await t('16. validaciones rechazan fechas, horarios y lotes ambiguos sin guardar',async()=>{
  const p=await cambio(ana,sumarDias(W,4));
  assert.equal((await guardar([{...p,fecha:'2026-02-30'}])).status,400);assert.equal((await guardar([{...p,entrada:'08:00',salida:'03:00'}])).datos.codigo,'HORARIO_INVALIDO');   // Fase 7: a. m. por p. m. (el tipo ya no se elige)
  assert.equal((await guardar([p,p])).datos.codigo,'CAMBIOS_INVALIDOS');assert.equal((await guardar([{...p,huella:null}])).datos.codigo,'VERSION_REQUERIDA');
 });
 await t('17. la planeación futura no cambia la huella ni el CSV de una semana pasada',async()=>{
  assert.equal((await api(H+'?semana='+anterior)).datos.cierre.huella,antesHuella);
  assert.equal((await api(H+'.csv?semana='+anterior)).texto,antesCsv);
 });
 await t('18. historia y CSV conservan el autor y un plan por fecha, sin fórmulas ejecutables',async()=>{
  const h=await api(A+'/historial?empleado_id='+ana.id+'&fecha='+W);assert(h.datos.historial.length>=2);assert.equal(h.datos.historial[0].autor,'Administradora');
  const csv=await api('/api/personal/calendario.csv?semana='+W);assert.equal(csv.status,200);assert.match(csv.texto,/^\ufeff?Fecha/);assert.match(csv.texto,/22:00,06:00,nocturna,Calendario/);
  const bytes=new Uint8Array(await (await fetch(server.base+'/api/personal/calendario.csv?semana='+W,{headers:{Cookie:cookie(uid)}})).arrayBuffer());assert.deepEqual([...bytes.slice(0,3)],[239,187,191]);
  for(const tabla of ['xecador_calendario_operaciones','xecador_turnos_calendario'])await assert.rejects(pool.query('DELETE FROM '+tabla+' WHERE negocio_id=$1',[nid]),/solo inserción/);
 });

 browser=await puppeteer.launch({headless:true,args:['--no-sandbox']});const page=await browser.newPage(),errores=[];page.on('pageerror',e=>errores.push(e.message));
 await page.setCookie({name:'xabor_sesion',value:cookie(uid).split('=')[1],url:server.base});await page.setViewport({width:1280,height:1000});await page.goto(server.base+'/personal',{waitUntil:'networkidle0'});await page.waitForFunction(()=>!!window.XaborCalendario);
 await page.click('#tab-turnos');await page.waitForFunction(()=>document.querySelector('#ct-tabla [data-ct-empleado]'));
 for(let i=0;i<(Date.parse(W)-Date.parse(lunesDe(hoy)))/604800000;i++){await page.click('#ct-siguiente');await page.waitForNetworkIdle();}
 const fila=e=>`[data-ct-empleado="${e.id}"]`,celdaUi=(e,fecha)=>fila(e)+` [data-fecha="${fecha}"]`;
 const capturas=resolve('informes/personal-calendario');mkdirSync(capturas,{recursive:true});
 await t('19. el calendario semanal muestra cambios, descanso y ausencias a 1280 px',async()=>{
  assert.equal((await page.$$('#ct-tabla [data-ct-empleado]')).length,5);assert.match(await page.$eval(celdaUi(ana,W),e=>e.textContent),/22:00.*06:00/);assert.equal(await page.$eval(celdaUi(luis,W)+' b',e=>e.textContent),'V');
  assert.equal(await page.$$eval('#ct-tabla .ct-fila',f=>f.every(e=>e.scrollWidth<=e.clientWidth)),true);
  await page.click(celdaUi(luis,W));assert.equal(await page.$eval('#ct-dia-guardar',e=>e.disabled),true);assert.match(await page.$eval('#ct-dia-contexto',e=>e.textContent),/Ver ausencia aprobada/);await page.click('[data-ct-cerrar="ct-dia-dialogo"]');
 });
 await t('20. cambiar solo esta semana requiere elegir a alguien, permite marcar descansos y pregunta antes de guardar',async()=>{
  await page.click('#ct-asignar');await page.waitForSelector('#ct-asignar-dialogo[open]');assert.equal(await page.$eval('#ct-asignar-guardar',e=>e.disabled),true);
  await page.click('#ct-asignar-todos');assert.equal((await page.$$('#ct-asignar-equipo input:checked')).length,4,'el periodo aprobado de Luis queda fuera de la asignación');await page.click('#ct-asignar-todos');
  // Fase 3: los siete días vienen marcados y cada quien conserva su descanso base; aquí se pide «los que no marqué, descanso».
  await page.click(`#ct-asignar-equipo input[value="${sofia.id}"]`);await page.click('#ct-asignar-dias input[value="5"]');await page.click('#ct-asignar-dias input[value="6"]');await page.click('[name=ct-asignar-modo][value=descanso]');
  for(const [id,v] of [['ct-asignar-entrada','12:00'],['ct-asignar-salida','20:00']])await page.$eval('#'+id,(e,v)=>e.value=v,v);
  assert.match(await page.$eval('#ct-asignar-resumen',e=>e.textContent),/5 turnos y 2 descansos/);await page.click('#ct-asignar-guardar');
  assert.match(await page.$eval('#ct-asignar-confirmar',e=>e.textContent),/^Esto cambiará el horario de 1 persona\. ¿Continuar\?$/);await page.click('#ct-asignar-guardar');await page.waitForFunction(()=>!document.getElementById('ct-asignar-dialogo').open);
  const s=await semana(),e=s.empleados.find(x=>x.id===sofia.id);assert.equal(e.dias[0].entrada,'12:00');assert.equal(e.dias[5].estado,'descanso');
  const r=await api(H+'?semana='+W);assert(!r.datos.empleados.find(x=>x.id===sofia.id).avisos.includes('sin_jornada'));
  const directorio=(await P.listarEmpleados(nid)).find(x=>x.id===sofia.id);assert.equal(directorio.usa_calendario,true);assert(!directorio.faltantes.includes('jornada'));
 });
 await t('21. tocar un día lo cambia y volver a la jornada habitual conserva los dos eventos',async()=>{
  const fecha=sumarDias(W,3);await page.click(celdaUi(ana,fecha));await page.waitForSelector('#ct-dia-dialogo[open]');
  await page.$eval('#ct-dia-entrada',e=>e.value='11:00');await page.$eval('#ct-dia-salida',e=>e.value='19:00');await page.click('#ct-dia-guardar');await page.waitForFunction(()=>!document.getElementById('ct-dia-dialogo').open);
  assert.equal((await celda(ana,fecha)).entrada,'11:00');await page.click(celdaUi(ana,fecha));await page.select('#ct-dia-accion','habitual');await page.click('#ct-dia-guardar');await page.waitForFunction(()=>!document.getElementById('ct-dia-dialogo').open);
  assert.equal((await celda(ana,fecha)).origen,'habitual');assert.equal((await celda(ana,fecha)).entrada,'08:00');
 });
 await t('22. copiar desde la pantalla muestra los siete días antes de guardarlos',async()=>{
  await page.click('#ct-siguiente');await page.waitForNetworkIdle();await page.click('#ct-copiar');await page.waitForSelector('#ct-copiar-dialogo[open]');
  await page.click('#ct-copiar-todos');assert.equal((await page.$$('#ct-copiar-equipo input:checked')).length,5);await page.click('#ct-copiar-todos');
  await page.click(`#ct-copiar-equipo input[value="${sofia.id}"]`);await page.click('#ct-copiar-preparar');await page.waitForFunction(()=>!document.getElementById('ct-copiar-guardar').disabled);
  assert.match(await page.$eval('#ct-copiar-resumen',e=>e.textContent),/7 días/);await page.click('#ct-copiar-guardar');await page.waitForFunction(()=>!document.getElementById('ct-copiar-dialogo').open);
  assert.equal((await celda(sofia,siguiente)).entrada,'12:00');assert.equal((await celda(sofia,sumarDias(siguiente,6))).estado,'descanso');
 });
 await t('23. a 390 px los siete días quedan en una fila y el historial se puede leer',async()=>{
  await page.click('#ct-anterior');await page.waitForNetworkIdle();await page.setViewport({width:390,height:844});
  const geometria=await page.$eval(fila(ana),e=>({nombre:e.querySelector('[role=rowheader]').getBoundingClientRect().width,tops:[...e.querySelectorAll('.ct-dia')].map(x=>x.getBoundingClientRect().top),cabe:e.scrollWidth<=e.clientWidth}));
  assert(geometria.nombre>270);assert(Math.max(...geometria.tops)-Math.min(...geometria.tops)<1);assert(geometria.cabe);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await page.waitForFunction(()=>document.getElementById('aviso').classList.contains('oculto'));
  await (await page.$('#turnos .bloque')).screenshot({path:resolve(capturas,'calendario-390.png')});
  await page.click(celdaUi(ana,W));await page.$eval('#ct-dia-historial',e=>e.parentElement.open=true);await page.waitForFunction(()=>document.getElementById('ct-dia-historial').textContent.includes('Administradora'));
  await page.screenshot({path:resolve(capturas,'editar-dia-390.png')});await page.click('[data-ct-cerrar="ct-dia-dialogo"]');
  await page.setViewport({width:1280,height:1000});await (await page.$('#turnos .bloque')).screenshot({path:resolve(capturas,'calendario-1280.png')});
 });
 await t('24. nombres y notas se muestran como texto y la reversa con historia no borra nada',async()=>{
  await P.actualizarEmpleado(nid,ana.id,{nombre:'<img src=x onerror="window.__ctXss=1">'},{actorId:uid});await page.click('#ct-recargar');await page.waitForNetworkIdle();assert.equal((await page.$$('#ct-tabla img')).length,0);assert.equal(await page.evaluate(()=>window.__ctXss),undefined);
  await P.actualizarEmpleado(nid,ana.id,{nombre:'=1+1'},{actorId:uid});assert.match((await api('/api/personal/calendario.csv?semana='+W)).texto,/'=1\+1/);
  const q=await pool.connect();try{await assert.rejects(q.query(readFileSync(new URL('../migrations/170_personal_calendario_down.sql',import.meta.url),'utf8')),/conservar la migración 170/);}finally{await q.query('ROLLBACK');q.release();}
  assert(Number((await uno('SELECT count(*) FROM xecador_turnos_calendario WHERE negocio_id=$1',[nid])).count)>0);
 });
 await t('25. no hay errores de JavaScript en la operación del calendario',()=>assert.deepEqual(errores,[]));
 await t('26. otro negocio no puede ver, copiar ni modificar el calendario de estas personas',async()=>{
  const otro=randomUUID(),admin=randomUUID(),nombre='otro-'+randomUUID().slice(0,8);
  await pool.query('INSERT INTO negocios(id,nombre,slug) VALUES($1,$2,$2)',[otro,nombre]);await pool.query("INSERT INTO usuarios(id,negocio_id,nombre,email,password_hash) VALUES($1,$2,'Otro admin',$3,'x')",[admin,otro,nombre+'@test.local']);
  await pool.query("INSERT INTO usuario_negocios(usuario_id,negocio_id,rol) VALUES($1,$2,'admin')",[admin,otro]);await actualizarModulosNegocioSuperadmin(otro,{personal:'activo'},sup);
  const cab={Cookie:'xabor_sesion='+encodeURIComponent(crearTokenSesion({usuarioId:admin,negocioId:otro,rol:'admin'})),'Content-Type':'application/json'};
  const r=await fetch(server.base+A+'?semana='+W,{headers:cab});assert.equal(r.status,200);assert.deepEqual((await r.json()).empleados,[]);
  const p=await cambio(ana,sumarDias(W,4));
  for(const [path,body] of [[A,{clave:randomUUID(),origen:'dia',motivo:'Intento entre negocios',cambios:[p]}],[A+'/copiar',{desde:W,hasta:siguiente,empleados:[ana.id]}]])assert.equal((await fetch(server.base+path,{method:'POST',headers:cab,body:JSON.stringify(body)})).status,404);
  assert.equal((await fetch(server.base+A+'/historial?empleado_id='+ana.id+'&fecha='+W,{headers:cab})).status,404);
 });
 await t('27. una respuesta atrasada no reemplaza el calendario de la nueva semana',async()=>{
  const viejo=await semana(W);let retenida;await page.setRequestInterception(true);
  const interceptar=req=>{if(req.url().includes('/calendario?semana='+siguiente))retenida=req;else req.continue();};page.on('request',interceptar);
  await page.click('#ct-siguiente');for(let i=0;i<50&&!retenida;i++)await new Promise(r=>setTimeout(r,20));assert(retenida);
  await page.click('#ct-siguiente');await page.waitForFunction(()=>!!document.querySelector('#ct-tabla [data-ct-empleado]'));
  await retenida.respond({status:200,contentType:'application/json',body:JSON.stringify(viejo)});await page.waitForNetworkIdle();
  assert.equal(await page.$eval('#ct-tabla .ct-dia',e=>e.dataset.fecha),sumarDias(W,14));assert.deepEqual(errores,[]);
  page.off('request',interceptar);await page.setRequestInterception(false);
 });
 await t('28. una hora inexistente por el cambio de horario no se guarda como otro turno',async()=>{
  let fecha;for(let i=1;i<=366;i++){const candidata=sumarDias(hoy,i);if(local(msLocal(candidata,'02:30')).hora.slice(0,5)!=='02:30'){fecha=candidata;break;}}
  assert(fecha);const p=await cambio(ana,fecha,{tipo:'nocturna',entrada:'02:30',salida:'06:00'});assert.equal((await guardar([p])).datos.codigo,'HORARIO_INEXISTENTE');
 });
 await t('29. el modo de consulta detiene la planeación y conserva los turnos y cálculos guardados',async()=>{
  const consulta=await arrancarServidor({PORT:'4797',XABOR_CALENDARIO_ESCRITURA:'false'},{timeoutMs:30000});
  try{
   const cab={Cookie:cookie(uid),'Content-Type':'application/json'},r=await fetch(consulta.base+A+'?semana='+W,{headers:cab}),d=await r.json();assert.equal(r.status,200);assert.equal(d.solo_lectura,true);assert(d.empleados.every(e=>e.dias.every(d=>!d.editable)));assert.equal(d.empleados.find(e=>e.id===ana.id).dias[0].entrada,'22:00');
   const p=await cambio(ana,sumarDias(W,4)),n=Number((await uno('SELECT count(*) FROM xecador_turnos_calendario WHERE negocio_id=$1',[nid])).count);
   const no=await fetch(consulta.base+A,{method:'POST',headers:cab,body:JSON.stringify({clave:randomUUID(),origen:'dia',motivo:'No se guardará',cambios:[p]})});assert.equal(no.status,503);assert.equal((await no.json()).codigo,'CALENDARIO_SOLO_LECTURA');
   assert.equal(Number((await uno('SELECT count(*) FROM xecador_turnos_calendario WHERE negocio_id=$1',[nid])).count),n);
   const horas=await fetch(consulta.base+H+'?semana='+W,{headers:cab});assert.equal(horas.status,200);assert.equal((await horas.json()).empleados.find(e=>e.id===ana.id).dias[0].jornada.entrada,'22:00');
  }finally{consulta.detener();}
 });
}finally{if(browser)await browser.close();if(server)server.detener();await pool.end();}
console.log(`RESULTADO ${pasadas} pasadas, ${fallidas} fallidas`);process.exit(fallidas?1:0);
