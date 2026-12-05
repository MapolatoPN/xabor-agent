// ─── La tarjeta de Rewards en Apple Wallet (Fase 3 de la tarjeta digital) ──
//
// Archivo nuevo a propósito (CLAUDE.md: módulos nuevos en archivos nuevos).
// Apple Wallet es OTRA forma de llevar la misma tarjeta de la Fase 1: el pase
// lleva el mismo código XR… en su QR, así que la caja lo reconoce igual que la
// página. Los puntos siguen viviendo en rewards_accounts.
//
// Cómo funciona con Apple (sin servicios de terceros):
//   · El pase es un archivo .pkpass: un zip con pass.json, las imágenes, un
//     manifest.json con el SHA-1 de cada archivo y la firma PKCS#7 de ese
//     manifiesto, hecha con el certificado «Pass Type ID» de Xabor.
//   · «Agregar a Apple Wallet» descarga ese archivo y el iPhone lo guarda.
//   · El pase trae la dirección del servicio web (webServiceURL) y una llave
//     propia (authenticationToken). Con ella el iPhone se registra aquí.
//   · Cada 5 minutos el servidor mira qué pases cambiaron (saldo, nombre,
//     nivel, aspecto del negocio) y avisa a esos iPhones por APNs con un
//     mensaje vacío; el iPhone pide entonces el pase nuevo. Una tarjeta
//     reemitida o una persona desinscrita deja el pase anulado.
//     Nunca corre en el camino de una venta.
//
// LO QUE ESTE MÓDULO GARANTIZA:
//
//   · Apagado por omisión, en dos llaves: sin APPLE_WALLET_CREDENCIALES en el
//     servidor no se firma ni se avisa nada, y sin rewards_wallet_apple_v1 =
//     'true' en `configuracion` el negocio no ofrece el botón. Además hacen
//     falta la tarjeta encendida (Fase 1) y el programa activo.
//   · Al pase y a Apple nunca va el teléfono: el pase lleva el nombre de pila,
//     los puntos, el nivel y el código de la tarjeta.
//   · La llave privada nunca se escribe en logs ni en respuestas.
//   · Cada pase solo se deja leer, registrar o borrar con SU llave.
//   · Un error de APNs no rompe nada: el aviso se reintenta en la siguiente
//     vuelta (después de 5 fallos seguidos, una vez por hora).
import {
  createHash, createPrivateKey, randomBytes, timingSafeEqual, X509Certificate,
} from 'crypto';
import http2 from 'http2';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import forge from 'node-forge';
import AdmZip from 'adm-zip';
import sharp from 'sharp';
import { pool } from './database.js';
import { sqlCuentaVigente, calcularNivel, esModoVisitas, conEscalera, siguientePremioDe, cuponDe } from './rewardsService.js';
import { esEntornoProductivo } from './entornoProductivo.js';
import { leerBandera, datosNegocioTarjeta, datosTarjetaVigente, visitasDeTarjeta, SQL_CUPONES_DE_PER } from './rewardsTarjeta.js';
import { VERSION_DISENO, VERDE_CUPON, nombresDelPase, siluetaDe, franjaPng } from './rewardsWalletFranja.js';

export const CLAVE_WALLET_APPLE = 'rewards_wallet_apple_v1';
export const RUTA_SERVICIO_APPLE = '/api/wallet-apple';
const APNS = 'https://api.push.apple.com';
const ESPERA_MS = 10_000;
const FALLOS_ANTES_DE_ESPACIAR = 5;
export const MAX_DISPOSITIVOS_POR_PASE = 10;
const MAX_LOGO_BYTES = 3 * 1024 * 1024;

const __dirname = dirname(fileURLToPath(import.meta.url));
const ICONO_XABOR = join(__dirname, '../../public/brand/xabor-icono-512.png');

export class WalletAppleError extends Error {
  constructor(mensaje, codigo, status = 400) {
    super(mensaje); this.codigo = codigo; this.status = status;
  }
}

// La dirección de APNs solo se cambia FUERA de producción (las suites apuntan
// a un APNs simulado con su propio certificado). En producción, siempre la de
// Apple y verificando su certificado.
export function direccionesApple() {
  const prod = esEntornoProductivo();
  const prueba = !prod && process.env.XABOR_AWALLET_APNS ? process.env.XABOR_AWALLET_APNS : null;
  return { apns: prueba || APNS, prueba: !!prueba };
}

function urlPublica() {
  return String(process.env.PUBLIC_URL || 'https://xabor.mx').trim().replace(/\/+$/, '');
}
const sha1 = (b) => createHash('sha1').update(b).digest('hex');
const sha256 = (b) => createHash('sha256').update(b).digest('hex');

// ── Credenciales ────────────────────────────────────────────────────────
// APPLE_WALLET_CREDENCIALES es un JSON (tal cual o en Base64) que arma
// scripts/apple-wallet-preparar.mjs en la computadora de quien administra:
//   { pass_type_id, team_id, certificado (PEM), llave (PEM), wwdr (PEM) }
// Se revisa una vez por valor: la llave debe ser la del certificado, el
// certificado debe haberlo emitido el WWDR de Apple, debe ser de ese Pass
// Type ID y de ese equipo, y no estar vencido. Si algo falla, Apple Wallet
// queda apagado y el log dice QUÉ falló, nunca el contenido.
const OID_UID = '0.9.2342.19200300.100.1.1';
let cacheCred = { fuente: null, valor: null };

function revisarCredenciales(j) {
  const mal = (motivo) => { const e = new Error(motivo); e.motivo = motivo; throw e; };
  const passTypeId = String(j?.pass_type_id || '').trim();
  const teamId = String(j?.team_id || '').trim();
  if (!/^pass(\.[A-Za-z0-9-]+)+$/.test(passTypeId)) mal('pass_type_id');
  if (!/^[A-Z0-9]{10}$/.test(teamId)) mal('team_id');
  let cert, llave, wwdr;
  try { cert = new X509Certificate(String(j.certificado || '')); } catch { mal('certificado'); }
  try { llave = createPrivateKey(String(j.llave || '')); } catch { mal('llave'); }
  try { wwdr = new X509Certificate(String(j.wwdr || '')); } catch { mal('wwdr'); }
  if (llave.asymmetricKeyType !== 'rsa') mal('la llave no es RSA');
  if (!cert.checkPrivateKey(llave)) mal('la llave no es la del certificado');
  if (!cert.checkIssued(wwdr) || !cert.verify(wwdr.publicKey)) mal('el certificado no lo emitió ese WWDR');
  const vence = cert.validToDate || new Date(cert.validTo);
  if (!(vence.getTime() > Date.now())) mal('el certificado está vencido');
  const certForge = forge.pki.certificateFromPem(cert.toString());
  const uid = certForge.subject.getField({ type: OID_UID })?.value;
  const ou = certForge.subject.getField('OU')?.value;
  if (uid !== passTypeId) mal('el certificado es de otro Pass Type ID');
  if (ou !== teamId) mal('el certificado es de otro equipo');
  return {
    passTypeId, teamId, vence,
    certPem: cert.toString(),
    llavePem: llave.export({ type: 'pkcs8', format: 'pem' }),
    certForge,
    wwdrForge: forge.pki.certificateFromPem(wwdr.toString()),
    llaveForge: forge.pki.privateKeyFromPem(llave.export({ type: 'pkcs1', format: 'pem' })),
  };
}

