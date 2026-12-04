// Rewards › Mensajes a la tarjeta (migración 185, 4-dic-2026).
//
// Pedido de Mario: «también podemos enviarles SMS pop up». El administrador
// escribe un aviso corto y le llega como notificación a quien guardó su
// tarjeta en Apple Wallet o Google Wallet. Además, Google avisa solo cuando
// un cupón de visitas se completa (Apple ya lo avisa con «Tu tarjeta»).
//
// Lo que esta suite sostiene:
//
//   MIG   La 185 es aditiva, va al final del runner, se puede correr dos
//         veces y su reversa se niega si ya hay avisos.
//   APAG  Sin rewards_mensajes_v1 no hay nada: estado «apagado», enviar
//         responde 403 y los pases no llevan el campo de avisos.
//   TXT   De 5 a 150 letras, en una línea, sin caracteres de control.
//   DIA   Uno por día por negocio (lo asegura la base, también con envíos a
//         la vez); un texto igual al último no se manda.
//   RUTA  Solo el administrador; la cajera y una visita sin sesión no. Cada
//         negocio ve solo lo suyo. Apagado: GET «apagado», POST 403.
//   ALC   «Lo reciben N tarjetas»: Apple con iPhone registrado y Google
//         activos; ni tarjetas anuladas ni pases vencidos.
//   APL   El aviso va en el reverso del pase con «%@» (el iPhone lo muestra);
//         antes del primero dice qué llegará ahí. Un aviso nuevo cambia la
//         huella y la vuelta avisa por APNs al iPhone, una sola vez.
//   GGL   addMessage con TEXT_AND_NOTIFY; sin cupo de Google (3 por pase en
//         24 h), TEXT: se ve en la tarjeta sin notificación. Solo a pases que
//         ya existían; una vez por pase; un fallo se reintenta. El cupón
//         listo se avisa una vez, y otra cuando se complete el siguiente.
//   PAN   La pestaña Mensajes está escondida hasta que el servidor dice que
//         está encendida, y el texto del aviso se escapa.
import http from 'http';
import http2 from 'http2';
import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { generateKeyPairSync, randomBytes } from 'crypto';
import { spawnSync } from 'child_process';
import vm from 'vm';
import assert from 'assert';
import { arrancarServidor } from './lib-servidor.mjs';
import * as lib from './lib-apple-wallet-prueba.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const RAIZ = join(__dirname, '..');
const SEED = JSON.parse(readFileSync(join(__dirname, '.datos-prueba.json'), 'utf8'));
const PUERTO = process.env.TEST_PORT_RWMSJ || '4791';
const PUERTO_GOOGLE = process.env.TEST_PORT_RWMSJ_GOOGLE || '4792';
const PUERTO_APNS = process.env.TEST_PORT_RWMSJ_APNS || '4793';
const G_BASE = `http://127.0.0.1:${PUERTO_GOOGLE}`;
const APNS_BASE = `https://127.0.0.1:${PUERTO_APNS}`;
const leer = (...p) => readFileSync(join(RAIZ, ...p), 'utf8');

// ── Credenciales de prueba (generadas aquí, nunca reales) ────────────────
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const ISSUER = '3388000000098765432';
const G_CRED_B64 = Buffer.from(JSON.stringify({
  type: 'service_account', client_email: 'xabor-wallet@suite-rwmsj.iam.gserviceaccount.com',
  private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }), private_key_id: 'suite',
})).toString('base64');
const PT = 'pass.mx.xabor.suite-msj';
const TEAM = 'ABCDE12345';
const WWDR = lib.crearWwdr();
const CERT = lib.crearCertificadoPase(WWDR, { passTypeId: PT, teamId: TEAM });
const A_CRED_B64 = Buffer.from(lib.credencialesJson({
  passTypeId: PT, teamId: TEAM, cert: CERT.pem, llave: CERT.llavePem, wwdr: WWDR.pem,
})).toString('base64');

// Sin credenciales de carteras mientras corre el servidor hijo: sus vueltas
// no deben adelantarse a las de la suite. Se ponen después.
Object.assign(process.env, {
  XABOR_GWALLET_API: `${G_BASE}/walletobjects/v1`, XABOR_GWALLET_TOKEN_URL: `${G_BASE}/token`,
  XABOR_AWALLET_APNS: APNS_BASE, PUBLIC_URL: 'https://xabor.test',
});
for (const k of ['GOOGLE_WALLET_ISSUER_ID', 'GOOGLE_WALLET_CREDENCIALES', 'APPLE_WALLET_CREDENCIALES']) delete process.env[k];
const conCarteras = () => Object.assign(process.env, {
  GOOGLE_WALLET_ISSUER_ID: ISSUER, GOOGLE_WALLET_CREDENCIALES: G_CRED_B64, APPLE_WALLET_CREDENCIALES: A_CRED_B64,
});

const { pool } = await import('../src/services/database.js');
const { crearTokenSesion } = await import('../src/services/session.js');
const rw = await import('../src/services/rewardsService.js');
const tq = await import('../src/services/rewardsTarjeta.js');
const msj = await import('../src/services/rewardsMensajes.js');
const wa = await import('../src/services/rewardsWalletApple.js');
const wg = await import('../src/services/rewardsWalletGoogle.js');

let pasadas = 0, fallidas = 0;
const fallos = [];
async function t(cat, nombre, fn) {
  try { await fn(); console.log(`  OK  [${cat}] ${nombre}`); pasadas++; }
  catch (e) { console.log(`FALLO [${cat}] ${nombre}: ${e.message}`); fallidas++; fallos.push(`[${cat}] ${nombre}: ${e.message}`); }
}
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
async function hastaQue(fn, ms = 10000) {
  const fin = Date.now() + ms;
  while (Date.now() < fin) { if (await fn()) return true; await espera(100); }
  return false;
}
async function rechazo(promesa, codigo, status) {
  try { await promesa; } catch (e) {
    assert.strictEqual(e.codigo, codigo, `esperaba ${codigo}, llegó ${e.codigo}: ${e.message}`);
    if (status) assert.strictEqual(e.status, status);
    return e;
  }
  throw new Error(`esperaba ${codigo} y se aceptó`);
}

