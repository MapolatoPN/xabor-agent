// Tarjeta de Rewards en Apple Wallet — Fase 3 de la tarjeta digital (2-dic-2026).
//
// Todo lo de Apple se simula aquí mismo (127.0.0.1), con certificados
// generados por la suite (lib-apple-wallet-prueba.mjs), nunca reales:
//   · un WWDR falso que emite el certificado «Pass Type ID»;
//   · un APNs por HTTP/2 que EXIGE el certificado del pase como certificado de
//     cliente (como el de Apple) y deja contestar 200, 410, 400 o 500;
//   · un servidor de imágenes que hace de PUBLIC_URL (el logo de la tienda).
// La firma de cada .pkpass se revisa como la revisa el iPhone. La suite
// nunca sale a internet.
//
// Lo que sostiene:
//
//   CFG   Sin APPLE_WALLET_CREDENCIALES no se firma ni se avisa nada; unas
//         credenciales que no cuadran (llave de otro, otro WWDR, vencido, otro
//         Pass Type ID u otro equipo) lo apagan sin escribir nada secreto en
//         el log; en producción la dirección de APNs de prueba no vale.
//   MIG   La 181 es aditiva, va al final del runner, se aplica dos veces y su
//         reversa se niega si ya hay pases de Apple.
//   HTML  El botón: solo con wallet.apple, solo en iPhone, iPad y Mac; Google
//         nunca en iPhone; el código va escapado en el enlace.
//   IMG   El logo sale de la tienda; si no se puede bajar (404, no es imagen,
//         más de 3 MB) va el icono de Xabor; en producción nunca se baja de
//         la red interna ni por http.
//   FRANJA Diseño 2 (4-dic-2026): el logo grande, de un solo color y sin su
//         fondo (transparente o liso), con «REWARDS» debajo; un logo que no
//         se deja recortar (foto, sello, liso entero) o ninguno: el nombre en
//         letras. El pase vigente lleva franja y no logo chico; el anulado,
//         al revés. Cambiar el nombre del programa pone al día los pases.
//   OFF   Con credenciales pero sin rewards_wallet_apple_v1: ni botón ni pase.
//   ADD   El .pkpass va firmado, con lo que debe ver la persona y el QR de la
//         caja; bajarlo otra vez da el mismo pase.
//   IDEM  Lo que no cambió no se anota ni se avisa.
//   WS    El servicio web de Apple: registrar, listar cambios, dar el pase,
//         borrar; cada pase solo con SU llave; a lo más 10 aparatos.
//   SYNC  Saldo, nivel, color y logo llegan al iPhone: se anota el cambio y
//         se avisa por APNs con el certificado del pase.
//   APNS  Un token muerto se borra; un fallo se reintenta; tras 5, una vez por
//         hora; sin APNs no se cae nada.
//   PAUSA En pausa o con la bandera apagada, el pase se congela (no se anula).
//   CONC  Cinco descargas a la vez: un pase, una sola fecha.
//   REE   Reemitir anula el pase viejo y lo avisa; el nuevo es otro.
//   BAJA  Desinscribir anula el pase; reinscribir lo reactiva.
//   ISO   La bandera de un negocio no enciende a otro; la llave de un pase no
//         abre otro.
//   LOCK  Dos vueltas a la vez: la segunda no hace nada.
//   PRIV  En los pases y en APNs: ni teléfonos ni apellidos; en el log del
//         servidor, ni la llave, ni las llaves de los pases, ni los tokens.
//   JOB   El trabajo de 5 minutos va aparte; el servicio web tiene su propio
//         límite de cuerpo, antes del general.
//   PREP  El script de Mario arma una variable que el servidor acepta, sin
//         imprimir la llave ni pisar una que ya exista.
//
// Negocios: T (con tienda y logo) y U, los dos propios de la suite.
import http from 'http';
import http2 from 'http2';
import net from 'net';
import { readFileSync, writeFileSync, mkdtempSync, rmSync, existsSync } from 'fs';
import { tmpdir } from 'os';
import forge from 'node-forge';
import { randomBytes } from 'crypto';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { spawnSync } from 'child_process';
import vm from 'vm';
import assert from 'assert';
import sharp from 'sharp';
import { arrancarServidor } from './lib-servidor.mjs';
import * as lib from './lib-apple-wallet-prueba.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const RAIZ = join(__dirname, '..');
const PUERTO = process.env.TEST_PORT_RWAW || '4772';
const PUERTO_APNS = process.env.TEST_PORT_RWAW_APNS || '4773';
const PUERTO_IMG = process.env.TEST_PORT_RWAW_IMG || '4774';
const APNS_BASE = `https://127.0.0.1:${PUERTO_APNS}`;
const IMG_BASE = `http://127.0.0.1:${PUERTO_IMG}`;

// ── Certificados de prueba (generados aquí, nunca reales) ─────────────────
const PT = 'pass.mx.xabor.suite';
const TEAM = 'ABCDE12345';
const WWDR = lib.crearWwdr();
const CERT = lib.crearCertificadoPase(WWDR, { passTypeId: PT, teamId: TEAM });
const CRED_JSON = lib.credencialesJson({ passTypeId: PT, teamId: TEAM, cert: CERT.pem, llave: CERT.llavePem, wwdr: WWDR.pem });
const CRED_B64 = Buffer.from(CRED_JSON).toString('base64');
const TROZO_LLAVE = CERT.llavePem.split('\n')[5];

Object.assign(process.env, { XABOR_AWALLET_APNS: APNS_BASE, PUBLIC_URL: IMG_BASE });
delete process.env.APPLE_WALLET_CREDENCIALES;
const conCredenciales = () => { process.env.APPLE_WALLET_CREDENCIALES = CRED_B64; };

const { pool } = await import('../src/services/database.js');
const tq = await import('../src/services/rewardsTarjeta.js');
const wa = await import('../src/services/rewardsWalletApple.js');
const fr = await import('../src/services/rewardsWalletFranja.js');
const { calcularNivel } = await import('../src/services/rewardsService.js');

let pasadas = 0, fallidas = 0;
const fallos = [];
async function t(cat, nombre, fn) {
  try { await fn(); console.log(`  OK  [${cat}] ${nombre}`); pasadas++; }
  catch (e) { console.log(`FALLO [${cat}] ${nombre}: ${e.message}`); fallidas++; fallos.push(`[${cat}] ${nombre}: ${e.message}`); }
}
const leer = (...p) => readFileSync(join(RAIZ, ...p), 'utf8');
const tic = () => new Promise(r => setImmediate(r));
const espera = (ms) => new Promise(r => setTimeout(r, ms));
const agrupar = (c) => `${c.slice(0, 4)} ${c.slice(4, 8)} ${c.slice(8)}`;
const pixeles = async (b) => sharp(b).raw().toBuffer({ resolveWithObject: true });
async function mismaImagen(a, b) {
  const [x, y] = [await pixeles(a), await pixeles(b)];
  return x.info.width === y.info.width && x.info.height === y.info.height && x.data.equals(y.data);
}
const medida = async (b) => { const m = await sharp(b).metadata(); return [m.width, m.height]; };
async function pixel(b, x, y) {
  const { data, info } = await pixeles(b);
  const i = (y * info.width + x) * info.channels;
  return [data[i], data[i + 1], data[i + 2]];
}
// Cuántos pixeles cumplen `f`, y el ancho que ocupan.
async function contar(b, f) {
  const { data, info } = await pixeles(b);
  let n = 0, x0 = Infinity, x1 = -1;
  for (let i = 0, p = 0; i < data.length; i += info.channels, p++) {
    if (f(data[i], data[i + 1], data[i + 2])) {
      n++;
      const x = p % info.width;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
    }
  }
  return { n, ancho: x1 < 0 ? 0 : x1 - x0 + 1 };
}
const blanco = (r, g, b) => r > 235 && g > 235 && b > 235;
const rojizo = (r, g, b) => r > 150 && g < 90 && b < 90;

// ── APNs simulado: exige el certificado del pase ────────────────────────
const TLS = lib.crearCertificadoServidor();
const A = { avisos: [], respuestas: new Map(), conexiones: 0 };
const srvApns = http2.createSecureServer({
  key: TLS.llavePem, cert: TLS.pem, ca: [WWDR.pem], requestCert: true, rejectUnauthorized: true,
});
srvApns.on('secureConnection', () => { A.conexiones++; });
srvApns.on('sessionError', () => {});
srvApns.on('stream', (stream, h) => {
  let cuerpo = '';
  stream.setEncoding('utf8');
  stream.on('data', (x) => { cuerpo += x; });
  stream.on('error', () => {});
  stream.on('end', () => {
    const peer = stream.session?.socket?.getPeerCertificate?.() || {};
    const token = /^\/3\/device\/([0-9A-Fa-f]+)$/.exec(h[':path'] || '')?.[1] || null;
    A.avisos.push({ metodo: h[':method'], token, tema: h['apns-topic'] || null, tipo: h['apns-push-type'] || null, cuerpo, uid: peer.subject?.UID || null });
    const cola = A.respuestas.get(token);
    const r = cola && cola.length ? cola.shift() : { status: 200 };
    stream.respond({ ':status': r.status, 'content-type': 'application/json' });
    stream.end(r.reason ? JSON.stringify({ reason: r.reason }) : '');
  });
});
const avisosDesde = (marca) => A.avisos.slice(marca);
const tokensDe = (avs) => avs.map(a => a.token).sort();

// ── Servidor de imágenes (hace de PUBLIC_URL) ───────────────────────────
const LOGO_ROJO = await sharp({ create: { width: 400, height: 200, channels: 4, background: { r: 200, g: 30, b: 30, alpha: 1 } } }).png().toBuffer();
const LOGO_AZUL = await sharp({ create: { width: 300, height: 300, channels: 4, background: { r: 20, g: 40, b: 220, alpha: 1 } } }).png().toBuffer();
// Un PNG válido de más de 3 MB (ruido sin comprimir) y uno servido como HTML.
const LOGO_ENORME = await sharp(randomBytes(1100 * 1100 * 4), { raw: { width: 1100, height: 1100, channels: 4 } }).png({ compressionLevel: 0 }).toBuffer();
// Para la franja: «letras» rojas sobre fondo blanco (como el de Mapolato, en
// JPEG), unas barras azules sobre fondo transparente, un sello (un círculo que
// llena su recuadro) y una foto (ruido: no tiene fondo).
const bloques = (xs, color) => xs.map(([left, top, w, h]) => ({
  input: { create: { width: w, height: h, channels: 4, background: color } }, left, top,
}));
const BLANCO = { r: 255, g: 255, b: 255, alpha: 1 };
const ROJO = { r: 230, g: 10, b: 30, alpha: 1 };
const LOGO_LETRAS = await sharp({ create: { width: 600, height: 300, channels: 4, background: BLANCO } })
  .composite(bloques([[120, 120, 30, 60], [180, 110, 30, 70], [240, 120, 60, 25], [240, 155, 60, 25],
    [330, 120, 30, 60], [400, 120, 80, 20]], ROJO))
  .jpeg({ quality: 85 }).toBuffer();