export function credencialesApple() {
  const crudo = String(process.env.APPLE_WALLET_CREDENCIALES || '').trim();
  const fuente = `${crudo.length}|${sha256(crudo)}`;
  if (cacheCred.fuente === fuente) return cacheCred.valor;
  let valor = null;
  if (crudo) {
    let motivo = 'formato';
    try {
      const texto = crudo.startsWith('{') ? crudo : Buffer.from(crudo, 'base64').toString('utf8');
      valor = revisarCredenciales(JSON.parse(texto));
    } catch (e) { valor = null; motivo = e?.motivo || 'formato'; }
    if (!valor) {
      console.error(`[RewardsWallet] APPLE_WALLET_CREDENCIALES no son válidas (${motivo}): Apple Wallet queda apagado`);
    }
  }
  cacheCred = { fuente, valor };
  return valor;
}

/** ¿Este negocio ofrece Apple Wallet? Nunca lanza. */
export async function appleWalletDisponible(negocioId) {
  try {
    return !!credencialesApple() && await leerBandera(negocioId, CLAVE_WALLET_APPLE);
  } catch { return false; }
}

// ── Imágenes del pase ───────────────────────────────────────────────────
// Apple exige el icono (29, 58 y 87 px). Salen del logo de la tienda si es
// una dirección pública; si no hay o no se puede bajar, del icono de Xabor.
// El pase vigente (diseño 2) lleva además la franja: el logo grande, en
// blanco y sin fondo (rewardsWalletFranja.js). El pase anulado conserva el
// diseño de antes, con el logo chico arriba a la izquierda (hasta 160×50
// puntos).
const ICONOS = [['icon.png', 29], ['icon@2x.png', 58], ['icon@3x.png', 87]];
const LOGOS = [['logo.png', 160, 50], ['logo@2x.png', 320, 100], ['logo@3x.png', 480, 150]];
const cacheImagenes = new Map();
const cacheFranjas = new Map();
const VIDA_OK = 6 * 3600_000;
const VIDA_FALLO = 15 * 60_000;

function direccionLogo(logo) {
  const l = String(logo || '');
  if (/^https:\/\/[^\s"'<>]+$/i.test(l)) return l;
  if (/^\/[^\s"'<>]*$/.test(l) && !l.startsWith('//')) return `${urlPublica()}${l}`;
  return null;
}

// En producción, solo https y nunca hacia la red interna.
function hostPermitido(u) {
  const prod = esEntornoProductivo();
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && !prod)) return false;
  if (!prod) return true;
  const h = u.hostname.toLowerCase();
  if (h === 'localhost' || /\.(localhost|local|internal)$/.test(h) || h.startsWith('[')) return false;
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    if (a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
        || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)) return false;
  }
  return true;
}

async function descargarLogo(url) {
  let u = new URL(url);
  for (let saltos = 0; saltos < 4; saltos++) {
    if (!hostPermitido(u)) return null;
    const r = await fetch(u, { redirect: 'manual', signal: AbortSignal.timeout(5000), headers: { Accept: 'image/*' } });
    if (r.status >= 300 && r.status < 400 && r.headers.get('location')) {
      await r.body?.cancel().catch(() => {});
      u = new URL(r.headers.get('location'), u);
      continue;
    }
    if (!r.ok || !r.body || !/^image\//i.test(r.headers.get('content-type') || '')) {
      await r.body?.cancel().catch(() => {});
      return null;
    }
    const trozos = [];
    let total = 0;
    for await (const t of r.body) {
      total += t.length;
      if (total > MAX_LOGO_BYTES) return null;
      trozos.push(Buffer.from(t));
    }
    return Buffer.concat(trozos);
  }
  return null;
}

