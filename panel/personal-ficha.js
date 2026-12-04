// Fase 5 del rediseño de Personal (30-nov-2026): ficha del empleado y sueldos.
//   · La tarjeta de Equipo solo dice nombre, puesto, estado de hoy y «⋯».
//   · Tocar el nombre abre la ficha: Datos · Sueldo · Horario · Asistencias
//     del mes · Permisos · «Ver historial de cambios» (colapsado al final).
//   · El sueldo semanal vive en la ficha, con historial y «¿Desde cuándo
//     aplica?»; la tarifa por hora se calcula sola (personal-tarifa.js) salvo
//     que se use otra.
//   · «Capturar sueldos»: todo el equipo en una tabla, en un solo paso.
// Los sueldos no se editan ni se borran: cada cambio es una versión nueva
// (xecador_sueldos, migración 171), con quién, cuándo y por qué.
import { pesos, decimal, leerImporte, lunesDe, sueldoVigente, tarifaDelSueldo, nombreDelMes, mesVecino, semanasDelMes, asistenciaDelMes } from './personal-ficha-modelo.js?v=177f7';
import { estadoDeHoy } from './personal-hoy-modelo.js?v=175f5';

const $ = (id) => document.getElementById(id);
const el = (tag, valor = '', clase = '') => { const x = document.createElement(tag); if (valor) x.textContent = valor; if (clase) x.className = clase; return x; };
const boton = (texto, clase, fn) => { const b = el('button', texto, clase); b.type = 'button'; b.addEventListener('click', fn); return b; };
const SUELDOS = '/api/personal/sueldos';
const CATEGORIA = { permiso: 'Permiso', vacaciones: 'Vacaciones', incapacidad: 'Incapacidad', otro: 'Ausencia justificada' };
const ESTADO_AUSENCIA = { pendiente: 'Por aprobar', aprobada: 'Aprobada', rechazada: 'Rechazada', cancelada: 'Cancelada' };
const hora = (hhmm) => String(hhmm || '').replace(/^0(\d)/, '$1');
const nuevaClave = () => (crypto.randomUUID ? crypto.randomUUID() : nuevaClaveAlta());
const sesionCaida = (r) => r.status === 401 || String(r.datos?.codigo || '').startsWith('modulo_');
// Staff con el permiso «Personal» (personal.html le pone body.sin-admin): sin sueldos.
const esAdmin = () => !document.body.classList.contains('sin-admin');

document.body.insertAdjacentHTML('beforeend', `
<div class="emp-menu" id="emp-menu" role="menu" hidden></div>
<dialog id="dlg-ficha" class="ficha" aria-labelledby="fi-titulo">
 <div class="fi-cabeza"><div><h2 id="fi-titulo"></h2><p class="fi-sub" id="fi-sub"></p><p class="fi-hoy" id="fi-hoy"></p></div>
  <button class="btn sec" type="button" id="fi-cerrar">Cerrar</button></div>
 <section class="fi-sec" id="fi-datos" aria-labelledby="fi-datos-t"><div class="fi-cab"><h3 id="fi-datos-t">Datos</h3></div><dl class="fi-dl" id="fi-datos-lista"></dl><div id="fi-datos-avisos"></div></section>
 <section class="fi-sec" id="fi-sueldo" aria-labelledby="fi-sueldo-t"><div class="fi-cab"><h3 id="fi-sueldo-t">Sueldo</h3></div><div id="fi-sueldo-cuerpo"></div></section>
 <section class="fi-sec" id="fi-horario" aria-labelledby="fi-horario-t"><div class="fi-cab"><h3 id="fi-horario-t">Horario</h3></div><div id="fi-horario-cuerpo"></div></section>
 <section class="fi-sec" id="fi-asistencia" aria-labelledby="fi-asistencia-t"><div class="fi-cab"><h3 id="fi-asistencia-t">Asistencias del mes</h3>
   <div class="semana-nav"><button class="btn sec" type="button" id="fi-mes-ant" aria-label="Mes anterior">‹</button><span id="fi-mes"></span><button class="btn sec" type="button" id="fi-mes-sig" aria-label="Mes siguiente">›</button></div></div>
  <p class="fi-totales" id="fi-mes-totales" aria-live="polite"></p>
  <div class="fi-cal" id="fi-cal" role="grid" aria-label="Asistencia de cada día del mes"></div>
  <p class="fi-leyenda"><span><i class="as-muestra as-v-asistio"></i> Asistió</span><span><i class="as-muestra as-v-tarde"></i> Tarde</span><span><i class="as-muestra as-v-falto"></i> Faltó</span><span><i class="as-muestra as-v-permiso"></i> Permiso o vacaciones</span><span><i class="as-muestra as-v-descanso"></i> Descanso</span></p>
  <p class="error-linea" id="fi-mes-error" role="alert"></p></section>
 <section class="fi-sec" id="fi-permisos" aria-labelledby="fi-permisos-t"><div class="fi-cab"><h3 id="fi-permisos-t">Permisos</h3></div><div id="fi-permisos-cuerpo"></div></section>
 <details class="fi-sec fi-historial" id="fi-historial"><summary>Ver historial de cambios</summary><p class="pista" id="fi-hist-estado"></p><ul class="hist" id="fi-hist-lista"></ul></details>
</dialog>
<dialog id="dlg-sueldo" aria-labelledby="su-titulo">
 <form id="su-form" novalidate>
  <h2 id="su-titulo">Cambiar sueldo</h2>
  <p class="pista" id="su-actual"></p>
  <label for="su-semanal">Sueldo semanal (MXN) *</label>
  <input id="su-semanal" inputmode="decimal" autocomplete="off" placeholder="Ej. 2,500.00">
  <label for="su-desde">¿Desde cuándo aplica? *</label>
  <input id="su-desde" type="date" min="2000-01-03" max="2100-12-24">
  <p class="pista" id="su-desde-texto"></p>
  <fieldset class="su-tarifa"><legend>Tarifa por hora (para las horas extra)</legend>
   <label class="chk"><input type="radio" name="su-modo" value="auto" id="su-auto"> <span id="su-auto-texto"></span></label>
   <p class="pista" id="su-auto-detalle"></p>
   <label class="chk"><input type="radio" name="su-modo" value="otra" id="su-otra"> Usar otra tarifa</label>
   <input id="su-hora" class="oculto" inputmode="decimal" autocomplete="off" placeholder="Ej. 60.00" aria-label="Otra tarifa por hora (MXN)">
  </fieldset>
  <label for="su-motivo">Motivo del cambio *</label>
  <textarea id="su-motivo" maxlength="300" placeholder="Ej. Aumento acordado"></textarea>
  <p class="pista">El sueldo anterior se conserva en el historial. Si eliges una semana que ya tiene prenómina, habrá que revisarla de nuevo.</p>
  <div class="error" id="su-error" role="alert"></div>
  <div class="acciones"><button class="btn sec" type="button" id="su-cancelar">Cancelar</button><button class="btn" type="submit" id="su-guardar">Guardar sueldo</button></div>
 </form>
</dialog>
<dialog id="dlg-sueldos" class="ancho" aria-labelledby="ss-titulo">
 <form id="ss-form" novalidate>
  <h2 id="ss-titulo">Capturar sueldos</h2>
  <p class="pista">Escribe el sueldo semanal de cada persona y guarda todo de una vez. Lo que dejes igual no se toca; el sueldo anterior queda en el historial.</p>
  <div class="ss-comun">
   <label>¿Desde cuándo aplica? *<input id="ss-desde" type="date" min="2000-01-03" max="2100-12-24"></label>
   <label>Motivo *<input id="ss-motivo" maxlength="300" autocomplete="off"></label>
  </div>
  <p class="pista" id="ss-desde-texto"></p>
  <p class="ss-cuenta" id="ss-cuenta" aria-live="polite"></p>
  <div class="ss-marco"><table class="ss-tabla"><thead><tr><th scope="col">Nombre</th><th scope="col" class="ss-col-puesto">Puesto</th><th scope="col">Sueldo semanal</th></tr></thead><tbody id="ss-filas"></tbody></table></div>
  <div class="error" id="ss-error" role="alert"></div>
  <div class="acciones"><button class="btn sec" type="button" id="ss-cancelar">Cerrar</button><button class="btn" type="submit" id="ss-guardar">Guardar sueldos</button></div>
 </form>
</dialog>`);

