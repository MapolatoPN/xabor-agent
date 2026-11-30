// Fase 2 del rediseño de Personal (30-nov-2026): «Para resolver», una tarjeta
// por persona y día. Junta lo que ya existía (checadas marcadas, alertas de
// secuencia y avisos) con agruparIncidencias (incidenciasPersonal.js, puro) y
// ofrece tres salidas para cada día:
//
//   · «Sí, corregir»: aplica el arreglo sugerido. Es una corrección normal
//     (correccionesService.corregir): queda quién, cuándo y el motivo, y la
//     checada original no cambia.
//   · «Editar a mano»: lo hace el panel con el editor del día de siempre.
//   · «Está bien así» (o «Listo»): marca todo lo de ese día como revisado. Son
//     las mismas revisiones de antes (xecador_revisiones,
//     xecador_revisiones_secuencia; solo inserción) y los avisos atendidos.
//
// El servidor vuelve a calcular el día antes de tocar nada: si lo que vio la
// pantalla ya cambió (otra persona lo arregló), responde 409 y no hace nada.
import { pool } from './database.js';
import { zonaPersonal } from './contextoPersonal.js';
import { PersonalError } from './personalService.js';
import * as C from './checadorService.js';
import { corregir } from './correccionesService.js';
import { agruparIncidencias } from './incidenciasPersonal.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FECHA_RE = /^\d{4}-\d{2}-\d{2}$/;
export const TIPOS_ARREGLO = ['descanso_era_salida', 'repetida'];

function fallar(mensaje, codigo, status = 400) { throw new PersonalError(mensaje, codigo, status); }
function exigirNegocio(negocioId) {
  if (typeof negocioId !== 'string' || !UUID_RE.test(negocioId.trim())) {
    fallar('No se pudo determinar el negocio de la sesión', 'TENANT_CONTEXT_REQUIRED', 500);
  }
  return negocioId.trim();
}
function exigirAutor(actorId) {
  if (typeof actorId !== 'string' || !UUID_RE.test(actorId)) fallar('No se pudo saber quién revisa', 'AUTOR_REQUERIDO');
}
function notaValida(nota, porOmision) {
  if (nota !== null && nota !== undefined && typeof nota !== 'string') fallar('La nota debe ser texto', 'NOTA_INVALIDA');
  const t = typeof nota === 'string' && nota.trim() ? nota.trim() : porOmision;
  if (t && t.length > 300) fallar('La nota admite hasta 300 caracteres', 'NOTA_INVALIDA');
  return t;
}

// ── Horas en la zona de los negocios ───────────────────────────────────────
export const fechaLocal = (t) => new Intl.DateTimeFormat('en-CA', { timeZone: zonaPersonal(), year: 'numeric', month: '2-digit', day: '2-digit' })
  .format(new Date(t));
/** «3:02 pm», como lo dice la tablet. */
export const horaAmPm = (t) => new Intl.DateTimeFormat('en-US', { timeZone: zonaPersonal(), hour: 'numeric', minute: '2-digit', hour12: true })
  .format(new Date(t)).replace(/\s+/g, ' ').toLowerCase();
/** 'AAAA-MM-DDTHH:MM' local: lo que recibe corregir(). */
function minutoLocal(t) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: zonaPersonal(), year: 'numeric', month: '2-digit',
    day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(t)).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}
/** Cambia los {hora:ISO} del texto sugerido por la hora local. */
const conHoras = (texto) => String(texto).replace(/\{hora:([^}]+)\}/g, (_, iso) => horaAmPm(iso));

// ── Lista ──────────────────────────────────────────────────────────────────
/**
 * Lo que hay que resolver de los últimos días (por omisión 31): una tarjeta
 * por persona y día, el resumen semanal de checadas sin foto y los avisos
 * que no son de nadie. `total` es lo que cuenta la pestaña.
 */
export async function listarIncidencias(negocioId, { dias = 31 } = {}) {
  const nid = exigirNegocio(negocioId);
  const [checadas, secuencia, avisos] = await Promise.all([
    C.listarParaRevisar(nid, { dias }), C.listarAlertasSecuencia(nid, { dias }), C.listarAvisos(nid, { pendientes: true })]);
  const r = agruparIncidencias({ checadas, secuencia, avisos }, { fechaLocal });
  for (const d of r.dias) {
    if (d.sugerencia) d.sugerencia = { ...d.sugerencia, texto: conHoras(d.sugerencia.texto) };
  }
  return r;
}

async function diaActual(nid, empleadoId, fecha) {
  if (typeof empleadoId !== 'string' || !UUID_RE.test(empleadoId)) fallar('Empleado no encontrado', 'EMPLEADO_NO_ENCONTRADO', 404);
  if (typeof fecha !== 'string' || !FECHA_RE.test(fecha)) fallar('La fecha va como AAAA-MM-DD', 'FECHA_INVALIDA');
  const { dias } = await listarIncidencias(nid);
  return dias.find((d) => d.empleado_id === empleadoId.toLowerCase() && d.fecha === fecha) || null;
}

