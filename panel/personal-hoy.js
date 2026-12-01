// Fase 4 del rediseño de Personal (30-nov-2026): la pestaña «Hoy».
// Una fila por persona con su estado de este momento, el resumen arriba y
// «Tienes N cosas por resolver» (la lista de la Fase 2 vive debajo, en esta
// misma pestaña). Se actualiza cada 60 segundos mientras está a la vista.
import { resumenDeHoy } from './personal-hoy-modelo.js?v=175f5';
import { fechaDeCorte } from './personal-asistencia-modelo.js?v=177f7';

const $ = (id) => document.getElementById(id);
const texto = (tag, valor, clase) => { const el = document.createElement(tag); el.textContent = valor; if (clase) el.className = clase; return el; };
const CADA_MS = 60000;
let turno = 0, reloj = null, porResolver = null;

$('hoy').insertAdjacentHTML('afterbegin', `
 <div class="bloque" id="hoy-bloque">
  <div class="bloque-cab"><div><h2>Hoy</h2><p class="pista-bloque" id="hoy-fecha"></p></div><button class="btn sec" type="button" id="hoy-actualizar">Actualizar</button></div>
  <p class="hoy-resumen" id="hoy-resumen" aria-live="polite"></p>
  <button type="button" class="hoy-resolver oculto" id="hoy-resolver"></button>
  <div class="lista hoy-lista" id="hoy-lista" role="list" aria-label="Estado de cada persona hoy"></div>
  <p class="error-linea" id="hoy-error" role="alert"></p>
  <p class="pista-bloque" id="hoy-actualizado"></p>
 </div>`);

function pintarPorResolver() {
  const b = $('hoy-resolver');
  if (porResolver === null) { b.classList.add('oculto'); return; }
  b.classList.remove('oculto');
  b.classList.toggle('vacio', !porResolver);
  b.textContent = porResolver ? `Tienes ${porResolver} ${porResolver === 1 ? 'cosa' : 'cosas'} por resolver` : 'Nada por resolver';
  b.disabled = !porResolver;
}
$('hoy-resolver').addEventListener('click', () => $('ch-revisar-bloque').scrollIntoView({ behavior: 'smooth', block: 'start' }));

function pintar(reporte) {
  const hoy = fechaDeCorte(reporte, hoyLocal());
  const r = resumenDeHoy(reporte.empleados || [], hoy, horaLocal);
  $('hoy-fecha').textContent = fechaCorta(hoy);
  $('hoy-resumen').textContent = r.texto;
  const lista = $('hoy-lista'); lista.replaceChildren();
  for (const f of r.filas) {
    const fila = document.createElement('div'); fila.className = `fila hoy-fila hoy-${f.tipo}`; fila.dataset.hoyEmpleado = f.empleado.id; fila.setAttribute('role', 'listitem');
    const icono = texto('span', f.icono, 'hoy-icono'); icono.setAttribute('aria-hidden', 'true');
    const quien = document.createElement('div'); quien.className = 'hoy-quien';
    quien.append(texto('strong', `#${f.empleado.numero} ${f.empleado.nombre}`), texto('small', f.empleado.sucursal || 'Sin sucursal asignada'));
    const est = document.createElement('div'); est.className = 'hoy-estado';
    est.append(texto('b', f.texto)); if (f.detalle) est.append(texto('small', f.detalle));
    fila.append(icono, quien, est); lista.append(fila);
  }
  if (!r.filas.length) lista.append(texto('p', 'Todavía no hay empleados activos.', 'pista-bloque'));
  $('hoy-actualizado').textContent = `Actualizado a las ${horaLocal(new Date().toISOString())} · se actualiza solo cada minuto.`;
}

async function cargar() {
  const mio = ++turno;
  const r = await api(`${CH}/horas?semana=${encodeURIComponent(lunesLocal(hoyLocal()))}`);
  if (mio !== turno) return;
  if (!r.ok) {
    if (r.status === 401 || r.status === 403 || String(r.datos?.codigo || '').startsWith('modulo_')) return manejarError(r, 'cargar el día de hoy');
    $('hoy-error').textContent = textoDeError(r, 'cargar el día de hoy');
    return;
  }
  $('hoy-error').textContent = '';
  pintar(r.datos);
}

// Cada minuto, solo si la pestaña está a la vista y no hay una ventana abierta.
function cadaMinuto() {
  if (PESTANA !== 'hoy' || document.hidden || document.querySelector('dialog[open]')) return;
  cargar();
  window.cargarParaResolver?.();
}
function abrir() {
  cargar();
  window.cargarParaResolver?.();
  if (!reloj) reloj = setInterval(cadaMinuto, CADA_MS);
}
$('hoy-actualizar').addEventListener('click', abrir);
document.addEventListener('visibilitychange', () => { if (!document.hidden && PESTANA === 'hoy') cargar(); });

window.XaborHoy = {
  abrir, cargar, CADA_MS,
  porResolver: (n) => { porResolver = n; pintarPorResolver(); },
};
if (typeof PESTANA !== 'undefined' && PESTANA === 'hoy' && !$('pestanas').classList.contains('oculto')) abrir();
