// Tarjeta de Rewards en Google Wallet — Fase 2 de la tarjeta digital (2-dic-2026).
//
// Google Wallet se simula aquí mismo (127.0.0.1): un servidor que verifica la
// firma RS256 de la cuenta de servicio, emite tokens y guarda clases y
// objetos con las reglas de la API real (409 si ya existe, 404 si no, 401 sin
// token válido). La suite nunca sale a internet.
//
// Lo que sostiene:
//
//   CFG   Sin GOOGLE_WALLET_ISSUER_ID y GOOGLE_WALLET_CREDENCIALES no se llama
//         a Google; un valor mal formado lo apaga sin escribir la llave en el
//         log; en producción las direcciones de prueba no valen.
//   MIG   La 180 es aditiva, va al final del runner, se aplica dos veces sin
//         error y su reversa no borra pases emitidos.
//   HTML  El botón: solo con wallet.google, nunca en iPhone; solo abre
//         enlaces de pay.google.com; un error se dice y el botón vuelve.
//   OFF   Con credenciales pero sin rewards_wallet_google_v1: ni botón ni pase;
//         apagarla congela los pases ya emitidos (no los vence).
//   ADD   El enlace va firmado y solo nombra el objeto; la clase y el objeto
//         llevan lo que debe ver la persona y el QR es el de la caja.
//   IDEM  Lo que no cambió no se vuelve a mandar.
//   SYNC  Saldo, nivel, color y logo llegan a Google en la siguiente vuelta.
//   PAUSA En pausa no hay botón ni envíos; al reanudar se pone al día.
//   ERR   Un fallo de Google se reintenta; tras 5, una vez por hora; el 401
//         renueva el token; al cliente nunca le llega un detalle interno.
//   TOKEN Un token sirve para muchas llamadas.
//   REE   Reemitir vence el pase viejo; el nuevo es otro objeto.
//   BAJA  Desinscribir vence el pase; reinscribir lo reactiva.
//   ISO   La bandera de un negocio no enciende a otro.
//   CONC  Cinco clics a la vez: una clase, un objeto, ningún error.
//   LOCK  Dos sincronizaciones a la vez: la segunda no hace nada.
//   PRIV  A Google nunca llega el teléfono ni el apellido.
//   JOB   El trabajo de 5 minutos está fuera del camino de la venta.
//
// Negocios: T (con tienda) y U, los dos propios de la suite.
import http from 'http';
import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { spawnSync } from 'child_process';
import { generateKeyPairSync, createVerify } from 'crypto';
import vm from 'vm';
import assert from 'assert';
import { arrancarServidor } from './lib-servidor.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const RAIZ = join(__dirname, '..');
const PUERTO = process.env.TEST_PORT_RWGW || '4762';
const PUERTO_GOOGLE = process.env.TEST_PORT_RWGW_GOOGLE || '4763';
const G_BASE = `http://127.0.0.1:${PUERTO_GOOGLE}`;

// ── La cuenta de servicio de prueba (llave generada aquí, nunca real) ──────
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const PEM = privateKey.export({ type: 'pkcs8', format: 'pem' });
const SA_EMAIL = 'xabor-wallet@suite-rwgw.iam.gserviceaccount.com';
const ISSUER = '3388000000012345678';
const CRED_JSON = JSON.stringify({ type: 'service_account', client_email: SA_EMAIL, private_key: PEM, private_key_id: 'suite' });
const CRED_B64 = Buffer.from(CRED_JSON).toString('base64');
const TROZO_LLAVE = PEM.split('\n')[5];

// Las del proceso de la suite: el módulo se importa aquí también.
Object.assign(process.env, {
  XABOR_GWALLET_API: `${G_BASE}/walletobjects/v1`, XABOR_GWALLET_TOKEN_URL: `${G_BASE}/token`,
  PUBLIC_URL: 'https://xabor.test',
});
delete process.env.GOOGLE_WALLET_ISSUER_ID;
delete process.env.GOOGLE_WALLET_CREDENCIALES;
const conCredenciales = () => Object.assign(process.env, { GOOGLE_WALLET_ISSUER_ID: ISSUER, GOOGLE_WALLET_CREDENCIALES: CRED_B64 });

const { pool } = await import('../src/services/database.js');
const tq = await import('../src/services/rewardsTarjeta.js');
const wg = await import('../src/services/rewardsWalletGoogle.js');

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
const PREFIJO = 'https://pay.google.com/gp/v/save/';
const TEXTO_502 = 'No pudimos conectar con Google Wallet. Intenta de nuevo en un momento.';

function verificarJwt(jwt) {
  const [h, c, f] = String(jwt || '').split('.');
  if (!h || !c || !f) return null;
  const bueno = createVerify('RSA-SHA256').update(`${h}.${c}`).verify(publicKey, Buffer.from(f, 'base64url'));
  if (!bueno) return null;
  return { cabecera: JSON.parse(Buffer.from(h, 'base64url').toString()), claims: JSON.parse(Buffer.from(c, 'base64url').toString()) };
}