// ── Estado de hoy en cada tarjeta ──────────────────────────────────────────
let reporteHoy = null, reporteHoyAt = 0, turnoHoy = 0;
async function estadosDeHoy() {
  if (PESTANA !== 'empleados') return;
  if (!reporteHoy || Date.now() - reporteHoyAt > 60000) {
    const mio = ++turnoHoy;
    const r = await api(`${CH}/horas?semana=${encodeURIComponent(lunesDe(hoyLocal()))}`);
    if (mio !== turnoHoy || !r.ok) return;
    reporteHoy = r.datos; reporteHoyAt = Date.now();
  }
  for (const card of document.querySelectorAll('#lista .emp')) pintarEstado(card.querySelector('.estado-hoy'), card.dataset.id);
}
function estadoDe(id) {
  const d = (reporteHoy?.empleados || []).find((x) => x.id === id)?.dias?.find((x) => x.fecha === hoyLocal());
  return estadoDeHoy(d, horaLocal);
}
function pintarEstado(slot, id) {
  if (!slot || slot.dataset.fijo) return;
  const est = estadoDe(id);
  slot.replaceChildren();
  slot.className = 'estado-hoy' + (est ? ` hoy-${est.tipo}` : '');
  if (est) slot.append(el('span', est.icono, 'hoy-icono'), document.createTextNode(' ' + est.texto));
}

// ── Menú «⋯» ───────────────────────────────────────────────────────────────
const menu = $('emp-menu');
let menuBoton = null, menuId = null, menuEmpleado = null;
function abrirMenu(e, b, foco = 'primero') {
  if (menuBoton === b && !menu.hidden) return cerrarMenu();
  cerrarMenu(false);
  menuBoton = b; menuId = e.id; menuEmpleado = e;
  menu.replaceChildren();
  // Cada opción actúa sobre los datos vigentes de la persona (menuEmpleado), que
  // se actualizan si la lista se recarga con el menú abierto.
  const item = (texto, accion, fn, clase = '') => {
    const x = boton(texto, 'emp-menu-item' + (clase ? ' ' + clase : ''), () => { cerrarMenu(false); fn(e); });
    x.setAttribute('role', 'menuitem'); x.dataset.accion = accion; menu.append(x);
  };
  if (e.estatus === 'activo') {
    item('Editar datos', 'editar', abrirEmpleado);
    if (esAdmin()) item('Cambiar sueldo', 'sueldo', cambiarSueldo);
    item('Cambiar horario', 'jornada', abrirJornada);
    item(e.tiene_pin ? 'Restablecer PIN' : 'Dar PIN', 'pin', abrirPin);
    // PIN + cara (migración 134): consentimiento y registro, solo el administrador.
    if (esAdmin() && window.XaborCara?.disponible()) item(e.cara ? 'Cara (registrada)' : 'Registrar cara', 'cara', window.XaborCara.abrir);
    const sep = el('div', '', 'emp-menu-sep'); sep.setAttribute('role', 'separator'); menu.append(sep);
    item('Dar de baja', 'baja', abrirBaja, 'peligro');
  } else {
    item('Reactivar', 'reactivar', abrirReactivar);
    item('Ver historial de cambios', 'historial', abrirHistorial);
  }
  menu.hidden = false;
  b.setAttribute('aria-expanded', 'true');
  colocarMenu();
  if (foco) (menu.querySelector(foco === 'primero' ? 'button' : `[data-accion="${foco}"]`) || menu.querySelector('button'))?.focus();
}
function colocarMenu() {
  if (!menuBoton || menu.hidden) return;
  const r = menuBoton.getBoundingClientRect(), w = menu.offsetWidth, h = menu.offsetHeight;
  const abajo = r.bottom + 4 + h <= innerHeight - 8 || r.top - 4 - h < 8;
  const top = abajo ? r.bottom + 4 : r.top - 4 - h;
  menu.style.top = `${Math.max(8, Math.min(top, innerHeight - h - 8))}px`;
  menu.style.left = `${Math.max(8, Math.min(r.right - w, innerWidth - w - 8))}px`;
}
// Al desplazar, el menú sigue a su «⋯» y se cierra solo si el botón sale de la pantalla.
// (Cerrarlo con cualquier desplazamiento lo cerraba al abrirlo: tocar un «⋯» a medio
// asomar desplaza la página para mostrarlo, y ese evento llega después del toque.)
function alDesplazar() {
  if (!menuBoton || menu.hidden) return;
  const r = menuBoton.getBoundingClientRect();
  if (!menuBoton.isConnected || r.bottom < 0 || r.top > innerHeight) cerrarMenu(false);
  else colocarMenu();
}
function cerrarMenu(enfocar = true) {
  if (menu.hidden) return;
  menu.hidden = true;
  menuBoton?.setAttribute('aria-expanded', 'false');
  if (enfocar) menuBoton?.focus();
  menuBoton = null; menuId = null; menuEmpleado = null;
}
document.addEventListener('pointerdown', (ev) => { if (!menu.hidden && !menu.contains(ev.target) && ev.target !== menuBoton) cerrarMenu(false); });
addEventListener('resize', () => cerrarMenu(false));
addEventListener('scroll', alDesplazar, true);
menu.addEventListener('keydown', (ev) => {
  const items = [...menu.querySelectorAll('button')], i = items.indexOf(document.activeElement);
  if (ev.key === 'Escape') { ev.preventDefault(); cerrarMenu(); }
  else if (ev.key === 'ArrowDown') { ev.preventDefault(); items[(i + 1) % items.length].focus(); }
  else if (ev.key === 'ArrowUp') { ev.preventDefault(); items[(i - 1 + items.length) % items.length].focus(); }
  else if (ev.key === 'Tab') cerrarMenu(false);
});

