// ─── La tarjeta de Rewards en Google Wallet (Fase 2 de la tarjeta digital) ──
//
// Archivo nuevo a propósito (CLAUDE.md: módulos nuevos en archivos nuevos).
// Google Wallet es OTRA forma de llevar la misma tarjeta de la Fase 1: el pase
// lleva el mismo código XR… en su QR, así que la caja lo reconoce igual que la
// página. Los puntos siguen viviendo en rewards_accounts; el pase solo enseña
// el saldo que tenía la última vez que se sincronizó.
//
// Cómo funciona con Google (API REST de Google Wallet, sin librerías):
//   · Una CLASE por negocio: nombre, logo y color de la tarjeta.
//   · Un OBJETO por tarjeta: nombre de pila, puntos, nivel y el QR.
//   · «Agregar a Google Wallet» crea (o pone al día) los dos y devuelve un
//     enlace https://pay.google.com/gp/v/save/<JWT> firmado con la llave de la
//     cuenta de servicio. El JWT solo nombra el objeto: no lleva datos.
//   · Un trabajo cada 5 minutos manda a Google lo que cambió (saldo, nombre,
//     nivel, el aspecto del negocio) y vence los pases de tarjetas reemitidas.
//     Nunca corre en el camino de una venta.
//
// LO QUE ESTE MÓDULO GARANTIZA:
//
//   · Apagado por omisión, en dos llaves: sin GOOGLE_WALLET_ISSUER_ID y
//     GOOGLE_WALLET_CREDENCIALES en el servidor no se llama a Google nunca, y
//     sin rewards_wallet_google_v1 = 'true' en `configuracion` el negocio no
//     ofrece el botón. Además hacen falta la tarjeta encendida (Fase 1) y el
//     programa activo: en pausa no se emiten pases ni se mueven saldos.
//   · A Google nunca va el teléfono: el pase lleva el nombre de pila, los
//     puntos, el nivel y el código de la tarjeta.
//   · La llave privada nunca se escribe en logs ni en respuestas.
//   · Un error de Google no rompe nada: el botón dice que se intente de nuevo
//     y el trabajo reintenta (después de 5 fallos seguidos, una vez por hora).
import { createSign, createHash } from 'crypto';
import { pool } from './database.js';
import { sqlCuentaVigente, calcularNivel, conEscalera, siguientePremioDe } from './rewardsService.js';
import { anotarResultadoGoogle } from './rewardsMensajes.js';
import { esEntornoProductivo } from './entornoProductivo.js';
import {
  CLAVE_TARJETA_QR, leerBandera, datosNegocioTarjeta, datosTarjetaVigente, visitasDeTarjeta,
  SQL_CUPONES_DE_PER,
} from './rewardsTarjeta.js';

export const CLAVE_WALLET_GOOGLE = 'rewards_wallet_google_v1';
const API_GOOGLE = 'https://walletobjects.googleapis.com/walletobjects/v1';
const TOKEN_GOOGLE = 'https://oauth2.googleapis.com/token';
const ALCANCE = 'https://www.googleapis.com/auth/wallet_object.issuer';
export const PREFIJO_GUARDAR = 'https://pay.google.com/gp/v/save/';
const ESPERA_MS = 10_000;
const FALLOS_ANTES_DE_ESPACIAR = 5;

export class WalletError extends Error {
  constructor(mensaje, codigo, status = 400) {
    super(mensaje); this.codigo = codigo; this.status = status;
  }
}

// Las direcciones de Google solo se cambian FUERA de producción (las suites
// apuntan a un Google simulado). En producción, siempre las de Google.
export function direccionesGoogle() {
  const prod = esEntornoProductivo();
  return {
    api: (!prod && process.env.XABOR_GWALLET_API) || API_GOOGLE,
    token: (!prod && process.env.XABOR_GWALLET_TOKEN_URL) || TOKEN_GOOGLE,
  };
}

