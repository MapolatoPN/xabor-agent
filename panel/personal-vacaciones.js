(() => {
 'use strict';
 const $=id=>document.getElementById(id),post=(url,b)=>api(url,{method:'POST',body:JSON.stringify(b)});
 // `peticion` sube cada vez que el diálogo se abre o se cierra: una respuesta que
 // llega tarde (de otro empleado o de un diálogo ya cerrado) no toca la pantalla.
 let empleado=null,base=null,clave=null,peticion=0,datos=null,primerTocado=false;
 const texto=(tag,t,clase)=>{const el=document.createElement(tag);el.textContent=t;if(clase)el.className=clase;return el;};
 document.body.insertAdjacentHTML('beforeend',`<dialog id="va-dialog" aria-labelledby="va-titulo"><form id="va-form" novalidate>
 <h2 id="va-titulo">Vacaciones por aniversario</h2><p class="pista" id="va-empleado" style="font-weight:800;color:var(--texto)"></p><p class="pista">Activa la asignación para este empleado después de revisar su antigüedad y saldo inicial. Se agregarán días en los aniversarios futuros; el saldo existente se conserva.</p>
 <div id="va-pendientes" aria-live="polite"></div>
 <label class="chk"><input type="checkbox" id="va-activa"> Asignar días automáticamente</label>
 <label>Antigüedad reconocida desde<input type="date" id="va-antiguedad"></label><label>Primer año que asignará el sistema<input type="number" id="va-primer" min="2000" max="2100"></label>
 <p class="pista">Empieza en un año que todavía no tenga su asignación capturada. Los días de aniversarios anteriores siguen en el saldo manual.</p>
 <label id="va-bisiesto-label" class="oculto">Aniversario del 29 de febrero en años sin ese día<select id="va-bisiesto"><option value="">Elige el criterio acordado</option><option value="feb28">28 de febrero</option><option value="mar1">1 de marzo</option></select></label>
 <label class="chk"><input type="checkbox" id="va-trasladar" checked> Trasladar al año actual los días disponibles de años anteriores, conservando su historial</label>
 <p class="estado" id="va-proximo" aria-live="polite"></p><label class="chk"><input type="checkbox" id="va-confirmar"> Revisé la antigüedad y el saldo inicial. Corresponde a trabajo continuo; no duplicaré días ya asignados.</label>
 <label>Nota de la revisión<textarea id="va-motivo" maxlength="300"></textarea></label><p class="error" id="va-error" role="alert"></p>
 <div class="acciones"><button type="button" class="btn sec" id="va-cerrar">Volver</button><button type="submit" class="btn" id="va-guardar">Guardar política</button></div>
 <details style="margin-top:16px"><summary>Asignaciones y traslados</summary><div class="lista" id="va-historial"></div></details><button type="button" class="btn sec" id="va-actualizar" style="margin-top:12px">Actualizar saldo automático ahora</button>
 </form></dialog>`);
 // Con clase y no con `hidden`: el estilo de <label> le ganaba a `hidden` y el
 // criterio del 29 de febrero salía para cualquier fecha.
 const bisiesto=()=>{$('va-bisiesto-label').classList.toggle('oculto',!$('va-antiguedad').value.endsWith('02-29'));};
 const anios=n=>`${n} año${n===1?'':'s'}`;
 // Primer aniversario pendiente: el de este año si todavía no pasa, si no el del siguiente.
 const sugerirPrimer=()=>{
  const a=$('va-antiguedad').value;if(!/^\d{4}-\d{2}-\d{2}$/.test(a)||!datos)return;
  const md=a.slice(5)==='02-29'?'02-28':a.slice(5);let y=Number(datos.hoy.slice(0,4));if(`${y}-${md}`<datos.hoy)y++;
  $('va-primer').value=Math.max(y,Number(a.slice(0,4))+1);
 };
 // Sin sesión o sin permiso: lo resuelve la pantalla principal (login o aviso).
 const error=(r,accion)=>{if(r.status===401||r.status===403){$('va-dialog').close();manejarError(r,accion);return;}$('va-error').textContent=textoDeError(r,accion);};
 const PENDIENTE={
  manual:a=>`${fechaCorta(a.fecha)} · ${anios(a.anos)}: no se sumaron ${a.dias} días porque ${a.anio} ya tenía días capturados a mano. Revisa que su saldo de ${a.anio} esté completo.`,
  pausa:a=>`${fechaCorta(a.fecha)} · ${anios(a.anos)}: cayó con la asignación en pausa. Si le tocan ${a.dias} días, captúralos a mano en ${a.anio}.`,
  por_asignar:a=>`${fechaCorta(a.fecha)} · ${anios(a.anos)}: faltan ${a.dias} días por asignar. Se suman en la siguiente revisión automática o con «Actualizar saldo automático ahora».`,
 };
 async function abrir(eid){
  empleado=eid;datos=null;primerTocado=false;const n=++peticion;base=null;clave=crypto.randomUUID();$('va-error').textContent='';$('va-guardar').disabled=true;$('va-actualizar').disabled=true;$('va-proximo').textContent='Consultando política…';$('va-historial').replaceChildren();$('va-pendientes').replaceChildren();$('va-confirmar').checked=false;
  const opcion=$('op-saldo-empleado').selectedOptions[0];$('va-empleado').textContent=opcion?.value===eid?opcion.textContent:'';
  $('va-dialog').showModal();const r=await api('/api/personal/vacaciones/automaticas/'+eid);if(n!==peticion||!$('va-dialog').open)return;
  if(!r.ok){$('va-proximo').textContent='';error(r,'consultar la política');return;}
  datos=r.datos;const p=datos.politica;base=p?.id||null;$('va-empleado').textContent=datos.nombre||$('va-empleado').textContent;
  $('va-activa').checked=p?.activa||false;$('va-antiguedad').value=p?.antiguedad_desde||datos.fecha_ingreso||'';$('va-bisiesto').value=p?.bisiesto||'';$('va-trasladar').checked=p?.trasladar??true;$('va-motivo').value='';bisiesto();
  if(p)$('va-primer').value=p.primer_anio;else sugerirPrimer();
  $('va-proximo').textContent=datos.requiere_revision||(!datos.habilitada?'Las asignaciones automáticas están en pausa.':datos.proximo?`Próximo aniversario: ${fechaCorta(datos.proximo.fecha)} · ${datos.proximo.dias} días por ${anios(datos.proximo.anos)} de servicio.`:'La asignación automática está apagada para este empleado.');
  for(const a of datos.pendientes||[])$('va-pendientes').append(texto('p',PENDIENTE[a.estado]?.(a)||`${fechaCorta(a.fecha)} · aniversario por revisar.`,'pista alerta'));
  for(const e of datos.eventos)$('va-historial').append(texto('p',`${fechaCorta(e.fecha)} · ${e.tipo==='aniversario'?'Asignación por aniversario':e.tipo==='adicional'?'Días adicionales revisados':`Traslado de ${e.anio_origen} a ${e.anio_destino}`} · ${e.dias} días`,'pista'));
  $('va-guardar').disabled=false;$('va-actualizar').disabled=!p?.activa||!datos.habilitada||!!datos.requiere_revision;
 }
 $('op-saldo-automaticas').onclick=()=>abrir($('op-saldo-empleado').value);
 $('va-antiguedad').onchange=()=>{bisiesto();if(!base&&!primerTocado)sugerirPrimer();};$('va-primer').oninput=()=>{primerTocado=true;};
 // Con «Volver», con Escape o al guardar: el saldo de atrás se vuelve a leer.
 $('va-dialog').addEventListener('close',()=>{++peticion;empleado=null;$('op-saldo-empleado').dispatchEvent(new Event('change'));});
 $('va-cerrar').onclick=()=>$('va-dialog').close();
 $('va-form').onsubmit=async ev=>{
  ev.preventDefault();if($('va-guardar').disabled||!empleado)return;const n=peticion;$('va-guardar').disabled=true;
  try{const r=await post('/api/personal/vacaciones/automaticas',{empleado_id:empleado,clave,base,activa:$('va-activa').checked,antiguedad_desde:$('va-antiguedad').value,primer_anio:Number($('va-primer').value),bisiesto:$('va-antiguedad').value.endsWith('02-29')?$('va-bisiesto').value:null,trasladar:$('va-trasladar').checked,confirmar:$('va-confirmar').checked,motivo:$('va-motivo').value});
   if(n!==peticion)return;
   if(!r.ok){error(r,'guardar la política');return;}
   $('va-dialog').close();aviso('Política guardada. Los días anteriores conservan su historial.');
  }finally{$('va-guardar').disabled=false;}
 };
 $('va-actualizar').onclick=async()=>{
  if($('va-actualizar').disabled||!empleado)return;const n=peticion,eid=empleado;$('va-actualizar').disabled=true;const r=await post('/api/personal/vacaciones/automaticas/'+eid+'/actualizar',{});
  if(n!==peticion)return;
  if(!r.ok){error(r,'actualizar el saldo');$('va-actualizar').disabled=false;return;}
  $('va-dialog').close();aviso(r.datos.creados?'Saldo automático actualizado':'El saldo ya estaba al día');
 };
})();