// ── La ficha ───────────────────────────────────────────────────────────────
let FICHA = null;   // { e, turno, mes, reportes: Map<lunes, reporte>, sueldos, horario }
let turnoFicha = 0;
const fichaAbierta = () => $('dlg-ficha').open && FICHA;

function abrirFicha(e) {
  cerrarMenu(false);
  FICHA = { e, turno: ++turnoFicha, mes: hoyLocal().slice(0, 7), reportes: new Map(), sueldos: null, horario: null, historial: false };
  $('fi-historial').open = false;
  $('fi-hist-lista').replaceChildren(); $('fi-hist-estado').textContent = '';
  pintarCabeza(); pintarDatos();
  $('fi-sueldo-cuerpo').replaceChildren(el('p', 'Cargando…', 'pista-bloque'));
  $('fi-horario-cuerpo').replaceChildren(el('p', 'Cargando…', 'pista-bloque'));
  $('fi-permisos-cuerpo').replaceChildren(el('p', 'Cargando…', 'pista-bloque'));
  if (!$('dlg-ficha').open) $('dlg-ficha').showModal();
  $('dlg-ficha').scrollTop = 0;
  cargarSueldoYHorario(); cargarMes(); cargarPermisos();
}
$('fi-cerrar').addEventListener('click', () => $('dlg-ficha').close());
// El evento «close» llega después: si para entonces ya se abrió otra ficha (cerrar y
// tocar a otra persona en seguida), no se borra la nueva.
$('dlg-ficha').addEventListener('close', () => { if ($('dlg-ficha').open) return; turnoFicha++; FICHA = null; });

function pintarCabeza() {
  const e = FICHA.e;
  $('fi-titulo').textContent = e.nombre;
  $('fi-sub').textContent = [`#${e.numero_empleado}`, e.puesto || 'Sin puesto', (SUCURSALES?.length || 0) > 1 ? e.sucursal_nombre : null].filter(Boolean).join(' · ');
  const hoy = $('fi-hoy'); hoy.replaceChildren();
  if (e.estatus === 'baja') { hoy.textContent = 'Dado de baja' + (e.baja_fecha ? ` desde el ${fechaCorta(e.baja_fecha)}` : ''); hoy.className = 'fi-hoy baja'; return; }
  const est = estadoDe(e.id);
  hoy.className = 'fi-hoy' + (est ? ` hoy-${est.tipo}` : '');
  if (est) hoy.append(el('span', est.icono, 'hoy-icono'), document.createTextNode(` Hoy: ${est.texto}${est.detalle ? ' · ' + est.detalle : ''}`));
}

