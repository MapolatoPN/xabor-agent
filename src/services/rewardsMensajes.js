// ─── Mensajes a la tarjeta (migración 185, 4-dic-2026) ──────────────────
//
// Mario (4-dic): «también podemos enviarles SMS pop up». El administrador
// escribe un aviso corto en Rewards › Mensajes y le llega como notificación
// a quien guardó su tarjeta en Apple Wallet o Google Wallet.
//
// LO QUE ESTE MÓDULO GARANTIZA:
//
//   · Apagado no manda nada: sin rewards_mensajes_v1 = 'true' en el negocio,
//     la ruta responde «apagado» y los pases quedan idénticos.
//   · Un aviso por día por negocio (día de Matamoros). Lo asegura el índice
//     único de la base, no este código: dos envíos a la vez no pasan los dos.
//   · Ni repetido ni vacío: un texto igual al último no se manda (el iPhone
//     no lo mostraría: avisa cuando el texto CAMBIA), y el texto va de 5 a
//     150 letras, en una línea, sin caracteres de control.
//   · Fuera del camino del cliente: guardar el aviso es un INSERT; lo que va
//     a Apple y a Google lo hacen las vueltas de cada cartera, en segundo
//     plano. Apple: el aviso va en el reverso del pase, en un campo que
//     avisa al cambiar («%@»). Google: addMessage con TEXT_AND_NOTIFY, y TEXT
//     si Google ya no deja avisar (3 por pase cada 24 h).
//   · Queda el historial: qué se mandó, cuándo y quién.
import { pool } from './database.js';
import { leerBandera, CLAVE_MENSAJES } from './rewardsTarjeta.js';
import { programaRewards } from './rewardsProgramaDe.js';

// Programa compartido (186): los avisos son del PROGRAMA, como las tarjetas.
// Desde cualquier sucursal unida se manda a todas las tarjetas del grupo, con
// la bandera y el tope de un aviso por día de la dueña.

export { CLAVE_MENSAJES };
export const TEXTO_MIN = 5;
export const TEXTO_MAX = 150;
const ZONA = 'America/Matamoros';

export class MensajeError extends Error {
  constructor(mensaje, codigo, status = 400) {
    super(mensaje);
    this.codigo = codigo;
    this.status = status;
  }
}

const CONTROLES = new RegExp('[\\u0000-\\u001f\\u007f\\u2028\\u2029]', 'g');
const ESPACIOS = new RegExp('\\s+', 'g');

/** El texto como se guarda: una línea, sin caracteres de control. */
export function normalizarTexto(texto) {
  return String(texto == null ? '' : texto).replace(CONTROLES, ' ').replace(ESPACIOS, ' ').trim();
}

const comparable = (t) => normalizarTexto(t).toLocaleLowerCase('es-MX');

/** Cuántos pases recibirían el aviso hoy. Apple: con al menos un iPhone. */
async function alcance(negocioId) {
  const { rows: [r] } = await pool.query(
    `SELECT
       (SELECT count(DISTINCT p.id) FROM rewards_wallet_pases p
          JOIN rewards_tarjetas t ON t.id = p.tarjeta_id
          JOIN rewards_wallet_apple_registros g ON g.pase_id = p.id
         WHERE t.negocio_id::text = $1 AND t.revocada_at IS NULL
           AND p.proveedor = 'apple' AND p.estado_enviado = 'ACTIVE')::int AS apple,
       (SELECT count(*) FROM rewards_wallet_pases p
          JOIN rewards_tarjetas t ON t.id = p.tarjeta_id
         WHERE t.negocio_id::text = $1 AND t.revocada_at IS NULL
           AND p.proveedor = 'google' AND p.estado_enviado = 'ACTIVE')::int AS google`,
    [String(negocioId)]);
  return { apple: r.apple, google: r.google };
}

/**
 * Lo que ve la pestaña Mensajes. Apagado: { encendido: false } y nada más.
 */