const LOGO_TRANSP = await sharp({ create: { width: 400, height: 200, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
  .composite(bloques([[60, 70, 280, 20], [60, 110, 200, 20]], { r: 20, g: 40, b: 220, alpha: 1 }))
  .png().toBuffer();
const LOGO_SELLO = await sharp(Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"><rect width="300" height="300" fill="#fff"/><circle cx="150" cy="150" r="120" fill="#e60a1e"/></svg>'))
  .png().toBuffer();
const LOGO_FOTO = await sharp(randomBytes(200 * 200 * 3), { raw: { width: 200, height: 200, channels: 3 } }).png().toBuffer();
// Un degradado de blanco a negro: su borde no es de un solo color.
const LOGO_DEGRADADO = await sharp(Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="150"><defs><linearGradient id="g"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#000"/></linearGradient></defs><rect width="300" height="150" fill="url(#g)"/></svg>'))
  .png().toBuffer();
const IMG = { pedidos: [], conexiones: 0 };
const srvImg = http.createServer((req, res) => {
  IMG.pedidos.push(req.url);
  res.on('error', () => {});
  const png = (b) => { res.writeHead(200, { 'Content-Type': 'image/png' }); res.end(b); };
  if (req.url === '/logo-rojo.png') return png(LOGO_ROJO);
  if (req.url === '/logo-azul.png') return png(LOGO_AZUL);
  if (req.url === '/logo-redirige') { res.writeHead(302, { Location: '/logo-azul.png' }); return res.end(); }
  if (req.url === '/logo-texto') { res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end(LOGO_AZUL); }
  if (req.url === '/logo-enorme') return png(LOGO_ENORME);
  if (req.url === '/logo-letras.jpg') { res.writeHead(200, { 'Content-Type': 'image/jpeg' }); return res.end(LOGO_LETRAS); }
  if (req.url === '/logo-transparente.png') return png(LOGO_TRANSP);
  if (req.url === '/logo-sello.png') return png(LOGO_SELLO);
  if (req.url === '/logo-foto.png') return png(LOGO_FOTO);
  res.writeHead(404); res.end();
});
srvImg.on('connection', (s) => { IMG.conexiones++; s.on('error', () => {}); });

// ── Fixtures ────────────────────────────────────────────────────────────
const suf = Date.now().toString().slice(-6);
const tel = (n) => `67${suf}${String(n).padStart(2, '0')}`;
const TELS = [];
const usar = (n) => { const x = tel(n); TELS.push(x); return x; };
const T1 = usar(1), T2 = usar(2), U1 = usar(3);
let NEG_T = null, NEG_U = null;
const DEV = (n) => `dev-rwaw-${suf}-${n}`;
const PUSH = (n) => n.repeat(64 / n.length);
const P1 = PUSH('a1'), P2 = PUSH('b2'), P3 = PUSH('c3');
const PASES = [];

let base;
let servidor = null;
async function pedir(ruta) {
  const r = await fetch(`${base}${ruta}`);
  const texto = await r.text();
  let json = {};
  try { json = JSON.parse(texto); } catch { /* HTML */ }
  return { status: r.status, body: json, texto, headers: r.headers };
}
async function descargar(codigo) {
  const r = await fetch(`${base}/api/tarjeta/${codigo}/apple-wallet`);
  return { status: r.status, headers: r.headers, buf: Buffer.from(await r.arrayBuffer()) };
}
function abrir(buf) {
  const x = lib.revisarPkpass(buf, { wwdrPem: WWDR.pem, certPem: CERT.pem });
  PASES.push(x.pase);
  return x;
}
async function ws(ruta, { method = 'GET', llave, body, ims, cruda } = {}) {
  const headers = {};
  if (llave !== undefined) headers.Authorization = `ApplePass ${llave}`;
  if (body !== undefined || cruda !== undefined) headers['Content-Type'] = 'application/json';
  if (ims) headers['If-Modified-Since'] = ims;
  const r = await fetch(`${base}/api/wallet-apple/v1${ruta}`, {
    method, headers, body: cruda !== undefined ? cruda : body === undefined ? undefined : JSON.stringify(body),
  });
  const buf = Buffer.from(await r.arrayBuffer());
  let json = null;
  try { json = JSON.parse(buf.toString('utf8')); } catch { /* binario o vacío */ }
  return { status: r.status, headers: r.headers, buf, json };
}
const rutaReg = (dev, serial, tipo = PT) => `/devices/${encodeURIComponent(dev)}/registrations/${tipo}/${serial}`;
const registrar = (dev, fila, push, llave = fila.token_apple) => ws(rutaReg(dev, fila.objeto_id), { method: 'POST', llave, body: { pushToken: push } });
const borrar = (dev, fila) => ws(rutaReg(dev, fila.objeto_id), { method: 'DELETE', llave: fila.token_apple });
const cambios = (dev, desde) => ws(`/devices/${encodeURIComponent(dev)}/registrations/${PT}${desde ? `?passesUpdatedSince=${desde}` : ''}`);
const paseWs = (fila, op = {}) => ws(`/passes/${PT}/${fila.objeto_id}`, { llave: fila.token_apple, ...op });
const segundo = (d) => Math.floor(new Date(d).getTime() / 1000);

async function fijarModulo(negocioId, modulo, estado = 'activo') {
  await pool.query(`INSERT INTO negocio_modulos (negocio_id, modulo, estado) VALUES ($1,$2,$3)
    ON CONFLICT (negocio_id, modulo) DO UPDATE SET estado = $3`, [negocioId, modulo, estado]);
}
async function fijarRewards(negocioId, activo = true) {
  await pool.query(
    `INSERT INTO rewards_config (tenant_id, activo, monto_por_punto, puntos_por_peso, canje_minimo,
       canal_mostrador, canal_whatsapp, canal_telefono, canal_rappi, canal_tienda, vigencia_dias, vigencia_desde)
     VALUES ($1,$2,10,0.5,100,TRUE,TRUE,TRUE,FALSE,TRUE,NULL,NULL)
     ON CONFLICT (tenant_id) DO UPDATE SET activo=$2`, [negocioId, activo]);
}
async function bandera(negocioId, clave, encendida) {
  if (encendida) {
    await pool.query(`INSERT INTO configuracion (negocio_id, clave, valor) VALUES ($1,$2,'true')
      ON CONFLICT (negocio_id, clave) DO UPDATE SET valor = 'true'`, [negocioId, clave]);
  } else {
    await pool.query('DELETE FROM configuracion WHERE negocio_id = $1 AND clave = $2', [negocioId, clave]);
  }
}
const appleEn = (negocioId, on) => bandera(negocioId, wa.CLAVE_WALLET_APPLE, on);
async function cuenta(negocioId, telefono, puntos, nombre) {
  await pool.query(`INSERT INTO clientes (telefono, nombre) VALUES ($1,$2) ON CONFLICT (telefono) DO NOTHING`, [telefono, nombre]);
  await pool.query(
    `INSERT INTO rewards_accounts (telefono, tenant_id, nombre, puntos_balance, puntos_acumulados_total,
       inscrito_at, inscripcion_origen, inscrito_por)
     VALUES ($1,$2,$3,$4,$4, NOW(), 'caja', 'suite')`, [telefono, negocioId, nombre, puntos]);
}
const saldo = (negocioId, telefono, puntos, acumulados = puntos) => pool.query(
  'UPDATE rewards_accounts SET puntos_balance = $3, puntos_acumulados_total = $4 WHERE tenant_id = $1 AND telefono = $2',
  [negocioId, telefono, puntos, acumulados]);
async function emitir(negocioId, telefono, reemitir = false) {
  const r = await tq.emitirTarjeta({ negocioId, telefono, origen: 'panel', usuario: 'suite', reemitir });
  const { rows: [f] } = await pool.query('SELECT id::text AS id FROM rewards_tarjetas WHERE codigo = $1', [r.codigo]);
  return { codigo: r.codigo, id: f.id };
}
const paseDe = async (tarjetaId) => (await pool.query(
  `SELECT * FROM rewards_wallet_pases WHERE tarjeta_id = $1 AND proveedor = 'apple'`, [tarjetaId])).rows[0] || null;
const registrosDe = async (paseId) => (await pool.query(
  'SELECT dispositivo FROM rewards_wallet_apple_registros WHERE pase_id = $1 ORDER BY dispositivo', [paseId])).rows.map(r => r.dispositivo);
const existeAparato = async (dev) => (await pool.query(
  'SELECT 1 FROM rewards_wallet_apple_dispositivos WHERE dispositivo = $1', [dev])).rowCount === 1;

// El servidor hijo puede tener el candado un instante.
async function sincronizar(op) {
  for (let i = 0; i < 50; i++) {
    const r = await wa.sincronizarPasesApple(op);
    if (r.omitido !== 'en_curso') return r;
    await espera(100);
  }
  throw new Error('el candado de la sincronización nunca se soltó');
}

async function limpiar() {
  await pool.query(`DELETE FROM rewards_wallet_apple_dispositivos WHERE dispositivo LIKE $1`, [`dev-rwaw-${suf}-%`]).catch(() => {});
  for (const n of [NEG_T, NEG_U].filter(Boolean)) {
    await pool.query('DELETE FROM rewards_tarjetas WHERE negocio_id = $1', [n]).catch(() => {});
    await pool.query('DELETE FROM rewards_accounts WHERE tenant_id = $1', [n]).catch(() => {});
    await pool.query('DELETE FROM rewards_config WHERE tenant_id = $1', [n]).catch(() => {});
    for (const tb of ['aviso_promociones', 'clientes_negocio', 'tienda_config', 'negocio_modulos', 'configuracion']) {
      await pool.query(`DELETE FROM ${tb} WHERE negocio_id = $1`, [n]).catch(() => {});
    }
    await pool.query('DELETE FROM negocios WHERE id = $1', [n]).catch(e => console.log(`  (el negocio de prueba ${n} quedó: ${e.message})`));
  }
  await pool.query('DELETE FROM clientes WHERE telefono = ANY($1)', [TELS]).catch(() => {});
}

// ── La página en un sandbox ─────────────────────────────────────────────
const ANDROID = 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/157.0 Mobile Safari/537.36';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.1 Mobile/15E148 Safari/604.1';
const IPAD = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.1 Safari/605.1.15';
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/157.0 Safari/537.36';
const TARJETA = {
  negocio: { nombre: 'Taquería', color: '#123abc', logo: null }, programa: 'Puntos', nombre: 'Ana', pausado: false,
  codigo: 'XR7K2M9QP4ZA', puntos: 10, nivel: { nombre: 'Bronze', emoji: '🥉', siguiente: 'Silver', falta: 490 },
  canjeMinimo: 100, valorPunto: 0.5, qr: null,
};
async function pagina({ tarjeta = TARJETA, agente = IPHONE } = {}) {
  const html = leer('panel', 'tarjeta.html');
  const js = html.slice(html.indexOf('<script>') + 8, html.lastIndexOf('</script>'));
  const app = { innerHTML: '' };
  const ctx = {
    document: {
      getElementById: (id) => (id === 'app' ? app : null),
      querySelector: () => null, documentElement: { style: { setProperty() {} } }, title: '',
    },
    location: { pathname: '/tarjeta/XR7K2M9QP4ZA', href: 'https://xabor.test/tarjeta/XR7K2M9QP4ZA' },
    navigator: { userAgent: agente },
    fetch: async () => ({ ok: true, status: 200, json: async () => tarjeta }),
  };
  vm.createContext(ctx);
  vm.runInContext(js, ctx);
  for (let i = 0; i < 5; i++) await tic();
  return app.innerHTML;
}
const ENLACE_APPLE = 'href="/api/tarjeta/XR7K2M9QP4ZA/apple-wallet"';

const escuchar = (srv, puerto) => new Promise((ok, mal) => { srv.once('error', mal); srv.listen(Number(puerto), '127.0.0.1', ok); });
async function puertoLibre() {
  const s = net.createServer();
  await new Promise(r => s.listen(0, '127.0.0.1', r));
  const p = s.address().port;
  await new Promise(r => s.close(r));
  return p;
}

await escuchar(srvApns, PUERTO_APNS);
await escuchar(srvImg, PUERTO_IMG);
try {
  // ════════════ CFG / MIG / HTML / IMG: sin servidor ════════════
  await t('CFG', 'sin variable no hay credenciales; las que no cuadran lo apagan sin escribir nada secreto', () => {
    const errores = [];
    const original = console.error;
    console.error = (...a) => errores.push(a.map(String).join(' '));
    const probar = (valor) => {
      if (valor == null) delete process.env.APPLE_WALLET_CREDENCIALES; else process.env.APPLE_WALLET_CREDENCIALES = valor;
      return wa.credencialesApple();
    };
    const con = (cambio) => JSON.stringify({ ...JSON.parse(CRED_JSON), ...cambio });
    const otroWwdr = lib.crearWwdr('otro WWDR');
    const deOtro = lib.crearCertificadoPase(otroWwdr, { passTypeId: PT, teamId: TEAM });
    const otraLlave = lib.crearCertificadoPase(WWDR, { passTypeId: PT, teamId: TEAM });
    const vencido = lib.crearCertificadoPase(WWDR, { passTypeId: PT, teamId: TEAM, desde: -30, hasta: -1 });
    const otroTipo = lib.crearCertificadoPase(WWDR, { passTypeId: 'pass.mx.otro', teamId: TEAM });
    const otroEquipo = lib.crearCertificadoPase(WWDR, { passTypeId: PT, teamId: 'ZZZZZ99999' });
    try {
      assert.strictEqual(probar(null), null);
      assert.deepStrictEqual(errores, [], 'sin variable no debe quejarse');
      const malas = [
        ['texto', 'no es nada'],
        ['JSON cortado', CRED_JSON.slice(0, 500)],
        ['pass_type_id', con({ pass_type_id: 'com.mx.xabor' })],
        ['team_id', con({ team_id: 'abcde12345' })],
        ['certificado', con({ certificado: 'basura' })],
        ['llave', con({ llave: 'basura' })],
        ['wwdr', con({ wwdr: 'basura' })],
        ['llave de otro certificado', con({ llave: otraLlave.llavePem })],
        ['de otro WWDR', con({ certificado: deOtro.pem, llave: deOtro.llavePem })],
        ['vencido', con({ certificado: vencido.pem, llave: vencido.llavePem })],
        ['de otro Pass Type ID', con({ certificado: otroTipo.pem, llave: otroTipo.llavePem })],
        ['de otro equipo', con({ certificado: otroEquipo.pem, llave: otroEquipo.llavePem })],
      ];
      for (const [caso, v] of malas) assert.strictEqual(probar(v), null, `aceptó: ${caso}`);
      assert.strictEqual(errores.length, malas.length, `no avisó de todas: ${errores.length}`);
      for (const e of errores) {
        assert.ok(/^\[RewardsWallet\] APPLE_WALLET_CREDENCIALES no son válidas \([^()]{1,60}\): Apple Wallet queda apagado$/.test(e), `aviso raro: ${e.slice(0, 200)}`);
        assert.ok(!e.includes(TROZO_LLAVE) && !e.includes('PRIVATE KEY') && !e.includes('CERTIFICATE'), 'el log trae material de la llave');
      }
      const crudo = probar(CRED_JSON);
      assert.ok(crudo, 'rechazó las buenas');
      assert.strictEqual(crudo.passTypeId, PT);
      assert.strictEqual(crudo.teamId, TEAM);
      const b64 = probar(` ${CRED_B64} `);
      assert.ok(b64 && b64.passTypeId === PT, 'en Base64');
      assert.strictEqual(wa.credencialesApple(), b64, 'no se guardó en caché');
    } finally {
      console.error = original;
      delete process.env.APPLE_WALLET_CREDENCIALES;
      wa._reiniciarParaPruebas();
    }
  });

  await t('CFG', 'en producción siempre el APNs de Apple, aunque haya uno de prueba', () => {
    const antes = { NODE_ENV: process.env.NODE_ENV, RAILWAY_PROJECT_ID: process.env.RAILWAY_PROJECT_ID };
    const real = { apns: 'https://api.push.apple.com', prueba: false };
    try {
      process.env.NODE_ENV = 'production';
      assert.deepStrictEqual(wa.direccionesApple(), real, 'NODE_ENV=production');
      process.env.NODE_ENV = 'development';
      process.env.RAILWAY_PROJECT_ID = 'p';
      assert.deepStrictEqual(wa.direccionesApple(), real, 'en Railway');
      delete process.env.RAILWAY_PROJECT_ID;
      assert.deepStrictEqual(wa.direccionesApple(), { apns: APNS_BASE, prueba: true }, 'fuera de producción');
    } finally {
      for (const [k, v] of Object.entries(antes)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    }
  });

  await t('CFG', 'la llave solo se lee de «ApplePass <token>»', () => {
    assert.strictEqual(wa.llaveDeCabecera('ApplePass abcdefghijklmnop0123'), 'abcdefghijklmnop0123');
    for (const v of [undefined, '', 'Bearer abcdefghijklmnop0123', 'ApplePass corto', 'applepassabcdefghijklmnop',
      'ApplePass abc def ghi jkl mno', `ApplePass ${'x'.repeat(200)}`]) {
      assert.strictEqual(wa.llaveDeCabecera(v), null, String(v));
    }
  });

  await t('MIG', 'la 181 es aditiva, cierra el runner, se aplica dos veces y su reversa protege los pases', () => {
    const runner = leer('scripts', 'predeploy-run-032-033.mjs');
    const i181 = runner.indexOf("'181-rewards-wallet-apple'");
    assert.ok(i181 > runner.indexOf("'180-rewards-wallet'"), 'la 181 va después de la 180 (depende de ella)');
    assert.strictEqual(runner.split("'181-rewards-wallet-apple'").length - 1, 1, 'la 181 aparece dos veces');
    // Detrás de la 181 solo van la 183 (lealtad por visita), la 185 (mensajes
    // a la tarjeta), la 186 (tarjeta compartida) y la 187 (tipos de premio),
    // publicadas después.
    const detras = [...runner.slice(i181 + 5, runner.indexOf('];', i181)).matchAll(/'(\d{3}-[a-z][a-z0-9-]*)'/g)].map(m => m[1]);
    assert.deepStrictEqual(detras, ['183-rewards-visitas', '185-rewards-mensajes', '186-rewards-programa-compartido', '187-rewards-premio-tipos', '188-rewards-escalera-premios'], 'algo inesperado quedó después de la 181');
    const sql = leer('migrations', '181_rewards_wallet_apple.sql').replace(/--[^\n]*/g, '').replace(/ON DELETE CASCADE/g, '');
    assert.ok(!/\b(DROP|DELETE|TRUNCATE|UPDATE)\b/i.test(sql), 'la 181 no es aditiva');
    for (const a of sql.match(/ALTER TABLE[^;]*;/g) || []) assert.ok(/ADD COLUMN IF NOT EXISTS/.test(a), `ALTER que no agrega: ${a}`);
    const down = leer('migrations', '181_rewards_wallet_apple_down.sql');
    assert.ok(/EXISTS \(SELECT 1 FROM rewards_wallet_pases WHERE proveedor = 'apple'\)[\s\S]*RAISE EXCEPTION[\s\S]*DROP TABLE/.test(down), 'la reversa borraría pases emitidos');
    for (let i = 0; i < 2; i++) {
      const r = spawnSync(process.execPath, [join(RAIZ, 'scripts', 'predeploy-181-rewards-wallet-apple.mjs')], { cwd: RAIZ, env: process.env, encoding: 'utf8', timeout: 60000 });
      assert.strictEqual(r.status, 0, `vuelta ${i + 1}: ${r.stderr || r.stdout}`);
      assert.ok(r.stdout.includes('[predeploy-181]'), r.stdout);
    }
  });

  await t('HTML', 'iPhone, iPad y Mac con Apple Wallet: el enlace al pase; en iPhone nunca el de Google', async () => {
    const ambos = { ...TARJETA, wallet: { google: true, apple: true } };
    const iphone = await pagina({ tarjeta: ambos, agente: IPHONE });
    assert.ok(iphone.includes(ENLACE_APPLE) && iphone.includes('Agregar a Apple Wallet'), 'falta el enlace en iPhone');
    assert.ok(!iphone.includes('id="gwallet"'), 'Google en iPhone');
    assert.ok(iphone.includes('También puedes guardar esta página'), 'el pie no cambió');
    const ipad = await pagina({ tarjeta: ambos, agente: IPAD });
    assert.ok(ipad.includes(ENLACE_APPLE), 'falta en iPad/Mac');
    assert.ok(ipad.includes('id="gwallet"'), 'en Mac también va Google');
    const soloApple = await pagina({ tarjeta: { ...TARJETA, wallet: { google: false, apple: true } }, agente: IPHONE });
    assert.ok(soloApple.includes(ENLACE_APPLE) && soloApple.includes('También puedes guardar'), 'solo Apple');
  });

  await t('HTML', 'sin wallet.apple, en Android o en Windows no hay enlace a Apple Wallet', async () => {
    for (const [caso, op] of [
      ['Android', { tarjeta: { ...TARJETA, wallet: { google: false, apple: true } }, agente: ANDROID }],
      ['Windows', { tarjeta: { ...TARJETA, wallet: { google: false, apple: true } }, agente: WINDOWS }],
      ['negocio sin Apple', { tarjeta: { ...TARJETA, wallet: { google: false, apple: false } } }],
      ['respuesta sin wallet', { tarjeta: TARJETA }],
    ]) {
      const h = await pagina(op);
      assert.ok(!h.includes('apple-wallet') && !h.includes('Apple Wallet'), `${caso}: salió el enlace`);
      assert.ok(h.includes('Guarda esta página'), `${caso}: falta el pie de siempre`);
    }
  });

  await t('HTML', 'el código va escapado en el enlace', async () => {
    const h = await pagina({ tarjeta: { ...TARJETA, codigo: 'XR"><img src=x onerror=alert(1)>', wallet: { apple: true } } });
    assert.ok(!h.includes('"><img') && !h.includes('<img src=x'), 'el código salió crudo');
    assert.ok(h.includes('href="/api/tarjeta/XR%22%3E%3Cimg%20src%3Dx%20onerror%3Dalert(1)%3E/apple-wallet"'), h.slice(0, 300));
  });

  await t('PREP', 'el script de Mario: la solicitud, el certificado de «Apple» y la variable lista, sin mostrar la llave', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rwaw-prep-'));
    try {
      const env = { ...process.env, XABOR_APPLE_WALLET_DIR: dir, XABOR_APPLE_WALLET_COPIAR: join(dir, 'copiar.mjs') };
      delete env.APPLE_WALLET_CREDENCIALES;
      writeFileSync(join(dir, 'copiar.mjs'), "import { writeFileSync } from 'fs';\nlet t='';process.stdin.on('data',d=>t+=d).on('end',()=>writeFileSync(process.argv[1]+'.txt',t));\n");
      const correrPrep = (...a) => spawnSync(process.execPath, [join(RAIZ, 'scripts', 'apple-wallet-preparar.mjs'), ...a], { cwd: RAIZ, env, encoding: 'utf8', timeout: 60000 });
      let r = correrPrep('solicitud');
      assert.strictEqual(r.status, 0, r.stderr || r.stdout);
      const llave = readFileSync(join(dir, 'llave-pase.pem'), 'utf8');
      assert.ok(llave.includes('PRIVATE KEY'));
      assert.ok(!r.stdout.includes(llave.split('\n')[3]), 'imprimió la llave');
      assert.notStrictEqual(correrPrep('solicitud').status, 0, 'pisó la llave sin --reemplazar');
      assert.strictEqual(readFileSync(join(dir, 'llave-pase.pem'), 'utf8'), llave, 'la llave cambió');
      // «Apple» firma la solicitud con su WWDR y entrega pass.cer en DER.
      const csr = forge.pki.certificationRequestFromPem(readFileSync(join(dir, 'solicitud.certSigningRequest'), 'utf8'));
      assert.ok(csr.verify(), 'la solicitud no va firmada');
      const c = forge.pki.createCertificate();
      c.publicKey = csr.publicKey; c.serialNumber = '0c';
      c.validity.notBefore = new Date(Date.now() - 86400_000); c.validity.notAfter = new Date(Date.now() + 365 * 86400_000);
      c.setSubject([{ type: lib.OID_UID, value: PT }, { name: 'commonName', value: `Pass Type ID: ${PT}` }, { shortName: 'OU', value: TEAM }, { name: 'countryName', value: 'MX' }]);
      c.setIssuer(WWDR.sujeto);
      c.setExtensions([{ name: 'basicConstraints', cA: false }, { name: 'keyUsage', digitalSignature: true }, { name: 'extKeyUsage', clientAuth: true }]);
      c.sign(WWDR.llave.privadaForge, forge.md.sha256.create());
      const der = (pem) => Buffer.from(forge.asn1.toDer(forge.pki.certificateToAsn1(forge.pki.certificateFromPem(pem))).getBytes(), 'binary');
      writeFileSync(join(dir, 'pass.cer'), der(forge.pki.certificateToPem(c)));
      writeFileSync(join(dir, 'wwdr.cer'), der(WWDR.pem));
      const otro = lib.crearWwdr('otro');
      writeFileSync(join(dir, 'otro.cer'), der(otro.pem));
      r = correrPrep('variable', join(dir, 'pass.cer'), join(dir, 'otro.cer'));
      assert.notStrictEqual(r.status, 0, 'aceptó un WWDR que no es');
      assert.ok(!existsSync(join(dir, 'copiar.mjs.txt')), 'copió unas credenciales malas');
      r = correrPrep('variable', join(dir, 'pass.cer'), join(dir, 'wwdr.cer'));
      assert.strictEqual(r.status, 0, r.stderr || r.stdout);
      const valor = readFileSync(join(dir, 'copiar.mjs.txt'), 'utf8');
      assert.ok(!(r.stdout + r.stderr).includes(valor.slice(100, 160)) && !(r.stdout + r.stderr).includes('PRIVATE KEY'), 'imprimió el valor');
      assert.ok(r.stdout.includes(PT) && r.stdout.includes(TEAM), r.stdout);
      process.env.APPLE_WALLET_CREDENCIALES = valor;
      const cred = wa.credencialesApple();
      assert.ok(cred && cred.passTypeId === PT && cred.teamId === TEAM, 'el servidor no aceptaría lo que copió el script');
    } finally {
      delete process.env.APPLE_WALLET_CREDENCIALES;
      wa._reiniciarParaPruebas();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  wa._reiniciarParaPruebas();
  const XABOR = await wa.imagenesDe(null);

  await t('IMG', 'el logo de la tienda en sus tres tamaños, una sola descarga; si falla, el icono de Xabor', async () => {
    const marca = IMG.pedidos.length;
    const rojo = await wa.imagenesDe('/logo-rojo.png');
    assert.deepStrictEqual(Object.keys(rojo).sort(), ['icon.png', 'icon@2x.png', 'icon@3x.png', 'logo.png', 'logo@2x.png', 'logo@3x.png']);
    for (const [n, m] of [['icon.png', [29, 29]], ['icon@2x.png', [58, 58]], ['icon@3x.png', [87, 87]],
      ['logo.png', [100, 50]], ['logo@2x.png', [200, 100]], ['logo@3x.png', [300, 150]]]) {
      assert.deepStrictEqual(await medida(rojo[n]), m, n);
    }
    assert.ok(!(await mismaImagen(rojo['logo.png'], XABOR['logo.png'])), 'salió el de Xabor');
    await wa.imagenesDe('/logo-rojo.png');
    assert.deepStrictEqual(IMG.pedidos.slice(marca), ['/logo-rojo.png'], 'se bajó dos veces');
    const azul = await wa.imagenesDe('/logo-redirige');
    assert.deepStrictEqual(await medida(azul['logo.png']), [50, 50], 'no siguió la redirección');
    for (const r of ['/logo-no-existe.png', '/logo-texto', '/logo-enorme', 'javascript:alert(1)', 'http://127.0.0.1/x.png']) {
      const imgs = await wa.imagenesDe(r);
      assert.ok(await mismaImagen(imgs['logo.png'], XABOR['logo.png']), `${r}: no cayó al de Xabor`);
      assert.ok(await mismaImagen(imgs['icon@3x.png'], XABOR['icon@3x.png']), `${r}: icono`);
    }
  });

  await t('IMG', 'en producción el logo nunca se baja de la red interna ni por http', async () => {
    const antes = process.env.NODE_ENV;
    wa._reiniciarParaPruebas();
    try {
      process.env.NODE_ENV = 'production';
      const marca = IMG.conexiones;
      for (const r of [`https://127.0.0.1:${PUERTO_IMG}/logo-rojo.png`, `https://localhost:${PUERTO_IMG}/logo-rojo.png`,
        '/logo-rojo.png' /* PUBLIC_URL es http */]) {
        const imgs = await wa.imagenesDe(r);
        assert.ok(await mismaImagen(imgs['logo.png'], XABOR['logo.png']), `${r}: no cayó al de Xabor`);
      }
      assert.strictEqual(IMG.conexiones, marca, 'se conectó a la red interna');
    } finally {
      process.env.NODE_ENV = antes;
      wa._reiniciarParaPruebas();
    }
  });

  // ── Diseño 2: la franja ──
  const DISENO = { version: fr.VERSION_DISENO, fondo: 'rgb(18, 58, 188)', tinta: 'rgb(255, 255, 255)', etiqueta: 'REWARDS', nombre: 'Taquería' };

  await t('FRANJA', 'el nombre corto y la etiqueta salen del negocio y del programa', async () => {
    assert.deepStrictEqual(fr.nombresDelPase('Mapolato Obispado', 'Mapolato Rewards'), { nombre: 'Mapolato', etiqueta: 'REWARDS' });
    assert.deepStrictEqual(fr.nombresDelPase('Taquería RWAW', 'Rewards'), { nombre: 'Taquería RWAW', etiqueta: 'REWARDS' });
    assert.deepStrictEqual(fr.nombresDelPase('Taqueria  rwaw', 'Taquería RWAW Club'), { nombre: 'Taquería RWAW', etiqueta: 'CLUB' });
    assert.deepStrictEqual(fr.nombresDelPase('Mapolato', 'Mapolato'), { nombre: 'Mapolato', etiqueta: 'REWARDS' });
    assert.deepStrictEqual(fr.nombresDelPase('', ''), { nombre: 'Xabor', etiqueta: 'REWARDS' });
  });

  await t('FRANJA', 'recorta el logo sobre fondo liso o transparente; una foto, un sello o un cuadro liso no', async () => {
    const letras = await fr.siluetaDe(LOGO_LETRAS);
    assert.ok(letras, 'no recortó las letras sobre blanco');
    // El recuadro de las letras (360×70) y 2 px de orilla por lado; el JPEG
    // corre la orilla a lo más un pixel.
    assert.ok(Math.abs(letras.ancho - 364) <= 2 && Math.abs(letras.alto - 74) <= 2, `${letras.ancho}x${letras.alto}`);
    const transp = await fr.siluetaDe(LOGO_TRANSP);
    assert.ok(transp, 'no recortó sobre transparente');
    assert.deepStrictEqual([transp.ancho, transp.alto], [284, 64]);
    for (const [n, b] of [['sello', LOGO_SELLO], ['foto', LOGO_FOTO], ['degradado', LOGO_DEGRADADO],
      ['cuadro rojo', LOGO_ROJO], ['cuadro azul', LOGO_AZUL]]) {
      assert.strictEqual(await fr.siluetaDe(b), null, `${n}: la silueta sería una mancha`);
    }
  });

  await t('FRANJA', 'el pase vigente lleva la franja en sus tres tamaños: el logo grande, de un solo color y sin su fondo', async () => {
    wa._reiniciarParaPruebas();
    const marca = IMG.pedidos.length;
    const imgs = await wa.imagenesDe('/logo-letras.jpg', DISENO);
    assert.deepStrictEqual(Object.keys(imgs).sort(), ['icon.png', 'icon@2x.png', 'icon@3x.png', 'strip.png', 'strip@2x.png', 'strip@3x.png']);
    for (const [n, m] of [['strip.png', [375, 144]], ['strip@2x.png', [750, 288]], ['strip@3x.png', [1125, 432]]]) {
      assert.deepStrictEqual(await medida(imgs[n]), m, n);
    }
    const s = imgs['strip@2x.png'];
    assert.deepStrictEqual(await pixel(s, 4, 4), [18, 58, 188], 'el fondo no es el del pase');
    assert.strictEqual((await contar(s, rojizo)).n, 0, 'quedó el color original del logo');
    const b = await contar(s, blanco);
    assert.ok(b.n > 750 * 288 * 0.05, `poco logo: ${b.n} pixeles`);
    assert.ok(b.ancho >= 560, `el logo no es grande: ${b.ancho} de 750`);
    // Las letras de un logo transparente también, y del color de la tinta.
    const t2 = await wa.imagenesDe('/logo-transparente.png', { ...DISENO, fondo: 'rgb(245, 245, 245)', tinta: 'rgb(17, 24, 39)' });
    const oscuros = await contar(t2['strip@2x.png'], (r, g, bl) => r < 40 && g < 45 && bl < 60);
    assert.ok(oscuros.ancho >= 560, `logo transparente: ${oscuros.ancho}`);
    // El logo y la franja salen de una sola descarga.
    await wa.imagenesDe('/logo-letras.jpg');
    await wa.imagenesDe('/logo-letras.jpg', DISENO);
    assert.deepStrictEqual(IMG.pedidos.slice(marca).filter((p) => p === '/logo-letras.jpg'), ['/logo-letras.jpg'], 'se bajó dos veces');
  });

  await t('FRANJA', 'sin logo que recortar, la franja lleva el nombre en letras; el texto va escapado', async () => {
    const letras = (await wa.imagenesDe(null, DISENO))['strip@2x.png'];
    for (const r of [null, '/logo-rojo.png', '/logo-sello.png', '/logo-foto.png', '/logo-no-existe.png']) {
      const imgs = await wa.imagenesDe(r, DISENO);
      assert.ok(!('logo.png' in imgs), `${r}: logo chico en el pase vigente`);
      assert.ok(await mismaImagen(imgs['strip@2x.png'], letras), `${r}: no salió el nombre en letras`);
    }
    const b = await contar(letras, blanco);
    assert.ok(b.n > 1500, `sin letras: ${b.n}`);
    const rojo = await wa.imagenesDe('/logo-rojo.png', DISENO);
    assert.ok(!(await mismaImagen(rojo['icon@3x.png'], XABOR['icon@3x.png'])), 'el icono no salió del logo de la tienda');
    const raro = await fr.franjaPng(null, { ...DISENO, nombre: '<b>&"Tacos"</b>', etiqueta: "A&B <CLUB>'" });
    assert.deepStrictEqual(await medida(raro['strip@3x.png']), [1125, 432]);
    assert.ok((await contar(raro['strip.png'], blanco)).n > 100, 'el texto raro no se dibujó');
  });

  // ════════════ Con base ════════════
  const crear = async (nombre, slug) => (await pool.query(
    'INSERT INTO negocios (nombre, slug) VALUES ($1, $2) RETURNING id::text AS id', [nombre, slug])).rows[0].id;
  NEG_T = await crear(`RW Apple ${suf}`, `rw-aw-${suf}`);
  NEG_U = await crear(`RW Apple U ${suf}`, `rw-awu-${suf}`);
  for (const n of [NEG_T, NEG_U]) {
    await fijarModulo(n, 'rewards'); await fijarRewards(n);
    await bandera(n, tq.CLAVE_TARJETA_QR, true); await appleEn(n, false);
  }
  await pool.query(
    `INSERT INTO tienda_config (negocio_id, estado, slug_publico, titular, modalidades, cuentas_clientes, color_primario, logo_url)
     VALUES ($1,'publicada',$2,'Taquería RWAW',$3,TRUE,'#123abc','/logo-rojo.png')`,
    [NEG_T, `rw-aw-${suf}`, JSON.stringify(['recoger'])]);
  await cuenta(NEG_T, T1, 250, 'María José López');
  await cuenta(NEG_T, T2, 80, 'Pedro Páramo');
  await cuenta(NEG_U, U1, 30, 'Lucía Rivas');
  let K1 = await emitir(NEG_T, T1);
  const K2 = await emitir(NEG_T, T2);
  const KU = await emitir(NEG_U, U1);

  await t('CFG', 'sin credenciales en el servidor: ni botón, ni pase, ni avisos', async () => {
    wa._reiniciarParaPruebas();
    await appleEn(NEG_T, true);
    try {
      assert.strictEqual(await wa.appleWalletDisponible(NEG_T), false);
      await assert.rejects(wa.paseAppleDeTarjeta(K1.codigo), (e) => e instanceof wa.WalletAppleError && e.status === 404);
      assert.deepStrictEqual(await wa.sincronizarPasesApple(), { omitido: 'sin_credenciales' });
      assert.strictEqual(A.conexiones, 0, 'se conectó a APNs');
      assert.strictEqual(await paseDe(K1.id), null);
    } finally { await appleEn(NEG_T, false); }
  });

  conCredenciales();
  wa._reiniciarParaPruebas();
  servidor = await arrancarServidor({
    PORT: PUERTO, PUBLIC_URL: IMG_BASE,
    APPLE_WALLET_CREDENCIALES: CRED_B64, XABOR_AWALLET_APNS: APNS_BASE,
    XABOR_TARJETA_LIMITE_LECTURA: '100000', XABOR_TARJETA_LIMITE_WALLET: '100000', XABOR_AWALLET_LIMITE: '100000',
  });
  base = `http://127.0.0.1:${PUERTO}`;
  await espera(300); // la vuelta de arranque del hijo (sin pases: no avisa a nadie)

  await t('OFF', 'con credenciales pero sin la bandera del negocio: ni botón ni pase', async () => {
    const g = await pedir(`/api/tarjeta/${K1.codigo}`);
    assert.strictEqual(g.status, 200, JSON.stringify(g.body));
    assert.deepStrictEqual(g.body.wallet, { google: false, apple: false });
    const d = await descargar(K1.codigo);
    assert.strictEqual(d.status, 404);
    assert.ok(/text\/html/.test(d.headers.get('content-type')), d.headers.get('content-type'));
    assert.ok(d.buf.toString().includes('Tarjeta no disponible'));
    assert.strictEqual(await paseDe(K1.id), null);
    for (const c of ['XR0000000000', 'nada', '%3Cscript%3Ealert(1)%3C%2Fscript%3E']) {
      const r = await descargar(c);
      assert.strictEqual(r.status, 404, c);
      assert.ok(!r.buf.toString().includes('<script>'), 'la página de error repite lo que se le mandó');
    }
    assert.strictEqual(A.conexiones, 0, 'se conectó a APNs');
  });

  await appleEn(NEG_T, true);
  let F1 = null;

  await t('ADD', 'el .pkpass va firmado por el pase y el WWDR, con lo que debe ver la persona y el QR de la caja', async () => {
    const g = await pedir(`/api/tarjeta/${K1.codigo}`);
    assert.deepStrictEqual(g.body.wallet, { google: false, apple: true });
    const marcaImg = IMG.pedidos.length;
    const d = await descargar(K1.codigo.toLowerCase());
    assert.strictEqual(d.status, 200, d.buf.toString().slice(0, 200));
    assert.strictEqual(d.headers.get('content-type'), 'application/vnd.apple.pkpass');
    assert.strictEqual(d.headers.get('cache-control'), 'no-store');
    assert.ok(/^attachment; filename="tarjeta\.pkpass"$/.test(d.headers.get('content-disposition')), d.headers.get('content-disposition'));
    const x = abrir(d.buf);
    F1 = await paseDe(K1.id);
    assert.ok(F1, 'no quedó la fila del pase');
    assert.ok(/^xr[0-9a-f]{24}$/.test(F1.objeto_id), F1.objeto_id);
    assert.ok(/^[A-Za-z0-9_-]{32}$/.test(F1.token_apple), 'la llave del pase');
    assert.strictEqual(F1.estado_enviado, 'ACTIVE');
    assert.strictEqual(F1.puntos_enviados, 250);
    assert.ok(F1.huella && F1.cambiado_at, 'sin huella o sin fecha');
    assert.strictEqual(F1.aviso_pendiente, false);
    const nv = calcularNivel(250);
    assert.deepStrictEqual(x.pase, {
      formatVersion: 1, passTypeIdentifier: PT, teamIdentifier: TEAM, serialNumber: F1.objeto_id,
      webServiceURL: `${IMG_BASE}/api/wallet-apple`, authenticationToken: F1.token_apple,
      // El programa se llama «Xabor Rewards» (el de omisión) y no comparte
      // palabras con el negocio: arriba va el nombre del negocio.
      organizationName: 'Taquería RWAW', description: 'Tarjeta de puntos de Taquería RWAW', logoText: 'Taquería RWAW',
      backgroundColor: 'rgb(18, 58, 188)', foregroundColor: 'rgb(255, 255, 255)', labelColor: 'rgb(255, 255, 255)',
      sharingProhibited: true,
      barcodes: [{ format: 'PKBarcodeFormatQR', message: K1.codigo, messageEncoding: 'iso-8859-1', altText: agrupar(K1.codigo) }],
      storeCard: {
        headerFields: [{ key: 'puntos', label: 'PUNTOS', value: 250, numberStyle: 'PKNumberStyleDecimal', changeMessage: 'Ahora tienes %@ puntos.' }],
        primaryFields: [],
        secondaryFields: [{ key: 'nombre', label: 'NOMBRE', value: 'María' }, { key: 'nivel', label: 'NIVEL', value: `${nv.emoji} ${nv.nombre}` }],
        auxiliaryFields: [{ key: 'siguiente', label: `PARA ${nv.siguiente.toUpperCase()}`, value: `faltan ${nv.falta}` }],
        backFields: [
          { key: 'canje', label: 'Cómo usar tus puntos', value: 'Cada 100 puntos valen $50 de descuento. Muestra este pase en caja para sumar o canjear.' },
          { key: 'tarjeta', label: 'Tarjeta', value: agrupar(K1.codigo) },
          { key: 'saldo', label: 'Saldo', value: 'Se pone al día solo, unos minutos después de cada compra. En caja siempre cuenta el saldo real.' },
        ],
      },
    });
    assert.strictEqual(g.body.programa, 'Xabor Rewards');
    assert.deepStrictEqual(Object.keys(x.archivos).filter((n) => n.endsWith('.png')).sort(),
      ['icon.png', 'icon@2x.png', 'icon@3x.png', 'strip.png', 'strip@2x.png', 'strip@3x.png'], 'imágenes del pase');
    assert.deepStrictEqual(await medida(x.archivos['strip@3x.png']), [1125, 432]);
    assert.deepStrictEqual(await pixel(x.archivos['strip.png'], 1, 1), [18, 58, 188], 'la franja no es del color del pase');
    assert.deepStrictEqual(IMG.pedidos.slice(marcaImg), ['/logo-rojo.png']);
  });

  await t('ADD', 'bajarlo otra vez da el mismo pase, sin tocar la fecha ni volver a bajar el logo', async () => {
    const marcaImg = IMG.pedidos.length;
    const x = abrir((await descargar(K1.codigo)).buf);
    assert.strictEqual(x.pase.serialNumber, F1.objeto_id);
    assert.strictEqual(x.pase.authenticationToken, F1.token_apple);
    const f = await paseDe(K1.id);
    assert.strictEqual(f.id, F1.id);
    assert.strictEqual(f.cambiado_at.getTime(), F1.cambiado_at.getTime(), 'la fecha cambió sin cambio');
    assert.strictEqual(IMG.pedidos.length, marcaImg, 'volvió a bajar el logo');
  });

  await t('IDEM', 'una vuelta justo después no anota ni avisa nada', async () => {
    const marca = A.avisos.length;
    const s = await sincronizar();
    assert.deepStrictEqual([s.cambiados, s.anulados, s.avisados, s.errores], [0, 0, 0, 0], JSON.stringify(s));
    assert.strictEqual(A.avisos.length, marca);
    assert.strictEqual((await paseDe(K1.id)).cambiado_at.getTime(), F1.cambiado_at.getTime());
  });

  await t('WS', 'registrar: 201 la primera vez, 200 después; sin la llave del pase, 401; datos malos, 400', async () => {
    let r = await registrar(DEV(1), F1, P1);
    assert.strictEqual(r.status, 201);
    r = await registrar(DEV(1), F1, P1);
    assert.strictEqual(r.status, 200);
    assert.deepStrictEqual(await registrosDe(F1.id), [DEV(1)]);
    for (const [caso, llave] of [['otra llave', 'x'.repeat(32)], ['llave corta', 'abc'], ['la serie como llave', F1.objeto_id]]) {
      assert.strictEqual((await registrar(DEV(9), F1, P1, llave)).status, 401, caso);
    }
    assert.strictEqual((await ws(rutaReg(DEV(9), F1.objeto_id), { method: 'POST', body: { pushToken: P1 } })).status, 401, 'sin llave');
    assert.strictEqual((await ws(rutaReg(DEV(9), F1.objeto_id, 'pass.mx.otro'), { method: 'POST', llave: F1.token_apple, body: { pushToken: P1 } })).status, 401, 'otro tipo');
    assert.strictEqual((await ws(rutaReg(DEV(9), 'xr' + '0'.repeat(24)), { method: 'POST', llave: F1.token_apple, body: { pushToken: P1 } })).status, 401, 'otra serie');
    assert.strictEqual((await registrar(DEV(9), F1, 'no-es-hex')).status, 400, 'token de APNs malo');
    assert.strictEqual((await registrar('mal id', F1, P1)).status, 400, 'aparato malo');
    assert.strictEqual((await registrar(DEV(9), F1, 'no-es-hex', 'x'.repeat(32))).status, 401, 'sin llave no se dice qué estaba mal');
    assert.strictEqual(await existeAparato(DEV(9)), false, 'se guardó un aparato rechazado');
    // Un aparato que cambia de token de APNs se queda con el nuevo.
    r = await registrar(DEV(1), F1, P3);
    assert.strictEqual(r.status, 200);
    assert.strictEqual((await pool.query('SELECT push_token FROM rewards_wallet_apple_dispositivos WHERE dispositivo = $1', [DEV(1)])).rows[0].push_token, P3);
    await registrar(DEV(1), F1, P1);
    assert.strictEqual((await registrar(DEV(2), F1, P2)).status, 201);
  });

  await t('WS', '«qué cambió»: solo números de serie y la marca; nada nuevo o aparato ajeno, 204', async () => {
    const r = await cambios(DEV(1));
    assert.strictEqual(r.status, 200);
    assert.deepStrictEqual(r.json, { serialNumbers: [F1.objeto_id], lastUpdated: String(segundo(F1.cambiado_at)) });
    assert.strictEqual((await cambios(DEV(1), r.json.lastUpdated)).status, 204);
    assert.deepStrictEqual((await cambios(DEV(1), String(Number(r.json.lastUpdated) - 1))).json?.serialNumbers, [F1.objeto_id]);
    assert.strictEqual((await cambios(DEV(8))).status, 204, 'aparato que no existe');
    assert.strictEqual((await ws(`/devices/${DEV(1)}/registrations/pass.mx.otro`)).status, 204, 'otro tipo');
  });

  await t('WS', 'el pase: 200 con Last-Modified, 304 si no cambió, 401 sin su llave; pedirlo no cambia nada', async () => {
    const r = await paseWs(F1);
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.headers.get('content-type'), 'application/vnd.apple.pkpass');
    assert.strictEqual(r.headers.get('cache-control'), 'no-store');
    const lm = r.headers.get('last-modified');
    assert.strictEqual(lm, new Date(segundo(F1.cambiado_at) * 1000).toUTCString());
    assert.strictEqual(abrir(r.buf).pase.storeCard.headerFields[0].value, 250);
    assert.strictEqual((await paseWs(F1, { ims: lm })).status, 304);
    assert.strictEqual((await paseWs(F1, { ims: new Date(Date.parse(lm) - 1000).toUTCString() })).status, 200);
    assert.strictEqual((await paseWs(F1, { llave: 'y'.repeat(32) })).status, 401);
    assert.strictEqual((await ws(`/passes/${PT}/${F1.objeto_id}`)).status, 401);
    assert.strictEqual((await ws(`/passes/pass.mx.otro/${F1.objeto_id}`, { llave: F1.token_apple })).status, 401);
    assert.strictEqual((await paseDe(K1.id)).cambiado_at.getTime(), F1.cambiado_at.getTime());
  });

  await t('WS', 'el log de Apple se anota corto y sin llaves; un cuerpo grande se rechaza', async () => {
    const r = await ws('/log', { method: 'POST', body: { logs: ['Web service error ApplePass secretoDeSuite123456\nlinea dos'] } });
    assert.strictEqual(r.status, 200);
    await espera(200);
    const salida = servidor.obtenerSalida();
    assert.ok(salida.includes('[RewardsWallet] Apple dice: Web service error ApplePass *** linea dos'), salida.slice(-500));
    assert.ok(!salida.includes('secretoDeSuite123456'), 'la llave llegó al log');
    const grande = await ws('/log', { method: 'POST', cruda: JSON.stringify({ logs: ['z'.repeat(20000)] }) });
    assert.strictEqual(grande.status, 413, 'aceptó un cuerpo de 20 KB');
  });

  await t('WS', 'a lo más 10 aparatos por pase; borrar quita el registro y el aparato que queda sin pases', async () => {
    for (let i = 1; i <= 12; i++) {
      assert.strictEqual((await registrar(DEV(`x${String(i).padStart(2, '0')}`), F1, PUSH(`d${(i % 10)}`))).status, 201, `aparato ${i}`);
    }
    const quedan = await registrosDe(F1.id);
    assert.strictEqual(quedan.length, 10, quedan.join());
    // Salieron los cuatro más viejos (DEV 1 y 2, x01 y x02), y con ellos sus aparatos.
    assert.deepStrictEqual(quedan, Array.from({ length: 10 }, (_, i) => DEV(`x${String(i + 3).padStart(2, '0')}`)));
    for (const d of [DEV(1), DEV(2), DEV('x01'), DEV('x02')]) assert.strictEqual(await existeAparato(d), false, `${d} quedó sin pases y no se borró`);
    for (const d of quedan) {
      assert.strictEqual((await borrar(d, F1)).status, 200);
      assert.strictEqual(await existeAparato(d), false, `${d} no se borró`);
    }
    assert.deepStrictEqual(await registrosDe(F1.id), []);
    assert.strictEqual((await ws(rutaReg(DEV(1), F1.objeto_id), { method: 'DELETE', llave: 'z'.repeat(32) })).status, 401);
    assert.strictEqual((await registrar(DEV(1), F1, P1)).status, 201);
    assert.strictEqual((await registrar(DEV(2), F1, P2)).status, 201);
  });

  await t('SYNC', 'un saldo nuevo se anota y se avisa a cada iPhone, por APNs, con el certificado del pase', async () => {
    const antes = await paseDe(K1.id);
    const marcaTag = (await cambios(DEV(1))).json.lastUpdated;
    await saldo(NEG_T, T1, 300, 250);
    const marca = A.avisos.length;
    const s = await sincronizar();
    assert.deepStrictEqual([s.cambiados, s.avisados, s.errores], [1, 1, 0], JSON.stringify(s));
    const avs = avisosDesde(marca);
    assert.deepStrictEqual(tokensDe(avs), [P1, P2].sort());
    for (const a of avs) assert.deepStrictEqual({ ...a, token: null }, { metodo: 'POST', token: null, tema: PT, tipo: null, cuerpo: '{}', uid: PT });
    const f = await paseDe(K1.id);
    assert.strictEqual(f.puntos_enviados, 300);
    assert.strictEqual(f.aviso_pendiente, false);
    assert.ok(segundo(f.cambiado_at) > segundo(antes.cambiado_at), 'la fecha no avanzó');
    const c = await cambios(DEV(1), marcaTag);
    assert.deepStrictEqual(c.json, { serialNumbers: [F1.objeto_id], lastUpdated: String(segundo(f.cambiado_at)) });
    const r = await paseWs(F1, { ims: new Date(segundo(antes.cambiado_at) * 1000).toUTCString() });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(abrir(r.buf).pase.storeCard.headerFields[0].value, 300);
    const otra = await sincronizar();
    assert.deepStrictEqual([otra.cambiados, otra.avisados], [0, 0], 'avisó dos veces');
  });

  await t('SYNC', 'si un iPhone pide el pase antes de la vuelta, los demás reciben su aviso igual', async () => {
    await saldo(NEG_T, T1, 305, 250);
    const r = await paseWs(F1);
    assert.strictEqual(r.status, 200);
    assert.strictEqual(abrir(r.buf).pase.storeCard.headerFields[0].value, 305);
    assert.strictEqual((await paseDe(K1.id)).aviso_pendiente, true, 'el otro iPhone se quedaría sin enterarse');
    const marca = A.avisos.length;
    const s = await sincronizar();
    assert.deepStrictEqual([s.cambiados, s.avisados], [0, 1], JSON.stringify(s));
    assert.deepStrictEqual(tokensDe(avisosDesde(marca)), [P1, P2].sort());
    assert.strictEqual((await paseDe(K1.id)).aviso_pendiente, false);
  });

  await t('SYNC', 'dos cambios en el mismo segundo no se pierden: la fecha siempre avanza', async () => {
    // Como si el cambio anterior fuera de este mismo segundo (o el reloj se atrasara).
    await pool.query("UPDATE rewards_wallet_pases SET cambiado_at = date_trunc('second', NOW()) + INTERVAL '30 seconds' WHERE id = $1", [F1.id]);
    const marcaTag = (await cambios(DEV(1))).json.lastUpdated;
    await saldo(NEG_T, T1, 306, 250);
    const s = await sincronizar();
    assert.strictEqual(s.cambiados, 1, JSON.stringify(s));
    const c = await cambios(DEV(1), marcaTag);
    assert.strictEqual(c.status, 200, 'el iPhone no se enteraría del cambio');
    assert.ok(Number(c.json.lastUpdated) > Number(marcaTag), `${c.json.lastUpdated} <= ${marcaTag}`);
  });

  await t('SYNC', 'el nivel, el color y el logo de la tienda también llegan', async () => {
    const vuelta = async (cambio, revisar) => {
      await cambio();
      const marca = A.avisos.length;
      const s = await sincronizar();
      assert.deepStrictEqual([s.cambiados, s.avisados], [1, 1], JSON.stringify(s));
      assert.strictEqual(avisosDesde(marca).length, 2);
      const x = abrir((await paseWs(F1)).buf);
      await revisar(x);
    };
    await vuelta(() => saldo(NEG_T, T1, 300, 600), (x) => {
      const nv = calcularNivel(600);
      assert.deepStrictEqual(x.pase.storeCard.secondaryFields[1], { key: 'nivel', label: 'NIVEL', value: `${nv.emoji} ${nv.nombre}` });
    });
    await vuelta(() => pool.query("UPDATE tienda_config SET color_primario = '#f5f5f5' WHERE negocio_id = $1", [NEG_T]), async (x) => {
      assert.strictEqual(x.pase.backgroundColor, 'rgb(245, 245, 245)');
      assert.strictEqual(x.pase.foregroundColor, 'rgb(17, 24, 39)', 'texto claro sobre fondo claro');
      assert.deepStrictEqual(await pixel(x.archivos['strip.png'], 1, 1), [245, 245, 245], 'la franja se quedó del color de antes');
    });
    let franjaAntes = null;
    await vuelta(() => pool.query("UPDATE tienda_config SET logo_url = '/logo-letras.jpg' WHERE negocio_id = $1", [NEG_T]), async (x) => {
      const letras = await wa.imagenesDe('/logo-letras.jpg');
      assert.ok(await mismaImagen(x.archivos['icon@3x.png'], letras['icon@3x.png']), 'no cambió el icono');
      assert.ok((await contar(x.archivos['strip@2x.png'], (r, g, b) => r < 40 && g < 45 && b < 60)).ancho >= 560, 'la franja no trae el logo nuevo');
      franjaAntes = x.archivos['strip@2x.png'];
    });
    // El nombre del programa solo vive en la franja («CLUB» en vez de
    // «REWARDS»): el pass.json no cambia, pero el pase se pone al día.
    await vuelta(() => pool.query("UPDATE rewards_config SET nombre_programa = 'Taquería RWAW Club' WHERE tenant_id = $1", [NEG_T]), async (x) => {
      assert.strictEqual(x.pase.logoText, 'Taquería RWAW');
      assert.ok(!(await mismaImagen(x.archivos['strip@2x.png'], franjaAntes)), 'la franja no cambió');
    });
    await pool.query("UPDATE rewards_config SET nombre_programa = DEFAULT WHERE tenant_id = $1", [NEG_T]);
    await pool.query("UPDATE tienda_config SET color_primario = '#123abc', logo_url = '/logo-rojo.png' WHERE negocio_id = $1", [NEG_T]);
    await sincronizar();
  });

  await t('SYNC', 'un pase con el diseño anterior se pone al día solo y avisa a sus iPhones', async () => {
    // Como el de Mario en Obispado: su huella es la del diseño 1.
    await pool.query("UPDATE rewards_wallet_pases SET huella = 'diseno-1' WHERE id = $1", [F1.id]);
    const marca = A.avisos.length;
    const s = await sincronizar();
    assert.deepStrictEqual([s.cambiados, s.avisados], [1, 1], JSON.stringify(s));
    assert.strictEqual(avisosDesde(marca).length, 2);
    const x = abrir((await paseWs(F1)).buf);
    assert.deepStrictEqual(x.pase.storeCard.primaryFields, []);
    assert.ok(x.archivos['strip@3x.png'] && !x.archivos['logo.png'], 'el pase nuevo no trae la franja');
    const otra = await sincronizar();
    assert.deepStrictEqual([otra.cambiados, otra.avisados], [0, 0], 'avisó dos veces');
  });

  // Modo visitas (migración 183): la vuelta lee las visitas de la base. Sin
  // eso, cada vuelta dibujaría «0 de 10» aunque el cliente lleve sellos.
  await t('SYNC', 'modo visitas: cada visita llega al iPhone con sus sellos; volver a puntos también', async () => {
    const visitas = (n) => pool.query('UPDATE rewards_accounts SET visitas_balance = $3 WHERE tenant_id = $1 AND telefono = $2', [NEG_T, T1, n]);
    await visitas(3);
    await pool.query("UPDATE rewards_config SET modo = 'visitas' WHERE tenant_id = $1", [NEG_T]);
    try {
      let marca = A.avisos.length;
      let s = await sincronizar();
      assert.deepStrictEqual([s.cambiados, s.avisados], [1, 1], JSON.stringify(s));
      assert.strictEqual(avisosDesde(marca).length, 2);
      let x = abrir((await paseWs(F1)).buf);
      // Desde el 4-dic el pase de visitas es un cupón y lo que avisa es «Tu
      // tarjeta» en el reverso (una notificación por cambio).
      assert.ok(x.pase.coupon && !x.pase.storeCard, 'en visitas el pase es un cupón');
      assert.deepStrictEqual(x.pase.coupon.headerFields[0], { key: 'visitas', label: 'VISITAS', value: '3 de 10' });
      assert.deepStrictEqual(x.pase.coupon.backFields.find((f) => f.key === 'novedad'),
        { key: 'novedad', label: 'Tu tarjeta', value: 'Llevas 3 de 10 visitas: te faltan 7 para tu cupón de $100.', changeMessage: '%@' });
      const franja3 = x.archivos['strip@2x.png'];
      // Servir el pase anota su huella. Si la vuelta calculara otra (sin las
      // visitas de la base), avisaría al iPhone en cada vuelta, sin fin.
      s = await sincronizar();
      assert.deepStrictEqual([s.cambiados, s.avisados], [0, 0],
        `la vuelta no ve lo mismo que el pase servido: avisaría en cada vuelta: ${JSON.stringify(s)}`);
      await visitas(4);
      marca = A.avisos.length;
      s = await sincronizar();
      assert.deepStrictEqual([s.cambiados, s.avisados], [1, 1], `una visita nueva no avisó al iPhone: ${JSON.stringify(s)}`);
      x = abrir((await paseWs(F1)).buf);
      assert.strictEqual(x.pase.coupon.headerFields[0].value, '4 de 10');
      assert.strictEqual(x.pase.coupon.backFields.find((f) => f.key === 'novedad').value,
        'Llevas 4 de 10 visitas: te faltan 6 para tu cupón de $100.');
      assert.ok(!(await mismaImagen(x.archivos['strip@2x.png'], franja3)), 'los sellos de la franja no cambiaron');
    } finally {
      await pool.query("UPDATE rewards_config SET modo = 'puntos' WHERE tenant_id = $1", [NEG_T]);
      await visitas(0);
    }
    const s = await sincronizar();
    assert.strictEqual(s.cambiados, 1, 'volver a puntos no puso al día el pase');
    const vuelta = abrir((await paseWs(F1)).buf).pase;
    assert.ok(vuelta.storeCard && !vuelta.coupon, 'al volver a puntos el pase no regresó a tarjeta');
    assert.strictEqual(vuelta.storeCard.headerFields[0].key, 'puntos');
  });

  await t('APNS','un token que Apple ya no reconoce (410, BadDeviceToken) se borra; los demás reciben su aviso', async () => {
    for (const [i, respuesta] of [[0, { status: 410, reason: 'Unregistered' }], [1, { status: 400, reason: 'BadDeviceToken' }]]) {
      A.respuestas.set(P2, [respuesta]);
      await saldo(NEG_T, T1, 310 + i, 600);
      const marca = A.avisos.length;
      const s = await sincronizar();
      assert.deepStrictEqual([s.cambiados, s.errores], [1, 0], JSON.stringify(s));
      assert.deepStrictEqual(tokensDe(avisosDesde(marca)), [P1, P2].sort());
      assert.strictEqual(await existeAparato(DEV(2)), false, `${respuesta.status}: el aparato muerto sigue`);
      assert.deepStrictEqual(await registrosDe(F1.id), [DEV(1)]);
      assert.strictEqual((await paseDe(K1.id)).aviso_pendiente, false);
      assert.strictEqual((await registrar(DEV(2), F1, P2)).status, 201);
    }
  });

  await t('APNS', 'un fallo de APNs deja el aviso pendiente y la siguiente vuelta lo reintenta', async () => {
    A.respuestas.set(P1, [{ status: 500, reason: 'InternalServerError' }]);
    await saldo(NEG_T, T1, 320, 600);
    let marca = A.avisos.length;
    let s = await sincronizar();
    assert.deepStrictEqual([s.cambiados, s.errores], [1, 1], JSON.stringify(s));
    let f = await paseDe(K1.id);
    assert.strictEqual(f.aviso_pendiente, true);
    assert.strictEqual(f.intentos_fallidos, 1);
    assert.ok(/^apns 500 InternalServerError$/.test(f.ultimo_error), f.ultimo_error);
    assert.strictEqual(await existeAparato(DEV(1)), true, 'un 500 no borra el aparato');
    assert.strictEqual(avisosDesde(marca).length, 2);
    marca = A.avisos.length;
    s = await sincronizar();
    assert.deepStrictEqual([s.cambiados, s.avisados, s.errores], [0, 1, 0], JSON.stringify(s));
    assert.deepStrictEqual(tokensDe(avisosDesde(marca)), [P1, P2].sort());
    f = await paseDe(K1.id);
    assert.deepStrictEqual([f.aviso_pendiente, f.intentos_fallidos, f.ultimo_error], [false, 0, null]);
  });

  await t('APNS', 'tras 5 fallos seguidos, una vez por hora', async () => {
    await pool.query("UPDATE rewards_wallet_pases SET aviso_pendiente = true, intentos_fallidos = 5, sincronizado_at = NOW() WHERE id = $1", [F1.id]);
    let marca = A.avisos.length;
    await sincronizar();
    assert.strictEqual(avisosDesde(marca).length, 0, 'insistió antes de la hora');
    await pool.query("UPDATE rewards_wallet_pases SET sincronizado_at = NOW() - INTERVAL '61 minutes' WHERE id = $1", [F1.id]);
    marca = A.avisos.length;
    await sincronizar();
    assert.strictEqual(avisosDesde(marca).length, 2, 'no reintentó pasada la hora');
    assert.strictEqual((await paseDe(K1.id)).aviso_pendiente, false);
  });

  await t('APNS', 'sin APNs no se cae nada: el aviso queda pendiente', async () => {
    const antes = process.env.XABOR_AWALLET_APNS;
    process.env.XABOR_AWALLET_APNS = `https://127.0.0.1:${await puertoLibre()}`;
    try {
      await saldo(NEG_T, T1, 330, 600);
      const s = await sincronizar();
      assert.deepStrictEqual([s.cambiados, s.errores], [1, 1], JSON.stringify(s));
      assert.strictEqual((await paseDe(K1.id)).aviso_pendiente, true);
    } finally { process.env.XABOR_AWALLET_APNS = antes; }
    const s = await sincronizar();
    assert.deepStrictEqual([s.avisados, s.errores], [1, 0], JSON.stringify(s));
  });

  await t('PAUSA', 'en pausa: sin botón ni pase nuevo; los pases se congelan (304) y nadie recibe aviso', async () => {
    await fijarRewards(NEG_T, false);
    let marca;
    try {
      const g = await pedir(`/api/tarjeta/${K1.codigo}`);
      assert.strictEqual(g.body.pausado, true);
      assert.strictEqual(g.body.wallet, undefined);
      assert.strictEqual((await descargar(K1.codigo)).status, 404);
      await saldo(NEG_T, T1, 777, 600);
      marca = A.avisos.length;
      const s = await sincronizar();
      assert.deepStrictEqual([s.cambiados, s.anulados, s.avisados], [0, 0, 0], JSON.stringify(s));
      assert.strictEqual(A.avisos.length, marca);
      assert.strictEqual((await paseWs(F1)).status, 304, 'en pausa el pase no se da ni se anula');
      const f = await paseDe(K1.id);
      assert.deepStrictEqual([f.estado_enviado, f.puntos_enviados], ['ACTIVE', 330]);
    } finally { await fijarRewards(NEG_T, true); }
    marca = A.avisos.length;
    const s = await sincronizar();
    assert.deepStrictEqual([s.cambiados, s.avisados], [1, 1], JSON.stringify(s));
    assert.strictEqual(avisosDesde(marca).length, 2);
    assert.strictEqual(abrir((await paseWs(F1)).buf).pase.storeCard.headerFields[0].value, 777);
  });

  await t('PAUSA', 'con la bandera apagada el pase también se congela (no se anula)', async () => {
    await appleEn(NEG_T, false);
    try {
      assert.deepStrictEqual((await pedir(`/api/tarjeta/${K1.codigo}`)).body.wallet, { google: false, apple: false });
      assert.strictEqual((await descargar(K1.codigo)).status, 404);
      await saldo(NEG_T, T1, 778, 600);
      const marca = A.avisos.length;
      const s = await sincronizar();
      assert.deepStrictEqual([s.cambiados, s.anulados], [0, 0], JSON.stringify(s));
      assert.strictEqual(A.avisos.length, marca);
      assert.strictEqual((await paseWs(F1)).status, 304);
      assert.strictEqual((await paseDe(K1.id)).estado_enviado, 'ACTIVE');
    } finally { await appleEn(NEG_T, true); }
    const s = await sincronizar();
    assert.deepStrictEqual([s.cambiados, s.avisados], [1, 1], JSON.stringify(s));
  });

  let F2 = null;
  await t('CONC', 'cinco descargas a la vez: un pase, la misma serie, una sola fecha', async () => {
    const res = await Promise.all(Array.from({ length: 5 }, () => descargar(K2.codigo)));
    assert.deepStrictEqual(res.map(r => r.status), [200, 200, 200, 200, 200]);
    const series = new Set(res.map(r => abrir(r.buf).pase.serialNumber));
    assert.strictEqual(series.size, 1, [...series].join());
    const { rows } = await pool.query(`SELECT count(*)::int AS n FROM rewards_wallet_pases WHERE tarjeta_id = $1 AND proveedor = 'apple'`, [K2.id]);
    assert.strictEqual(rows[0].n, 1);
    F2 = await paseDe(K2.id);
    assert.ok(F2.cambiado_at.getTime() <= Date.now() + 1500, `la fecha se adelantó de más: ${F2.cambiado_at.toISOString()}`);
  });

  await t('REE', 'reemitir anula el pase viejo y lo avisa; el pase nuevo es otro y el viejo ya no se baja', async () => {
    const viejo = K1;
    K1 = await emitir(NEG_T, T1, true);
    const marca = A.avisos.length;
    const s = await sincronizar();
    assert.deepStrictEqual([s.anulados, s.avisados, s.errores], [1, 1, 0], JSON.stringify(s));
    assert.deepStrictEqual(tokensDe(avisosDesde(marca)), [P1, P2].sort());
    const f = await paseDe(viejo.id);
    assert.deepStrictEqual([f.estado_enviado, f.aviso_pendiente, f.huella], ['EXPIRED', false, null]);
    const r = await paseWs(F1);
    assert.strictEqual(r.status, 200);
    const anulado = abrir(r.buf);
    const x = anulado.pase;
    assert.strictEqual(x.voided, true);
    assert.strictEqual(x.barcodes, undefined, 'el pase anulado trae QR');
    assert.strictEqual(x.storeCard.primaryFields[0].value, 'Ya no es válida');
    // Con el diseño de antes: logo chico y sin franja (el aviso iría encima).
    assert.strictEqual(x.logoText, 'Xabor Rewards');
    assert.ok(anulado.archivos['logo.png'] && !anulado.archivos['strip.png'], 'el pase anulado trae franja');
    const m2 = A.avisos.length;
    const s2 = await sincronizar();
    assert.deepStrictEqual([s2.revisados, s2.anulados, s2.avisados], [1, 0, 0], JSON.stringify(s2));
    assert.strictEqual(A.avisos.length, m2, 'avisó otra vez');
    // Anulado también con la bandera apagada: esa tarjeta ya no vale en caja.
    await appleEn(NEG_T, false);
    try {
      assert.strictEqual(abrir((await paseWs(F1)).buf).pase.voided, true, 'con la bandera apagada se congeló en vez de anularse');
    } finally { await appleEn(NEG_T, true); }
    assert.strictEqual((await descargar(viejo.codigo)).status, 404);
    const nuevo = abrir((await descargar(K1.codigo)).buf).pase;
    assert.notStrictEqual(nuevo.serialNumber, F1.objeto_id);
    assert.notStrictEqual(nuevo.authenticationToken, F1.token_apple);
    assert.strictEqual(nuevo.barcodes[0].message, K1.codigo);
  });

  await t('REE', 'la reversa de la 181 se niega con pases de Apple emitidos', async () => {
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      await assert.rejects(c.query(leer('migrations', '181_rewards_wallet_apple_down.sql')), /pases de Apple/);
    } finally { await c.query('ROLLBACK').catch(() => {}); c.release(); }
    const { rows } = await pool.query("SELECT to_regclass('rewards_wallet_apple_registros') AS t");
    assert.ok(rows[0].t, 'se borró la tabla');
  });

  await t('BAJA', 'desinscribir anula el pase y lo avisa; reinscribir lo reactiva', async () => {
    assert.strictEqual((await registrar(DEV(3), F2, P3)).status, 201);
    await pool.query('UPDATE rewards_accounts SET inscrito_at = NULL, inscripcion_origen = NULL WHERE tenant_id = $1 AND telefono = $2', [NEG_T, T2]);
    let marca = A.avisos.length;
    let s = await sincronizar();
    assert.deepStrictEqual([s.anulados, s.avisados], [1, 1], JSON.stringify(s));
    assert.deepStrictEqual(tokensDe(avisosDesde(marca)), [P3]);
    assert.strictEqual(abrir((await paseWs(F2)).buf).pase.voided, true);
    assert.strictEqual((await descargar(K2.codigo)).status, 404);
    await pool.query('UPDATE rewards_accounts SET inscrito_at = NOW(), inscripcion_origen = $3 WHERE tenant_id = $1 AND telefono = $2', [NEG_T, T2, 'caja']);
    marca = A.avisos.length;
    s = await sincronizar();
    assert.deepStrictEqual([s.cambiados, s.avisados], [1, 1], JSON.stringify(s));
    assert.deepStrictEqual(tokensDe(avisosDesde(marca)), [P3]);
    const x = abrir((await paseWs(F2)).buf).pase;
    assert.strictEqual(x.voided, undefined);
    assert.strictEqual(x.storeCard.headerFields[0].value, 80);
    assert.strictEqual((await paseDe(K2.id)).estado_enviado, 'ACTIVE');
  });

  await t('ISO', 'la bandera de un negocio no enciende a otro; la llave de un pase no abre otro', async () => {
    assert.deepStrictEqual((await pedir(`/api/tarjeta/${KU.codigo}`)).body.wallet, { google: false, apple: false });
    assert.strictEqual((await descargar(KU.codigo)).status, 404);
    await appleEn(NEG_U, true);
    let FU;
    try {
      assert.strictEqual((await descargar(KU.codigo)).status, 200);
      FU = await paseDe(KU.id);
    } finally { await appleEn(NEG_U, false); }
    assert.strictEqual((await descargar(KU.codigo)).status, 404);
    assert.strictEqual((await ws(`/passes/${PT}/${FU.objeto_id}`, { llave: F2.token_apple })).status, 401, 'la llave de T abrió el pase de U');
    assert.strictEqual((await registrar(DEV(4), FU, P1, F2.token_apple)).status, 401);
    await saldo(NEG_U, U1, 99, 99);
    const s = await sincronizar();
    assert.deepStrictEqual([s.cambiados, s.anulados], [0, 0], JSON.stringify(s));
    assert.strictEqual((await paseDe(KU.id)).puntos_enviados, 30, 'se puso al día un negocio apagado');
  });

  await t('LOCK', 'con otra vuelta en curso, esta no hace nada', async () => {
    const c = await pool.connect();
    try {
      await c.query("SELECT pg_advisory_lock(hashtextextended('rewards-wallet-apple', 0))");
      await saldo(NEG_T, T2, 85, 85);
      const marca = A.avisos.length;
      assert.deepStrictEqual(await wa.sincronizarPasesApple(), { omitido: 'en_curso' });
      assert.strictEqual(A.avisos.length, marca);
    } finally {
      await c.query("SELECT pg_advisory_unlock(hashtextextended('rewards-wallet-apple', 0))").catch(() => {});
      c.release();
    }
    const s = await sincronizar();
    assert.deepStrictEqual([s.cambiados, s.avisados], [1, 1], JSON.stringify(s));
  });

  await t('PRIV', 'en los pases y en APNs: ni teléfonos ni apellidos; en el log, ni llaves ni tokens', async () => {
    assert.ok(PASES.length >= 15, `pocos pases revisados: ${PASES.length}`);
    const texto = PASES.map(p => JSON.stringify(p)).join('\n');
    for (const x of TELS) assert.ok(!texto.includes(x) && !texto.includes(x.slice(-8)), `salió el teléfono ${x}`);
    for (const ap of ['López', 'José', 'Páramo', 'Rivas']) assert.ok(!texto.includes(ap), `salió «${ap}»`);
    assert.ok(!/telefono|phone/i.test(texto), 'un campo de teléfono');
    assert.ok(texto.includes('María') && texto.includes('Pedro'), 'no se revisó lo que se mandó');
    assert.ok(A.avisos.length >= 20, `pocos avisos: ${A.avisos.length}`);
    assert.ok(A.avisos.every(a => a.cuerpo === '{}'), 'un aviso de APNs llevó datos');
    const salida = servidor.obtenerSalida();
    const { rows } = await pool.query(`SELECT token_apple FROM rewards_wallet_pases WHERE proveedor = 'apple'`);
    for (const secreto of [TROZO_LLAVE, 'PRIVATE KEY', CRED_B64.slice(300, 360), P1, P2, P3, ...rows.map(r => r.token_apple)]) {
      assert.ok(!salida.includes(secreto), `el log del servidor trae ${secreto.slice(0, 12)}…`);
    }
  });

  await t('JOB', 'el trabajo de 5 minutos va aparte; el servicio web tiene su límite de cuerpo antes del general', () => {
    const srv = leer('src', 'server.js');
    const i = srv.indexOf('const walletApple = () =>');
    assert.ok(i > 0, 'falta el trabajo');
    const bloque = srv.slice(i, srv.indexOf('setInterval(walletApple, 5 * 60 * 1000);', i) + 45);
    assert.ok(bloque.includes("import('./services/rewardsWalletApple.js')") && bloque.includes('.catch('), bloque);
    assert.ok(bloque.includes('setInterval(walletApple, 5 * 60 * 1000);'), 'no corre cada 5 minutos');
    const limite = srv.indexOf("app.use('/api/wallet-apple', express.json({ limit: '16kb' }));");
    assert.ok(limite > 0 && limite < srv.indexOf("limit: '20mb'"), 'el límite propio va después del general');
  });

} catch (e) {
  console.error('ERROR FATAL EN LA SUITE:', e);
  fallidas++; fallos.push(`fatal: ${e.message}`);
} finally {
  if (servidor) servidor.detener();
  await limpiar().catch(() => {});
  srvApns.close();
  srvImg.close();
  await pool.end().catch(() => {});
}

console.log(`\n${pasadas} pasadas, ${fallidas} fallidas`);
if (fallos.length) { console.log('FALLOS:'); fallos.forEach(f => console.log(' - ' + f)); }
process.exit(fallidas ? 1 : 0);