// ── Credenciales ────────────────────────────────────────────────────────
// GOOGLE_WALLET_CREDENCIALES es la llave JSON de la cuenta de servicio, tal
// cual o en Base64. Se lee una vez por valor; un valor mal formado apaga
// Google Wallet y lo dice en el log, sin repetir el contenido.
let cacheCred = { fuente: null, valor: null };
export function credencialesGoogle() {
  const issuerId = String(process.env.GOOGLE_WALLET_ISSUER_ID || '').trim();
  const crudo = String(process.env.GOOGLE_WALLET_CREDENCIALES || '').trim();
  const fuente = `${issuerId}|${crudo.length}|${createHash('sha256').update(crudo).digest('hex')}`;
  if (cacheCred.fuente === fuente) return cacheCred.valor;
  let valor = null;
  if (issuerId || crudo) {
    try {
      const texto = crudo.startsWith('{') ? crudo : Buffer.from(crudo, 'base64').toString('utf8');
      const j = JSON.parse(texto);
      if (/^\d{5,30}$/.test(issuerId) && typeof j.client_email === 'string' && j.client_email.includes('@')
          && /-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(String(j.private_key || ''))) {
        valor = { issuerId, email: j.client_email, llave: j.private_key };
      }
    } catch { valor = null; }
    if (!valor) {
      console.error('[RewardsWallet] GOOGLE_WALLET_ISSUER_ID o GOOGLE_WALLET_CREDENCIALES no son válidas: Google Wallet queda apagado');
    }
  }
  cacheCred = { fuente, valor };
  return valor;
}

/** ¿Este negocio ofrece Google Wallet? Nunca lanza. */
export async function googleWalletDisponible(negocioId) {
  try {
    return !!credencialesGoogle() && await leerBandera(negocioId, CLAVE_WALLET_GOOGLE);
  } catch { return false; }
}

// ── JWT RS256 y token de acceso ─────────────────────────────────────────
const b64url = (x) => Buffer.from(x).toString('base64url');
export function firmarJwt(claims, llave) {
  const cabecera = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const cuerpo = b64url(JSON.stringify(claims));
  const firma = createSign('RSA-SHA256').update(`${cabecera}.${cuerpo}`).sign(llave);
  return `${cabecera}.${cuerpo}.${b64url(firma)}`;
}

let tokenCache = null;
let tokenEnCurso = null;
async function tokenDeAcceso(cred) {
  if (tokenCache && tokenCache.email === cred.email && tokenCache.vence - 60_000 > Date.now()) return tokenCache.token;
  if (tokenEnCurso) return tokenEnCurso;
  tokenEnCurso = (async () => {
    const iat = Math.floor(Date.now() / 1000);
    // `aud` es siempre la dirección real del token: es lo que Google exige.
    const assertion = firmarJwt({ iss: cred.email, scope: ALCANCE, aud: TOKEN_GOOGLE, iat, exp: iat + 3600 }, cred.llave);
    const r = await fetch(direccionesGoogle().token, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
      signal: AbortSignal.timeout(ESPERA_MS),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || typeof j.access_token !== 'string') throw new WalletError(`Google no dio acceso (${r.status})`, 'GOOGLE_TOKEN', 502);
    tokenCache = { token: j.access_token, email: cred.email, vence: Date.now() + (Number(j.expires_in) || 3600) * 1000 };
    return tokenCache.token;
  })().finally(() => { tokenEnCurso = null; });
  return tokenEnCurso;
}

async function google(cred, metodo, ruta, cuerpo) {
  const token = await tokenDeAcceso(cred);
  const r = await fetch(`${direccionesGoogle().api}${ruta}`, {
    method: metodo,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
    signal: AbortSignal.timeout(ESPERA_MS),
  });
  if (r.status === 401) tokenCache = null;
  await r.text().catch(() => '');
  return r.status;
}
const ok = (s) => s >= 200 && s < 300;