function fila(dl, etiqueta, valor) {
  dl.append(el('dt', etiqueta));
  const dd = el('dd');
  if (valor instanceof Node) dd.append(valor); else dd.textContent = valor;
  dl.append(dd);
}
function cabeceraCon(seccion, ...botones) {
  const cab = $(seccion).querySelector('.fi-cab');
  cab.querySelectorAll('.fi-acc').forEach((x) => x.remove());
  for (const b of botones) { b.classList.add('fi-acc'); cab.append(b); }
}
function pintarDatos() {
  const e = FICHA.e, dl = $('fi-datos-lista'), avisos = $('fi-datos-avisos');
  dl.replaceChildren(); avisos.replaceChildren();
  fila(dl, 'Número', `#${e.numero_empleado}`);
  fila(dl, 'Puesto', e.puesto || 'Sin puesto');
  if (e.telefono) { const a = el('a', e.telefono); a.href = 'tel:' + String(e.telefono).replace(/[^\d+]/g, ''); fila(dl, 'Teléfono', a); } else fila(dl, 'Teléfono', '—');
  fila(dl, 'Fecha de ingreso', e.fecha_ingreso ? fechaCorta(e.fecha_ingreso) : 'Sin capturar');
  if (e.sucursal_nombre) fila(dl, 'Sucursal', e.sucursal_nombre + (e.puede_checar_otras_sucursales ? ' (puede checar en otras)' : ''));
  fila(dl, 'NSS', e.nss || 'Sin capturar');
  fila(dl, 'PIN de checado', e.tiene_pin ? 'Asignado' : 'Sin PIN');
  if (esAdmin() && window.XaborCara?.disponible()) fila(dl, 'Cara para checar', e.cara ? 'Registrada' : 'Sin registrar');
  if (e.estatus === 'baja') {
    const baja = [e.baja_tipo ? TIPO_BAJA[e.baja_tipo] || e.baja_tipo : null, e.baja_fecha ? 'desde ' + fechaCorta(e.baja_fecha) : null].filter(Boolean).join(', ');
    fila(dl, 'Baja', baja || 'Sí');
    if (e.baja_motivo) fila(dl, 'Motivo', e.baja_motivo);
    cabeceraCon('fi-datos', boton('Reactivar', 'btn sec', () => abrirReactivar(e)));
    return;
  }
  if (e.faltantes?.length) avisos.append(el('p', `Expediente incompleto: falta ${enLista(e.faltantes)}.`, 'fi-aviso'));
  if (e.pin_en_pausa_hasta) avisos.append(el('p', `PIN en pausa hasta las ${horaLocal(e.pin_en_pausa_hasta)} por intentos fallidos. Restablecer el PIN la quita.`, 'fi-aviso rojo'));
  cabeceraCon('fi-datos', boton('Editar datos', 'btn sec', () => abrirEmpleado(e)));
}

async function cargarSueldoYHorario() {
  const f = FICHA, mio = f.turno, id = encodeURIComponent(f.e.id);
  // El sueldo es del administrador: a la encargada (permiso «Personal») ni se
  // le pide (daría 403) ni se le muestra la sección.
  const admin = esAdmin();
  $('fi-sueldo').classList.toggle('oculto', !admin);
  const [s, j] = await Promise.all([admin ? api(`${SUELDOS}/${id}`) : null, api(`/api/personal/empleados/${id}/jornada`)]);
  if (!fichaAbierta() || FICHA.turno !== mio) return;
  if ((s && sesionCaida(s)) || sesionCaida(j)) { $('dlg-ficha').close(); return manejarError(s && sesionCaida(s) ? s : j); }
  f.sueldos = s?.ok ? s.datos : null; f.horario = j.ok ? j.datos : null;
  if (s) pintarSueldo(s.ok ? null : textoDeError(s, 'consultar el sueldo'));
  pintarHorario(j.ok ? null : textoDeError(j, 'consultar el horario'));
}

function pintarSueldo(error) {
  const f = FICHA, cuerpo = $('fi-sueldo-cuerpo'), activo = f.e.estatus === 'activo';
  cuerpo.replaceChildren();
  cabeceraCon('fi-sueldo', ...(activo && !error ? [boton(f.sueldos?.historial?.length ? 'Cambiar sueldo' : 'Capturar sueldo', 'btn sec', () => cambiarSueldo(f.e))] : []));
  if (error) { cuerpo.append(el('p', error, 'error-linea')); return; }
  const lunes = lunesDe(hoyLocal());
  const { actual, proximo } = sueldoVigente(f.sueldos.historial, lunes);
  if (!actual && !proximo) {
    cuerpo.append(el('p', 'Sin sueldo capturado.', 'fi-grande vacio'), el('p', 'Sin sueldo, la prenómina no puede calcular su semana.', 'pista-bloque'));
  } else {
    const base = actual || proximo;
    const grande = el('p', pesos(base.semanal_centavos), 'fi-grande'); grande.append(el('small', ' por semana'));
    cuerpo.append(grande, el('p', `${actual ? 'Desde' : 'Empieza'} el lunes ${fechaCorta(base.semana_desde)}`, 'pista-bloque'));
    if (actual && proximo) cuerpo.append(el('p', `Cambia a ${pesos(proximo.semanal_centavos)} desde el lunes ${fechaCorta(proximo.semana_desde)}`, 'fi-aviso'));
    const t = tarifaDelSueldo(base, f.horario?.vigente);
    const tarifa = el('p', '', `fi-tarifa ${t.tipo}`); tarifa.append(el('b', t.texto)); if (t.detalle) tarifa.append(el('small', t.detalle));
    cuerpo.append(tarifa);
  }
  if (f.sueldos.historial.length) {
    const det = el('details', '', 'fi-sueldos');
    det.append(el('summary', `Historial de sueldos (${f.sueldos.historial.length})`));
    const ul = el('ul', '', 'hist');
    for (const s of f.sueldos.historial) {
      const li = el('li');
      const cab = el('div', '', 'cab');
      cab.append(el('span', `${pesos(s.semanal_centavos)} por semana`, 'tipo'), el('span', `desde el lunes ${fechaCorta(s.semana_desde)}`, 'cuando'));
      li.append(cab, el('div', `${s.hora_centavos ? `Tarifa acordada: ${pesos(s.hora_centavos)}/h` : 'Tarifa calculada automáticamente'} · ${s.motivo}`, 'det'),
        el('div', `${s.autor || 'Administrador'} · ${fechaHoraLocal(s.created_at)}`, 'quien'));
      ul.append(li);
    }
    det.append(ul); cuerpo.append(det);
  }
}

