// Prenómina (Fase 6 del rediseño de Personal, 30-nov-2026): una tabla, cuatro
// pasos en orden y el detalle de dónde sale cada número.
//
// El cálculo lo hace el servidor (src/services/prenominaPersonalModelo.js) y
// esta pantalla solo lo pinta. Lo que decide el administrador (bonos y
// descuentos, los casos «Por confirmar» y quién quedó revisado) es un borrador
// que viaja completo en cada vista previa y se guarda en este equipo por
// semana, hasta que se guarda una versión. Las cantidades van en pesos (MXN).
(() => {
 'use strict';
 const $ = (id) => document.getElementById(id), root = $('prenomina');
 const mxn = (c) => new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(c / 100);
 const cero = (c) => (c ? mxn(c) : '—');
 const el = (tag, texto, clase) => { const e = document.createElement(tag); if (texto !== undefined && texto !== null) e.textContent = texto; if (clase) e.className = clase; return e; };
 const btn = (texto, fn, clase = 'btn sec') => { const b = el('button', texto, clase); b.type = 'button'; b.addEventListener('click', fn); return b; };
 const post = (url, b) => api(url, { method: 'POST', body: JSON.stringify(b) });
 const IMPORTE = /^\d{1,7}(\.\d{1,2})?$/;
 // «+ Bono / Descuento»: el catálogo que pidió el dueño (el servidor valida el mismo).
 const CONCEPTOS = { bono: ['Bono', 'bono'], prestamo: ['Préstamo', 'descuento'], adelanto: ['Adelanto', 'descuento'], uniforme: ['Uniforme', 'descuento'], otro: ['Otro', null] };
 const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
 const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
 // El servidor empieza con este texto el pendiente de un cambio de descanso sin responder.
 const PREGUNTA_CAMBIO = '¿Cambió su día de descanso?';

 let semana = null, datos = null, carga = 0, fuenteHuella = null, abierto = null, deAlmacen = false;
 let draft = { ajustes: [], revisados: [], confirmaciones: [] };
 let clave = null, claveFirma = null, guardada = null, cierreClave = null;

 // ‹ 23 – 29 nov › (con el año solo si no es el de hoy).
 function textoSemana(lunes) {
  const domingo = sumarDiasLocal(lunes, 6), [a1, m1, d1] = lunes.split('-').map(Number), [a2, m2, d2] = domingo.split('-').map(Number);
  const anio = a2 !== Number(hoyLocal().slice(0, 4)) ? ` ${a2}` : '';
  if (a1 !== a2) return `${d1} ${MESES[m1 - 1]} ${a1} – ${d2} ${MESES[m2 - 1]} ${a2}`;
  return (m1 === m2 ? `${d1} – ${d2} ${MESES[m1 - 1]}` : `${d1} ${MESES[m1 - 1]} – ${d2} ${MESES[m2 - 1]}`) + anio;
 }
 const diaLargo = (f) => `${DIAS[new Date(f + 'T12:00:00Z').getUTCDay()]} ${Number(f.slice(8, 10))} ${MESES[Number(f.slice(5, 7)) - 1]}`;

 // ── Borrador por semana, en este equipo ──────────────────────────────────
 const LLAVE = (s) => 'xabor-prenomina-borrador:' + s;
 function guardarBorrador() {
  try { localStorage.setItem(LLAVE(semana), JSON.stringify(draft)); } catch { /* sin almacenamiento: sigue en memoria */ }
 }
 function leerBorrador(s) {
  try {
   const v = JSON.parse(localStorage.getItem(LLAVE(s)) || 'null');
   if (v && Array.isArray(v.ajustes) && Array.isArray(v.revisados) && Array.isArray(v.confirmaciones)) return v;
  } catch { /* borrador ilegible: se empieza de cero */ }
  return null;
 }
 function borrarBorrador(s) { try { localStorage.removeItem(LLAVE(s)); } catch { /* nada */ } }
 const vacio = () => ({ ajustes: [], revisados: [], confirmaciones: [] });

 root.innerHTML = `<div class="pn-cab"><h2>Prenómina</h2>
  <div class="semana-nav"><button class="btn sec" id="pn-anterior" type="button" aria-label="Semana anterior">‹</button><span id="pn-semana" aria-live="polite"></span><button class="btn sec" id="pn-siguiente" type="button" aria-label="Semana siguiente">›</button></div></div>
 <ol class="pn-pasos" id="pn-pasos" aria-label="Pasos de la prenómina"></ol>
 <p class="pn-explica" id="pn-explica" aria-live="polite"></p>
 <p class="error-linea" id="pn-error" role="alert"></p>
 <div id="pn-vacio"></div>
 <div id="pn-aceptacion"></div>
 <div class="pn-marco" id="pn-marco"><table class="pn-tabla" id="pn-tabla"><caption class="oculto">Prenómina de la semana</caption>
  <thead><tr><th scope="col">Empleado</th><th scope="col">Días trabajados</th><th scope="col">Faltas</th><th scope="col">Horas extra</th><th scope="col">Bonos</th><th scope="col">Descuentos</th><th scope="col">Total a pagar</th><th scope="col"><span class="oculto">Revisión</span></th></tr></thead>
  <tbody id="pn-filas"></tbody></table></div>
 <p class="pn-leyenda" id="pn-leyenda">Toca una fila para ver de dónde sale cada número. «Bonos» incluye la prima dominical y el descanso o festivo trabajado; «Descuentos» incluye las faltas y los días de incapacidad (los cubre el IMSS).</p>
 <div class="pn-pie" id="pn-pie"><div class="pn-pie-total"><span>Total a pagar</span><strong id="pn-total"></strong><small id="pn-total-sub"></small></div><button class="btn sec" type="button" id="pn-todos">Marcar todos como revisados</button></div>
 <section class="bloque pn-descargar" id="pn-descargar"><h3>Descargar para pagar</h3>
  <p class="pista-bloque" id="pn-descargar-texto"></p>
  <label class="pn-nota-version">Nota de esta versión<input id="pn-motivo" maxlength="500" value="Revisión de prenómina semanal" autocomplete="off"></label>
  <div class="acciones"><button class="btn" type="button" id="pn-pdf">Recibos para firma (PDF)</button><button class="btn sec" type="button" id="pn-xlsx">Excel</button><button class="btn sec" type="button" id="pn-csv">CSV (formato actual)</button></div>
 </section>
 <details class="pn-versiones" id="pn-versiones"><summary>Versiones guardadas</summary><div class="lista" id="pn-historial"></div></details>
 <p class="pn-alcance">Es una preparación para revisar y pagar: no incluye impuestos (ISR, IMSS) ni timbrado.</p>`;

 document.body.insertAdjacentHTML('beforeend', `<dialog id="pn-detalle" class="pn-detalle" aria-labelledby="pn-det-titulo">
  <div class="pn-det-cab"><div><h2 id="pn-det-titulo"></h2><p class="pista" id="pn-det-sub"></p></div><button class="btn sec" type="button" id="pn-det-cerrar" aria-label="Cerrar el detalle">✕</button></div>
  <div class="pn-det-cuerpo">
   <div id="pn-det-alertas"></div>
   <ul class="pn-lineas" id="pn-det-lineas"></ul>
   <div class="pn-det-total"><span>Total a pagar</span><strong id="pn-det-total"></strong></div>
   <button class="btn sec" type="button" id="pn-aj-abrir">+ Bono / Descuento</button>
   <form class="pn-aj oculto" id="pn-aj-form" novalidate>
    <label for="pn-aj-concepto">Concepto</label>
    <select id="pn-aj-concepto">${Object.entries(CONCEPTOS).map(([v, [t]]) => `<option value="${v}">${t}</option>`).join('')}</select>
    <fieldset class="pn-aj-lado oculto" id="pn-aj-lado"><legend>¿Suma o descuenta?</legend>
     <label class="chk"><input type="radio" name="pn-aj-lado" value="bono" checked> Suma al pago</label>
     <label class="chk"><input type="radio" name="pn-aj-lado" value="descuento"> Se descuenta</label></fieldset>
    <label for="pn-aj-importe">Importe (MXN)</label><input id="pn-aj-importe" inputmode="decimal" autocomplete="off" placeholder="Ej. 200.00">
    <label for="pn-aj-nota">Nota</label><input id="pn-aj-nota" maxlength="300" autocomplete="off" placeholder="Ej. Préstamo del 15 nov, 2 de 4">
    <label class="chk oculto" id="pn-aj-acordado-l"><input type="checkbox" id="pn-aj-acordado"> Lo acordé con la persona</label>
    <p class="error" id="pn-aj-error" role="alert"></p>
    <div class="acciones"><button class="btn sec" type="button" id="pn-aj-cancelar">Cancelar</button><button class="btn" type="submit" id="pn-aj-agregar">Agregar</button></div>
   </form>
  </div>
  <div class="acciones pn-det-acciones"><button class="btn sec" type="button" id="pn-det-sueldo">Cambiar sueldo</button><button class="btn" type="button" id="pn-det-revisado"></button></div>
 </dialog>
 <dialog id="pn-cierre" aria-labelledby="pn-cierre-titulo"><form id="pn-cierre-form" novalidate>
  <h2 id="pn-cierre-titulo">Cerrar la semana</h2>
  <p class="pista" id="pn-cierre-texto"></p><p class="pista" id="pn-cierre-acept"></p>
  <label for="pn-cierre-motivo">Nota</label><input id="pn-cierre-motivo" maxlength="500" autocomplete="off">
  <p class="error" id="pn-cierre-error" role="alert"></p>
  <div class="acciones"><button class="btn sec" type="button" id="pn-cierre-cancelar">Cancelar</button><button class="btn" type="submit" id="pn-cierre-guardar">Cerrar semana</button></div>
 </form></dialog>`);

 function error(r, donde = 'pn-error') {
  if (r.status === 401 || r.status === 403) return manejarError(r);
  $(donde).textContent = r.datos?.error || 'No se pudo completar. Revisa la conexión e inténtalo de nuevo.';
 }
 // Un borrador nuevo (o un cambio de la fuente) pide otra clave para guardar. Sin
 // la base: guardar una versión la cambia y lo guardado sigue siendo lo mismo.
 const firmaActual = () => JSON.stringify({ semana, huella: datos?.huella, draft, motivo: $('pn-motivo').value.trim() });
 function cambio(eid) {
  if (eid) draft.revisados = draft.revisados.filter((x) => x !== eid);
  guardarBorrador();
  return calcular();
 }

 // «1 empleado con…», no «1 empleados con…» (Fase 7). El servidor manda el texto en plural.
 const textoBloqueo = (b) => `${b.cantidad} ${b.cantidad === 1 ? b.texto.replace('empleados', 'empleado').replace('solicitudes', 'solicitud') : b.texto}`;

 // ── Pasos ①–④, con su estado real ──────────────────────────────────────
 function pasos(r) {
  const c = r.cierre, cerrada = c.estado === 'cerrada';
  const pendientes = (c.bloqueos || []).reduce((n, b) => n + (b.cantidad || 0), 0);
  const conSueldo = r.empleados.filter((e) => e.sueldo_id);
  const revisados = r.empleados.filter((e) => e.revisado).length;
  const p1 = cerrada || pendientes === 0, p2 = cerrada, p3 = p2 && r.empleados.length > 0 && r.bloqueos.length === 0;
  const p4 = p3 && guardada?.firma === firmaActual();
  const lista = [
   { n: 1, titulo: 'Resolver incidencias', hecho: p1, activo: !p1, estado: p1 ? 'Sin pendientes' : '',
    accion: !p1 ? [`${plural(pendientes, 'pendiente', 'pendientes')} →`, irAAsistencia] : null },
   { n: 2, titulo: 'Cerrar semana', hecho: p2, activo: p1 && !p2,
    estado: p2 ? 'Cerrada' : !p1 ? 'Primero las incidencias' : !r.terminada ? `Desde el ${diaLargo(sumarDiasLocal(r.semana.lunes, 7))}` : c.estado === 'requiere_revision' ? 'Cambió después de cerrarla' : 'Lista para cerrar',
    accion: p1 && !p2 && r.terminada ? [c.estado === 'requiere_revision' ? 'Cerrar de nuevo' : 'Cerrar semana', abrirCierre] : null },
   { n: 3, titulo: 'Revisar montos', hecho: p3, activo: p2 && !p3, estado: !p2 ? 'Después del cierre' : `${revisados} de ${r.empleados.length} revisados` },
   { n: 4, titulo: 'Descargar para pagar', hecho: p4, activo: p3 && !p4, estado: !p3 ? 'Después de revisar' : p4 ? `Versión ${guardada.id} guardada` : 'Listo para descargar' },
  ];
  const ol = $('pn-pasos'); ol.replaceChildren();
  for (const p of lista) {
   const li = el('li', null, 'pn-paso' + (p.hecho ? ' hecho' : p.activo ? ' activo' : ' espera'));
   if (p.activo) li.setAttribute('aria-current', 'step');
   li.append(el('span', p.hecho ? '✓' : String(p.n), 'pn-paso-num'));
   const txt = el('div', null, 'pn-paso-txt'); txt.append(el('b', p.titulo)); if (p.estado) txt.append(el('span', p.estado));
   li.append(txt);
   if (p.accion) li.append(btn(p.accion[0], p.accion[1], p.n === 2 ? 'btn' : 'btn sec'));
   ol.append(li);
  }
  // Una sola línea que explica el paso en el que vas.
  const ex = $('pn-explica'); ex.replaceChildren();
  if (!p1) ex.textContent = `Antes de cerrar la semana: ${(c.bloqueos || []).map(textoBloqueo).join(' · ')}.`;
  else if (!p2) ex.textContent = !r.terminada ? `La semana termina el ${diaLargo(sumarDiasLocal(r.semana.lunes, 6))}. Mientras tanto, los montos son preliminares.`
   : c.estado === 'requiere_revision' ? 'Algo cambió en la asistencia después de cerrar (una checada, una corrección o una respuesta del empleado). Ciérrala de nuevo para usar los datos al día.'
    : 'Al cerrar, la prenómina se calcula con la asistencia de ese momento. Los montos de abajo todavía son preliminares.';
  else if (!p3) {
   const otros = r.empleados.flatMap((e) => e.bloqueos.map((b) => `${e.nombre}: ${b}`));
   ex.textContent = otros.length ? `Para terminar la revisión: ${otros.slice(0, 3).join(' · ')}${otros.length > 3 ? ` y ${otros.length - 3} más` : ''}.`
    : 'Abre cada fila para revisar de dónde sale cada número y márcala «✓ Revisado».';
   if (conSueldo.length < r.empleados.length) ex.textContent = 'Captura los sueldos que faltan para poder revisar los montos.';
  } else if (!p4) ex.textContent = 'Todo revisado. Descarga los recibos para firma, el Excel o el CSV: se guarda esta versión.';
  else ex.textContent = `Versión ${guardada.id} guardada. Puedes volver a descargarla en «Versiones guardadas».`;
  return { p1, p2, p3 };
 }

 function irAAsistencia() {
  if (typeof HS_LUNES !== 'undefined') HS_LUNES = semana;
  const listo = mostrarPestana('checador');
  Promise.resolve(listo).then(() => $('hs-cierre')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
 }

 // ── La tabla ─────────────────────────────────────────────────────────────
 function pintar(r) {
  datos = r;
  const firma = firmaActual();
  if (firma !== claveFirma) { clave = crypto.randomUUID(); claveFirma = firma; }
  const { p2, p3 } = pasos(r);
  const sin = r.sin_sueldo || 0, todosSin = r.empleados.length > 0 && sin === r.empleados.length;

  // Estado vacío: un solo mensaje, nada de importes en $0.00.
  const v = $('pn-vacio'); v.replaceChildren();
  if (!r.empleados.length) {
   const d = el('div', null, 'estado'); d.append(el('strong', 'Esta semana no tiene empleados'), el('span', 'Da de alta a tu equipo en «Equipo» para preparar la prenómina.')); v.append(d);
  } else if (sin) {
   const d = el('div', null, 'pn-falta-sueldo');
   d.append(el('strong', `Te falta capturar el sueldo de ${plural(sin, 'empleado', 'empleados')}`), btn('Capturar sueldos', capturarSueldos, 'btn'));
   v.append(d);
  }

  // Aceptación del empleado: un solo resumen; no detiene el cierre.
  const a = $('pn-aceptacion'); a.replaceChildren();
  if (r.aceptacion?.total) {
   const d = el('div', null, 'pn-acepta');
   d.append(el('strong', `${r.aceptacion.confirmaron} de ${r.aceptacion.total} confirmaron sus horas`),
    el('span', 'Cada persona las confirma en la tablet al checar: «Revisar mi semana anterior» › «Estoy de acuerdo». Se puede cerrar la semana aunque no todos respondan.'));
   a.append(d);
  }

  const filas = $('pn-filas'); filas.replaceChildren();
  const ocultarTabla = !r.empleados.length || todosSin;
  for (const id of ['pn-marco', 'pn-leyenda', 'pn-pie', 'pn-descargar']) $(id).classList.toggle('oculto', ocultarTabla);
  for (const e of r.empleados) filas.append(fila(e, p2));
  $('pn-total').textContent = mxn(r.total_centavos);
  const rev = r.empleados.filter((e) => e.revisado).length;
  $('pn-total-sub').textContent = `${plural(r.empleados.length, 'persona', 'personas')} · ${rev} revisadas${p2 ? '' : ' · montos preliminares'}`;
  const elegibles = r.empleados.filter((e) => !e.revisado && !e.bloqueos.length);
  $('pn-todos').disabled = !p2 || !elegibles.length;

  // ④ Descargar para pagar.
  $('pn-descargar-texto').textContent = p3 ? 'Al descargar se guarda esta versión. Si no cambias nada, todas las descargas son de la misma versión.' : 'Se habilita cuando la semana esté cerrada y todos estén revisados.';
  for (const id of ['pn-pdf', 'pn-xlsx', 'pn-csv']) $(id).disabled = !p3;

  pintarHistorial(r);
  if (abierto && $('pn-detalle').open) pintarDetalle();
 }

 function fila(e, cerrada) {
  const tr = el('tr', null, 'pn-fila' + (e.revisado ? ' revisado' : '')); tr.dataset.empleado = e.id;
  const th = el('th'); th.scope = 'row';
  const nom = btn(`${e.nombre}`, () => abrirDetalle(e.id), 'pn-nombre'); nom.setAttribute('aria-haspopup', 'dialog');
  th.append(el('span', `#${e.numero}`, 'pn-num'), nom);
  const otros = e.bloqueos.filter((b) => b !== 'Falta el sueldo semanal');
  // «Por decidir», no «pendiente»: el paso ① ya usa «pendientes» para las incidencias de Asistencia.
  if (otros.length) th.append(el('span', `${otros.length} por decidir`, 'pn-chip rojo'));
  // El valor va en su propia caja: en el celular la etiqueta queda a la izquierda y el valor (monto y horas) junto a la derecha.
  const celda = (etiqueta, contenido, clase) => {
   const td = el('td', null, clase), v = el('div', null, 'pn-v'); td.dataset.etiqueta = etiqueta;
   if (typeof contenido === 'string') v.textContent = contenido; else v.append(...contenido);
   td.append(v); return td;
  };
  const faltas = [el('span', e.faltas ? String(e.faltas) : '—')];
  if (e.faltas_por_confirmar) faltas.push(el('span', `${e.faltas_por_confirmar} por confirmar`, 'pn-chip ambar'));
  if (e.incapacidad_dias) faltas.push(el('span', `${e.incapacidad_dias} de incapacidad`, 'pn-chip incap'));
  const extra = e.extras_dobles_centavos + e.extras_triples_centavos;
  const extras = [el('span', cero(extra))]; if (e.extras_minutos) extras.push(el('small', `${hm(e.extras_minutos)} h`));
  const total = e.sueldo_id ? [el('strong', mxn(e.total_centavos))] : [el('span', 'Falta sueldo', 'pn-chip rojo')];
  tr.append(th, celda('Días trabajados', e.dias_trabajados ? String(e.dias_trabajados) : '—'), celda('Faltas', faltas), celda('Horas extra', extras),
   celda('Bonos', cero(e.adicionales_centavos)), celda('Descuentos', cero(e.descuentos_centavos)), celda('Total a pagar', total, 'pn-col-total'));
  const td = el('td', null, 'pn-col-rev'); td.append(botonRevisado(e, cerrada)); tr.append(td);
  tr.addEventListener('click', (ev) => { if (!ev.target.closest('button')) abrirDetalle(e.id); });
  return tr;
 }

 function botonRevisado(e, cerrada) {
  const b = btn(e.revisado ? '✓ Revisado' : 'Marcar revisado', () => alternarRevisado(e.id), e.revisado ? 'btn pn-rev hecho' : 'btn sec pn-rev');
  b.setAttribute('aria-pressed', String(e.revisado)); b.setAttribute('aria-label', `${e.revisado ? 'Revisado' : 'Marcar revisado'}: ${e.nombre}`);
  b.disabled = !cerrada || (!e.revisado && e.bloqueos.length > 0);
  if (!cerrada) b.title = 'Primero cierra la semana'; else if (b.disabled) b.title = 'Resuelve sus pendientes primero';
  return b;
 }
 function alternarRevisado(eid) {
  const ya = draft.revisados.includes(eid);
  draft.revisados = ya ? draft.revisados.filter((x) => x !== eid) : [...draft.revisados, eid];
  return cambio(null);
 }
 $('pn-todos').addEventListener('click', () => {
  if (!datos) return;
  for (const e of datos.empleados) if (!e.revisado && !e.bloqueos.length && !draft.revisados.includes(e.id)) draft.revisados.push(e.id);
  return cambio(null);
 });

 // ── Detalle de una persona ───────────────────────────────────────────────
 function abrirDetalle(eid) {
  abierto = eid; cerrarAjuste();
  pintarDetalle();
  if (!$('pn-detalle').open) $('pn-detalle').showModal();
 }
 function pintarDetalle() {
  const e = datos?.empleados.find((x) => x.id === abierto);
  if (!e) { $('pn-detalle').close(); return; }
  const cerrada = datos.cierre.estado === 'cerrada';
  $('pn-det-titulo').textContent = e.nombre;
  $('pn-det-sub').textContent = [`#${e.numero}`, e.sucursal, `Semana del ${textoSemana(semana)}`].filter(Boolean).join(' · ');
  const al = $('pn-det-alertas'); al.replaceChildren();
  if (!cerrada) al.append(el('p', 'Montos preliminares: la semana todavía no está cerrada.', 'pn-alerta ambar'));
  // La pregunta de cada cambio de descanso va en su caja, con sus botones: no se repite como aviso rojo.
  for (const b of e.bloqueos) if (!b.startsWith(PREGUNTA_CAMBIO)) al.append(el('p', b, 'pn-alerta rojo'));
  for (const c of e.cambios_descanso || []) al.append(preguntaCambio(e, c));
  const ul = $('pn-det-lineas'); ul.replaceChildren();
  for (const l of e.lineas) ul.append(linea(e, l));
  $('pn-det-total').textContent = e.sueldo_id ? mxn(e.total_centavos) : '—';
  const r = $('pn-det-revisado');
  r.textContent = e.revisado ? '✓ Revisado' : 'Marcar revisado'; r.className = e.revisado ? 'btn pn-rev hecho' : 'btn';
  r.setAttribute('aria-pressed', String(e.revisado));
  r.disabled = !cerrada || (!e.revisado && e.bloqueos.length > 0);
  r.title = !cerrada ? 'Primero cierra la semana' : r.disabled ? 'Resuelve sus pendientes primero' : '';
  $('pn-det-sueldo').textContent = e.sueldo_id ? 'Cambiar sueldo' : 'Capturar sueldo';
 }
 function linea(e, l) {
  const li = el('li', null, 'pn-linea ' + l.tipo + (l.centavos < 0 ? ' menos' : l.centavos > 0 && l.tipo !== 'sueldo' ? ' mas' : ''));
  const izq = el('div', null, 'pn-linea-txt'); izq.append(el('span', l.texto, 'pn-linea-que'));
  if (l.detalle) izq.append(el('small', l.detalle));
  const acciones = el('div', null, 'pn-linea-acc');
  if (l.fecha && (l.tipo === 'falta' || l.tipo === 'descanso' || l.tipo === 'prima_dominical')) {
   acciones.append(btn('Ver el día', () => { $('pn-detalle').close(); verDia(l.fecha); }, 'pn-enlace'));
  }
  // Un día de un cambio de descanso se decide con la pregunta de arriba, no aquí.
  if (l.confirmar && !l.par) {
   const [si, no] = l.confirmar.tipo === 'falta' ? ['Descontar', 'No descontar'] : ['Pagar doble', 'No pagar doble'];
   for (const [texto, aplicar] of [[si, true], [no, false]]) {
    const b = btn(texto, () => decidir(e.id, l.confirmar, aplicar), 'btn sec pn-decide');
    b.setAttribute('aria-pressed', String(l.decision === aplicar)); if (l.decision === aplicar) b.classList.add('elegido');
    acciones.append(b);
   }
  }
  if (Number.isInteger(l.indice)) acciones.append(btn('Quitar', () => { draft.ajustes.splice(l.indice, 1); cambio(e.id); }, 'pn-enlace peligro'));
  if (acciones.childNodes.length) izq.append(acciones);
  const monto = l.tipo === 'info' ? '' : l.centavos ? (l.centavos < 0 ? `−${mxn(-l.centavos)}` : `${l.tipo === 'sueldo' ? '' : '+'}${mxn(l.centavos)}`) : '—';
  li.append(izq, el('span', monto, 'pn-linea-monto'));
  return li;
 }
 function decidir(eid, c, aplicar) {
  draft.confirmaciones = draft.confirmaciones.filter((x) => !(x.empleado_id === eid && x.tipo === c.tipo && x.fecha === c.fecha));
  draft.confirmaciones.push({ empleado_id: eid, tipo: c.tipo, fecha: c.fecha, aplicar });
  return cambio(eid);
 }
 // «¿Cambió su día de descanso?» (2-dic-2026): una falta y un descanso trabajado de
 // la misma semana que nadie registró en Horarios. Una sola respuesta decide los dos
 // días: «Sí» = ni se descuenta la falta ni se paga doble el descanso.
 function preguntaCambio(e, c) {
  const caja = el('div', null, 'pn-pregunta'); caja.dataset.falta = c.falta; caja.dataset.descanso = c.descanso;
  caja.append(el('strong', PREGUNTA_CAMBIO),
   el('p', `Faltó el ${diaLargo(c.falta)} y trabajó su descanso del ${diaLargo(c.descanso)}. Si lo cambió, la falta no se descuenta y el descanso no se paga doble. Si no, se descuenta la falta y se paga doble el descanso.`));
  const acc = el('div', null, 'pn-linea-acc');
  for (const [texto, si] of [['Sí, lo cambió', true], ['No lo cambió', false]]) {
   const b = btn(texto, () => decidirCambio(e.id, c, si), 'btn sec pn-decide'), elegido = c.respuesta === (si ? 'si' : 'no');
   b.setAttribute('aria-pressed', String(elegido)); if (elegido) b.classList.add('elegido');
   acc.append(b);
  }
  caja.append(acc);
  return caja;
 }
 function decidirCambio(eid, c, si) {
  draft.confirmaciones = draft.confirmaciones.filter((x) => !(x.empleado_id === eid && ((x.tipo === 'falta' && x.fecha === c.falta) || (x.tipo === 'descanso' && x.fecha === c.descanso))));
  draft.confirmaciones.push({ empleado_id: eid, tipo: 'falta', fecha: c.falta, aplicar: !si }, { empleado_id: eid, tipo: 'descanso', fecha: c.descanso, aplicar: !si });
  return cambio(eid);
 }
 $('pn-det-cerrar').addEventListener('click', () => $('pn-detalle').close());
 $('pn-detalle').addEventListener('close', () => { abierto = null; cerrarAjuste(); });
 $('pn-det-revisado').addEventListener('click', () => { if (abierto) alternarRevisado(abierto); });
 $('pn-det-sueldo').addEventListener('click', () => {
  const e = datos?.empleados.find((x) => x.id === abierto); if (!e) return;
  const f = window.XaborFicha;
  if (!f?.cambiarSueldo || !$('dlg-sueldo')) { aviso('Cambia el sueldo desde «Equipo».'); return; }
  $('pn-detalle').close();
  alCerrar('dlg-sueldo');
  f.cambiarSueldo({ id: e.id, nombre: e.nombre }, { desde: semana });
 });

 // «+ Bono / Descuento»
 function lado() {
  const c = $('pn-aj-concepto').value, fijo = CONCEPTOS[c]?.[1];
  return fijo || document.querySelector('input[name="pn-aj-lado"]:checked')?.value || 'bono';
 }
 function pintarAjuste() {
  const otro = $('pn-aj-concepto').value === 'otro';
  $('pn-aj-lado').classList.toggle('oculto', !otro);
  $('pn-aj-acordado-l').classList.toggle('oculto', lado() !== 'descuento');
 }
 function cerrarAjuste() { $('pn-aj-form').classList.add('oculto'); $('pn-aj-abrir').classList.remove('oculto'); $('pn-aj-error').textContent = ''; }
 $('pn-aj-abrir').addEventListener('click', () => {
  $('pn-aj-form').reset(); pintarAjuste(); $('pn-aj-error').textContent = '';
  $('pn-aj-form').classList.remove('oculto'); $('pn-aj-abrir').classList.add('oculto'); $('pn-aj-concepto').focus();
 });
 $('pn-aj-cancelar').addEventListener('click', cerrarAjuste);
 $('pn-aj-form').addEventListener('change', pintarAjuste);
 $('pn-aj-form').addEventListener('input', () => { $('pn-aj-error').textContent = ''; });
 $('pn-aj-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const eid = abierto; if (!eid) return;
  const falla = (t, foco) => { $('pn-aj-error').textContent = t; $(foco)?.focus(); };
  const importe = $('pn-aj-importe').value.trim().replace(/[$,\s]/g, ''), nota = $('pn-aj-nota').value.trim(), tipo = lado();
  if (!IMPORTE.test(importe) || Number(importe) <= 0 || Number(importe) > 1000000) return falla('Escribe un importe en pesos, por ejemplo 200 o 150.50.', 'pn-aj-importe');
  if (!nota) return falla('Escribe una nota para saber de qué es.', 'pn-aj-nota');
  if (tipo === 'descuento' && !$('pn-aj-acordado').checked) return falla('Confirma que el descuento lo acordaste con la persona.', 'pn-aj-acordado');
  const a = { empleado_id: eid, tipo, concepto: $('pn-aj-concepto').value, importe, motivo: nota, ...(tipo === 'descuento' ? { autorizado: true } : {}) };
  draft.ajustes.push(a);
  const r = await cambio(eid);
  if (r && !r.ok) { draft.ajustes = draft.ajustes.filter((x) => x !== a); guardarBorrador(); falla(r.datos?.error || 'No se pudo agregar.', 'pn-aj-importe'); await calcular(); return; }
  cerrarAjuste();
 });

 // ── Cerrar la semana aquí mismo (paso ②) ─────────────────────────────────
 function abrirCierre() {
  if (!datos) return;
  const r = datos, c = r.cierre; cierreClave = crypto.randomUUID();
  const faltas = r.empleados.reduce((n, e) => n + (e.faltas || 0) + (e.faltas_por_confirmar || 0), 0);
  $('pn-cierre-titulo').textContent = c.estado === 'requiere_revision' ? 'Cerrar de nuevo la semana' : 'Cerrar la semana';
  $('pn-cierre-texto').textContent = `Semana del ${textoSemana(semana)} · ${plural(r.empleados.length, 'persona', 'personas')} · ${plural(faltas, 'falta', 'faltas')} sin justificar. Al cerrarla, la prenómina usa la asistencia de este momento; si después cambia algo, la semana vuelve a quedar por revisar.`;
  const ac = r.aceptacion || { confirmaron: 0, total: 0 };
  $('pn-cierre-acept').textContent = ac.total ? `${ac.confirmaron} de ${ac.total} confirmaron sus horas en la tablet. Se cierra igual; si alguien después dice que no está de acuerdo, la semana vuelve a quedar por revisar.` : '';
  $('pn-cierre-motivo').value = 'Revisión semanal completada'; $('pn-cierre-error').textContent = '';
  $('pn-cierre').showModal();
 }
 $('pn-cierre-cancelar').addEventListener('click', () => $('pn-cierre').close());
 $('pn-cierre-form').addEventListener('input', () => { $('pn-cierre-error').textContent = ''; });
 $('pn-cierre-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const b = $('pn-cierre-guardar'); if (b.disabled || !datos) return;
  const r0 = datos, c = r0.cierre, motivo = $('pn-cierre-motivo').value.trim();
  if (!motivo) { $('pn-cierre-error').textContent = 'Escribe una nota.'; $('pn-cierre-motivo').focus(); return; }
  b.disabled = true;
  try {
   const r = await post('/api/personal/checador/cierres', { clave: cierreClave, semana: r0.semana.lunes, accion: 'cerrada', base: c.base, huella: c.huella, motivo, aceptar_sin_respuesta: (c.sin_respuesta || 0) > 0 });
   if (!r.ok) {
    if (r.status === 401 || r.status === 403) { $('pn-cierre').close(); return manejarError(r); }
    const extra = (r.datos?.bloqueos || []).map(textoBloqueo).join(' · ');
    $('pn-cierre-error').textContent = (r.datos?.error || 'No se pudo cerrar la semana.') + (extra ? ` ${extra}.` : '');
    return;
   }
   $('pn-cierre').close();
   aviso(r.datos?.reporte?.cierre?.estado === 'requiere_revision' ? 'La semana cambió mientras la cerrabas: vuelve a revisarla.' : 'Semana cerrada');
   await calcular();
  } finally { b.disabled = false; }
 });

 // ── Sueldos (la captura de la Fase 5, en la semana que se revisa) ───────
 function alCerrar(id) {
  const d = $(id); if (!d) return;
  d.addEventListener('close', () => { if (PESTANA === 'prenomina') calcular(); }, { once: true });
 }
 function capturarSueldos() {
  const f = window.XaborFicha;
  if (!f?.capturarSueldos || !$('dlg-sueldos')) { aviso('Captura los sueldos desde «Equipo».'); return; }
  alCerrar('dlg-sueldos');
  f.capturarSueldos({ desde: semana });
 }

 // ── Guardar y descargar (paso ④) ─────────────────────────────────────────
 const FORMATOS = { pdf: 'recibos-prenomina.pdf', xlsx: 'prenomina.xlsx', csv: 'prenomina.csv' };
 async function descargarId(id, formato) {
  const r = await fetch(`/api/personal/prenomina/${encodeURIComponent(id)}.${formato}`, { credentials: 'same-origin' });
  if (!r.ok) { $('pn-error').textContent = 'No se pudo descargar. Inténtalo de nuevo.'; return false; }
  await guardarDescarga(r, FORMATOS[formato]);
  return true;
 }
 async function guardarYDescargar(formato) {
  if (!datos || datos.bloqueos.length) return;
  const motivo = $('pn-motivo').value.trim();
  if (!motivo) { $('pn-error').textContent = 'Escribe una nota para esta versión.'; $('pn-motivo').focus(); return; }
  const botones = ['pn-pdf', 'pn-xlsx', 'pn-csv'].map($); botones.forEach((b) => { b.disabled = true; });
  try {
   // Mientras no cambie nada, todas las descargas son de la misma versión (no se guarda otra).
   const firma = firmaActual();
   if (guardada?.firma !== firma) {
    const r0 = datos;
    const r = await post('/api/personal/prenomina', { semana: r0.semana.lunes, base: r0.base, huella: r0.huella, ...structuredClone(draft), clave, motivo });
    if (!r.ok) { if (r.datos?.codigo === 'OPERACION_CAMBIO') claveFirma = null; error(r); return; }
    guardada = { id: r.datos.id, firma };
   }
   $('pn-error').textContent = '';
   await descargarId(guardada.id, formato);
  } finally {
   // La versión nueva aparece en «Versiones guardadas»; si no se pudo consultar, los botones vuelven.
   const r = await calcular();
   if (!r?.ok && datos) pintar(datos);
  }
 }
 $('pn-pdf').addEventListener('click', () => guardarYDescargar('pdf'));
 $('pn-xlsx').addEventListener('click', () => guardarYDescargar('xlsx'));
 $('pn-csv').addEventListener('click', () => guardarYDescargar('csv'));
 $('pn-motivo').addEventListener('input', () => { if (datos) pasos(datos); });

 function pintarHistorial(r) {
  const h = $('pn-historial'); h.replaceChildren();
  $('pn-versiones').classList.toggle('oculto', !r.historial.length);
  $('pn-versiones').querySelector('summary').textContent = `Versiones guardadas (${r.historial.length})`;
  for (const v of r.historial) {
   const d = el('div', null, 'fila');
   const info = el('div', null, 'info');
   info.append(el('span', `Versión ${v.id} · ${v.estado === 'vigente' ? 'Preparada' : 'Requiere revisión'}`, 'que'), el('span', `${v.autor} · ${fechaHoraLocal(v.created_at)} · ${v.motivo}`, 'det'));
   d.append(info, btn('PDF', () => descargarId(v.id, 'pdf')), btn('Excel', () => descargarId(v.id, 'xlsx')), btn('CSV', () => descargarId(v.id, 'csv')));
   h.append(d);
  }
 }

 // ── Cálculo ──────────────────────────────────────────────────────────────
 const CODIGOS_BORRADOR = ['AJUSTES_INVALIDOS', 'REVISION_INVALIDA', 'CONFIRMACIONES_INVALIDAS', 'IMPORTE_INVALIDO', 'MOTIVO_INVALIDO', 'DESCUENTO_SIN_AUTORIZACION'];
 async function calcular() {
  const n = ++carga, s = semana;
  $('pn-error').textContent = '';
  const r = await post('/api/personal/prenomina/vista', { semana: s, ...structuredClone(draft) });
  if (n !== carga) return r;
  if (!r.ok) {
   // Un borrador viejo de este equipo (otro negocio, otra versión) no debe trabar la pantalla.
   if (deAlmacen && CODIGOS_BORRADOR.includes(r.datos?.codigo)) { deAlmacen = false; draft = vacio(); borrarBorrador(s); return calcular(); }
   if (!datos) { $('pn-filas').replaceChildren(); $('pn-pasos').replaceChildren(); $('pn-explica').textContent = ''; }
   error(r);
   return r;
  }
  deAlmacen = false;
  // Si cambió la fuente (una checada, un sueldo, el cierre), lo revisado se vuelve a revisar.
  if (fuenteHuella && fuenteHuella !== r.datos.huella && draft.revisados.length) {
   fuenteHuella = r.datos.huella; draft.revisados = []; guardarBorrador(); return calcular();
  }
  fuenteHuella = r.datos.huella;
  const foco = document.activeElement?.closest?.('tr')?.dataset?.empleado;
  pintar(r.datos);
  if (foco) $('pn-filas').querySelector(`tr[data-empleado="${CSS.escape(foco)}"] .pn-rev`)?.focus();
  return r;
 }

 function irASemana(s) {
  semana = s; datos = null; fuenteHuella = null; guardada = null; abierto = null;
  const guardado = leerBorrador(s); draft = guardado || vacio(); deAlmacen = !!guardado;
  $('pn-semana').textContent = textoSemana(s);
  $('pn-siguiente').disabled = s >= lunesLocal(hoyLocal());
  for (const id of ['pn-filas', 'pn-pasos', 'pn-vacio', 'pn-aceptacion', 'pn-historial']) $(id).replaceChildren();
  $('pn-explica').textContent = 'Cargando…'; $('pn-total').textContent = ''; $('pn-total-sub').textContent = '';
  return calcular();
 }
 $('pn-anterior').addEventListener('click', () => irASemana(sumarDiasLocal(semana, -7)));
 $('pn-siguiente').addEventListener('click', () => { const s = sumarDiasLocal(semana, 7); if (s <= lunesLocal(hoyLocal())) irASemana(s); });
 async function abrir() {
  if (!semana) return irASemana(sumarDiasLocal(lunesLocal(hoyLocal()), -7));
  return calcular();
 }
 $('tab-prenomina').onclick = () => mostrarPestana('prenomina');
 window.XaborPrenomina = { abrir, irASemana };
})();