// ── Lo que se le manda a Google ─────────────────────────────────────────
const limpio = (s) => String(s || '').replace(/[^A-Za-z0-9._-]/g, '');
export const idClase = (issuerId, negocioId) => `${issuerId}.xabor-rewards-${limpio(negocioId)}`;
export const idObjeto = (issuerId, tarjetaId) => `${issuerId}.xabor-tarjeta-${limpio(tarjetaId)}`;
const corto = (s, n) => String(s || '').trim().replace(/\s+/g, ' ').slice(0, n);
const agrupar = (c) => `${c.slice(0, 4)} ${c.slice(4, 8)} ${c.slice(8)}`;
const huellaDe = (o) => createHash('sha256').update(JSON.stringify(o)).digest('hex');

function urlPublica() {
  return String(process.env.PUBLIC_URL || 'https://xabor.mx').trim().replace(/\/+$/, '');
}
// Google pide una dirección completa para el logo. El de la tienda si es
// público; si no tiene, el de Xabor.
function logoAbsoluto(logo) {
  const l = String(logo || '');
  if (/^https:\/\/[^\s"'<>]+$/i.test(l)) return l;
  if (/^\/[^\s"'<>]*$/.test(l) && !l.startsWith('//')) return `${urlPublica()}${l}`;
  return `${urlPublica()}/logo.png`;
}

export function claseDeseada(cred, neg) {
  const nombre = corto(neg.negocio.nombre, 40) || 'Xabor';
  return {
    id: idClase(cred.issuerId, neg.negocioId),
    issuerName: nombre,
    programName: corto(neg.programa.nombre, 40) || 'Rewards',
    programLogo: {
      sourceUri: { uri: logoAbsoluto(neg.negocio.logo) },
      contentDescription: { defaultValue: { language: 'es-MX', value: `Logo de ${nombre}` } },
    },
    hexBackgroundColor: (neg.negocio.color || '#111827').toLowerCase(),
    countryCode: 'MX',
    accountNameLabel: 'Nombre',
    accountIdLabel: 'Tarjeta',
    multipleDevicesAndHoldersAllowedStatus: 'ONE_USER_ALL_DEVICES',
    reviewStatus: 'UNDER_REVIEW',
  };
}

const pesosGoogle = (v) => `$${Number.isInteger(v) ? v.toLocaleString('es-MX') : Number(v || 0).toFixed(2)}`;

/**
 * Modo visitas (migración 183; cupón desde el 4-dic): el saldo es «4 de 10»
 * (texto, Google lo admite), o «$100 listo» con el cupón completo, y los
 * módulos dicen el cupón, lo que falta y las reglas. Google no tiene estilo
 * de cupón para esta clase: aquí el cupón es solo texto.
 */
// 187: el cupón como lo configuró el negocio. Con 'pesos' y sin nombre
// propio, las frases de siempre (el objeto de Google no cambia).
function cuponGoogle(v) {
  const info = v?.premioInfo;
  if (!info || info.clasico) {
    const premio = pesosGoogle(Number(v?.premio) || 0);
    return { clasico: true, nombre: `${premio} de descuento`, saldo: `${premio} listo`, condicion: '' };
  }
  return { clasico: false, nombre: info.nombre, saldo: '¡Listo!', condicion: info.condicion ? ` ${info.condicion}` : '' };
}

// 188: la tarjeta con escalera (o con un cupón de escalón guardado) dice sus
// cupones listos y el siguiente premio. Sin eso, el objeto de siempre.
const enVisitas = (n) => (n === 1 ? '1 visita' : `${n} visitas`);

function modulosDeEscalera(v) {
  const minima = Number(v.compraMinima) || 0;
  const listos = v.cupones || [];
  const sig = siguientePremioDe(v);
  const mods = [];
  if (listos.length) {
    mods.push({
      id: 'premio',
      header: listos.length === 1 ? '¡Tu cupón está listo!' : `¡Tienes ${listos.length} cupones listos!`,
      body: listos.length === 1
        ? `${listos[0].premio.nombre}: pídelo en caja en tu próxima compra.${listos[0].premio.condicion ? ` ${listos[0].premio.condicion}` : ''}`
        : `${listos.map((c) => c.premio.nombre).join(' · ')}: pídelos en caja, uno por compra.`,
    });
  }
  if (sig) {
    mods.push({
      id: 'siguiente', header: 'Siguiente premio',
      body: `${sig.nombre} en ${enVisitas(sig.faltan)}.${sig.condicion ? ` ${sig.condicion}` : ''}`,
    });
  }
  if (v.escalera) {
    mods.push({
      id: 'escalera', header: 'Premios de tu tarjeta',
      body: v.escalones.map((s) => `${enVisitas(s.visitas)}: ${s.premio.nombre}`).join('\n'),
    });
  }
  mods.push({
    id: 'reglas', header: 'Cómo funciona',
    body: `${minima > 0 ? `Cada compra de ${pesosGoogle(minima)} o más` : 'Cada compra'} suma una visita (una por día). Muestra esta tarjeta en caja.`,
  });
  return mods;
}

function modulosDeVisitas(v) {
  if (conEscalera(v)) return modulosDeEscalera(v);
  const c = cuponGoogle(v);
  const minima = Number(v.compraMinima) || 0;
  const mods = [{
    id: 'premio',
    header: v.premios > 0 ? '¡Tu cupón está listo!' : 'Tu cupón',
    body: v.premios > 0
      ? `${c.nombre}: pídelo en caja en tu próxima compra.${c.condicion}`
      : `${c.nombre} al juntar ${v.meta} visitas. Te ${v.faltan === 1 ? 'falta 1 visita' : `faltan ${v.faltan} visitas`}.${c.condicion}`,
  }, {
    id: 'reglas', header: 'Cómo funciona',
    body: `${minima > 0 ? `Cada compra de ${pesosGoogle(minima)} o más` : 'Cada compra'} suma una visita (una por día). Muestra esta tarjeta en caja.`,
  }];
  return mods;
}

/** Lo que Google muestra grande: «4 de 10», o «$100 listo». */
export function saldoGoogleDeVisitas(v) {
  // 188: con escalera, lo grande son los sellos de la vuelta (la tarjeta
  // vuelve a 0); los cupones van en el saldo secundario.
  if (conEscalera(v)) return { label: 'Visitas', balance: { string: `${v.sellos} de ${v.meta}` } };
  return v.premios > 0
    ? { label: 'Tu cupón', balance: { string: cuponGoogle(v).saldo } }
    : { label: 'Visitas', balance: { string: `${v.sellos} de ${v.meta}` } };
}

export function objetoDeseado(cred, { negocioId, tarjetaId, codigo, nombre, puntos, nivel, programa, visitas, cupones }) {
  const v = visitasDeTarjeta({ programa, puntos, visitas, cupones });
  if (v) {
    return {
      id: idObjeto(cred.issuerId, tarjetaId),
      classId: idClase(cred.issuerId, negocioId),
      state: 'ACTIVE',
      accountName: corto(nombre, 40) || 'Cliente',
      accountId: agrupar(codigo),
      loyaltyPoints: saldoGoogleDeVisitas(v),
      // 188: cuántos cupones tiene listos (solo con escalera y si hay).
      ...(conEscalera(v) && v.cupones.length
        ? { secondaryLoyaltyPoints: { label: 'Cupones listos', balance: { int: v.cupones.length } } }
        : {}),
      barcode: { type: 'QR_CODE', value: codigo, alternateText: agrupar(codigo) },
      textModulesData: modulosDeVisitas(v),
    };
  }
  const textoNivel = nivel
    ? `${nivel.emoji || ''} ${nivel.nombre || ''}`.trim() + (nivel.siguiente ? ` · faltan ${nivel.falta} pts para ${nivel.siguiente}` : '')
    : '';
  return {
    id: idObjeto(cred.issuerId, tarjetaId),
    classId: idClase(cred.issuerId, negocioId),
    state: 'ACTIVE',
    accountName: corto(nombre, 40) || 'Cliente',
    accountId: agrupar(codigo),
    loyaltyPoints: { label: 'Puntos', balance: { int: Number(puntos) || 0 } },
    barcode: { type: 'QR_CODE', value: codigo, alternateText: agrupar(codigo) },
    textModulesData: textoNivel ? [{ id: 'nivel', header: 'Nivel', body: textoNivel }] : [],
  };
}

// La clase se crea una vez y se pone al día cuando cambia su huella (nombre,
// logo, color o programa del negocio).
async function asegurarClase(cred, neg) {
  const deseada = claseDeseada(cred, neg);
  const { reviewStatus, ...visible } = deseada;
  const huella = huellaDe(visible);
  const { rows: [fila] } = await pool.query(
    `SELECT clase_id, huella FROM rewards_wallet_clases WHERE negocio_id = $1 AND proveedor = 'google'`, [neg.negocioId]);
  if (fila && fila.clase_id === deseada.id && fila.huella === huella) return deseada.id;
  const ruta = `/loyaltyClass/${encodeURIComponent(deseada.id)}`;
  let s;
  if (fila && fila.clase_id === deseada.id) {
    s = await google(cred, 'PATCH', ruta, deseada);
    if (s === 404) s = await google(cred, 'POST', '/loyaltyClass', deseada);
  } else {
    s = await google(cred, 'POST', '/loyaltyClass', deseada);
    if (s === 409) s = await google(cred, 'PATCH', ruta, deseada);
  }
  if (!ok(s)) throw new WalletError(`Google rechazó la clase (${s})`, 'GOOGLE_CLASE', 502);
  await pool.query(
    `INSERT INTO rewards_wallet_clases (negocio_id, proveedor, clase_id, huella) VALUES ($1, 'google', $2, $3)
     ON CONFLICT (negocio_id, proveedor) DO UPDATE SET clase_id = $2, huella = $3, actualizada_at = NOW()`,
    [neg.negocioId, deseada.id, huella]);
  return deseada.id;
}

// Crea el objeto o lo pone al día. Devuelve el código HTTP final.
async function enviarObjeto(cred, objeto) {
  const ruta = `/loyaltyObject/${encodeURIComponent(objeto.id)}`;
  let s = await google(cred, 'PATCH', ruta, objeto);
  if (s === 404) {
    s = await google(cred, 'POST', '/loyaltyObject', objeto);
    if (s === 409) s = await google(cred, 'PATCH', ruta, objeto);
  }
  return s;
}

async function anotarEnvio(paseId, { estado, puntos, huella }) {
  await pool.query(
    `UPDATE rewards_wallet_pases
        SET estado_enviado = $2, puntos_enviados = $3, huella = $4,
            sincronizado_at = NOW(), intentos_fallidos = 0, ultimo_error = NULL
      WHERE id = $1`, [paseId, estado, puntos, huella]);
}
async function anotarFallo(paseId, mensaje) {
  await pool.query(
    `UPDATE rewards_wallet_pases
        SET intentos_fallidos = intentos_fallidos + 1, ultimo_error = $2, sincronizado_at = NOW()
      WHERE id = $1`, [paseId, String(mensaje || 'error').slice(0, 200)]);
}

/**
 * «Agregar a Google Wallet» desde la página de la tarjeta. Devuelve
 * { url } con el enlace de Google. NO_DISPONIBLE (404) si el negocio no lo
 * ofrece o la tarjeta no abre; GOOGLE_* (502) si Google falló.
 */
export async function enlaceGoogleWallet(texto) {
  const cred = credencialesGoogle();
  const noDisponible = new WalletError('Google Wallet no está disponible para esta tarjeta', 'NO_DISPONIBLE', 404);
  if (!cred) throw noDisponible;
  const d = await datosTarjetaVigente(texto);
  if (!d || d.programa.pausado || !await leerBandera(d.negocioId, CLAVE_WALLET_GOOGLE)) throw noDisponible;

  await asegurarClase(cred, d);
  const objeto = objetoDeseado(cred, d);
  await pool.query(
    `INSERT INTO rewards_wallet_pases (tarjeta_id, proveedor, objeto_id) VALUES ($1, 'google', $2)
     ON CONFLICT (tarjeta_id, proveedor) DO NOTHING`, [d.tarjetaId, objeto.id]);
  const { rows: [pase] } = await pool.query(
    `SELECT id, huella, estado_enviado FROM rewards_wallet_pases WHERE tarjeta_id = $1 AND proveedor = 'google'`, [d.tarjetaId]);
  const huella = huellaDe(objeto);
  if (pase.huella !== huella || pase.estado_enviado !== 'ACTIVE') {
    const s = await enviarObjeto(cred, objeto);
    if (!ok(s)) {
      await anotarFallo(pase.id, `objeto ${s}`);
      throw new WalletError(`Google rechazó el pase (${s})`, 'GOOGLE_OBJETO', 502);
    }
    await anotarEnvio(pase.id, { estado: 'ACTIVE', puntos: d.puntos, huella });
  }

  let origen = 'xabor.mx';
  try { origen = new URL(urlPublica()).host; } catch { /* se queda xabor.mx */ }
  const jwt = firmarJwt({
    iss: cred.email, aud: 'google', typ: 'savetowallet', iat: Math.floor(Date.now() / 1000),
    origins: [origen], payload: { loyaltyObjects: [{ id: objeto.id }] },
  }, cred.llave);
  return { url: `${PREFIJO_GUARDAR}${jwt}` };
}

// ── Avisos al teléfono (migración 185) ──────────────────────────────────
// Google no avisa cuando cambia el saldo (y si lo hiciera gastaría el cupo):
// los avisos van con addMessage. TEXT_AND_NOTIFY avisa; Google deja 3 por
// pase cada 24 h y después responde QuotaExceededException. Entonces se
// agrega como TEXT: se ve en la tarjeta, sin aviso. Devuelve 'avisado',
// 'sin_aviso' o 'error'.
export async function agregarMensajeGoogle(cred, objetoId, { id, header, body }) {
  const ruta = `/loyaltyObject/${encodeURIComponent(objetoId)}/addMessage`;
  const cuerpo = (messageType) => ({ message: { id, header, body, messageType } });
  const s = await google(cred, 'POST', ruta, cuerpo('TEXT_AND_NOTIFY'));
  if (ok(s)) return 'avisado';
  if (s >= 400 && s < 500 && s !== 401 && s !== 404) {
    const s2 = await google(cred, 'POST', ruta, cuerpo('TEXT'));
    if (ok(s2)) return 'sin_aviso';
  }
  return 'error';
}

/**
 * Lo que un pase de Google tiene pendiente de avisar, ya con su objeto al
 * día: el cupón de visitas que se acaba de completar y el último aviso del
 * negocio (solo a pases que ya existían cuando se mandó). Devuelve cuántas
 * llamadas hizo.
 */
async function avisosDelPase(cred, r, neg, visitas, resumen) {
  let llamadas = 0;
  const v = visitasDeTarjeta({ programa: neg.programa, visitas, cupones: r.cupones || [] });
  if (v && v.premios > 0 && !r.cupon_avisado) {
    llamadas++;
    // 188: con escalera, el nombre del cupón que está listo (el que se
    // cobraría primero).
    const nombreCupon = conEscalera(v) ? v.cupones[0].premio.nombre : cuponGoogle(v).nombre;
    const res = await agregarMensajeGoogle(cred, r.objeto_id, {
      id: `cupon-${Date.now()}`,
      header: '¡Tu cupón está listo!',
      body: `${nombreCupon}: pídelo en caja en tu próxima compra.`,
    });
    if (res === 'error') resumen.errores++;
    else {
      resumen.avisos++;
      await pool.query('UPDATE rewards_wallet_pases SET cupon_avisado = TRUE WHERE id = $1', [r.id]);
    }
  } else if (r.cupon_avisado && !(v && v.premios > 0)) {
    // Usó su cupón (o el negocio regresó a puntos): el siguiente se avisa.
    await pool.query('UPDATE rewards_wallet_pases SET cupon_avisado = FALSE WHERE id = $1', [r.id]);
  }
  const m = neg.mensajes?.ultimo;
  if (m && BigInt(m.id) > BigInt(r.mensaje_id || 0) && new Date(r.creado) < new Date(m.creado)) {
    llamadas++;
    const res = await agregarMensajeGoogle(cred, r.objeto_id, {
      id: `aviso-${m.id}`, header: corto(neg.negocio?.nombre, 60) || 'Aviso', body: m.texto,
    });
    await anotarResultadoGoogle(m.id, res);
    if (res === 'error') resumen.errores++;
    else {
      resumen.avisos++;
      await pool.query('UPDATE rewards_wallet_pases SET mensaje_id = $2 WHERE id = $1', [r.id, m.id]);
    }
  }
  return llamadas;
}

// ── Sincronización periódica ────────────────────────────────────────────
// Todos los pases de Google con lo que hoy deberían enseñar. La persona se
// resuelve igual que en rewardsTarjeta.personaInscrita (inscrita y vigente,
// 10 dígitos exactos primero, luego la cuenta más vieja).
const SQL_PASES = `
  SELECT p.id, p.objeto_id, p.huella, p.estado_enviado, p.mensaje_id, p.cupon_avisado, p.created_at AS creado,
         t.id::text AS tarjeta_id, t.codigo, t.negocio_id::text AS negocio_id, t.revocada_at,
         per.nombre, per.puntos_balance, per.puntos_acumulados_total, per.visitas_balance,
         cup.cupones
    FROM rewards_wallet_pases p
    JOIN rewards_tarjetas t ON t.id = p.tarjeta_id
    LEFT JOIN LATERAL (
      SELECT a.id AS account_id, COALESCE(a.nombre, cl.nombre) AS nombre, a.puntos_balance, a.puntos_acumulados_total, a.visitas_balance
        FROM rewards_accounts a
        LEFT JOIN clientes_negocio cl ON cl.negocio_id::text = a.tenant_id AND cl.telefono = right(a.telefono, 10)
       WHERE a.tenant_id = t.negocio_id::text AND right(a.telefono, 10) = t.telefono
         AND a.inscrito_at IS NOT NULL
         AND ${sqlCuentaVigente('a')}
       ORDER BY (a.telefono = t.telefono) DESC, a.created_at, a.id
       LIMIT 1) per ON TRUE
    ${SQL_CUPONES_DE_PER}
   WHERE p.proveedor = 'google'
     AND NOT (t.revocada_at IS NOT NULL AND p.estado_enviado = 'EXPIRED')
     AND (p.intentos_fallidos < ${FALLOS_ANTES_DE_ESPACIAR} OR p.sincronizado_at IS NULL
          OR p.sincronizado_at < NOW() - INTERVAL '1 hour')
   ORDER BY p.sincronizado_at NULLS FIRST, p.id
   LIMIT 5000`;

const nombreDePila = (n) => (String(n || '').trim().split(/\s+/)[0] || '').slice(0, 40) || null;

/**
 * Manda a Google lo que cambió. Idempotente y con candado: dos procesos a la
 * vez no mandan dos veces. `maximo` limita las llamadas por vuelta.
 */
export async function sincronizarPasesGoogle({ maximo = 200 } = {}) {
  const cred = credencialesGoogle();
  if (!cred) return { omitido: 'sin_credenciales' };
  const resumen = { revisados: 0, enviados: 0, vencidos: 0, clases: 0, avisos: 0, errores: 0 };
  const client = await pool.connect();
  let candado = false;
  try {
    const { rows: [c] } = await client.query(
      "SELECT pg_try_advisory_lock(hashtextextended('rewards-wallet-google', 0)) AS ok");
    candado = c.ok;
    if (!candado) return { omitido: 'en_curso' };
    const { rows } = await client.query(SQL_PASES);
    resumen.revisados = rows.length;

    // Por negocio: ¿se puede poner al día? (bandera de Google, tarjeta
    // encendida, negocio activo, programa no pausado). Lo de una tarjeta
    // reemitida se vence igual: ese pase ya no vale en caja.
    const negocios = new Map();
    for (const nid of new Set(rows.map((r) => r.negocio_id))) {
      let neg = null;
      try {
        if (await leerBandera(nid, CLAVE_WALLET_GOOGLE)) {
          const n = await datosNegocioTarjeta(nid);
          if (n && !n.programa.pausado) neg = n;
        }
      } catch (e) { console.error(`[RewardsWallet] negocio ${nid}: ${e.message}`); }
      negocios.set(nid, neg);
    }

    let llamadas = 0;
    for (const neg of negocios.values()) {
      if (!neg || llamadas >= maximo) continue;
      try {
        const { rows: [f] } = await pool.query(
          `SELECT huella FROM rewards_wallet_clases WHERE negocio_id = $1 AND proveedor = 'google'`, [neg.negocioId]);
        const { reviewStatus, ...visible } = claseDeseada(cred, neg);
        if (f?.huella !== huellaDe(visible)) { await asegurarClase(cred, neg); resumen.clases++; llamadas++; }
      } catch (e) { resumen.errores++; console.error(`[RewardsWallet] clase de ${neg.negocioId}: ${e.message}`); }
    }

    for (const r of rows) {
      if (llamadas >= maximo) break;
      const neg = negocios.get(r.negocio_id);
      const vencer = !!r.revocada_at || (neg && r.puntos_balance == null);
      if (!vencer && !neg) continue;
      try {
        if (vencer) {
          if (r.estado_enviado === 'EXPIRED') continue;
          llamadas++;
          const s = await google(cred, 'PATCH', `/loyaltyObject/${encodeURIComponent(r.objeto_id)}`, { state: 'EXPIRED' });
          if (!ok(s) && s !== 404) { await anotarFallo(r.id, `vencer ${s}`); resumen.errores++; continue; }
          await anotarEnvio(r.id, { estado: 'EXPIRED', puntos: null, huella: null });
          resumen.vencidos++;
          continue;
        }
        const nivel = calcularNivel(r.puntos_acumulados_total);
        const objeto = objetoDeseado(cred, {
          negocioId: r.negocio_id, tarjetaId: r.tarjeta_id, codigo: r.codigo, nombre: nombreDePila(r.nombre),
          puntos: parseInt(r.puntos_balance, 10) || 0,
          nivel: { nombre: nivel.nombre, emoji: nivel.emoji, siguiente: nivel.siguiente, falta: nivel.falta },
          programa: neg.programa, visitas: parseInt(r.visitas_balance, 10) || 0, cupones: r.cupones || [],
        });
        const huella = huellaDe(objeto);
        if (r.huella !== huella || r.estado_enviado !== 'ACTIVE') {
          llamadas++;
          const s = await enviarObjeto(cred, objeto);
          if (!ok(s)) { await anotarFallo(r.id, `objeto ${s}`); resumen.errores++; continue; }
          await anotarEnvio(r.id, { estado: 'ACTIVE', puntos: parseInt(r.puntos_balance, 10) || 0, huella });
          resumen.enviados++;
        }
        llamadas += await avisosDelPase(cred, r, neg, parseInt(r.visitas_balance, 10) || 0, resumen);
      } catch (e) {
        resumen.errores++;
        await anotarFallo(r.id, e instanceof WalletError ? e.message : 'sin respuesta de Google').catch(() => {});
      }
    }
  } finally {
    if (candado) await client.query("SELECT pg_advisory_unlock(hashtextextended('rewards-wallet-google', 0))").catch(() => {});
    client.release();
  }
  if (resumen.enviados || resumen.vencidos || resumen.clases || resumen.avisos || resumen.errores) {
    console.log(`[RewardsWallet] Google: ${JSON.stringify(resumen)}`);
  }
  return resumen;
}

// Solo para las suites: olvidar el token y las credenciales leídas.
export function _reiniciarParaPruebas() { tokenCache = null; tokenEnCurso = null; cacheCred = { fuente: null, valor: null }; }
