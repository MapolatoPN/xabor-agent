// ─── Tarjeta de Rewards con QR (Fase 1 de la tarjeta digital) ─────────────
//
// Archivo nuevo a propósito (CLAUDE.md: módulos nuevos en archivos nuevos).
// La tarjeta NO es otro sistema de puntos: es una forma de decir «soy esta
// persona» en caja sin dictar el teléfono. El saldo, la acumulación y el canje
// siguen siendo de rewardsService.js, sin cambiar una sola regla.
//
// LO QUE ESTE MÓDULO GARANTIZA:
//
//   · El QR lleva un código al azar (XR + 10 caracteres Crockford), nunca el
//     teléfono. Una tarjeta se da de baja y se reemite sin tocar los puntos.
//
//   · Apagada por omisión, por negocio: sin la clave rewards_tarjeta_qr_v1 =
//     'true' en `configuracion` no se emite ninguna, la página pública da 404
//     y la caja no reconoce códigos. Fallo CERRADO también ante errores.
//
//   · Solo personas INSCRITAS y vigentes (las mismas que la caja encuentra al
//     buscar por nombre o teléfono). Un teléfono del negocio o un cliente
//     interno nunca tiene tarjeta.
//
//   · Aislamiento: un código de otro negocio no existe para este. La caja
//     solo resuelve tarjetas de req.negocioId.
//
//   · La página pública muestra el nombre de pila, el saldo y el nivel; nunca
//     el teléfono.
import { randomInt } from 'crypto';
import { pool, obtenerEstadoModulo } from './database.js';
import {
  obtenerConfig, calcularNivel, telefonoRewards, sqlCuentaVigente,
  esModoVisitas, estadoVisitas, cuponesVigentes,
} from './rewardsService.js';
import { generarMatrizQr } from './autofacturaQr.js';
import { programaRewards } from './rewardsProgramaDe.js';

// Programa compartido (migración 186): la tarjeta es del PROGRAMA. Una
// sucursal unida emite, encuentra y muestra las tarjetas de la dueña, con sus
// banderas (tarjeta, Wallet, mensajes) y su marca: el mismo QR sirve en todas
// las sucursales. Las entradas reciben el negocio y lo resuelven aquí.

export const CLAVE_TARJETA_QR = 'rewards_tarjeta_qr_v1';
export const ORIGENES_TARJETA = ['tienda', 'panel'];

// Mismo criterio que rewardsService/requireModulo: 'activo' o 'configurado'.
const ESTADOS_DISPONIBLES = ['activo', 'configurado'];

// Crockford base32: sin I, L, O ni U, para que no se confundan al leerlo.
const ALFABETO = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const RE_CODIGO = /^XR[0-9A-HJKMNP-TV-Z]{10}$/;

export class TarjetaError extends Error {
  constructor(mensaje, codigo, status = 400) {
    super(mensaje); this.codigo = codigo; this.status = status;
  }
}

export function generarCodigoTarjeta() {
  let s = 'XR';
  for (let i = 0; i < 10; i++) s += ALFABETO[randomInt(ALFABETO.length)];
  return s;
}

/**
 * El código de tarjeta contenido EXACTAMENTE en un texto, o null. Tolera lo
 * que pasa al teclearlo o escanearlo: minúsculas (Bloq Mayús), espacios o
 * guiones entre grupos, y las letras que Crockford lee como dígito (O→0,
 * I/L→1). Nada más: «Ana» o un teléfono nunca son un código.
 */
export function normalizarCodigoTarjeta(texto) {
  const s = String(texto == null ? '' : texto).toUpperCase().replace(/[\s-]/g, '');
  if (s.length !== 12 || !s.startsWith('XR')) return null;
  const cuerpo = s.slice(2).replace(/O/g, '0').replace(/[IL]/g, '1');
  const codigo = `XR${cuerpo}`;
  return RE_CODIGO.test(codigo) ? codigo : null;
}

export function rutaTarjeta(codigo) {
  return `/tarjeta/${codigo}`;
}