export async function estadoMensajes(negocioId) {
  const nid = await programaRewards(String(negocioId));
  if (!await leerBandera(nid, CLAVE_MENSAJES)) return { encendido: false };
  const [{ rows: historial }, { rows: [hoy] }, pases] = await Promise.all([
    pool.query(
      `SELECT id::text AS id, texto, to_char(dia, 'YYYY-MM-DD') AS dia, enviado_por, created_at,
              google_avisados, google_sin_aviso, google_errores
         FROM rewards_mensajes WHERE negocio_id::text = $1 ORDER BY id DESC LIMIT 30`, [nid]),
    pool.query(
      `SELECT EXISTS (SELECT 1 FROM rewards_mensajes
                       WHERE negocio_id::text = $1 AND dia = (NOW() AT TIME ZONE '${ZONA}')::date) AS enviado`, [nid]),
    alcance(nid),
  ]);
  return { encendido: true, enviadoHoy: hoy.enviado, pases, historial, textoMin: TEXTO_MIN, textoMax: TEXTO_MAX };
}

/**
 * Guarda un aviso. Las carteras lo reparten en su siguiente vuelta;
 * `despachar` (las suites lo apagan) adelanta esa vuelta en segundo plano.
 */
export async function enviarMensaje({ negocioId, texto, usuario = null, despachar = true }) {
  const nid = await programaRewards(String(negocioId || ''));
  if (!await leerBandera(nid, CLAVE_MENSAJES)) {
    throw new MensajeError('Los mensajes a la tarjeta no están encendidos en este negocio', 'APAGADO', 403);
  }
  const limpio = normalizarTexto(texto);
  if (limpio.length < TEXTO_MIN) throw new MensajeError(`Escribe un aviso de al menos ${TEXTO_MIN} letras`, 'TEXTO_CORTO');
  if (limpio.length > TEXTO_MAX) throw new MensajeError(`El aviso no puede pasar de ${TEXTO_MAX} letras`, 'TEXTO_LARGO');

  const { rows: [ultimo] } = await pool.query(
    'SELECT texto FROM rewards_mensajes WHERE negocio_id::text = $1 ORDER BY id DESC LIMIT 1', [nid]);
  if (ultimo && comparable(ultimo.texto) === comparable(limpio)) {
    throw new MensajeError('Es igual al último aviso: el iPhone no lo volvería a mostrar. Cámbialo un poco.', 'TEXTO_REPETIDO', 409);
  }

  let fila;
  try {
    ({ rows: [fila] } = await pool.query(
      `INSERT INTO rewards_mensajes (negocio_id, texto, dia, enviado_por)
       VALUES ($1::uuid, $2, (NOW() AT TIME ZONE '${ZONA}')::date, $3)
       RETURNING id::text AS id, texto, to_char(dia, 'YYYY-MM-DD') AS dia, enviado_por, created_at`,
      [nid, limpio, usuario == null ? null : String(usuario).slice(0, 120)]));
  } catch (e) {
    if (e.code === '23505') {
      throw new MensajeError('Hoy ya se mandó un aviso. Se puede mandar uno por día.', 'YA_HOY', 409);
    }
    throw e;
  }
  console.log(`[RewardsMensajes] Aviso ${fila.id} de ${nid} por ${fila.enviado_por || 'admin'} (${limpio.length} letras)`);

  if (despachar) {
    setImmediate(() => {
      import('./rewardsWalletApple.js').then((m) => m.sincronizarPasesApple())
        .catch((e) => console.error('[RewardsMensajes] Vuelta de Apple:', e.message));
      import('./rewardsWalletGoogle.js').then((m) => m.sincronizarPasesGoogle())
        .catch((e) => console.error('[RewardsMensajes] Vuelta de Google:', e.message));
    });
  }
  return { mensaje: fila, pases: await alcance(nid) };
}

/** Google: anota cómo le fue a un pase con un aviso (para el historial). */
export async function anotarResultadoGoogle(mensajeId, resultado) {
  const columna = { avisado: 'google_avisados', sin_aviso: 'google_sin_aviso', error: 'google_errores' }[resultado];
  if (!columna) return;
  await pool.query(`UPDATE rewards_mensajes SET ${columna} = ${columna} + 1 WHERE id = $1`, [mensajeId]);
}