// ── «Sí, corregir» ─────────────────────────────────────────────────────────
/**
 * Aplica el arreglo sugerido para ese día. `tipo` es el que vio la pantalla:
 * si el día ya no sugiere ese arreglo, 409 y no se corrige nada.
 */
export async function arreglarDia(negocioId, { empleado_id, fecha, tipo } = {}, { actorId = null } = {}) {
  const nid = exigirNegocio(negocioId);
  exigirAutor(actorId);
  if (!TIPOS_ARREGLO.includes(tipo)) fallar('Ese arreglo no existe', 'ARREGLO_INVALIDO');
  const d = await diaActual(nid, empleado_id, fecha);
  if (!d || d.sugerencia?.tipo !== tipo) {
    fallar('Ese día ya cambió: quizá alguien ya lo arregló. Vuelve a cargar la lista.', 'ARREGLO_YA_NO_APLICA', 409);
  }
  const motivo = `Arreglo sugerido (Para resolver): ${d.sugerencia.texto}`.slice(0, 300);
  const hechas = [];
  for (const c of d.sugerencia.correcciones) {
    hechas.push(await corregir(nid, {
      accion: c.accion, checada_id: c.checada_id, correccion_id: c.correccion_id,
      ...(c.hora ? { tipo: c.tipo, hora: minutoLocal(c.hora) } : {}), motivo,
    }, { actorId }));
  }
  return { empleado_id: d.empleado_id, fecha: d.fecha, tipo, texto: d.sugerencia.texto, correcciones: hechas };
}

// ── «Está bien así» / «Listo» ──────────────────────────────────────────────
/**
 * Marca como revisado todo lo de ese día (lo que hay AHORA, no lo que vio la
 * pantalla: lo que se arregló mientras tanto ya no está). Una nota opcional.
 */
export async function marcarDiaListo(negocioId, { empleado_id, fecha, nota } = {}, { actorId = null } = {}) {
  const nid = exigirNegocio(negocioId);
  exigirAutor(actorId);
  const texto = notaValida(nota, 'Está bien así');
  const d = await diaActual(nid, empleado_id, fecha);
  if (!d) fallar('Ese día ya no tiene nada pendiente. Vuelve a cargar la lista.', 'DIA_SIN_PENDIENTES', 409);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const c of d.checadas) {
      await client.query(`INSERT INTO xecador_revisiones (negocio_id, checada_id, revisada_por, nota) VALUES ($1, $2, $3, $4)
        ON CONFLICT ON CONSTRAINT xecador_revisiones_checada_unica DO NOTHING`, [nid, c.id, actorId, texto]);
    }
    for (const a of d.secuencia) {
      await client.query(`INSERT INTO xecador_revisiones_secuencia (negocio_id, empleado_id, motivo, ancla, revisada_por, nota)
        VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT ON CONSTRAINT xecador_revisiones_secuencia_unica DO NOTHING`,
      [nid, d.empleado_id, a.motivo, a.ancla, actorId, texto]);
    }
    if (d.avisos.length) {
      await client.query(`UPDATE xecador_avisos SET atendido_at = COALESCE(atendido_at, NOW()), atendido_por = COALESCE(atendido_por, $3)
        WHERE negocio_id = $1 AND id = ANY($2::bigint[])`, [nid, d.avisos.map((a) => a.id), actorId]);
    }
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally { client.release(); }
  return { empleado_id: d.empleado_id, fecha: d.fecha, nota: texto,
    checadas: d.checadas.length, secuencia: d.secuencia.length, avisos: d.avisos.length };
}

/** «Listo» para las checadas sin foto de una semana (su lunes). */
export async function marcarSinFotoListo(negocioId, { semana, nota } = {}, { actorId = null } = {}) {
  const nid = exigirNegocio(negocioId);
  exigirAutor(actorId);
  if (typeof semana !== 'string' || !FECHA_RE.test(semana)) fallar('La semana va como AAAA-MM-DD (su lunes)', 'SEMANA_INVALIDA');
  const texto = notaValida(nota, 'Sin foto: revisada la semana');
  const { sin_foto } = await listarIncidencias(nid);
  const s = sin_foto.find((x) => x.semana === semana);
  if (!s) fallar('Esa semana ya no tiene checadas sin foto pendientes. Vuelve a cargar la lista.', 'SEMANA_SIN_PENDIENTES', 409);
  await pool.query(`INSERT INTO xecador_revisiones (negocio_id, checada_id, revisada_por, nota)
    SELECT $1, id, $3, $4 FROM unnest($2::bigint[]) AS id
    ON CONFLICT ON CONSTRAINT xecador_revisiones_checada_unica DO NOTHING`, [nid, s.checadas, actorId, texto]);
  return { semana, checadas: s.checadas.length, nota: texto };
}
