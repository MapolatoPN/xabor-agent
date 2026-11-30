// ─── Aparatos dados de alta para entrar con PIN (Fase 2 de usuarios, 177) ───
//
// El personal de caja entra al panel con su nombre y su PIN en vez de correo
// y contraseña, pero solo en un aparato que el administrador dio de alta: la
// computadora o la tablet de la caja. Un PIN de 4-6 dígitos por sí solo es
// adivinable; atado a un aparato registrado, quien no tiene la cookie de ese
// aparato ni siquiera puede intentarlo.
//
// - La llave del aparato son 32 bytes aleatorios en la cookie httpOnly
//   `xabor_aparato`. En la base (aparatos_pin) solo vive su sha256.
// - La sesión que se abre con PIN lleva `apa` (el id del aparato) dentro del
//   token firmado. sesionDeAparatoValida() la acepta solo si la petición trae
//   la cookie de ESE aparato, el aparato sigue dado de alta, es del mismo
//   negocio y la persona sigue siendo `staff`. La llaman TODOS los puntos que
//   validan una sesión del panel (middlewares HTTP y WebSocket).
// - Dar de baja el aparato corta en la siguiente petición las sesiones con PIN
//   abiertas en él.
// - El administrador nunca entra con PIN (decisión del dueño, 30-nov-2026):
//   su cuenta abre todo el negocio. Solo aparece y entra el rol `staff`.
import { createHash, randomBytes } from 'crypto';
import { pool } from './database.js';

export const COOKIE_APARATO = 'xabor_aparato';
// Los navegadores recortan Max-Age a 400 días; se pide eso y no más.
const DURACION_COOKIE_S = 400 * 24 * 60 * 60;
export const NOMBRE_APARATO_MAX = 60;
export const APARATOS_POR_NEGOCIO_MAX = 20;
const LLAVE_RE = /^[A-Za-z0-9_-]{43}$/;

export const huellaLlaveAparato = (llave) => createHash('sha256').update(String(llave)).digest('hex');

/** Llave del aparato de la cookie, o null. Nunca lanza. */
export function leerCookieAparato(req) {
  const header = req?.headers?.cookie;
  if (!header) return null;
  for (const par of String(header).split(';')) {
    const idx = par.indexOf('=');
    if (idx === -1 || par.slice(0, idx).trim() !== COOKIE_APARATO) continue;
    const valor = par.slice(idx + 1).trim();
    return LLAVE_RE.test(valor) ? valor : null;
  }
  return null;
}

function anexarCookie(res, valor) {
  // append y no setHeader: no pisar otra cookie de la misma respuesta.
  if (typeof res.append === 'function') res.append('Set-Cookie', valor);
  else res.setHeader('Set-Cookie', valor);
}

function partesCookie(valor, maxAge) {
  // Strict: el navegador no la manda en peticiones que salen de otro sitio,
  // así que una página ajena no puede usar el aparato para tantear un PIN.
  const partes = [`${COOKIE_APARATO}=${valor}`, 'Path=/', 'HttpOnly', 'SameSite=Strict', `Max-Age=${maxAge}`];
  if (process.env.NODE_ENV === 'production') partes.push('Secure');
  return partes.join('; ');
}

export function ponerCookieAparato(res, llave) { anexarCookie(res, partesCookie(llave, DURACION_COOKIE_S)); }
export function borrarCookieAparato(res) { anexarCookie(res, partesCookie('', 0)); }

/** Nombre de aparato limpio o lanza { code: 'NOMBRE_INVALIDO' }. */
export function normalizarNombreAparato(nombre) {
  const limpio = typeof nombre === 'string' ? nombre.replace(/\s+/g, ' ').trim() : '';
  if (!limpio || limpio.length > NOMBRE_APARATO_MAX) {
    throw Object.assign(new Error(`Ponle al aparato un nombre de 1 a ${NOMBRE_APARATO_MAX} letras (por ejemplo, «Caja»)`), { code: 'NOMBRE_INVALIDO' });
  }
  return limpio;
}

// ─── Base ───────────────────────────────────────────────────────────────────

/**
 * Aparato vigente (sin baja, negocio activo) dueño de esta llave, o null.
 * Falla CERRADO: un error de la base es «no hay aparato».
 */
export async function aparatoPorLlave(llave) {
  if (!llave || !LLAVE_RE.test(llave)) return null;
  try {
    const { rows: [a] } = await pool.query(
      `SELECT a.id, a.negocio_id, a.nombre, n.nombre AS negocio_nombre
         FROM aparatos_pin a JOIN negocios n ON n.id = a.negocio_id
        WHERE a.token_hash = $1 AND a.revocado_at IS NULL AND n.activo = TRUE`,
      [huellaLlaveAparato(llave)]);
    return a || null;
  } catch (e) {
    console.error('[Aparatos] Error leyendo el aparato:', e.message);
    return null;
  }
}

