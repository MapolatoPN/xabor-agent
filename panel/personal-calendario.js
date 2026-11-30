// Planeación semanal. Las respuestas del negocio siempre se pintan como texto.
(() => {
 'use strict';
 const $=id=>document.getElementById(id),A='/api/personal/calendario',dias=['Lun','Mar','Mié','Jue','Vie','Sáb','Dom'];
 const categorias={permiso:'Permiso',vacaciones:'Vacaciones',incapacidad:'Incapacidad'};
 const texto=(tag,valor,clase)=>{const e=document.createElement(tag);e.textContent=valor;if(clase)e.className=clase;return e;};
 let lunes=null,datos=null,peticion=0,modal=0,objetivo=null,clave=null,ocupado=false,copia=null,copiaTurno=0;
 const post=(ruta,body)=>api(ruta,{method:'POST',body:JSON.stringify(body)});
 const error=(r,id)=>{if(r.status===401||r.status===403)manejarError(r);else $(id).textContent=textoDeError(r,'guardar el calendario');};
 $('turnos').innerHTML=`<div class="bloque">
  <div class="bloque-cab"><div><h2>Calendario de turnos</h2><p class="pista-bloque">Planea la semana y ajusta cualquier día. Lo que no cambies conserva la jornada habitual.</p></div>
   <div class="ct-nav"><button class="btn sec" id="ct-anterior" aria-label="Semana anterior del calendario">‹</button><strong id="ct-semana"></strong><button class="btn sec" id="ct-siguiente" aria-label="Semana siguiente del calendario">›</button><button class="btn sec" id="ct-hoy">Esta semana</button></div></div>
  <div class="barra"><input type="search" id="ct-buscar" aria-label="Buscar en el calendario" placeholder="Buscar empleado o sucursal"></div>
  <div class="ct-acciones"><button class="btn" id="ct-asignar">+ Asignar horario</button><button class="btn sec" id="ct-copiar">Copiar otra semana</button><button class="btn sec" id="ct-csv">Descargar semana (CSV)</button><button class="btn sec" id="ct-recargar">Actualizar</button></div>
  <div class="ct-leyenda"><span><i class="ct-marca"></i> Jornada habitual</span><span><i class="ct-marca planeado"></i> Cambio por fecha</span><span><i class="ct-marca ausencia"></i> Ausencia aprobada</span></div>
  <p class="pista-bloque" id="ct-estado" role="status"></p><p class="error-linea" id="ct-error" role="alert"></p>
  <div id="ct-tabla" role="table" aria-label="Turnos por empleado de lunes a domingo"></div><div id="ct-cobertura"></div>
  <p class="pista-bloque">Toca un día para cambiarlo o consultar su historial. Los días anteriores, las jornadas ya iniciadas y las ausencias aprobadas se conservan. +1 significa que la salida es al día siguiente.</p>
 </div>`;
 document.body.insertAdjacentHTML('beforeend',`
 <dialog id="ct-dia-dialogo" aria-labelledby="ct-dia-titulo"><form id="ct-dia-form" novalidate>
  <h2 id="ct-dia-titulo"></h2><p id="ct-dia-contexto" class="pista"></p>
  <label for="ct-dia-accion">Este día</label><select id="ct-dia-accion"><option value="turno">Asignar turno</option><option value="descanso">Marcar descanso</option><option value="habitual">Volver a la jornada habitual</option></select>
  <div id="ct-dia-horario"><label for="ct-dia-tipo">Tipo de jornada</label><select id="ct-dia-tipo"><option value="diurna">Diurna</option><option value="nocturna">Nocturna</option><option value="mixta">Mixta</option></select>
   <div class="exportar"><label>Entrada<input type="time" id="ct-dia-entrada"></label><label>Salida<input type="time" id="ct-dia-salida"></label></div></div>
  <label for="ct-dia-motivo">Nota del cambio</label><textarea id="ct-dia-motivo" maxlength="300"></textarea>
  <p class="error" id="ct-dia-error" role="alert"></p><div class="acciones"><button type="button" class="btn sec" data-ct-cerrar="ct-dia-dialogo">Cerrar</button><button type="submit" class="btn" id="ct-dia-guardar">Guardar día</button></div>
  <details style="margin-top:12px"><summary>Historial de este día</summary><div id="ct-dia-historial" class="ct-historial"></div></details>
 </form></dialog>
 <dialog id="ct-asignar-dialogo" aria-labelledby="ct-asignar-titulo"><form id="ct-asignar-form" novalidate>
  <h2 id="ct-asignar-titulo">Asignar horario de la semana</h2><p id="ct-asignar-semana" class="pista"></p>
  <label>Empleados</label><label class="chk"><input type="checkbox" id="ct-asignar-todos"><span id="ct-asignar-todos-texto">Seleccionar todos</span></label><div class="ct-equipo" id="ct-asignar-equipo"></div>
  <label>Días con este horario</label><div class="ct-dias" id="ct-asignar-dias"></div>
  <label class="chk"><input type="checkbox" id="ct-asignar-restos" checked> Los demás días serán de descanso</label>
  <label for="ct-asignar-tipo">Tipo de jornada</label><select id="ct-asignar-tipo"><option value="diurna">Diurna</option><option value="nocturna">Nocturna</option><option value="mixta">Mixta</option></select>
  <div class="exportar"><label>Entrada<input type="time" id="ct-asignar-entrada" value="08:00"></label><label>Salida<input type="time" id="ct-asignar-salida" value="16:00"></label></div>
  <label for="ct-asignar-motivo">Nota de la planeación</label><textarea id="ct-asignar-motivo" maxlength="300"></textarea>
  <div class="ct-revision" id="ct-asignar-resumen" aria-live="polite"></div><p class="error" id="ct-asignar-error" role="alert"></p>
  <div class="acciones"><button type="button" class="btn sec" data-ct-cerrar="ct-asignar-dialogo">Cancelar</button><button type="submit" class="btn" id="ct-asignar-guardar">Guardar planeación</button></div>
 </form></dialog>
 <dialog id="ct-copiar-dialogo" aria-labelledby="ct-copiar-titulo"><form id="ct-copiar-form" novalidate>
  <h2 id="ct-copiar-titulo">Copiar horarios</h2><p class="pista" id="ct-copiar-destino"></p>
  <label for="ct-copiar-desde">Semana de origen</label><input type="date" id="ct-copiar-desde">
  <label>Empleados</label><label class="chk"><input type="checkbox" id="ct-copiar-todos"><span id="ct-copiar-todos-texto">Seleccionar todos</span></label><div class="ct-equipo" id="ct-copiar-equipo"></div>
  <label class="chk"><input type="checkbox" id="ct-copiar-reemplazar"> Reemplazar también turnos y descansos ya planeados</label>
  <p class="pista">Se copian los horarios y descansos, sin copiar permisos ni vacaciones.</p>
  <button type="button" class="btn sec" id="ct-copiar-preparar">Ver qué se copiará</button>
  <div class="ct-revision oculto" id="ct-copiar-resumen" aria-live="polite"></div><p class="error" id="ct-copiar-error" role="alert"></p>
  <div class="acciones"><button type="button" class="btn sec" data-ct-cerrar="ct-copiar-dialogo">Cancelar</button><button type="submit" class="btn" id="ct-copiar-guardar" disabled>Copiar a esta semana</button></div>
 </form></dialog>`);
 document.querySelectorAll('[data-ct-cerrar]').forEach(b=>b.addEventListener('click',()=>{if(!ocupado)$(b.dataset.ctCerrar).close();}));
 for(const id of ['ct-dia-dialogo','ct-asignar-dialogo','ct-copiar-dialogo'])$(id).addEventListener('cancel',e=>{if(ocupado)e.preventDefault();});
 $('tab-turnos').addEventListener('click',()=>mostrarPestana('turnos'));
 async function cargar(){
  const inicial=!lunes;if(!lunes)lunes=lunesLocal(hoyLocal());const turno=++peticion;
  datos=null;$('ct-tabla').replaceChildren();$('ct-cobertura').replaceChildren();$('ct-error').textContent='';$('ct-estado').textContent='Cargando calendario…';
  $('ct-semana').textContent=`${fechaCorta(lunes)} – ${fechaCorta(sumarDiasLocal(lunes,6))}`;
  for(const id of ['ct-asignar','ct-copiar','ct-csv'])$(id).disabled=true;
  const r=await api(A+'?'+new URLSearchParams({semana:lunes}));if(turno!==peticion)return;
  if(!r.ok){$('ct-estado').textContent='';error(r,'ct-error');return;}
  if(inicial&&lunes!==lunesLocal(r.datos.hoy)){lunes=lunesLocal(r.datos.hoy);return cargar();}
  datos=r.datos;const editable=datos.empleados.some(e=>e.dias.some(d=>d.editable));
  $('ct-asignar').disabled=!editable;$('ct-copiar').disabled=!editable;$('ct-csv').disabled=false;
  $('ct-siguiente').disabled=sumarDiasLocal(lunes,7)>sumarDiasLocal(datos.hoy,366);
  pintar();
 }
 function pintar(){
  if(!datos)return;const buscar=plano($('ct-buscar').value.trim());
  const visibles=datos.empleados.filter(e=>!buscar||plano(e.nombre+' '+(e.sucursal||'')).includes(buscar)||String(e.numero).includes(buscar));
  const tabla=$('ct-tabla');tabla.replaceChildren();
  $('ct-estado').textContent=datos.solo_lectura?'El calendario está disponible solo para consulta. El checador sigue usando los turnos guardados.':visibles.length?`${plural(visibles.length,'empleado','empleados')}. Los cambios se aplican únicamente a las fechas elegidas.`:datos.empleados.length?'No hay empleados con esa búsqueda.':'No hay empleados en esta semana.';
  const cab=document.createElement('div');cab.className='ct-fila ct-cabecera';cab.setAttribute('role','row');
  for(const t of ['Empleado',...dias.map((d,i)=>`${d} ${Number(sumarDiasLocal(lunes,i).slice(-2))}`)]){const el=texto('div',t);el.setAttribute('role','columnheader');cab.append(el);}tabla.append(cab);
  for(const e of visibles){
   const fila=document.createElement('div');fila.className='ct-fila';fila.dataset.ctEmpleado=e.id;fila.setAttribute('role','row');
   const persona=document.createElement('div');persona.className='ct-persona';persona.setAttribute('role','rowheader');persona.append(texto('strong',`#${e.numero} ${e.nombre}`),texto('small',e.sucursal || 'Sin sucursal'));fila.append(persona);
   for(const [i,d] of e.dias.entries()){
    const celda=document.createElement('div');celda.className='ct-celda';celda.setAttribute('role','cell');
    const b=document.createElement('button');b.type='button';b.className='ct-dia'+(d.origen==='calendario'?' planeado':'')+(d.ausencia?' ausencia':'')+(!d.editable?' bloqueado':'');b.dataset.fecha=d.fecha;
    const descripcion=d.ausencia?categorias[d.ausencia.categoria]:d.estado==='turno'?`${d.entrada} a ${d.salida}${d.salida<d.entrada?' del día siguiente':''}`:d.estado==='descanso'?'Descanso':d.estado==='no_laboraba'?'No laboraba':'Por asignar';
    b.setAttribute('aria-label',`${e.nombre}, ${fechaCorta(d.fecha)}: ${descripcion}${d.bloqueo?'. '+d.bloqueo:''}`);b.title=descripcion+(d.bloqueo?' · '+d.bloqueo:'');
    b.append(texto('small',`${dias[i]} ${Number(d.fecha.slice(-2))}`,'ct-fecha'));
    if(d.ausencia)b.append(texto('b',d.ausencia.categoria==='vacaciones'?'V':d.ausencia.categoria==='permiso'?'P':'I'),texto('small','Ausencia'));
    else if(d.estado==='turno')b.append(texto('b',d.entrada),texto('b',d.salida+(d.salida<d.entrada?' +1':'')));
    else b.append(texto('b',d.estado==='descanso'?'—':d.estado==='no_laboraba'?'—':'+'),texto('small',d.estado==='descanso'?'Desc.':d.estado==='no_laboraba'?'Baja':'Asignar'));
    if(d.festivo)b.append(texto('small','Festivo','ct-nota'));
    else if(d.solicitud_pendiente)b.append(texto('small','Solicitud','ct-nota'));
    b.addEventListener('click',()=>abrirDia(e,d));celda.append(b);fila.append(celda);
   }tabla.append(fila);
  }
  const cobertura=$('ct-cobertura');cobertura.replaceChildren();cobertura.className='ct-cobertura';cobertura.append(texto('h3','Personas con turno, sin ausencia aprobada'));
  const valores=document.createElement('div');for(let i=0;i<7;i++){const p=texto('p',dias[i]);p.append(texto('strong',visibles.filter(e=>e.dias[i].estado==='turno'&&!e.dias[i].ausencia).length));valores.append(p);}cobertura.append(valores);
 }
 async function abrirDia(e,d){
  if(ocupado)return;objetivo={e,d,semana:lunes};clave=crypto.randomUUID();const turno=++modal;
  $('ct-dia-titulo').textContent=`${e.nombre} · ${fechaCorta(d.fecha)}`;
  $('ct-dia-contexto').textContent=d.bloqueo || (d.origen==='habitual'?'Este día usa la jornada habitual. Puedes cambiar solo esta fecha.':`Planeado por ${d.autor} · ${fechaHoraLocal(d.cambiado_at)}`);
  if(d.ausencia){const ver=texto('button','Ver ausencia aprobada','btn sec');ver.type='button';ver.addEventListener('click',()=>{$('ct-dia-dialogo').close();window.XaborPersonalOperacion?.ver(d.ausencia.id);});$('ct-dia-contexto').append(document.createTextNode(' '),ver);}
  $('ct-dia-accion').value=d.estado==='descanso'?'descanso':'turno';$('ct-dia-tipo').value=d.tipo || 'diurna';$('ct-dia-entrada').value=d.entrada || '08:00';$('ct-dia-salida').value=d.salida || '16:00';$('ct-dia-motivo').value='Ajuste de turno';$('ct-dia-error').textContent='';
  for(const id of ['ct-dia-accion','ct-dia-tipo','ct-dia-entrada','ct-dia-salida','ct-dia-motivo','ct-dia-guardar'])$(id).disabled=!d.editable;
  $('ct-dia-accion').querySelector('[value=habitual]').disabled=d.origen==='habitual';horarioDia();$('ct-dia-historial').textContent='Consultando historial…';$('ct-dia-dialogo').showModal();
  const r=await api(A+'/historial?'+new URLSearchParams({empleado_id:e.id,fecha:d.fecha}));if(turno!==modal)return;
  const h=$('ct-dia-historial');h.replaceChildren();if(!r.ok){h.textContent=textoDeError(r,'consultar el historial');return;}
  for(const x of r.datos.historial)h.append(texto('p',`${x.accion==='habitual'?'Jornada habitual':x.accion==='descanso'?'Descanso':x.entrada+' a '+x.salida} · ${x.autor} · ${fechaHoraLocal(x.created_at)} · ${x.motivo}`));
  if(!r.datos.historial.length)h.textContent='Sin cambios por fecha; se conserva la jornada habitual.';
 }
 function horarioDia(){$('ct-dia-horario').classList.toggle('oculto',$('ct-dia-accion').value!=='turno');}
 $('ct-dia-accion').addEventListener('change',horarioDia);
 async function guardar(cambios,origen,motivo,id,dialogo,key){
  if(ocupado)return;ocupado=true;const semana=lunes;
  const btn=$({'ct-dia-dialogo':'ct-dia-guardar','ct-asignar-dialogo':'ct-asignar-guardar','ct-copiar-dialogo':'ct-copiar-guardar'}[dialogo]),titulo=btn.textContent;btn.disabled=true;btn.textContent='Guardando…';
  try{const r=await post(A,{clave:key,origen,motivo,cambios:cambios.map(({empleado,...p})=>p)});if(!r.ok){error(r,id);return;}$(dialogo).close();if(lunes===semana)await cargar();aviso(r.datos.guardados?`${plural(r.datos.guardados,'día guardado','días guardados')}`:'El calendario ya tenía esos horarios.');}
  finally{ocupado=false;btn.disabled=false;btn.textContent=titulo;}
 }
 $('ct-dia-form').addEventListener('submit',async ev=>{ev.preventDefault();if(!objetivo?.d.editable)return;const {e,d}=objetivo;await guardar([{empleado_id:e.id,fecha:d.fecha,base:d.base,huella:d.huella,accion:$('ct-dia-accion').value,tipo:$('ct-dia-tipo').value,entrada:$('ct-dia-entrada').value,salida:$('ct-dia-salida').value}],'dia',$('ct-dia-motivo').value,'ct-dia-error','ct-dia-dialogo',clave);});
 function equipo(id){
  const cont=$(id);cont.replaceChildren();const activos=datos.empleados.filter(e=>e.dias.some(d=>d.editable));
  const prefijo=id.replace('-equipo','');$(prefijo+'-todos-texto').textContent=activos.length>50?'Seleccionar los primeros 50':'Seleccionar todos';$(prefijo+'-todos').checked=activos.length===1;$(prefijo+'-todos').indeterminate=false;
  for(const e of activos){const l=document.createElement('label');l.className='chk';const check=document.createElement('input');check.type='checkbox';check.value=e.id;check.checked=activos.length===1;l.append(check,document.createTextNode(`#${e.numero} ${e.nombre}`));cont.append(l);}
 }
 const seleccion=id=>[...$(id).querySelectorAll('input:checked')].map(e=>e.value);
 for(const prefijo of ['ct-asignar','ct-copiar']){
  $(prefijo+'-todos').addEventListener('change',()=>{[...$(prefijo+'-equipo').querySelectorAll('input')].forEach((c,i)=>c.checked=$(prefijo+'-todos').checked&&i<50);if(prefijo==='ct-asignar')resumenAsignacion();else invalidarCopia();});
  $(prefijo+'-equipo').addEventListener('change',()=>{const cs=[...$(prefijo+'-equipo').querySelectorAll('input')],n=cs.filter(c=>c.checked).length;$(prefijo+'-todos').checked=n===cs.length;$(prefijo+'-todos').indeterminate=n>0&&n<cs.length;});
 }
 function asignacion(){
  const elegidos=seleccion('ct-asignar-equipo'),marcados=seleccion('ct-asignar-dias').map(Number),resto=$('ct-asignar-restos').checked,cambios=[],omitidos=[];
  for(const e of datos.empleados.filter(e=>elegidos.includes(e.id)))for(const [i,d] of e.dias.entries()){
   if(!marcados.includes(i)&&!resto)continue;
   if(!d.editable){omitidos.push({empleado:e.nombre,fecha:d.fecha,motivo:d.bloqueo});continue;}
   cambios.push({empleado_id:e.id,fecha:d.fecha,base:d.base,huella:d.huella,accion:marcados.includes(i)?'turno':'descanso',tipo:$('ct-asignar-tipo').value,entrada:$('ct-asignar-entrada').value,salida:$('ct-asignar-salida').value});
  }
  return {elegidos,cambios,omitidos};
 }
 function resumenAsignacion(){
  const p=asignacion(),cont=$('ct-asignar-resumen');cont.replaceChildren();
  cont.append(texto('p',`${plural(p.elegidos.length,'persona seleccionada','personas seleccionadas')}: ${p.cambios.filter(c=>c.accion==='turno').length} turnos y ${p.cambios.filter(c=>c.accion==='descanso').length} descansos. Solo cambia esta semana.`));
  if(p.omitidos.length){const detalles=document.createElement('details');detalles.append(texto('summary',`${plural(p.omitidos.length,'día bloqueado que se conservará','días bloqueados que se conservarán')}`));const ul=document.createElement('ul');for(const o of p.omitidos)ul.append(texto('li',`${o.empleado} · ${fechaCorta(o.fecha)} · ${o.motivo}`));detalles.append(ul);cont.append(detalles);}
  $('ct-asignar-guardar').disabled=!p.cambios.length||p.elegidos.length>50;
  if(p.elegidos.length>50)cont.append(texto('p','Selecciona hasta 50 personas por operación.'));
 }
 $('ct-asignar').addEventListener('click',()=>{
  if(!datos||ocupado)return;equipo('ct-asignar-equipo');clave=crypto.randomUUID();$('ct-asignar-semana').textContent=$('ct-semana').textContent;$('ct-asignar-motivo').value='Planeación semanal';$('ct-asignar-error').textContent='';
  const cont=$('ct-asignar-dias');cont.replaceChildren();for(let i=0;i<7;i++){const l=document.createElement('label');l.className='chk';const check=document.createElement('input');check.type='checkbox';check.value=i;check.checked=i<6;l.append(check,document.createTextNode(dias[i]));cont.append(l);}resumenAsignacion();$('ct-asignar-dialogo').showModal();
 });
 $('ct-asignar-form').addEventListener('change',resumenAsignacion);
 $('ct-asignar-form').addEventListener('submit',async ev=>{ev.preventDefault();const p=asignacion();if(!p.cambios.length||p.elegidos.length>50)return;await guardar(p.cambios,'asignar',$('ct-asignar-motivo').value,'ct-asignar-error','ct-asignar-dialogo',clave);});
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
 for(const [id,n] of [['ct-anterior',-7],['ct-siguiente',7]])$(id).addEventListener('click',()=>{if(ocupado)return;lunes=sumarDiasLocal(lunes,n);cargar();});
 $('ct-hoy').addEventListener('click',()=>{if(ocupado)return;lunes=lunesLocal(datos?.hoy || hoyLocal());cargar();});$('ct-recargar').addEventListener('click',()=>{if(!ocupado)cargar();});$('ct-buscar').addEventListener('input',pintar);
 $('ct-csv').addEventListener('click',async()=>{const r=await fetch('/api/personal/calendario.csv?'+new URLSearchParams({semana:lunes}),{credentials:'same-origin'});if(!r.ok){aviso('No se pudo descargar el calendario.');return;}await guardarDescarga(r,'calendario-turnos.csv');});
 window.XaborCalendario={abrir:cargar};
})();
