import { asistenciaDelDia, asistenciaDelEmpleado, coincideAsistencia, fechaDeCorte } from './personal-asistencia-modelo.js?v=174f4';

const $ = id => document.getElementById(id);
const texto = (tag, valor, clase) => { const el=document.createElement(tag);el.textContent=valor;if(clase)el.className=clase;return el; };
const dias = ['Lun','Mar','Mié','Jue','Vie','Sáb','Dom'];
$('hs-asistencia').innerHTML = `
 <section class="asistencia" aria-labelledby="as-titulo">
  <div class="as-cab"><h3 id="as-titulo">Día por día</h3><label>Mostrar<select id="as-filtro"><option value="todos">Todo el equipo</option><option value="cumplida">Semana cumplida</option><option value="faltas">Con faltas</option><option value="parcial">Llegaron tarde o salieron antes</option><option value="revision">Con algo por resolver</option><option value="justificada">Con permiso o vacaciones</option></select></label></div>
  <p class="pista-bloque" id="as-periodo"></p>
  <div class="as-contadores" id="as-contadores" aria-live="polite"></div>
  <div class="as-leyenda" aria-label="Significado de los colores">
   <span><i class="as-muestra as-v-asistio" aria-hidden="true"></i> Asistió</span>
   <span><i class="as-muestra as-v-tarde" aria-hidden="true"></i> Tarde o salió antes</span>
   <span><i class="as-muestra as-v-falto" aria-hidden="true"></i> Faltó</span>
   <span><i class="as-muestra as-v-permiso" aria-hidden="true"></i> Permiso o vacaciones</span>
   <span><i class="as-muestra as-v-descanso" aria-hidden="true"></i> Descanso</span>
   <span><i class="as-muestra as-v-revisar" aria-hidden="true"></i> Borde punteado: algo por resolver</span>
  </div>
  <div id="as-matriz" role="table" aria-label="Asistencia por empleado de lunes a domingo"></div>
  <p id="as-vacio" class="pista-bloque" role="status"></p>
  <div id="as-detalle" class="as-detalle oculto" tabindex="-1" aria-live="polite"></div>
  <details class="as-ayuda"><summary>Cómo leer la semana</summary><p>Semana cumplida significa que la semana terminó y se cubrieron todas las jornadas programadas, sin faltas, retardos, salidas anticipadas ni registros pendientes. Los permisos, vacaciones e incapacidades se muestran por separado. Los descansos y los días en que todavía no laboraba no se cuentan como faltas. Las horas extra no sustituyen una jornada incompleta. Toca una casilla para ver el detalle o un nombre para abrir sus horas.</p></details>
 </section>`;

function limpiar(mensaje='') {
  for(const id of ['as-contadores','as-matriz','as-periodo','as-detalle'])$(id).replaceChildren();
  $('as-detalle').classList.add('oculto');$('as-vacio').textContent=mensaje;
}
function abrirEmpleado(id) {
  const tarjeta=[...document.querySelectorAll('#hs-lista details')].find(e=>e.dataset.empleado===id);
  if(tarjeta){tarjeta.open=true;tarjeta.querySelector('summary').focus();tarjeta.scrollIntoView({behavior:'smooth',block:'start'});}
}
function detalle(resumen, celda, boton) {
  const d=celda.dia,contenedor=$('as-detalle');contenedor.replaceChildren();
  document.querySelectorAll('.as-dia[aria-pressed=true]').forEach(e=>e.setAttribute('aria-pressed','false'));
  boton.setAttribute('aria-pressed','true');
  contenedor.append(texto('h4',`${resumen.empleado.nombre} · ${fechaCorta(d.fecha)}`),texto('p',celda.titulo));
  const horario=d.jornada?`${d.jornada.entrada} a ${d.jornada.salida}`:'Sin horario de trabajo este día';
  contenedor.append(texto('p',`Jornada: ${horario}. Horas trabajadas: ${hm(d.trabajado||0)} h.`));
  if(d.turnos?.length)contenedor.append(texto('p',d.turnos.map(t=>`${t.entrada?horaLocal(t.entrada):'Sin entrada'} → ${t.salida?horaLocal(t.salida):d.en_curso?'En turno':'Sin salida'}`).join(' · ')));
  if(d.retardo)contenedor.append(texto('p',`Retardo: ${d.retardo} min.`));
  if(d.salida_antes)contenedor.append(texto('p',`Salida anticipada: ${d.salida_antes} min.`));
  if(d.pendientes)contenedor.append(texto('p',`${hm(d.pendientes)} h por revisar; todavía no se suman.`));
  const motivo=d.ausencia?.motivo || (d.justificada?d.ajustes?.falta?.motivo:null);
  if(motivo)contenedor.append(texto('p',`Motivo: ${motivo}`));
  const acciones=document.createElement('div');acciones.className='atajos';
  acciones.append(botonAccion('Ver horas del empleado',()=>abrirEmpleado(resumen.empleado.id)));
  if(d.turnos?.length)acciones.append(botonAccion('Ver checadas del día',()=>verDia(d.fecha)));
  acciones.append(botonAccion('Cerrar detalle',()=>{contenedor.classList.add('oculto');boton.setAttribute('aria-pressed','false');boton.focus();}));
  contenedor.append(acciones);contenedor.classList.remove('oculto');contenedor.focus({preventScroll:true});contenedor.scrollIntoView({behavior:'smooth',block:'nearest'});
}
function botonAccion(titulo,accion) {const b=texto('button',titulo,'btn sec');b.type='button';b.addEventListener('click',accion);return b;}

