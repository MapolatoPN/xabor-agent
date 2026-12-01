// Horario de la semana (Fase 3, 30-nov-2026): cada persona tiene su horario
// base (gris) y encima los cambios solo para un día (naranja). Las respuestas
// del negocio siempre se pintan como texto.
(() => {
 'use strict';
 const $=id=>document.getElementById(id),A='/api/personal/calendario',dias=['Lun','Mar','Mié','Jue','Vie','Sáb','Dom'];
 const categorias={permiso:'Permiso',vacaciones:'Vacaciones',incapacidad:'Incapacidad'};
 const texto=(tag,valor,clase)=>{const e=document.createElement(tag);e.textContent=valor;if(clase)e.className=clase;return e;};
 const boton=(valor,clase,fn)=>{const b=texto('button',valor,clase);b.type='button';b.addEventListener('click',fn);return b;};
 let lunes=null,datos=null,peticion=0,modal=0,objetivo=null,clave=null,ocupado=false,copia=null,copiaTurno=0,confirmando=false,diag=null,diagTurno=0,restaurar=null,baseDesdeCalendario=false;
 const post=(ruta,body)=>api(ruta,{method:'POST',body:JSON.stringify(body)});
 const error=(r,id)=>{if(r.status===401||r.status===403)manejarError(r);else $(id).textContent=textoDeError(r,'guardar el horario');};
 const horario=x=>x.estado==='turno'?`${x.entrada} a ${x.salida}${x.salida<x.entrada?' del día siguiente':''}`:x.estado==='descanso'?'Descanso':x.estado==='no_laboraba'?'No laboraba':'Sin horario base';
 // El cambio contradice la base: un descanso convertido en laboral, o al revés.
 const contradice=d=>d.origen==='calendario'&&['turno','descanso'].includes(d.horario_base?.estado)&&['turno','descanso'].includes(d.estado)&&d.horario_base.estado!==d.estado;
 // Fase 7: el tipo de jornada se calcula con las horas; el servidor hace la misma cuenta.
 const tipoDe=(entrada,salida)=>window.XaborJornadaTipo?.tipoDelTurno(entrada,salida) || null;
 const nombreTipo={diurna:'Diurna',nocturna:'Nocturna',mixta:'Mixta'};
 const pintarTipo=(caja,entrada,salida)=>{$(caja).textContent=nombreTipo[tipoDe($(entrada).value,$(salida).value)] || '—';};
 const diaCorto=f=>`${dias[(new Date(f+'T12:00:00Z').getUTCDay()+6)%7].toLowerCase()} ${Number(f.slice(-2))}`;
 $('turnos').innerHTML=`<div class="bloque">
  <div class="bloque-cab"><div><h2>Horario de la semana</h2><p class="pista-bloque">Cada persona tiene su horario base (en gris). Lo naranja es un cambio solo para ese día; lo demás sigue su horario base.</p></div>
   <div class="ct-nav"><button class="btn sec" id="ct-anterior" aria-label="Semana anterior del horario">‹</button><strong id="ct-semana"></strong><button class="btn sec" id="ct-siguiente" aria-label="Semana siguiente del horario">›</button><button class="btn sec" id="ct-hoy">Esta semana</button></div></div>
  <div class="barra"><input type="search" id="ct-buscar" aria-label="Buscar en el horario" placeholder="Buscar empleado o sucursal"></div>
  <div class="ct-acciones"><button class="btn sec" id="ct-base">Cambiar horario base</button><button class="btn" id="ct-asignar">Cambiar solo esta semana</button><button class="btn sec" id="ct-copiar">Copiar semana anterior</button><button class="btn sec" id="ct-csv">Descargar semana (CSV)</button><button class="btn sec" id="ct-recargar">Actualizar</button></div>
  <div class="ct-leyenda"><span><i class="ct-marca"></i> Horario base</span><span><i class="ct-marca planeado"></i> Cambio solo para este día</span><span><i class="ct-marca contradice"></i> Cambio que contradice su horario base</span><span><i class="ct-marca ausencia"></i> Ausencia aprobada</span></div>
  <p class="pista-bloque" id="ct-estado" role="status"></p><p class="error-linea" id="ct-error" role="alert"></p>
  <div id="ct-diagnostico" class="ct-diagnostico oculto" aria-live="polite"></div>
  <div id="ct-tabla" role="table" aria-label="Horario por empleado de lunes a domingo"></div><div id="ct-cobertura"></div>
  <p class="pista-bloque">Toca un día para cambiarlo solo esa fecha o consultar su historial. Los días anteriores, los turnos ya empezados y las ausencias aprobadas no se modifican. +1 significa que la salida es al día siguiente.</p>
 </div>`;
 document.body.insertAdjacentHTML('beforeend',`
 <dialog id="ct-dia-dialogo" aria-labelledby="ct-dia-titulo"><form id="ct-dia-form" novalidate>
  <h2 id="ct-dia-titulo"></h2><p id="ct-dia-contexto" class="pista"></p><p id="ct-dia-base" class="pista"></p>
  <label for="ct-dia-accion">Solo este día</label><select id="ct-dia-accion"><option value="turno">Asignar turno</option><option value="descanso">Marcar descanso</option><option value="habitual">Volver al horario base</option></select>
  <div id="ct-dia-horario">
   <div class="exportar"><label>Entrada<input type="time" id="ct-dia-entrada"></label><label>Salida<input type="time" id="ct-dia-salida"></label></div>
   <p class="pista" aria-live="polite">Tipo de jornada: <output id="ct-dia-tipo">—</output> <span class="ct-tipo-nota">(se calcula solo con las horas)</span></p></div>
  <label for="ct-dia-motivo">Nota del cambio</label><textarea id="ct-dia-motivo" maxlength="300"></textarea>
  <p class="error" id="ct-dia-error" role="alert"></p><div class="acciones"><button type="button" class="btn sec" id="ct-dia-cambiar-base">Cambiar su horario base</button><button type="button" class="btn sec" data-ct-cerrar="ct-dia-dialogo">Cerrar</button><button type="submit" class="btn" id="ct-dia-guardar">Guardar día</button></div>
  <details style="margin-top:12px"><summary>Historial de este día</summary><div id="ct-dia-historial" class="ct-historial"></div></details>
 </form></dialog>
 <dialog id="ct-base-dialogo" aria-labelledby="ct-base-titulo"><form id="ct-base-form" novalidate>
  <h2 id="ct-base-titulo">Cambiar horario base</h2>
  <p class="pista">El horario base es el de todas las semanas. Un cambio aplica desde la fecha que elijas; los días anteriores no se modifican.</p>
  <label for="ct-base-empleado">Empleado</label><select id="ct-base-empleado"></select>
  <p class="error" id="ct-base-error" role="alert"></p>
  <div class="acciones"><button type="button" class="btn sec" data-ct-cerrar="ct-base-dialogo">Cancelar</button><button type="submit" class="btn" id="ct-base-abrir">Abrir su horario base</button></div>
 </form></dialog>
 <dialog id="ct-asignar-dialogo" aria-labelledby="ct-asignar-titulo"><form id="ct-asignar-form" novalidate>
  <h2 id="ct-asignar-titulo">Cambiar solo esta semana</h2><p id="ct-asignar-semana" class="pista"></p>
  <label>Empleados</label><label class="chk"><input type="checkbox" id="ct-asignar-todos"><span id="ct-asignar-todos-texto">Seleccionar todos</span></label><div class="ct-equipo" id="ct-asignar-equipo"></div>
  <label>Días con este horario</label><div class="ct-dias" id="ct-asignar-dias"></div>
  <fieldset class="ct-modo"><legend>Los días de descanso</legend>
   <label class="chk"><input type="radio" name="ct-asignar-modo" value="respetar" checked> Cada quien descansa su día de siempre (su horario base)</label>
   <label class="chk"><input type="radio" name="ct-asignar-modo" value="marcados"> Solo cambian los días marcados; los demás quedan igual</label>
   <label class="chk"><input type="radio" name="ct-asignar-modo" value="descanso"> Los días que no marqué serán de descanso para todos</label>
  </fieldset>
  <div class="exportar"><label>Entrada<input type="time" id="ct-asignar-entrada" value="08:00"></label><label>Salida<input type="time" id="ct-asignar-salida" value="16:00"></label></div>
  <p class="pista" aria-live="polite">Tipo de jornada: <output id="ct-asignar-tipo">—</output> <span class="ct-tipo-nota">(se calcula solo con las horas)</span></p>
  <label for="ct-asignar-motivo">Nota de la planeación</label><textarea id="ct-asignar-motivo" maxlength="300"></textarea>
  <div class="ct-revision" id="ct-asignar-resumen" aria-live="polite"></div>
  <p class="ct-confirmar oculto" id="ct-asignar-confirmar" role="alert"></p><p class="error" id="ct-asignar-error" role="alert"></p>
  <div class="acciones"><button type="button" class="btn sec" data-ct-cerrar="ct-asignar-dialogo">Cancelar</button><button type="submit" class="btn" id="ct-asignar-guardar">Revisar y guardar</button></div>
 </form></dialog>
 <dialog id="ct-copiar-dialogo" aria-labelledby="ct-copiar-titulo"><form id="ct-copiar-form" novalidate>
  <h2 id="ct-copiar-titulo">Copiar horarios de otra semana</h2><p class="pista" id="ct-copiar-destino"></p>
  <label for="ct-copiar-desde">Semana de origen</label><input type="date" id="ct-copiar-desde">
  <label>Empleados</label><label class="chk"><input type="checkbox" id="ct-copiar-todos"><span id="ct-copiar-todos-texto">Seleccionar todos</span></label><div class="ct-equipo" id="ct-copiar-equipo"></div>
  <label class="chk"><input type="checkbox" id="ct-copiar-reemplazar"> Reemplazar también turnos y descansos ya planeados</label>
  <p class="pista">Se copian los horarios y descansos, sin copiar permisos ni vacaciones.</p>
  <button type="button" class="btn sec" id="ct-copiar-preparar">Ver qué se copiará</button>
  <div class="ct-revision oculto" id="ct-copiar-resumen" aria-live="polite"></div><p class="error" id="ct-copiar-error" role="alert"></p>
  <div class="acciones"><button type="button" class="btn sec" data-ct-cerrar="ct-copiar-dialogo">Cancelar</button><button type="submit" class="btn" id="ct-copiar-guardar" disabled>Copiar a esta semana</button></div>
 </form></dialog>
 <dialog id="ct-restaurar-dialogo" aria-labelledby="ct-restaurar-titulo"><form id="ct-restaurar-form" novalidate>
  <h2 id="ct-restaurar-titulo">Restaurar horario base</h2><p id="ct-restaurar-texto"></p><ul id="ct-restaurar-lista" class="ct-restaurar-lista"></ul>
  <p id="ct-restaurar-efecto" class="ct-confirmar"></p><p id="ct-restaurar-aviso" class="error-linea"></p>
  <label for="ct-restaurar-nota">Nota (opcional)</label><textarea id="ct-restaurar-nota" maxlength="200"></textarea>
  <p class="pista">No se borra nada: el cambio anterior queda en el historial de cada día.</p>
  <p class="error" id="ct-restaurar-error" role="alert"></p>
  <div class="acciones"><button type="button" class="btn sec" data-ct-cerrar="ct-restaurar-dialogo">Cancelar</button><button type="submit" class="btn" id="ct-restaurar-guardar">Sí, restaurar</button></div>
 </form></dialog>`);
 document.querySelectorAll('[data-ct-cerrar]').forEach(b=>b.addEventListener('click',()=>{if(!ocupado)$(b.dataset.ctCerrar).close();}));
 for(const id of ['ct-dia-dialogo','ct-base-dialogo','ct-asignar-dialogo','ct-copiar-dialogo','ct-restaurar-dialogo'])$(id).addEventListener('cancel',e=>{if(ocupado)e.preventDefault();});
 $('tab-turnos').addEventListener('click',()=>mostrarPestana('turnos'));
 async function cargar(){
  const inicial=!lunes;if(!lunes)lunes=lunesLocal(hoyLocal());const turno=++peticion;
  datos=null;$('ct-tabla').replaceChildren();$('ct-cobertura').replaceChildren();$('ct-error').textContent='';$('ct-estado').textContent='Cargando horario…';
  diagTurno++;diag=null;$('ct-diagnostico').replaceChildren();$('ct-diagnostico').classList.add('oculto');
  $('ct-semana').textContent=`${fechaCorta(lunes)} – ${fechaCorta(sumarDiasLocal(lunes,6))}`;
  for(const id of ['ct-base','ct-asignar','ct-copiar','ct-csv'])$(id).disabled=true;
  const r=await api(A+'?'+new URLSearchParams({semana:lunes}));if(turno!==peticion)return;
  if(!r.ok){$('ct-estado').textContent='';error(r,'ct-error');return;}
  if(inicial&&lunes!==lunesLocal(r.datos.hoy)){lunes=lunesLocal(r.datos.hoy);return cargar();}
  datos=r.datos;const editable=datos.empleados.some(e=>e.dias.some(d=>d.editable));
  $('ct-asignar').disabled=!editable;$('ct-copiar').disabled=!editable;$('ct-csv').disabled=false;$('ct-base').disabled=!datos.empleados.some(e=>e.estatus==='activo');
  $('ct-siguiente').disabled=sumarDiasLocal(lunes,7)>sumarDiasLocal(datos.hoy,366);
  pintar();cargarDiagnostico();
 }
 function pintar(){
  if(!datos)return;const buscar=plano($('ct-buscar').value.trim());
  const visibles=datos.empleados.filter(e=>!buscar||plano(e.nombre+' '+(e.sucursal||'')).includes(buscar)||String(e.numero).includes(buscar));
  const tabla=$('ct-tabla');tabla.replaceChildren();
  $('ct-estado').textContent=datos.solo_lectura?'El horario está disponible solo para consulta. La tablet sigue usando los turnos guardados.':visibles.length?`${plural(visibles.length,'empleado','empleados')}. Los cambios se aplican únicamente a las fechas elegidas.`:datos.empleados.length?'No hay empleados con esa búsqueda.':'No hay empleados en esta semana.';
  const cab=document.createElement('div');cab.className='ct-fila ct-cabecera';cab.setAttribute('role','row');
  for(const t of ['Empleado',...dias.map((d,i)=>`${d} ${Number(sumarDiasLocal(lunes,i).slice(-2))}`)]){const el=texto('div',t);el.setAttribute('role','columnheader');cab.append(el);}tabla.append(cab);
  for(const e of visibles){
   const fila=document.createElement('div');fila.className='ct-fila';fila.dataset.ctEmpleado=e.id;fila.setAttribute('role','row');
   const persona=document.createElement('div');persona.className='ct-persona';persona.setAttribute('role','rowheader');persona.append(texto('strong',`#${e.numero} ${e.nombre}`),texto('small',e.sucursal || 'Sin sucursal'));fila.append(persona);
   for(const [i,d] of e.dias.entries()){
    const celda=document.createElement('div');celda.className='ct-celda';celda.setAttribute('role','cell');
    const choca=contradice(d);
    const b=document.createElement('button');b.type='button';b.className='ct-dia'+(d.origen==='calendario'?' planeado':'')+(choca?' contradice':'')+(d.ausencia?' ausencia':'')+(!d.editable?' bloqueado':'');b.dataset.fecha=d.fecha;
    const descripcion=d.ausencia?categorias[d.ausencia.categoria]:d.estado==='turno'?`${d.entrada} a ${d.salida}${d.salida<d.entrada?' del día siguiente':''}`:d.estado==='descanso'?'Descanso':d.estado==='no_laboraba'?'No laboraba':'Por asignar';
    const origen=d.origen==='calendario'?`Cambio solo para este día. Horario base: ${horario(d.horario_base)}`:'Horario base';
    b.setAttribute('aria-label',`${e.nombre}, ${fechaCorta(d.fecha)}: ${descripcion}. ${origen}${d.bloqueo?'. '+d.bloqueo:''}`);b.title=`${descripcion} · ${origen}${d.bloqueo?' · '+d.bloqueo:''}`;
    b.append(texto('small',`${dias[i]} ${Number(d.fecha.slice(-2))}`,'ct-fecha'));
    if(d.ausencia)b.append(texto('b',d.ausencia.categoria==='vacaciones'?'V':d.ausencia.categoria==='permiso'?'P':'I'),texto('small','Ausencia'));
    else if(d.estado==='turno')b.append(texto('b',d.entrada),texto('b',d.salida+(d.salida<d.entrada?' +1':'')));
    else b.append(texto('b',d.estado==='descanso'?'—':d.estado==='no_laboraba'?'—':'+'),texto('small',d.estado==='descanso'?'Desc.':d.estado==='no_laboraba'?'Baja':'Asignar'));
    if(choca)b.append(texto('small',d.horario_base.estado==='descanso'?'Base: desc.':'Base: turno','ct-nota ct-base-nota'));
    else if(d.festivo)b.append(texto('small','Festivo','ct-nota'));
    else if(d.solicitud_pendiente)b.append(texto('small','Solicitud','ct-nota'));
    b.addEventListener('click',()=>abrirDia(e,d));celda.append(b);fila.append(celda);
   }tabla.append(fila);
  }
  const cobertura=$('ct-cobertura');cobertura.replaceChildren();cobertura.className='ct-cobertura';cobertura.append(texto('h3','Personas con turno, sin ausencia aprobada'));
  const valores=document.createElement('div');for(let i=0;i<7;i++){const p=texto('p',dias[i]);p.append(texto('strong',visibles.filter(e=>e.dias[i].estado==='turno'&&!e.dias[i].ausencia).length));valores.append(p);}cobertura.append(valores);
 }
 // ── Cambiar horario base: abre el mismo diálogo que Empleados › Horario base.
 function abrirHorarioBase(e){
  if(typeof abrirJornada!=='function')return;baseDesdeCalendario=true;
  abrirJornada({id:e.id,nombre:e.nombre,numero_empleado:e.numero,fecha_ingreso:e.fecha_ingreso});
 }
 $('dlg-jornada')?.addEventListener('close',()=>{if(baseDesdeCalendario){baseDesdeCalendario=false;if(!$('turnos').classList.contains('oculto'))cargar();}});
 $('ct-base').addEventListener('click',()=>{
  if(!datos||ocupado)return;const sel=$('ct-base-empleado');sel.replaceChildren();
  for(const e of datos.empleados.filter(e=>e.estatus==='activo')){const o=texto('option',`#${e.numero} ${e.nombre}`);o.value=e.id;sel.append(o);}
  $('ct-base-error').textContent='';$('ct-base-dialogo').showModal();
 });
 $('ct-base-form').addEventListener('submit',ev=>{ev.preventDefault();const e=datos?.empleados.find(x=>x.id===$('ct-base-empleado').value);if(!e){$('ct-base-error').textContent='Elige a un empleado.';return;}$('ct-base-dialogo').close();abrirHorarioBase(e);});
 async function abrirDia(e,d){
  if(ocupado)return;objetivo={e,d,semana:lunes};clave=crypto.randomUUID();const turno=++modal;
  $('ct-dia-titulo').textContent=`${e.nombre} · ${fechaCorta(d.fecha)}`;
  $('ct-dia-contexto').textContent=d.bloqueo || (d.origen==='habitual'?'Este día sigue su horario base. Lo que cambies aquí es solo para este día.':`Cambio solo para este día, de ${d.autor} · ${fechaHoraLocal(d.cambiado_at)}`);
  $('ct-dia-base').textContent=`Su horario base este día: ${horario(d.horario_base)}.`;
  if(d.ausencia){const ver=texto('button','Ver ausencia aprobada','btn sec');ver.type='button';ver.addEventListener('click',()=>{$('ct-dia-dialogo').close();window.XaborPersonalOperacion?.ver(d.ausencia.id);});$('ct-dia-contexto').append(document.createTextNode(' '),ver);}
  $('ct-dia-accion').value=d.estado==='descanso'?'descanso':'turno';$('ct-dia-entrada').value=d.entrada || '08:00';$('ct-dia-salida').value=d.salida || '16:00';$('ct-dia-motivo').value='Ajuste de turno';$('ct-dia-error').textContent='';
  pintarTipo('ct-dia-tipo','ct-dia-entrada','ct-dia-salida');
  for(const id of ['ct-dia-accion','ct-dia-entrada','ct-dia-salida','ct-dia-motivo','ct-dia-guardar'])$(id).disabled=!d.editable;
  $('ct-dia-cambiar-base').disabled=e.estatus!=='activo';
  $('ct-dia-accion').querySelector('[value=habitual]').disabled=d.origen==='habitual';horarioDia();$('ct-dia-historial').textContent='Consultando historial…';$('ct-dia-dialogo').showModal();
  const r=await api(A+'/historial?'+new URLSearchParams({empleado_id:e.id,fecha:d.fecha}));if(turno!==modal)return;
  const h=$('ct-dia-historial');h.replaceChildren();if(!r.ok){h.textContent=textoDeError(r,'consultar el historial');return;}
  for(const x of r.datos.historial)h.append(texto('p',`${x.accion==='habitual'?'Horario base':x.accion==='descanso'?'Descanso':x.entrada+' a '+x.salida} · ${x.autor} · ${fechaHoraLocal(x.created_at)} · ${x.motivo}`));
  if(!r.datos.historial.length)h.textContent='Sin cambios para este día: sigue su horario base.';
 }
 $('ct-dia-cambiar-base').addEventListener('click',()=>{if(ocupado||!objetivo)return;$('ct-dia-dialogo').close();abrirHorarioBase(objetivo.e);});
 function horarioDia(){$('ct-dia-horario').classList.toggle('oculto',$('ct-dia-accion').value!=='turno');}
 $('ct-dia-accion').addEventListener('change',horarioDia);
 for(const id of ['ct-dia-entrada','ct-dia-salida'])$(id).addEventListener('input',()=>pintarTipo('ct-dia-tipo','ct-dia-entrada','ct-dia-salida'));
 async function guardar(cambios,origen,motivo,id,dialogo,key){
  if(ocupado)return;ocupado=true;const semana=lunes;
  const btn=$({'ct-dia-dialogo':'ct-dia-guardar','ct-asignar-dialogo':'ct-asignar-guardar','ct-copiar-dialogo':'ct-copiar-guardar'}[dialogo]),titulo=btn.textContent;btn.disabled=true;btn.textContent='Guardando…';
  try{const r=await post(A,{clave:key,origen,motivo,cambios:cambios.map(({empleado,...p})=>p)});if(!r.ok){error(r,id);return;}$(dialogo).close();if(lunes===semana)await cargar();aviso(r.datos.guardados?`${plural(r.datos.guardados,'día guardado','días guardados')}`:'El horario ya tenía esos cambios.');}
  finally{ocupado=false;btn.disabled=false;btn.textContent=titulo;}
 }
 $('ct-dia-form').addEventListener('submit',async ev=>{ev.preventDefault();if(!objetivo?.d.editable)return;const {e,d}=objetivo;await guardar([{empleado_id:e.id,fecha:d.fecha,base:d.base,huella:d.huella,accion:$('ct-dia-accion').value,tipo:tipoDe($('ct-dia-entrada').value,$('ct-dia-salida').value),entrada:$('ct-dia-entrada').value,salida:$('ct-dia-salida').value}],'dia',$('ct-dia-motivo').value,'ct-dia-error','ct-dia-dialogo',clave);});
 function equipo(id){
  const cont=$(id);cont.replaceChildren();const activos=datos.empleados.filter(e=>e.dias.some(d=>d.editable));
  const prefijo=id.replace('-equipo','');$(prefijo+'-todos-texto').textContent=activos.length>50?'Seleccionar los primeros 50':'Seleccionar todos';$(prefijo+'-todos').checked=activos.length===1;$(prefijo+'-todos').indeterminate=false;
  for(const e of activos){const l=document.createElement('label');l.className='chk';const check=document.createElement('input');check.type='checkbox';check.value=e.id;check.checked=activos.length===1;l.append(check,document.createTextNode(`#${e.numero} ${e.nombre}`));cont.append(l);}
 }
 const seleccion=id=>[...$(id).querySelectorAll('input:checked')].map(e=>e.value);
 for(const prefijo of ['ct-asignar','ct-copiar']){
  $(prefijo+'-todos').addEventListener('change',()=>{[...$(prefijo+'-equipo').querySelectorAll('input')].forEach((c,i)=>c.checked=$(prefijo+'-todos').checked&&i<50);if(prefijo==='ct-asignar')cambioAsignacion();else invalidarCopia();});
  $(prefijo+'-equipo').addEventListener('change',()=>{const cs=[...$(prefijo+'-equipo').querySelectorAll('input')],n=cs.filter(c=>c.checked).length;$(prefijo+'-todos').checked=n===cs.length;$(prefijo+'-todos').indeterminate=n>0&&n<cs.length;});
 }
 // ── Cambiar solo esta semana. Por omisión cada quien conserva su descanso
 // base: un día marcado que para esa persona es de descanso no se toca.
 function asignacion(){
  const elegidos=seleccion('ct-asignar-equipo'),marcados=seleccion('ct-asignar-dias').map(Number),modo=$('ct-asignar-form').querySelector('[name=ct-asignar-modo]:checked')?.value || 'respetar';
  const entrada=$('ct-asignar-entrada').value,salida=$('ct-asignar-salida').value,tipo=tipoDe(entrada,salida);
  const cambios=[],omitidos=[],descansan=[],respetados=[],sinBase=new Set(),personas=new Set();
  for(const e of datos.empleados.filter(e=>elegidos.includes(e.id)))for(const [i,d] of e.dias.entries()){
   const marcado=marcados.includes(i),base=d.horario_base?.estado;let accion;
   if(modo==='descanso')accion=marcado?'turno':'descanso';
   else if(!marcado)continue;
   else if(modo==='respetar'&&base==='descanso'){respetados.push({empleado:e.nombre,fecha:d.fecha});continue;}
   else accion='turno';
   if(!d.editable){omitidos.push({empleado:e.nombre,fecha:d.fecha,motivo:d.bloqueo});continue;}
   if(accion==='turno'&&base==='sin_jornada')sinBase.add(e.nombre);
   // Lo que ya está así no se guarda: no pinta de naranja un día que no cambió.
   if(accion==='turno'?d.estado==='turno'&&d.entrada===entrada&&d.salida===salida:d.estado==='descanso')continue;
   if(accion==='turno'&&base==='descanso')descansan.push({id:e.id,empleado:e.nombre,fecha:d.fecha});
   personas.add(e.id);cambios.push({empleado_id:e.id,fecha:d.fecha,base:d.base,huella:d.huella,accion,tipo,entrada,salida});
  }
  return {elegidos,cambios,omitidos,modo,personas:personas.size,descansan,quienesDescansan:new Set(descansan.map(x=>x.id)).size,respetados,respetadas:new Set(respetados.map(x=>x.empleado)).size,sinBase:[...sinBase]};
 }
 const listaDias=xs=>xs.map(x=>`${x.empleado} (${diaCorto(x.fecha)})`).join(', ');
 function resumenAsignacion(){
  const p=asignacion(),cont=$('ct-asignar-resumen');cont.replaceChildren();
  if(!p.elegidos.length)cont.append(texto('p','Elige a quién le cambia el horario.'));
  else cont.append(texto('p',`Esto cambiará el horario de ${plural(p.personas,'persona','personas')}, solo esta semana: ${p.cambios.filter(c=>c.accion==='turno').length} turnos y ${p.cambios.filter(c=>c.accion==='descanso').length} descansos.`));
  if(p.quienesDescansan)cont.append(texto('p',`Incluye a ${plural(p.quienesDescansan,'persona que normalmente descansa','personas que normalmente descansan')} ese día: ${listaDias(p.descansan)}.`,'ct-ojo'));
  if(p.respetadas)cont.append(texto('p',`Se respeta el descanso de siempre de ${plural(p.respetadas,'persona','personas')}: ${listaDias(p.respetados)}.`));
  if(p.sinBase.length)cont.append(texto('p',`Sin horario base: ${p.sinBase.join(', ')}. Se les asigna en los días marcados.`));
  if(p.omitidos.length){const detalles=document.createElement('details');detalles.append(texto('summary',`${plural(p.omitidos.length,'día bloqueado que se conservará','días bloqueados que se conservarán')}`));const ul=document.createElement('ul');for(const o of p.omitidos)ul.append(texto('li',`${o.empleado} · ${fechaCorta(o.fecha)} · ${o.motivo}`));detalles.append(ul);cont.append(detalles);}
  $('ct-asignar-guardar').disabled=!p.cambios.length||p.elegidos.length>50;
  if(p.elegidos.length>50)cont.append(texto('p','Selecciona hasta 50 personas a la vez.'));
  // Pasa de la medianoche y dura más de 12 h: casi siempre es a. m. por p. m. (el servidor tampoco lo acepta).
  const largo=window.XaborJornadaTipo?.avisoTurnoLargo($('ct-asignar-entrada').value,$('ct-asignar-salida').value);
  if(largo){cont.append(texto('p',largo,'error-linea'));$('ct-asignar-guardar').disabled=true;}
  return p;
 }
 // Cualquier cambio en el formulario vuelve a pedir la vista previa.
 function cambioAsignacion(){pintarTipo('ct-asignar-tipo','ct-asignar-entrada','ct-asignar-salida');confirmando=false;$('ct-asignar-confirmar').classList.add('oculto');$('ct-asignar-confirmar').textContent='';$('ct-asignar-guardar').textContent='Revisar y guardar';resumenAsignacion();}
 $('ct-asignar').addEventListener('click',()=>{
  if(!datos||ocupado)return;equipo('ct-asignar-equipo');clave=crypto.randomUUID();$('ct-asignar-semana').textContent=$('ct-semana').textContent;$('ct-asignar-motivo').value='Planeación semanal';$('ct-asignar-error').textContent='';
  $('ct-asignar-form').querySelector('[name=ct-asignar-modo][value=respetar]').checked=true;
  const cont=$('ct-asignar-dias');cont.replaceChildren();for(let i=0;i<7;i++){const l=document.createElement('label');l.className='chk';const check=document.createElement('input');check.type='checkbox';check.value=i;check.checked=true;l.append(check,document.createTextNode(dias[i]));cont.append(l);}
  cambioAsignacion();$('ct-asignar-dialogo').showModal();
 });
 $('ct-asignar-form').addEventListener('change',cambioAsignacion);
 $('ct-asignar-form').addEventListener('input',ev=>{if(ev.target.type==='time')cambioAsignacion();});
 $('ct-asignar-form').addEventListener('submit',async ev=>{
  ev.preventDefault();const p=resumenAsignacion();if(!p.cambios.length||p.elegidos.length>50)return;
  if(!confirmando){
   confirmando=true;const c=$('ct-asignar-confirmar');
   c.textContent=`Esto cambiará el horario de ${plural(p.personas,'persona','personas')}${p.quienesDescansan?`, incluyendo ${p.quienesDescansan} que normalmente ${p.quienesDescansan===1?'descansa':'descansan'} ese día`:''}. ¿Continuar?`;
   c.classList.remove('oculto');$('ct-asignar-guardar').textContent='Sí, continuar';$('ct-asignar-guardar').focus();return;
  }
  await guardar(p.cambios,'asignar',$('ct-asignar-motivo').value,'ct-asignar-error','ct-asignar-dialogo',clave);
 });
 function invalidarCopia(){copiaTurno++;copia=null;$('ct-copiar-guardar').disabled=true;$('ct-copiar-resumen').classList.add('oculto');}
 $('ct-copiar').addEventListener('click',()=>{if(!datos||ocupado)return;equipo('ct-copiar-equipo');$('ct-copiar-desde').value=sumarDiasLocal(lunes,-7);$('ct-copiar-destino').textContent='Destino: '+$('ct-semana').textContent;$('ct-copiar-reemplazar').checked=false;$('ct-copiar-error').textContent='';invalidarCopia();$('ct-copiar-dialogo').showModal();});
 $('ct-copiar-form').addEventListener('change',invalidarCopia);
 $('ct-copiar-preparar').addEventListener('click',async()=>{
  if(ocupado)return;const empleados=seleccion('ct-copiar-equipo');$('ct-copiar-error').textContent='';if(!empleados.length){$('ct-copiar-error').textContent='Selecciona al menos un empleado.';return;}
  const turno=++copiaTurno;ocupado=true;try{
   const desde=$('ct-copiar-desde').value;if(!desde){$('ct-copiar-error').textContent='Elige la semana de origen.';return;}
   const r=await post(A+'/copiar',{desde:lunesLocal(desde),hasta:lunes,empleados,reemplazar:$('ct-copiar-reemplazar').checked});if(turno!==copiaTurno)return;if(!r.ok){error(r,'ct-copiar-error');return;}
   copia=r.datos;clave=crypto.randomUUID();const cont=$('ct-copiar-resumen');cont.replaceChildren();cont.classList.remove('oculto');
   cont.append(texto('p',`Se copiarán ${plural(copia.cambios.length,'día','días')} del ${fechaCorta(copia.desde)} a la semana del ${fechaCorta(copia.hasta)}.`));
   const ul=document.createElement('ul');for(const p of copia.cambios)ul.append(texto('li',`${p.empleado} · ${fechaCorta(p.fecha)} · ${p.accion==='descanso'?'Descanso':p.entrada+' a '+p.salida}`));cont.append(ul);
   if(copia.omitidos.length){const det=document.createElement('details');det.append(texto('summary',`${plural(copia.omitidos.length,'día que se conservará','días que se conservarán')}`));const lista=document.createElement('ul');for(const p of copia.omitidos)lista.append(texto('li',`${p.empleado} · ${fechaCorta(p.fecha)} · ${p.motivo}`));det.append(lista);cont.append(det);}
   for(const p of copia.conflictos)cont.append(texto('p',`${p.empleado}: se superponen ${fechaCorta(p.desde)} y ${fechaCorta(p.hasta)}. Ajusta esos turnos antes de copiar.`));
   $('ct-copiar-guardar').disabled=!copia.cambios.length||!!copia.conflictos.length;
  }finally{ocupado=false;}
 });
 $('ct-copiar-form').addEventListener('submit',async ev=>{ev.preventDefault();if(!copia||!copia.cambios.length||copia.conflictos.length)return;await guardar(copia.cambios,'copiar',`Horarios copiados de la semana del ${copia.desde}`,'ct-copiar-error','ct-copiar-dialogo',clave);});
 // ── Diagnóstico: los cambios que contradicen el horario base (solo lectura).
 const cuentas=(a,d)=>`Faltas ${a.faltas} → ${d.faltas} · Descansos trabajados ${a.descansos_trabajados} → ${d.descansos_trabajados} · Domingos trabajados ${a.domingos_trabajados} → ${d.domingos_trabajados}`;
 function textoContradiccion(d){
  const base=d.horario_base.estado==='descanso'?'descansa':`trabaja de ${d.horario_base.entrada} a ${d.horario_base.salida}`;
  const cambio=d.cambio.estado==='turno'?`lo puso a trabajar de ${d.cambio.entrada} a ${d.cambio.salida}`:'lo marcó como descanso';
  const efecto=d.antes.falta&&!d.despues.falta?'No vino: hoy cuenta como falta; con su horario base, no.'
   :!d.antes.falta&&d.despues.falta?'No vino: con su horario base quedaría como falta.'
   :d.antes.descanso_trabajado&&!d.despues.descanso_trabajado?'Vino: hoy cuenta como descanso trabajado; con su horario base, no.'
   :!d.antes.descanso_trabajado&&d.despues.descanso_trabajado?'Vino: con su horario base quedaría como descanso trabajado.'
   :d.antes.vino?'Vino; no cambia las cuentas.':'No cambia las cuentas.';
  return `${diaCorto(d.fecha)}: su horario base dice que ${base}; el cambio ${cambio}. ${efecto}`;
 }
 async function cargarDiagnostico(){
  const turno=++diagTurno,semana=lunes,r=await api(A+'/diagnostico?'+new URLSearchParams({semana}));
  if(turno!==diagTurno||semana!==lunes)return;const cont=$('ct-diagnostico');cont.replaceChildren();
  if(!r.ok){cont.classList.add('oculto');return;}diag=r.datos;cont.classList.remove('oculto');cont.classList.toggle('vacio',!diag.dias);
  if(!diag.dias){cont.append(texto('p','Esta semana no hay cambios que contradigan el horario base.'));return;}
  cont.append(texto('h3','Cambios que contradicen el horario base'));
  cont.append(texto('p',`${plural(diag.dias,'día','días')} de ${plural(diag.empleados.length,'persona','personas')}: el cambio de la semana no respeta su horario base. Tal como está → si se restaura el horario base:`));
  cont.append(texto('p',cuentas(diag.totales.antes,diag.totales.despues),'ct-cuentas'));
  if(['cerrada','requiere_revision'].includes(diag.cierre.estado))cont.append(texto('p','La semana ya se cerró. Si se restaura, queda «requiere revisión» y hay que volver a cerrarla.','error-linea'));
  for(const e of diag.empleados){
   const caja=document.createElement('div');caja.className='ct-diag-empleado';caja.dataset.diagEmpleado=e.id;
   caja.append(texto('strong',`#${e.numero} ${e.nombre}`),texto('small',` · Faltas ${e.antes.faltas} → ${e.despues.faltas} · Descansos trabajados ${e.antes.descansos_trabajados} → ${e.despues.descansos_trabajados}`));
   const ul=document.createElement('ul');
   for(const d of e.dias){const li=texto('li',textoContradiccion(d));li.dataset.fecha=d.fecha;li.append(texto('small',` Cambio de ${d.autor || 'autor no registrado'}${d.motivo?`, «${d.motivo}»`:''}.${d.restaurable?'':` No se restaura: ${d.bloqueo}.`}`));ul.append(li);}
   caja.append(ul);
   if(diag.restaurar_habilitado&&e.dias.some(d=>d.restaurable))caja.append(boton(`Restaurar horario base de ${e.nombre}`,'btn sec',()=>abrirRestaurar(e)));
   cont.append(caja);
  }
  if(!diag.restaurar_habilitado)cont.append(texto('p','Restaurar el horario base está apagado en este negocio: lo enciende el dueño después de revisar este reporte.','pista-bloque ct-apagado'));
  else if(diag.restaurables)cont.append(boton(`Restaurar horario base de toda la semana (${plural(diag.restaurables,'día','días')})`,'btn',()=>abrirRestaurar(null)));
 }
 function abrirRestaurar(e){
  if(!diag||ocupado)return;const dias=(e?[e]:diag.empleados).flatMap(x=>x.dias.filter(d=>d.restaurable).map(d=>({...d,nombre:x.nombre})));if(!dias.length)return;
  restaurar={empleado_id:e?.id || null,clave:crypto.randomUUID(),firma:diag.firma,semana:diag.semana.lunes,dias:dias.length};
  $('ct-restaurar-texto').textContent=`Vuelven a su horario base ${plural(dias.length,'día','días')}${e?` de ${e.nombre}`:''}, de la semana del ${fechaCorta(diag.semana.lunes)}:`;
  const ul=$('ct-restaurar-lista');ul.replaceChildren();for(const d of dias)ul.append(texto('li',`${d.nombre} · ${diaCorto(d.fecha)}: de «${horario(d.cambio)}» a «${horario(d.horario_base)}»`));
  $('ct-restaurar-efecto').textContent=e?`${e.nombre}: Faltas ${e.antes.faltas} → ${e.despues.faltas} · Descansos trabajados ${e.antes.descansos_trabajados} → ${e.despues.descansos_trabajados}`:cuentas(diag.totales.antes,diag.totales.despues);
  const respondieron=(e?[e]:diag.empleados).filter(x=>['aceptada','en_desacuerdo'].includes(x.aceptacion)).map(x=>x.nombre);
  const avisos=[];if(['cerrada','requiere_revision'].includes(diag.cierre.estado))avisos.push('La semana ya se cerró: quedará «requiere revisión» y hay que volver a cerrarla.');
  if(respondieron.length)avisos.push(`${respondieron.join(', ')} ya ${respondieron.length===1?'respondió':'respondieron'} su semana: tendrá${respondieron.length===1?'':'n'} que aceptarla de nuevo.`);
  $('ct-restaurar-aviso').textContent=avisos.join(' ');$('ct-restaurar-nota').value='';$('ct-restaurar-error').textContent='';
  $('ct-restaurar-guardar').textContent=`Sí, restaurar ${plural(dias.length,'día','días')}`;$('ct-restaurar-dialogo').showModal();
 }
 $('ct-restaurar-form').addEventListener('submit',async ev=>{
  ev.preventDefault();if(!restaurar||ocupado)return;ocupado=true;const btn=$('ct-restaurar-guardar'),titulo=btn.textContent;btn.disabled=true;btn.textContent='Restaurando…';
  try{
   const {dias:_,...cuerpo}=restaurar,r=await post(A+'/restaurar',{...cuerpo,confirmar:true,nota:$('ct-restaurar-nota').value});
   if(!r.ok){error(r,'ct-restaurar-error');return;}
   $('ct-restaurar-dialogo').close();restaurar=null;aviso(`${plural(r.datos.restaurados,'día volvió','días volvieron')} a su horario base`);await cargar();
  }finally{ocupado=false;btn.disabled=false;btn.textContent=titulo;}
 });
 for(const [id,n] of [['ct-anterior',-7],['ct-siguiente',7]])$(id).addEventListener('click',()=>{if(ocupado)return;lunes=sumarDiasLocal(lunes,n);cargar();});
 $('ct-hoy').addEventListener('click',()=>{if(ocupado)return;lunes=lunesLocal(datos?.hoy || hoyLocal());cargar();});$('ct-recargar').addEventListener('click',()=>{if(!ocupado)cargar();});$('ct-buscar').addEventListener('input',pintar);
 $('ct-csv').addEventListener('click',async()=>{const r=await fetch('/api/personal/calendario.csv?'+new URLSearchParams({semana:lunes}),{credentials:'same-origin'});if(!r.ok){aviso('No se pudo descargar el horario.');return;}await guardarDescarga(r,'calendario-turnos.csv');});
 window.XaborCalendario={abrir:cargar};
})();