/** Aparato vigente de esta petición, o null. */
export async function aparatoDeLaPeticion(req) {
  return aparatoPorLlave(leerCookieAparato(req));
}

/**
 * ¿Vale esta sesión en esta petición? Las sesiones sin `apa` no cambian
 * (true). Una con `apa` exige: persona `staff`, la cookie del mismo aparato,
 * el aparato sin baja y del negocio de la sesión. Nunca lanza.
 */
export async function sesionDeAparatoValida(req, payload, membresia) {
  if (!payload || !payload.apa) return true;
  if (!membresia || membresia.rol !== 'staff') return false;
  const aparato = await aparatoDeLaPeticion(req);
  return !!aparato && aparato.id === payload.apa && aparato.negocio_id === payload.negocioId;
}

export async function registrarAparato({ negocioId, nombre, creadoPor }) {
  const limpio = normalizarNombreAparato(nombre);
  const llave = randomBytes(32).toString('base64url');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Un candado por negocio: dos altas al mismo tiempo no rebasan el tope.
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended('aparatos-pin:' || $1, 0))", [negocioId]);
    const { rows: [c] } = await client.query(
      'SELECT COUNT(*)::int AS n FROM aparatos_pin WHERE negocio_id = $1 AND revocado_at IS NULL', [negocioId]);
    if (c.n >= APARATOS_POR_NEGOCIO_MAX) {
      throw Object.assign(new Error(`Ya hay ${APARATOS_POR_NEGOCIO_MAX} aparatos dados de alta. Da de baja uno que ya no se use.`), { code: 'DEMASIADOS_APARATOS' });
    }
    const { rows: [aparato] } = await client.query(
      `INSERT INTO aparatos_pin (negocio_id, nombre, token_hash, creado_por) VALUES ($1, $2, $3, $4)
       RETURNING id, nombre, creado_at`,
      [negocioId, limpio, huellaLlaveAparato(llave), creadoPor || null]);
    await client.query('COMMIT');
    return { aparato, llave };
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

export async function listarAparatos(negocioId) {
  const { rows } = await pool.query(
    `SELECT a.id, a.nombre, a.creado_at, a.ultimo_uso_at, u.nombre AS creado_por_nombre
       FROM aparatos_pin a LEFT JOIN usuarios u ON u.id = a.creado_por
      WHERE a.negocio_id = $1 AND a.revocado_at IS NULL
      ORDER BY a.creado_at ASC`,
    [negocioId]);
  return rows;
}

/** Da de baja un aparato vigente de ESTE negocio. null si no hay. */
export async function revocarAparato(negocioId, aparatoId, porUsuarioId) {
  if (typeof aparatoId !== 'string' || !/^[0-9a-f-]{36}$/i.test(aparatoId)) return null;
  const { rows: [a] } = await pool.query(
    `UPDATE aparatos_pin SET revocado_at = now(), revocado_por = $3
      WHERE id = $1 AND negocio_id = $2 AND revocado_at IS NULL
      RETURNING id, nombre`,
    [aparatoId, negocioId, porUsuarioId || null]);
  return a || null;
}

export async function marcarUsoAparato(aparatoId) {
  await pool.query('UPDATE aparatos_pin SET ultimo_uso_at = now() WHERE id = $1', [aparatoId])
    .catch((e) => console.error('[Aparatos] No se pudo anotar el uso:', e.message));
}

// Quién puede entrar con PIN: staff activo de ESE negocio, con PIN, que no
// sea superadmin (el dueño de la plataforma no entra con un PIN de
// mostrador). Una sola regla para la lista y para la entrada.
const PUEDE_ENTRAR_CON_PIN = `
  un.rol = 'staff' AND un.activo = TRUE AND u.activo = TRUE AND u.pin_hash IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM administradores_plataforma ap WHERE ap.usuario_id = u.id AND ap.activo = TRUE)`;

/** Quién aparece en «¿Quién eres?». Sin hashes. */
export async function personasConPin(negocioId) {
  const { rows } = await pool.query(
    `SELECT u.id, u.nombre
       FROM usuarios u JOIN usuario_negocios un ON un.usuario_id = u.id
      WHERE un.negocio_id = $1 AND ${PUEDE_ENTRAR_CON_PIN}
      ORDER BY u.nombre ASC`,
    [negocioId]);
  return rows;
}

/** La persona que puede entrar con PIN en este negocio, con su hash. null si no. */
export async function personaParaEntrar(usuarioId, negocioId) {
  if (typeof usuarioId !== 'string' || !/^[0-9a-f-]{36}$/i.test(usuarioId)) return null;
  const { rows: [p] } = await pool.query(
    `SELECT u.id, u.nombre, u.pin_hash
       FROM usuarios u JOIN usuario_negocios un ON un.usuario_id = u.id
      WHERE u.id = $1 AND un.negocio_id = $2 AND ${PUEDE_ENTRAR_CON_PIN}`,
    [usuarioId, negocioId]);
  return p || null;
}