// ── Google Wallet simulado ───────────────────────────────────────────────
const G = {
  clases: new Map(), objetos: new Map(), llamadas: [], tokens: new Set(), emitidos: 0,
  fallas: [], demora: 0,
};
function fallaPara(llamada) {
  const f = G.fallas.find(x => x.veces > 0 && x.tipo === llamada.tipo && (!x.metodo || x.metodo === llamada.metodo));
  if (!f) return 0;
  f.veces--;
  return f.status;
}
const srvGoogle = http.createServer(async (req, res) => {
  let crudo = '';
  for await (const trozo of req) crudo += trozo;
  const responder = (s, j) => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(j ?? {})); };
  if (G.demora) await espera(G.demora);
  const ruta = new URL(req.url, G_BASE).pathname;
  const llamada = { metodo: req.method, ruta, tipo: null, id: null, cuerpo: null };
  if (ruta === '/token') {
    llamada.tipo = 'token';
    G.llamadas.push(llamada);
    const f = fallaPara(llamada);
    if (f) return responder(f, { error: 'falla' });
    const p = new URLSearchParams(crudo);
    const v = verificarJwt(p.get('assertion'));
    const ahora = Math.floor(Date.now() / 1000);
    if (p.get('grant_type') !== 'urn:ietf:params:oauth:grant-type:jwt-bearer' || !v || v.cabecera.alg !== 'RS256'
        || v.claims.iss !== SA_EMAIL || v.claims.aud !== 'https://oauth2.googleapis.com/token'
        || v.claims.scope !== 'https://www.googleapis.com/auth/wallet_object.issuer' || !(v.claims.exp > ahora)) {
      return responder(400, { error: 'invalid_grant' });
    }
    const token = `tok-${++G.emitidos}`;
    G.tokens.add(token);
    return responder(200, { access_token: token, expires_in: 3600, token_type: 'Bearer' });
  }
  const m = /^\/walletobjects\/v1\/(loyaltyClass|loyaltyObject)(?:\/([^/]+))?$/.exec(ruta);
  if (!m) return responder(404, {});
  try { llamada.cuerpo = crudo ? JSON.parse(crudo) : null; } catch { return responder(400, {}); }
  llamada.tipo = m[1];
  llamada.id = m[2] ? decodeURIComponent(m[2]) : llamada.cuerpo?.id || null;
  G.llamadas.push(llamada);
  const token = /^Bearer (.+)$/.exec(req.headers.authorization || '')?.[1];
  if (!token || !G.tokens.has(token)) return responder(401, { error: 'unauthenticated' });
  const f = fallaPara(llamada);
  if (f) return responder(f, { error: 'falla' });
  const almacen = m[1] === 'loyaltyClass' ? G.clases : G.objetos;
  if (req.method === 'POST' && !m[2]) {
    const b = llamada.cuerpo;
    if (!b?.id) return responder(400, {});
    if (almacen.has(b.id)) return responder(409, { error: 'ALREADY_EXISTS' });
    if (m[1] === 'loyaltyObject' && !G.clases.has(b.classId)) return responder(400, { error: 'sin clase' });
    almacen.set(b.id, structuredClone(b));
    return responder(200, b);
  }
  if (!m[2]) return responder(405, {});
  if (!almacen.has(llamada.id)) return responder(404, { error: 'NOT_FOUND' });
  if (req.method === 'GET') return responder(200, almacen.get(llamada.id));
  if (req.method === 'PATCH') {
    almacen.set(llamada.id, { ...almacen.get(llamada.id), ...llamada.cuerpo });
    return responder(200, almacen.get(llamada.id));
  }
  return responder(405, {});
});
const desde = (marca) => G.llamadas.slice(marca);
const deTipo = (ls, tipo, metodo) => ls.filter(l => l.tipo === tipo && (!metodo || l.metodo === metodo));
const idObj = (tarjetaId) => `${ISSUER}.xabor-tarjeta-${tarjetaId}`;
const idClase = (negocioId) => `${ISSUER}.xabor-rewards-${negocioId}`;

// ── Fixtures ────────────────────────────────────────────────────────────
const suf = Date.now().toString().slice(-6);
const tel = (n) => `68${suf}${String(n).padStart(2, '0')}`;
const TELS = [];
const usar = (n) => { const x = tel(n); TELS.push(x); return x; };
const T1 = usar(1), T2 = usar(2), U1 = usar(3);
let NEG_T = null, NEG_U = null;

let base;
async function pedir(ruta, { method = 'GET', body } = {}) {
  const r = await fetch(`${base}${ruta}`, {
    method, headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const texto = await r.text();
  let json = {};
  try { json = JSON.parse(texto); } catch { /* HTML */ }
  return { status: r.status, body: json, texto, headers: r.headers };
}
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
const walletEn = (negocioId, on) => bandera(negocioId, wg.CLAVE_WALLET_GOOGLE, on);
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
  `SELECT * FROM rewards_wallet_pases WHERE tarjeta_id = $1 AND proveedor = 'google'`, [tarjetaId])).rows[0] || null;

// La sincronización del servidor hijo puede tener el candado un instante.
async function sincronizar(op) {
  for (let i = 0; i < 50; i++) {
    const r = await wg.sincronizarPasesGoogle(op);
    if (r.omitido !== 'en_curso') return r;
    await espera(100);
  }
  throw new Error('el candado de la sincronización nunca se soltó');
}

async function limpiar() {
  for (const n of [NEG_T, NEG_U].filter(Boolean)) {
    await pool.query('DELETE FROM rewards_tarjetas WHERE negocio_id = $1', [n]).catch(() => {});
    await pool.query('DELETE FROM rewards_wallet_clases WHERE negocio_id = $1', [n]).catch(() => {});
    await pool.query('DELETE FROM rewards_accounts WHERE tenant_id = $1', [n]).catch(() => {});
    await pool.query('DELETE FROM rewards_config WHERE tenant_id = $1', [n]).catch(() => {});
    for (const tb of ['aviso_promociones', 'clientes_negocio', 'tienda_config', 'negocio_modulos', 'configuracion']) {
      await pool.query(`DELETE FROM ${tb} WHERE negocio_id = $1`, [n]).catch(() => {});
    }
    await pool.query('DELETE FROM negocios WHERE id = $1', [n]).catch(e => console.log(`  (el negocio de prueba ${n} quedó: ${e.message})`));
  }
  await pool.query('DELETE FROM clientes WHERE telefono = ANY($1)', [TELS]).catch(() => {});
}

// ── La página en un sandbox, con el botón de Google ─────────────────────
const ANDROID = 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/157.0 Mobile Safari/537.36';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/157.0 Mobile/15E148 Safari/604.1';
const TARJETA = {
  negocio: { nombre: 'Taquería', color: '#123abc', logo: null }, programa: 'Puntos', nombre: 'Ana', pausado: false,
  codigo: 'XR7K2M9QP4ZA', puntos: 10, nivel: { nombre: 'Bronze', emoji: '🥉', siguiente: 'Silver', falta: 490 },
  canjeMinimo: 100, valorPunto: 0.5, qr: null,
};
async function pagina({ tarjeta = TARJETA, agente = ANDROID, wallet = { status: 200, body: {} } } = {}) {
  const html = leer('panel', 'tarjeta.html');
  const js = html.slice(html.indexOf('<script>') + 8, html.lastIndexOf('</script>'));
  const app = { innerHTML: '' };
  const boton = { textContent: 'Agregar a Google Wallet', disabled: false, alClic: null,
    addEventListener(ev, fn) { if (ev === 'click') this.alClic = fn; } };
  const msg = { textContent: '' };
  const hay = (id) => app.innerHTML.includes(`id="${id}"`);
  const llamadas = [];
  const inicial = `https://xabor.test/tarjeta/${tarjeta.codigo || 'XR7K2M9QP4ZA'}`;
  const ctx = {
    document: {
      getElementById: (id) => (id === 'app' ? app : id === 'gwallet' && hay(id) ? boton : id === 'gwallet-msg' && hay(id) ? msg : null),
      querySelector: () => null, documentElement: { style: { setProperty() {} } }, title: '',
    },
    location: { pathname: `/tarjeta/${tarjeta.codigo || 'XR7K2M9QP4ZA'}`, href: inicial },
    navigator: { userAgent: agente },
    fetch: async (url, op = {}) => {
      llamadas.push({ url: String(url), metodo: op.method || 'GET', credentials: op.credentials });
      if (String(url).endsWith('/google-wallet')) return { ok: wallet.status === 200, status: wallet.status, json: async () => wallet.body };
      return { ok: true, status: 200, json: async () => tarjeta };
    },
  };
  vm.createContext(ctx);
  vm.runInContext(js, ctx);
  for (let i = 0; i < 5; i++) await tic();
  return {
    html: app.innerHTML, boton: hay('gwallet') ? boton : null, msg, llamadas, inicial,
    href: () => ctx.location.href,
    clic: async () => { boton.alClic(); for (let i = 0; i < 6; i++) await tic(); },
  };
}