function pintarHorario(error) {
  const f = FICHA, cuerpo = $('fi-horario-cuerpo'), activo = f.e.estatus === 'activo';
  cuerpo.replaceChildren();
  cabeceraCon('fi-horario', ...(activo && !error ? [boton('Cambiar horario', 'btn sec', () => abrirJornada(f.e))] : []));
  if (error) { cuerpo.append(el('p', error, 'error-linea')); return; }
  const v = f.horario?.vigente;
  if (!v) { cuerpo.append(el('p', 'Sin horario base.', 'fi-grande vacio'), el('p', 'Sin horario no se sabe cuándo le toca trabajar ni se calcula su tarifa por hora.', 'pista-bloque')); return; }
  const porDia = new Map((v.dias || []).map((d) => [Number(d.dia), d]));
  const ul = el('ul', '', 'fi-semana');
  DIAS.forEach((nombre, i) => {
    const d = porDia.get(i + 1), li = el('li', '', d ? '' : 'descanso');
    li.append(el('span', nombre), el('b', d ? `${hora(d.entrada)} a ${hora(d.salida)}` : 'Descanso'));
    ul.append(li);
  });
  const hoy = hoyLocal();
  cuerpo.append(ul, el('p', `${TIPO_JORNADA[v.tipo] || v.tipo} · ${v.vigente_desde > hoy ? 'empieza' : 'aplica desde'} el ${fechaCorta(v.vigente_desde)}`, 'pista-bloque'));
  if (f.e.usa_calendario) cuerpo.append(el('p', 'Además tiene turnos por fecha en Horarios: esos días mandan sobre el horario base.', 'pista-bloque'));
}

// Asistencias del mes: los reportes de horas de las semanas que tocan el mes.
async function cargarMes() {
  const f = FICHA, mio = f.turno, mes = f.mes;
  $('fi-mes').textContent = nombreDelMes(mes);
  $('fi-mes-sig').disabled = mes >= hoyLocal().slice(0, 7);
  $('fi-mes-error').textContent = '';
  $('fi-mes-totales').textContent = 'Cargando…';
  const faltan = semanasDelMes(mes).filter((l) => !f.reportes.has(l));
  const rs = await Promise.all(faltan.map((l) => api(`${CH}/horas?semana=${encodeURIComponent(l)}`)));
  if (!fichaAbierta() || FICHA.turno !== mio || FICHA.mes !== mes) return;
  const malo = rs.find((r) => !r.ok);
  if (malo) {
    if (sesionCaida(malo)) { $('dlg-ficha').close(); return manejarError(malo); }
    $('fi-mes-totales').textContent = ''; $('fi-cal').replaceChildren();
    $('fi-mes-error').textContent = textoDeError(malo, 'cargar la asistencia del mes');
    return;
  }
  faltan.forEach((l, i) => f.reportes.set(l, rs[i].datos));
  const r = asistenciaDelMes(semanasDelMes(mes).map((l) => f.reportes.get(l)), f.e.id, mes, hoyLocal());
  $('fi-mes-totales').textContent = r.texto;
  const cal = $('fi-cal'); cal.replaceChildren();
  for (const n of ['L', 'M', 'M', 'J', 'V', 'S', 'D']) cal.append(el('span', n, 'fi-cal-dia'));
  for (const c of r.casillas) {
    if (!c) { cal.append(el('span', '', 'fi-cal-vacia')); continue; }
    const x = el('div', '', `fi-cal-celda as-v-${c.vista || 'nada'}${c.revisar ? ' as-revisar' : ''}`);
    x.dataset.fecha = c.fecha; x.title = `${fechaCorta(c.fecha)}: ${c.titulo}`;
    x.setAttribute('aria-label', `${fechaCorta(c.fecha)}: ${c.palabra || c.titulo}`);
    x.append(el('b', String(c.numero)), el('small', c.corta));
    cal.append(x);
  }
}
$('fi-mes-ant').addEventListener('click', () => { if (FICHA) { FICHA.mes = mesVecino(FICHA.mes, -1); cargarMes(); } });
$('fi-mes-sig').addEventListener('click', () => { if (FICHA) { FICHA.mes = mesVecino(FICHA.mes, 1); cargarMes(); } });

async function cargarPermisos() {
  const f = FICHA, mio = f.turno, anio = hoyLocal().slice(0, 4);
  const [a, v] = await Promise.all([
    api('/api/personal/ausencias?' + new URLSearchParams({ estado: 'todas', empleado_id: f.e.id })),
    api('/api/personal/vacaciones/saldo?' + new URLSearchParams({ empleado_id: f.e.id, anio })),
  ]);
  if (!fichaAbierta() || FICHA.turno !== mio) return;
  if (sesionCaida(a)) { $('dlg-ficha').close(); return manejarError(a); }
  const cuerpo = $('fi-permisos-cuerpo'); cuerpo.replaceChildren();
  if (v.ok) cuerpo.append(el('p', `Vacaciones ${anio}: ${v.datos.disponibles} ${v.datos.disponibles === 1 ? 'día disponible' : 'días disponibles'} · ${v.datos.reservados} aprobados`, 'fi-tarifa'));
  if (!a.ok) { cuerpo.append(el('p', textoDeError(a, 'consultar los permisos'), 'error-linea')); return; }
  const lista = a.datos.solicitudes || [];
  if (!lista.length) cuerpo.append(el('p', 'Sin permisos, vacaciones ni incapacidades registrados.', 'pista-bloque'));
  const ul = el('ul', '', 'fi-permisos');
  for (const s of lista.slice(0, 8)) {
    const li = el('li', '', `au-${s.estado}`);
    const rango = s.desde === s.hasta ? fechaCorta(s.desde) : `${fechaCorta(s.desde)} – ${fechaCorta(s.hasta)}`;
    li.append(el('b', `${CATEGORIA[s.categoria] || CATEGORIA.otro} · ${rango}`), el('span', ESTADO_AUSENCIA[s.estado] || s.estado, 'etq'));
    if (s.motivo) li.append(el('small', s.motivo));
    ul.append(li);
  }
  if (lista.length) cuerpo.append(ul);
  if (lista.length > 8) cuerpo.append(el('p', `Y ${lista.length - 8} más en «Permisos y vacaciones».`, 'pista-bloque'));
  // Incapacidad del IMSS (1-dic-2026): se registra desde aquí sin cerrar la ficha; al guardar se recarga esta sección.
  const persona = f.e;
  const incap = persona.estatus !== 'activo' || !window.XaborPersonalOperacion?.registrarIncapacidad ? [] : [boton('Registrar incapacidad', 'btn sec', () =>
    window.XaborPersonalOperacion.registrarIncapacidad(persona.id, { alGuardar: () => { if (fichaAbierta() && FICHA.e.id === persona.id) cargarPermisos(); } }))];
  cabeceraCon('fi-permisos', ...incap, boton('Ir a Permisos y vacaciones', 'btn sec', () => { $('dlg-ficha').close(); mostrarPestana('ausencias'); }));
}

