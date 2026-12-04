// XECADOR · Aceptar la semana por enlace (B5, migración 182).
//
// El empleado responde su semana en la tablet (167) o, desde aquí, en su
// teléfono: el administrador (o la encargada con el permiso «Personal») genera
// un enlace para UN empleado y UNA semana ya terminada, lo copia y se lo manda
// él mismo. Xabor no manda nada a nadie.
//
//   · Del enlace solo se guarda el hash (xecador_enlaces_semana, de solo
//     inserción, con quién lo generó). Vence a los ENLACE_DIAS días.
//   · Abrirlo no enseña la semana: el empleado escribe su PIN. Cada enlace
//     admite ENLACE_FALLOS PIN equivocados seguidos; luego se pausa
//     ENLACE_PAUSA_MS. Con ENLACE_FALLOS_TOTAL equivocados ya no sirve: hay
//     que pedir otro. Esos fallos NO cuentan para la tablet: quien tenga el
//     enlace no puede dejar al empleado sin checar.
//   · Con el PIN bueno, un pase de PASE_MS minutos (firmado, atado al enlace)
//     para responder. La respuesta es la misma que en la tablet, con la huella
//     de lo que vio (semanaEmpleado.js), y queda con el enlace en vez de la tablet.
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { pool } from './database.js';
import { PersonalError, verificarPin } from './personalService.js';
import { semanaDeEmpleado, responderSemanaPorEnlace } from './semanaEmpleado.js';
import { esLunes, sumarDias } from './horasChecador.js';

export const ENLACE_DIAS = 14;
export const ENLACE_FALLOS = 5;
export const ENLACE_FALLOS_TOTAL = 10;
export const ENLACE_PAUSA_MS = 15 * 60 * 1000;
export const PASE_MS = 10 * 60 * 1000;

const fallar = (mensaje, codigo, http = 400, extra) => {
  const e = new PersonalError(mensaje, codigo, http);
  if (extra) e.extra = extra;
  throw e;
};
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;                 // 32 bytes en base64url
const sha256 = (t) => createHash('sha256').update(String(t)).digest('hex');
const NO_VALIDO = 'Este enlace no es válido. Pide uno nuevo a tu encargada o al administrador.';

/** Generar el enlace de un empleado para una semana que ya terminó. */
export async function crearEnlace(negocioId, datos, { actorId = null } = {}) {
  const b = datos && typeof datos === 'object' ? datos : {};
  if (!UUID_RE.test(String(b.empleado_id || ''))) fallar('Elige a un empleado', 'EMPLEADO_INVALIDO');
  if (typeof b.semana !== 'string' || !esLunes(b.semana)) fallar('Elige una semana (su lunes)', 'SEMANA_INVALIDA');
  if (!UUID_RE.test(String(actorId || ''))) fallar('No se pudo identificar quién genera el enlace', 'SIN_AUTOR', 403);
  const { rows: [e] } = await pool.query(
    `SELECT id, nombre, estatus, pin_hash IS NOT NULL AS tiene_pin FROM xecador_empleados WHERE negocio_id = $1 AND id = $2`,
    [negocioId, b.empleado_id]);
  if (!e) fallar('Ese empleado no es de este negocio', 'EMPLEADO_NO_ENCONTRADO', 404);
  if (e.estatus !== 'activo') fallar('El empleado está dado de baja', 'EMPLEADO_DE_BAJA', 409);
  if (!e.tiene_pin) fallar('El empleado no tiene PIN: el enlace se lo pide para responder', 'SIN_PIN', 409);
  // Que la semana ya terminó y que tiene algo que revisar: lo dice lo mismo que verá él.
  await semanaDeEmpleado(negocioId, e.id, { semana: b.semana });
  const token = randomBytes(32).toString('base64url');
  const { rows: [l] } = await pool.query(
    `INSERT INTO xecador_enlaces_semana (negocio_id, empleado_id, semana, token_hash, creado_por, vence_at)
     VALUES ($1, $2, $3, $4, $5, NOW() + make_interval(days => $6))
     RETURNING id, semana::text AS semana, vence_at`,
    [negocioId, e.id, b.semana, sha256(token), actorId, ENLACE_DIAS]);
  return { enlace: { id: l.id, ruta: `/semana/${token}`, semana: l.semana, vence_at: l.vence_at, empleado: e.nombre } };
}

/** El enlace vigente de este token (con su empleado), o el error que verá la persona. */
export async function abrirEnlace(token) {
  if (typeof token !== 'string' || !TOKEN_RE.test(token)) fallar(NO_VALIDO, 'ENLACE_NO_VALIDO', 404);
  const { rows: [l] } = await pool.query(
    `SELECT l.id, l.negocio_id, l.empleado_id, l.semana::text AS semana, l.vence_at, l.vence_at <= NOW() AS vencido,
            e.nombre, e.estatus, e.pin_hash, n.nombre AS negocio
       FROM xecador_enlaces_semana l
       JOIN xecador_empleados e ON e.negocio_id = l.negocio_id AND e.id = l.empleado_id
       JOIN negocios n ON n.id = l.negocio_id
      WHERE l.token_hash = $1`, [sha256(token)]);
  if (!l) fallar(NO_VALIDO, 'ENLACE_NO_VALIDO', 404);
  if (l.vencido) fallar('Este enlace ya venció. Pide uno nuevo a tu encargada o al administrador.', 'ENLACE_VENCIDO', 410);
  if (l.estatus !== 'activo') fallar(NO_VALIDO, 'ENLACE_NO_VALIDO', 404);
  return l;
}