// ── Google Wallet simulado (con addMessage y su cupo) ────────────────────
const G = { clases: new Map(), objetos: new Map(), mensajes: [], llamadas: [], tokens: new Set(), emitidos: 0, avisos: new Map(), fallas: [] };
const srvGoogle = http.createServer(async (req, res) => {
  let crudo = '';
  for await (const x of req) crudo += x;
  const responder = (s, j) => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(j ?? {})); };
  const ruta = new URL(req.url, G_BASE).pathname;
  if (ruta === '/token') {
    const token = `tok-${++G.emitidos}`;
    G.tokens.add(token);
    return responder(200, { access_token: token, expires_in: 3600, token_type: 'Bearer' });
  }
  const token = /^Bearer (.+)$/.exec(req.headers.authorization || '')?.[1];
  if (!token || !G.tokens.has(token)) return responder(401, {});
  let cuerpo = null;
  try { cuerpo = crudo ? JSON.parse(crudo) : null; } catch { return responder(400, {}); }
  const am = /^\/walletobjects\/v1\/loyaltyObject\/([^/]+)\/addMessage$/.exec(ruta);
  if (am) {
    const id = decodeURIComponent(am[1]);
    const m = cuerpo?.message || {};
    G.llamadas.push({ tipo: 'addMessage', id, messageType: m.messageType });
    const f = G.fallas.shift();
    if (f) return responder(f, { error: 'falla' });
    if (req.method !== 'POST' || !G.objetos.has(id)) return responder(404, {});
    if (!['TEXT', 'TEXT_AND_NOTIFY'].includes(m.messageType) || !m.id || !m.header || !m.body) return responder(400, {});
    if (m.messageType === 'TEXT_AND_NOTIFY') {
      const n = G.avisos.get(id) || 0;
      if (n >= 3) return responder(429, { error: { code: 429, message: 'QuotaExceededException', status: 'RESOURCE_EXHAUSTED' } });
      G.avisos.set(id, n + 1);
    }
    G.mensajes.push({ objeto: id, ...m });
    return responder(200, { resource: G.objetos.get(id) });
  }
  const m = /^\/walletobjects\/v1\/(loyaltyClass|loyaltyObject)(?:\/([^/]+))?$/.exec(ruta);
  if (!m) return responder(404, {});
  G.llamadas.push({ tipo: m[1], metodo: req.method });
  const almacen = m[1] === 'loyaltyClass' ? G.clases : G.objetos;
  if (req.method === 'POST' && !m[2]) {
    if (!cuerpo?.id) return responder(400, {});
    if (almacen.has(cuerpo.id)) return responder(409, {});
    almacen.set(cuerpo.id, cuerpo);
    return responder(200, cuerpo);
  }
  const id = decodeURIComponent(m[2] || '');
  if (!almacen.has(id)) return responder(404, {});
  if (req.method === 'PATCH') { almacen.set(id, { ...almacen.get(id), ...cuerpo }); return responder(200, almacen.get(id)); }
  return responder(200, almacen.get(id));
});
const mensajesDe = (objeto) => G.mensajes.filter((x) => x.objeto === objeto);
const idObj = (tarjetaId) => `${ISSUER}.xabor-tarjeta-${tarjetaId}`;

// ── APNs simulado: exige el certificado del pase ─────────────────────────
const TLS = lib.crearCertificadoServidor();
const APNS = { avisos: [] };
const srvApns = http2.createSecureServer({ key: TLS.llavePem, cert: TLS.pem, ca: [WWDR.pem], requestCert: true, rejectUnauthorized: true });
srvApns.on('sessionError', () => {});
srvApns.on('stream', (stream, h) => {
  stream.on('error', () => {});
  stream.on('data', () => {});
  stream.on('end', () => {
    APNS.avisos.push({ token: /^\/3\/device\/([0-9A-Fa-f]+)$/.exec(h[':path'] || '')?.[1] || null, tema: h['apns-topic'] || null });
    stream.respond({ ':status': 200 });
    stream.end('');
  });
});
const escuchar = (srv, puerto) => new Promise((ok, mal) => { srv.once('error', mal); srv.listen(Number(puerto), '127.0.0.1', ok); });

// ── Fixtures ─────────────────────────────────────────────────────────────
const NEG_A = SEED.negocioA;
const NEG_B = SEED.negocioB;
const sesion = (usuarioId, rol) => `xabor_sesion=${encodeURIComponent(crearTokenSesion({ usuarioId, negocioId: NEG_A, rol }))}`;
const ADMIN_A = sesion(SEED.adminNegocioAUsuarioId, 'admin');
const STAFF_A = sesion(SEED.staffNegocioAUsuarioId, 'staff');
const suf = Date.now().toString().slice(-6);
const TELS = [];
const usar = (n) => { const x = `87${suf}${String(n).padStart(2, '0')}`; TELS.push(x); return x; };
const DEV = (n) => `dev-rwmsj-${suf}-${n}`;