// «Ver historial de cambios»: la bitácora de siempre, solo al abrirla.
// Cada consulta lleva su turno: una respuesta de antes (de otra ficha o de
// antes de que la lista se recargara) no se pinta, ni dos veces.
let turnoHist = 0;
async function cargarHistorial() {
  const f = FICHA;
  if (!f) return;
  f.historial = true;
  const mio = ++turnoHist;
  $('fi-hist-lista').replaceChildren();
  $('fi-hist-estado').textContent = 'Cargando…';
  const r = await api('/api/personal/empleados/' + encodeURIComponent(f.e.id) + '/historial');
  if (!fichaAbierta() || FICHA !== f || mio !== turnoHist) return;
  if (!r.ok) { f.historial = false; if (sesionCaida(r)) { $('dlg-ficha').close(); return manejarError(r); } $('fi-hist-estado').textContent = textoDeError(r, 'cargar el historial'); return; }
  const eventos = r.datos.eventos || [];
  $('fi-hist-estado').textContent = eventos.length ? '' : 'Sin eventos registrados.';
  for (const ev of eventos) $('fi-hist-lista').append(eventoEnLista(ev));
}
$('fi-historial').addEventListener('toggle', () => { if ($('fi-historial').open && FICHA && !FICHA.historial) cargarHistorial(); });

// Después de editar, dar PIN, cambiar horario o dar de baja, la lista se
// recarga (cargar → pintar): la ficha abierta toma los datos nuevos.
function alPintar() {
  // La lista se volvió a pintar con el menú abierto: el «⋯» viejo ya no existe.
  // El menú pasa al nuevo. Si la persona no cambió, se queda tal cual (un toque
  // en camino cae en la misma opción); si cambió, se rearma con los datos nuevos
  // (un PIN recién dado ya dice «Restablecer PIN»). Si ya no está, se cierra.
  if (menuBoton && !menuBoton.isConnected) {
    const id = menuId, e = EMPLEADOS.find((x) => String(x.id) === String(id));
    const nuevo = [...document.querySelectorAll('#lista .emp')].find((c) => c.dataset.id === String(id))?.querySelector('.mas');
    if (!e || !nuevo) cerrarMenu(false);
    else if (JSON.stringify(e) === JSON.stringify(menuEmpleado)) {
      menuBoton = nuevo; menuEmpleado = e; nuevo.setAttribute('aria-expanded', 'true'); colocarMenu();
    } else abrirMenu(e, nuevo, menu.contains(document.activeElement) ? document.activeElement.dataset.accion : null);
  }
  estadosDeHoy();
  if (!fichaAbierta()) return;
  const nuevo = EMPLEADOS.find((x) => x.id === FICHA.e.id);
  if (!nuevo) { $('dlg-ficha').close(); return; }
  // La lista también se recarga sola (al entrar a Equipo, por ejemplo): si la
  // persona no cambió, la ficha se queda como está, con su historial abierto.
  const igual = JSON.stringify(nuevo) === JSON.stringify(FICHA.e);
  FICHA.e = nuevo;
  if (igual) return;
  pintarCabeza(); pintarDatos(); cargarSueldoYHorario();
  // Cambió: la bitácora trae un evento nuevo. Abierta, se vuelve a consultar; cerrada, al abrirla.
  if ($('fi-historial').open) cargarHistorial();
  else { FICHA.historial = false; turnoHist++; $('fi-hist-lista').replaceChildren(); $('fi-hist-estado').textContent = ''; }
}