/** ¿Este negocio tiene `clave` = 'true' en `configuracion`? Fallo cerrado. */
export async function leerBandera(negocioId, clave, ejecutor = pool) {
  const nid = String(negocioId || '').trim();
  if (!nid) return false;
  try {
    const { rows: [r] } = await ejecutor.query(
      'SELECT valor FROM configuracion WHERE negocio_id = $1 AND clave = $2 LIMIT 1', [nid, clave]);
    return String(r?.valor || '').trim() === 'true';
  } catch (e) {
    console.error(`[RewardsTarjeta] No se pudo leer ${clave} de ${nid}: ${e.message}`);
    return false;
  }
}

/** ¿Este negocio encendió la tarjeta? Fallo cerrado. */
export function tarjetaQrEncendida(negocioId, ejecutor = pool) {
  return leerBandera(negocioId, CLAVE_TARJETA_QR, ejecutor);
}

// Rewards contratado y con configuración. `pausado` = el programa existe pero
// está apagado (rewards_config.activo = false): la tarjeta se ve, sin QR.
export async function estadoPrograma(negocioId) {
  const estado = await obtenerEstadoModulo(negocioId, 'rewards');
  if (!ESTADOS_DISPONIBLES.includes(estado)) return null;
  const config = await obtenerConfig(String(negocioId));
  if (!config) return null;
  return { config, pausado: !config.activo };
}

// La cuenta inscrita y vigente de esa persona en ese negocio, con el mismo
// orden que usa la caja para resolverla (inscrita, luego 10 dígitos exactos,
// luego la más vieja). El nombre cae al de la Lista si la cuenta no tiene.
async function personaInscrita(ejecutor, negocioId, tel10) {
  const { rows: [p] } = await ejecutor.query(
    `SELECT a.id AS account_id, a.telefono, COALESCE(a.nombre, cn.nombre) AS nombre,
            a.puntos_balance, a.puntos_acumulados_total, a.created_at AS rewards_desde,
            a.visitas_balance, a.inscrito_at, a.inscripcion_origen
       FROM rewards_accounts a
       LEFT JOIN clientes_negocio cn ON cn.negocio_id::text = a.tenant_id AND cn.telefono = right(a.telefono, 10)
      WHERE a.tenant_id = $1 AND right(a.telefono, 10) = $2
        AND a.inscrito_at IS NOT NULL
        AND ${sqlCuentaVigente('a')}
      ORDER BY (a.telefono = $2) DESC, a.created_at, a.id
      LIMIT 1`,
    [String(negocioId), tel10]);
  return p || null;
}

/**
 * Emite (o devuelve la vigente) la tarjeta de una persona inscrita.
 * `reemitir` da de baja la vigente y crea otra: la vieja deja de abrir y la
 * caja ya no la reconoce. Devuelve { codigo, ruta, nueva }.
 */
