// Operación de ausencias y cierre. Los datos del servidor se pintan como texto.
(() => {
 'use strict';
 const $=id=>document.getElementById(id);
 const categoria={permiso:'Permiso',vacaciones:'Vacaciones',incapacidad:'Incapacidad'};
 const estados={pendiente:'Pendiente',aprobada:'Aprobada',rechazada:'Rechazada',cancelada:'Cancelada'};
 let empleados=[],solicitudes=[],cursor=null,peticion=0,reporte=null,objetivo=null,clave=null,movimiento=null,cierreClave=null;
 const texto=(tag,valor,clase)=>{const e=document.createElement(tag);e.textContent=valor;if(clase)e.className=clase;return e;};
 const opciones=(sel,lista)=>{sel.replaceChildren();for(const e of lista){const o=document.createElement('option');o.value=e.id;o.textContent=`#${e.numero_empleado} ${e.nombre}${e.estatus==='baja'?' · Baja':''}`;sel.append(o);}};
 const post=(url,body)=>api(url,{method:'POST',body:JSON.stringify(body)});
 const fallo=(r,id)=>{if(r.status===401||r.status===403)manejarError(r);else $(id).textContent=r.datos?.error||'No se pudo guardar. Revisa la conexión e inténtalo de nuevo.';};
 document.body.insertAdjacentHTML('beforeend',`
 <dialog id="op-periodo" aria-labelledby="op-periodo-titulo"><form id="op-periodo-form" novalidate>
  <h2 id="op-periodo-titulo">Registrar un periodo</h2><p class="pista">Se cuentan los días de trabajo del horario asignado. Los descansos quedan fuera.</p>
  <label for="op-empleado">Empleado</label><select id="op-empleado"></select>
  <label for="op-categoria">Tipo</label><select id="op-categoria"><option value="permiso">Permiso</option><option value="vacaciones">Vacaciones</option></select>
  <p class="pista">¿Una incapacidad del IMSS? Usa «+ Registrar incapacidad»: lleva el certificado.</p>
  <div class="exportar"><label>Desde<input type="date" id="op-desde"></label><label>Hasta<input type="date" id="op-hasta"></label></div>
  <label for="op-motivo">Motivo</label><textarea id="op-motivo" maxlength="300"></textarea>
  <label class="chk"><input type="checkbox" id="op-aprobar" checked> Aprobar al guardar</label>
  <p class="pista">Un periodo aprobado justifica la ausencia. Las horas trabajadas siguen saliendo de las checadas.</p>
  <p class="error" id="op-periodo-error" role="alert"></p><div class="acciones"><button type="button" class="btn sec" data-cerrar="op-periodo">Cancelar</button><button type="submit" class="btn" id="op-periodo-guardar">Guardar periodo</button></div>
 </form></dialog>
 <dialog id="op-incap" aria-labelledby="op-incap-titulo"><form id="op-incap-form" novalidate>
  <h2 id="op-incap-titulo">Registrar incapacidad</h2>
  <p class="pista">Captúrala como viene en el certificado del IMSS. Los días de trabajo que cubre no cuentan como falta y no se pagan en la prenómina: los cubre el IMSS.</p>
  <label for="op-incap-empleado">Empleado</label><select id="op-incap-empleado"></select>
  <label for="op-incap-ramo">Tipo de incapacidad</label><select id="op-incap-ramo"><option value="enfermedad_general">Enfermedad general</option><option value="riesgo_trabajo">Riesgo de trabajo</option><option value="maternidad">Maternidad</option></select>
  <label for="op-incap-certificado">Certificado</label><select id="op-incap-certificado"><option value="inicial">Inicial</option><option value="subsecuente">Subsecuente</option><option value="recaida">Recaída</option></select>
  <label for="op-incap-folio">Folio del certificado (opcional)</label><input id="op-incap-folio" maxlength="24" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="Ej. AB123456">
  <div class="exportar"><label>Primer día<input type="date" id="op-incap-desde"></label><label>Días autorizados<input type="number" id="op-incap-dias" min="1" max="366" step="1" inputmode="numeric"></label></div>
  <p class="estado" id="op-incap-fin" aria-live="polite"></p>
  <label for="op-incap-nota">Nota (opcional)</label><textarea id="op-incap-nota" maxlength="200"></textarea>
  <p class="error" id="op-incap-error" role="alert"></p><div class="acciones"><button type="button" class="btn sec" data-cerrar="op-incap">Cancelar</button><button type="submit" class="btn" id="op-incap-guardar">Guardar incapacidad</button></div>
 </form></dialog>
 <dialog id="op-decision" aria-labelledby="op-decision-titulo"><form id="op-decision-form" novalidate>
  <h2 id="op-decision-titulo"></h2><p class="pista" id="op-decision-texto"></p>
  <label for="op-decision-motivo">Motivo de la decisión</label><textarea id="op-decision-motivo" maxlength="300"></textarea>
  <p class="error" id="op-decision-error" role="alert"></p><div class="acciones"><button type="button" class="btn sec" data-cerrar="op-decision">Volver</button><button type="submit" class="btn" id="op-decision-guardar">Confirmar</button></div>
 </form></dialog>
 <dialog id="op-saldo" aria-labelledby="op-saldo-titulo"><form id="op-saldo-form" novalidate>
  <h2 id="op-saldo-titulo">Días de vacaciones</h2><p class="pista">Consulta el saldo por año. Las vacaciones aprobadas reservan sus días; al cancelarlas se liberan.</p>
  <label for="op-saldo-empleado">Empleado</label><select id="op-saldo-empleado"></select>
  <label for="op-saldo-anio">Año</label><input type="number" id="op-saldo-anio" min="2000" max="2100">
  <div class="estado" id="op-saldo-resumen" style="margin-top:12px" aria-live="polite"></div>
  <button type="button" class="btn sec" id="op-saldo-automaticas" style="margin:12px 0">Asignación por aniversario</button>
  <div class="exportar"><label>Acción<select id="op-saldo-accion"><option value="1">Agregar días</option><option value="-1">Descontar días</option></select></label><label>Días<input type="number" id="op-saldo-dias" min="1" max="366" step="1"></label></div>
  <label for="op-saldo-motivo">Motivo del ajuste</label><textarea id="op-saldo-motivo" maxlength="300"></textarea>
  <label class="chk oculto" id="op-saldo-auto-aviso"><input type="checkbox" id="op-saldo-confirmar-auto"> Estos días son adicionales: revisé que no duplican la asignación automática.</label>
  <p class="error" id="op-saldo-error" role="alert"></p><div class="acciones"><button type="button" class="btn sec" data-cerrar="op-saldo">Cerrar</button><button type="submit" class="btn" id="op-saldo-guardar">Guardar ajuste</button></div>
  <details style="margin-top:14px"><summary>Últimos movimientos</summary><div class="lista" id="op-saldo-historial"></div></details>
 </form></dialog>
 <dialog id="op-cierre" aria-labelledby="op-cierre-titulo"><form id="op-cierre-form" novalidate>
  <h2 id="op-cierre-titulo"></h2><p class="pista" id="op-cierre-texto"></p>
  <label class="chk oculto" id="op-cierre-excepcion-label"><input type="checkbox" id="op-cierre-excepcion"> Cerrar con respuestas del empleado pendientes</label>
  <label for="op-cierre-motivo">Nota de la revisión</label><textarea id="op-cierre-motivo" maxlength="500"></textarea>
  <p class="error" id="op-cierre-error" role="alert"></p><div class="acciones"><button type="button" class="btn sec" data-cerrar="op-cierre">Volver</button><button type="submit" class="btn" id="op-cierre-guardar">Confirmar</button></div>
 </form></dialog>`);
 document.querySelectorAll('[data-cerrar]').forEach(b=>b.addEventListener('click',()=>$(b.dataset.cerrar).close()));
 $('tab-ausencias').addEventListener('click',()=>mostrarPestana('ausencias'));
 async function equipo() {
  const r=await api('/api/personal/empleados?incluirBajas=true');
  if(!r.ok){fallo(r,'au-error');return false;}
  empleados=r.datos.empleados||[];return true;
 }
 async function cargar(mas=false) {
  const turno=++peticion;$('au-error').textContent='';
  const params=new URLSearchParams({estado:$('au-estado').value});if(mas&&cursor)params.set('antes',cursor);
  const r=await api('/api/personal/ausencias?'+params);
  if(turno!==peticion)return;
  if(!r.ok){fallo(r,'au-error');return;}
  solicitudes=mas?solicitudes.concat(r.datos.solicitudes):r.datos.solicitudes;cursor=r.datos.siguiente;
  pintar();
 }
 function pintar() {
  const lista=$('au-lista');lista.replaceChildren();
  const buscar=plano($('au-buscar').value.trim());
  const visibles=solicitudes.filter(a=>!buscar||plano(a.empleado).includes(buscar)||String(a.numero).includes(buscar));
  for(const a of visibles) {
   const card=document.createElement('div');card.className='fila';card.dataset.ausencia=a.id;
   const info=document.createElement('div');info.className='info';
   info.append(texto('div',`#${a.numero} ${a.empleado} · ${categoria[a.categoria]}`,'que'));
   info.append(texto('div',`${fechaCorta(a.desde)} al ${fechaCorta(a.hasta)}${a.dias.length?' · '+plural(a.dias.length,'día de trabajo','días de trabajo'):''}`,'det'));
   info.append(texto('div',a.motivo,'det'));
   if(a.resuelta_por)info.append(texto('div',`${a.resuelta_por} · ${fechaHoraLocal(a.resuelta_at)}${a.nota&&a.nota!==a.motivo?' · '+a.nota:''}`,'det'));
   card.append(info,etiqueta(estados[a.estado],a.estado==='aprobada'?'verde':a.estado==='pendiente'?'amarilla':'gris'));
   if(a.estado==='pendiente')card.append(boton('Aprobar','btn',()=>decidir(a,'aprobada')),boton('Rechazar','btn sec',()=>decidir(a,'rechazada')));
   if(['pendiente','aprobada'].includes(a.estado))card.append(boton('Cancelar periodo','btn sec',()=>decidir(a,'cancelada')));
   lista.append(card);
  }
  // Fase 4: vacío, una línea que explica para qué sirve y un ejemplo.
  if(!visibles.length&&buscar)lista.append(texto('p','No hay coincidencias.','pista-bloque'));
  else if(!visibles.length){
   const vacio=document.createElement('div');vacio.className='au-vacio';
   vacio.append(texto('p',$('au-estado').value==='pendiente'?'No hay solicitudes por aprobar.':'No hay periodos en este estado.','que'),
    texto('p','Aquí se registran los días que alguien no viene con permiso, de vacaciones o incapacitado: así no cuentan como falta.','pista-bloque'),
    texto('p','Ejemplo: «Vacaciones del 22 al 27 de diciembre», «Permiso el lunes 8 por una cita médica» o una incapacidad del IMSS de 3 días.','pista-bloque'));
   lista.append(vacio);
  }
  $('au-mas').classList.toggle('oculto',!cursor);
 }
 async function abrir(){await cargar();}
 $('au-estado').addEventListener('change',()=>cargar());$('au-buscar').addEventListener('input',pintar);$('au-mas').addEventListener('click',()=>cargar(true));
 $('au-nueva').addEventListener('click',async()=>{
  if(!await equipo())return;
  if(!empleados.length){aviso('Da de alta un empleado primero.');return;}
  opciones($('op-empleado'),empleados);$('op-desde').value=hoyLocal();$('op-hasta').value=hoyLocal();$('op-motivo').value='';$('op-aprobar').checked=true;
  $('op-periodo-error').textContent='';clave=crypto.randomUUID();$('op-periodo').showModal();
 });
 $('op-periodo-form').addEventListener('submit',async ev=>{
  ev.preventDefault();const btn=$('op-periodo-guardar');if(btn.disabled)return;btn.disabled=true;
  try {
   const r=await post('/api/personal/ausencias',{clave,empleado_id:$('op-empleado').value,categoria:$('op-categoria').value,desde:$('op-desde').value,hasta:$('op-hasta').value,motivo:$('op-motivo').value,aprobar:$('op-aprobar').checked});
   if(!r.ok){fallo(r,'op-periodo-error');return;}
   $('op-periodo').close();$('au-estado').value=r.datos.solicitud.estado;await cargar();aviso(r.datos.solicitud.estado==='aprobada'?'Periodo aprobado':'Solicitud registrada');
  }finally{btn.disabled=false;}
 });
 // Incapacidad del IMSS (1-dic-2026): con su certificado; queda aprobada al guardarla.
 const DIAS_SEMANA=['domingo','lunes','martes','miércoles','jueves','viernes','sábado'];
 const masDias=(iso,n)=>{const [a,m,d]=iso.split('-').map(Number);return new Date(Date.UTC(a,m-1,d+n)).toISOString().slice(0,10);};
 const conDia=iso=>`${DIAS_SEMANA[new Date(iso+'T12:00:00Z').getUTCDay()]} ${fechaCorta(iso)}`;
 let incapClave=null,incapAlGuardar=null;
 function finIncapacidad(){
  const desde=$('op-incap-desde').value,dias=Number($('op-incap-dias').value);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(desde)||!Number.isInteger(dias)||dias<1||dias>366)return null;
  return masDias(desde,dias-1);
 }
 function pintarFinIncapacidad(){
  const fin=finIncapacidad();
  $('op-incap-fin').textContent=fin?`Termina el ${conDia(fin)}. Regresa el ${conDia(masDias(fin,1))} si le toca trabajar.`:'Escribe el primer día y los días autorizados del certificado.';
 }
 async function registrarIncapacidad(empleadoId,{alGuardar}={}){
  if(!await equipo())return;
  const activos=empleados.filter(e=>e.estatus!=='baja');
  if(!activos.length){aviso('Da de alta un empleado primero.');return;}
  opciones($('op-incap-empleado'),activos);if(empleadoId&&activos.some(e=>e.id===empleadoId))$('op-incap-empleado').value=empleadoId;
  $('op-incap-ramo').value='enfermedad_general';$('op-incap-certificado').value='inicial';$('op-incap-folio').value='';
  $('op-incap-desde').value=hoyLocal();$('op-incap-dias').value='';$('op-incap-nota').value='';$('op-incap-error').textContent='';
  incapClave=crypto.randomUUID();incapAlGuardar=alGuardar||null;pintarFinIncapacidad();$('op-incap').showModal();
 }
 for(const id of ['op-incap-desde','op-incap-dias'])$(id).addEventListener('input',pintarFinIncapacidad);
 // Con «?.»: una página sin el botón (una copia vieja en caché) no tumba el resto de Permisos.
 $('au-incapacidad')?.addEventListener('click',()=>registrarIncapacidad());
 $('op-incap-form').addEventListener('submit',async ev=>{
  ev.preventDefault();const btn=$('op-incap-guardar');if(btn.disabled)return;
  const fin=finIncapacidad();
  if(!fin){$('op-incap-error').textContent='Escribe el primer día y los días autorizados del certificado (de 1 a 366).';$('op-incap-dias').focus();return;}
  btn.disabled=true;
  try {
   const r=await post('/api/personal/ausencias',{clave:incapClave,empleado_id:$('op-incap-empleado').value,categoria:'incapacidad',desde:$('op-incap-desde').value,hasta:fin,motivo:$('op-incap-nota').value,
    incapacidad:{ramo:$('op-incap-ramo').value,certificado:$('op-incap-certificado').value,folio:$('op-incap-folio').value,dias:Number($('op-incap-dias').value)}});
   if(!r.ok){fallo(r,'op-incap-error');return;}
   $('op-incap').close();
   if(incapAlGuardar)incapAlGuardar(r.datos.solicitud);
   else {$('au-estado').value=r.datos.solicitud.estado;await cargar();}
   aviso('Incapacidad registrada');
  }finally{btn.disabled=false;}
 });
 function decidir(a,accion){
  objetivo={a,accion};$('op-decision-titulo').textContent=accion==='aprobada'?'Aprobar periodo':accion==='rechazada'?'Rechazar solicitud':'Cancelar periodo';
  $('op-decision-texto').textContent=`${a.empleado} · ${categoria[a.categoria]} · ${fechaCorta(a.desde)} al ${fechaCorta(a.hasta)}`;
  $('op-decision-motivo').value=accion==='aprobada'?a.motivo:'';$('op-decision-error').textContent='';$('op-decision').showModal();
 }
 $('op-decision-form').addEventListener('submit',async ev=>{
  ev.preventDefault();const btn=$('op-decision-guardar');if(btn.disabled||!objetivo)return;btn.disabled=true;const {a,accion}=objetivo;
  try{
   const r=await post('/api/personal/ausencias/'+a.id+'/resolver',{accion,base:a.version,motivo:$('op-decision-motivo').value});
   if(!r.ok){fallo(r,'op-decision-error');return;}
   $('op-decision').close();await cargar();aviso('Decisión guardada');
  }finally{btn.disabled=false;}
 });
 async function ver(id){
  $('au-estado').value='todas';$('au-buscar').value='';await mostrarPestana('ausencias');
  const turno=peticion;
  if(!solicitudes.some(a=>a.id===id)){
   const r=await api('/api/personal/ausencias/'+encodeURIComponent(id));if(turno!==peticion)return;
   if(!r.ok){fallo(r,'au-error');return;}solicitudes.unshift(r.datos.solicitud);pintar();
  }
  document.querySelector(`[data-ausencia="${id}"]`)?.scrollIntoView({block:'center'});
 }
 let saldoPeticion=0;
 async function saldo(){
  const turno=++saldoPeticion;const eid=$('op-saldo-empleado').value,anio=$('op-saldo-anio').value;
  $('op-saldo-resumen').textContent='Consultando días…';
  const r=await api('/api/personal/vacaciones/saldo?'+new URLSearchParams({empleado_id:eid,anio}));if(turno!==saldoPeticion)return;
  if(!r.ok){$('op-saldo-resumen').textContent='';fallo(r,'op-saldo-error');return;}
  const d=r.datos;$('op-saldo-resumen').textContent=`${d.disponibles} días disponibles · ${d.reservados} aprobados · ${d.asignados} capturados`;
  $('op-saldo-auto-aviso').classList.toggle('oculto',!d.automatica?.activa||Number(anio)<d.automatica.primer_anio);$('op-saldo-confirmar-auto').checked=false;
  const lista=$('op-saldo-historial');lista.replaceChildren();for(const m of d.movimientos)lista.append(texto('p',`${m.dias>0?'+':''}${m.dias} días · ${m.motivo} · ${m.autor} · ${fechaHoraLocal(m.created_at)}`,'pista-bloque'));
 }
 $('au-vacaciones').addEventListener('click',async()=>{
  if(!await equipo())return;if(!empleados.length){aviso('Da de alta un empleado primero.');return;}
  opciones($('op-saldo-empleado'),empleados);$('op-saldo-anio').value=hoyLocal().slice(0,4);$('op-saldo-dias').value='';$('op-saldo-motivo').value='';$('op-saldo-error').textContent='';movimiento=crypto.randomUUID();$('op-saldo').showModal();saldo();
 });
 for(const id of ['op-saldo-empleado','op-saldo-anio'])$(id).addEventListener('change',()=>{movimiento=crypto.randomUUID();$('op-saldo-error').textContent='';saldo();});
 $('op-saldo-form').addEventListener('submit',async ev=>{
  ev.preventDefault();const btn=$('op-saldo-guardar');if(btn.disabled)return;btn.disabled=true;
  try{
   const r=await post('/api/personal/vacaciones/movimientos',{clave:movimiento,empleado_id:$('op-saldo-empleado').value,anio:Number($('op-saldo-anio').value),dias:Number($('op-saldo-dias').value)*Number($('op-saldo-accion').value),motivo:$('op-saldo-motivo').value,confirmar_automatico:$('op-saldo-confirmar-auto').checked});
   if(!r.ok){fallo(r,'op-saldo-error');return;}
   movimiento=crypto.randomUUID();$('op-saldo-dias').value='';$('op-saldo-motivo').value='';$('op-saldo-error').textContent='';await saldo();aviso('Días actualizados');
  }finally{btn.disabled=false;}
 });
 // Días (persona y día) con algo que impide cerrar: horas por revisar, turno incompleto o abierto, checadas durante una ausencia.
 const diasPorResolver=r=>(r.empleados||[]).reduce((n,e)=>n+(e.dias||[]).filter(d=>d.pendientes||d.incompletos||d.en_curso||(d.notas||[]).includes('asistencia_en_ausencia')).length,0);
 function semana(r){
  reporte=r;const div=$('hs-cierre');div.replaceChildren();if(!r.cierre)return;
  const c=r.cierre,terminada=r.semana.domingo<hoyLocal();
  const labels={abierta:'Semana abierta',cerrada:'Semana cerrada',requiere_revision:'La semana cambió: requiere revisión'};
  div.append(texto('h3',labels[c.estado]));
  div.append(texto('p',c.estado==='cerrada'?`Aprobada por ${c.autor} · ${fechaHoraLocal(c.fecha)}`:'El cierre conserva una copia de las horas revisadas. Si los registros cambian, volverá a pedir revisión.','pista-bloque'));
  // Fase 4: antes del botón, cuántos días faltan por resolver (los mismos que bloquean el cierre).
  const porResolver=diasPorResolver(r);
  if(c.estado!=='cerrada'&&porResolver){
   div.append(texto('p',`${plural(porResolver,'día','días')} por resolver antes de cerrar`,'cierre-pendientes'));
  }
  for(const b of c.bloqueos)div.append(texto('p',`${b.cantidad} ${b.cantidad===1?b.texto.replace('empleados','empleado').replace('solicitudes','solicitud'):b.texto}`,'horas-nota'));
  if(c.sin_respuesta)div.append(texto('p',c.estado==='cerrada'?`Cerrada con ${plural(c.sin_respuesta,'respuesta pendiente','respuestas pendientes')}. Las aceptaciones siguen pendientes.`:`${plural(c.sin_respuesta,'empleado sin respuesta','empleados sin respuesta')}. Su aceptación seguirá pendiente aunque autorices el cierre.`,'pista-bloque'));
  if(!terminada)div.append(texto('p','Podrás cerrar esta semana cuando termine el domingo.','pista-bloque'));
  // El cierre firma las horas para pagar: solo el administrador (la encargada con el permiso «Personal» ve el estado).
  const admin=!document.body.classList.contains('sin-admin');
  if(!admin&&c.estado!=='cerrada')div.append(texto('p','El cierre de la semana lo hace el administrador.','pista-bloque'));
  const acciones=document.createElement('div');acciones.className='atajos';
  if(admin&&c.estado!=='cerrada'){const b=boton('Cerrar semana','btn',()=>abrirCierre('cerrada'));b.disabled=!terminada||!!c.bloqueos.length||!r.empleados.length;acciones.append(b);}
  if(porResolver&&c.estado!=='cerrada')acciones.append(boton('Ver qué falta','btn sec',()=>{mostrarPestana('hoy');setTimeout(()=>$('ch-revisar-bloque').scrollIntoView({behavior:'smooth',block:'start'}),300);}));
  if(admin&&terminada&&c.base&&c.historial[0]?.accion==='cerrada')acciones.append(boton('Reabrir semana','btn sec',()=>abrirCierre('reabierta')));
  if(acciones.childElementCount)div.append(acciones);
  if(c.historial.length){const hist=document.createElement('details');hist.append(texto('summary','Historial de cierres'));for(const h of c.historial){const p=document.createElement('div');p.className='fila';p.append(texto('div',`${h.accion==='cerrada'?'Cierre':'Reapertura'} · ${h.autor} · ${fechaHoraLocal(h.created_at)} · ${h.motivo}`,'det'));if(admin&&h.accion==='cerrada')p.append(boton('Descargar copia del cierre','btn sec',()=>descargar(h.id)));hist.append(p);}div.append(hist);}
 }
 function abrirCierre(accion){
  objetivo={accion,reporte};cierreClave=crypto.randomUUID();const c=reporte.cierre;
  $('op-cierre-titulo').textContent=accion==='cerrada'?'Cerrar la semana':'Reabrir la semana';
  const tot=k=>reporte.empleados.reduce((n,e)=>n+(e.totales[k]||0),0);
  $('op-cierre-texto').textContent=`${fechaCorta(reporte.semana.lunes)} al ${fechaCorta(reporte.semana.domingo)} · ${hm(tot('trabajado'))} h trabajadas · ${tot('faltas')} faltas sin justificar · ${tot('justificadas')} justificadas.`;
  $('op-cierre-excepcion-label').classList.toggle('oculto',accion!=='cerrada'||!c.sin_respuesta);$('op-cierre-excepcion').checked=false;
  $('op-cierre-motivo').value=accion==='cerrada'?'Revisión semanal completada':'';$('op-cierre-error').textContent='';$('op-cierre').showModal();
 }
 $('op-cierre-form').addEventListener('submit',async ev=>{
  ev.preventDefault();const btn=$('op-cierre-guardar');if(btn.disabled||!objetivo)return;btn.disabled=true;const o=objetivo;
  try{
   const r=await post('/api/personal/checador/cierres',{clave:cierreClave,semana:o.reporte.semana.lunes,accion:o.accion,base:o.reporte.cierre.base,huella:o.reporte.cierre.huella,motivo:$('op-cierre-motivo').value,aceptar_sin_respuesta:$('op-cierre-excepcion').checked});
   if(!r.ok){fallo(r,'op-cierre-error');return;}
   $('op-cierre').close();if(HS_LUNES===o.reporte.semana.lunes)await cargarHoras();aviso(r.datos.reporte.cierre.estado==='requiere_revision'?'La semana cambió: vuelve a revisarla.':'Revisión guardada');
  }finally{btn.disabled=false;}
 });
 async function descargar(id){
  const r=await fetch('/api/personal/checador/cierres/'+id+'.csv',{credentials:'same-origin'});
  if(!r.ok){aviso('No se pudo descargar el cierre.');return;}await guardarDescarga(r,'semana-aprobada.csv');
 }
 window.XaborPersonalOperacion={abrir,ver,semana,registrarIncapacidad};
 if(typeof HORAS_REPORTE!=='undefined'&&HORAS_REPORTE)semana(HORAS_REPORTE);
})();