// ── Cambiar sueldo (una persona) ───────────────────────────────────────────
let SU = null;   // { e, base, actual, horario, clave, firma }
let turnoSu = 0;
function textoDesde(campo, salida) {
  const v = $(campo).value;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) { $(salida).textContent = 'Elige desde cuándo aplica.'; return null; }
  const l = lunesDe(v);
  // Los sueldos van por semana: el cambio cubre la semana entera del día elegido.
  $(salida).textContent = `Aplica a toda la semana del lunes ${fechaCorta(l)} (de lunes a domingo). Las semanas anteriores no se modifican.`;
  return l;
}
function pintarTarifaSu() {
  if (!SU) return;
  const leido = leerImporte($('su-semanal').value);
  const t = tarifaDelSueldo(leido.centavos ? { semanal_centavos: leido.centavos } : null, SU.horario);
  $('su-auto-texto').textContent = t.tipo === 'automatica' ? t.texto : t.tipo === 'sin_horario' ? 'Calculada automáticamente: falta su horario base' : 'Calculada automáticamente';
  $('su-auto-detalle').textContent = t.tipo === 'automatica' ? `${t.detalle}. Cambia sola si cambias su sueldo o su horario.` : t.tipo === 'sin_horario' ? 'Sin horario base no se puede calcular: captúralo o usa otra tarifa.' : 'Escribe el sueldo para ver la tarifa.';
  $('su-hora').classList.toggle('oculto', !$('su-otra').checked);
}
async function cambiarSueldo(e, op) {
  cerrarMenu(false);
  // Fase 6: la prenómina lo abre en la semana que se revisa ({ desde: lunes }).
  const desde = typeof op?.desde === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(op.desde) ? op.desde : hoyLocal();
  const mio = ++turnoSu;
  SU = null;
  $('su-titulo').textContent = `Sueldo de ${e.nombre}`;
  $('su-actual').textContent = 'Cargando…';
  for (const id of ['su-semanal', 'su-hora', 'su-motivo']) $(id).value = '';
  $('su-desde').value = desde; textoDesde('su-desde', 'su-desde-texto');
  $('su-auto').checked = true; $('su-error').textContent = ''; $('su-guardar').disabled = true;
  $('su-auto-texto').textContent = 'Calculada automáticamente'; $('su-auto-detalle').textContent = ''; $('su-hora').classList.add('oculto');
  $('dlg-sueldo').showModal();
  const id = encodeURIComponent(e.id);
  const [s, j] = await Promise.all([api(`${SUELDOS}/${id}`), api(`/api/personal/empleados/${id}/jornada`)]);
  if (mio !== turnoSu || !$('dlg-sueldo').open) return;
  if (!s.ok || !j.ok) {
    const r = s.ok ? j : s;
    if (sesionCaida(r)) { $('dlg-sueldo').close(); return manejarError(r); }
    $('su-actual').textContent = ''; $('su-error').textContent = textoDeError(r, 'consultar el sueldo'); return;
  }
  const { actual } = sueldoVigente(s.datos.historial, lunesDe(desde));
  SU = { e, base: s.datos.base, actual, horario: j.datos.vigente || null, clave: null, firma: null };
  $('su-actual').textContent = actual ? `Ahora: ${pesos(actual.semanal_centavos)} por semana, desde el lunes ${fechaCorta(actual.semana_desde)}.` : 'Todavía no tiene sueldo capturado.';
  if (actual) $('su-semanal').value = decimal(actual.semanal_centavos);
  if (actual?.hora_centavos) { $('su-otra').checked = true; $('su-hora').value = decimal(actual.hora_centavos); }
  pintarTarifaSu();
  $('su-guardar').disabled = false;
  $('su-semanal').focus();
}
$('su-semanal').addEventListener('input', pintarTarifaSu);
$('su-auto').addEventListener('change', pintarTarifaSu);
$('su-otra').addEventListener('change', () => { pintarTarifaSu(); if ($('su-otra').checked) $('su-hora').focus(); });
$('su-desde').addEventListener('change', () => textoDesde('su-desde', 'su-desde-texto'));
$('su-cancelar').addEventListener('click', () => $('dlg-sueldo').close());
$('dlg-sueldo').addEventListener('close', () => { turnoSu++; });
// El aviso es de lo que se intentó guardar: en cuanto se corrige algo, se quita. Al guardar se revisa de nuevo.
$('su-form').addEventListener('input', () => { $('su-error').textContent = ''; });
$('su-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  if (!SU || $('su-guardar').disabled) return;
  const error = (t, foco) => { $('su-error').textContent = t; if (foco) $(foco).focus(); };
  const semanal = leerImporte($('su-semanal').value);
  if (semanal.vacio) return error('Escribe el sueldo semanal.', 'su-semanal');
  if (semanal.error) return error(semanal.error, 'su-semanal');
  const lunes = textoDesde('su-desde', 'su-desde-texto');
  if (!lunes) return error('Elige desde cuándo aplica.', 'su-desde');
  let hora = '';
  if ($('su-otra').checked) {
    const h = leerImporte($('su-hora').value);
    if (h.vacio) return error('Escribe la otra tarifa por hora, o elige la calculada.', 'su-hora');
    if (h.error) return error(h.error, 'su-hora');
    hora = h.valor;
  }
  const motivo = $('su-motivo').value.trim();
  if (!motivo) return error('Escribe el motivo del cambio.', 'su-motivo');
  const cuerpo = { empleado_id: SU.e.id, base: SU.base, semana_desde: lunes, semanal: semanal.valor, hora, motivo };
  const firma = JSON.stringify(cuerpo);
  // La misma clave mientras no cambien los datos: un reintento no duplica.
  if (SU.firma !== firma) { SU.clave = nuevaClave(); SU.firma = firma; }
  $('su-guardar').disabled = true; $('su-error').textContent = '';
  const yo = SU;
  try {
    const r = await api(SUELDOS, { method: 'POST', body: JSON.stringify({ ...cuerpo, clave: yo.clave }) });
    if (SU !== yo) return;
    if (!r.ok) {
      if (sesionCaida(r)) { $('dlg-sueldo').close(); return manejarError(r); }
      if (r.datos?.codigo === 'SUELDO_CAMBIO') return error('Alguien más cambió este sueldo mientras lo editabas. Cierra y vuelve a abrirlo para ver el actual.');
      return error(textoDeError(r, 'guardar el sueldo'));
    }
    $('dlg-sueldo').close();
    aviso('Sueldo guardado');
    if (fichaAbierta() && FICHA.e.id === yo.e.id) cargarSueldoYHorario();
  } finally {
    if (SU === yo) $('su-guardar').disabled = false;
  }
});