export async function emitirTarjeta({ negocioId, telefono, origen, usuario = null, reemitir = false }) {
  const propio = typeof negocioId === 'string' ? negocioId.trim() : '';
  if (!propio) throw new TarjetaError('Sin negocio', 'SIN_NEGOCIO', 401);
  const nid = await programaRewards(propio);
  if (!ORIGENES_TARJETA.includes(origen)) throw new TarjetaError('Origen inválido', 'ORIGEN_INVALIDO');
  const tel10 = telefonoRewards(telefono);
  if (!tel10) throw new TarjetaError('El teléfono debe tener 10 dígitos', 'TELEFONO_INVALIDO');
  if (!await tarjetaQrEncendida(nid)) throw new TarjetaError('La tarjeta no está disponible', 'TARJETA_APAGADA', 404);
  const programa = await estadoPrograma(nid);
  if (!programa || programa.pausado) throw new TarjetaError('El programa de puntos no está disponible', 'REWARDS_NO_DISPONIBLE', 404);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Una emisión a la vez por persona: dos clics seguidos no crean dos.
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended('rewards-tarjeta:' || $1::text || ':' || $2::text, 0))", [nid, tel10]);
    if (!await personaInscrita(client, nid, tel10)) {
      throw new TarjetaError('Solo las personas inscritas tienen tarjeta', 'NO_INSCRITO', 409);
    }
    const { rows: [vigente] } = await client.query(
      'SELECT id, codigo FROM rewards_tarjetas WHERE negocio_id = $1 AND telefono = $2 AND revocada_at IS NULL',
      [nid, tel10]);
    if (vigente && !reemitir) {
      await client.query('COMMIT');
      return { codigo: vigente.codigo, ruta: rutaTarjeta(vigente.codigo), nueva: false };
    }
    if (vigente) {
      await client.query(
        'UPDATE rewards_tarjetas SET revocada_at = NOW(), revocada_por = $2 WHERE id = $1',
        [vigente.id, String(usuario || origen)]);
    }
    let codigo = null;
    for (let intento = 0; intento < 5 && !codigo; intento++) {
      const candidato = generarCodigoTarjeta();
      const { rowCount } = await client.query(
        `INSERT INTO rewards_tarjetas (negocio_id, telefono, codigo, origen, creada_por)
         VALUES ($1, $2, $3, $4, $5) ON CONFLICT (codigo) DO NOTHING`,
        [nid, tel10, candidato, origen, usuario]);
      if (rowCount === 1) codigo = candidato;
    }
    if (!codigo) throw new TarjetaError('No se pudo emitir la tarjeta', 'SIN_CODIGO', 500);
    await client.query('COMMIT');
    return { codigo, ruta: rutaTarjeta(codigo), nueva: true };
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

/** La tarjeta vigente de una persona, sin crearla. null si no tiene o está apagada. */
export async function tarjetaVigenteDe(negocioId, telefono) {
  const nid = await programaRewards(String(negocioId || '').trim());
  const tel10 = telefonoRewards(telefono);
  if (!nid || !tel10 || !await tarjetaQrEncendida(nid)) return null;
  const { rows: [t] } = await pool.query(
    `SELECT codigo, origen, created_at FROM rewards_tarjetas
      WHERE negocio_id = $1 AND telefono = $2 AND revocada_at IS NULL`, [nid, tel10]);
  return t ? { codigo: t.codigo, ruta: rutaTarjeta(t.codigo), origen: t.origen, creada: t.created_at } : null;
}

/**
 * Lo que la tienda y el panel necesitan saber para pintar el botón: si esta
 * persona puede tener tarjeta y, si ya la tiene, su ruta. Nunca lanza.
 */
export async function estadoTarjetaDe(negocioId, telefono) {
  const no = { disponible: false, ruta: null };
  try {
    const nid = await programaRewards(String(negocioId || '').trim());
    const tel10 = telefonoRewards(telefono);
    if (!nid || !tel10 || !await tarjetaQrEncendida(nid)) return no;
    const programa = await estadoPrograma(nid);
    if (!programa || programa.pausado) return no;
    if (!await personaInscrita(pool, nid, tel10)) return no;
    const t = await tarjetaVigenteDe(nid, tel10);
    return { disponible: true, ruta: t?.ruta || null };
  } catch (e) {
    console.error(`[RewardsTarjeta] estadoTarjetaDe: ${e.message}`);
    return no;
  }
}

/**
 * Para la caja: si el texto es un código de tarjeta, devuelve la lista de
 * clientes que le corresponde ([] si no es válida aquí) con la MISMA forma
 * que buscarClientesRewards. Si el texto no es un código, devuelve null y la
 * búsqueda normal sigue como siempre.
 */
export async function clientesPorTarjeta(texto, negocioId) {
  const codigo = normalizarCodigoTarjeta(texto);
  if (!codigo) return null;
  const nid = await programaRewards(String(negocioId || '').trim());
  if (!nid || !await tarjetaQrEncendida(nid)) return [];
  const { rows: [t] } = await pool.query(
    `SELECT telefono FROM rewards_tarjetas
      WHERE codigo = $1 AND negocio_id = $2 AND revocada_at IS NULL`, [codigo, nid]);
  if (!t) return [];
  const p = await personaInscrita(pool, nid, t.telefono);
  if (!p) return [];
  return [{
    telefono: p.telefono, nombre: p.nombre, ultima_visita: null,
    account_id: p.account_id, puntos_balance: p.puntos_balance,
    puntos_acumulados_total: p.puntos_acumulados_total,
    visitas_balance: parseInt(p.visitas_balance, 10) || 0,
    rewards_activo: true, rewards_desde: p.rewards_desde,
    inscrito: true, inscrito_at: p.inscrito_at, inscripcion_origen: p.inscripcion_origen,
    por_tarjeta: true,
  }];
}