let servidor = null;
await new Promise((ok, mal) => { srvGoogle.once('error', mal); srvGoogle.listen(Number(PUERTO_GOOGLE), '127.0.0.1', ok); });
try {
  // ════════════ CFG / MIG / HTML: sin servidor ════════════
  await t('CFG', 'sin variables no hay credenciales; mal formadas lo apagan sin escribir la llave', () => {
    const errores = [];
    const original = console.error;
    console.error = (...a) => errores.push(a.map(String).join(' '));
    const probar = (issuer, cred) => {
      if (issuer == null) delete process.env.GOOGLE_WALLET_ISSUER_ID; else process.env.GOOGLE_WALLET_ISSUER_ID = issuer;
      if (cred == null) delete process.env.GOOGLE_WALLET_CREDENCIALES; else process.env.GOOGLE_WALLET_CREDENCIALES = cred;
      return wg.credencialesGoogle();
    };
    try {
      assert.strictEqual(probar(null, null), null);
      assert.deepStrictEqual(errores, [], 'sin variables no debe quejarse');
      assert.strictEqual(probar('abc', CRED_B64), null, 'issuer no numérico');
      assert.strictEqual(probar(ISSUER, null), null, 'sin llave');
      assert.strictEqual(probar(ISSUER, CRED_JSON.slice(0, 400)), null, 'JSON cortado');
      assert.strictEqual(probar(ISSUER, JSON.stringify({ client_email: SA_EMAIL })), null, 'sin private_key');
      assert.strictEqual(probar(ISSUER, JSON.stringify({ private_key: PEM })), null, 'sin client_email');
      assert.ok(errores.length >= 4, `no avisó: ${errores.length}`);
      for (const e of errores) {
        assert.ok(!e.includes(TROZO_LLAVE) && !e.includes('PRIVATE KEY') && !e.includes(CRED_B64.slice(200, 260)), 'el log trae la llave');
      }
      const crudo = probar(ISSUER, CRED_JSON);
      assert.deepStrictEqual(crudo, { issuerId: ISSUER, email: SA_EMAIL, llave: PEM }, 'JSON tal cual');
      const b64 = probar(` ${ISSUER} `, CRED_B64);
      assert.deepStrictEqual(b64, crudo, 'en Base64');
      assert.strictEqual(wg.credencialesGoogle(), b64, 'no se guardó en caché');
    } finally {
      console.error = original;
      delete process.env.GOOGLE_WALLET_ISSUER_ID;
      delete process.env.GOOGLE_WALLET_CREDENCIALES;
    }
  });

  await t('CFG', 'en producción siempre las direcciones de Google, aunque haya de prueba', () => {
    const antes = { NODE_ENV: process.env.NODE_ENV, RAILWAY_PROJECT_ID: process.env.RAILWAY_PROJECT_ID };
    const real = { api: 'https://walletobjects.googleapis.com/walletobjects/v1', token: 'https://oauth2.googleapis.com/token' };
    try {
      process.env.NODE_ENV = 'production';
      assert.deepStrictEqual(wg.direccionesGoogle(), real, 'NODE_ENV=production');
      process.env.NODE_ENV = 'development';
      process.env.RAILWAY_PROJECT_ID = 'p';
      assert.deepStrictEqual(wg.direccionesGoogle(), real, 'en Railway');
      delete process.env.RAILWAY_PROJECT_ID;
      assert.deepStrictEqual(wg.direccionesGoogle(), { api: `${G_BASE}/walletobjects/v1`, token: `${G_BASE}/token` }, 'fuera de producción');
    } finally {
      for (const [k, v] of Object.entries(antes)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    }
  });

  await t('MIG', 'la 180 es aditiva, cierra el runner, se aplica dos veces y su reversa protege los pases', () => {
    const runner = leer('scripts', 'predeploy-run-032-033.mjs');
    const i180 = runner.indexOf("'180-rewards-wallet'");
    assert.ok(i180 > runner.indexOf("'179-rewards-tarjetas'"), 'la 180 va después de la 179 (depende de ella)');
    assert.strictEqual(runner.split("'180-rewards-wallet'").length - 1, 1, 'la 180 aparece dos veces');
    // Detrás de la 180 solo va lo que se publicó después: la 182 (semana por
    // enlace del checador, 4-dic), la 181 (Apple Wallet, que depende de la 180)
    // la 183 (lealtad por visita), la 185 (mensajes a la tarjeta), la 186
    // (tarjeta compartida entre sucursales) y la 187 (tipos de premio).
    const detras = [...runner.slice(i180 + 5, runner.indexOf('];', i180)).matchAll(/'(\d{3}-[a-z][a-z0-9-]*)'/g)].map(m => m[1]);
    assert.deepStrictEqual(detras, ['182-xecador-semana-enlace', '181-rewards-wallet-apple', '183-rewards-visitas', '185-rewards-mensajes', '186-rewards-programa-compartido', '187-rewards-premio-tipos', '188-rewards-escalera-premios'], 'algo inesperado quedó después de la 180');
    const sql = leer('migrations', '180_rewards_wallet.sql').replace(/--[^\n]*/g, '').replace(/ON DELETE CASCADE/g, '');
    assert.ok(!/\b(DROP|DELETE|TRUNCATE|UPDATE|ALTER)\b/i.test(sql), 'la 180 no es aditiva');
    assert.ok(/UNIQUE \(tarjeta_id, proveedor\)/.test(sql), 'falta un pase por tarjeta y proveedor');
    const down = leer('migrations', '180_rewards_wallet_down.sql');
    assert.ok(/EXISTS \(SELECT 1 FROM rewards_wallet_pases\)[\s\S]*RAISE EXCEPTION[\s\S]*DROP TABLE/.test(down), 'la reversa borraría pases emitidos');
    for (let i = 0; i < 2; i++) {
      const r = spawnSync(process.execPath, [join(RAIZ, 'scripts', 'predeploy-180-rewards-wallet.mjs')], { cwd: RAIZ, env: process.env, encoding: 'utf8', timeout: 60000 });
      assert.strictEqual(r.status, 0, `vuelta ${i + 1}: ${r.stderr || r.stdout}`);
      assert.ok(r.stdout.includes('[predeploy-180]'), r.stdout);
    }
  });

  await t('HTML', 'Android con Google Wallet: el botón pide el enlace y abre pay.google.com', async () => {
    const enlace = `${PREFIJO}eyJhbGciOiJSUzI1NiJ9.eyJpc3MiOiJ4In0.ZmlybWE-_x`;
    const p = await pagina({ tarjeta: { ...TARJETA, wallet: { google: true } }, wallet: { status: 200, body: { url: enlace } } });
    assert.ok(p.boton, 'no salió el botón');
    assert.ok(p.html.includes('También puedes guardar esta página'), 'el pie no cambió');
    await p.clic();
    const post = p.llamadas.at(-1);
    assert.deepStrictEqual(post, { url: '/api/tarjeta/XR7K2M9QP4ZA/google-wallet', metodo: 'POST', credentials: 'omit' });
    assert.strictEqual(p.href(), enlace, 'no abrió el enlace de Google');
    assert.strictEqual(p.boton.disabled, true, 'el botón quedó activo mientras se abre');
  });

  await t('HTML', 'sin wallet.google o en iPhone no hay botón', async () => {
    for (const [caso, op] of [
      ['iPhone', { tarjeta: { ...TARJETA, wallet: { google: true } }, agente: IPHONE }],
      ['negocio sin Google', { tarjeta: { ...TARJETA, wallet: { google: false } } }],
      ['respuesta sin wallet', { tarjeta: TARJETA }],
    ]) {
      const p = await pagina(op);
      assert.strictEqual(p.boton, null, `${caso}: salió el botón`);
      assert.ok(p.html.includes('Guarda esta página'), `${caso}: falta el pie de siempre`);
    }
  });

  await t('HTML', 'un enlace que no es de pay.google.com no se abre; el error se dice y el botón vuelve', async () => {
    for (const url of ['https://pay.google.com.evil.test/gp/v/save/x', 'https://evil.test/gp/v/save/x', 'javascript:alert(1)',
      `${PREFIJO}a"b`, `${PREFIJO}x/../../evil`, 42]) {
      const p = await pagina({ tarjeta: { ...TARJETA, wallet: { google: true } }, wallet: { status: 200, body: { url } } });
      await p.clic();
      assert.strictEqual(p.href(), p.inicial, `abrió ${url}`);
      assert.strictEqual(p.boton.disabled, false, 'el botón quedó apagado');
      assert.strictEqual(p.boton.textContent, 'Agregar a Google Wallet');
      assert.ok(p.msg.textContent.length > 0, 'no dijo nada');
    }
    const caido = await pagina({ tarjeta: { ...TARJETA, wallet: { google: true } }, wallet: { status: 502, body: { error: TEXTO_502, codigo: 'GOOGLE_NO_RESPONDE' } } });
    await caido.clic();
    assert.strictEqual(caido.msg.textContent, TEXTO_502);
    assert.strictEqual(caido.href(), caido.inicial);
  });

  // ════════════ Con base ════════════
  const crear = async (nombre, slug) => (await pool.query(
    'INSERT INTO negocios (nombre, slug) VALUES ($1, $2) RETURNING id::text AS id', [nombre, slug])).rows[0].id;
  NEG_T = await crear(`RW Wallet ${suf}`, `rw-gw-${suf}`);
  NEG_U = await crear(`RW Wallet U ${suf}`, `rw-gwu-${suf}`);
  for (const n of [NEG_T, NEG_U]) {
    await fijarModulo(n, 'rewards'); await fijarRewards(n);
    await bandera(n, tq.CLAVE_TARJETA_QR, true); await walletEn(n, false);
  }
  await pool.query(
    `INSERT INTO tienda_config (negocio_id, estado, slug_publico, titular, modalidades, cuentas_clientes, color_primario, logo_url)
     VALUES ($1,'publicada',$2,'Taquería RWGW',$3,TRUE,'#123abc','javascript:alert(1)')`,
    [NEG_T, `rw-gw-${suf}`, JSON.stringify(['recoger'])]);
  await cuenta(NEG_T, T1, 250, 'María José López');
  await cuenta(NEG_T, T2, 80, 'Pedro Páramo');
  await cuenta(NEG_U, U1, 30, 'Lucía Rivas');
  let K1 = await emitir(NEG_T, T1);
  const K2 = await emitir(NEG_T, T2);
  const KU = await emitir(NEG_U, U1);

  await t('CFG', 'sin credenciales en el servidor: ni botón, ni enlace, ni sincronización, ni una llamada a Google', async () => {
    wg._reiniciarParaPruebas();
    await walletEn(NEG_T, true);
    try {
      assert.strictEqual(await wg.googleWalletDisponible(NEG_T), false);
      await assert.rejects(wg.enlaceGoogleWallet(K1.codigo), (e) => e instanceof wg.WalletError && e.status === 404);
      assert.deepStrictEqual(await wg.sincronizarPasesGoogle(), { omitido: 'sin_credenciales' });
      assert.strictEqual(G.llamadas.length, 0, 'se llamó a Google');
    } finally { await walletEn(NEG_T, false); }
  });

  conCredenciales();
  wg._reiniciarParaPruebas();
  servidor = await arrancarServidor({
    PORT: PUERTO, PUBLIC_URL: 'https://xabor.test',
    GOOGLE_WALLET_ISSUER_ID: ISSUER, GOOGLE_WALLET_CREDENCIALES: CRED_B64,
    XABOR_GWALLET_API: `${G_BASE}/walletobjects/v1`, XABOR_GWALLET_TOKEN_URL: `${G_BASE}/token`,
    XABOR_TARJETA_LIMITE_LECTURA: '100000', XABOR_TARJETA_LIMITE_WALLET: '100000',
  });
  base = `http://127.0.0.1:${PUERTO}`;
  await espera(300); // la sincronización de arranque del hijo (sin pases: no llama a nadie)

  await t('OFF', 'con credenciales pero sin la bandera del negocio: ni botón ni pase', async () => {
    const g = await pedir(`/api/tarjeta/${K1.codigo}`);
    assert.strictEqual(g.status, 200, JSON.stringify(g.body));
    assert.deepStrictEqual(g.body.wallet, { google: false, apple: false });
    const p = await pedir(`/api/tarjeta/${K1.codigo}/google-wallet`, { method: 'POST' });
    assert.strictEqual(p.status, 404, JSON.stringify(p.body));
    assert.strictEqual(p.body.codigo, 'NO_EXISTE');
    assert.strictEqual(G.llamadas.length, 0, 'se llamó a Google');
    assert.strictEqual(await paseDe(K1.id), null);
    for (const c of ['XR0000000000', 'nada']) {
      assert.strictEqual((await pedir(`/api/tarjeta/${c}/google-wallet`, { method: 'POST' })).status, 404, c);
    }
  });

  await walletEn(NEG_T, true);
  let TOKEN_HIJO = null;
  let PROGRAMA = null;
  const JWTS = [];

  await t('ADD', 'el enlace va firmado y solo nombra el objeto; clase y objeto con lo que debe ver la persona', async () => {
    const g = await pedir(`/api/tarjeta/${K1.codigo}`);
    assert.deepStrictEqual(g.body.wallet, { google: true, apple: false });
    PROGRAMA = g.body.programa;
    const marca = G.llamadas.length;
    const r = await pedir(`/api/tarjeta/${K1.codigo.toLowerCase()}/google-wallet`, { method: 'POST' });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.deepStrictEqual(Object.keys(r.body), ['url']);
    assert.ok(/^https:\/\/pay\.google\.com\/gp\/v\/save\/[A-Za-z0-9_.-]+$/.test(r.body.url), `la página no lo abriría: ${r.body.url}`);
    assert.strictEqual(r.headers.get('cache-control'), 'no-store');
    JWTS.push(r.body.url);
    const v = verificarJwt(r.body.url.slice(PREFIJO.length));
    assert.ok(v, 'la firma del enlace no es de la cuenta de servicio');
    assert.strictEqual(v.cabecera.alg, 'RS256');
    const { iat, ...resto } = v.claims;
    assert.deepStrictEqual(resto, {
      iss: SA_EMAIL, aud: 'google', typ: 'savetowallet', origins: ['xabor.test'],
      payload: { loyaltyObjects: [{ id: idObj(K1.id) }] },
    });
    assert.ok(Math.abs(iat - Date.now() / 1000) < 300, `iat: ${iat}`);

    const ls = desde(marca);
    assert.strictEqual(deTipo(ls, 'token').length, 1);
    assert.strictEqual(G.emitidos, 1);
    TOKEN_HIJO = [...G.tokens][0];
    assert.strictEqual(deTipo(ls, 'loyaltyClass', 'POST').length, 1);
    assert.deepStrictEqual(G.clases.get(idClase(NEG_T)), {
      id: idClase(NEG_T), issuerName: 'Taquería RWGW', programName: PROGRAMA,
      programLogo: { sourceUri: { uri: 'https://xabor.test/logo.png' }, contentDescription: { defaultValue: { language: 'es-MX', value: 'Logo de Taquería RWGW' } } },
      hexBackgroundColor: '#123abc', countryCode: 'MX', accountNameLabel: 'Nombre', accountIdLabel: 'Tarjeta',
      multipleDevicesAndHoldersAllowedStatus: 'ONE_USER_ALL_DEVICES', reviewStatus: 'UNDER_REVIEW',
    });
    assert.deepStrictEqual(G.objetos.get(idObj(K1.id)), {
      id: idObj(K1.id), classId: idClase(NEG_T), state: 'ACTIVE', accountName: 'María', accountId: agrupar(K1.codigo),
      loyaltyPoints: { label: 'Puntos', balance: { int: 250 } },
      barcode: { type: 'QR_CODE', value: K1.codigo, alternateText: agrupar(K1.codigo) },
      textModulesData: [{ id: 'nivel', header: 'Nivel', body: '🥉 Bronze · faltan 250 pts para Silver' }],
    });
    // El QR del pase es el de la tarjeta: la caja lo reconoce igual.
    const caja = await tq.clientesPorTarjeta(G.objetos.get(idObj(K1.id)).barcode.value, NEG_T);
    assert.strictEqual(caja?.[0]?.telefono, T1);
    const pase = await paseDe(K1.id);
    assert.strictEqual(pase.objeto_id, idObj(K1.id));
    assert.strictEqual(pase.estado_enviado, 'ACTIVE');
    assert.strictEqual(pase.puntos_enviados, 250);
    assert.strictEqual(pase.intentos_fallidos, 0);
    const { rows: [cl] } = await pool.query(`SELECT clase_id FROM rewards_wallet_clases WHERE negocio_id = $1 AND proveedor = 'google'`, [NEG_T]);
    assert.strictEqual(cl?.clase_id, idClase(NEG_T));
  });

  await t('IDEM', 'otro clic y una sincronización sin cambios: ni una llamada a Google', async () => {
    const marca = G.llamadas.length;
    const r = await pedir(`/api/tarjeta/${K1.codigo}/google-wallet`, { method: 'POST' });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    JWTS.push(r.body.url);
    const s = await sincronizar();
    assert.strictEqual(s.revisados, 1);
    assert.deepStrictEqual([s.enviados, s.vencidos, s.clases, s.errores], [0, 0, 0, 0], JSON.stringify(s));
    assert.deepStrictEqual(desde(marca).map(l => `${l.metodo} ${l.tipo}`), [], 'se volvió a mandar lo mismo');
  });

  await t('SYNC', 'saldo y nivel nuevos llegan en la siguiente vuelta, una sola vez', async () => {
    await saldo(NEG_T, T1, 300, 600);
    const marca = G.llamadas.length;
    const s = await sincronizar();
    assert.strictEqual(s.enviados, 1, JSON.stringify(s));
    const ls = desde(marca);
    assert.deepStrictEqual(deTipo(ls, 'loyaltyObject').map(l => `${l.metodo} ${l.id}`), [`PATCH ${idObj(K1.id)}`]);
    assert.strictEqual(deTipo(ls, 'loyaltyClass').length, 0, 'tocó la clase sin que cambiara');
    const o = G.objetos.get(idObj(K1.id));
    assert.strictEqual(o.loyaltyPoints.balance.int, 300);
    assert.strictEqual(o.textModulesData[0].body, '🥈 Silver · faltan 900 pts para Gold');
    assert.strictEqual((await paseDe(K1.id)).puntos_enviados, 300);
    const m2 = G.llamadas.length;
    await sincronizar();
    assert.strictEqual(desde(m2).length, 0, 'la segunda vuelta volvió a mandar');
  });

  // Modo visitas (migración 183): la vuelta lee las visitas de la base.
  await t('SYNC', 'modo visitas: el saldo pasa a «N de M» y cada visita llega; volver a puntos también', async () => {
    const visitas = (n) => pool.query('UPDATE rewards_accounts SET visitas_balance = $3 WHERE tenant_id = $1 AND telefono = $2', [NEG_T, T1, n]);
    await visitas(3);
    await pool.query("UPDATE rewards_config SET modo = 'visitas' WHERE tenant_id = $1", [NEG_T]);
    try {
      let s = await sincronizar();
      assert.strictEqual(s.enviados, 1, JSON.stringify(s));
      assert.deepStrictEqual(G.objetos.get(idObj(K1.id)).loyaltyPoints, { label: 'Visitas', balance: { string: '3 de 10' } });
      await visitas(4);
      s = await sincronizar();
      assert.strictEqual(s.enviados, 1, `una visita nueva no llegó a Google: ${JSON.stringify(s)}`);
      assert.strictEqual(G.objetos.get(idObj(K1.id)).loyaltyPoints.balance.string, '4 de 10');
      assert.strictEqual((await paseDe(K1.id)).puntos_enviados, 300, 'puntos_enviados sigue siendo el saldo de puntos');
    } finally {
      await pool.query("UPDATE rewards_config SET modo = 'puntos' WHERE tenant_id = $1", [NEG_T]);
      await visitas(0);
    }
    const s = await sincronizar();
    assert.strictEqual(s.enviados, 1, 'volver a puntos no puso al día el pase');
    assert.deepStrictEqual(G.objetos.get(idObj(K1.id)).loyaltyPoints, { label: 'Puntos', balance: { int: 300 } });
  });

  await t('SYNC', 'color y logo del negocio ponen al día la clase, no los objetos', async () => {
    await pool.query(`UPDATE tienda_config SET color_primario = '#00AA55', logo_url = 'https://cdn.suite.test/logo.png' WHERE negocio_id = $1`, [NEG_T]);
    let marca = G.llamadas.length;
    let s = await sincronizar();
    assert.strictEqual(s.clases, 1, JSON.stringify(s));
    let ls = desde(marca);
    assert.deepStrictEqual(ls.filter(l => l.tipo !== 'token').map(l => `${l.metodo} ${l.tipo}`), ['PATCH loyaltyClass']);
    let c = G.clases.get(idClase(NEG_T));
    assert.strictEqual(c.hexBackgroundColor, '#00aa55');
    assert.strictEqual(c.programLogo.sourceUri.uri, 'https://cdn.suite.test/logo.png');
    await pool.query(`UPDATE tienda_config SET logo_url = '/img/logo-rwgw.png' WHERE negocio_id = $1`, [NEG_T]);
    marca = G.llamadas.length;
    s = await sincronizar();
    assert.strictEqual(s.clases, 1);
    c = G.clases.get(idClase(NEG_T));
    assert.strictEqual(c.programLogo.sourceUri.uri, 'https://xabor.test/img/logo-rwgw.png', 'el logo relativo no se completó');
    marca = G.llamadas.length;
    await sincronizar();
    assert.strictEqual(desde(marca).length, 0, 'la clase se volvió a mandar sin cambios');
  });

  await t('PAUSA', 'en pausa: sin botón, sin enlace y sin envíos; al reanudar se pone al día', async () => {
    await fijarRewards(NEG_T, false);
    try {
      const g = await pedir(`/api/tarjeta/${K1.codigo}`);
      assert.strictEqual(g.body.pausado, true);
      assert.ok(!('wallet' in g.body), 'en pausa ofrece Google Wallet');
      const p = await pedir(`/api/tarjeta/${K1.codigo}/google-wallet`, { method: 'POST' });
      assert.strictEqual(p.status, 404, JSON.stringify(p.body));
      await saldo(NEG_T, T1, 310, 610);
      const marca = G.llamadas.length;
      await sincronizar();
      assert.strictEqual(desde(marca).length, 0, 'en pausa se mandó a Google');
      assert.strictEqual((await paseDe(K1.id)).puntos_enviados, 300);
    } finally { await fijarRewards(NEG_T, true); }
    const s = await sincronizar();
    assert.strictEqual(s.enviados, 1, JSON.stringify(s));
    assert.strictEqual(G.objetos.get(idObj(K1.id)).loyaltyPoints.balance.int, 310);
  });

  await t('OFF', 'apagar la bandera congela los pases: nada sale hacia Google hasta volver a encenderla', async () => {
    await walletEn(NEG_T, false);
    try {
      assert.deepStrictEqual((await pedir(`/api/tarjeta/${K1.codigo}`)).body.wallet, { google: false, apple: false });
      await saldo(NEG_T, T1, 315, 615);
      const marca = G.llamadas.length;
      await sincronizar();
      assert.strictEqual(desde(marca).length, 0, 'con la bandera apagada se mandó a Google');
      assert.strictEqual(G.objetos.get(idObj(K1.id)).state, 'ACTIVE', 'apagar no vence pases');
    } finally { await walletEn(NEG_T, true); }
    const s = await sincronizar();
    assert.strictEqual(s.enviados, 1, JSON.stringify(s));
    assert.strictEqual(G.objetos.get(idObj(K1.id)).loyaltyPoints.balance.int, 315);
  });

  await t('ERR', 'un 500 de Google se anota y la siguiente vuelta lo reintenta', async () => {
    await saldo(NEG_T, T1, 320, 620);
    G.fallas.push({ tipo: 'loyaltyObject', metodo: 'PATCH', status: 500, veces: 1 });
    let s = await sincronizar();
    assert.deepStrictEqual([s.enviados, s.errores], [0, 1], JSON.stringify(s));
    let pase = await paseDe(K1.id);
    assert.strictEqual(pase.intentos_fallidos, 1);
    assert.strictEqual(pase.ultimo_error, 'objeto 500');
    assert.strictEqual(G.objetos.get(idObj(K1.id)).loyaltyPoints.balance.int, 315, 'el fallo cambió el pase');
    s = await sincronizar();
    assert.strictEqual(s.enviados, 1, JSON.stringify(s));
    pase = await paseDe(K1.id);
    assert.strictEqual(pase.intentos_fallidos, 0);
    assert.strictEqual(pase.ultimo_error, null);
    assert.strictEqual(G.objetos.get(idObj(K1.id)).loyaltyPoints.balance.int, 320);
  });

  await t('ERR', 'tras 5 fallos seguidos espera una hora antes de reintentar', async () => {
    await saldo(NEG_T, T1, 330, 630);
    await pool.query(`UPDATE rewards_wallet_pases SET intentos_fallidos = 5, sincronizado_at = NOW() WHERE tarjeta_id = $1`, [K1.id]);
    let marca = G.llamadas.length;
    const s = await sincronizar();
    assert.strictEqual(s.revisados, 0, JSON.stringify(s));
    assert.strictEqual(desde(marca).length, 0, 'reintentó antes de la hora');
    await pool.query(`UPDATE rewards_wallet_pases SET sincronizado_at = NOW() - INTERVAL '61 minutes' WHERE tarjeta_id = $1`, [K1.id]);
    marca = G.llamadas.length;
    const s2 = await sincronizar();
    assert.strictEqual(s2.enviados, 1, JSON.stringify(s2));
    assert.strictEqual((await paseDe(K1.id)).intentos_fallidos, 0);
    assert.strictEqual(G.objetos.get(idObj(K1.id)).loyaltyPoints.balance.int, 330);
  });

  await t('TOKEN', 'un solo token por proceso para todas las llamadas de arriba', () => {
    // Uno del servidor (el clic) y uno de esta suite (las vueltas).
    assert.strictEqual(deTipo(G.llamadas, 'token').length, 2, `tokens pedidos: ${deTipo(G.llamadas, 'token').length}`);
  });

  await t('TOKEN', 'un 401 tira el token y la siguiente vuelta pide otro', async () => {
    for (const tk of [...G.tokens]) if (tk !== TOKEN_HIJO) G.tokens.delete(tk);
    await saldo(NEG_T, T1, 340, 640);
    let marca = G.llamadas.length;
    let s = await sincronizar();
    assert.strictEqual(s.errores, 1, JSON.stringify(s));
    assert.strictEqual(deTipo(desde(marca), 'token').length, 0);
    marca = G.llamadas.length;
    s = await sincronizar();
    assert.strictEqual(s.enviados, 1, JSON.stringify(s));
    assert.strictEqual(deTipo(desde(marca), 'token').length, 1, 'no pidió token nuevo');
    assert.strictEqual(G.objetos.get(idObj(K1.id)).loyaltyPoints.balance.int, 340);
  });

  await t('REE', 'reemitir vence el pase viejo; el nuevo es otro objeto y el viejo ya no da enlace', async () => {
    const viejo = K1;
    K1 = await emitir(NEG_T, T1, true);
    assert.notStrictEqual(K1.codigo, viejo.codigo);
    let marca = G.llamadas.length;
    const s = await sincronizar();
    assert.strictEqual(s.vencidos, 1, JSON.stringify(s));
    const ls = deTipo(desde(marca), 'loyaltyObject');
    assert.deepStrictEqual(ls.map(l => [l.metodo, l.id, l.cuerpo]), [['PATCH', idObj(viejo.id), { state: 'EXPIRED' }]]);
    assert.strictEqual(G.objetos.get(idObj(viejo.id)).state, 'EXPIRED');
    assert.strictEqual((await paseDe(viejo.id)).estado_enviado, 'EXPIRED');
    marca = G.llamadas.length;
    const s2 = await sincronizar();
    assert.strictEqual(desde(marca).length, 0, 'volvió a vencer el pase viejo');
    assert.strictEqual(s2.revisados, 0, 'el pase vencido de una tarjeta dada de baja se sigue revisando');
    assert.strictEqual((await pedir(`/api/tarjeta/${viejo.codigo}/google-wallet`, { method: 'POST' })).status, 404, 'la vieja da enlace');
    const r = await pedir(`/api/tarjeta/${K1.codigo}/google-wallet`, { method: 'POST' });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    JWTS.push(r.body.url);
    const nuevo = G.objetos.get(idObj(K1.id));
    assert.strictEqual(nuevo?.state, 'ACTIVE');
    assert.strictEqual(nuevo.barcode.value, K1.codigo);
    assert.strictEqual(nuevo.loyaltyPoints.balance.int, 340, 'los puntos cambiaron al reemitir');
    assert.strictEqual(G.objetos.get(idObj(viejo.id)).state, 'EXPIRED');
  });

  await t('BAJA', 'desinscribir vence el pase; reinscribir lo reactiva completo', async () => {
    const r = await pedir(`/api/tarjeta/${K2.codigo}/google-wallet`, { method: 'POST' });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    JWTS.push(r.body.url);
    assert.strictEqual(G.objetos.get(idObj(K2.id)).state, 'ACTIVE');
    await pool.query('UPDATE rewards_accounts SET inscrito_at = NULL, inscripcion_origen = NULL WHERE tenant_id = $1 AND telefono = $2', [NEG_T, T2]);
    let s = await sincronizar();
    assert.strictEqual(s.vencidos, 1, JSON.stringify(s));
    assert.strictEqual(G.objetos.get(idObj(K2.id)).state, 'EXPIRED');
    assert.strictEqual((await pedir(`/api/tarjeta/${K2.codigo}/google-wallet`, { method: 'POST' })).status, 404);
    const marca = G.llamadas.length;
    await sincronizar();
    assert.strictEqual(desde(marca).length, 0, 'volvió a vencerlo');
    await pool.query('UPDATE rewards_accounts SET inscrito_at = NOW(), inscripcion_origen = $3 WHERE tenant_id = $1 AND telefono = $2', [NEG_T, T2, 'caja']);
    s = await sincronizar();
    assert.strictEqual(s.enviados, 1, JSON.stringify(s));
    const o = G.objetos.get(idObj(K2.id));
    assert.strictEqual(o.state, 'ACTIVE');
    assert.strictEqual(o.accountName, 'Pedro');
    assert.strictEqual(o.loyaltyPoints.balance.int, 80);
    assert.strictEqual((await paseDe(K2.id)).estado_enviado, 'ACTIVE');
  });

  await t('ISO', 'la bandera de un negocio no enciende a otro', async () => {
    assert.strictEqual(await wg.googleWalletDisponible(NEG_U), false);
    const g = await pedir(`/api/tarjeta/${KU.codigo}`);
    assert.deepStrictEqual(g.body.wallet, { google: false, apple: false });
    const p = await pedir(`/api/tarjeta/${KU.codigo}/google-wallet`, { method: 'POST' });
    assert.strictEqual(p.status, 404, JSON.stringify(p.body));
    assert.ok(!G.clases.has(idClase(NEG_U)) && !G.objetos.has(idObj(KU.id)), 'U llegó a Google');
    assert.strictEqual(await paseDe(KU.id), null);
  });

  await t('CONC', 'cinco clics a la vez en un negocio nuevo: una clase, un objeto y ningún error', async () => {
    await walletEn(NEG_U, true);
    G.demora = 40;
    let res;
    try {
      res = await Promise.all(Array.from({ length: 5 }, () => pedir(`/api/tarjeta/${KU.codigo}/google-wallet`, { method: 'POST' })));
    } finally { G.demora = 0; }
    assert.deepStrictEqual(res.map(r => r.status), [200, 200, 200, 200, 200], res.map(r => JSON.stringify(r.body)).join(' | '));
    for (const r of res) {
      JWTS.push(r.body.url);
      assert.deepStrictEqual(verificarJwt(r.body.url.slice(PREFIJO.length)).claims.payload, { loyaltyObjects: [{ id: idObj(KU.id) }] });
    }
    assert.ok(G.clases.has(idClase(NEG_U)) && G.objetos.get(idObj(KU.id))?.state === 'ACTIVE');
    const { rows: [n] } = await pool.query(
      `SELECT (SELECT count(*) FROM rewards_wallet_pases WHERE tarjeta_id = $1)::int AS pases,
              (SELECT count(*) FROM rewards_wallet_clases WHERE negocio_id = $2)::int AS clases`, [KU.id, NEG_U]);
    assert.deepStrictEqual(n, { pases: 1, clases: 1 });
  });

  await t('ERR', 'si Google falla al agregar: 502 con un texto fijo, sin detalles ni la llave', async () => {
    await saldo(NEG_U, U1, 45, 45);
    G.fallas.push({ tipo: 'loyaltyObject', metodo: 'PATCH', status: 500, veces: 1 });
    const r = await pedir(`/api/tarjeta/${KU.codigo}/google-wallet`, { method: 'POST' });
    assert.strictEqual(r.status, 502, JSON.stringify(r.body));
    assert.deepStrictEqual(r.body, { error: TEXTO_502, codigo: 'GOOGLE_NO_RESPONDE' });
    assert.strictEqual((await paseDe(KU.id)).intentos_fallidos, 1);
    const otra = await pedir(`/api/tarjeta/${KU.codigo}/google-wallet`, { method: 'POST' });
    assert.strictEqual(otra.status, 200, 'el segundo intento no se recuperó');
    assert.strictEqual(G.objetos.get(idObj(KU.id)).loyaltyPoints.balance.int, 45);
    const salida = servidor.obtenerSalida();
    assert.ok(!salida.includes(TROZO_LLAVE) && !salida.includes('PRIVATE KEY') && !salida.includes(CRED_B64.slice(200, 260)), 'el log del servidor trae la llave');
  });

  // Sin azar: el clic simultáneo de arriba solo pasa por aquí si dos chocan
  // justo. Aquí el PATCH dice 404 y, al crearlo, el objeto ya existe (409).
  await t('CONC', 'si otro lo creó entre el 404 y el POST (409), lo pone al día con PATCH', async () => {
    await saldo(NEG_U, U1, 47, 47);
    G.fallas.push({ tipo: 'loyaltyObject', metodo: 'PATCH', status: 404, veces: 1 });
    const marca = G.llamadas.length;
    const s = await sincronizar();
    assert.deepStrictEqual([s.enviados, s.errores], [1, 0], JSON.stringify(s));
    const ls = deTipo(desde(marca), 'loyaltyObject').filter(l => l.id === idObj(KU.id));
    assert.deepStrictEqual(ls.map(l => l.metodo), ['PATCH', 'POST', 'PATCH']);
    assert.strictEqual(G.objetos.get(idObj(KU.id)).loyaltyPoints.balance.int, 47);
    assert.strictEqual((await paseDe(KU.id)).intentos_fallidos, 0);
  });

  await t('LOCK', 'con otra sincronización en curso, esta no hace nada', async () => {
    const c = await pool.connect();
    try {
      await c.query("SELECT pg_advisory_lock(hashtextextended('rewards-wallet-google', 0))");
      await saldo(NEG_U, U1, 50, 50);
      const marca = G.llamadas.length;
      assert.deepStrictEqual(await wg.sincronizarPasesGoogle(), { omitido: 'en_curso' });
      assert.strictEqual(desde(marca).length, 0);
    } finally {
      await c.query("SELECT pg_advisory_unlock(hashtextextended('rewards-wallet-google', 0))").catch(() => {});
      c.release();
    }
    const s = await sincronizar();
    assert.strictEqual(s.enviados, 1, JSON.stringify(s));
  });

  await t('PRIV', 'en todo lo que recibió Google y en los enlaces: ni teléfonos ni apellidos', () => {
    const cuerpos = G.llamadas.map(l => JSON.stringify(l.cuerpo || {}) + l.ruta).join('\n');
    const enlaces = JWTS.map(u => JSON.stringify(verificarJwt(u.slice(PREFIJO.length))?.claims || {})).join('\n');
    assert.ok(JWTS.length >= 8, `pocos enlaces revisados: ${JWTS.length}`);
    for (const texto of [cuerpos, enlaces]) {
      for (const x of TELS) assert.ok(!texto.includes(x) && !texto.includes(x.slice(-8)), `salió el teléfono ${x}`);
      for (const ap of ['López', 'José', 'Páramo', 'Rivas']) assert.ok(!texto.includes(ap), `salió «${ap}»`);
      assert.ok(!/telefono|phone/i.test(texto), 'un campo de teléfono');
    }
    assert.ok(cuerpos.includes('María') && cuerpos.includes('Lucía'), 'no se revisó lo que se mandó');
  });

  await t('JOB', 'el trabajo de 5 minutos va aparte y con su propio catch', () => {
    const srv = leer('src', 'server.js');
    const i = srv.indexOf('const walletGoogle = () =>');
    assert.ok(i > 0, 'falta el trabajo');
    const bloque = srv.slice(i, srv.indexOf('setInterval(walletGoogle, 5 * 60 * 1000);', i) + 45);
    assert.ok(bloque.includes("import('./services/rewardsWalletGoogle.js')") && bloque.includes('.catch('), bloque);
    assert.ok(bloque.includes('setInterval(walletGoogle, 5 * 60 * 1000);'), 'no corre cada 5 minutos');
  });

} catch (e) {
  console.error('ERROR FATAL EN LA SUITE:', e);
  fallidas++; fallos.push(`fatal: ${e.message}`);
} finally {
  if (servidor) servidor.detener();
  await limpiar().catch(() => {});
  srvGoogle.close();
  await pool.end().catch(() => {});
}

console.log(`\n${pasadas} pasadas, ${fallidas} fallidas`);
if (fallos.length) { console.log('FALLOS:'); fallos.forEach(f => console.log(' - ' + f)); }
process.exit(fallidas ? 1 : 0);