async function hacerImagenes(fuente) {
  const op = { limitInputPixels: 40_000_000 };
  const out = {};
  for (const [n, s] of ICONOS) {
    out[n] = await sharp(fuente, op).resize(s, s, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
  }
  for (const [n, w, h] of LOGOS) out[n] = await sharp(fuente, op).resize(w, h, { fit: 'inside' }).png().toBuffer();
  return out;
}

let imagenesXabor = null;
function imagenesDeXabor() {
  if (!imagenesXabor) imagenesXabor = hacerImagenes(ICONO_XABOR).catch((e) => { imagenesXabor = null; throw e; });
  return imagenesXabor;
}

// { imgs, silueta }: las imágenes de siempre y la figura del logo para la
// franja (null si no hay logo o no se deja recortar). Una descarga por logo
// cada 6 horas.
async function logoDe(logo) {
  const url = direccionLogo(logo);
  if (!url) return { imgs: await imagenesDeXabor(), silueta: null };
  const c = cacheImagenes.get(url);
  if (c && c.vence > Date.now()) return c.promesa;
  if (cacheImagenes.size > 200) cacheImagenes.clear();
  const entrada = { vence: Date.now() + VIDA_FALLO, promesa: null };
  entrada.promesa = (async () => {
    try {
      const b = await descargarLogo(url);
      if (b) {
        const imgs = await hacerImagenes(b);
        let silueta = null;
        try { silueta = await siluetaDe(b); } catch { silueta = null; }
        entrada.vence = Date.now() + VIDA_OK;
        return { imgs, silueta };
      }
    } catch { /* cae al de Xabor */ }
    entrada.vence = Date.now() + VIDA_FALLO;
    return { imgs: await imagenesDeXabor(), silueta: null };
  })();
  cacheImagenes.set(url, entrada);
  return entrada.promesa;
}

/**
 * Las imágenes del .pkpass. Sin `diseno`: icono y logo chico (el pase
 * anulado). Con `diseno` (el de disenoDelPase): icono y franja.
 */
export async function imagenesDe(logo, diseno = null) {
  const { imgs, silueta } = await logoDe(logo);
  if (!diseno) return imgs;
  const iconos = Object.fromEntries(ICONOS.map(([n]) => [n, imgs[n]]));
  const clave = `${silueta?.huella || 'letras'}|${JSON.stringify(diseno)}`;
  let franja = cacheFranjas.get(clave);
  if (!franja) {
    if (cacheFranjas.size > 200) cacheFranjas.clear();
    // Si dibujar falla, el pase sale igual: con el nombre en letras o, en
    // último caso, sin franja (y se vuelve a intentar la siguiente vez).
    franja = (async () => {
      try { return await franjaPng(silueta, diseno); } catch { /* sigue */ }
      if (silueta) { try { return await franjaPng(null, diseno); } catch { /* sigue */ } }
      cacheFranjas.delete(clave);
      console.error('[RewardsWallet] Apple: no se pudo dibujar la franja; el pase sale sin ella');
      return {};
    })();
    cacheFranjas.set(clave, franja);
  }
  return { ...iconos, ...(await franja) };
}

// ── El pase ─────────────────────────────────────────────────────────────
const corto = (s, n) => String(s || '').trim().replace(/\s+/g, ' ').slice(0, n);
const agrupar = (c) => `${c.slice(0, 4)} ${c.slice(4, 8)} ${c.slice(8)}`;
const nombreDePila = (n) => (String(n || '').trim().split(/\s+/)[0] || '').slice(0, 40) || null;
const dinero = (v) => `$${Number.isInteger(v) ? v.toLocaleString('es-MX') : v.toFixed(2)}`;

function colores(hex) {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(String(hex || '')) || [null, '11', '18', '27'];
  const [r, g, b] = [m[1], m[2], m[3]].map((x) => parseInt(x, 16));
  const claro = (r * 299 + g * 587 + b * 114) / 1000 > 160;
  return {
    backgroundColor: `rgb(${r}, ${g}, ${b})`,
    foregroundColor: claro ? 'rgb(17, 24, 39)' : 'rgb(255, 255, 255)',
    labelColor: claro ? 'rgb(75, 85, 99)' : 'rgb(255, 255, 255)',
  };
}

/**
 * Lo que la franja dibuja, sacado de los mismos datos que el pase: el fondo y
 * la tinta del pase, la etiqueta («REWARDS») y el nombre corto, que va en
 * letras si el logo no se deja recortar. Entra en la huella: si cambia (el
 * nombre del programa, por ejemplo), los iPhones reciben el pase nuevo.
 */
export function disenoDelPase(datos) {
  const negocio = datos?.negocio || {};
  const { nombre, etiqueta } = nombresDelPase(corto(negocio.nombre, 60) || 'Xabor', corto(datos?.programa?.nombre, 30) || 'Rewards');
  const v = visitasDeTarjeta(datos);
  const c = coloresDelPase(negocio, v);
  const diseno = { version: VERSION_DISENO, fondo: c.backgroundColor, tinta: c.foregroundColor, etiqueta, nombre };
  // Modo visitas: la franja es la del cupón (los sellos, o «¡CUPÓN LISTO!»).
  // En modo puntos el diseño queda idéntico al de siempre (la huella de esos
  // pases no cambia).
  if (v) {
    diseno.sellos = { llenos: v.sellos, meta: v.meta };
    // 187: el cupón de pesos de siempre deja el diseño (y la huella) igual;
    // otro tipo o un nombre propio llevan su nombre a la franja.
    const t = textosCupon(v);
    diseno.cupon = t.clasico ? { premio: t.corto } : { premio: t.corto, nombre: t.nombre };
    // 188: con escalera, los sellos de cada escalón llevan su premio. Sin
    // escalera el diseño no cambia (ni la huella).
    if (v.escalera) {
      diseno.sellos.marcas = v.escalones.filter((s) => !s.final).map((s) => ({ en: s.visitas, premio: s.premio.corto }));
    }
  }
  return diseno;
}

/**
 * Las frases del cupón en el pase (187). Con 'pesos' y sin nombre propio,
 * las de siempre, con el mismo formato de pesos (ninguna huella cambia).
 */
export function textosCupon(v) {
  const info = v?.premioInfo;
  if (!info || info.clasico) {
    const premio = dinero(Number(v?.premio) || 0);
    return { clasico: true, corto: premio, nombre: `${premio} de descuento`,
      cuponDe: `cupón de ${premio}`, unCupon: `un cupón de ${premio} de descuento`, condicion: '' };
  }
  return { clasico: false, corto: info.corto, nombre: info.nombre,
    cuponDe: `cupón «${info.nombre}»`, unCupon: `el cupón «${info.nombre}»`,
    condicion: info.condicion ? ` ${info.condicion}` : '' };
}

// Los colores del pase: los del negocio; en visitas, con el cupón listo, el
// verde del cupón (Mario, 4-dic: que se note que ya se puede cobrar).
function coloresDelPase(negocio, v) {
  if (v && v.premios > 0) {
    return { backgroundColor: VERDE_CUPON, foregroundColor: 'rgb(255, 255, 255)', labelColor: 'rgb(220, 252, 231)' };
  }
  return colores(negocio?.color);
}

/**
 * El pass.json de una tarjeta. `datos` = { negocio, programa, codigo, nombre,
 * puntos, nivel } (como lo da datosTarjetaVigente); con `anulado` el pase
 * dice que ya no vale y no lleva QR.
 *
 * Diseño 2 (aprobado por Mario el 4-dic-2026): arriba a la izquierda el
 * nombre corto («Mapolato») y a la derecha los PUNTOS, que es lo único que se
 * ve con los pases apilados; en medio la franja con el logo; abajo, en una
 * fila, nombre, nivel y lo que falta para el siguiente; luego el QR.
 */
export function paseDeseado(cred, { serial, token, datos, anulado = false }) {
  const negocio = datos?.negocio || {};
  const nombreNegocio = corto(negocio.nombre, 60) || 'Xabor';
  const programa = corto(datos?.programa?.nombre, 30) || 'Rewards';
  const base = {
    formatVersion: 1,
    passTypeIdentifier: cred.passTypeId,
    teamIdentifier: cred.teamId,
    serialNumber: serial,
    webServiceURL: `${urlPublica()}${RUTA_SERVICIO_APPLE}`,
    authenticationToken: token,
    organizationName: nombreNegocio,
    description: `Tarjeta de puntos de ${nombreNegocio}`,
    ...colores(negocio.color),
    sharingProhibited: true,
  };
  if (anulado) {
    return {
      ...base,
      logoText: programa,
      voided: true,
      storeCard: {
        primaryFields: [{ key: 'estado', label: 'TARJETA', value: 'Ya no es válida' }],
        backFields: [{
          key: 'aviso', label: 'Esta tarjeta ya no es válida',
          value: `Pide una nueva en el negocio o en «Mi cuenta» de la tienda. ${esModoVisitas(datos?.programa?.config) ? 'Tus visitas no se pierden.' : 'Tus puntos no se pierden.'}`,
        }],
      },
    };
  }
  const visitas = visitasDeTarjeta(datos);
  if (visitas) return paseDeVisitas(base, datos, visitas);
  const nivel = datos.nivel || {};
  const config = datos.programa?.config || {};
  // Los mismos números que la página de la tarjeta (tarjetaPublica).
  const canjeMinimo = parseInt(config.canje_minimo, 10) || 100;
  const valorPunto = parseFloat(config.puntos_por_peso) || 0;
  const reverso = [...campoMensaje(datos)];
  if (canjeMinimo && valorPunto) {
    reverso.push({
      key: 'canje', label: 'Cómo usar tus puntos',
      value: `Cada ${canjeMinimo} puntos valen ${dinero(canjeMinimo * valorPunto)} de descuento. Muestra este pase en caja para sumar o canjear.`,
    });
  }
  reverso.push(
    { key: 'tarjeta', label: 'Tarjeta', value: agrupar(datos.codigo) },
    { key: 'saldo', label: 'Saldo', value: 'Se pone al día solo, unos minutos después de cada compra. En caja siempre cuenta el saldo real.' },
  );
  const secundarios = [{ key: 'nombre', label: 'NOMBRE', value: corto(datos.nombre, 40) || 'Cliente' }];
  if (nivel.nombre) secundarios.push({ key: 'nivel', label: 'NIVEL', value: `${nivel.emoji || ''} ${nivel.nombre}`.trim() });
  return {
    ...base,
    logoText: disenoDelPase(datos).nombre,
    barcodes: [{ format: 'PKBarcodeFormatQR', message: datos.codigo, messageEncoding: 'iso-8859-1', altText: agrupar(datos.codigo) }],
    storeCard: {
      headerFields: [{
        key: 'puntos', label: 'PUNTOS', value: Number(datos.puntos) || 0,
        numberStyle: 'PKNumberStyleDecimal', changeMessage: 'Ahora tienes %@ puntos.',
      }],
      // Vacío a propósito: la franja queda limpia, sin texto encima.
      primaryFields: [],
      secondaryFields: secundarios,
      auxiliaryFields: nivel.siguiente
        ? [{ key: 'siguiente', label: `PARA ${String(nivel.siguiente).toUpperCase()}`, value: `faltan ${nivel.falta}` }]
        : [],
      backFields: reverso,
    },
  };
}

const unaOVarias = (n, una, varias) => `${n} ${n === 1 ? una : varias}`;

/**
 * Mensajes a la tarjeta (185): con la bandera encendida, el reverso lleva el
 * último aviso del negocio en un campo que avisa al cambiar («%@»). Antes del
 * primer aviso dice qué llegará ahí; con el primero el texto cambia y el
 * iPhone lo muestra. El campo nunca se quita mientras la bandera siga
 * encendida: quitarlo y volverlo a poner avisaría de nuevo lo mismo. Sin la
 * bandera no hay campo y los pases quedan idénticos.
 */
export function campoMensaje(datos) {
  if (!datos?.mensajes) return [];
  const texto = datos.mensajes.ultimo?.texto;
  const negocio = corto(datos?.negocio?.nombre, 60) || 'el negocio';
  return [{
    key: 'mensaje', label: 'Avisos',
    value: texto || `Aquí te avisaremos de las promociones de ${negocio}.`,
    changeMessage: '%@',
  }];
}

/**
 * Lo último de la tarjeta, en una frase. Es el campo que avisa: cada vez que
 * cambia, el iPhone muestra la frase en la pantalla bloqueada («%@»). Una
 * visita nueva, el cupón listo y el cupón cobrado cambian la frase; una
 * vuelta sin cambios, no.
 */
export function novedadDeVisitas(v) {
  if (conEscalera(v)) return novedadDeEscalera(v);
  const t = textosCupon(v);
  if (v.premios > 0) return `¡Tu ${t.cuponDe} está listo! Pídelo en caja en tu próxima compra.`;
  if (v.sellos > 0) return `Llevas ${v.sellos} de ${v.meta} visitas: te ${v.faltan === 1 ? 'falta 1' : `faltan ${v.faltan}`} para tu ${t.cuponDe}.`;
  return t.clasico
    ? `Junta ${v.meta} visitas y gana ${t.unCupon}.`
    : `Junta ${v.meta} visitas y gana tu cupón: ${t.nombre}.`;
}

/**
 * Modo visitas (183; cupón desde el 4-dic): un pase de estilo «coupon» (la
 * orilla dentada). Arriba a la derecha «VISITAS 4 de 10», o «CUPÓN LISTO»
 * (lo que se ve con los pases apilados); la franja con los sellos; abajo
 * nombre, cupón y lo que falta. Con el cupón listo el pase se pinta de verde
 * y la franja dice «¡CUPÓN LISTO!». El aviso a la pantalla bloqueada lo da
 * el campo «novedad» del reverso (uno por cambio, no dos).
 */
// 188: la novedad con escalera. Lleva los sellos de la vuelta, así cada visita
// cambia la frase (y avisa) aunque haya cupones esperando.
function novedadDeEscalera(v) {
  const listos = v.cupones || [];
  const sig = siguientePremioDe(v);
  const vuelta = `Llevas ${v.sellos} de ${v.meta} visitas`;
  if (listos.length === 1) return `¡Tu ${cuponDe(listos[0].premio)} está listo! Pídelo en caja. ${vuelta}.`;
  if (listos.length > 1) return `¡Tienes ${listos.length} cupones listos! Pídelos en caja, uno por compra. ${vuelta}.`;
  if (v.sellos > 0 && sig) return `${vuelta}: te ${sig.faltan === 1 ? 'falta 1' : `faltan ${sig.faltan}`} para tu cupón «${sig.nombre}».`;
  return sig ? `Junta ${unaOVarias(sig.faltan, 'visita', 'visitas')} y gana tu cupón: ${sig.nombre}.` : `${vuelta}.`;
}

/** «5 visitas: Café gratis · 10 visitas: $100 de descuento». */
function textoEscalera(v) {
  return v.escalones.map((s) => `${unaOVarias(s.visitas, 'visita', 'visitas')}: ${s.premio.nombre}`).join(' · ');
}

// 188: el pase con escalera. Arriba los sellos de la vuelta; abajo los
// cupones listos (o el siguiente premio) y lo que falta. Verde con un cupón
// listo, como siempre.
function paseDeEscalera(base, datos, v) {
  const minima = Number(v.compraMinima) || 0;
  const listos = v.cupones || [];
  const sig = siguientePremioDe(v);
  const reverso = [
    ...campoMensaje(datos),
    { key: 'novedad', label: 'Tu tarjeta', value: novedadDeVisitas(v), changeMessage: '%@' },
    ...(listos.length ? [{
      key: 'cupones', label: listos.length === 1 ? 'Tu cupón listo' : 'Tus cupones listos',
      value: `${listos.map((c) => c.premio.nombre).join(' · ')}. Se usa uno por compra.`,
    }] : []),
    {
      key: 'reglas', label: 'Cómo funciona',
      value: `${minima > 0 ? `Cada compra de ${dinero(minima)} o más` : 'Cada compra'} suma una visita (una por día). Premios: ${v.escalera ? textoEscalera(v) : `${unaOVarias(v.meta, 'visita', 'visitas')}: ${v.premioInfo.nombre}`}. Después del último, tu tarjeta vuelve a empezar. Muestra este pase en caja para sumar tu visita o usar tu cupón.`,
    },
    { key: 'tarjeta', label: 'Tarjeta', value: agrupar(datos.codigo) },
    { key: 'saldo', label: 'Visitas', value: 'Se ponen al día solas, unos minutos después de cada compra. En caja siempre cuenta lo real.' },
  ];
  const premio = listos.length
    ? { key: 'premio', label: listos.length === 1 ? 'CUPÓN LISTO' : 'CUPONES LISTOS', value: listos.length === 1 ? listos[0].premio.nombre : `${listos.length}: pídelos en caja` }
    : { key: 'premio', label: 'SIGUIENTE PREMIO', value: sig ? sig.nombre : v.premioInfo.nombre };
  const estado = !sig
    ? { key: 'estado', label: 'TU CUPÓN', value: '¡Listo! Pídelo en caja' }
    : listos.length
      ? { key: 'estado', label: 'SIGUIENTE PREMIO', value: `${sig.nombre} en ${unaOVarias(sig.faltan, 'visita', 'visitas')}` }
      : { key: 'estado', label: 'TE FALTAN', value: unaOVarias(sig.faltan, 'visita', 'visitas') };
  return {
    ...base,
    ...coloresDelPase(datos?.negocio, v),
    description: `Cupón de visitas de ${base.organizationName}`,
    logoText: disenoDelPase(datos).nombre,
    barcodes: [{ format: 'PKBarcodeFormatQR', message: datos.codigo, messageEncoding: 'iso-8859-1', altText: agrupar(datos.codigo) }],
    coupon: {
      headerFields: [{ key: 'visitas', label: 'VISITAS', value: `${v.sellos} de ${v.meta}` }],
      primaryFields: [],
      secondaryFields: [
        { key: 'nombre', label: 'NOMBRE', value: corto(datos.nombre, 40) || 'Cliente' },
        premio,
      ],
      auxiliaryFields: [estado],
      backFields: reverso,
    },
  };
}

function paseDeVisitas(base, datos, v) {
  if (conEscalera(v)) return paseDeEscalera(base, datos, v);
  const t = textosCupon(v);
  const minima = Number(v.compraMinima) || 0;
  const listo = v.premios > 0;
  const reverso = [
    ...campoMensaje(datos),
    { key: 'novedad', label: 'Tu tarjeta', value: novedadDeVisitas(v), changeMessage: '%@' },
    {
      key: 'reglas', label: 'Cómo funciona',
      value: `${minima > 0 ? `Cada compra de ${dinero(minima)} o más` : 'Cada compra'} suma una visita (una por día). Al juntar ${v.meta} visitas ganas ${t.unCupon}.${t.condicion} Muestra este pase en caja para sumar tu visita o usar tu cupón.`,
    },
    { key: 'tarjeta', label: 'Tarjeta', value: agrupar(datos.codigo) },
    { key: 'saldo', label: 'Visitas', value: 'Se ponen al día solas, unos minutos después de cada compra. En caja siempre cuenta lo real.' },
  ];
  return {
    ...base,
    ...coloresDelPase(datos?.negocio, v),
    description: `Cupón de visitas de ${base.organizationName}`,
    logoText: disenoDelPase(datos).nombre,
    barcodes: [{ format: 'PKBarcodeFormatQR', message: datos.codigo, messageEncoding: 'iso-8859-1', altText: agrupar(datos.codigo) }],
    coupon: {
      headerFields: [listo
        ? { key: 'visitas', label: 'CUPÓN', value: 'LISTO' }
        : { key: 'visitas', label: 'VISITAS', value: `${v.sellos} de ${v.meta}` }],
      // Vacío a propósito: la franja (los sellos o «¡CUPÓN LISTO!») queda limpia.
      primaryFields: [],
      secondaryFields: [
        { key: 'nombre', label: 'NOMBRE', value: corto(datos.nombre, 40) || 'Cliente' },
        { key: 'premio', label: 'CUPÓN', value: t.nombre },
      ],
      auxiliaryFields: [listo
        ? { key: 'estado', label: 'TU CUPÓN', value: '¡Listo! Pídelo en caja' }
        : { key: 'estado', label: 'TE FALTAN', value: unaOVarias(v.faltan, 'visita', 'visitas') }],
      backFields: reverso,
    },
  };
}

// La huella cubre lo que la persona ve: el pase, el logo del negocio y lo que
// dibuja la franja (con la versión del diseño: subirla pone al día todos los
// pases).
export const huellaPase = (pase, logo, diseno = null) =>
  sha256(JSON.stringify({ pase, logo: logo || null, diseno: diseno || null }));

// Firma PKCS#7 separada del manifiesto, con el certificado del Pass Type ID
// y el intermedio WWDR, como pide Apple.
export function firmarManifiesto(cred, manifiesto) {
  const p7 = forge.pkcs7.createSignedData();
  p7.content = forge.util.createBuffer(manifiesto.toString('binary'));
  p7.addCertificate(cred.certForge);
  p7.addCertificate(cred.wwdrForge);
  p7.addSigner({
    key: cred.llaveForge,
    certificate: cred.certForge,
    digestAlgorithm: forge.pki.oids.sha256,
    authenticatedAttributes: [
      { type: forge.pki.oids.contentType, value: forge.pki.oids.data },
      { type: forge.pki.oids.messageDigest },
      { type: forge.pki.oids.signingTime, value: new Date() },
    ],
  });
  p7.sign({ detached: true });
  return Buffer.from(forge.asn1.toDer(p7.toAsn1()).getBytes(), 'binary');
}

/** El archivo .pkpass (zip) de un pass.json. El anulado va sin franja. */
export async function empaquetar(cred, pase, logo, diseno = null) {
  const imgs = await imagenesDe(logo, pase.voided ? null : diseno);
  const archivos = { 'pass.json': Buffer.from(JSON.stringify(pase), 'utf8'), ...imgs };
  const manifiesto = {};
  for (const [n, b] of Object.entries(archivos)) manifiesto[n] = sha1(b);
  const manifiestoBuf = Buffer.from(JSON.stringify(manifiesto), 'utf8');
  const zip = new AdmZip();
  for (const [n, b] of Object.entries(archivos)) zip.addFile(n, b);
  zip.addFile('manifest.json', manifiestoBuf);
  zip.addFile('signature', firmarManifiesto(cred, manifiestoBuf));
  return zip.toBuffer();
}

// ── Estado de cada pase ─────────────────────────────────────────────────
// `cambiado_at` va en segundos enteros (es el Last-Modified que ve el iPhone)
// y siempre avanza al menos un segundo, para que dos cambios seguidos nunca
// tengan la misma fecha.
const SQL_AVANZAR = "date_trunc('second', GREATEST(clock_timestamp(), cambiado_at + INTERVAL '1 second'))";

// Solo si de verdad cambió: si dos procesos ven el mismo cambio a la vez
// (dos descargas, o la vuelta y un iPhone), el segundo no adelanta la fecha
// otra vez. Devuelve la fecha nueva, o null si no había nada que anotar. Un
// aviso pendiente de antes se conserva.
async function anotarCambio(paseId, { estado, puntos, huella, avisar }) {
  const { rows: [r] } = await pool.query(
    `UPDATE rewards_wallet_pases
        SET estado_enviado = $2, puntos_enviados = $3, huella = $4,
            cambiado_at = ${SQL_AVANZAR}, aviso_pendiente = aviso_pendiente OR $5
      WHERE id = $1 AND (huella IS DISTINCT FROM $4 OR estado_enviado IS DISTINCT FROM $2)
      RETURNING cambiado_at`, [paseId, estado, puntos, huella, !!avisar]);
  return r?.cambiado_at || null;
}

/**
 * «Agregar a Apple Wallet» desde la página de la tarjeta: el .pkpass de esa
 * tarjeta. NO_DISPONIBLE (404) si el negocio no lo ofrece o la tarjeta no
 * abre.
 */
export async function paseAppleDeTarjeta(texto) {
  const cred = credencialesApple();
  const noDisponible = new WalletAppleError('Apple Wallet no está disponible para esta tarjeta', 'NO_DISPONIBLE', 404);
  if (!cred) throw noDisponible;
  const d = await datosTarjetaVigente(texto);
  if (!d || d.programa.pausado || !await leerBandera(d.negocioId, CLAVE_WALLET_APPLE)) throw noDisponible;

  await pool.query(
    `INSERT INTO rewards_wallet_pases (tarjeta_id, proveedor, objeto_id, token_apple, cambiado_at)
     VALUES ($1, 'apple', $2, $3, date_trunc('second', clock_timestamp()))
     ON CONFLICT (tarjeta_id, proveedor) DO NOTHING`,
    [d.tarjetaId, `xr${randomBytes(12).toString('hex')}`, randomBytes(24).toString('base64url')]);
  const { rows: [fila] } = await pool.query(
    `SELECT id, objeto_id, token_apple, huella, estado_enviado FROM rewards_wallet_pases
      WHERE tarjeta_id = $1 AND proveedor = 'apple'`, [d.tarjetaId]);
  const pase = paseDeseado(cred, { serial: fila.objeto_id, token: fila.token_apple, datos: d });
  const diseno = disenoDelPase(d);
  const huella = huellaPase(pase, d.negocio.logo, diseno);
  if (fila.huella !== huella || fila.estado_enviado !== 'ACTIVE') {
    // Si ya hay iPhones con este pase, que también se enteren.
    const { rows: [n] } = await pool.query(
      'SELECT count(*)::int AS n FROM rewards_wallet_apple_registros WHERE pase_id = $1', [fila.id]);
    await anotarCambio(fila.id, { estado: 'ACTIVE', puntos: d.puntos, huella, avisar: n.n > 0 });
  }
  return empaquetar(cred, pase, d.negocio.logo, diseno);
}

// ── Servicio web de Apple Wallet ────────────────────────────────────────
// Lo llama el iPhone. Cada respuesta sigue la especificación de Apple:
// 201/200 al registrar, 204 si no hay nada nuevo, 304 si el pase no cambió,
// 401 si la llave no es la de ese pase.
const RE_DISPOSITIVO = /^[A-Za-z0-9._-]{1,128}$/;
const RE_PUSH = /^[0-9A-Fa-f]{32,200}$/;
const RE_SERIAL = /^xr[0-9a-f]{24}$/;

export function llaveDeCabecera(valor) {
  const m = /^ApplePass ([A-Za-z0-9_-]{16,128})$/.exec(String(valor || '').trim());
  return m ? m[1] : null;
}

const igual = (a, b) => {
  const x = Buffer.from(String(a || '')); const y = Buffer.from(String(b || ''));
  return x.length === y.length && x.length > 0 && timingSafeEqual(x, y);
};

// El pase de ese tipo y serie, solo si la llave es la suya.
async function paseAutorizado(cred, tipo, serial, llave) {
  if (!cred || tipo !== cred.passTypeId || !RE_SERIAL.test(String(serial || '')) || !llave) return null;
  const { rows: [p] } = await pool.query(
    `SELECT p.id, p.objeto_id, p.token_apple, p.huella, p.estado_enviado, p.cambiado_at,
            t.codigo, t.negocio_id::text AS negocio_id, t.revocada_at
       FROM rewards_wallet_pases p JOIN rewards_tarjetas t ON t.id = p.tarjeta_id
      WHERE p.proveedor = 'apple' AND p.objeto_id = $1`, [serial]);
  return p && igual(p.token_apple, llave) ? p : null;
}

/** POST …/devices/:dispositivo/registrations/:tipo/:serial → 201, 200, 400 o 401. */
export async function registrarDispositivo({ dispositivo, tipo, serial, llave, pushToken }) {
  const cred = credencialesApple();
  if (!RE_DISPOSITIVO.test(String(dispositivo || '')) || !RE_PUSH.test(String(pushToken || ''))) {
    return (await paseAutorizado(cred, tipo, serial, llave)) ? 400 : 401;
  }
  const p = await paseAutorizado(cred, tipo, serial, llave);
  if (!p) return 401;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO rewards_wallet_apple_dispositivos (dispositivo, push_token) VALUES ($1, $2)
       ON CONFLICT (dispositivo) DO UPDATE SET push_token = $2, actualizado_at = NOW()`, [dispositivo, pushToken]);
    const { rowCount } = await client.query(
      `INSERT INTO rewards_wallet_apple_registros (dispositivo, pase_id) VALUES ($1, $2)
       ON CONFLICT DO NOTHING`, [dispositivo, p.id]);
    // Un pase vive en pocos aparatos (teléfono, reloj, iPad): más de 10 es
    // abuso de la llave; se quedan los 10 más recientes.
    await client.query(
      `DELETE FROM rewards_wallet_apple_registros
        WHERE pase_id = $1 AND dispositivo IN (
          SELECT dispositivo FROM rewards_wallet_apple_registros WHERE pase_id = $1
           ORDER BY created_at DESC, dispositivo OFFSET ${MAX_DISPOSITIVOS_POR_PASE})`, [p.id]);
    // Los aparatos que se quedaron sin ningún pase sobran.
    await client.query(
      `DELETE FROM rewards_wallet_apple_dispositivos d
        WHERE d.dispositivo <> $1
          AND NOT EXISTS (SELECT 1 FROM rewards_wallet_apple_registros r WHERE r.dispositivo = d.dispositivo)
          AND d.dispositivo IN (SELECT x.dispositivo FROM rewards_wallet_apple_dispositivos x
                                 LEFT JOIN rewards_wallet_apple_registros y ON y.dispositivo = x.dispositivo
                                WHERE y.dispositivo IS NULL LIMIT 50)`, [dispositivo]);
    await client.query('COMMIT');
    return rowCount === 1 ? 201 : 200;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

/** DELETE …/devices/:dispositivo/registrations/:tipo/:serial → 200 o 401. */
export async function borrarRegistro({ dispositivo, tipo, serial, llave }) {
  const p = await paseAutorizado(credencialesApple(), tipo, serial, llave);
  if (!p) return 401;
  await pool.query('DELETE FROM rewards_wallet_apple_registros WHERE dispositivo = $1 AND pase_id = $2', [String(dispositivo || ''), p.id]);
  await pool.query(
    `DELETE FROM rewards_wallet_apple_dispositivos d WHERE d.dispositivo = $1
       AND NOT EXISTS (SELECT 1 FROM rewards_wallet_apple_registros r WHERE r.dispositivo = d.dispositivo)`,
    [String(dispositivo || '')]);
  return 200;
}

/**
 * GET …/devices/:dispositivo/registrations/:tipo?passesUpdatedSince=… →
 * { status: 200, cuerpo: { serialNumbers, lastUpdated } } o { status: 204 }.
 * La marca es el segundo (época) del último cambio.
 */
export async function seriesActualizadas({ dispositivo, tipo, desde }) {
  const cred = credencialesApple();
  if (!cred || tipo !== cred.passTypeId || !RE_DISPOSITIVO.test(String(dispositivo || ''))) return { status: 204 };
  const marca = /^\d{1,12}$/.test(String(desde || '')) ? Number(desde) : null;
  const { rows } = await pool.query(
    `SELECT p.objeto_id, extract(epoch FROM p.cambiado_at)::bigint AS segundo
       FROM rewards_wallet_apple_registros r JOIN rewards_wallet_pases p ON p.id = r.pase_id
      WHERE r.dispositivo = $1 AND p.proveedor = 'apple' AND p.cambiado_at IS NOT NULL
        AND ($2::bigint IS NULL OR p.cambiado_at > to_timestamp($2::bigint))
      ORDER BY p.objeto_id`, [dispositivo, marca]);
  if (!rows.length) return { status: 204 };
  const ultimo = rows.reduce((m, r) => Math.max(m, Number(r.segundo)), 0);
  return { status: 200, cuerpo: { serialNumbers: rows.map((r) => r.objeto_id), lastUpdated: String(ultimo) } };
}

/**
 * GET …/passes/:tipo/:serial → { status: 200, archivo, modificado } | 304 | 401.
 * Arma el pase con lo de hoy. Anulado si la tarjeta se reemitió o la persona
 * se desinscribió. Con el programa en pausa, la bandera apagada o el negocio
 * inactivo el pase se queda como está (304): congelado, no anulado.
 */
export async function paseParaDispositivo({ tipo, serial, llave, siModificadoDesde }) {
  const cred = credencialesApple();
  const p = await paseAutorizado(cred, tipo, serial, llave);
  if (!p) return { status: 401 };

  let pase = null;
  let logo = null;
  let diseno = null;
  let datosEstado = null;
  const neg = await negocioVigente(p.negocio_id);
  const d = p.revocada_at ? null : await datosTarjetaVigente(p.codigo);
  if (p.revocada_at || (neg && !d)) {
    pase = paseDeseado(cred, { serial: p.objeto_id, token: p.token_apple, datos: neg, anulado: true });
    logo = neg?.negocio?.logo || null;
    datosEstado = { estado: 'EXPIRED', puntos: null, huella: null };
  } else if (neg && d) {
    pase = paseDeseado(cred, { serial: p.objeto_id, token: p.token_apple, datos: d });
    logo = d.negocio.logo;
    diseno = disenoDelPase(d);
    datosEstado = { estado: 'ACTIVE', puntos: d.puntos, huella: huellaPase(pase, logo, diseno) };
  } else {
    return { status: 304 };
  }

  let cambiado = p.cambiado_at;
  if (datosEstado.estado !== p.estado_enviado || datosEstado.huella !== p.huella) {
    // Cambió antes de que pasara la vuelta: se anota aquí. El iPhone que pide
    // ya se entera; los demás, con el aviso de la siguiente vuelta.
    const { rows: [n] } = await pool.query(
      'SELECT count(*)::int AS n FROM rewards_wallet_apple_registros WHERE pase_id = $1', [p.id]);
    cambiado = await anotarCambio(p.id, { ...datosEstado, avisar: n.n > 1 })
      || (await pool.query('SELECT cambiado_at FROM rewards_wallet_pases WHERE id = $1', [p.id])).rows[0]?.cambiado_at
      || cambiado;
  }
  const segundo = Math.floor(new Date(cambiado).getTime() / 1000);
  const pedido = Date.parse(String(siModificadoDesde || ''));
  if (Number.isFinite(pedido) && Math.floor(pedido / 1000) >= segundo) return { status: 304, modificado: new Date(segundo * 1000) };
  return { status: 200, archivo: await empaquetar(cred, pase, logo, diseno), modificado: new Date(segundo * 1000) };
}

// El negocio puede poner al día pases: bandera de Apple encendida, tarjeta
// encendida, negocio activo y programa sin pausa. null si no.
async function negocioVigente(negocioId) {
  if (!await leerBandera(negocioId, CLAVE_WALLET_APPLE)) return null;
  const n = await datosNegocioTarjeta(negocioId);
  return n && !n.programa.pausado ? n : null;
}

// ── Avisos por APNs ─────────────────────────────────────────────────────
// Un aviso es un POST con «{}» al token del iPhone, con el Pass Type ID como
// tema y el certificado del pase como certificado de cliente. Devuelve, por
// token, { status, razon }.
async function avisarApns(cred, tokens) {
  const { apns, prueba } = direccionesApple();
  const resultados = new Map();
  if (!tokens.length) return resultados;
  let sesion;
  try {
    sesion = http2.connect(apns, {
      cert: cred.certPem, key: cred.llavePem,
      ...(prueba ? { rejectUnauthorized: false } : {}),
    });
  } catch {
    for (const t of tokens) resultados.set(t, { status: 0, razon: 'sin conexión' });
    return resultados;
  }
  sesion.on('error', () => {});
  await Promise.all(tokens.map((token) => new Promise((resolver) => {
    let status = 0;
    let cuerpo = '';
    let listo = false;
    const fin = (r) => { if (!listo) { listo = true; resolver(); resultados.set(token, r); } };
    try {
      const req = sesion.request({
        ':method': 'POST', ':path': `/3/device/${token}`,
        'apns-topic': cred.passTypeId, 'content-type': 'application/json',
      });
      req.setTimeout(ESPERA_MS, () => { req.close(); fin({ status: 0, razon: 'sin respuesta' }); });
      req.on('response', (h) => { status = Number(h[':status']) || 0; });
      req.setEncoding('utf8');
      req.on('data', (t) => { if (cuerpo.length < 2000) cuerpo += t; });
      req.on('end', () => {
        let razon = null;
        try { razon = JSON.parse(cuerpo).reason || null; } catch { /* sin cuerpo */ }
        fin({ status, razon });
      });
      req.on('error', () => fin({ status: 0, razon: 'sin conexión' }));
      req.end('{}');
    } catch { fin({ status: 0, razon: 'sin conexión' }); }
  })));
  sesion.close();
  return resultados;
}

// Avisa a todos los aparatos de un pase. Borra los que Apple dice que ya no
// existen. true si todos los demás recibieron el aviso.
async function avisarPase(cred, paseId) {
  const { rows } = await pool.query(
    `SELECT d.dispositivo, d.push_token FROM rewards_wallet_apple_registros r
       JOIN rewards_wallet_apple_dispositivos d ON d.dispositivo = r.dispositivo
      WHERE r.pase_id = $1`, [paseId]);
  const tokens = [...new Set(rows.map((r) => r.push_token))];
  const res = await avisarApns(cred, tokens);
  let todos = true;
  let ultimo = null;
  for (const r of rows) {
    const x = res.get(r.push_token) || { status: 0 };
    if (x.status === 200) continue;
    if (x.status === 410 || (x.status === 400 && /BadDeviceToken|DeviceTokenNotForTopic|Unregistered/.test(x.razon || ''))) {
      await pool.query('DELETE FROM rewards_wallet_apple_dispositivos WHERE dispositivo = $1', [r.dispositivo]);
      continue;
    }
    todos = false;
    ultimo = `apns ${x.status}${x.razon ? ` ${String(x.razon).slice(0, 60)}` : ''}`;
  }
  return { todos, avisos: tokens.length, error: ultimo };
}

// ── Sincronización periódica ────────────────────────────────────────────
const SQL_PASES = `
  SELECT p.id, p.objeto_id, p.token_apple, p.huella, p.estado_enviado, p.aviso_pendiente,
         t.id::text AS tarjeta_id, t.codigo, t.negocio_id::text AS negocio_id, t.revocada_at,
         per.nombre, per.puntos_balance, per.puntos_acumulados_total, per.visitas_balance,
         cup.cupones,
         (SELECT count(*) FROM rewards_wallet_apple_registros rg WHERE rg.pase_id = p.id)::int AS registros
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
   WHERE p.proveedor = 'apple'
     AND NOT (t.revocada_at IS NOT NULL AND p.estado_enviado = 'EXPIRED' AND NOT p.aviso_pendiente)
     AND (p.intentos_fallidos < ${FALLOS_ANTES_DE_ESPACIAR} OR p.sincronizado_at IS NULL
          OR p.sincronizado_at < NOW() - INTERVAL '1 hour')
   ORDER BY p.sincronizado_at NULLS FIRST, p.id
   LIMIT 5000`;

/**
 * Anota lo que cambió y avisa a los iPhones registrados. Idempotente y con
 * candado: dos procesos a la vez no avisan dos veces. `maximo` limita los
 * pases avisados por vuelta.
 */
export async function sincronizarPasesApple({ maximo = 200 } = {}) {
  const cred = credencialesApple();
  if (!cred) return { omitido: 'sin_credenciales' };
  const resumen = { revisados: 0, cambiados: 0, anulados: 0, avisados: 0, errores: 0 };
  const client = await pool.connect();
  let candado = false;
  try {
    const { rows: [c] } = await client.query(
      "SELECT pg_try_advisory_lock(hashtextextended('rewards-wallet-apple', 0)) AS ok");
    candado = c.ok;
    if (!candado) return { omitido: 'en_curso' };
    const { rows } = await client.query(SQL_PASES);
    resumen.revisados = rows.length;

    const negocios = new Map();
    for (const nid of new Set(rows.map((r) => r.negocio_id))) {
      let neg = null;
      try { neg = await negocioVigente(nid); } catch (e) { console.error(`[RewardsWallet] negocio ${nid}: ${e.message}`); }
      negocios.set(nid, neg);
    }

    let avisos = 0;
    for (const r of rows) {
      const neg = negocios.get(r.negocio_id);
      const anular = !!r.revocada_at || (neg && r.puntos_balance == null);
      if (!anular && !neg) continue; // congelado: pausa, bandera apagada o negocio inactivo
      try {
        let cambio = false;
        if (anular) {
          if (r.estado_enviado !== 'EXPIRED'
              && await anotarCambio(r.id, { estado: 'EXPIRED', puntos: null, huella: null, avisar: r.registros > 0 })) {
            cambio = true;
            resumen.anulados++;
          }
        } else {
          const nivel = calcularNivel(r.puntos_acumulados_total);
          const datos = {
            ...neg, codigo: r.codigo, nombre: nombreDePila(r.nombre),
            puntos: parseInt(r.puntos_balance, 10) || 0,
            visitas: parseInt(r.visitas_balance, 10) || 0,
            cupones: r.cupones || [],
            nivel: { nombre: nivel.nombre, emoji: nivel.emoji, siguiente: nivel.siguiente, falta: nivel.falta },
          };
          const huella = huellaPase(paseDeseado(cred, { serial: r.objeto_id, token: r.token_apple, datos }),
            neg.negocio.logo, disenoDelPase(datos));
          if ((huella !== r.huella || r.estado_enviado !== 'ACTIVE')
              && await anotarCambio(r.id, { estado: 'ACTIVE', puntos: datos.puntos, huella, avisar: r.registros > 0 })) {
            cambio = true;
            resumen.cambiados++;
          }
        }
        if (!(cambio || r.aviso_pendiente) || r.registros === 0) {
          if (r.aviso_pendiente && r.registros === 0) {
            await pool.query('UPDATE rewards_wallet_pases SET aviso_pendiente = false WHERE id = $1', [r.id]);
          }
          continue;
        }
        if (avisos >= maximo) continue; // aviso_pendiente queda en true: la siguiente vuelta
        avisos++;
        const a = await avisarPase(cred, r.id);
        if (a.todos) {
          await pool.query(
            `UPDATE rewards_wallet_pases SET aviso_pendiente = false, intentos_fallidos = 0, ultimo_error = NULL,
                    sincronizado_at = NOW() WHERE id = $1`, [r.id]);
          resumen.avisados += a.avisos ? 1 : 0;
        } else {
          resumen.errores++;
          await pool.query(
            `UPDATE rewards_wallet_pases SET aviso_pendiente = true, intentos_fallidos = intentos_fallidos + 1,
                    ultimo_error = $2, sincronizado_at = NOW() WHERE id = $1`, [r.id, String(a.error || 'apns').slice(0, 200)]);
        }
      } catch (e) {
        resumen.errores++;
        await pool.query(
          `UPDATE rewards_wallet_pases SET intentos_fallidos = intentos_fallidos + 1, ultimo_error = $2,
                  sincronizado_at = NOW() WHERE id = $1`,
          [r.id, e instanceof WalletAppleError ? e.message : 'error al poner al día']).catch(() => {});
      }
    }
  } finally {
    if (candado) await client.query("SELECT pg_advisory_unlock(hashtextextended('rewards-wallet-apple', 0))").catch(() => {});
    client.release();
  }
  if (resumen.cambiados || resumen.anulados || resumen.avisados || resumen.errores) {
    console.log(`[RewardsWallet] Apple: ${JSON.stringify(resumen)}`);
  }
  return resumen;
}

// Solo para las suites: olvidar las credenciales leídas y las imágenes.
export function _reiniciarParaPruebas() {
  cacheCred = { fuente: null, valor: null };
  cacheImagenes.clear();
  cacheFranjas.clear();
}
