// Fase 5 del rediseño de Personal: ficha del empleado y sueldos. Solo PostgreSQL local desechable.
// Nombres genéricos de prueba; ninguna persona real.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import puppeteer from 'puppeteer';
import { tarifaAutomatica, horarioDeLaSemana, minutosDelDia } from '../panel/personal-tarifa.js';
import { leerImporte, sueldoVigente, tarifaDelSueldo, asistenciaDelMes, semanasDelMes, lunesDe, mesVecino, pesos } from '../panel/personal-ficha-modelo.js';
import { calcularPrenomina } from '../src/services/prenominaPersonalModelo.js';
import { descansoObligatorio, sumarDias } from '../src/services/horasChecador.js';
import { pool, actualizarModulosNegocioSuperadmin } from '../src/services/database.js';
import * as P from '../src/services/personalService.js';
import * as C from '../src/services/checadorService.js';
import { crearAusencia } from '../src/services/ausenciasPersonal.js';
import { guardarSueldo } from '../src/services/prenominaPersonal.js';
import { crearTokenSesion } from '../src/services/session.js';
import { arrancarServidor } from './lib-servidor.mjs';

const db=new URL(process.env.DATABASE_URL||'postgresql://x@nadie/no');
if(!['localhost','127.0.0.1','::1'].includes(db.hostname)||!db.pathname.startsWith('/test_'))throw Error('Requiere base local test_*');
let pasadas=0,fallidas=0,server,browser;
const t=async(nombre,fn)=>{try{await fn();pasadas++;console.log('OK '+nombre);}catch(e){fallidas++;console.error('FALLO '+nombre+' '+e.stack);}};
const seis={dias:[1,2,3,4,5,6].map(dia=>({dia,entrada:'08:00',salida:'16:00'}))};

