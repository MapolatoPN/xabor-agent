(() => {
 'use strict';
 const $=id=>document.getElementById(id);
 const categorias={permiso:'Permiso',vacaciones:'Vacaciones',incapacidad:'Incapacidad'};
 const estados={pendiente:'Pendiente',aprobada:'Aprobada',rechazada:'Rechazada',cancelada:'Cancelada'};
 let clave=null,peticionSaldo=0;
 const fecha=f=>new Date(f+'T12:00:00Z').toLocaleDateString('es-MX',{timeZone:'UTC',day:'numeric',month:'short',year:'numeric'});
 document.querySelector('main').insertAdjacentHTML('beforeend',`
  <section id="p-ausencia" class="pantalla oculto" style="text-align:left">
   <h1>Solicitar una ausencia</h1><p class="sub">Elige un periodo. El administrador lo revisará.</p>
   <label for="ta-categoria">Tipo</label><select id="ta-categoria" style="font:inherit;padding:12px;border:1px solid var(--line);border-radius:10px"><option value="permiso">Permiso</option><option value="vacaciones">Vacaciones</option><option value="incapacidad">Incapacidad</option></select>
   <label for="ta-desde">Desde</label><input type="date" id="ta-desde" style="font:inherit;padding:12px;border:1px solid var(--line);border-radius:10px">
   <label for="ta-hasta">Hasta</label><input type="date" id="ta-hasta" style="font:inherit;padding:12px;border:1px solid var(--line);border-radius:10px">
   <p class="sub" id="ta-saldo" aria-live="polite"></p>
   <label for="ta-motivo">Motivo</label><textarea id="ta-motivo" maxlength="300" style="font:inherit;user-select:text;padding:12px;border:1px solid var(--line);border-radius:10px;min-height:70px"></textarea>
   <p id="ta-error" role="alert" style="color:var(--rojo)"></p>
   <button class="btn" id="ta-enviar" type="button">Enviar solicitud</button><button class="btn sec" id="ta-volver" type="button">Volver al inicio</button>
   <details><summary>Mis solicitudes recientes</summary><div id="ta-lista" style="display:grid;gap:10px;margin-top:12px"></div></details>
  </section>`);
 function limpiar(){
  clave=null;peticionSaldo++;$('ta-desde').value='';$('ta-hasta').value='';$('ta-motivo').value='';$('ta-error').textContent='';$('ta-saldo').textContent='';$('ta-lista').replaceChildren();
 }
 async function listar(pase){
  const r=await api('/api/checador/ausencias/listar',{metodo:'POST',cuerpo:{pase}});
  if(PASE!==pase)return;
  const lista=$('ta-lista');lista.replaceChildren();if(!r.ok)return;
  for(const a of r.datos.solicitudes.slice(0,10)){
   const div=document.createElement('div');div.className='semana-dia';
   const texto=document.createElement('p');texto.textContent=`${categorias[a.categoria]} · ${fecha(a.desde)} al ${fecha(a.hasta)} · ${estados[a.estado]}`;div.append(texto);
   if(a.nota){const nota=document.createElement('p');nota.className='sub';nota.textContent=a.nota;div.append(nota);}
   if(a.estado==='pendiente'){
    const b=document.createElement('button');b.type='button';b.className='btn sec';b.textContent='Cancelar solicitud';
    b.addEventListener('click',async()=>{
     if(ENVIANDO||PASE!==pase)return;ENVIANDO=true;b.disabled=true;
     try{
      const r=await api('/api/checador/ausencias/'+a.id+'/cancelar',{metodo:'POST',cuerpo:{pase,base:a.version,motivo:'Cancelada por el empleado'}});
      if(PASE!==pase)return;if(!r.ok){$('ta-error').textContent=textoError(r,'cancelar la solicitud');return;}await listar(pase);
     }finally{ENVIANDO=false;b.disabled=false;}
    });div.append(b);
   }
   lista.append(div);
  }
  if(!lista.childElementCount)lista.textContent='Todavía no tienes solicitudes.';
 }
 async function saldo(){
  const turno=++peticionSaldo,pase=PASE;$('ta-saldo').textContent='';
  if($('ta-categoria').value!=='vacaciones'||!pase)return;
  const anios=[...new Set([$('ta-desde').value.slice(0,4),$('ta-hasta').value.slice(0,4)])].filter(a=>/^\d{4}$/.test(a));
  const partes=[];
  for(const anio of anios){const r=await api('/api/checador/vacaciones/saldo',{metodo:'POST',cuerpo:{pase,anio:Number(anio)}});if(PASE!==pase||turno!==peticionSaldo)return;if(r.ok)partes.push(`${anio}: ${r.datos.disponibles} días disponibles`);}
  $('ta-saldo').textContent=partes.join(' · ');
 }
 $('c-ausencia').addEventListener('click',async()=>{
  if(!PASE||ENVIANDO)return;apagarCamara();limpiar();clave=crypto.randomUUID();
  const hoy=new Intl.DateTimeFormat('en-CA',{timeZone:ZONA}).format(new Date());$('ta-desde').value=hoy;$('ta-hasta').value=hoy;$('ta-categoria').value='permiso';
  mostrar('p-ausencia');vigilarInactividad();await listar(PASE);
 });
 for(const id of ['ta-categoria','ta-desde','ta-hasta'])$(id).addEventListener('change',saldo);
 $('ta-volver').addEventListener('click',alInicio);
 $('ta-enviar').addEventListener('click',async()=>{
  if(!PASE||ENVIANDO)return;const pase=PASE;ENVIANDO=true;$('ta-enviar').disabled=true;
  try{
   const r=await api('/api/checador/ausencias',{metodo:'POST',cuerpo:{pase,clave,categoria:$('ta-categoria').value,desde:$('ta-desde').value,hasta:$('ta-hasta').value,motivo:$('ta-motivo').value}});
   if(PASE!==pase)return;if(!r.ok){$('ta-error').textContent=textoError(r,'enviar la solicitud');return;}
   resultado(true,'Solicitud enviada','El administrador revisará tu periodo.');
  }finally{ENVIANDO=false;$('ta-enviar').disabled=false;}
 });
 window.XaborAusenciasTablet={limpiar};
})();