/** Lo que la página enseña antes del PIN: de quién y qué semana (o que ya se bloqueó). */
export function presentar(l) {
  exigirNoBloqueado(l);
  return { negocio: l.negocio, nombre: l.nombre, semana: { lunes: l.semana, domingo: sumarDias(l.semana, 6) }, vence_at: l.vence_at };
}

// ── PIN equivocados por enlace (en memoria; no tocan los de la tablet) ──────
// Cada intento se cuenta ANTES de verificar el PIN (scrypt tarda): cien
// intentos a la vez no son cien oportunidades, son los que quepan antes de la
// pausa. Si el PIN era el bueno, el intento se descuenta.
const fallos = new Map();   // enlace → { seguidos, total, hasta }
const BLOQUEADO = 'Este enlace se bloqueó por demasiados PIN equivocados. Pide uno nuevo a tu encargada o al administrador.';
const leer = (id) => fallos.get(id) || { seguidos: 0, total: 0, hasta: 0 };
const pausa = (ms) => fallar(`Demasiados intentos. Espera ${Math.ceil(ms / 60000)} minuto(s) y vuelve a intentarlo.`,
  'ENLACE_EN_PAUSA', 429, { segundos: Math.ceil(ms / 1000) });
/** 423 si el enlace ya agotó sus PIN. */
export function exigirNoBloqueado(l) {
  if (leer(l.id).total >= ENLACE_FALLOS_TOTAL) fallar(BLOQUEADO, 'ENLACE_BLOQUEADO', 423);
}
function reservarIntento(id) {
  const f = leer(id);
  if (f.total >= ENLACE_FALLOS_TOTAL) fallar(BLOQUEADO, 'ENLACE_BLOQUEADO', 423);
  if (f.hasta > Date.now()) pausa(f.hasta - Date.now());
  if (f.seguidos >= ENLACE_FALLOS) {          // ya van los permitidos: este abre la pausa
    f.seguidos = 0; f.hasta = Date.now() + ENLACE_PAUSA_MS; fallos.set(id, f);
    pausa(ENLACE_PAUSA_MS);
  }
  if (!fallos.has(id) && fallos.size >= 5000) {      // no crece sin límite: suelta los que no pesan
    for (const [k, v] of fallos) if (v.total < ENLACE_FALLOS_TOTAL && !(v.hasta > Date.now())) fallos.delete(k);
  }
  f.seguidos += 1; f.total += 1;
  fallos.set(id, f);
}
function pinBueno(id) {
  const f = leer(id);
  f.total = Math.max(0, f.total - 1); f.seguidos = 0; f.hasta = 0;
  if (f.total) fallos.set(id, f); else fallos.delete(id);
}
/** Para las pruebas: olvidar los fallos. */
export function _olvidarFallos() { fallos.clear(); }

// ── El pase entre «ver» y «responder» ──────────────────────────────────────
const SECRETO = process.env.SESSION_SECRET || 'xabor-session-secret-temporal';
const firmar = (datos) => createHmac('sha256', SECRETO).update(`xecador-enlace-semana|${datos}`).digest('base64url');
function emitirPase(l) {
  const datos = Buffer.from(JSON.stringify({ l: l.id, x: Date.now() + PASE_MS })).toString('base64url');
  return `${datos}.${firmar(datos)}`;
}
function pasoValido(l, pase) {
  const [datos, firma] = String(pase || '').split('.');
  const esperada = datos ? firmar(datos) : '';
  if (!datos || !firma || firma.length !== esperada.length || !timingSafeEqual(Buffer.from(firma), Buffer.from(esperada))) return false;
  let p = null;
  try { p = JSON.parse(Buffer.from(datos, 'base64url').toString('utf8')); } catch { return false; }
  return p?.l === l.id && Number.isFinite(p.x) && p.x > Date.now();
}

/** Con el PIN del empleado del enlace: su semana y un pase para responder. */
export async function verConPin(l, pin) {
  exigirNoBloqueado(l);
  if (typeof pin !== 'string' || !/^\d{4,6}$/.test(pin)) fallar('El PIN lleva de 4 a 6 dígitos', 'PIN_INVALIDO');
  reservarIntento(l.id);
  if (!(await verificarPin(l.pin_hash, pin))) fallar('PIN incorrecto.', 'PIN_INCORRECTO', 401);
  pinBueno(l.id);
  const semana = await semanaDeEmpleado(l.negocio_id, l.empleado_id, { semana: l.semana });
  return { ...semana, pase: emitirPase(l) };
}

export async function responderConPase(l, datos) {
  const b = datos && typeof datos === 'object' ? datos : {};
  if (!pasoValido(l, b.pase)) fallar('Se acabó el tiempo para responder. Vuelve a escribir tu PIN.', 'PASE_INVALIDO', 401);
  return responderSemanaPorEnlace(l, { decision: b.decision, comentario: b.comentario, huella: b.huella });
}