try{
 await t('1. la tarifa automática es sueldo ÷ días ÷ horas, en centavos y redondeada a la mitad hacia arriba',()=>{
  assert.deepEqual(tarifaAutomatica(250000,seis),{centavos:5208,dias:6,minutos:2880,horas_por_dia:8});
  assert.equal(tarifaAutomatica(300000,seis).centavos,6250);
  assert.equal(tarifaAutomatica(50,{dias:[{dia:1,entrada:'08:00',salida:'12:00'}]}).centavos,13,'12.5 centavos sube a 13');
  assert.equal(tarifaAutomatica(100,{dias:[{dia:1,entrada:'08:00',salida:'11:00'}]}).centavos,33,'33.3 baja a 33');
  assert.equal(minutosDelDia({entrada:'22:00',salida:'06:00'}),480,'cruza la medianoche');
  const desigual=tarifaAutomatica(250000,{dias:[{dia:1,entrada:'22:00',salida:'06:00'},{dia:2,entrada:'09:00',salida:'16:30'}]});
  assert.equal(desigual.centavos,16129);assert.equal(desigual.horas_por_dia,7.75);
  for(const sin of [null,{dias:[]},{dias:[{dia:1,entrada:'x',salida:'y'}]}])assert.equal(tarifaAutomatica(250000,sin),null);
  assert.equal(tarifaAutomatica(0,seis),null);assert.equal(tarifaAutomatica(100000000,{dias:[{dia:1,entrada:'08:00',salida:'08:01'}]}).centavos,6000000000);
 });
 await t('2. el horario de la semana es el que regía el lunes, o el primero que empieza esa semana',()=>{
  const v=[{id:1,vigente_desde:'2026-01-01'},{id:2,vigente_desde:'2026-11-25'},{id:3,vigente_desde:'2026-11-02'}];
  assert.equal(horarioDeLaSemana(v,'2026-11-23').id,3);assert.equal(horarioDeLaSemana(v,'2026-11-30').id,2);
  assert.equal(horarioDeLaSemana([{id:4,vigente_desde:'2026-11-26'}],'2026-11-23').id,4);
  assert.equal(horarioDeLaSemana([{id:5,vigente_desde:'2026-11-30'}],'2026-11-23'),null);assert.equal(horarioDeLaSemana([],'2026-11-23'),null);
 });
 await t('3. los importes escritos a mano se leen sin ambigüedad',()=>{
  for(const [x,c] of [['2500',250000],['$2,500.00',250000],[' 2 500 ',250000],['2500.5',250050],['0.01',1],['1,000,000',100000000]])assert.equal(leerImporte(x).centavos,c,x);
  assert.equal(leerImporte('2500').valor,'2500.00');assert.equal(leerImporte('').vacio,true);
  for(const x of ['2,50','2.500,00','abc','-10','0','1000000.01','2500.123','1e3'])assert(leerImporte(x).error,x);
 });
 await t('4. el sueldo vigente, el próximo y cómo se explica la tarifa',()=>{
  const h=[{id:1,semana_desde:'2026-11-02',semanal_centavos:200000},{id:2,semana_desde:'2026-12-07',semanal_centavos:260000},{id:3,semana_desde:'2026-11-02',semanal_centavos:250000}];
  const {actual,proximo}=sueldoVigente(h,'2026-11-30');assert.equal(actual.id,3);assert.equal(proximo.id,2);
  assert.deepEqual(sueldoVigente([],'2026-11-30'),{actual:null,proximo:null});
  assert.deepEqual(tarifaDelSueldo(actual,seis),{tipo:'automatica',centavos:5208,texto:'Calculada automáticamente: $52.08/h',detalle:'$2,500.00 ÷ 6 días ÷ 8 h'});
  assert.equal(tarifaDelSueldo({...actual,hora_centavos:7000},seis).texto,'Tarifa acordada: $70.00/h');
  assert.equal(tarifaDelSueldo(actual,null).tipo,'sin_horario');assert.equal(tarifaDelSueldo(null,seis).tipo,'sin_sueldo');
  assert.match(tarifaDelSueldo(actual,{dias:[{dia:1,entrada:'08:00',salida:'16:00'},{dia:2,entrada:'08:00',salida:'15:00'}]}).detalle,/÷ 2 días ÷ 7.5 h en promedio$/);
  assert.equal(pesos(123456789),'$1,234,567.89');assert.equal(pesos(5),'$0.05');
 });
 await t('5. el mes: una casilla por día con el color de Asistencia y los totales del mes',()=>{
  const dia=(fecha,extra)=>({fecha,empleado:true,festivo:null,jornada:{tipo:'diurna',entrada:'08:00',salida:'16:00'},sin_jornada:false,turnos:[],retardo:0,salida_antes:0,falta:false,justificada:false,sin_llegar:false,en_curso:false,pendientes:0,incompletos:0,notas:[],ajustes:{extra:null,falta:null},dentro:0,programado:480,trabajado:0,...extra});
  const turno=[{entrada:'x',salida:'y',descansos:[]}];
  const rep=(lunes,dias)=>({empleados:[{id:'ana',dias:[0,1,2,3,4,5,6].map(i=>dias[i]||dia(sumarDias(lunes,i),{jornada:null}))}]});
  const reportes=[rep('2026-10-26',{6:dia('2026-11-01',{jornada:null})}),
   rep('2026-11-02',{0:dia('2026-11-02',{turnos:turno,dentro:480,trabajado:480}),1:dia('2026-11-03',{turnos:turno,dentro:470,trabajado:470,retardo:10}),2:dia('2026-11-04',{falta:true}),3:dia('2026-11-05',{ausencia:{categoria:'vacaciones'}})}),
   rep('2026-11-30',{0:dia('2026-11-30',{turnos:turno,dentro:480,trabajado:480})})];
  const r=asistenciaDelMes(reportes,'ana','2026-11','2026-11-06');
  assert.equal(r.casillas.slice(0,6).every(c=>c===null),true,'el 1 de noviembre de 2026 es domingo');assert.equal(r.casillas.length,6+30);
  const de=f=>r.casillas.find(c=>c?.fecha===f);
  assert.equal(de('2026-11-02').vista,'asistio');assert.equal(de('2026-11-03').vista,'tarde');assert.equal(de('2026-11-04').vista,'falto');assert.equal(de('2026-11-05').vista,'permiso');
  assert.equal(de('2026-11-01').vista,'descanso');assert.equal(de('2026-11-30').vista,null,'después de hoy no se pinta');
  assert.equal(r.texto,'15:50 h trabajadas · 1 retardo · 1 falta');
  assert.deepEqual(semanasDelMes('2026-11'),['2026-10-26','2026-11-02','2026-11-09','2026-11-16','2026-11-23','2026-11-30']);
  assert.equal(lunesDe('2026-12-06'),'2026-11-30');assert.equal(mesVecino('2026-01',-1),'2025-12');
 });
 await t('6. prenómina: la tarifa acordada gana, si no la calculada, y sin ninguna las extras se bloquean',()=>{
  const rep={semana:{lunes:'2026-11-23',domingo:'2026-11-29'},empleados:[{id:'a',numero:1,nombre:'Ana',dias:[],avisos:[],aceptacion:{estado:'aceptada'},totales:{autorizado:120,extra_dobles:120,extra_triples:0,faltas:0,retardos:0}}]};
  const con=s=>calcularPrenomina(rep,[{id:1,empleado_id:'a',semanal_centavos:250000,...s}],{revisados:['a']}).empleados[0];
  let e=con({hora_auto_centavos:5208});assert.equal(e.hora_centavos,5208);assert.equal(e.hora_origen,'automatica');assert.equal(e.extras_dobles_centavos,20832);assert.deepEqual(e.bloqueos,[]);
  e=con({hora_centavos:7000,hora_auto_centavos:5208});assert.equal(e.hora_centavos,7000);assert.equal(e.hora_origen,'acordada');
  e=con({});assert.equal(e.hora_origen,null);assert(e.bloqueos.some(b=>b.includes('horario base')),JSON.stringify(e.bloqueos));
 });
 if(process.env.SOLO_MODELO==='1'){console.log(`RESULTADO ${pasadas} pasadas, ${fallidas} fallidas`);await pool.end();process.exit(fallidas?1:0);}

 // Datos: un negocio con sucursal, tablet y seis personas con nombres de prueba.
 const ahora=new Date(),hoy=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Matamoros',year:'numeric',month:'2-digit',day:'2-digit'}).format(ahora);
 const LUNES=lunesDe(hoy);
 // Dos días laborables pasados (lunes a sábado, sin descanso obligatorio): uno trabajado y otro con permiso.
 const pasados=[...Array(20).keys()].map(i=>sumarDias(hoy,-(i+1))).filter(f=>(new Date(f+'T12:00:00Z').getUTCDay()||7)!==7&&!descansoObligatorio(f));
 const [TRABAJADO,PERMISO]=pasados;
 const nid=randomUUID(),uid=randomUUID(),sup=randomUUID(),suc=randomUUID(),slug='ficha-'+randomUUID().slice(0,8);
 await pool.query('INSERT INTO negocios(id,nombre,slug) VALUES($1,$2,$2)',[nid,slug]);
 for(const [id,nombre] of [[uid,'Administradora'],[sup,'Superadmin']])await pool.query("INSERT INTO usuarios(id,negocio_id,nombre,email,password_hash) VALUES($1,$2,$3,$4,'x')",[id,nid,nombre,slug+id+'@test.local']);
 await pool.query("INSERT INTO usuario_negocios(usuario_id,negocio_id,rol) VALUES($1,$2,'admin')",[uid,nid]);
 await pool.query('INSERT INTO administradores_plataforma(usuario_id,activo) VALUES($1,true)',[sup]);
 await actualizarModulosNegocioSuperadmin(nid,{personal:'activo'},sup);
 await pool.query("INSERT INTO sucursales(id,negocio_id,nombre) VALUES($1,$2,'Sucursal Centro')",[suc,nid]);
 const disp=await C.crearDispositivo(nid,{nombre:'Tablet Centro',sucursal_id:suc},{actorId:uid});
 const alta=(numero,nombre,puesto)=>P.crearEmpleado(nid,{numero,nombre,puesto,sucursal_id:suc,fecha_ingreso:'2026-01-01'},{actorId:uid});
 const ana=await alta(1,'Ana Torres','Cocina'),luis=await alta(2,'Luis García','Caja'),sofia=await alta(3,'Sofía Méndez','Meseros');
 const pablo=await alta(4,'Pablo Ortiz','Barra'),elena=await alta(5,'Elena Hernández','Limpieza');
 const XSS='<img src=x onerror="window.__xss=1">';
 const rosa=await alta(6,'Rosa '+XSS,'<script>window.__xss=2</script>');
 for(const e of [ana,luis])await P.asignarJornada(nid,e.id,{vigente_desde:'2026-01-01',tipo:'diurna',dias:seis.dias},{actorId:uid});
 await P.darDeBajaEmpleado(nid,elena.id,{fecha:sumarDias(hoy,-1),tipo:'renuncia',actorId:uid});
 await guardarSueldo(nid,{empleado_id:ana.id,clave:randomUUID(),base:null,semana_desde:sumarDias(LUNES,-7),semanal:'2500.00',motivo:'Sueldo acordado al ingresar'},{actorId:uid});
 const checar=(e,tipo,cuando)=>pool.query(`INSERT INTO xecador_checadas(negocio_id,empleado_id,sucursal_id,dispositivo_id,tipo,hora_oficial,clave,foto,revision)
  VALUES($1,$2,$3,$4,$5,$6,$7,'no_requerida','{}')`,[nid,e.id,suc,disp.dispositivo.id,tipo,cuando,randomUUID()]);
 await checar(ana,'entrada',`${TRABAJADO}T08:00:00-06:00`);await checar(ana,'salida',`${TRABAJADO}T16:00:00-06:00`);
 await checar(ana,'entrada',new Date(ahora-120000).toISOString());
 await crearAusencia(nid,{clave:randomUUID(),empleado_id:ana.id,categoria:'permiso',desde:PERMISO,hasta:PERMISO,motivo:'Permiso por trámite',aprobar:true},{actorId:uid});
 const sueldos=async e=>(await pool.query('SELECT semanal_centavos,hora_centavos,semana_desde::text,motivo FROM xecador_sueldos WHERE negocio_id=$1 AND empleado_id=$2 ORDER BY id',[nid,e.id])).rows.map(s=>({...s,semanal_centavos:Number(s.semanal_centavos),hora_centavos:s.hora_centavos===null?null:Number(s.hora_centavos)}));

 server=await arrancarServidor({PORT:'4791'},{timeoutMs:30000});browser=await puppeteer.launch({headless:true,args:['--no-sandbox']});
 const page=await browser.newPage(),errores=[];page.on('pageerror',e=>errores.push(e.message));
 await page.setViewport({width:1280,height:1000});
 const sesion=crearTokenSesion({usuarioId:uid,negocioId:nid,rol:'admin'});
 await page.setCookie({name:'xabor_sesion',value:sesion,url:server.base});
 const capturas=resolve('informes/personal-ficha');mkdirSync(capturas,{recursive:true});
 const tarjeta=id=>`#lista .emp[data-id="${id}"]`;
 const equipo=async()=>{
  await page.goto(server.base+'/personal',{waitUntil:'networkidle0'});await page.waitForFunction(()=>!!window.XaborFicha&&!document.querySelector('#pestanas').classList.contains('oculto'));
  await page.click('#tab-empleados');
  await page.waitForFunction(s=>(document.querySelector(s+' .estado-hoy')?.textContent||'').includes('Llegó'),{timeout:10000},tarjeta(ana.id));
 };
 const abrirMenu=async id=>{await page.click(tarjeta(id)+' .mas');await page.waitForSelector('#emp-menu:not([hidden])');};
 const esperaFicha=()=>page.waitForFunction(()=>document.querySelector('#dlg-ficha').open&&!['fi-sueldo-cuerpo','fi-horario-cuerpo','fi-permisos-cuerpo'].some(i=>document.getElementById(i).textContent.includes('Cargando'))&&!document.getElementById('fi-mes-totales').textContent.includes('Cargando'),{timeout:10000});
 const abrirFicha=async id=>{await page.click(tarjeta(id)+' .nom');await esperaFicha();};
 const cerrar=sel=>page.evaluate(s=>document.querySelector(s).close(),sel);
 // El sueldo de esa persona SÍ llega al servidor y se guarda, pero la pantalla no recibe la
 // respuesta (un corte de red justo después de guardar). Regresa con qué quitar el corte.
 const perderRespuesta=async empleadoId=>{
  let cortada=false;await page.setRequestInterception(true);
  const corta=async r=>{
   if(!cortada&&r.method()==='POST'&&r.url().endsWith('/api/personal/sueldos')&&(r.postData()||'').includes(empleadoId)){
    cortada=true;
    await fetch(r.url(),{method:'POST',headers:{...r.headers(),cookie:'xabor_sesion='+sesion,origin:server.base},body:r.postData()});
    return r.abort();
   }
   return r.continue();
  };
  page.on('request',corta);
  return async()=>{page.off('request',corta);await page.setRequestInterception(false);};
 };

 await t('7. la tarjeta de Equipo dice solo número, nombre, puesto, estado de hoy y «⋯»',async()=>{
  await equipo();
  const partes=await page.$eval(tarjeta(ana.id),c=>({clases:[...c.children].map(x=>x.classList[0]==='btn'?x.className:x.classList[0]),botones:c.querySelectorAll('button').length,texto:c.innerText}));
  assert.deepEqual(partes.clases,['num','nom','det','estado-hoy','btn sec mas']);assert.equal(partes.botones,2);
  // Entró hace dos minutos: «Llegó» o «Llegó tarde», según la hora real de la corrida.
  assert.match(partes.texto,/Ana Torres/);assert.match(partes.texto,/Cocina/);assert.match(partes.texto,/(🟢|🟡) Llegó/);
  assert.doesNotMatch(partes.texto,/Editar|Historial|Dar de baja|Horario base|PIN|Expediente/);
  assert.match(await page.$eval(tarjeta(sofia.id)+' .estado-hoy',x=>x.textContent),/Sin horario/);
  assert.equal(await page.$eval(tarjeta(ana.id)+' .mas',b=>[b.getAttribute('aria-label'),b.getAttribute('aria-haspopup'),b.getAttribute('aria-expanded')].join('|')),'Acciones de Ana Torres|menu|false');
  await page.click('#ver-bajas');await page.waitForSelector(tarjeta(elena.id));
  assert.match(await page.$eval(tarjeta(elena.id)+' .estado-hoy',x=>x.textContent),/^Baja desde el /);
  await abrirMenu(elena.id);
  assert.deepEqual(await page.$$eval('#emp-menu button',bs=>bs.map(b=>b.textContent)),['Reactivar','Ver historial de cambios']);
  await page.keyboard.press('Escape');await page.click('#ver-bajas');await page.waitForFunction(s=>!document.querySelector(s),{},tarjeta(elena.id));
  await (await page.$('#directorio')).screenshot({path:resolve(capturas,'equipo-1280.png')});
 });
 await t('8. «⋯» abre Editar datos, Cambiar sueldo, Cambiar horario, PIN y, aparte y en rojo, Dar de baja',async()=>{
  await abrirMenu(ana.id);
  const items=await page.$$eval('#emp-menu > *',xs=>xs.map(x=>[x.tagName==='BUTTON'?x.textContent:'—',x.dataset.accion||'',x.classList.contains('peligro')]));
  assert.deepEqual(items,[['Editar datos','editar',false],['Cambiar sueldo','sueldo',false],['Cambiar horario','jornada',false],['Dar PIN','pin',false],['—','',false],['Dar de baja','baja',true]]);
  assert.equal(await page.$eval('#emp-menu [data-accion="baja"]',b=>getComputedStyle(b).color),'rgb(220, 38, 38)');
  assert.equal(await page.$eval(tarjeta(ana.id)+' .mas',b=>b.getAttribute('aria-expanded')),'true');
  assert.equal(await page.evaluate(()=>document.activeElement.dataset.accion),'editar');
  await page.keyboard.press('ArrowDown');assert.equal(await page.evaluate(()=>document.activeElement.dataset.accion),'sueldo');
  await page.screenshot({path:resolve(capturas,'menu-1280.png')});
  assert.equal(await page.$eval('#emp-menu',m=>m.hidden),false);
  // Tocar un «⋯» a medio asomar desplaza la página y ese evento llega DESPUÉS del toque:
  // con el «⋯» a la vista, desplazarse no cierra el menú.
  await page.evaluate(()=>dispatchEvent(new Event('scroll')));
  assert.equal(await page.$eval('#emp-menu',m=>m.hidden),false,'desplazarse con el «⋯» a la vista no cierra el menú');
  // Si la lista se repinta con el menú abierto, el menú pasa al «⋯» nuevo y conserva el foco.
  const viejo=await page.$(tarjeta(ana.id)+' .mas');
  await page.evaluate(()=>pintar());
  assert.equal(await viejo.evaluate(b=>b.isConnected),false,'la lista sí se repintó');
  assert.equal(await page.$eval('#emp-menu',m=>m.hidden),false,'el menú sigue abierto');
  assert.equal(await page.$eval(tarjeta(ana.id)+' .mas',b=>b.getAttribute('aria-expanded')),'true');
  assert.equal(await page.evaluate(()=>document.activeElement.dataset.accion),'sueldo','el foco sigue donde estaba');
  // Si la persona cambió (le acaban de dar PIN en otra pantalla), el menú se rearma con los datos nuevos.
  await page.evaluate(id=>{EMPLEADOS=EMPLEADOS.map(x=>x.id===id?{...x,tiene_pin:true}:x);pintar();},ana.id);
  assert.equal(await page.$eval('#emp-menu',m=>m.hidden),false);
  assert.equal(await page.$eval('#emp-menu [data-accion="pin"]',b=>b.textContent),'Restablecer PIN','el menú trae los datos nuevos');
  assert.equal(await page.evaluate(()=>document.activeElement.dataset.accion),'sueldo','y el foco sigue donde estaba');
  await page.keyboard.press('Escape');
  assert.equal(await page.$eval('#emp-menu',m=>m.hidden),true);assert.equal(await page.evaluate(()=>document.activeElement.classList.contains('mas')),true,'Esc regresa al «⋯»');
  await page.evaluate(()=>cargar());await page.waitForNetworkIdle({idleTime:300});   // de vuelta a los datos reales
  await abrirMenu(ana.id);await page.mouse.click(5,5);assert.equal(await page.$eval('#emp-menu',m=>m.hidden),true,'un toque fuera lo cierra');
  // Si el «⋯» sale de la pantalla al desplazarse, el menú se cierra.
  await abrirMenu(ana.id);
  await page.evaluate(()=>{const r=document.createElement('div');r.id='relleno-prueba';r.style.height='4000px';document.body.append(r);scrollTo(0,document.documentElement.scrollHeight);});
  await page.waitForFunction(()=>document.getElementById('emp-menu').hidden,{timeout:3000});
  await page.evaluate(()=>{document.getElementById('relleno-prueba').remove();scrollTo(0,0);});
  await abrirMenu(ana.id);await page.click('#emp-menu [data-accion="jornada"]');await page.waitForSelector('#dlg-jornada[open]');
  assert.equal(await page.$eval('#jor-titulo',x=>x.textContent),'Horario base de Ana Torres (#1)');await cerrar('#dlg-jornada');
  await abrirMenu(ana.id);await page.click('#emp-menu [data-accion="editar"]');await page.waitForSelector('#dlg-empleado[open]');
  assert.equal(await page.$eval('#emp-nombre',x=>x.value),'Ana Torres');await cerrar('#dlg-empleado');
  await abrirMenu(ana.id);await page.click('#emp-menu [data-accion="pin"]');await page.waitForSelector('#dlg-pin[open]');await cerrar('#dlg-pin');
 });
 await t('9. «Dar de baja» pide escribir el nombre antes de confirmar',async()=>{
  await abrirMenu(pablo.id);await page.click('#emp-menu [data-accion="baja"]');await page.waitForSelector('#dlg-baja[open]');
  await page.select('#baja-tipo','renuncia');
  assert.equal(await page.$eval('#baja-confirmar',b=>b.disabled),true);assert.equal(await page.$eval('#baja-confirma-pista',x=>x.textContent),'Escribe: Pablo Ortiz');
  await page.type('#baja-confirma','Pablo');assert.equal(await page.$eval('#baja-confirmar',b=>b.disabled),true,'medio nombre no basta');
  await page.$eval('#baja-confirma',x=>{x.value='';});await page.type('#baja-confirma','  pablo   ortiz ');
  assert.equal(await page.$eval('#baja-confirmar',b=>b.disabled),false,'sin mayúsculas ni espacios de más sí');
  await (await page.$('#dlg-baja')).screenshot({path:resolve(capturas,'baja-1280.png')});
  await page.click('#baja-confirmar');await page.waitForFunction(s=>!document.querySelector('#dlg-baja').open&&!document.querySelector(s),{timeout:8000},tarjeta(pablo.id));
  assert.equal((await pool.query('SELECT estatus FROM xecador_empleados WHERE id=$1',[pablo.id])).rows[0].estatus,'baja');
 });
 await t('10. tocar el nombre abre la ficha: Datos · Sueldo · Horario · Asistencias del mes · Permisos · historial al final y cerrado',async()=>{
  await abrirFicha(ana.id);
  const orden=await page.$$eval('#dlg-ficha > section h3, #dlg-ficha > details > summary',xs=>xs.map(x=>x.textContent));
  assert.deepEqual(orden,['Datos','Sueldo','Horario','Asistencias del mes','Permisos','Ver historial de cambios']);
  assert.equal(await page.$eval('#fi-historial',d=>d.open),false);
  assert.equal(await page.$eval('#fi-titulo',x=>x.textContent),'Ana Torres');assert.match(await page.$eval('#fi-hoy',x=>x.textContent),/Hoy: Llegó/);
  const datos=await page.$$eval('#fi-datos-lista dt, #fi-datos-lista dd',xs=>xs.map(x=>x.textContent));
  assert.deepEqual(datos.slice(0,6),['Número','#1','Puesto','Cocina','Teléfono','—']);assert(datos.includes('PIN de checado')&&datos.includes('Sin PIN'));
  assert.match(await page.$eval('#fi-datos-avisos',x=>x.textContent),/Expediente incompleto: falta .*PIN/);
 });
 await t('11. Sueldo: el semanal con su fecha y la tarifa «Calculada automáticamente», con la cuenta',async()=>{
  const s=await page.$eval('#fi-sueldo-cuerpo',x=>x.innerText);
  assert.match(s,/\$2,500\.00 por semana/);assert.match(s,new RegExp('Desde el lunes '));assert.match(s,/Calculada automáticamente: \$52\.08\/h/);assert.match(s,/\$2,500\.00 ÷ 6 días ÷ 8 h/);
  assert.equal(await page.$eval('#fi-sueldo .fi-acc',b=>b.textContent),'Cambiar sueldo');
  assert.equal(await page.$eval('details.fi-sueldos summary',x=>x.textContent),'Historial de sueldos (1)');
  await page.setViewport({width:1280,height:2400});await (await page.$('#dlg-ficha')).screenshot({path:resolve(capturas,'ficha-1280.png')});await page.setViewport({width:1280,height:1000});
 });
 await t('12. Horario: un renglón por día y «Cambiar horario»',async()=>{
  assert.deepEqual(await page.$$eval('#fi-horario-cuerpo .fi-semana li',ls=>ls.map(l=>l.innerText.replace(/\s+/g,' '))),
   ['Lunes 8:00 a 16:00','Martes 8:00 a 16:00','Miércoles 8:00 a 16:00','Jueves 8:00 a 16:00','Viernes 8:00 a 16:00','Sábado 8:00 a 16:00','Domingo Descanso']);
  await page.click('#fi-horario .fi-acc');await page.waitForSelector('#dlg-jornada[open]');await cerrar('#dlg-jornada');
  assert.equal(await page.$eval('#dlg-ficha',d=>d.open),true,'la ficha sigue abierta debajo');
 });
 await t('13. Asistencias del mes: calendario con colores y el total de horas, retardos y faltas',async()=>{
  const irA=async mes=>{for(let i=0;i<3&&!(await page.$eval('#fi-mes',(x,m)=>x.textContent===m,mes));i++){await page.click('#fi-mes-ant');await esperaFicha();}};
  const nombre=m=>new Intl.DateTimeFormat('es-MX',{month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(m+'-15T12:00:00Z')).replace(' de ',' ');
  assert.equal(await page.$eval('#fi-mes',x=>x.textContent),nombre(hoy.slice(0,7)));assert.equal(await page.$eval('#fi-mes-sig',b=>b.disabled),true,'no hay meses por venir');
  for(const [fecha,vista] of [[TRABAJADO,'asistio'],[PERMISO,'permiso']]){
   await irA(nombre(fecha.slice(0,7)));
   assert.equal(await page.$eval(`#fi-cal [data-fecha="${fecha}"]`,x=>[...x.classList].find(c=>c.startsWith('as-v-'))),'as-v-'+vista,fecha);
   const mes=fecha.slice(0,7),reportes=await page.evaluate(async ls=>Promise.all(ls.map(l=>api(`/api/personal/checador/horas?semana=${l}`).then(r=>r.datos))),semanasDelMes(mes));
   assert.equal(await page.$eval('#fi-mes-totales',x=>x.textContent),asistenciaDelMes(reportes,ana.id,mes,hoy).texto);
  }
  assert.match(await page.$eval('#fi-mes-totales',x=>x.textContent),/^\d+:\d\d h trabajadas · \d+ retardos? · \d+ faltas?$/);
  assert.equal(await page.$$eval('#fi-cal .fi-cal-dia',xs=>xs.map(x=>x.textContent).join('')),'LMMJVSD');
 });
 await t('14. Permisos: los periodos de la persona y su saldo de vacaciones',async()=>{
  const p=await page.$eval('#fi-permisos-cuerpo',x=>x.innerText);
  assert.match(p,/Permiso · /);assert.match(p,/APROBADA|Aprobada/);assert.match(p,/Permiso por trámite/);assert.match(p,/Vacaciones \d{4}: /);
 });
 await t('15. «Ver historial de cambios» trae la bitácora solo al abrirse',async()=>{
  assert.equal(await page.$$eval('#fi-hist-lista li',ls=>ls.length),0);
  await page.click('#fi-historial summary');await page.waitForFunction(()=>document.querySelectorAll('#fi-hist-lista li').length>0);
  assert.match(await page.$eval('#fi-hist-lista',x=>x.innerText),/Alta|alta/);
  // La lista de Equipo también se recarga sola: si la persona no cambió, el historial sigue abierto y sin repetirse.
  const n=await page.$$eval('#fi-hist-lista li',ls=>ls.length);
  await page.evaluate(()=>cargar());await page.waitForNetworkIdle({idleTime:300});
  assert.equal(await page.$eval('#fi-historial',d=>d.open),true,'la recarga no cierra el historial');
  assert.equal(await page.$$eval('#fi-hist-lista li',ls=>ls.length),n,'ni lo repite');
  // Si cambió (otra pantalla le cambió el puesto), la ficha lo toma y el historial trae el evento nuevo.
  const puesto=p=>page.evaluate(async(id,p)=>{
   const e=EMPLEADOS.find(x=>x.id===id);
   const r=await api('/api/personal/empleados/'+id,{method:'PATCH',body:JSON.stringify({puesto:p,version:e.version})});
   if(!r.ok)throw Error(JSON.stringify(r.datos));
   await cargar();
  },ana.id,p);
  await puesto('Cocina fría');
  await page.waitForFunction(n=>document.querySelectorAll('#fi-hist-lista li').length===n+1&&document.getElementById('fi-sub').textContent.includes('Cocina fría'),{timeout:8000},n);
  assert.equal(await page.$eval('#fi-historial',d=>d.open),true,'sigue abierto con el evento nuevo');
  await puesto('Cocina');
  await page.waitForFunction(n=>document.querySelectorAll('#fi-hist-lista li').length===n+2,{timeout:8000},n);
  await cerrar('#dlg-ficha');
  // Cerrar una ficha y abrir otra en el mismo instante: el «close» de la primera llega después
  // y no borra la segunda. Y el historial de la primera, que tarda en llegar, no se pinta en ella.
  const cuantos=id=>page.evaluate(async id=>(await api('/api/personal/empleados/'+id+'/historial')).datos.eventos.length,id);
  const deAna=await cuantos(ana.id),deLuis=await cuantos(luis.id);
  assert.notEqual(deAna,deLuis,'la prueba distingue un historial del otro');
  let soltar;const frenada=new Promise(r=>{soltar=r;});
  await page.setRequestInterception(true);
  const frena=async r=>{if(r.url().endsWith('/api/personal/empleados/'+ana.id+'/historial'))await frenada;return r.continue();};
  page.on('request',frena);
  try{
   await abrirFicha(ana.id);await page.click('#fi-historial summary');
   await page.waitForFunction(()=>document.getElementById('fi-hist-estado').textContent.includes('Cargando'));
   await page.evaluate(id=>{document.getElementById('dlg-ficha').close();XaborFicha.abrir(EMPLEADOS.find(x=>x.id===id));},luis.id);
   await esperaFicha();
   assert.equal(await page.$eval('#fi-titulo',x=>x.textContent),'Luis García','el «close» tardío no borró la ficha nueva');
   await page.click('#fi-historial summary');
   await page.waitForFunction(n=>document.querySelectorAll('#fi-hist-lista li').length===n,{timeout:8000},deLuis);
   soltar();await page.waitForNetworkIdle({idleTime:300});
   assert.equal(await page.$$eval('#fi-hist-lista li',ls=>ls.length),deLuis,'la respuesta vieja de Ana no se pintó en la ficha de Luis');
  }finally{soltar();page.off('request',frena);await page.setRequestInterception(false);}
  await cerrar('#dlg-ficha');
 });
 await t('16. Cambiar sueldo: la tarifa se recalcula al escribir y «Usar otra tarifa» la fija a mano',async()=>{
  await abrirFicha(ana.id);await page.click('#fi-sueldo .fi-acc');await page.waitForFunction(()=>document.querySelector('#dlg-sueldo').open&&!document.querySelector('#su-guardar').disabled);
  assert.equal(await page.$eval('#su-semanal',x=>x.value),'2500.00');assert.equal(await page.$eval('#su-desde',x=>x.value),hoy,'la caja muestra hoy; se guarda el lunes de su semana');
  assert.match(await page.$eval('#su-auto-texto',x=>x.textContent),/\$52\.08\/h/);
  await page.$eval('#su-semanal',x=>{x.value='';});await page.type('#su-semanal','3,000');
  assert.equal(await page.$eval('#su-auto-texto',x=>x.textContent),'Calculada automáticamente: $62.50/h');
  await page.click('#su-guardar');assert.equal(await page.$eval('#su-error',x=>x.textContent),'Escribe el motivo del cambio.');
  await page.click('#su-otra');assert.equal(await page.$eval('#su-hora',x=>x.classList.contains('oculto')),false);
  await page.type('#su-hora','70');await page.type('#su-motivo','Aumento acordado');
  assert.equal(await page.$eval('#su-error',x=>x.textContent),'','el aviso se quita al corregir');
  await (await page.$('#dlg-sueldo')).screenshot({path:resolve(capturas,'cambiar-sueldo-1280.png')});
  await page.click('#su-guardar');await page.waitForFunction(()=>!document.querySelector('#dlg-sueldo').open);await esperaFicha();
  await page.waitForFunction(()=>document.querySelector('#fi-sueldo-cuerpo').innerText.includes('$3,000.00'));
  assert.match(await page.$eval('#fi-sueldo-cuerpo',x=>x.innerText),/Tarifa acordada: \$70\.00\/h/);
  assert.deepEqual((await sueldos(ana)).at(-1),{semanal_centavos:300000,hora_centavos:7000,semana_desde:LUNES,motivo:'Aumento acordado'});
  // De regreso a la calculada: la tarifa a mano se quita.
  await page.click('#fi-sueldo .fi-acc');await page.waitForFunction(()=>document.querySelector('#dlg-sueldo').open&&!document.querySelector('#su-guardar').disabled);
  assert.equal(await page.$eval('#su-otra',x=>x.checked),true);assert.equal(await page.$eval('#su-hora',x=>x.value),'70.00');
  await page.click('#su-auto');await page.type('#su-motivo','Vuelve a la tarifa calculada');await page.click('#su-guardar');
  await page.waitForFunction(()=>!document.querySelector('#dlg-sueldo').open);await page.waitForFunction(()=>document.querySelector('#fi-sueldo-cuerpo').innerText.includes('Calculada automáticamente: $62.50/h'));
  assert.equal((await sueldos(ana)).at(-1).hora_centavos,null);assert.equal((await sueldos(ana)).length,3);
 });
 await t('17. Cambiar sueldo avisa si alguien más lo cambió y no pisa el otro cambio',async()=>{
  await page.click('#fi-sueldo .fi-acc');await page.waitForFunction(()=>document.querySelector('#dlg-sueldo').open&&!document.querySelector('#su-guardar').disabled);
  const {rows:[u]}=await pool.query('SELECT id FROM xecador_sueldos WHERE negocio_id=$1 AND empleado_id=$2 ORDER BY id DESC LIMIT 1',[nid,ana.id]);
  await guardarSueldo(nid,{empleado_id:ana.id,clave:randomUUID(),base:Number(u.id),semana_desde:LUNES,semanal:'3100.00',motivo:'Cambio desde otra pantalla'},{actorId:uid});
  await page.$eval('#su-semanal',x=>{x.value='3200';});await page.type('#su-motivo','Otro cambio');await page.click('#su-guardar');
  await page.waitForFunction(()=>document.querySelector('#su-error').textContent.includes('Alguien más'));
  assert.equal((await sueldos(ana)).at(-1).semanal_centavos,310000);await cerrar('#dlg-sueldo');await cerrar('#dlg-ficha');
 });
 await t('18. «Capturar sueldos»: todo el equipo en una tabla; si un renglón está mal no se guarda ninguno',async()=>{
  // Con «Mostrar bajas» la lista trae también a las bajas: la tabla de sueldos no.
  await page.click('#ver-bajas');await page.waitForSelector(tarjeta(elena.id));
  await page.click('#btn-sueldos');await page.waitForFunction(()=>document.querySelector('#dlg-sueldos').open&&!document.querySelector('#ss-guardar').disabled);
  const filas=await page.$$eval('#ss-filas tr',ts=>ts.map(t=>[t.querySelector('th b').textContent,t.querySelector('.ss-col-puesto').textContent,t.querySelector('input').value]));
  assert.deepEqual(filas.map(f=>f[0]),['Ana Torres','Luis García','Sofía Méndez','Rosa '+XSS],'solo activos, en orden de número');
  assert.deepEqual(filas[0].slice(1),['Cocina','3100.00']);assert.equal(filas[1][2],'');
  assert.equal(await page.$eval('#ss-cuenta',x=>x.textContent),'Falta el sueldo de 3 de 4 empleados.');
  assert.equal(await page.$eval('#ss-desde',x=>x.value),hoy,'la caja muestra hoy; se guarda el lunes de su semana');
  const fila=id=>`#ss-filas tr[data-empleado="${id}"] input`;
  await page.type(fila(luis.id),'2,800');await page.type(fila(sofia.id),'dos mil');
  assert.equal(await page.$eval('#ss-cuenta',x=>x.textContent),'Falta el sueldo de 1 de 4 empleados.');
  await page.click('#ss-guardar');
  assert.equal(await page.$eval('#ss-error',x=>x.textContent),'Revisa el renglón marcado: no se guardó nada.');
  assert.equal((await sueldos(luis)).length,0);
  await page.$eval(fila(sofia.id),x=>{x.value='';});await page.type(fila(sofia.id),'2200');
  assert.equal(await page.$eval('#ss-error',x=>x.textContent),'','el aviso se quita al corregir el renglón');
  await (await page.$('#dlg-sueldos')).screenshot({path:resolve(capturas,'capturar-sueldos-1280.png')});
  await page.click('#ss-guardar');await page.waitForFunction(()=>!document.querySelector('#dlg-sueldos').open,{timeout:10000});
  assert.match(await page.$eval('#aviso',x=>x.textContent),/Se guardaron 2 sueldos/);
  assert.deepEqual(await sueldos(luis),[{semanal_centavos:280000,hora_centavos:null,semana_desde:LUNES,motivo:'Captura de sueldos semanales'}]);
  assert.equal((await sueldos(sofia))[0].semanal_centavos,220000);assert.equal((await sueldos(ana)).length,4,'a quien no cambió no se le agrega nada');
  await page.click('#ver-bajas');await page.waitForFunction(s=>!document.querySelector(s),{},tarjeta(elena.id));
 });
 await t('19. «Capturar sueldos»: un renglón que falla no detiene a los demás, reintentar no duplica y la tarifa acordada se conserva',async()=>{
  // Luis tiene una tarifa acordada desde otra pantalla.
  const {rows:[ul]}=await pool.query('SELECT id FROM xecador_sueldos WHERE negocio_id=$1 AND empleado_id=$2 ORDER BY id DESC LIMIT 1',[nid,luis.id]);
  await guardarSueldo(nid,{empleado_id:luis.id,clave:randomUUID(),base:Number(ul.id),semana_desde:LUNES,semanal:'2800.00',hora:'65.00',motivo:'Tarifa acordada'},{actorId:uid});
  await page.click('#btn-sueldos');await page.waitForFunction(()=>document.querySelector('#dlg-sueldos').open&&!document.querySelector('#ss-guardar').disabled);
  const fila=id=>`#ss-filas tr[data-empleado="${id}"] input`;
  await page.$eval(fila(luis.id),x=>{x.value='';});await page.type(fila(luis.id),'2900');await page.type(fila(rosa.id),'2000');
  const quitar=await perderRespuesta(luis.id);
  await page.click('#ss-guardar');await page.waitForFunction(()=>document.querySelector('#ss-error').textContent.startsWith('Se guardaron 1 de 2'),{timeout:10000});
  assert.match(await page.$eval(`#ss-filas tr[data-empleado="${luis.id}"] .ss-nota`,x=>x.textContent),/Sin conexión/);
  assert.equal((await sueldos(luis)).length,3,'el de Luis sí llegó al servidor');
  await quitar();
  await page.click('#ss-guardar');await page.waitForFunction(()=>!document.querySelector('#dlg-sueldos').open,{timeout:10000});
  assert.deepEqual((await sueldos(luis)).map(s=>[s.semanal_centavos,s.hora_centavos]),[[280000,null],[280000,6500],[290000,6500]],'el reintento no duplicó y la tarifa acordada se conservó');
  assert.deepEqual((await sueldos(rosa)).map(s=>s.semanal_centavos),[200000]);
  await page.click('#btn-sueldos');await page.waitForFunction(()=>document.querySelector('#dlg-sueldos').open&&!document.querySelector('#ss-guardar').disabled);
  assert.equal(await page.$eval('#ss-cuenta',x=>x.textContent),'Los 4 empleados tienen sueldo.');await cerrar('#dlg-sueldos');
 });
 await t('20. sin sueldo ni horario la ficha lo dice y ofrece capturarlo',async()=>{
  const carlos=await alta(7,'Carlos Núñez','Cocina');
  await equipo();await abrirFicha(carlos.id);
  assert.match(await page.$eval('#fi-sueldo-cuerpo',x=>x.innerText),/Sin sueldo capturado/);assert.equal(await page.$eval('#fi-sueldo .fi-acc',b=>b.textContent),'Capturar sueldo');
  assert.match(await page.$eval('#fi-horario-cuerpo',x=>x.innerText),/Sin horario base/);
  await page.click('#fi-sueldo .fi-acc');await page.waitForFunction(()=>document.querySelector('#dlg-sueldo').open&&!document.querySelector('#su-guardar').disabled);
  await page.type('#su-semanal','2000');assert.equal(await page.$eval('#su-auto-texto',x=>x.textContent),'Calculada automáticamente: falta su horario base');
  // Se pierde la respuesta de «Guardar»: el sueldo sí llegó, y reintentar no lo duplica.
  await page.type('#su-motivo','Sueldo al ingresar');
  const quitar=await perderRespuesta(carlos.id);
  await page.click('#su-guardar');await page.waitForFunction(()=>document.querySelector('#su-error').textContent.includes('Sin conexión')&&!document.querySelector('#su-guardar').disabled,{timeout:8000});
  assert.equal(await page.$eval('#dlg-sueldo',d=>d.open),true,'el diálogo sigue abierto con lo escrito');
  await quitar();
  await page.click('#su-guardar');await page.waitForFunction(()=>!document.querySelector('#dlg-sueldo').open,{timeout:8000});
  assert.deepEqual((await sueldos(carlos)).map(s=>s.semanal_centavos),[200000],'un solo sueldo');
  await cerrar('#dlg-ficha');
 });
 await t('21. a 390 px: tarjetas, ficha a pantalla completa y tabla de sueldos sin desbordarse',async()=>{
  await page.setViewport({width:390,height:844,isMobile:true,hasTouch:true});await equipo();
  const fuera=()=>page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1);
  assert.equal(await fuera(),false);
  const desborda=await page.$$eval('#lista .emp',cs=>cs.filter(c=>{const r=c.getBoundingClientRect();return [...c.children].some(x=>x.getBoundingClientRect().right>r.right+1);}).length);assert.equal(desborda,0);
  await page.screenshot({path:resolve(capturas,'equipo-390.png')});
  await abrirFicha(ana.id);
  assert.equal(await page.$eval('#dlg-ficha',d=>Math.round(d.getBoundingClientRect().width)),390);
  assert.equal(await page.$eval('#dlg-ficha',d=>d.scrollWidth<=d.clientWidth+1),true,'la ficha no se sale de lado');
  assert.equal(await page.$eval('#fi-cal',c=>c.scrollWidth<=c.clientWidth+1),true,'el calendario cabe');
  await page.screenshot({path:resolve(capturas,'ficha-390.png')});
  await page.$eval('#fi-asistencia',s=>s.scrollIntoView());await page.screenshot({path:resolve(capturas,'ficha-mes-390.png')});
  await cerrar('#dlg-ficha');
  await page.click('#btn-sueldos');await page.waitForFunction(()=>document.querySelector('#dlg-sueldos').open&&!document.querySelector('#ss-guardar').disabled);
  assert.equal(await page.$eval('.ss-marco',m=>m.scrollWidth<=m.clientWidth+1),true,'la tabla cabe sin arrastrar de lado');
  await page.screenshot({path:resolve(capturas,'capturar-sueldos-390.png')});await cerrar('#dlg-sueldos');
  await page.setViewport({width:1280,height:1000});
 });
 await t('22. lo que escribe el usuario se muestra como texto, nunca como HTML',async()=>{
  await equipo();await abrirFicha(rosa.id);
  assert.equal(await page.$eval('#fi-titulo',x=>x.textContent),'Rosa '+XSS);assert.match(await page.$eval('#fi-sub',x=>x.textContent),/<script>/);
  await cerrar('#dlg-ficha');await abrirMenu(rosa.id);assert.equal(await page.$eval(tarjeta(rosa.id)+' .mas',b=>b.getAttribute('aria-label')),'Acciones de Rosa '+XSS);await page.keyboard.press('Escape');
  await page.click('#btn-sueldos');await page.waitForFunction(()=>document.querySelector('#dlg-sueldos').open&&!document.querySelector('#ss-guardar').disabled);
  assert.equal(await page.evaluate(()=>window.__xss),undefined);
  assert.equal(await page.$$eval('#lista img, #dlg-ficha img, #ss-filas img, #emp-menu img, #lista script, #dlg-ficha script, #ss-filas script',xs=>xs.length),0);
  await cerrar('#dlg-sueldos');
 });
 await t('23. la prenómina ya no dice que la tarifa se acuerda por separado y cambia el sueldo con este mismo diálogo',async()=>{
  const html=await (await fetch(server.base+'/personal-prenomina.js')).text();
  // Fase 6: ya no tiene un diálogo de sueldo propio; abre el de la ficha en la semana que se revisa.
  assert.match(html,/f\.cambiarSueldo\(\{ id: e\.id, nombre: e\.nombre \}, \{ desde: semana \}\)/);assert.doesNotMatch(html,/se acuerda por separado|pn-sueldo/);
 });
 await t('24. sin errores de JavaScript en la página',()=>{assert.deepEqual(errores,[]);});
}finally{if(browser)await browser.close();if(server)server.detener();await pool.end();}
console.log(`RESULTADO ${pasadas} pasadas, ${fallidas} fallidas`);if(fallidas)process.exitCode=1;
