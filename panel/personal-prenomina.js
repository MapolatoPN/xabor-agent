// Prenómina: vista previa, revisión individual y versiones descargables.
(() => {
 'use strict';
 const $=id=>document.getElementById(id),root=$('prenomina');
 let semana=null,datos=null,carga=0,draft={ajustes:[],revisados:[]},clave=null,sueldo=null,sueldoCarga=0,fuenteHuella=null;
 const mxn=n=>new Intl.NumberFormat('es-MX',{style:'currency',currency:'MXN'}).format(n/100);
 const txt=(tag,t,clase)=>{const e=document.createElement(tag);e.textContent=t;if(clase)e.className=clase;return e;};
 const btn=(t,fn,clase='btn sec')=>{const e=txt('button',t,clase);e.type='button';e.onclick=fn;return e;};
 const post=(url,b)=>api(url,{method:'POST',body:JSON.stringify(b)});
 const error=r=>{if(r.status===401||r.status===403)manejarError(r);$('pn-error').textContent=r.datos?.error||'No se pudo consultar. Revisa la conexión e inténtalo de nuevo.';};
 root.innerHTML=`<div class="barra"><h2 style="margin:0">Prenómina semanal</h2><label>Semana del lunes<input type="date" id="pn-semana"></label><button class="btn sec" id="pn-cargar" type="button">Ver semana</button></div>
 <p class="pista">1. Cierra la semana en Asistencia. 2. Revisa sueldos, extras y ajustes. 3. Guarda y descarga la preparación.</p>
 <details class="pista"><summary>Cómo se calculan los importes</summary><p>Sueldo base por semana, de lunes a domingo, en pesos mexicanos. Los importes son una propuesta para revisión administrativa; no ejecutan pagos ni incluyen impuestos o timbrado.</p></details>
 <div class="error" id="pn-error" role="alert"></div><div id="pn-resumen" class="resumen" aria-live="polite"></div><div id="pn-lista" class="lista"></div>
 <div id="pn-final" class="oculto"><label>Nota de la preparación<textarea id="pn-motivo" maxlength="500">Revisión de prenómina semanal</textarea></label><div class="acciones"><button type="button" class="btn sec" id="pn-calcular">Actualizar cálculo</button><button type="button" class="btn" id="pn-guardar">Guardar preparación</button></div></div>
 <div id="pn-pendientes" class="pista" aria-live="polite"></div><details style="margin-top:18px"><summary>Preparaciones guardadas</summary><div class="lista" id="pn-historial"></div></details>`;
 document.body.insertAdjacentHTML('beforeend',`<dialog id="pn-sueldo" aria-labelledby="pn-sueldo-titulo"><form id="pn-sueldo-form" novalidate>
 <h2 id="pn-sueldo-titulo">Sueldo semanal</h2><p class="pista">Cada cambio conserva la versión anterior. Si dejas vacía la tarifa por hora, se calcula sola con su horario base (sueldo semanal ÷ días ÷ horas). Solo se usa para las extras autorizadas.</p>
 <label>Vigente desde el lunes<input type="date" id="pn-sueldo-desde" required></label><label>Sueldo base semanal (MXN)<input type="text" inputmode="decimal" id="pn-sueldo-base" placeholder="Ej. 2500.00" required></label>
 <label>Otra tarifa por hora (MXN, opcional)<input type="text" inputmode="decimal" id="pn-sueldo-hora" placeholder="Ej. 50.00"></label>
 <label>Motivo del cambio<textarea id="pn-sueldo-motivo" maxlength="300" required></textarea></label><p class="error" id="pn-sueldo-error" role="alert"></p>
 <div class="acciones"><button type="button" class="btn sec" id="pn-sueldo-cerrar">Volver</button><button type="submit" class="btn" id="pn-sueldo-guardar">Guardar sueldo</button></div><details style="margin-top:16px"><summary>Historial de sueldos</summary><div class="lista" id="pn-sueldos"></div></details>
 </form></dialog>`);
 const decimal=n=>(n/100).toFixed(2);
 async function abrirSueldo(e){
  const n=++sueldoCarga;sueldo=null;$('pn-sueldo-titulo').textContent=`Sueldo de ${e.nombre}`;$('pn-sueldo-error').textContent='';$('pn-sueldos').replaceChildren();$('pn-sueldo-base').value='';$('pn-sueldo-hora').value='';$('pn-sueldo-motivo').value='';$('pn-sueldo-desde').value=semana;$('pn-sueldo-guardar').disabled=true;$('pn-sueldo').showModal();
  const r=await api('/api/personal/sueldos/'+e.id);if(n!==sueldoCarga||!$('pn-sueldo').open)return;
  if(!r.ok){$('pn-sueldo-error').textContent=r.datos?.error||'No se pudo consultar el sueldo';return;}
  sueldo={eid:e.id,base:r.datos.base,clave:crypto.randomUUID()};const actual=r.datos.historial.filter(s=>s.semana_desde<=semana).sort((a,b)=>b.semana_desde.localeCompare(a.semana_desde)||b.id-a.id)[0];
  if(actual){$('pn-sueldo-base').value=decimal(actual.semanal_centavos);$('pn-sueldo-hora').value=actual.hora_centavos?decimal(actual.hora_centavos):'';}
  for(const s of r.datos.historial){const p=txt('p',`${fechaCorta(s.semana_desde)} · ${mxn(s.semanal_centavos)} por semana${s.hora_centavos?' · '+mxn(s.hora_centavos)+'/h':''} · ${s.autor} · ${s.motivo}`,'pista');$('pn-sueldos').append(p);}
  $('pn-sueldo-guardar').disabled=false;
 }
 $('pn-sueldo-cerrar').onclick=()=>{sueldoCarga++;$('pn-sueldo').close();};
 $('pn-sueldo-form').onsubmit=async ev=>{
  ev.preventDefault();if(!sueldo||$('pn-sueldo-guardar').disabled)return;const s=sueldo;$('pn-sueldo-guardar').disabled=true;
  try{const r=await post('/api/personal/sueldos',{empleado_id:s.eid,base:s.base,clave:s.clave,semana_desde:$('pn-sueldo-desde').value,semanal:$('pn-sueldo-base').value.trim(),hora:$('pn-sueldo-hora').value.trim(),motivo:$('pn-sueldo-motivo').value});
   if(!r.ok){$('pn-sueldo-error').textContent=r.datos?.error||'No se pudo guardar';return;}
   $('pn-sueldo').close();draft.revisados=[];await calcular();
  }finally{$('pn-sueldo-guardar').disabled=false;}
 };
 function cambiarEmpleado(id){++carga;draft.revisados=draft.revisados.filter(x=>x!==id);const c=document.getElementById('pn-revisado-'+id);if(c)c.checked=false;datos=null;$('pn-guardar').disabled=true;$('pn-pendientes').textContent='Actualiza el cálculo para revisar los nuevos importes.';}
 function ajusteFila(a,e,div){
  const fila=document.createElement('div');fila.className='pn-ajuste';const tipo=document.createElement('select');tipo.setAttribute('aria-label','Concepto para '+e.nombre);
  for(const [v,t] of Object.entries({bono:'Bono',descuento:'Descuento autorizado',prima_dominical:'Prima dominical',descanso_festivo:'Descanso o festivo',prima_vacacional:'Prima vacacional',otro:'Otro adicional'})){const o=txt('option',t);o.value=v;tipo.append(o);}tipo.value=a.tipo;
  const cantidad=document.createElement('input');cantidad.type='text';cantidad.inputMode='decimal';cantidad.placeholder='MXN';cantidad.value=a.importe;cantidad.setAttribute('aria-label','Importe del ajuste para '+e.nombre);
  const motivo=document.createElement('input');motivo.type='text';motivo.maxLength=300;motivo.placeholder='Motivo o referencia';motivo.value=a.motivo;motivo.setAttribute('aria-label','Motivo del ajuste para '+e.nombre);
  const autorizacion=txt('label','');autorizacion.className='chk';const check=document.createElement('input');check.type='checkbox';check.checked=a.autorizado===true;autorizacion.append(check,document.createTextNode('Descuento autorizado y documentado'));autorizacion.hidden=a.tipo!=='descuento';
  tipo.onchange=()=>{a.tipo=tipo.value;a.autorizado=false;check.checked=false;autorizacion.hidden=a.tipo!=='descuento';cambiarEmpleado(e.id);};cantidad.oninput=()=>{a.importe=cantidad.value.trim();cambiarEmpleado(e.id);};motivo.oninput=()=>{a.motivo=motivo.value;cambiarEmpleado(e.id);};check.onchange=()=>{a.autorizado=check.checked;cambiarEmpleado(e.id);};
  fila.append(tipo,cantidad,motivo,autorizacion,btn('Quitar ajuste',()=>{draft.ajustes=draft.ajustes.filter(x=>x!==a);fila.remove();cambiarEmpleado(e.id);}));div.append(fila);
 }
 function pintar(r){
  datos=r;clave=crypto.randomUUID();$('pn-lista').replaceChildren();$('pn-historial').replaceChildren();$('pn-final').classList.toggle('oculto',!r.empleados.length);
  $('pn-resumen').replaceChildren(txt('strong',`${mxn(r.total_centavos)} · total propuesto`),txt('span',`${r.empleados.length} empleados · ${r.cierre_estado==='cerrada'?'Semana cerrada':'Semana pendiente de cierre'}`));
  for(const e of r.empleados){
   const card=document.createElement('article');card.className='pn-card';card.append(txt('h3',`#${e.numero} ${e.nombre}`));
   const cifras=document.createElement('div');cifras.className='pn-cifras';for(const [t,n] of [['Base semanal',e.base_centavos],['Extras dobles',e.extras_dobles_centavos],['Extras triples',e.extras_triples_centavos],['Adicionales',e.adicionales_centavos],['Descuentos',e.descuentos_centavos],['Total propuesto',e.total_centavos]]){const c=document.createElement('div');c.append(txt('span',t),txt('strong',mxn(n)));cifras.append(c);}card.append(cifras);
   card.append(txt('p',`Extras autorizadas: ${hm(e.extras_dobles_minutos)} h dobles y ${hm(e.extras_triples_minutos)} h triples. Tarifa ordinaria: ${e.hora_centavos?mxn(e.hora_centavos)+'/h':'sin configurar'}.`,'pista'));
   for(const a of [...e.bloqueos,...e.alertas])card.append(txt('p',a,e.bloqueos.includes(a)?'error':'pista'));
   const ajustes=document.createElement('div');for(const a of draft.ajustes.filter(x=>x.empleado_id===e.id))ajusteFila(a,e,ajustes);
   const acciones=document.createElement('div');acciones.className='acciones';acciones.append(btn(e.sueldo_id?'Cambiar sueldo':'Configurar sueldo',()=>abrirSueldo(e)),btn('+ Ajuste',()=>{const a={empleado_id:e.id,tipo:'bono',importe:'',motivo:''};draft.ajustes.push(a);ajusteFila(a,e,ajustes);cambiarEmpleado(e.id);}));
   card.append(acciones,ajustes);const label=txt('label','');label.className='chk';const check=document.createElement('input');check.type='checkbox';check.id='pn-revisado-'+e.id;check.checked=e.revisado;check.disabled=e.bloqueos.length>0;check.onchange=()=>{draft.revisados=draft.revisados.filter(id=>id!==e.id);if(check.checked)draft.revisados.push(e.id);calcular();};label.append(check,document.createTextNode('Revisé sueldo, extras, incidencias y conceptos adicionales'));card.append(label);$('pn-lista').append(card);
  }
  $('pn-pendientes').textContent=r.bloqueos.length?`${r.bloqueos.length} pendientes. ${r.bloqueos.slice(0,3).join(' · ')}`:'Importes revisados. Puedes guardar esta preparación.';$('pn-guardar').disabled=r.bloqueos.length>0;
  if(r.cierre_estado!=='cerrada')$('pn-pendientes').append(btn('Ir al cierre en Asistencia',()=>{mostrarPestana('checador');if(typeof HS_LUNES!=='undefined'){HS_LUNES=semana;cargarHoras();}}));
  for(const h of r.historial){const div=document.createElement('div');div.className='fila';div.append(txt('div',`Versión ${h.id} · ${h.estado==='vigente'?'Preparada':'Requiere revisión'} · ${h.autor} · ${fechaHoraLocal(h.created_at)} · ${h.motivo}`,'pista'),btn('Descargar CSV',()=>descargar(h.id)));$('pn-historial').append(div);}
 }
 async function calcular(){
  const n=++carga,body={semana,...structuredClone(draft)};datos=null;$('pn-guardar').disabled=true;$('pn-error').textContent='';
  const r=await post('/api/personal/prenomina/vista',body);if(n!==carga)return;
  if(!r.ok){$('pn-lista').replaceChildren();$('pn-resumen').replaceChildren();$('pn-historial').replaceChildren();$('pn-final').classList.add('oculto');$('pn-pendientes').textContent='';error(r);return;}
  if(fuenteHuella&&fuenteHuella!==r.datos.huella&&draft.revisados.length){fuenteHuella=r.datos.huella;draft.revisados=[];return calcular();}
  fuenteHuella=r.datos.huella;const foco=document.activeElement?.id;pintar(r.datos);if(foco?.startsWith('pn-revisado-'))$(foco)?.focus();
 }
 async function ver(){const w=$('pn-semana').value;if(semana!==w){semana=w;draft={ajustes:[],revisados:[]};fuenteHuella=null;}await calcular();}
 async function abrir(){if(!semana)semana=sumarDiasLocal(lunesLocal(hoyLocal()),-7);$('pn-semana').value=semana;await calcular();}
 async function descargar(id){const r=await fetch('/api/personal/prenomina/'+id+'.csv',{credentials:'same-origin'});if(!r.ok){$('pn-error').textContent='No se pudo descargar la preparación';return;}await guardarDescarga(r,'prenomina.csv');}
 $('pn-cargar').onclick=ver;$('pn-calcular').onclick=calcular;$('tab-prenomina').onclick=()=>mostrarPestana('prenomina');
 $('pn-semana').onchange=()=>{++carga;datos=null;$('pn-lista').replaceChildren();$('pn-resumen').replaceChildren();$('pn-historial').replaceChildren();$('pn-final').classList.add('oculto');$('pn-pendientes').textContent='Pulsa Ver semana para consultar la fecha elegida.';};
 $('pn-guardar').onclick=async()=>{
  if(!datos||$('pn-guardar').disabled)return;const r0=datos,n=carga;$('pn-guardar').disabled=true;
  const r=await post('/api/personal/prenomina',{semana:r0.semana.lunes,base:r0.base,huella:r0.huella,...structuredClone(draft),clave,motivo:$('pn-motivo').value});
  if(n!==carga)return;if(!r.ok){error(r);$('pn-guardar').disabled=false;return;}draft.revisados=[];await calcular();$('pn-error').textContent='';aviso('Preparación guardada. Ya puedes descargarla.');
 };
 const style=document.createElement('style');style.textContent='.pn-card{background:var(--card,#fff);border:1px solid var(--line);border-radius:14px;padding:16px}.pn-card h3{margin:0 0 14px}.pn-cifras{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}.pn-cifras span,.pn-cifras strong{display:block}.pn-cifras span{font-size:13px;color:var(--sub)}.pn-cifras strong{font-size:19px;margin-top:3px}.pn-ajuste{display:grid;grid-template-columns:minmax(140px,1fr) 110px minmax(160px,2fr);gap:8px;border-top:1px solid var(--line);padding:12px 0}.pn-ajuste .chk{grid-column:1/-1}.pn-ajuste [hidden]{display:none}.pn-card>.chk{margin-top:16px}.pestanas{flex-wrap:wrap;overflow:visible}@media(max-width:520px){.pn-cifras{grid-template-columns:repeat(2,minmax(0,1fr))}.pn-ajuste{grid-template-columns:1fr}.pn-ajuste input,.pn-ajuste select{min-width:0}.pestanas{gap:0 9px}.pestanas button{font-size:14px}}';document.head.append(style);
 style.textContent+='#pn-resumen{display:flex;flex-wrap:wrap;gap:8px 16px;padding:12px 0}#pn-resumen strong{color:var(--texto)}#pn-pendientes>.btn{margin:10px 0;display:block}';
 window.XaborPrenomina={abrir};
})();