async function fijarModulo(negocioId, modulo, estado = 'activo') {
  await pool.query(`INSERT INTO negocio_modulos (negocio_id, modulo, estado) VALUES ($1,$2,$3)
    ON CONFLICT (negocio_id, modulo) DO UPDATE SET estado = $3`, [negocioId, modulo, estado]);
}
async function fijarConfig(negocioId, extra = {}) {
  const c = {
    activo: true, monto_por_punto: 10, puntos_por_peso: 0.5, canje_minimo: 100,
    canal_mostrador: true, canal_whatsapp: true, canal_telefono: true, canal_rappi: false, canal_tienda: true,
    vigencia_dias: null, modo: 'puntos', visitas_meta: 10, visitas_premio: 100, visitas_compra_minima: 100, ...extra,
  };
  const cols = Object.keys(c);
  await pool.query(
    `INSERT INTO rewards_config (tenant_id, ${cols.join(', ')}) VALUES ($1, ${cols.map((_, i) => `$${i + 2}`).join(', ')})
     ON CONFLICT (tenant_id) DO UPDATE SET ${cols.map((k, i) => `${k} = $${i + 2}`).join(', ')}`,
    [negocioId, ...cols.map((k) => c[k])]);
}
async function bandera(negocioId, clave, encendida) {
  if (encendida) {
    await pool.query(`INSERT INTO configuracion (negocio_id, clave, valor) VALUES ($1,$2,'true')
      ON CONFLICT (negocio_id, clave) DO UPDATE SET valor = 'true'`, [negocioId, clave]);
  } else {
    await pool.query('DELETE FROM configuracion WHERE negocio_id = $1 AND clave = $2', [negocioId, clave]);
  }
}
const mensajesEn = (negocioId, on) => bandera(negocioId, msj.CLAVE_MENSAJES, on);
async function conTarjeta(tel, negocioId = NEG_A, nombre = 'Cliente Mensajes') {
  await rw.obtenerOCrearCuenta(tel, nombre, negocioId);
  const r = await tq.emitirTarjeta({ negocioId, telefono: tel, origen: 'panel', usuario: 'suite' });
  const { rows: [f] } = await pool.query('SELECT id::text AS id FROM rewards_tarjetas WHERE codigo = $1', [r.codigo]);
  return { codigo: r.codigo, id: f.id };
}
async function paseGoogle(tarjetaId, estado = 'ACTIVE') {
  const { rows: [p] } = await pool.query(
    `INSERT INTO rewards_wallet_pases (tarjeta_id, proveedor, objeto_id, estado_enviado)
     VALUES ($1, 'google', $2, $3) RETURNING id`, [tarjetaId, idObj(tarjetaId), estado]);
  return p.id;
}
async function paseApple(tarjetaId, dispositivo = null) {
  const { rows: [p] } = await pool.query(
    `INSERT INTO rewards_wallet_pases (tarjeta_id, proveedor, objeto_id, token_apple, estado_enviado)
     VALUES ($1, 'apple', $2, $3, 'ACTIVE') RETURNING id`,
    [tarjetaId, `rwmsj-${suf}-${tarjetaId}`, randomBytes(16).toString('hex')]);
  if (dispositivo) {
    const token = randomBytes(32).toString('hex');
    await pool.query(`INSERT INTO rewards_wallet_apple_dispositivos (dispositivo, push_token) VALUES ($1, $2)`, [dispositivo, token]);
    await pool.query(`INSERT INTO rewards_wallet_apple_registros (dispositivo, pase_id) VALUES ($1, $2)`, [dispositivo, p.id]);
    return { id: p.id, token };
  }
  return { id: p.id, token: null };
}
const paseFila = async (id) => (await pool.query('SELECT * FROM rewards_wallet_pases WHERE id = $1', [id])).rows[0];
const filaMensaje = async (id) => (await pool.query('SELECT * FROM rewards_mensajes WHERE id = $1', [id])).rows[0];
const hoyMatamoros = async () => (await pool.query(
  `SELECT to_char((NOW() AT TIME ZONE 'America/Matamoros')::date, 'YYYY-MM-DD') AS d`)).rows[0].d;
// Lo de hoy pasa a un día antes que todo lo demás: deja mandar otro aviso.
async function otroDia(negocioId) {
  await pool.query(
    `UPDATE rewards_mensajes SET dia = (SELECT min(dia) FROM rewards_mensajes WHERE negocio_id = $1) - 1
      WHERE negocio_id = $1 AND dia = (NOW() AT TIME ZONE 'America/Matamoros')::date`, [negocioId]);
}
async function sincronizar(fn) {
  for (let i = 0; i < 80; i++) {
    const r = await fn();
    if (r.omitido !== 'en_curso') return r;
    await espera(100);
  }
  throw new Error('el candado de la sincronización nunca se soltó');
}
const syncGoogle = () => sincronizar(() => wg.sincronizarPasesGoogle());
const syncApple = () => sincronizar(() => wa.sincronizarPasesApple());

async function limpiar() {
  const todos = TELS.flatMap((x) => [x, `52${x}`, `521${x}`]);
  const q = async (sql, p) => { try { await pool.query(sql, p); } catch { /* sigue */ } };
  await q(`DELETE FROM rewards_wallet_apple_dispositivos WHERE dispositivo LIKE $1`, [`dev-rwmsj-${suf}-%`]);
  await q(`DELETE FROM rewards_wallet_pases WHERE tarjeta_id IN (SELECT id FROM rewards_tarjetas WHERE telefono = ANY($1))`, [todos]);
  await q(`DELETE FROM rewards_tarjetas WHERE telefono = ANY($1)`, [todos]);
  await q(`DELETE FROM rewards_movements WHERE account_id IN (SELECT id FROM rewards_accounts WHERE telefono = ANY($1))`, [todos]);
  await q(`DELETE FROM rewards_bitacora WHERE account_id IN (SELECT id FROM rewards_accounts WHERE telefono = ANY($1))`, [todos]);
  await q(`DELETE FROM rewards_accounts WHERE telefono = ANY($1)`, [todos]);
  await q(`DELETE FROM clientes_negocio WHERE telefono = ANY($1)`, [todos]);
  await q(`DELETE FROM clientes WHERE telefono = ANY($1)`, [todos]);
  await q(`DELETE FROM rewards_mensajes WHERE negocio_id = ANY($1::uuid[])`, [[NEG_A, NEG_B]]);
  await q(`DELETE FROM rewards_wallet_clases WHERE negocio_id = ANY($1::uuid[])`, [[NEG_A, NEG_B]]);
  for (const n of [NEG_A, NEG_B]) {
    for (const clave of [msj.CLAVE_MENSAJES, tq.CLAVE_TARJETA_QR, wg.CLAVE_WALLET_GOOGLE, wa.CLAVE_WALLET_APPLE]) {
      await q('DELETE FROM configuracion WHERE negocio_id = $1 AND clave = $2', [n, clave]);
    }
  }
}

let srv = null;
let BASE = '';
const api = (ruta, opts = {}, ck = ADMIN_A) => fetch(BASE + ruta, {
  ...opts, headers: { 'Content-Type': 'application/json', ...(ck ? { Cookie: ck } : {}), ...(opts.headers || {}) },
});

