(() => {
 'use strict';
 const $=id=>document.getElementById(id),post=(url,b)=>api(url,{method:'POST',body:JSON.stringify(b)});
 let empleado=null,base=null,clave=null,peticion=0,datos=null;
 const texto=(tag,t,clase)=>{const el=document.createElement(tag);el.textContent=t;if(clase)el.className=clase;return el;};
 document.body.insertAdjacentHTML('beforeend',`<dialog id="va-dialog" aria-labelledby="va-titulo"><form id="va-form" novalidate>
 <h2 id="va-titulo">Vacaciones por aniversario</h2><p class="pista">Activa la asignación para este empleado después de revisar su antigüedad y saldo inicial. Se agregarán días en los aniversarios futuros; el saldo existente se conserva.</p>
 <label class="chk"><input type="checkbox" id="va-activa"> Asignar días automáticamente</label>
 <label>Antigüedad reconocida desde<input type="date" id="va-antiguedad"></label><label>Primer año que asignará el sistema<input type="number" id="va-primer" min="2000" max="2100"></label>
 <p class="pista">Empieza en un año que todavía no tenga su asignación capturada. Los días de aniversarios anteriores siguen en el saldo manual.</p>
 <label id="va-bisiesto-label" hidden>Aniversario del 29 de febrero en años sin ese día<select id="va-bisiesto"><option value="">Elige el criterio acordado</option><option value="feb28">28 de febrero</option><option value="mar1">1 de marzo</option></select></label>
 <label class="chk"><input type="checkbox" id="va-trasladar" checked> Trasladar al año actual los días disponibles de años anteriores, conservando su historial</label>
 <p class="estado" id="va-proximo" aria-live="polite"></p><label class="chk"><input type="checkbox" id="va-confirmar"> Revisé la antigüedad y el saldo inicial. Corresponde a trabajo continuo; no duplicaré días ya asignados.</label>
 <label>Nota de la revisión<textarea id="va-motivo" maxlength="300"></textarea></label><p class="error" id="va-error" role="alert"></p>
 <div class="acciones"><button type="button" class="btn sec" id="va-cerrar">Volver</button><button type="submit" class="btn" id="va-guardar">Guardar política</button></div>
 <details style="margin-top:16px"><summary>Asignaciones y traslados</summary><div class="lista" id="va-historial"></div></details><button type="button" class="btn sec" id="va-actualizar" style="margin-top:12px">Actualizar saldo automático ahora</button>
 </form></dialog>`);
 const bisiesto=()=>{$('va-bisiesto-label').hidden=!$('va-antiguedad').value.endsWith('02-29');};
 async function abrir(eid){
  empleado=eid;datos=null;const n=++peticion;base=null;clave=crypto.randomUUID();$('va-error').textContent='';$('va-guardar').disabled=true;$('va-actualizar').disabled=true;$('va-proximo').textContent='Consultando política…';$('va-historial').replaceChildren();$('va-confirmar').checked=false;
  $('va-dialog').showModal();const r=await api('/api/personal/vacaciones/automaticas/'+eid);if(n!==peticion||!$('va-dialog').open)return;
  if(!r.ok){$('va-error').textContent=r.datos?.error||'No se pudo consultar la política';return;}
  datos=r.datos;const p=datos.politica;base=p?.id||null;$('va-activa').checked=p?.activa||false;$('va-antiguedad').value=p?.antiguedad_desde||datos.fecha_ingreso||'';$('va-primer').value=p?.primer_anio||Number(datos.hoy.slice(0,4))+1;$('va-bisiesto').value=p?.bisiesto||'';$('va-trasladar').checked=p?.trasladar??true;$('va-motivo').value='';bisiesto();
  $('va-proximo').textContent=datos.requiere_revision||(!datos.habilitada?'Las asignaciones automáticas están en pausa.':datos.proximo?`Próximo aniversario: ${fechaCorta(datos.proximo.fecha)} · ${datos.proximo.dias} días por ${datos.proximo.anos} años de servicio.`:'La asignación automática está apagada para este empleado.');
  for(const e of datos.eventos)$('va-historial').append(texto('p',`${fechaCorta(e.fecha)} · ${e.tipo==='aniversario'?'Asignación por aniversario':e.tipo==='adicional'?'Días adicionales revisados':`Traslado de ${e.anio_origen} a ${e.anio_destino}`} · ${e.dias} días`,'pista'));
  $('va-guardar').disabled=false;$('va-actualizar').disabled=!p?.activa||!datos.habilitada||!!datos.requiere_revision;
 }
 $('op-saldo-automaticas').onclick=()=>abrir($('op-saldo-empleado').value);$('va-antiguedad').onchange=bisiesto;
 $('va-cerrar').onclick=()=>{++peticion;$('va-dialog').close();$('op-saldo-empleado').dispatchEvent(new Event('change'));};
 $('va-form').onsubmit=async ev=>{
  ev.preventDefault();if($('va-guardar').disabled||!empleado)return;$('va-guardar').disabled=true;
  try{const r=await post('/api/personal/vacaciones/automaticas',{empleado_id:empleado,clave,base,activa:$('va-activa').checked,antiguedad_desde:$('va-antiguedad').value,primer_anio:Number($('va-primer').value),bisiesto:$('va-antiguedad').value.endsWith('02-29')?$('va-bisiesto').value:null,trasladar:$('va-trasladar').checked,confirmar:$('va-confirmar').checked,motivo:$('va-motivo').value});
   if(!r.ok){$('va-error').textContent=r.datos?.error||'No se pudo guardar la política';return;}
   $('va-dialog').close();$('op-saldo-empleado').dispatchEvent(new Event('change'));aviso('Política guardada. Los días anteriores conservan su historial.');
  }finally{$('va-guardar').disabled=false;}
 };
 $('va-actualizar').onclick=async()=>{
  if($('va-actualizar').disabled||!empleado)return;const eid=empleado;$('va-actualizar').disabled=true;const r=await post('/api/personal/vacaciones/automaticas/'+eid+'/actualizar',{});
  if(!r.ok){$('va-error').textContent=r.datos?.error||'No se pudo actualizar el saldo';$('va-actualizar').disabled=false;return;}
  $('va-dialog').close();$('op-saldo-empleado').dispatchEvent(new Event('change'));aviso(r.datos.creados?'Saldo automático actualizado':'El saldo ya estaba al día');
 };
})();
