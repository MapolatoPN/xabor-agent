// Fase 4 del rediseño de Personal: pestañas nuevas y «Hoy». Solo PostgreSQL local desechable.
// Nombres genéricos de prueba; ninguna persona real.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import puppeteer from 'puppeteer';
import { estadoDeHoy, programadoHoy, resumenDeHoy } from '../panel/personal-hoy-modelo.js';
import { VISTAS, asistenciaDelDia } from '../panel/personal-asistencia-modelo.js';
import { descansoObligatorio, sumarDias } from '../src/services/horasChecador.js';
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
const espera=ms=>new Promise(r=>setTimeout(r,ms));

// Un día fijo (martes 3 de noviembre de 2026, 12:30 en Matamoros) con un caso de cada estado.
const H='2026-11-03',iso=h=>`${H}T${h}:00-06:00`,hora=s=>s.slice(11,16);
const base={fecha:H,empleado:true,festivo:null,jornada:{tipo:'diurna',entrada:'08:00',salida:'16:00'},sin_jornada:false,turnos:[],retardo:0,salida_antes:0,falta:false,justificada:false,sin_llegar:false,en_curso:false,pendientes:0,incompletos:0,notas:[],ajustes:{extra:null,falta:null}};
const persona=(numero,nombre,dia)=>({id:'e'+numero,numero,nombre,sucursal:'Sucursal Centro',dias:[{...base,...dia}]});
const FIJO={generado:'2026-11-03T18:30:00Z',timezone:'America/Matamoros',semana:{lunes:'2026-11-02',domingo:'2026-11-08'},empleados:[
 persona(1,'Ana Torres',{turnos:[{entrada:iso('07:58'),salida:null,descansos:[]}],en_curso:true}),
 persona(2,'Luis García',{turnos:[{entrada:iso('08:12'),salida:null,descansos:[]}],en_curso:true,retardo:12}),
 persona(3,'Sofía Méndez',{sin_llegar:true}),
 persona(4,'Diego Ruiz',{turnos:[{entrada:iso('08:00'),salida:null,descansos:[{desde:iso('12:00'),hasta:null}]}],en_curso:true}),
 persona(5,'Marina Castro',{jornada:{tipo:'diurna',entrada:'06:00',salida:'12:00'},turnos:[{entrada:iso('06:00'),salida:iso('12:05'),descansos:[]}]}),
 persona(6,'Elena Hernández',{jornada:null}),
 persona(7,'Raúl Vega',{ausencia:{categoria:'vacaciones',motivo:'Vacaciones de fin de año'}}),
 persona(8,'Carmen Díaz',{jornada:{tipo:'diurna',entrada:'04:00',salida:'10:00'},falta:true}),
 persona(9,'Jorge Ramos',{jornada:{tipo:'mixta',entrada:'15:00',salida:'22:00'}}),
 persona(10,'Pablo Ortiz',{jornada:null,sin_jornada:true}),
 persona(11,'Nora Silva',{empleado:false,jornada:null}),
]};
const ESPERADO=[
 [8,'falta','🔴','Faltó'],[3,'sin_llegar','🔴','No ha llegado'],[2,'tarde','🟡','Llegó tarde (12 min)'],[4,'descanso_turno','🔵','En descanso'],
 [1,'llego','🟢','Llegó 07:58'],[5,'salio','✅','Ya salió'],[9,'por_entrar','⏳','Entra a las 15:00'],[10,'sin_horario','⚪','Sin horario'],
 [7,'ausencia','⚪','Vacaciones hoy'],[6,'descansa','⚪','Descansa hoy'],
];
const RESUMEN='4 de 7 ya llegaron · 1 tarde · 1 no ha llegado · 1 falta';