// ── Capturar sueldos (todo el equipo en un paso) ───────────────────────────
let FILAS = [];
let turnoSs = 0;
function cuentaSs() {
  const sin = FILAS.filter((f) => !f.cargado || (!f.actual && leerImporte(f.input.value).vacio)).length;
  $('ss-cuenta').textContent = sin ? `Falta el sueldo de ${sin} de ${FILAS.length} ${FILAS.length === 1 ? 'empleado' : 'empleados'}.` : `Los ${FILAS.length} empleados tienen sueldo.`;
}
// Fase 6: la prenómina la abre para SU semana ({ desde: lunes }); sin eso, desde esta semana.
async function capturarSueldos(op) {
  const desde = typeof op?.desde === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(op.desde) ? op.desde : hoyLocal();
  const activos = EMPLEADOS.filter((e) => e.estatus === 'activo').sort((a, b) => a.numero_empleado - b.numero_empleado);
  if (!activos.length) { aviso('Da de alta un empleado primero.'); return; }
  const mio = ++turnoSs;
  $('ss-desde').value = desde; textoDesde('ss-desde', 'ss-desde-texto');
  $('ss-motivo').value = 'Captura de sueldos semanales';
  $('ss-error').textContent = ''; $('ss-guardar').disabled = true;
  const tbody = $('ss-filas'); tbody.replaceChildren();
  FILAS = activos.map((e) => {
    const tr = el('tr'); tr.dataset.empleado = e.id;
    const nom = el('th'); nom.scope = 'row'; nom.append(el('b', `${e.nombre}`), el('small', e.puesto || 'Sin puesto', 'ss-puesto-movil'));
    const input = el('input'); input.inputMode = 'decimal'; input.autocomplete = 'off'; input.placeholder = 'Cargando…'; input.disabled = true;
    input.setAttribute('aria-label', `Sueldo semanal de ${e.nombre} (MXN)`);
    const nota = el('small', '', 'ss-nota');
    const celda = el('td', '', 'ss-celda'); celda.append(input, nota);
    tr.append(nom, el('td', e.puesto || '—', 'ss-col-puesto'), celda); tbody.append(tr);
    input.addEventListener('input', () => { tr.classList.remove('ss-mal'); nota.textContent = ''; cuentaSs(); });
    return { e, tr, input, nota, base: null, actual: null, cargado: false, clave: null, firma: null };
  });
  cuentaSs();
  $('dlg-sueldos').showModal();
  const rs = await Promise.all(FILAS.map((f) => api(`${SUELDOS}/${encodeURIComponent(f.e.id)}`)));
  if (mio !== turnoSs || !$('dlg-sueldos').open) return;
  const caida = rs.find(sesionCaida);
  if (caida) { $('dlg-sueldos').close(); return manejarError(caida); }
  FILAS.forEach((f, i) => {
    const r = rs[i];
    f.input.placeholder = 'Ej. 2,500.00';
    if (!r.ok) { f.nota.textContent = textoDeError(r, 'consultar su sueldo'); f.tr.classList.add('ss-mal'); return; }
    f.cargado = true; f.base = r.datos.base;
    f.actual = sueldoVigente(r.datos.historial, lunesDe(desde)).actual;
    f.input.disabled = false;
    if (f.actual) f.input.value = decimal(f.actual.semanal_centavos); else f.tr.classList.add('ss-falta');
  });
  cuentaSs();
  $('ss-guardar').disabled = false;
  FILAS.find((f) => f.cargado && !f.actual)?.input.focus();
}
$('ss-desde').addEventListener('change', () => textoDesde('ss-desde', 'ss-desde-texto'));
$('ss-cancelar').addEventListener('click', () => $('dlg-sueldos').close());
$('dlg-sueldos').addEventListener('close', () => { turnoSs++; });
// Igual que en Cambiar sueldo; la nota de cada renglón («Sin conexión», «Guardado») se queda.
$('ss-form').addEventListener('input', () => { $('ss-error').textContent = ''; });
$('ss-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  if ($('ss-guardar').disabled) return;
  const lunes = textoDesde('ss-desde', 'ss-desde-texto');
  if (!lunes) { $('ss-error').textContent = 'Elige desde cuándo aplican.'; $('ss-desde').focus(); return; }
  const motivo = $('ss-motivo').value.trim();
  if (!motivo) { $('ss-error').textContent = 'Escribe el motivo.'; $('ss-motivo').focus(); return; }
  // Primero se revisa todo; si un renglón está mal, no se manda ninguno.
  const cambios = [], malos = [];
  for (const f of FILAS) {
    if (!f.cargado) continue;
    const v = leerImporte(f.input.value);
    if (v.error) { malos.push(f); f.tr.classList.add('ss-mal'); f.nota.textContent = v.error; continue; }
    if (v.vacio || (f.actual && f.actual.semanal_centavos === v.centavos)) continue;
    cambios.push({ f, v });
  }
  if (malos.length) { $('ss-error').textContent = `Revisa ${malos.length === 1 ? 'el renglón marcado' : `los ${malos.length} renglones marcados`}: no se guardó nada.`; malos[0].input.focus(); return; }
  if (!cambios.length) { $('ss-error').textContent = 'No hay sueldos nuevos ni cambios que guardar.'; return; }
  $('ss-guardar').disabled = true; $('ss-error').textContent = '';
  const mio = turnoSs;
  let bien = 0;
  try {
    for (const { f, v } of cambios) {
      const cuerpo = { empleado_id: f.e.id, base: f.base, semana_desde: lunes, semanal: v.valor, hora: f.actual?.hora_centavos ? decimal(f.actual.hora_centavos) : '', motivo };
      const firma = JSON.stringify(cuerpo);
      if (f.firma !== firma) { f.clave = nuevaClave(); f.firma = firma; }
      f.nota.textContent = 'Guardando…';
      const r = await api(SUELDOS, { method: 'POST', body: JSON.stringify({ ...cuerpo, clave: f.clave }) });
      if (mio !== turnoSs) return;
      if (!r.ok) {
        if (sesionCaida(r)) { $('dlg-sueldos').close(); return manejarError(r); }
        f.tr.classList.add('ss-mal');
        f.nota.textContent = r.datos?.codigo === 'SUELDO_CAMBIO' ? 'Alguien más lo cambió: cierra y vuelve a abrir la captura.' : textoDeError(r, 'guardar su sueldo');
        continue;
      }
      bien++;
      f.base = r.datos.id; f.firma = null; f.clave = null;
      f.actual = { id: r.datos.id, semanal_centavos: v.centavos, hora_centavos: f.actual?.hora_centavos || null, semana_desde: lunes };
      f.tr.classList.remove('ss-falta', 'ss-mal'); f.tr.classList.add('ss-bien'); f.nota.textContent = 'Guardado';
    }
    cuentaSs();
    if (bien === cambios.length) {
      $('dlg-sueldos').close();
      aviso(bien === 1 ? 'Se guardó 1 sueldo' : `Se guardaron ${bien} sueldos`);
      if (fichaAbierta()) cargarSueldoYHorario();
    } else {
      $('ss-error').textContent = `Se guardaron ${bien} de ${cambios.length}. Revisa los renglones marcados y vuelve a guardar.`;
    }
  } finally {
    if (mio === turnoSs) $('ss-guardar').disabled = false;
  }
});
$('btn-sueldos')?.addEventListener('click', capturarSueldos);

window.XaborFicha = { abrir: abrirFicha, menu: abrirMenu, cambiarSueldo, capturarSueldos, alPintar, estadosDeHoy };
// Si la lista ya se pintó antes de que cargara este módulo.
if (typeof PESTANA !== 'undefined' && PESTANA === 'empleados') alPintar();