function actualizar(empleados,reporte) {
  if(!reporte)return empleados;
  const hoy=fechaDeCorte(reporte,hoyLocal()),lunes=reporte.semana?.lunes || HS_LUNES,domingo=reporte.semana?.domingo || sumarDiasLocal(lunes,6);
  limpiar();
  const modelos=empleados.map(e=>asistenciaDelEmpleado(e,{hoy,domingo}));
  const visibles=modelos.filter(e=>coincideAsistencia(e,$('as-filtro').value));
  $('as-periodo').textContent=`${fechaCorta(lunes)} – ${fechaCorta(domingo)} · `+(domingo>=hoy?'La semana sigue en curso. Una falta se marca cuando termina la jornada.':'Semana terminada. Toca una casilla para ver el detalle.');
  for(const [titulo,valor] of [['Semana cumplida',visibles.filter(e=>e.tipo==='cumplida').length],['Con faltas',visibles.filter(e=>e.faltas).length],['Por revisar',visibles.filter(e=>e.revision).length]]){
    const el=document.createElement('div');el.className='as-contador';el.append(texto('span',titulo),texto('strong',valor));$('as-contadores').append(el);
  }
  const matriz=$('as-matriz'),encabezado=document.createElement('div');encabezado.className='as-fila as-encabezado';encabezado.setAttribute('role','row');
  for(const titulo of ['Empleado',...dias.map((d,i)=>`${d} ${Number(sumarDiasLocal(lunes,i).slice(-2))}`),'Balance de la semana']){const celda=texto('div',titulo);celda.setAttribute('role','columnheader');encabezado.append(celda);}
  matriz.append(encabezado);
  for(const r of visibles){
    const fila=document.createElement('div');fila.className='as-fila';fila.dataset.asEmpleado=r.empleado.id;fila.setAttribute('role','row');
    const persona=document.createElement('div');persona.setAttribute('role','rowheader');
    const nombre=botonAccion('',()=>abrirEmpleado(r.empleado.id));nombre.className='as-persona';nombre.append(texto('strong',`#${r.empleado.numero} ${r.empleado.nombre}`),texto('small',r.empleado.sucursal || 'Sin sucursal asignada'));persona.append(nombre);fila.append(persona);
    for(const [i,c] of r.dias.entries()){
      const celda=document.createElement('div');celda.className='as-celda';celda.setAttribute('role','cell');
      // Fase 4: color + palabra (cinco estados); en el celular, la palabra corta.
      const b=document.createElement('button');b.type='button';b.className=`as-dia as-v-${c.vista || 'nada'}${c.revisar?' as-revisar':''}`;b.dataset.fecha=c.dia.fecha;b.dataset.vista=c.vista || '';
      b.setAttribute('aria-label',`${r.empleado.nombre}, ${fechaCorta(c.dia.fecha)}: ${c.titulo}`);b.setAttribute('aria-pressed','false');b.title=c.titulo;
      const palabra=document.createElement('b');palabra.className='as-palabra';palabra.append(texto('span',c.palabra,'larga'),texto('span',c.corta,'corta'));
      b.append(texto('small',`${dias[i]} ${Number(c.dia.fecha.slice(-2))}`),palabra);b.addEventListener('click',()=>detalle(r,c,b));celda.append(b);fila.append(celda);
    }
    const balance=document.createElement('div');balance.className='as-balance';balance.setAttribute('role','cell');
    const esperadas=r.programados-r.justificadas,enTurno=r.dias.filter(d=>d.tipo==='curso').length;
    const cuenta=!r.programados?(r.dias.some(c=>c.dia.sin_jornada&&c.dia.empleado!==false)?'Falta asignar jornada':'Sin días de trabajo programados')
      :!esperadas?plural(r.justificadas,'ausencia justificada','ausencias justificadas')
      :`${r.asistencias} de ${esperadas} asistencias${r.justificadas?` · ${plural(r.justificadas,'justificada','justificadas')}`:''}${enTurno?` · ${enTurno} en turno`:''}`;
    balance.append(texto('span',r.titulo,`as-estado as-${r.tipo}`),texto('p',cuenta));fila.append(balance);matriz.append(fila);
  }
  $('as-vacio').textContent=visibles.length?'':empleados.length?'No hay empleados con esos filtros.':'Nadie trabajaba en el negocio esa semana.';
  return visibles.map(r=>r.empleado);
}
$('as-filtro').addEventListener('change',()=>pintarHoras(HORAS_EMPLEADOS));
window.XaborAsistenciaSemanal={actualizar,limpiar,cargando:()=>limpiar('Consultando asistencia…'),conIncidencias:(empleado,reporte)=>{
  const hoy=fechaDeCorte(reporte,hoyLocal());
  return (empleado.dias||[]).some(d=>['revision','falta','parcial'].includes(asistenciaDelDia(d,hoy).tipo));
}};
if(typeof HORAS_REPORTE!=='undefined'&&HORAS_REPORTE)pintarHoras(HORAS_EMPLEADOS);