// Solo la primera palabra del nombre: la página se abre con el código, y el
// código viaja en el QR que la persona enseña en caja.
function nombreDePila(nombre) {
  const n = String(nombre || '').trim().split(/\s+/)[0] || '';
  return n.slice(0, 40) || null;
}

/**
 * Lo que se muestra del NEGOCIO en su tarjeta (página y Google Wallet): nombre,
 * color y logo de su tienda, ya filtrados, y el nombre del programa. null si
 * el negocio no está activo, está suspendido, apagó la tarjeta o no tiene
 * Rewards; `programa.pausado` dice si el programa está en pausa.
 */
export async function datosNegocioTarjeta(negocioId) {
  const nid = String(negocioId || '').trim();
  if (!nid) return null;
  const { rows: [n] } = await pool.query(
    `SELECT n.nombre AS negocio_nombre, n.activo, n.estado, tc.titular, tc.color_primario, tc.logo_url
       FROM negocios n LEFT JOIN tienda_config tc ON tc.negocio_id = n.id
      WHERE n.id::text = $1`, [nid]);
  if (!n || !n.activo || n.estado === 'suspendido') return null;
  if (!await tarjetaQrEncendida(nid)) return null;
  const programa = await estadoPrograma(nid);
  if (!programa) return null;
  const color = /^#[0-9a-f]{6}$/i.test(String(n.color_primario || '')) ? n.color_primario : null;
  const logo = /^(https:\/\/|\/)[^\s"'<>]+$/i.test(String(n.logo_url || '')) ? n.logo_url : null;
  // Mensajes a la tarjeta (185): con la bandera encendida, el último aviso
  // del negocio (null si todavía no hay). Sin la bandera no se agrega nada y
  // los pases quedan idénticos.
  const mensajes = await leerBandera(nid, CLAVE_MENSAJES) ? { ultimo: await ultimoMensaje(nid) } : null;
  return {
    negocioId: nid,
    negocio: { nombre: n.titular || n.negocio_nombre, color, logo },
    programa: { nombre: programa.config.nombre_programa || 'Rewards', pausado: programa.pausado, config: programa.config },
    ...(mensajes ? { mensajes } : {}),
  };
}

// ── Mensajes a la tarjeta (migración 185) ────────────────────────────────
// Viven aquí (y no en rewardsMensajes.js) porque el pase los lee al armarse:
// así no hay importaciones en círculo.
export const CLAVE_MENSAJES = 'rewards_mensajes_v1';

/**
 * El último aviso enviado por el negocio: { id, texto, creado } o null.
 * Si la lectura falla, LANZA: un pase armado «sin aviso» por un tropiezo de
 * la base cambiaría el texto del reverso y el iPhone avisaría dos veces (al
 * quitarlo y al volver a ponerlo).
 */
export async function ultimoMensaje(negocioId, ejecutor = pool) {
  const { rows: [m] } = await ejecutor.query(
    `SELECT id::text AS id, texto, created_at FROM rewards_mensajes
      WHERE negocio_id::text = $1 ORDER BY id DESC LIMIT 1`, [String(negocioId)]);
  return m ? { id: m.id, texto: m.texto, creado: m.created_at } : null;
}

/**
 * Una tarjeta VIGENTE con todo lo que su dueño puede ver: negocio, programa,
 * nombre de pila, saldo y nivel. null si el código no existe, está dado de
 * baja, su negocio la apagó, Rewards no está contratado o la persona ya no
 * está inscrita: desde fuera, todo eso es «no existe». Uso interno: incluye
 * `tarjetaId` y `negocioId`, que nunca salen a la página.
 */
export async function datosTarjetaVigente(texto) {
  const codigo = normalizarCodigoTarjeta(texto);
  if (!codigo) return null;
  const { rows: [t] } = await pool.query(
    'SELECT id, negocio_id::text AS negocio_id, telefono FROM rewards_tarjetas WHERE codigo = $1 AND revocada_at IS NULL',
    [codigo]);
  if (!t) return null;
  const neg = await datosNegocioTarjeta(t.negocio_id);
  if (!neg) return null;
  const p = await personaInscrita(pool, neg.negocioId, t.telefono);
  if (!p) return null;
  const nivel = calcularNivel(p.puntos_acumulados_total);
  return {
    ...neg,
    tarjetaId: String(t.id),
    codigo,
    nombre: nombreDePila(p.nombre),
    puntos: parseInt(p.puntos_balance, 10) || 0,
    visitas: parseInt(p.visitas_balance, 10) || 0,
    // 188: los cupones de escalón guardados (solo en modo visitas).
    cupones: esModoVisitas(neg.programa?.config) ? await cuponesVigentes(pool, p.account_id) : [],
    nivel: { nombre: nivel.nombre, emoji: nivel.emoji, siguiente: nivel.siguiente, falta: nivel.falta },
  };
}

/**
 * 188: los cupones de escalón vigentes de `per` (la persona de un pase, con
 * `per.account_id`), como arreglo JSON en `cup.cupones`. Para las consultas
 * de sincronización de los pases: una sola lectura para todos.
 */
export const SQL_CUPONES_DE_PER = `LEFT JOIN LATERAL (
      SELECT COALESCE(json_agg(json_build_object('id', c.id, 'escalon', c.escalon, 'visitas', c.visitas,
               'premio', c.premio, 'ganado_at', c.ganado_at) ORDER BY c.ganado_at, c.id), '[]'::json) AS cupones
        FROM rewards_cupones c
       WHERE c.account_id = per.account_id AND c.canjeado_at IS NULL AND c.revocado_at IS NULL) cup ON TRUE`;

/**
 * Modo visitas (migración 183): la tarjeta de sellos de una tarjeta vigente.
 * null en modo puntos. Desde el 4-dic (Mario: «separar puntos y visitas») no
 * lleva nada de puntos: la tarjeta de un negocio en visitas es solo de sellos.
 */
export function visitasDeTarjeta(d) {
  const config = d?.programa?.config;
  if (!esModoVisitas(config)) return null;
  return { ...estadoVisitas(d.visitas, config, d.cupones || []) };
}

/**
 * Los datos de la página pública /tarjeta/<código>; null = «no existe».
 * `walletDe(negocioId)` (opcional) dice qué carteras digitales ofrece el
 * negocio; solo se pregunta si el programa no está en pausa.
 */
export async function tarjetaPublica(texto, { walletDe = null } = {}) {
  const d = await datosTarjetaVigente(texto);
  if (!d) return null;
  const base = {
    negocio: d.negocio,
    programa: d.programa.nombre,
    nombre: d.nombre,
    pausado: d.programa.pausado,
  };
  // En pausa la página solo dice «en pausa»: con el modo dice visitas o puntos.
  if (d.programa.pausado) return { ...base, modo: esModoVisitas(d.programa.config) ? 'visitas' : 'puntos' };
  const visitas = visitasDeTarjeta(d);
  const publica = visitas
    ? { ...base, modo: 'visitas', codigo: d.codigo, visitas, qr: generarMatrizQr(d.codigo, { nivel: 'M' }) }
    : {
      ...base,
      modo: 'puntos',
      codigo: d.codigo,
      puntos: d.puntos,
      nivel: d.nivel,
      canjeMinimo: parseInt(d.programa.config.canje_minimo, 10) || 100,
      valorPunto: parseFloat(d.programa.config.puntos_por_peso) || 0,
      qr: generarMatrizQr(d.codigo, { nivel: 'M' }),
    };
  if (walletDe) publica.wallet = await walletDe(d.negocioId);
  return publica;
}