try{
 await t('1. cada persona tiene un solo estado de hoy, primero lo que pide atención',()=>{
  const r=resumenDeHoy(FIJO.empleados,H,hora);
  assert.deepEqual(r.filas.map(f=>[f.empleado.numero,f.tipo,f.icono,f.texto]),ESPERADO);
  assert.equal(r.filas.some(f=>f.empleado.numero===11),false,'quien todavía no era empleado no aparece');
  assert.equal(r.filas.find(f=>f.tipo==='descanso_turno').detalle,'Desde las 12:00');
  assert.equal(r.filas.find(f=>f.tipo==='salio').detalle,'A las 12:05');
  assert.equal(r.filas.find(f=>f.tipo==='sin_llegar').detalle,'Entra a las 08:00');
  assert.equal(r.filas.find(f=>f.tipo==='ausencia').detalle,'Vacaciones de fin de año');
  assert.equal(r.filas.find(f=>f.tipo==='sin_horario').detalle,'Captúralo en Equipo › ⋯ › Cambiar horario');
 });
 await t('2. el resumen cuenta solo a quien le toca hoy',()=>{
  const r=resumenDeHoy(FIJO.empleados,H,hora);
  assert.equal(r.texto,RESUMEN);assert.deepEqual([r.programados,r.llegaron,r.tarde,r.sin_llegar,r.faltas],[7,4,1,1,1]);
  assert.equal(resumenDeHoy([FIJO.empleados[5],FIJO.empleados[6]],H,hora).texto,'Hoy nadie tiene turno programado');
  const dos=resumenDeHoy([persona(1,'A',{sin_llegar:true}),persona(2,'B',{sin_llegar:true}),persona(3,'C',{falta:true}),persona(4,'D',{falta:true})],H,hora);
  assert.equal(dos.texto,'0 de 4 ya llegaron · 2 no han llegado · 2 faltas');
  assert.equal(resumenDeHoy([],H,hora).texto,'Hoy nadie tiene turno programado');
 });
 await t('3. checar sin que le toque dice por qué no le tocaba; un retardo se conserva al salir',()=>{
  const turno=[{entrada:iso('09:00'),salida:null,descansos:[]}];
  assert.equal(estadoDeHoy({...base,jornada:null,turnos:turno},hora).detalle,'En su día de descanso');
  assert.equal(estadoDeHoy({...base,jornada:null,sin_jornada:true,turnos:turno},hora).detalle,'Sin horario capturado');
  assert.equal(estadoDeHoy({...base,festivo:'Descanso obligatorio',turnos:turno},hora).detalle,'En descanso obligatorio');
  assert.equal(estadoDeHoy({...base,ausencia:{categoria:'permiso'},turnos:turno},hora).detalle,'Tenía permiso hoy');
  const salio=estadoDeHoy({...base,retardo:12,turnos:[{entrada:iso('08:12'),salida:iso('16:00'),descansos:[]}]},hora);
  assert.equal(salio.texto,'Ya salió');assert.equal(salio.detalle,'A las 16:00 · Llegó tarde (12 min)');
  // Volvió del descanso: ya no está «En descanso».
  assert.equal(estadoDeHoy({...base,turnos:[{entrada:iso('08:00'),salida:null,descansos:[{desde:iso('12:00'),hasta:iso('12:30')}]}]},hora).tipo,'llego');
 });
 await t('4. falta justificada, festivo y día sin ser empleado',()=>{
  const j=estadoDeHoy({...base,falta:true,justificada:true,ajustes:{falta:{motivo:'Cita médica'}}},hora);
  assert.deepEqual([j.tipo,j.texto,j.detalle],['ausencia','Falta justificada','Cita médica']);
  assert.equal(resumenDeHoy([persona(1,'A',{falta:true,justificada:true})],H,hora).faltas,0);
  assert.deepEqual([estadoDeHoy({...base,festivo:'Descanso obligatorio'},hora).texto,estadoDeHoy({...base,festivo:'Descanso obligatorio'},hora).detalle],['Descansa hoy','Descanso obligatorio']);
  assert.equal(programadoHoy({...base,festivo:'X'}),false);assert.equal(programadoHoy({...base,ausencia:{categoria:'permiso'}}),false);assert.equal(programadoHoy(base),true);
  assert.equal(estadoDeHoy({...base,empleado:false},hora),null);assert.equal(estadoDeHoy(undefined,hora),null);
 });
 await t('5. el modelo de Hoy no modifica el reporte',()=>{
  const antes=structuredClone(FIJO);resumenDeHoy(FIJO.empleados,H,hora);assert.deepEqual(FIJO,antes);
 });
 await t('6. Asistencia: cinco estados con palabra; «revisar» es un borde, no un sexto estado',()=>{
  assert.deepEqual(VISTAS,['asistio','tarde','falto','permiso','descanso']);
  const d={fecha:'2026-11-03',empleado:true,jornada:{entrada:'08:00',salida:'16:00'},turnos:[{}],retardo:0,salida_antes:0,dentro:480,programado:480,notas:[]};
  const v=(dia,hoy='2026-11-30')=>{const a=asistenciaDelDia(dia,hoy);return [a.vista,a.palabra,a.corta,a.revisar];};
  assert.deepEqual(v(d),['asistio','Asistió','Asistió',false]);
  assert.deepEqual(v({...d,retardo:12,dentro:468}),['tarde','Tarde','Tarde',false]);
  assert.deepEqual(v({...d,salida_antes:15,dentro:465}),['tarde','Salió antes','Salió',false]);
  assert.deepEqual(v({...d,turnos:[],falta:true}),['falto','Faltó','Faltó',false]);
  assert.deepEqual(v({...d,turnos:[],ausencia:{categoria:'permiso'}}),['permiso','Permiso','Perm.',false]);
  assert.deepEqual(v({...d,turnos:[],ausencia:{categoria:'vacaciones'}}),['permiso','Vacaciones','Vacac.',false]);
  assert.deepEqual(v({...d,turnos:[],jornada:null}),['descanso','Descanso','Desc.',false]);
  assert.deepEqual(v({...d,pendientes:480}),['asistio','Asistió','Asistió',true]);
  assert.deepEqual(v({...d,turnos:[],jornada:null,sin_jornada:true}),['descanso','Sin horario','Sin hor.',true]);
  assert.deepEqual(v({...d,turnos:[]},'2026-11-03'),[null,'','',false]);
  assert.deepEqual(v({...d,fecha:'2026-12-03',turnos:[]}),[null,'','',false]);
  for(const dia of [d,{...d,retardo:5},{...d,turnos:[],falta:true},{...d,turnos:[],jornada:null},{...d,en_curso:true},{...d,turnos:[],empleado:false},{...d,incompletos:1}]){
   const a=asistenciaDelDia(dia,'2026-11-30');assert(a.vista===null||VISTAS.includes(a.vista),`vista fuera de las cinco: ${a.vista}`);
  }
 });

 // Solo para las mordidas del modelo: no hace falta abrir el navegador.
 if(process.env.SOLO_MODELO==='1'){console.log(`RESULTADO ${pasadas} pasadas, ${fallidas} fallidas`);await pool.end();process.exit(fallidas?1:0);}

 // Datos reales: negocio, sucursal, tablet y seis personas con nombres de prueba.
 const ahora=new Date(),hoy=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Matamoros',year:'numeric',month:'2-digit',day:'2-digit'}).format(ahora);
 const diaHoy=new Date(hoy+'T12:00:00Z').getUTCDay()||7,otroDia=diaHoy%7+1;
 // Una semana ya terminada dentro de los 31 días de «Para resolver», y en ella un día laborable de Diego que no sea
 // descanso obligatorio (el tercer lunes de noviembre lo es).
 const W=sumarDias(sumarDias(hoy,-14),-(diaHoy-1));
 const WD=[0,1,2,3,4,5,6].map(i=>sumarDias(W,i)).find(f=>(new Date(f+'T12:00:00Z').getUTCDay()||7)!==otroDia&&!descansoObligatorio(f));
 const nid=randomUUID(),uid=randomUUID(),sup=randomUUID(),suc=randomUUID(),slug='hoy-'+randomUUID().slice(0,8);
 await pool.query('INSERT INTO negocios(id,nombre,slug) VALUES($1,$2,$2)',[nid,slug]);
 for(const [id,nombre] of [[uid,'Administrador'],[sup,'Superadmin']])await pool.query("INSERT INTO usuarios(id,negocio_id,nombre,email,password_hash) VALUES($1,$2,$3,$4,'x')",[id,nid,nombre,slug+id+'@test.local']);
 await pool.query("INSERT INTO usuario_negocios(usuario_id,negocio_id,rol) VALUES($1,$2,'admin')",[uid,nid]);
 await pool.query('INSERT INTO administradores_plataforma(usuario_id,activo) VALUES($1,true)',[sup]);
 await actualizarModulosNegocioSuperadmin(nid,{personal:'activo'},sup);
 await pool.query("INSERT INTO sucursales(id,negocio_id,nombre) VALUES($1,$2,'Sucursal Centro')",[suc,nid]);
 const disp=await C.crearDispositivo(nid,{nombre:'Tablet Centro',sucursal_id:suc},{actorId:uid});
 const E={};
 for(const [i,nombre] of ['Ana Torres','Luis García','Sofía Méndez','Diego Ruiz','Elena Hernández'].entries())E[nombre.split(' ')[0]]=await P.crearEmpleado(nid,{numero:i+1,nombre,sucursal_id:suc,fecha_ingreso:'2026-01-01'},{actorId:uid});
 const jornada=dias=>({vigente_desde:'2026-01-01',tipo:'diurna',dias:dias.map(dia=>({dia,entrada:'08:00',salida:'16:00'}))});
 const todos=[1,2,3,4,5,6,7];
 await P.asignarJornada(nid,E.Sofía.id,jornada(todos.filter(d=>d!==diaHoy)),{actorId:uid});   // descansa hoy
 await P.asignarJornada(nid,E.Diego.id,jornada(todos.filter(d=>d!==otroDia)),{actorId:uid});   // trabaja hoy, con permiso
 await P.asignarJornada(nid,E.Elena.id,jornada(todos.filter(d=>d!==otroDia)),{actorId:uid});   // trabaja hoy y ya checó
 const checar=(e,tipo,cuando,revision=[])=>pool.query(`INSERT INTO xecador_checadas(negocio_id,empleado_id,sucursal_id,dispositivo_id,tipo,hora_oficial,clave,foto,revision)
  VALUES($1,$2,$3,$4,$5,$6,$7,'no_requerida',$8)`,[nid,e.id,suc,disp.dispositivo.id,tipo,cuando,randomUUID(),revision]);
 // Ana: sin horario, entró hace dos minutos y salió a descanso hace uno. Además, un día por revisar hace dos semanas.
 await checar(E.Ana,'entrada',new Date(ahora-120000).toISOString());await checar(E.Ana,'inicio_descanso',new Date(ahora-60000).toISOString());
 await checar(E.Ana,'entrada',`${WD}T08:00:00-06:00`,['pin_no_valido']);await checar(E.Ana,'salida',`${WD}T16:00:00-06:00`);
 await checar(E.Elena,'entrada',new Date(ahora-120000).toISOString());
 await crearAusencia(nid,{clave:randomUUID(),empleado_id:E.Diego.id,categoria:'permiso',desde:hoy,hasta:hoy,motivo:'Permiso por trámite',aprobar:true},{actorId:uid});

 server=await arrancarServidor({PORT:'4790'},{timeoutMs:30000});browser=await puppeteer.launch({headless:true,args:['--no-sandbox']});
 const page=await browser.newPage(),errores=[];page.on('pageerror',e=>errores.push(e.message));
 await page.setViewport({width:1280,height:1000});
 const sesion=crearTokenSesion({usuarioId:uid,negocioId:nid,rol:'admin'});
 await page.setCookie({name:'xabor_sesion',value:sesion,url:server.base});
 const listo=async(p,waitUntil='networkidle0')=>{await p.goto(server.base+'/personal',{waitUntil});await p.waitForFunction(()=>!!window.XaborHoy&&document.querySelectorAll('#hoy-lista .hoy-fila').length>0);};
 await t('6b. la página abre y pinta Hoy sin tocar nada',()=>listo(page));
 const capturas=resolve('informes/personal-hoy');mkdirSync(capturas,{recursive:true});
 const filaDe=id=>`#hoy-lista [data-hoy-empleado="${id}"]`;

 await t('7. abre en Hoy y las pestañas van en el orden nuevo',async()=>{
  const tabs=await page.$$eval('#pestanas [role=tab]',ts=>ts.map(b=>[b.id,b.firstChild.textContent.trim(),b.getAttribute('aria-selected')]));
  assert.deepEqual(tabs,[['tab-hoy','Hoy','true'],['tab-turnos','Horarios','false'],['tab-checador','Asistencia','false'],['tab-ausencias','Permisos y vacaciones','false'],['tab-prenomina','Prenómina','false'],['tab-empleados','Equipo','false']]);
  const visibles=await page.$$eval('main section, body > section, section[id]',ss=>ss.filter(s=>['hoy','turnos','checador','ausencias','prenomina','directorio'].includes(s.id)&&!s.classList.contains('oculto')).map(s=>s.id));
  assert.deepEqual(visibles,['hoy']);
  assert.equal(await page.evaluate(()=>PESTANA),'hoy');
 });
 await t('8. Hoy con datos reales: una fila por persona y el resumen del día',async()=>{
  const reporte=await page.evaluate(()=>api(`${CH}/horas?semana=${lunesLocal(hoyLocal())}`).then(r=>r.datos));
  const festivo=reporte.empleados.find(e=>e.id===E.Elena.id).dias.find(d=>d.fecha===hoy).festivo;
  const estado=async e=>page.$eval(filaDe(e.id),f=>[f.className.match(/hoy-(\w+)$/)[1],f.querySelector('.hoy-icono').textContent,f.querySelector('.hoy-estado b').textContent,f.querySelector('.hoy-estado small')?.textContent||'']);
  assert.equal((await page.$$('#hoy-lista .hoy-fila')).length,5);
  const ana=await estado(E.Ana);assert.deepEqual(ana.slice(0,3),['descanso_turno','🔵','En descanso']);assert.match(ana[3],/Desde las .* · Sin horario capturado/);
  assert.deepEqual((await estado(E.Luis)).slice(0,3),['sin_horario','⚪','Sin horario']);
  assert.equal((await estado(E.Sofía))[2],'Descansa hoy');
  if(!festivo){
   assert.deepEqual(await estado(E.Diego),['ausencia','⚪','Permiso hoy','Permiso por trámite']);
   const elena=await estado(E.Elena);assert(['llego','tarde'].includes(elena[0]),elena.join(' '));assert.match(elena[2],/^Llegó/);
   assert.match(await page.$eval('#hoy-resumen',e=>e.textContent),/^1 de 1 ya llegaron/);
  }else console.log('   (hoy es descanso obligatorio: se omiten las filas que dependen de la jornada)');
  assert.match(await page.$eval('#hoy-actualizado',e=>e.textContent),/^Actualizado a las .* · se actualiza solo cada minuto\.$/);
  assert.equal(await page.$eval('#hoy-fecha',e=>e.textContent),await page.evaluate(h=>fechaCorta(h),hoy));
 });
 await t('9. «Tienes N cosas por resolver» es el mismo número de la pestaña y lleva a la lista',async()=>{
  await page.waitForFunction(()=>!document.getElementById('hoy-resolver').classList.contains('oculto'));
  const n=Number(await page.$eval('#tab-avisos',e=>e.textContent)||0);
  assert(n>0,'el día por revisar de Ana cuenta');
  assert.equal(await page.$eval('#hoy-resolver',e=>e.textContent),`Tienes ${n} ${n===1?'cosa':'cosas'} por resolver`);
  assert.equal(await page.$eval('#ch-revisar-bloque',e=>e.closest('section').id),'hoy');
  assert.equal(await page.$eval('#ch-revisar-bloque',e=>e.classList.contains('oculto')),false);
  await page.setViewport({width:1280,height:420});await page.evaluate(()=>scrollTo(0,0));
  assert(await page.$eval('#ch-revisar-bloque',e=>e.getBoundingClientRect().top>=innerHeight),'antes de pulsar, el bloque está más abajo');
  await page.click('#hoy-resolver');await espera(900);
  assert(await page.$eval('#ch-revisar-bloque',e=>e.getBoundingClientRect().top<innerHeight),'el bloque queda a la vista');
  await page.setViewport({width:1280,height:1000});
  const textos=await page.evaluate(()=>[1,0,4].map(n=>{XaborHoy.porResolver(n);const b=document.getElementById('hoy-resolver');return [b.textContent,b.disabled];}));
  assert.deepEqual(textos,[['Tienes 1 cosa por resolver',false],['Nada por resolver',true],['Tienes 4 cosas por resolver',false]]);
  await page.evaluate(n=>XaborHoy.porResolver(n),n);
  assert.match(await page.$eval('#ch-sin-pin',e=>e.textContent),/no pueden checar porque no tienen PIN.*Dales PIN desde Equipo\./);
  await (await page.$('#hoy')).screenshot({path:resolve(capturas,'hoy-real-1280.png')});
  await page.evaluate(()=>[...document.querySelectorAll('#ch-revisar .incidencia')].find(t=>t.textContent.includes('Ana Torres')).querySelectorAll('.inc-acciones button').forEach(b=>{if(b.textContent==='Editar a mano')b.click();}));
  await page.waitForFunction(()=>document.getElementById('tab-checador').getAttribute('aria-selected')==='true'&&!document.getElementById('checador').classList.contains('oculto'));
  await page.waitForFunction(f=>document.getElementById('ch-fecha').value===f&&document.querySelector('#ch-checadas').textContent.includes('Ana Torres'),{},WD);
  await page.click('#tab-hoy');await page.waitForNetworkIdle();
 });
 await t('10. Equipo trae las tablets y la configuración; Asistencia no',async()=>{
  assert.equal(await page.$eval('#ch-tablets-bloque',e=>e.closest('section').id),'directorio');
  assert.equal(await page.$eval('#ch-foto',e=>e.closest('section').id),'directorio');
  await page.evaluate(()=>document.getElementById('ch-tablets').replaceChildren());
  await page.click('#tab-empleados');await page.waitForFunction(()=>document.querySelector('#ch-tablets').textContent.includes('Tablet Centro'),{timeout:8000});
  assert.equal(await page.$eval('#directorio',e=>e.classList.contains('oculto')),false);
  assert.equal(await page.$eval('#lista',e=>e.textContent.includes('Ana Torres')),true);
  assert.equal(await page.$eval('#checador',e=>!!e.querySelector('#ch-tablets-bloque,#ch-revisar-bloque')),false);
  assert.equal(await page.evaluate(()=>/[▲▼]/.test(document.body.textContent)),false,'sin el control ▲●▼');
 });
 await t('11. Asistencia: «Cerrar semana» arriba, con los días por resolver antes de cerrar',async()=>{
  await page.click('#tab-checador');await page.waitForFunction(()=>!!HORAS_REPORTE);
  await page.evaluate(w=>{HS_LUNES=w;return cargarHoras();},W);await page.waitForFunction(()=>document.getElementById('hs-cierre').textContent.includes('Semana abierta'));
  assert.equal(await page.$eval('#hs-cierre .cierre-pendientes',e=>e.textContent),'1 día por resolver antes de cerrar');
  const cerrar=await page.$$eval('#hs-cierre button',bs=>bs.map(b=>[b.textContent,b.disabled]));
  assert.deepEqual(cerrar[0],['Cerrar semana',true],'con algo por resolver no se puede cerrar');
  assert.equal(await page.evaluate(()=>!!(document.getElementById('hs-cierre').compareDocumentPosition(document.getElementById('hs-asistencia'))&Node.DOCUMENT_POSITION_FOLLOWING)),true);
  const texto=await page.$eval('#checador',e=>e.innerText);
  assert.match(texto,/Horas trabajadas/);assert.doesNotMatch(await page.evaluate(()=>document.body.innerText),/computables/i);
  assert.deepEqual(await page.$$eval('.as-leyenda span',ss=>ss.map(s=>s.textContent.trim())),['Asistió','Tarde o salió antes','Faltó','Permiso o vacaciones','Descanso','Borde punteado: algo por resolver']);
  const ana=await page.$eval(`[data-as-empleado="${E.Ana.id}"] [data-fecha="${WD}"]`,b=>[b.dataset.vista,b.classList.contains('as-revisar'),b.querySelector('.larga').textContent]);
  assert.deepEqual(ana,['asistio',true,'Asistió']);
  const diego=await page.$eval(`[data-as-empleado="${E.Diego.id}"] [data-fecha="${WD}"]`,b=>[b.dataset.vista,b.querySelector('.larga').textContent]);
  assert.deepEqual(diego,['falto','Faltó']);
  await (await page.$('#ch-horas-bloque')).screenshot({path:resolve(capturas,'asistencia-1280.png')});
  await page.evaluate(()=>[...document.querySelectorAll('#hs-cierre button')].find(b=>b.textContent==='Ver qué falta').click());
  await page.waitForFunction(()=>document.getElementById('tab-hoy').getAttribute('aria-selected')==='true');
  assert.equal(await page.$eval('#hoy',e=>e.classList.contains('oculto')),false);
 });
 await t('12. Permisos y vacaciones vacío: una línea que explica y un ejemplo',async()=>{
  await page.click('#tab-ausencias');await page.waitForFunction(()=>!!document.querySelector('#au-lista .au-vacio'));
  const vacio=await page.$eval('#au-lista .au-vacio',e=>[...e.querySelectorAll('p')].map(p=>p.textContent));
  assert.equal(vacio[0],'No hay solicitudes por aprobar.');assert.match(vacio[1],/no cuentan como falta/);assert.match(vacio[2],/^Ejemplo: «Vacaciones del 22 al 27 de diciembre»/);
  await (await page.$('#ausencias')).screenshot({path:resolve(capturas,'permisos-vacio-1280.png')});
  await page.select('#au-estado','aprobada');await page.waitForFunction(()=>!!document.querySelector('#au-lista [data-ausencia]'));
  assert.match(await page.$eval('#au-lista',e=>e.textContent),/Diego Ruiz · Permiso/);
  await page.select('#au-estado','rechazada');await page.waitForFunction(()=>!!document.querySelector('#au-lista .au-vacio'));
  assert.equal(await page.$eval('#au-lista .au-vacio p',e=>e.textContent),'No hay periodos en este estado.');
  await page.type('#au-buscar','Nadie');assert.equal(await page.$eval('#au-lista',e=>e.textContent),'No hay coincidencias.');
 });
 await t('13. con un día fijo, cada estado sale con su icono, su palabra y en orden',async()=>{
  await page.click('#tab-hoy');
  await page.setRequestInterception(true);
  const fijo=req=>req.url().includes('/checador/horas?')?req.respond({status:200,contentType:'application/json',body:JSON.stringify(FIJO)}):req.continue();
  page.on('request',fijo);
  await page.evaluate(()=>XaborHoy.cargar());await page.waitForFunction(r=>document.getElementById('hoy-resumen').textContent===r,{},RESUMEN);
  const filas=await page.$$eval('#hoy-lista .hoy-fila',fs=>fs.map(f=>[f.dataset.hoyEmpleado,f.querySelector('.hoy-icono').textContent,f.querySelector('.hoy-estado b').textContent]));
  assert.deepEqual(filas.map(f=>f[0]),ESPERADO.map(e=>'e'+e[0]));
  assert.deepEqual(filas.map(f=>f[1]),ESPERADO.map(e=>e[2]));
  assert.match(filas[4][2],/^Llegó 7:58\s?a/);
  assert.deepEqual(filas.filter((_,i)=>i!==4&&i!==6).map(f=>f[2]),ESPERADO.filter((_,i)=>i!==4&&i!==6).map(e=>e[3]));
  assert.equal(await page.$eval('#hoy-fecha',e=>e.textContent),await page.evaluate(()=>fechaCorta('2026-11-03')));
  await (await page.$('#hoy')).screenshot({path:resolve(capturas,'hoy-1280.png')});
  await page.setViewport({width:390,height:844});await page.evaluate(()=>XaborHoy.cargar());await espera(300);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'sin scroll horizontal a 390 px');
  const fuera=await page.$$eval('#hoy-lista .hoy-fila',fs=>fs.filter(f=>{const r=f.getBoundingClientRect(),caja=document.getElementById('hoy-bloque').getBoundingClientRect();return r.right>caja.right+1||r.right>innerWidth||[...f.children].some(c=>c.getBoundingClientRect().right>r.right+1);}).map(f=>f.dataset.hoyEmpleado));
  assert.deepEqual(fuera,[],'cada fila cabe a 390 px');
  const b=await page.$eval('#hoy-resolver',e=>e.getBoundingClientRect().height);assert(b>=44,'el botón se puede tocar');
  await page.screenshot({path:resolve(capturas,'hoy-390.png'),fullPage:true});
  await page.setViewport({width:1280,height:1000});
  page.off('request',fijo);await page.setRequestInterception(false);
 });
 await t('14. nombres con HTML se muestran como texto; un fallo avisa sin inventar el estado',async()=>{
  await page.setRequestInterception(true);
  const xss=structuredClone(FIJO);xss.empleados[0].nombre='<img src=x onerror="window.__hoyXss=1">';
  let modo='xss';
  const responder=req=>!req.url().includes('/checador/horas?')?req.continue():modo==='xss'?req.respond({status:200,contentType:'application/json',body:JSON.stringify(xss)}):req.respond({status:503,contentType:'application/json',body:JSON.stringify({error:'Conexión de prueba no disponible'})});
  page.on('request',responder);
  await page.evaluate(()=>XaborHoy.cargar());await espera(300);
  assert.equal((await page.$$('#hoy-lista img')).length,0);assert.equal(await page.evaluate(()=>window.__hoyXss),undefined);
  const antes=await page.$eval('#hoy-actualizado',e=>e.textContent);modo='falla';
  await page.evaluate(()=>XaborHoy.cargar());await page.waitForFunction(()=>document.getElementById('hoy-error').textContent!=='');
  assert.match(await page.$eval('#hoy-error',e=>e.textContent),/Conexión/);
  assert.equal(await page.$eval('#hoy-actualizado',e=>e.textContent),antes,'la hora de la última actualización no cambia');
  modo='xss';await page.evaluate(()=>XaborHoy.cargar());await page.waitForFunction(()=>document.getElementById('hoy-error').textContent==='');
  page.off('request',responder);await page.setRequestInterception(false);
 });
 await t('15. se actualiza cada minuto solo con Hoy a la vista y sin una ventana abierta',async()=>{
  // El minuto se acorta a 250 ms solo en esta página de prueba.
  const p=await browser.newPage();p.on('pageerror',e=>errores.push(e.message));
  await p.evaluateOnNewDocument(()=>{const orig=window.setInterval;window.setInterval=(fn,ms,...a)=>orig(fn,ms===60000?250:ms,...a);});
  await p.setCookie({name:'xabor_sesion',value:sesion,url:server.base});
  let horas=0,incidencias=0;p.on('request',r=>{if(r.url().includes('/checador/horas?'))horas++;if(r.url().endsWith('/checador/incidencias'))incidencias++;});
  await listo(p,'domcontentloaded');
  assert.equal(await p.evaluate(()=>XaborHoy.CADA_MS),60000);
  const medir=async ms=>{const h=horas,i=incidencias;await espera(ms);return [horas-h,incidencias-i];};
  const [h1,i1]=await medir(1300);assert(h1>=3&&i1>=3,`en Hoy recarga (${h1} horas, ${i1} por resolver)`);assert(h1<=7,`un solo reloj (${h1})`);
  await p.click('#tab-ausencias');await espera(400);
  assert.deepEqual(await medir(1200),[0,0],'en otra pestaña no recarga');
  await p.click('#tab-hoy');await p.click('#tab-hoy');await p.click('#tab-hoy');await espera(400);
  const [h2]=await medir(1300);assert(h2>=3&&h2<=7,`volver a Hoy no duplica el reloj (${h2})`);
  await p.evaluate(()=>{const d=document.createElement('dialog');d.id='dlg-prueba-hoy';document.body.append(d);d.showModal();});await espera(400);
  assert.deepEqual(await medir(1000),[0,0],'con una ventana abierta no recarga');
  await p.evaluate(()=>document.getElementById('dlg-prueba-hoy').close());
  const [h3]=await medir(800);assert(h3>=2,'al cerrar la ventana sigue');
  await p.close();
 });
 await t('16. no hay errores de JavaScript en el recorrido',()=>assert.deepEqual(errores,[]));
}finally{if(browser)await browser.close();if(server)server.detener();await pool.end();}
console.log(`RESULTADO ${pasadas} pasadas, ${fallidas} fallidas`);process.exit(fallidas?1:0);