await escuchar(srvGoogle, PUERTO_GOOGLE);
await escuchar(srvApns, PUERTO_APNS);
try {
  await limpiar();
  for (const n of [NEG_A, NEG_B]) {
    await fijarModulo(n, 'rewards');
    await fijarConfig(n);
    await bandera(n, tq.CLAVE_TARJETA_QR, true);
  }
  await pool.query(`DELETE FROM rewards_mensajes WHERE negocio_id = ANY($1::uuid[])`, [[NEG_A, NEG_B]]);

  // ── MIG ─────────────────────────────────────────────────────────────────
  await t('MIG', 'la 185 va al final del runner (solo la sigue la 184) y su predeploy corre dos veces', () => {
    const runner = leer('scripts', 'predeploy-run-032-033.mjs');
    const inicio = runner.indexOf('const SCRIPTS = [');
    const nombres = [...runner.slice(inicio, runner.indexOf('];', inicio)).matchAll(/'(\d{3}-[a-z][a-z0-9-]*)'/g)].map((m) => m[1]);
    // La 184 (celular verificado en el alta) se publicó después y va detrás.
    assert.deepStrictEqual(nombres.slice(-2), ['185-rewards-mensajes', '184-alta-telefono-verificado'], `el final del runner es ${nombres.slice(-2).join(', ')}`);
    assert.ok(!nombres.includes('184-rewards-mensajes'), 'la 184 es de otra rama');
    assert.ok(leer('scripts', 'predeploy-185-rewards-mensajes.mjs').includes('185_rewards_mensajes.sql'));
    for (let i = 0; i < 2; i++) {
      const r = spawnSync(process.execPath, [join(RAIZ, 'scripts', 'predeploy-185-rewards-mensajes.mjs')],
        { cwd: RAIZ, env: process.env, encoding: 'utf8', timeout: 60000 });
      assert.strictEqual(r.status, 0, `la corrida ${i + 1} falló: ${(r.stderr || r.stdout || '').slice(-300)}`);
    }
  });

  await t('MIG', 'aditiva: no borra, no enciende nada; la reversa se niega con avisos', () => {
    const sql = leer('migrations', '185_rewards_mensajes.sql').replace(/--.*$/gm, '');
    assert.ok(!/\bDROP\b/i.test(sql), 'la 185 no puede borrar nada');
    assert.ok(!/\b(UPDATE|INSERT\s+INTO|DELETE\s+FROM)\b/i.test(sql), 'la 185 no puede tocar datos (ni encender banderas)');
    assert.match(sql, /CREATE UNIQUE INDEX IF NOT EXISTS rewards_mensajes_uno_por_dia ON rewards_mensajes \(negocio_id, dia\)/);
    assert.match(sql, /CHECK \(char_length\(texto\) BETWEEN 5 AND 150\)/);
    assert.match(sql, /cupon_avisado boolean NOT NULL DEFAULT false/);
    const down = leer('migrations', '185_rewards_mensajes_down.sql');
    assert.match(down, /IF EXISTS \(SELECT 1 FROM rewards_mensajes\)/);
    assert.match(down, /RAISE EXCEPTION/);
  });

  await t('MIG', 'en la base: la regla del texto y la reversa que se niega', async () => {
    const { rows: cols } = await pool.query(
      `SELECT column_name, column_default FROM information_schema.columns
        WHERE table_name = 'rewards_wallet_pases' AND column_name IN ('mensaje_id', 'cupon_avisado')`);
    assert.strictEqual(cols.length, 2);
    await assert.rejects(pool.query(`INSERT INTO rewards_mensajes (negocio_id, texto, dia) VALUES ($1, 'hey', CURRENT_DATE)`, [NEG_B]),
      (e) => e.code === '23514', 'un aviso de 3 letras entró a la base');
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      await c.query(`INSERT INTO rewards_mensajes (negocio_id, texto, dia) VALUES ($1, 'Aviso de prueba', DATE '2001-01-01')`, [NEG_B]);
      await assert.rejects(c.query(leer('migrations', '185_rewards_mensajes_down.sql')), /tiene avisos enviados/);
    } finally { await c.query('ROLLBACK').catch(() => {}); c.release(); }
  });

  // ── APAG ────────────────────────────────────────────────────────────────
  await t('APAG', 'sin la bandera: estado «apagado» y enviar se niega sin guardar', async () => {
    await mensajesEn(NEG_A, false);
    assert.deepStrictEqual(await msj.estadoMensajes(NEG_A), { encendido: false });
    await rechazo(msj.enviarMensaje({ negocioId: NEG_A, texto: 'Hoy 2x1 en tacos', despachar: false }), 'APAGADO', 403);
    const { rows: [n] } = await pool.query('SELECT count(*)::int AS n FROM rewards_mensajes WHERE negocio_id = $1', [NEG_A]);
    assert.strictEqual(n.n, 0);
  });

  const credFalsa = { passTypeId: 'pass.mx.xabor.prueba', teamId: 'EQUIPO0000' };
  const datosPase = (config, extra = {}) => ({
    negocioId: NEG_A, tarjetaId: '77',
    negocio: { nombre: 'Mapolato Obispado', color: '#c81e2d', logo: null },
    programa: { nombre: 'Mapolato Rewards', pausado: false, config },
    codigo: 'XR0123456789', nombre: 'Ana', puntos: 120, visitas: 4,
    nivel: { nombre: 'Bronze', emoji: '🥉', siguiente: 'Silver', falta: 500 }, ...extra,
  });
  const cfgPts = { modo: 'puntos', canje_minimo: 100, puntos_por_peso: 0.5, visitas_meta: 10, visitas_premio: 100, visitas_compra_minima: 100 };
  const cfgVis = { ...cfgPts, modo: 'visitas' };
  const camposDe = (pase) => {
    const estilo = pase.coupon || pase.storeCard;
    return ['headerFields', 'primaryFields', 'secondaryFields', 'auxiliaryFields', 'backFields'].flatMap((k) => estilo[k] || []);
  };

  await t('APAG', 'sin la bandera los pases no llevan el campo de avisos', async () => {
    const neg = await tq.datosNegocioTarjeta(NEG_A);
    assert.ok(neg && !('mensajes' in neg), 'datosNegocioTarjeta trae mensajes con la bandera apagada');
    assert.deepStrictEqual(wa.campoMensaje(datosPase(cfgPts)), []);
    for (const cfg of [cfgPts, cfgVis]) {
      const pase = wa.paseDeseado(credFalsa, { serial: 's1', token: 'tk', datos: datosPase(cfg) });
      assert.ok(!camposDe(pase).some((f) => f.key === 'mensaje'), `el pase de ${cfg.modo} lleva avisos sin la bandera`);
    }
  });

  // ── TXT ─────────────────────────────────────────────────────────────────
  await t('TXT', 'una línea, sin caracteres de control, de 5 a 150 letras', async () => {
    assert.strictEqual(msj.normalizarTexto('  Hoy\n\t2x1\u0000 en tacos  '), 'Hoy 2x1 en tacos');
    assert.strictEqual(msj.normalizarTexto(null), '');
    await mensajesEn(NEG_B, true);
    await rechazo(msj.enviarMensaje({ negocioId: NEG_B, texto: 'hey', despachar: false }), 'TEXTO_CORTO', 400);
    await rechazo(msj.enviarMensaje({ negocioId: NEG_B, texto: ' \n\t\u0000 ', despachar: false }), 'TEXTO_CORTO', 400);
    await rechazo(msj.enviarMensaje({ negocioId: NEG_B, texto: 'x'.repeat(151), despachar: false }), 'TEXTO_LARGO', 400);
    const { rows: [n] } = await pool.query('SELECT count(*)::int AS n FROM rewards_mensajes WHERE negocio_id = $1', [NEG_B]);
    assert.strictEqual(n.n, 0, 'un texto rechazado se guardó');
  });

  // ── DIA ─────────────────────────────────────────────────────────────────
  let largo = null;
  await t('DIA', 'igual al último no; 150 letras sí; un segundo aviso el mismo día no', async () => {
    await pool.query(`INSERT INTO rewards_mensajes (negocio_id, texto, dia, created_at)
      VALUES ($1, 'Promo de ayer: 2x1', (NOW() AT TIME ZONE 'America/Matamoros')::date - 1, NOW() - INTERVAL '1 day')`, [NEG_B]);
    await rechazo(msj.enviarMensaje({ negocioId: NEG_B, texto: '  PROMO DE AYER:   2X1 ', despachar: false }), 'TEXTO_REPETIDO', 409);
    const texto = `Hoy cerramos a las 9. ${'¡Gracias! '.repeat(20)}`.slice(0, 150);
    largo = await msj.enviarMensaje({ negocioId: NEG_B, texto, usuario: 'suite', despachar: false });
    assert.strictEqual(largo.mensaje.texto, msj.normalizarTexto(texto));
    assert.strictEqual(largo.mensaje.dia, await hoyMatamoros());
    assert.strictEqual(largo.mensaje.enviado_por, 'suite');
    assert.deepStrictEqual(largo.pases, { apple: 0, google: 0 });
    await rechazo(msj.enviarMensaje({ negocioId: NEG_B, texto: 'Otro aviso de hoy', despachar: false }), 'YA_HOY', 409);
  });

  await t('DIA', 'cuatro envíos a la vez: pasa uno (lo asegura la base)', async () => {
    await otroDia(NEG_B);
    const rs = await Promise.allSettled([1, 2, 3, 4].map((i) =>
      msj.enviarMensaje({ negocioId: NEG_B, texto: `Aviso simultáneo ${i}`, despachar: false })));
    assert.strictEqual(rs.filter((r) => r.status === 'fulfilled').length, 1, rs.map((r) => r.status + (r.reason ? ` ${r.reason.codigo}` : '')).join(', '));
    assert.ok(rs.filter((r) => r.status === 'rejected').every((r) => r.reason.codigo === 'YA_HOY'));
    const { rows: [n] } = await pool.query(
      `SELECT count(*)::int AS n FROM rewards_mensajes WHERE negocio_id = $1 AND dia = (NOW() AT TIME ZONE 'America/Matamoros')::date`, [NEG_B]);
    assert.strictEqual(n.n, 1);
  });

  await t('DIA', 'el estado: enviado hoy y el historial del más nuevo al más viejo', async () => {
    const e = await msj.estadoMensajes(NEG_B);
    assert.strictEqual(e.encendido, true);
    assert.strictEqual(e.enviadoHoy, true);
    assert.deepStrictEqual([e.textoMin, e.textoMax], [5, 150]);
    assert.strictEqual(e.historial.length, 3);
    assert.match(e.historial[0].texto, /^Aviso simultáneo \d$/);
    assert.strictEqual(e.historial[1].texto, largo.mensaje.texto);
    assert.strictEqual(e.historial[2].texto, 'Promo de ayer: 2x1');
  });

  // ── RUTA ────────────────────────────────────────────────────────────────
  srv = await arrancarServidor({ PORT: PUERTO, TZ: 'America/Matamoros' }, { timeoutMs: 60000 });
  BASE = srv.base;
  await mensajesEn(NEG_A, true);

  await t('RUTA', 'el administrador ve el estado de SU negocio, sin caché', async () => {
    const r = await api('/api/rewards/mensajes');
    const d = await r.json();
    assert.strictEqual(r.status, 200, JSON.stringify(d));
    assert.strictEqual(r.headers.get('cache-control'), 'no-store');
    assert.deepStrictEqual({ encendido: d.encendido, enviadoHoy: d.enviadoHoy, historial: d.historial, pases: d.pases },
      { encendido: true, enviadoHoy: false, historial: [], pases: { apple: 0, google: 0 } }, 'se ven avisos de otro negocio');
  });

  await t('RUTA', 'la cajera y una visita sin sesión no ven ni mandan', async () => {
    for (const ck of [STAFF_A, null]) {
      const g = await api('/api/rewards/mensajes', {}, ck);
      assert.ok([401, 403].includes(g.status), `GET ${ck ? 'cajera' : 'sin sesión'}: ${g.status}`);
      const p = await api('/api/rewards/mensajes', { method: 'POST', body: JSON.stringify({ texto: 'Aviso de la cajera' }) }, ck);
      assert.ok([401, 403].includes(p.status), `POST ${ck ? 'cajera' : 'sin sesión'}: ${p.status}`);
    }
    const { rows: [n] } = await pool.query('SELECT count(*)::int AS n FROM rewards_mensajes WHERE negocio_id = $1', [NEG_A]);
    assert.strictEqual(n.n, 0);
  });

  await t('RUTA', 'el administrador manda uno; los errores llegan con su código', async () => {
    let r = await api('/api/rewards/mensajes', { method: 'POST', body: JSON.stringify({ texto: 'ok' }) });
    assert.strictEqual(r.status, 400);
    assert.strictEqual((await r.json()).codigo, 'TEXTO_CORTO');
    r = await api('/api/rewards/mensajes', { method: 'POST', body: JSON.stringify({}) });
    assert.strictEqual(r.status, 400);
    r = await api('/api/rewards/mensajes', { method: 'POST', body: JSON.stringify({ texto: 'Este viernes, <b>2x1</b> en tacos' }) });
    const d = await r.json();
    assert.strictEqual(r.status, 200, JSON.stringify(d));
    assert.strictEqual(d.ok, true);
    assert.strictEqual(d.mensaje.texto, 'Este viernes, <b>2x1</b> en tacos', 'el texto se guarda tal cual (el panel lo escapa)');
    assert.ok(d.mensaje.enviado_por, 'no quedó quién lo mandó');
    r = await api('/api/rewards/mensajes', { method: 'POST', body: JSON.stringify({ texto: 'Otro aviso hoy' }) });
    assert.strictEqual(r.status, 409);
    assert.strictEqual((await r.json()).codigo, 'YA_HOY');
    const e = await (await api('/api/rewards/mensajes')).json();
    assert.strictEqual(e.enviadoHoy, true);
    assert.deepStrictEqual(e.historial.map((h) => h.texto), ['Este viernes, <b>2x1</b> en tacos']);
  });

  await t('RUTA', 'apagada: GET dice «apagado» y POST responde 403', async () => {
    await mensajesEn(NEG_A, false);
    const g = await (await api('/api/rewards/mensajes')).json();
    assert.deepStrictEqual(g, { encendido: false });
    const p = await api('/api/rewards/mensajes', { method: 'POST', body: JSON.stringify({ texto: 'Aviso con la bandera apagada' }) });
    assert.strictEqual(p.status, 403);
    assert.strictEqual((await p.json()).codigo, 'APAGADO');
    await mensajesEn(NEG_A, true);
  });

  srv.detener();
  await new Promise((r) => { srv.proc.once('exit', r); setTimeout(r, 3000); });
  srv = null;

  // ── ALC ─────────────────────────────────────────────────────────────────
  await t('ALC', 'cuenta Apple con iPhone y Google activos; ni anuladas ni vencidos', async () => {
    const ids = [];
    try {
    const a1 = await conTarjeta(usar(1)); ids.push((await paseApple(a1.id, DEV('alc'))).id);
    const a2 = await conTarjeta(usar(2)); ids.push((await paseApple(a2.id)).id);
    const g1 = await conTarjeta(usar(3)); ids.push(await paseGoogle(g1.id));
    const g2 = await conTarjeta(usar(4)); ids.push(await paseGoogle(g2.id, 'EXPIRED'));
    const g3 = await conTarjeta(usar(5)); ids.push(await paseGoogle(g3.id));
    await pool.query("UPDATE rewards_tarjetas SET revocada_at = NOW(), revocada_por = 'suite' WHERE id = $1", [g3.id]);
    const e = await msj.estadoMensajes(NEG_A);
    assert.deepStrictEqual(e.pases, { apple: 1, google: 1 });
    assert.deepStrictEqual((await msj.estadoMensajes(NEG_B)).pases, { apple: 0, google: 0 }, 'se contaron pases de otro negocio');
    } finally {
      // Que no estorben a las vueltas de abajo.
      await pool.query('DELETE FROM rewards_wallet_pases WHERE id = ANY($1)', [ids]);
      await pool.query('DELETE FROM rewards_wallet_apple_dispositivos WHERE dispositivo = $1', [DEV('alc')]);
    }
  });

  // ── APL ─────────────────────────────────────────────────────────────────
  await t('APL', 'el aviso va arriba del reverso y avisa al cambiar; antes del primero, qué llegará', () => {
    const vacio = wa.campoMensaje(datosPase(cfgPts, { mensajes: { ultimo: null } }));
    assert.deepStrictEqual(vacio, [{ key: 'mensaje', label: 'Avisos', value: 'Aquí te avisaremos de las promociones de Mapolato Obispado.', changeMessage: '%@' }]);
    const conAviso = { mensajes: { ultimo: { id: '9', texto: 'Hoy 2x1 en tacos', creado: new Date() } } };
    for (const cfg of [cfgPts, cfgVis]) {
      const pase = wa.paseDeseado(credFalsa, { serial: 's1', token: 'tk', datos: datosPase(cfg, conAviso) });
      const reverso = (pase.coupon || pase.storeCard).backFields;
      assert.deepStrictEqual(reverso[0], { key: 'mensaje', label: 'Avisos', value: 'Hoy 2x1 en tacos', changeMessage: '%@' }, cfg.modo);
    }
    const vis = wa.paseDeseado(credFalsa, { serial: 's1', token: 'tk', datos: datosPase(cfgVis, conAviso) });
    assert.deepStrictEqual(camposDe(vis).filter((f) => f.changeMessage).map((f) => f.key), ['mensaje', 'novedad']);
  });

  await t('APL', 'un aviso nuevo cambia la huella; el mismo no', () => {
    const huella = (texto) => {
      const d = datosPase(cfgPts, { mensajes: { ultimo: texto ? { id: '1', texto, creado: new Date() } : null } });
      return wa.huellaPase(wa.paseDeseado(credFalsa, { serial: 's1', token: 'tk', datos: d }), null, wa.disenoDelPase(d));
    };
    assert.strictEqual(huella('Hoy 2x1'), huella('Hoy 2x1'));
    assert.notStrictEqual(huella('Hoy 2x1'), huella('Mañana 3x2'));
    assert.notStrictEqual(huella(null), huella('Hoy 2x1'));
  });

  conCarteras();
  wa._reiniciarParaPruebas();
  wg._reiniciarParaPruebas();
  await bandera(NEG_A, wa.CLAVE_WALLET_APPLE, true);

  await t('APL', 'mandar un aviso avisa por APNs al iPhone una vez, y el pase lo trae', async () => {
    const tel = usar(10);
    const tj = await conTarjeta(tel, NEG_A, 'Ana Mensajes');
    const { id, token } = await paseApple(tj.id, DEV('apl'));
    await syncApple(); // la primera vez el pase se pone al día (huella vacía)
    let marca = APNS.avisos.length;
    await syncApple();
    assert.strictEqual(APNS.avisos.length, marca, 'sin cambios se avisó');
    await otroDia(NEG_A);
    const { mensaje } = await msj.enviarMensaje({ negocioId: NEG_A, texto: 'Hoy hay pozole de la casa', despachar: false });
    marca = APNS.avisos.length;
    const r = await syncApple();
    const nuevos = APNS.avisos.slice(marca);
    assert.deepStrictEqual(nuevos.map((a) => [a.token, a.tema]), [[token, PT]], `avisos: ${JSON.stringify(nuevos)} (${JSON.stringify(r)})`);
    assert.strictEqual((await paseFila(id)).aviso_pendiente, false);
    const datos = await tq.datosTarjetaVigente(tj.codigo);
    assert.strictEqual(datos.mensajes?.ultimo?.id, mensaje.id);
    const pase = wa.paseDeseado(wa.credencialesApple(), { serial: 's', token: 't', datos });
    assert.strictEqual(pase.storeCard.backFields[0].value, 'Hoy hay pozole de la casa');
    marca = APNS.avisos.length;
    await syncApple();
    assert.strictEqual(APNS.avisos.length, marca, 'el mismo aviso se mandó dos veces');
  });
  await bandera(NEG_A, wa.CLAVE_WALLET_APPLE, false);

  // ── GGL ─────────────────────────────────────────────────────────────────
  await t('GGL', 'addMessage: avisa; sin cupo, se agrega sin aviso; 404 y 500 sin reintento', async () => {
    const cred = wg.credencialesGoogle();
    assert.ok(cred, 'sin credenciales de Google de prueba');
    G.objetos.set('obj-unidad', { id: 'obj-unidad' });
    const msg = (n) => ({ id: `u-${n}`, header: 'Mapolato', body: `Aviso ${n}` });
    for (let i = 1; i <= 3; i++) assert.strictEqual(await wg.agregarMensajeGoogle(cred, 'obj-unidad', msg(i)), 'avisado');
    let marca = G.llamadas.length;
    assert.strictEqual(await wg.agregarMensajeGoogle(cred, 'obj-unidad', msg(4)), 'sin_aviso');
    assert.deepStrictEqual(G.llamadas.slice(marca).map((l) => l.messageType), ['TEXT_AND_NOTIFY', 'TEXT']);
    assert.strictEqual(mensajesDe('obj-unidad').at(-1).messageType, 'TEXT');
    marca = G.llamadas.length;
    assert.strictEqual(await wg.agregarMensajeGoogle(cred, 'obj-nadie', msg(5)), 'error');
    assert.strictEqual(G.llamadas.length - marca, 1, 'un 404 se reintentó');
    marca = G.llamadas.length;
    G.fallas.push(500);
    assert.strictEqual(await wg.agregarMensajeGoogle(cred, 'obj-unidad', msg(6)), 'error');
    assert.strictEqual(G.llamadas.length - marca, 1, 'un 500 se reintentó como TEXT');
  });

  await bandera(NEG_A, wg.CLAVE_WALLET_GOOGLE, true);
  let G1 = null;
  await t('GGL', 'el aviso llega a los pases que ya existían, una vez; a uno nuevo no', async () => {
    const tj = await conTarjeta(usar(20), NEG_A, 'Beto Mensajes');
    const pid = await paseGoogle(tj.id);
    G1 = { tarjeta: tj, pase: pid, objeto: idObj(tj.id) };
    await syncGoogle();
    assert.ok(G.objetos.has(G1.objeto), 'el objeto no se creó en Google');
    assert.strictEqual(mensajesDe(G1.objeto).length, 0, 'un pase creado después del último aviso lo recibió');
    await otroDia(NEG_A);
    const { mensaje } = await msj.enviarMensaje({ negocioId: NEG_A, texto: 'Este domingo abrimos a las 8', despachar: false });
    await syncGoogle();
    const ms = mensajesDe(G1.objeto);
    assert.strictEqual(ms.length, 1);
    assert.deepStrictEqual({ id: ms[0].id, body: ms[0].body, tipo: ms[0].messageType },
      { id: `aviso-${mensaje.id}`, body: 'Este domingo abrimos a las 8', tipo: 'TEXT_AND_NOTIFY' });
    assert.ok(ms[0].header && ms[0].header.length <= 60);
    assert.strictEqual(String((await paseFila(pid)).mensaje_id), String(mensaje.id));
    assert.strictEqual((await filaMensaje(mensaje.id)).google_avisados, 1);
    const tj2 = await conTarjeta(usar(21), NEG_A, 'Caro Mensajes');
    const pid2 = await paseGoogle(tj2.id);
    await syncGoogle();
    assert.strictEqual(mensajesDe(G1.objeto).length, 1, 'el mismo aviso se mandó dos veces');
    assert.strictEqual(mensajesDe(idObj(tj2.id)).length, 0, 'un pase guardado después del aviso lo recibió');
    // Los avisos siguientes sí le llegarían; abajo se mide un solo pase.
    await pool.query('DELETE FROM rewards_wallet_pases WHERE id = $1', [pid2]);
  });

  await t('GGL', 'mandar desde el panel adelanta la vuelta de Google', async () => {
    await otroDia(NEG_A);
    const antes = mensajesDe(G1.objeto).length;
    await msj.enviarMensaje({ negocioId: NEG_A, texto: 'Llegó el ponche de temporada' });
    const llego = await hastaQue(() => mensajesDe(G1.objeto).length > antes);
    assert.ok(llego, 'el aviso no salió solo');
    assert.strictEqual(mensajesDe(G1.objeto).at(-1).body, 'Llegó el ponche de temporada');
  });

  await t('GGL', 'sin cupo de Google el aviso queda en la tarjeta sin notificación; se anota', async () => {
    G.avisos.set(G1.objeto, 3);
    await otroDia(NEG_A);
    await espera(300); // que termine la vuelta adelantada de la prueba anterior
    const { mensaje } = await msj.enviarMensaje({ negocioId: NEG_A, texto: 'Hoy tamales hasta agotar', despachar: false });
    await syncGoogle();
    const ultimo = mensajesDe(G1.objeto).at(-1);
    assert.deepStrictEqual([ultimo.body, ultimo.messageType], ['Hoy tamales hasta agotar', 'TEXT']);
    const f = await filaMensaje(mensaje.id);
    assert.deepStrictEqual([f.google_avisados, f.google_sin_aviso, f.google_errores], [0, 1, 0]);
  });

  await t('GGL', 'si Google falla, se anota y la siguiente vuelta lo reintenta', async () => {
    G.avisos.set(G1.objeto, 0);
    await otroDia(NEG_A);
    const { mensaje } = await msj.enviarMensaje({ negocioId: NEG_A, texto: 'Mañana cerramos temprano', despachar: false });
    G.fallas.push(500);
    await syncGoogle();
    assert.notStrictEqual(String((await paseFila(G1.pase)).mensaje_id), String(mensaje.id), 'un fallo se dio por entregado');
    assert.strictEqual((await filaMensaje(mensaje.id)).google_errores, 1);
    await syncGoogle();
    assert.strictEqual(String((await paseFila(G1.pase)).mensaje_id), String(mensaje.id));
    assert.strictEqual(mensajesDe(G1.objeto).at(-1).body, 'Mañana cerramos temprano');
    assert.strictEqual((await filaMensaje(mensaje.id)).google_avisados, 1);
  });

  await t('GGL', 'cupón listo: se avisa una vez, y otra cuando se completa el siguiente', async () => {
    await fijarConfig(NEG_A, { modo: 'visitas' });
    const tel = usar(30);
    const tj = await conTarjeta(tel, NEG_A, 'Dani Visitas');
    const pid = await paseGoogle(tj.id);
    const obj = idObj(tj.id);
    await syncGoogle();
    const cupones = () => mensajesDe(obj).filter((m) => m.header === '¡Tu cupón está listo!');
    assert.strictEqual(cupones().length, 0, 'se avisó un cupón sin visitas');
    const visitas = (n) => pool.query('UPDATE rewards_accounts SET visitas_balance = $1 WHERE tenant_id = $2 AND right(telefono, 10) = $3', [n, NEG_A, tel]);
    await visitas(10);
    await syncGoogle();
    assert.strictEqual(cupones().length, 1);
    assert.match(cupones()[0].body, /^\$100 de descuento: pídelo en caja/);
    assert.strictEqual(cupones()[0].messageType, 'TEXT_AND_NOTIFY');
    assert.strictEqual((await paseFila(pid)).cupon_avisado, true);
    await syncGoogle();
    assert.strictEqual(cupones().length, 1, 'el mismo cupón se avisó dos veces');
    await visitas(0);
    await syncGoogle();
    assert.strictEqual((await paseFila(pid)).cupon_avisado, false, 'al usar el cupón el siguiente debe poder avisarse');
    await visitas(10);
    await syncGoogle();
    assert.strictEqual(cupones().length, 2);
    // En puntos no hay cupones que avisar.
    await fijarConfig(NEG_A, { modo: 'puntos' });
    await pool.query('UPDATE rewards_wallet_pases SET cupon_avisado = FALSE WHERE id = $1', [pid]);
    await syncGoogle();
    assert.strictEqual(cupones().length, 2, 'en modo puntos se avisó un cupón');
  });
  await bandera(NEG_A, wg.CLAVE_WALLET_GOOGLE, false);

  // ── PAN ─────────────────────────────────────────────────────────────────
  await t('PAN', 'la pestaña nace escondida y solo aparece si el servidor dice «encendido»', async () => {
    const html = leer('panel', 'index.html');
    assert.match(html, /<button class="rw-stab" id="rw-stab-mensajes" onclick="abrirVistaRewards\('mensajes'\)" style="display:none;/);
    assert.ok(html.includes('id="rw-vista-mensajes" style="display:none;"'));
    assert.strictEqual(html.split("['resumen','clientes','movimientos','config','mensajes']").length - 1, 2, 'la navegación no conoce la quinta vista');
    const i = html.indexOf('async function rwMsjRevisarPestana()');
    const fin = html.indexOf('\nlet rwMsjEstado', i);
    assert.ok(i > 0 && fin > i);
    const boton = { style: { display: 'none' } };
    const ctx = vm.createContext({ document: { getElementById: (id) => (id === 'rw-stab-mensajes' ? boton : null) }, respuesta: null });
    vm.runInContext(`${html.slice(i, fin)}
      async function apiFetch() { if (respuesta === 'lanza') throw new Error('red'); return respuesta; }`, ctx);
    const casos = [
      [{ ok: true, json: async () => ({ encendido: true }) }, ''],
      [{ ok: true, json: async () => ({ encendido: false }) }, 'none'],
      [{ ok: false, status: 403, json: async () => ({}) }, 'none'],
      ['lanza', 'none'],
    ];
    for (const [r, esperado] of casos) {
      boton.style.display = esperado === '' ? 'none' : '';
      ctx.respuesta = r;
      await ctx.rwMsjRevisarPestana();
      assert.strictEqual(boton.style.display, esperado, `con ${typeof r === 'string' ? r : JSON.stringify(r.status || 'ok')}`);
    }
  });

  await t('PAN', 'el historial escapa el texto y quién lo mandó; enviar pide confirmación', () => {
    const html = leer('panel', 'index.html');
    const i = html.indexOf('async function cargarMensajesRewards()');
    const cuerpo = html.slice(i, html.indexOf('\nasync function rwMsjEnviar()', i));
    assert.ok(cuerpo.includes('${esc(m.texto)}') && cuerpo.includes("esc(m.enviado_por)"), 'el historial no escapa');
    assert.ok(!/\$\{m\.texto\}/.test(cuerpo), 'el texto del aviso entra sin escapar');
    const enviar = html.slice(html.indexOf('async function rwMsjEnviar()'), html.indexOf('async function rwMsjEnviar()') + 2500);
    assert.ok(enviar.includes('if (!confirm('), 'se manda sin confirmar');
    assert.ok(enviar.includes("esc(j.error"), 'el error del servidor entra sin escapar');
  });
} finally {
  if (srv) {
    srv.detener();
    await new Promise((r) => { srv.proc.once('exit', r); setTimeout(r, 3000); });
  }
  await fijarConfig(NEG_A).catch(() => {});
  await fijarConfig(NEG_B).catch(() => {});
  await limpiar().catch(() => {});
  srvGoogle.close();
  srvApns.close();
  await pool.end().catch(() => {});
}

console.log(`\nRESULTADO: ${pasadas} pasadas, ${fallidas} fallidas de ${pasadas + fallidas}`);
if (fallidas) { console.log('\nFallos:'); fallos.forEach((f) => console.log(' - ' + f)); process.exit(1); }
process.exit(0);
