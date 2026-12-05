// ─── Entrar con PIN en aparatos dados de alta (Fase 2 de usuarios, 177) ─────
//
// Pedido del dueño (30-nov-2026): cada cajera entra a la caja con su nombre y
// su PIN, sin cuentas compartidas. Decisiones: entran con PIN cajeras y
// encargados (el administrador sigue con correo), solo en aparatos que el
// administrador dio de alta, sin bloqueo por tiempo (solo «Cambiar de
// usuario»), y quien pasa de «Mesero o cajera» a la caja deja la estación de
// meseros. Lo que esta suite garantiza contra el servidor y Postgres reales:
//   A. (estático) runner, migración y reversa; el panel y el login cargan
//      entrar-con-pin.js con su huella; toda puerta que lee la membresía de una
//      sesión revisa el aparato; Superadmin no acepta una sesión con aparato;
//      un token con aparato no se reemite.
//   B. Aparatos: solo el administrador los ve, da de alta y de baja; la llave
//      viaja en una cookie httpOnly y Strict, y en la base solo su sha256; un
//      navegador es aparato de una sola sucursal; tope por negocio; auditoría.
//   C. Entrar: «¿Quién eres?» solo con la cookie de un aparato vigente y solo
//      lista staff con PIN de esa sucursal; sin aparato no hay intento;
//      administrador, mesero, otra sucursal, inactivo y superadmin no entran;
//      la sesión queda atada al aparato (sin su cookie, con la de otro o dado
//      de baja se rechaza en HTTP y en WebSocket); «Cambiar de usuario» cierra
//      la sesión anterior solo con el PIN bueno; intentos por persona (la
//      llave de la estación), por aparato y por conexión; no cambia de
//      sucursal ni abre Superadmin; rigen los permisos de la Fase 1.
//   D. Acceso al panel y PIN de entrada: mesero ↔ staff con sus reglas; quien
//      pasa a la caja sale de la estación y sigue firmando la bitácora;
//      cambiar el PIN cierra sus sesiones.
//   E. (navegador) /login muestra «¿Quién eres?» en un aparato y el correo en
//      cualquier otro; el teclado entra al panel; «Cambiar de usuario» cambia
//      de persona y, mientras se teclea, la sesión de quien estaba sigue viva.
// Negocios propios (slug entrar-pin-*), se reconstruyen en cada corrida.
//
// Uso: DATABASE_URL=... (y el resto de variables de las suites) node test/fase-entrar-con-pin.mjs
import assert from 'assert';
import { readFileSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { createHash, randomUUID, randomBytes } from 'crypto';
import { spawnSync } from 'child_process';
import WebSocket from 'ws';
import { arrancarServidor } from './lib-servidor.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const raiz = (p) => join(__dirname, '..', p);
const leer = (p) => readFileSync(raiz(p), 'utf8');
const PUERTO = process.env.TEST_PORT_ENTRAR_PIN || '4997';
const QUINCE_MIN = 15 * 60 * 1000;

const { pool, guardarMensaje } = await import('../src/services/database.js');
const { crearTokenSesion, verificarTokenSesion, reemitirTokenSesion } = await import('../src/services/session.js');
const { hashPin } = await import('../src/services/password.js');
const { verificarPersonaCobro } = await import('../src/services/candadoPrecuenta.js');
const { limpiarLlave, usados } = await import('../src/services/limitesPersistentes.js');
const { crearSesionSoporte } = await import('../src/services/centralOperaciones.js');

let pasadas = 0, fallidas = 0;
const fallos = [];
async function t(cat, nombre, fn) {
  if (process.env.CASOS && !new RegExp(process.env.CASOS).test(`${cat} ${nombre}`)) return;
  try { await fn(); console.log(`  OK  [${cat}] ${nombre}`); pasadas++; }
  catch (e) { console.log(`FALLO [${cat}] ${nombre}: ${e.message}`); fallidas++; fallos.push(`[${cat}] ${nombre}: ${e.message}`); }
}
const esperar = (ms) => new Promise(r => setTimeout(r, ms));
const sha256 = (s) => createHash('sha256').update(String(s)).digest('hex');

// ── A. Estático ─────────────────────────────────────────────────────────────
const RUNNER = leer('scripts/predeploy-run-032-033.mjs');
const SERVER = leer('src/server.js');
const RUTAS_PIN = leer('src/services/aparatosPinRutas.js');
const HTML = leer('panel/index.html');
const LOGIN = leer('panel/login-negocio.html');

await t('A', 'el runner aplica la 177 después de la 176, una vez, y conserva la 176 y la 173', () => {
  const pos = (s) => RUNNER.indexOf(`'${s}'`);
  assert.ok(pos('177-aparatos-pin') > 0, 'la 177 no está en SCRIPTS');
  assert.ok(pos('176-permisos-por-persona') > 0 && pos('173-personal-vacaciones-automaticas') > 0, 'se perdió la 176 o la 173');
  assert.ok(pos('177-aparatos-pin') > pos('176-permisos-por-persona'), 'la 177 va antes que la 176');
  assert.strictEqual(RUNNER.split(`'177-aparatos-pin'`).length - 1, 1, 'la 177 aparece dos veces');
  const resto = RUNNER.slice(pos('177-aparatos-pin') + 1, RUNNER.indexOf('];', pos('177-aparatos-pin')));
  // Después de la 177 solo va lo que se publicó después de ella: la 174 (tablet
  // de Personal, 30-nov), la 178 (incapacidades de Personal, 1-dic), la 179
  // (tarjeta de Rewards con QR, 1-dic), la 180 (esa tarjeta en Google Wallet,
  // 2-dic), la 182 (aceptar la semana por enlace, 4-dic), la 181 (la tarjeta
  // en Apple Wallet, publicada después de la 182), la 183 (lealtad por visita)
  // la 185 (mensajes a la tarjeta), la 186 (tarjeta compartida entre sucursales)
  // y la 187 (tipos de premio de la tarjeta de visitas).
  const despues = [...resto.matchAll(/'(\d{3}-[a-z][a-z0-9-]*)'/g)].map((m) => m[1]);
  assert.deepStrictEqual(despues, ['174-xecador-foto-motivo', '178-personal-incapacidades', '179-rewards-tarjetas', '180-rewards-wallet', '182-xecador-semana-enlace', '181-rewards-wallet-apple', '183-rewards-visitas', '185-rewards-mensajes', '186-rewards-programa-compartido', '187-rewards-premio-tipos', '188-rewards-escalera-premios'], 'después de la 177 solo van la 174, la 178, la 179, la 180, la 182, la 181, la 183, la 185, la 186, la 187 y la 188, que se publicaron después');
  assert.ok(existsSync(raiz('scripts/predeploy-177-aparatos-pin.mjs')), 'falta el script de la 177');
});

await t('A', 'la 177 solo crea su tabla (la llave nunca en claro) y su reversa la quita', () => {
  const sinComentarios = (s) => s.replace(/--[^\n]*/g, '');
  const sube = sinComentarios(leer('migrations/177_aparatos_pin.sql'));
  const baja = sinComentarios(leer('migrations/177_aparatos_pin_down.sql'));
  assert.ok(!/\b(DROP|DELETE\s+FROM|UPDATE\s+\w|TRUNCATE|ALTER\s+TABLE)\b/i.test(sube), 'la 177 borra o reescribe algo');
  assert.match(sube, /CREATE TABLE IF NOT EXISTS aparatos_pin\b/);
  assert.match(sube, /token_hash ~ '\^\[0-9a-f\]\{64\}\$'/, 'el token_hash no exige forma de sha256');
  assert.match(sube, /UNIQUE \(token_hash\)/);
  assert.match(baja, /DROP TABLE IF EXISTS aparatos_pin\b/);
});

await t('A', 'el panel y el login cargan entrar-con-pin.js una vez y con su huella', () => {
  const huella = sha256(readFileSync(raiz('panel/entrar-con-pin.js'))).slice(0, 8);
  for (const [nombre, txt] of [['panel', HTML], ['login', LOGIN]]) {
    assert.ok(txt.includes(`<script src="/entrar-con-pin.js?v=${huella}"></script>`), `${nombre}: la huella correcta es ?v=${huella}`);
    assert.strictEqual(txt.split('/entrar-con-pin.js?v=').length - 1, 1, `${nombre}: el archivo se carga dos veces`);
  }
  assert.ok(HTML.includes('<button class="header-btn" id="btn-cambiar-usuario" type="button" hidden></button>'), 'falta el botón oculto de la cabecera');
  assert.ok(HTML.includes('<div id="usr-aparatos"></div>'), 'falta el lugar de los aparatos en Usuarios');
  assert.ok(HTML.includes("${EP ? EP.linea(u) : ''}") && HTML.includes("${EP ? EP.boton(u) : ''}") && /if \(EP\) EP\.pintarAparatos\(\);/.test(HTML),
    'la lista de usuarios ya no pinta lo de entrar con PIN');
  assert.ok(LOGIN.includes('<div id="paso-pin" class="hidden"></div>'), 'falta «¿Quién eres?» en el login');
  assert.ok(/<button class="enlace-olvide hidden" id="btn-con-pin" type="button">Entrar con PIN<\/button>/.test(LOGIN), 'falta «Entrar con PIN» oculto en el login');
});

await t('A', 'toda puerta que lee la membresía de una sesión revisa el aparato', () => {
  const lecturas = SERVER.split('await obtenerMembresiaUsuarioNegocio(').length - 1;
  const revisiones = SERVER.split('await sesionDeAparatoValida(').length - 1;
  assert.ok(lecturas >= 4, `solo ${lecturas} lecturas de membresía: ¿cambió el código?`);
  assert.strictEqual(revisiones, lecturas, `${lecturas} lecturas de membresía de una sesión y ${revisiones} revisiones del aparato`);
});

await t('A', 'Superadmin no acepta una sesión con aparato (HTTP, 2FA y WebSocket)', () => {
  assert.match(SERVER, /if \(payload\.est === true \|\| payload\.apa\) return res\.status\(403\)/, 'requireSuperadmin');
  assert.match(SERVER, /payload\.sop === true \|\| payload\.est === true \|\| payload\.apa\) return rechazar\(403/, 'upgrade de /ws/superadmin');
  assert.match(SERVER, /sesion\.sop === true \|\| sesion\.est === true \|\| sesion\.apa \|\|/, 'revalidación de /ws/superadmin');
  assert.match(leer('src/services/superadmin2faRutas.js'), /if \(payload\.est === true \|\| payload\.apa\) \{/, 'puerta del segundo factor');
});

await t('A', 'la estación y el aparato cuentan los intentos de PIN en la misma llave por persona', () => {
  assert.ok(SERVER.includes('`mesero-pin:mesero:${negocioId}:${String(meseroUsuarioId)}`'), 'cambió la llave de la estación');
  assert.ok(RUTAS_PIN.includes('`mesero-pin:mesero:${aparato.negocio_id}:${usuarioId}`'), 'el aparato no usa la llave de la estación');
  assert.match(SERVER, /porPersona: PIN_MESERO_INTENTOS, porAparato: PIN_ESTACION_INTENTOS, ventanaMs: QUINCE_MIN_MS/);
});

await t('A', 'un token con aparato lleva su id firmado y no se reemite a otra sucursal', () => {
  const ap = randomUUID();
  const p = verificarTokenSesion(crearTokenSesion({ usuarioId: randomUUID(), negocioId: randomUUID(), rol: 'staff', apa: ap }));
  assert.strictEqual(p.apa, ap);
  assert.strictEqual(reemitirTokenSesion(p, { negocioId: randomUUID(), rol: 'staff' }), null, 'se reemitió una sesión con aparato');
  const q = verificarTokenSesion(crearTokenSesion({ usuarioId: randomUUID(), negocioId: randomUUID(), rol: 'staff' }));
  assert.ok(!('apa' in q), 'una sesión normal trae apa');
  assert.ok(reemitirTokenSesion(q, { negocioId: randomUUID(), rol: 'staff' }), 'la sesión normal ya no se reemite');
});

await t('A', 'la 177 está aplicada en esta base y su predeploy es idempotente', async () => {
  const { rows } = await pool.query(`SELECT column_name FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'aparatos_pin' ORDER BY column_name`);
  assert.deepStrictEqual(rows.map(r => r.column_name),
    ['creado_at', 'creado_por', 'id', 'negocio_id', 'nombre', 'revocado_at', 'revocado_por', 'token_hash', 'ultimo_uso_at']);
  const r = spawnSync(process.execPath, [raiz('scripts/predeploy-177-aparatos-pin.mjs')], { env: process.env, encoding: 'utf8', timeout: 60000 });
  assert.strictEqual(r.status, 0, `el predeploy de la 177 falló en una base que ya la tiene: ${(r.stderr || r.stdout || '').slice(-400)}`);
  assert.match(r.stdout, /Ya aplicada/);
});

// ── Negocios de prueba ──────────────────────────────────────────────────────
const SLUGS = ['entrar-pin-a', 'entrar-pin-b'];
async function limpiar() {
  const { rows } = await pool.query(`SELECT id FROM negocios WHERE slug = ANY($1)`, [SLUGS]);
  const ids = rows.map(r => r.id);
  if (!ids.length) return;
  await pool.query(`DELETE FROM administradores_plataforma WHERE usuario_id IN (SELECT id FROM usuarios WHERE negocio_id = ANY($1))`, [ids]);
  const { rows: tablas } = await pool.query(`
    SELECT table_name FROM information_schema.columns
     WHERE table_schema = 'public' AND column_name = 'negocio_id'
       AND table_name NOT IN ('negocios','usuario_negocios','usuarios')
       AND table_name IN (SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE')`);
  for (let pasada = 0; pasada < 4; pasada++) {
    for (const { table_name } of tablas) {
      await pool.query(`DELETE FROM "${table_name}" WHERE negocio_id = ANY($1)`, [ids]).catch(() => {});
    }
  }
  await pool.query(`DELETE FROM usuario_negocios WHERE negocio_id = ANY($1)`, [ids]).catch(() => {});
  await pool.query(`DELETE FROM usuarios WHERE negocio_id = ANY($1)`, [ids]).catch(() => {});
  await pool.query(`DELETE FROM negocios WHERE id = ANY($1)`, [ids]);
}
await limpiar();

const MODULOS = ['pos', 'usuarios', 'caja', 'menu', 'impresion', 'whatsapp', 'rappi', 'facturacion', 'rewards',
  'chat_imagenes', 'chat_documentos_pdf', 'cotizaciones', 'generador_cotizaciones', 'pagos', 'repartidores',
  'asistente_comercial_cotizaciones', 'restaurante', 'tienda_online', 'personal'];
async function negocio(nombre, slug) {
  const { rows: [n] } = await pool.query(`INSERT INTO negocios (nombre, slug) VALUES ($1, $2) RETURNING id`, [nombre, slug]);
  for (const m of MODULOS) {
    await pool.query(`INSERT INTO negocio_modulos (negocio_id, modulo, estado) VALUES ($1,$2,'activo')
      ON CONFLICT (negocio_id, modulo) DO UPDATE SET estado = 'activo'`, [n.id, m]);
  }
  await pool.query(`INSERT INTO sucursales (negocio_id, nombre) VALUES ($1,'Principal')`, [n.id]);
  return n.id;
}
async function persona(negocioId, nombre, rol, { pin = null, correo = true, activo = true } = {}) {
  const { rows: [u] } = await pool.query(
    `INSERT INTO usuarios (negocio_id, nombre, email, password_hash, pin_hash) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
    [negocioId, nombre, correo ? `entrar-pin-${randomBytes(5).toString('hex')}@test.local` : null, correo ? 'x' : null, pin ? hashPin(pin) : null]);
  await pool.query(`INSERT INTO usuario_negocios (usuario_id, negocio_id, rol, activo) VALUES ($1,$2,$3,$4)`, [u.id, negocioId, rol, activo]);
  return u.id;
}

const A = await negocio('Pin A', SLUGS[0]);
const B = await negocio('Pin B', SLUGS[1]);
const ADMIN = await persona(A, 'Admin Pin', 'admin', { pin: '1111' });
const CAJERA = await persona(A, 'Carla Caja', 'staff', { pin: '4321', correo: false });
const ENCARGADO = await persona(A, 'Elena Encargada', 'staff', { pin: '5678' });
await pool.query(`UPDATE usuario_negocios SET perfil = 'encargado' WHERE usuario_id = $1`, [ENCARGADO]);
const SIN_PIN = await persona(A, 'Sergio Sin Pin', 'staff');
const INACTIVO = await persona(A, 'Ines Inactiva', 'staff', { pin: '2222', correo: false, activo: false });
const MESERO = await persona(A, 'Mateo Mesero', 'mesero', { pin: '1357', correo: false });
const NUEVA = await persona(A, 'Nora Nueva', 'mesero', { pin: '2468', correo: false });
// Sin PIN tiene que traer correo (usuarios_identidad_check, 041).
const MESERO_SIN_PIN = await persona(A, 'Mesero Sin Pin', 'mesero');
const BLOQUEO = await persona(A, 'Beto Bloqueo', 'staff', { pin: '9999', correo: false });
const SUPER = await persona(A, 'Sara Super', 'staff', { pin: '1122' });
await pool.query(`INSERT INTO administradores_plataforma (usuario_id) VALUES ($1)`, [SUPER]);
const ADMIN_B = await persona(B, 'Admin B', 'admin');
const DE_B = await persona(B, 'Bruno de B', 'staff', { pin: '4321', correo: false });

const sesion = (usuarioId, negocioId, rol, extra = {}) =>
  `xabor_sesion=${encodeURIComponent(crearTokenSesion({ usuarioId, negocioId, rol, ...extra }))}`;
const C = {
  admin: sesion(ADMIN, A, 'admin'), encargado: sesion(ENCARGADO, A, 'staff'), mesero: sesion(MESERO, A, 'mesero'),
  adminB: sesion(ADMIN_B, B, 'admin'),
};
const juntar = (...partes) => partes.filter(Boolean).join('; ');

const srv = await arrancarServidor({ PORT: PUERTO }, { timeoutMs: 40000 });
const base = srv.base;
// Cada petición sale de su propia «conexión» (trust proxy): el freno en
// memoria por conexión solo se prueba donde se elige la misma a propósito.
let ipN = 0;
const ipNueva = () => { ipN++; return `198.18.${(ipN >> 8) & 255}.${ipN & 255}`; };
async function api(path, { cookie = C.admin, method = 'GET', body, ip, headers = {} } = {}) {
  const r = await fetch(base + path, {
    method, redirect: 'manual',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip || ipNueva(), ...(cookie ? { Cookie: cookie } : {}), ...headers },
    body: method === 'GET' || method === 'HEAD' ? undefined : JSON.stringify(body ?? {}),
  });
  let json = null; try { json = await r.json(); } catch { /* vacío */ }
  return { status: r.status, body: json, cookies: r.headers.getSetCookie(), cache: r.headers.get('cache-control') };
}
const cookieDe = (cookies, nombre) => (cookies.find(c => c.startsWith(`${nombre}=`)) || '').split(';')[0];
const pidePermiso = (r) => r.status === 403 || r.status === 401;

let LLAVE_A = null, APARATO_A = null, LLAVE_A2 = null, APARATO_A2 = null;
const aparatoA = () => `xabor_aparato=${LLAVE_A}`;
const entrar = (usuarioId, pin, { cookie = aparatoA(), ip } = {}) =>
  api('/api/auth/aparato/entrar', { cookie, method: 'POST', body: { usuarioId, pin }, ip });
async function sesionConPin(usuarioId, pin, cookie = aparatoA()) {
  const r = await entrar(usuarioId, pin, { cookie });
  assert.strictEqual(r.status, 200, `no entró: ${r.status} ${JSON.stringify(r.body)}`);
  const s = cookieDe(r.cookies, 'xabor_sesion');
  assert.ok(s, 'no puso la cookie de sesión');
  return s;
}
const llavesDeIntentos = () => [
  ...[CAJERA, ENCARGADO, SIN_PIN, INACTIVO, MESERO, NUEVA, BLOQUEO, SUPER, ADMIN, DE_B].map(id => `mesero-pin:mesero:${A}:${id}`),
  ...[APARATO_A, APARATO_A2].filter(Boolean).map(id => `aparato-pin:aparato:${id}`),
];
const limpiarIntentos = async () => { for (const k of llavesDeIntentos()) await limpiarLlave(k); };

const sockets = [];
function intentarWS(cookie, ruta = '/ws/panel') {
  return new Promise((resolve) => {
    const ws = new WebSocket(base.replace(/^http/, 'ws') + ruta, { headers: { Cookie: cookie } });
    sockets.push(ws);
    ws.on('open', () => resolve({ abierto: true, ws }));
    ws.on('unexpected-response', (_req, res) => resolve({ abierto: false, status: res.statusCode }));
    ws.on('error', () => resolve({ abierto: false, status: 0 }));
  });
}

let navegador = null;
try {
  // ── B. Aparatos ──
  await t('B', 'solo el administrador ve, da de alta y da de baja aparatos', async () => {
    const r = await api('/api/admin/aparatos');
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.deepStrictEqual([r.body.aparatos, r.body.esteAparato, r.body.otraSucursal], [[], null, null]);
    for (const [quien, cookie] of [['encargado', C.encargado], ['mesero', C.mesero]]) {
      for (const [method, ruta] of [['GET', '/api/admin/aparatos'], ['POST', '/api/admin/aparatos'], ['DELETE', `/api/admin/aparatos/${randomUUID()}`]]) {
        const x = await api(ruta, { cookie, method, body: { nombre: 'Intruso' } });
        assert.ok(pidePermiso(x), `${quien} ${method} ${ruta} → ${x.status}`);
      }
    }
    assert.strictEqual((await api('/api/admin/aparatos', { cookie: null })).status, 401);
    const { rows: [c] } = await pool.query('SELECT COUNT(*)::int AS n FROM aparatos_pin WHERE negocio_id = $1', [A]);
    assert.strictEqual(c.n, 0, 'alguien sin permiso dio de alta un aparato');
  });

  await t('B', 'alta: nombre validado; cookie httpOnly y Strict; en la base solo el sha256; auditoría', async () => {
    for (const nombre of ['', '   ', 'x'.repeat(61), 7]) {
      const x = await api('/api/admin/aparatos', { method: 'POST', body: { nombre } });
      assert.strictEqual(x.status, 400, `nombre ${JSON.stringify(nombre)} → ${x.status}`);
      assert.strictEqual(x.body.code, 'NOMBRE_INVALIDO');
    }
    const r = await api('/api/admin/aparatos', { method: 'POST', body: { nombre: '  Caja   principal ' } });
    assert.strictEqual(r.status, 201, JSON.stringify(r.body));
    assert.strictEqual(r.body.aparato.nombre, 'Caja principal');
    APARATO_A = r.body.aparato.id;
    const sc = r.cookies.find(c => c.startsWith('xabor_aparato='));
    assert.ok(sc, 'no puso la cookie del aparato');
    for (const parte of [/;\s*HttpOnly/i, /;\s*SameSite=Strict/i, /;\s*Path=\/(;|$)/, /;\s*Max-Age=34560000/]) assert.match(sc, parte);
    LLAVE_A = sc.split(';')[0].slice('xabor_aparato='.length);
    assert.match(LLAVE_A, /^[A-Za-z0-9_-]{43}$/);
    const { rows: [fila] } = await pool.query('SELECT row_to_json(a)::text AS t, token_hash, creado_por FROM aparatos_pin a WHERE id = $1', [APARATO_A]);
    assert.strictEqual(fila.token_hash, sha256(LLAVE_A));
    assert.ok(!fila.t.includes(LLAVE_A), 'la llave quedó en claro en la base');
    assert.strictEqual(fila.creado_por, ADMIN);
    const { rows: aud } = await pool.query(
      `SELECT actor_usuario_id, estado_nuevo FROM auditoria_plataforma WHERE negocio_id = $1 AND accion = 'aparato_pin_alta'`, [A]);
    assert.strictEqual(aud.length, 1);
    assert.strictEqual(aud[0].actor_usuario_id, ADMIN);
    assert.strictEqual(aud[0].estado_nuevo.nombre, 'Caja principal');
    assert.ok(!JSON.stringify(aud).includes(LLAVE_A), 'la llave quedó en la auditoría');
  });

  await t('B', 'un navegador es aparato de UNA sucursal', async () => {
    let r = await api('/api/admin/aparatos', { cookie: juntar(C.admin, aparatoA()), method: 'POST', body: { nombre: 'Otra vez' } });
    assert.strictEqual(r.status, 409); assert.strictEqual(r.body.code, 'YA_REGISTRADO');
    r = await api('/api/admin/aparatos', { cookie: juntar(C.adminB, aparatoA()), method: 'POST', body: { nombre: 'Caja B' } });
    assert.strictEqual(r.status, 409); assert.strictEqual(r.body.code, 'APARATO_DE_OTRA_SUCURSAL');
    r = await api('/api/admin/aparatos', { cookie: juntar(C.admin, aparatoA()) });
    assert.strictEqual(r.body.esteAparato.id, APARATO_A);
    assert.strictEqual(r.body.aparatos.filter(a => a.esteAparato).length, 1);
    r = await api('/api/admin/aparatos', { cookie: juntar(C.adminB, aparatoA()) });
    assert.deepStrictEqual([r.body.esteAparato, r.body.otraSucursal, r.body.aparatos], [null, 'Pin A', []]);
    const { rows: [c] } = await pool.query('SELECT COUNT(*)::int AS n FROM aparatos_pin WHERE negocio_id = ANY($1)', [[A, B]]);
    assert.strictEqual(c.n, 1);
  });

  await t('B', 'una sesión de soporte no da de alta aparatos (lo hace el administrador en su caja)', async () => {
    const s = await crearSesionSoporte(SUPER, A, 'prueba de aparatos');
    assert.ok(s?.token, 'no se abrió la sesión de soporte');
    const cookie = `xabor_sesion=${encodeURIComponent(s.token)}`;
    assert.strictEqual((await api('/api/auth/me', { cookie })).status, 200, 'la sesión de soporte no sirve');
    const r = await api('/api/admin/aparatos', { cookie, method: 'POST', body: { nombre: 'Soporte' } });
    assert.deepStrictEqual([r.status, r.body.code], [403, 'SOPORTE_NO_REGISTRA']);
    assert.ok(!r.cookies.some(c => c.startsWith('xabor_aparato=')), 'soporte recibió la llave de un aparato');
    const me = await api('/api/auth/me', { cookie: juntar(cookie, aparatoA()) });
    assert.deepStrictEqual([me.body.aparato, me.body.entroConPin], [null, false], 'soporte ve el aparato de la caja');
    const { rows: [c] } = await pool.query('SELECT COUNT(*)::int AS n FROM aparatos_pin WHERE negocio_id = $1', [A]);
    assert.strictEqual(c.n, 1);
  });

  await t('B', 'la baja es solo del propio negocio', async () => {
    for (const [cookie, id] of [[C.adminB, APARATO_A], [C.admin, 'no-es-uuid'], [C.admin, randomUUID()]]) {
      const r = await api(`/api/admin/aparatos/${id}`, { cookie, method: 'DELETE' });
      assert.strictEqual(r.status, 404, `${id} → ${r.status}`);
    }
    const { rows: [a] } = await pool.query('SELECT revocado_at FROM aparatos_pin WHERE id = $1', [APARATO_A]);
    assert.strictEqual(a.revocado_at, null, 'otra sucursal dio de baja el aparato');
  });

  await t('B', 'tope de 20 aparatos vigentes por negocio', async () => {
    const extra = [];
    for (let i = 0; i < 19; i++) {
      const { rows: [x] } = await pool.query(`INSERT INTO aparatos_pin (negocio_id, nombre, token_hash) VALUES ($1, $2, $3) RETURNING id`,
        [A, `Relleno ${i}`, sha256(randomBytes(32))]);
      extra.push(x.id);
    }
    try {
      const r = await api('/api/admin/aparatos', { method: 'POST', body: { nombre: 'El 21' } });
      assert.strictEqual(r.status, 409); assert.strictEqual(r.body.code, 'DEMASIADOS_APARATOS');
      assert.ok(!r.cookies.some(c => c.startsWith('xabor_aparato=')), 'puso cookie sin dar de alta');
    } finally {
      await pool.query('DELETE FROM aparatos_pin WHERE id = ANY($1)', [extra]);
    }
    // Un segundo aparato de A (para los casos de abajo).
    const r = await api('/api/admin/aparatos', { method: 'POST', body: { nombre: 'Tablet barra' } });
    assert.strictEqual(r.status, 201);
    APARATO_A2 = r.body.aparato.id;
    LLAVE_A2 = cookieDe(r.cookies, 'xabor_aparato').slice('xabor_aparato='.length);
  });

  // ── C. Entrar ──
  await t('C', '«¿Quién eres?» solo con un aparato vigente, y solo staff con PIN de esa sucursal', async () => {
    for (const cookie of [null, `xabor_aparato=${randomBytes(32).toString('base64url')}`, 'xabor_aparato=%', 'xabor_aparato=corta', C.admin]) {
      const r = await api('/api/auth/aparato', { cookie });
      assert.strictEqual(r.status, 200, `${cookie} → ${r.status}`);
      assert.deepStrictEqual(r.body, { aparato: null }, `${cookie} enseñó algo`);
    }
    const r = await api('/api/auth/aparato', { cookie: aparatoA() });
    assert.strictEqual(r.status, 200);
    assert.match(r.cache || '', /no-store/);
    assert.deepStrictEqual(r.body.aparato, { nombre: 'Caja principal' });
    assert.deepStrictEqual(r.body.negocio, { id: A, nombre: 'Pin A' });
    assert.deepStrictEqual(r.body.personas.map(p => p.nombre), ['Beto Bloqueo', 'Carla Caja', 'Elena Encargada']);
    for (const p of r.body.personas) assert.deepStrictEqual(Object.keys(p).sort(), ['id', 'nombre']);
  });

  await t('C', 'sin aparato no hay intento, ni con el PIN correcto', async () => {
    for (const cookie of [null, C.admin, `xabor_aparato=${randomBytes(32).toString('base64url')}`]) {
      const r = await entrar(CAJERA, '4321', { cookie });
      assert.strictEqual(r.status, 401); assert.strictEqual(r.body.code, 'APARATO_NO_REGISTRADO');
      assert.ok(!r.cookies.some(c => c.startsWith('xabor_sesion=')), 'abrió sesión sin aparato');
    }
    assert.strictEqual(await usados(`mesero-pin:mesero:${A}:${CAJERA}`, QUINCE_MIN), 0, 'sin aparato se contó un intento');
  });

  await t('C', 'no entran: PIN equivocado, administrador, mesero, otra sucursal, inactivo, superadmin, sin PIN', async () => {
    const casos = [[CAJERA, '0000'], [ADMIN, '1111'], [MESERO, '1357'], [DE_B, '4321'], [INACTIVO, '2222'],
      [SUPER, '1122'], [SIN_PIN, '1234'], ['no-es-uuid', '4321'], [CAJERA, ''], [CAJERA, '43210000']];
    try {
      for (const [id, pin] of casos) {
        const r = await entrar(id, pin);
        assert.strictEqual(r.status, 401, `${id}/${pin} → ${r.status} ${JSON.stringify(r.body)}`);
        assert.strictEqual(r.body.code, 'CREDENCIALES_INVALIDAS', `${id}/${pin}: ${r.body.code}`);
        assert.ok(!r.cookies.some(c => c.startsWith('xabor_sesion=')), `${id}/${pin} abrió sesión`);
      }
    } finally { await limpiarIntentos(); }
  });

  let SESION_CAJERA = null;
  await t('C', 'entra con su PIN: sesión de staff atada al aparato, con sus permisos', async () => {
    const r = await entrar(CAJERA, '4321');
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.deepStrictEqual(r.body, { ok: true, nombre: 'Carla Caja', negocioNombre: 'Pin A' });
    SESION_CAJERA = cookieDe(r.cookies, 'xabor_sesion');
    const p = verificarTokenSesion(decodeURIComponent(SESION_CAJERA.slice('xabor_sesion='.length)));
    assert.deepStrictEqual([p.usuarioId, p.negocioId, p.rol, p.apa], [CAJERA, A, 'staff', APARATO_A]);
    const me = await api('/api/auth/me', { cookie: juntar(SESION_CAJERA, aparatoA()) });
    assert.strictEqual(me.status, 200, JSON.stringify(me.body));
    assert.deepStrictEqual([me.body.usuarioId, me.body.rol, me.body.perfil, me.body.entroConPin, me.body.aparato],
      [CAJERA, 'staff', 'cajera', true, { nombre: 'Caja principal' }]);
    const { rows: [a] } = await pool.query('SELECT ultimo_uso_at FROM aparatos_pin WHERE id = $1', [APARATO_A]);
    assert.ok(a.ultimo_uso_at, 'no anotó el uso del aparato');
    // Permisos de la Fase 1: la Cajera no abre Historial; el Encargado sí,
    // pero ninguno abre lo de administrador.
    assert.ok(pidePermiso(await api('/api/historial', { cookie: juntar(SESION_CAJERA, aparatoA()) })), 'la Cajera abrió Historial');
    const enc = await sesionConPin(ENCARGADO, '5678');
    assert.strictEqual((await api('/api/historial', { cookie: juntar(enc, aparatoA()) })).status, 200, 'el Encargado con PIN no abre Historial');
    for (const ruta of ['/api/admin/aparatos', '/api/admin/usuarios']) {
      assert.ok(pidePermiso(await api(ruta, { cookie: juntar(enc, aparatoA()) })), `el Encargado con PIN abrió ${ruta}`);
    }
    // Una sesión normal (correo) en el aparato no dice entroConPin.
    const adm = await api('/api/auth/me', { cookie: juntar(C.admin, aparatoA()) });
    assert.deepStrictEqual([adm.body.entroConPin, adm.body.aparato], [false, { nombre: 'Caja principal' }]);
    assert.ok(!('nombre' in adm.body), 'la sesión con correo trae el nombre (solo la de PIN lo necesita)');
    // La caja compartida dice quién está dentro.
    assert.strictEqual(me.body.nombre, 'Carla Caja', 'la sesión con PIN no dice quién entró');
    const admB = await api('/api/auth/me', { cookie: juntar(C.adminB, aparatoA()) });
    assert.strictEqual(admB.body.aparato, null, 'el aparato de A se ofrece en B');
  });

  await t('C', 'la sesión con PIN solo vale en su aparato (HTTP, Bearer y WebSocket)', async () => {
    const token = decodeURIComponent(SESION_CAJERA.slice('xabor_sesion='.length));
    for (const [como, opciones] of [
      ['sin la cookie del aparato', { cookie: SESION_CAJERA }],
      ['con la del otro aparato', { cookie: juntar(SESION_CAJERA, `xabor_aparato=${LLAVE_A2}`) }],
      ['por Bearer', { cookie: null, headers: { Authorization: `Bearer ${token}` } }],
    ]) {
      for (const ruta of ['/api/auth/me', '/api/restaurante/meseros', '/pedidos']) {
        const r = await api(ruta, opciones);
        assert.strictEqual(r.status, 401, `${como} ${ruta} → ${r.status}`);
      }
    }
    assert.strictEqual((await api('/api/restaurante/meseros', { cookie: juntar(SESION_CAJERA, aparatoA()) })).status, 200);
    assert.strictEqual((await api('/pedidos', { cookie: juntar(SESION_CAJERA, aparatoA()) })).status, 200);
    const sin = await intentarWS(SESION_CAJERA);
    assert.deepStrictEqual([sin.abierto, sin.status], [false, 401], 'el WebSocket abrió sin el aparato');
    const otro = await intentarWS(juntar(SESION_CAJERA, `xabor_aparato=${LLAVE_A2}`));
    assert.strictEqual(otro.abierto, false, 'el WebSocket abrió con otro aparato');
    const con = await intentarWS(juntar(SESION_CAJERA, aparatoA()));
    assert.strictEqual(con.abierto, true, 'el WebSocket no abrió con su aparato');
  });

  await t('C', '«Cambiar de usuario»: la sesión anterior sigue hasta el PIN bueno y después se cierra', async () => {
    const anterior = await sesionConPin(CAJERA, '4321');
    let r = await entrar(ENCARGADO, '0000', { cookie: juntar(anterior, aparatoA()) });
    assert.strictEqual(r.status, 401);
    assert.strictEqual((await api('/api/auth/me', { cookie: juntar(anterior, aparatoA()) })).status, 200, 'un PIN equivocado cerró la sesión de quien estaba');
    r = await entrar(ENCARGADO, '5678', { cookie: juntar(anterior, aparatoA()) });
    assert.strictEqual(r.status, 200);
    const nueva = cookieDe(r.cookies, 'xabor_sesion');
    assert.strictEqual((await api('/api/auth/me', { cookie: juntar(anterior, aparatoA()) })).status, 401, 'la sesión anterior siguió abierta');
    const me = await api('/api/auth/me', { cookie: juntar(nueva, aparatoA()) });
    assert.strictEqual(me.body.usuarioId, ENCARGADO);
    // También la del administrador que entró con su correo en la caja.
    await esperar(5);
    const adminCaja = sesion(ADMIN, A, 'admin');
    r = await entrar(CAJERA, '4321', { cookie: juntar(adminCaja, aparatoA()) });
    assert.strictEqual(r.status, 200);
    assert.strictEqual((await api('/api/auth/me', { cookie: adminCaja })).status, 401, 'la sesión del administrador siguió abierta en la caja');
    await limpiarIntentos();
  });

  await t('C', 'intentos: por persona (la llave de la estación), por aparato y por conexión', async () => {
    await limpiarIntentos();
    try {
      for (let i = 0; i < 10; i++) assert.strictEqual((await entrar(BLOQUEO, '0000')).status, 401);
      let r = await entrar(BLOQUEO, '9999');
      assert.strictEqual(r.status, 429, `con el PIN bueno tras 10 fallos: ${r.status}`);
      assert.strictEqual(r.body.code, 'DEMASIADOS_INTENTOS');
      assert.strictEqual(await usados(`mesero-pin:mesero:${A}:${BLOQUEO}`, QUINCE_MIN), 10, 'no contó en la llave de la estación');
      // Otra persona sigue entrando (el aparato lleva 10 de 20).
      assert.strictEqual((await entrar(CAJERA, '4321')).status, 200, 'el bloqueo de una persona alcanzó a otra');
      // 10 fallos más, de otras personas, llenan el aparato.
      for (let i = 0; i < 5; i++) {
        assert.strictEqual((await entrar(ENCARGADO, '0000')).status, 401);
        assert.strictEqual((await entrar(SIN_PIN, '0000')).status, 401);
      }
      r = await entrar(CAJERA, '4321');
      assert.strictEqual(r.status, 429, `el aparato lleno dejó entrar: ${r.status}`);
      // El otro aparato no se llenó.
      assert.strictEqual((await entrar(CAJERA, '4321', { cookie: `xabor_aparato=${LLAVE_A2}` })).status, 200, 'el bloqueo de un aparato alcanzó a otro');
      await limpiarIntentos();
      // Por conexión (en memoria): 20 en 5 minutos desde la misma. Los 20 van
      // SIN aparato (401 antes de tomar lugar): así no llenan el límite por
      // aparato y lo único que puede frenar al 21 es el de la conexión.
      const ip = '198.18.250.250';
      for (let i = 0; i < 20; i++) {
        assert.strictEqual((await entrar(CAJERA, '0000', { ip, cookie: null })).body?.code, 'APARATO_NO_REGISTRADO');
      }
      assert.strictEqual(await usados(`aparato-pin:aparato:${APARATO_A}`, QUINCE_MIN), 0, 'sin aparato se gastó el límite del aparato');
      r = await entrar(CAJERA, '4321', { ip });
      assert.strictEqual(r.status, 429, `la conexión 21 entró: ${r.status}`);
      assert.strictEqual((await entrar(CAJERA, '4321')).status, 200, 'el freno de una conexión alcanzó a otra');
    } finally { await limpiarIntentos(); }
  });

  await t('C', 'dar de baja el aparato saca en ese momento a quien entró con PIN (HTTP y WebSocket)', async () => {
    const s2 = await sesionConPin(CAJERA, '4321', `xabor_aparato=${LLAVE_A2}`);
    const ws = await intentarWS(juntar(s2, `xabor_aparato=${LLAVE_A2}`));
    assert.strictEqual(ws.abierto, true);
    const cerrado = new Promise((resolve) => ws.ws.on('close', (code) => resolve(code)));
    // La baja se pide DESDE ese aparato: además le borra la cookie.
    const r = await api(`/api/admin/aparatos/${APARATO_A2}`, { cookie: juntar(C.admin, `xabor_aparato=${LLAVE_A2}`), method: 'DELETE' });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.ok(r.cookies.some(c => /^xabor_aparato=;/.test(c) && /Max-Age=0/.test(c)), 'no borró la cookie del aparato dado de baja');
    const me = await api('/api/auth/me', { cookie: juntar(s2, `xabor_aparato=${LLAVE_A2}`) });
    assert.deepStrictEqual([me.status, me.body.code], [401, 'APARATO_NO_VIGENTE']);
    assert.deepStrictEqual((await api('/api/auth/aparato', { cookie: `xabor_aparato=${LLAVE_A2}` })).body, { aparato: null });
    assert.strictEqual((await entrar(CAJERA, '4321', { cookie: `xabor_aparato=${LLAVE_A2}` })).body.code, 'APARATO_NO_REGISTRADO');
    // La baja revalida en ese momento los sockets del negocio: sin esperar el
    // reloj de 30 s ni un evento (los de Chats no le llegan a una cajera).
    const code = await Promise.race([cerrado, esperar(5000).then(() => 'abierto')]);
    assert.strictEqual(code, 1008, `el WebSocket siguió: ${code}`);
    const { rows: aud } = await pool.query(`SELECT estado_anterior FROM auditoria_plataforma WHERE negocio_id = $1 AND accion = 'aparato_pin_baja'`, [A]);
    assert.strictEqual(aud.length, 1);
    assert.strictEqual(aud[0].estado_anterior.nombre, 'Tablet barra');
    // El aparato A sigue igual.
    assert.strictEqual((await api('/api/auth/me', { cookie: juntar(SESION_CAJERA, aparatoA()) })).status, 200);
  });

  await t('C', 'una sesión con PIN no cambia de sucursal ni abre Superadmin', async () => {
    const s = juntar(SESION_CAJERA, aparatoA());
    const suc = await api('/api/auth/sucursales', { cookie: s });
    assert.strictEqual(suc.body.puedeCambiar, false);
    const cambio = await api('/api/auth/cambiar-sucursal', { cookie: s, method: 'POST', body: { negocioId: B } });
    assert.deepStrictEqual([cambio.status, cambio.body.code], [403, 'APARATO_NO_CAMBIA']);
    // Un superadmin con una sesión con aparato (forzada: por PIN no entra).
    const superConApa = juntar(sesion(SUPER, A, 'staff', { apa: APARATO_A }), aparatoA());
    for (const ruta of ['/api/superadmin/dashboard', '/api/superadmin-2fa/estado']) {
      const r = await api(ruta, { cookie: superConApa });
      assert.strictEqual(r.status, 403, `${ruta} → ${r.status}`);
      assert.match(r.body.error, /sesión operativa/, `${ruta}: ${r.body.error}`);
    }
    const ws = await intentarWS(superConApa, '/ws/superadmin');
    assert.deepStrictEqual([ws.abierto, ws.status], [false, 403]);
  });

  await t('C', 'si la persona deja de ser staff, su sesión con PIN se cae', async () => {
    const enc = juntar(await sesionConPin(ENCARGADO, '5678'), aparatoA());
    await pool.query(`UPDATE usuario_negocios SET rol = 'admin' WHERE usuario_id = $1 AND negocio_id = $2`, [ENCARGADO, A]);
    try {
      const r = await api('/api/auth/me', { cookie: enc });
      assert.deepStrictEqual([r.status, r.body.code], [401, 'APARATO_NO_VIGENTE'], 'un administrador siguió con su sesión de PIN');
      assert.strictEqual((await api('/api/admin/usuarios', { cookie: enc })).status, 401);
    } finally {
      await pool.query(`UPDATE usuario_negocios SET rol = 'staff' WHERE usuario_id = $1 AND negocio_id = $2`, [ENCARGADO, A]);
    }
  });

  // ── D. Acceso al panel y PIN de entrada ──
  let SESION_NUEVA = null;
  await t('D', 'dar acceso al panel: el mesero pasa a la caja con su mismo PIN y sale de la estación', async () => {
    const estacion = async () => (await api(`/api/auth/mesero/opciones?negocio=${SLUGS[0]}`, { cookie: null })).body.meseros.map(m => m.nombre);
    assert.ok((await estacion()).includes('Nora Nueva'));
    const est = sesion(NUEVA, A, 'mesero', { est: true });
    assert.strictEqual((await api('/api/restaurante/meseros', { cookie: est })).status, 200);
    const ruta = `/api/admin/usuarios/${NUEVA}/acceso-panel`;
    assert.ok(pidePermiso(await api(ruta, { cookie: C.encargado, method: 'PUT', body: { acceso: true } })), 'el Encargado dio acceso al panel');
    assert.strictEqual((await api(ruta, { cookie: C.adminB, method: 'PUT', body: { acceso: true } })).status, 404, 'otra sucursal dio acceso');
    assert.strictEqual((await api(ruta, { method: 'PUT', body: { acceso: 'si' } })).status, 400);
    const r = await api(ruta, { method: 'PUT', body: { acceso: true } });
    assert.deepStrictEqual([r.status, r.body.rol], [200, 'staff'], JSON.stringify(r.body));
    const { rows: [m] } = await pool.query('SELECT rol FROM usuario_negocios WHERE usuario_id = $1 AND negocio_id = $2', [NUEVA, A]);
    assert.strictEqual(m.rol, 'staff');
    const { rows: aud } = await pool.query(`SELECT estado_anterior, estado_nuevo FROM auditoria_plataforma WHERE usuario_id = $1 AND accion = 'usuario_acceso_panel'`, [NUEVA]);
    assert.deepStrictEqual(aud.map(a => [a.estado_anterior.rol, a.estado_nuevo.rol]), [['mesero', 'staff']]);
    assert.ok(!(await estacion()).includes('Nora Nueva'), 'sigue en la estación de meseros');
    const despues = await api('/api/restaurante/meseros', { cookie: est });
    assert.deepStrictEqual([despues.status, despues.body.code], [403, 'MESERO_NO_VIGENTE'], 'su sesión de la estación siguió');
    const quien = await api('/api/auth/aparato', { cookie: aparatoA() });
    assert.ok(quien.body.personas.some(p => p.nombre === 'Nora Nueva'), 'no sale en «¿Quién eres?»');
    SESION_NUEVA = juntar(await sesionConPin(NUEVA, '2468'), aparatoA());
    const me = await api('/api/auth/me', { cookie: SESION_NUEVA });
    assert.deepStrictEqual([me.body.rol, me.body.perfil], ['staff', 'cajera']);
    // Sigue firmando la bitácora con su PIN.
    assert.strictEqual((await verificarPersonaCobro(A, NUEVA, '2468', 'prueba-entrar-pin')).id, NUEVA);
    assert.strictEqual((await api(ruta, { method: 'PUT', body: { acceso: true } })).body.sinCambio, true);
  });

  await t('D', 'reglas: el administrador no se toca, una cuenta con correo no se degrada, sin PIN no hay acceso', async () => {
    const put = (id, acceso) => api(`/api/admin/usuarios/${id}/acceso-panel`, { method: 'PUT', body: { acceso } });
    for (const [id, acceso, code] of [[ADMIN, true, 'NO_APLICA'], [ADMIN, false, 'NO_APLICA'], [ENCARGADO, false, 'NO_APLICA'], [MESERO_SIN_PIN, true, 'SIN_PIN']]) {
      const r = await put(id, acceso);
      assert.deepStrictEqual([r.status, r.body.code], [409, code], `${id} ${acceso}: ${JSON.stringify(r.body)}`);
    }
    assert.strictEqual((await put(DE_B, true)).status, 404);
    assert.strictEqual((await put('no-es-uuid', true)).status, 404);
    const { rows } = await pool.query(`SELECT usuario_id, rol FROM usuario_negocios WHERE usuario_id = ANY($1) ORDER BY rol`, [[ADMIN, ENCARGADO, MESERO_SIN_PIN]]);
    assert.deepStrictEqual(rows.map(r => r.rol), ['admin', 'mesero', 'staff'], 'cambió un rol que no debía');
  });

  await t('D', 'quitar acceso: vuelve a «Mesero o cajera» y su sesión del panel se cae (HTTP y WebSocket)', async () => {
    assert.strictEqual((await api('/api/auth/me', { cookie: SESION_NUEVA })).status, 200);
    const ws = await intentarWS(SESION_NUEVA);
    assert.strictEqual(ws.abierto, true);
    const cerrado = new Promise((resolve) => ws.ws.on('close', (code) => resolve(code)));
    const r = await api(`/api/admin/usuarios/${NUEVA}/acceso-panel`, { method: 'PUT', body: { acceso: false } });
    assert.deepStrictEqual([r.status, r.body.rol], [200, 'mesero']);
    assert.strictEqual(await Promise.race([cerrado, esperar(5000).then(() => 'abierto')]), 1008, 'su WebSocket siguió');
    assert.strictEqual((await api('/api/auth/me', { cookie: SESION_NUEVA })).status, 403, 'siguió en el panel');
    const est = await api(`/api/auth/mesero/opciones?negocio=${SLUGS[0]}`, { cookie: null });
    assert.ok(est.body.meseros.some(m => m.nombre === 'Nora Nueva'), 'no regresó a la estación');
  });

  await t('D', 'PIN de entrada: validado, solo staff o mesero del negocio, y cambiarlo cierra sus sesiones', async () => {
    const put = (id, pin, cookie = C.admin) => api(`/api/admin/usuarios/${id}/pin`, { cookie, method: 'PUT', body: { pin } });
    for (const pin of ['12', '1234567', 'abcd', 1234, '']) {
      const r = await put(CAJERA, pin);
      assert.deepStrictEqual([r.status, r.body.code], [400, 'PIN_INVALIDO'], `${JSON.stringify(pin)} → ${r.status}`);
    }
    assert.deepStrictEqual([(await put(ADMIN, '2580')).status], [409]);
    assert.strictEqual((await put(DE_B, '2580')).status, 404);
    assert.ok(pidePermiso(await put(CAJERA, '2580', C.encargado)), 'el Encargado cambió un PIN');
    const abierta = juntar(await sesionConPin(CAJERA, '4321'), aparatoA());
    const ws = await intentarWS(abierta);
    assert.strictEqual(ws.abierto, true);
    const cerrado = new Promise((resolve) => ws.ws.on('close', (code) => resolve(code)));
    await esperar(5); // sesiones_invalidas_antes se compara con iat (ms)
    assert.strictEqual((await put(CAJERA, '8642')).status, 200);
    assert.strictEqual(await Promise.race([cerrado, esperar(5000).then(() => 'abierto')]), 1008, 'su WebSocket siguió con el PIN viejo');
    const me = await api('/api/auth/me', { cookie: abierta });
    assert.deepStrictEqual([me.status, me.body.code], [401, 'SESION_REVOCADA'], 'la sesión con el PIN viejo siguió');
    assert.strictEqual((await entrar(CAJERA, '4321')).status, 401, 'el PIN viejo sigue sirviendo');
    assert.strictEqual((await entrar(CAJERA, '8642')).status, 200, 'el PIN nuevo no sirve');
    const { rows: aud } = await pool.query(`SELECT estado_nuevo::text AS t FROM auditoria_plataforma WHERE usuario_id = $1 AND accion = 'usuario_pin_cambiado'`, [CAJERA]);
    assert.strictEqual(aud.length, 1);
    assert.ok(!aud[0].t.includes('8642'), 'el PIN quedó en la auditoría');
    // A un mesero también (para la estación).
    assert.strictEqual((await put(MESERO, '7531')).status, 200);
    await esperar(5);
    assert.strictEqual((await put(CAJERA, '4321')).status, 200);
    await limpiarIntentos();
  });

  await t('D', 'la lista de usuarios dice quién tiene PIN, sin hashes', async () => {
    const r = await api('/api/admin/usuarios');
    assert.strictEqual(r.status, 200);
    const por = Object.fromEntries(r.body.map(u => [u.id, u]));
    assert.strictEqual(por[CAJERA].tiene_pin, true);
    assert.strictEqual(por[SIN_PIN].tiene_pin, false);
    assert.ok(!JSON.stringify(r.body).includes('pin_hash'), 'la lista trae hashes');
  });

  // ── E. Navegador ──
  const puppeteer = (await import('puppeteer')).default;
  navegador = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const ERRORES = [];
  async function pagina({ sesionCookie = null, llave = null } = {}) {
    const ctx = await navegador.createBrowserContext();
    const page = await ctx.newPage();
    await page.setViewport({ width: 1280, height: 900 });
    const galletas = [];
    if (sesionCookie) galletas.push({ name: 'xabor_sesion', value: sesionCookie.slice('xabor_sesion='.length), url: base, httpOnly: true });
    if (llave) galletas.push({ name: 'xabor_aparato', value: llave, url: base, httpOnly: true, sameSite: 'Strict' });
    if (galletas.length) await page.setCookie(...galletas);
    page.on('dialog', d => d.accept().catch(() => {}));
    page.on('pageerror', e => { if (/entrar-con-pin|XaborEntrarConPin|ep-/.test(String(e.stack || e.message))) ERRORES.push(String(e.message || e)); });
    return page;
  }
  const quienSoy = (page) => page.evaluate(async () => (await (await fetch('/api/auth/me', { credentials: 'same-origin' })).json()).usuarioId || null);
  const tocar = (page, sel, texto) => page.evaluate((s, x) => {
    const b = [...document.querySelectorAll(s)].find(e => e.textContent.trim() === x);
    if (!b) throw new Error(`no hay «${x}» en ${s}`);
    b.click();
  }, sel, texto);

  await t('E', 'sin aparato, /login pide correo y no enseña nombres', async () => {
    const page = await pagina();
    await page.goto(base + '/login-negocio.html', { waitUntil: 'networkidle0' });
    const estado = await page.evaluate(() => ({
      login: !document.getElementById('paso-login').classList.contains('hidden'),
      pin: !document.getElementById('paso-pin').classList.contains('hidden'),
      conPin: !document.getElementById('btn-con-pin').classList.contains('hidden'),
      nombres: document.body.innerText.includes('Carla'),
    }));
    assert.deepStrictEqual(estado, { login: true, pin: false, conPin: false, nombres: false });
    await page.browserContext().close();
  });

  await t('E', 'en el aparato, /login dice «¿Quién eres?» y el teclado entra al panel', async () => {
    const page = await pagina({ llave: LLAVE_A });
    await page.goto(base + '/login-negocio.html', { waitUntil: 'networkidle0' });
    await page.waitForSelector('#paso-pin:not(.hidden) .ep-persona', { timeout: 10000 });
    const nombres = await page.$$eval('.ep-persona', bs => bs.map(b => b.textContent.trim()));
    assert.deepStrictEqual(nombres, ['Beto Bloqueo', 'Carla Caja', 'Elena Encargada']);
    assert.strictEqual(await page.$eval('#paso-login', e => e.classList.contains('hidden')), true, 'el formulario de correo sigue a la vista');
    await tocar(page, '.ep-persona', 'Carla Caja');
    await page.waitForSelector('.ep-pin', { timeout: 5000 });
    // Un PIN equivocado no navega y avisa.
    for (const d of '0000') await tocar(page, '.ep-tecla', d);
    await tocar(page, '.ep-entrar', 'Entrar');
    await page.waitForFunction(() => document.querySelector('.ep-error')?.textContent.trim(), { timeout: 5000 });
    assert.match(await page.$eval('.ep-error', e => e.textContent), /Nombre o PIN incorrecto/);
    for (const d of '4321') await tocar(page, '.ep-tecla', d);
    await Promise.all([page.waitForNavigation({ timeout: 20000 }), tocar(page, '.ep-entrar', 'Entrar')]);
    assert.ok(new URL(page.url()).pathname === '/app', `fue a ${page.url()}`);
    await page.waitForFunction(() => { const b = document.getElementById('btn-cambiar-usuario'); return b && !b.hidden; }, { timeout: 20000 });
    assert.strictEqual(await quienSoy(page), CAJERA);
    await page.browserContext().close();
    await limpiarIntentos();
  });

  await t('E', '«Cambiar de usuario»: mientras se teclea sigue quien estaba; con el PIN bueno es la persona nueva', async () => {
    // Sesión fresca: cambiar el PIN (grupo D) cerró las de antes.
    const page = await pagina({ sesionCookie: await sesionConPin(CAJERA, '4321'), llave: LLAVE_A });
    await page.goto(base + '/app', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => { const b = document.getElementById('btn-cambiar-usuario'); return b && !b.hidden; }, { timeout: 20000 });
    assert.match(await page.$eval('#btn-cambiar-usuario', b => b.textContent), /Carla Caja · Cambiar de usuario/, 'la cabecera no dice quién está dentro');
    // Cancelar no cambia nada.
    await page.click('#btn-cambiar-usuario');
    await page.waitForSelector('.ep-velo .ep-persona', { timeout: 5000 });
    await tocar(page, '.ep-velo .ep-enlace', 'Cancelar: sigue quien estaba');
    assert.strictEqual(await page.$('.ep-velo'), null, 'el velo no se cerró');
    assert.strictEqual(await quienSoy(page), CAJERA);
    // Cambiar a Elena.
    await page.click('#btn-cambiar-usuario');
    await page.waitForSelector('.ep-velo .ep-persona', { timeout: 5000 });
    await tocar(page, '.ep-velo .ep-persona', 'Elena Encargada');
    await page.waitForSelector('.ep-velo .ep-pin', { timeout: 5000 });
    await page.type('.ep-velo .ep-pin', '56');
    assert.strictEqual(await quienSoy(page), CAJERA, 'la sesión de quien estaba se cerró mientras se tecleaba');
    await page.type('.ep-velo .ep-pin', '78');
    await Promise.all([page.waitForNavigation({ timeout: 20000 }), tocar(page, '.ep-velo .ep-entrar', 'Entrar')]);
    assert.strictEqual(await quienSoy(page), ENCARGADO);
    await page.browserContext().close();
    await limpiarIntentos();
  });

  await t('E', 'Configuración › Usuarios: aparatos y botones por persona', async () => {
    const conAparato = await pagina({ sesionCookie: C.admin, llave: LLAVE_A });
    await conAparato.goto(base + '/app', { waitUntil: 'domcontentloaded' });
    await conAparato.waitForFunction(() => typeof cargarUsuarios === 'function' && typeof mostrarTab === 'function', { timeout: 20000 });
    await conAparato.evaluate(() => mostrarTab('usuarios'));
    await conAparato.waitForFunction(() => /Este aparato está dado de alta como «Caja principal»/.test(document.getElementById('usr-aparatos')?.innerText || ''), { timeout: 10000 });
    await conAparato.waitForFunction(() => /Mateo Mesero/.test(document.getElementById('usr-lista').innerText), { timeout: 10000 });
    const filas = await conAparato.evaluate(() => Object.fromEntries([...document.querySelectorAll('#usr-lista > div')].map(d => [
      (d.firstElementChild?.firstElementChild?.textContent || '').trim().split(/\s+\(/)[0], [...d.querySelectorAll('button')].map(b => b.textContent.trim())])));
    for (const n of ['Mateo Mesero', 'Carla Caja', 'Elena Encargada', 'Sergio Sin Pin', 'Admin Pin']) assert.ok(filas[n], `no encontré la fila de ${n}: ${Object.keys(filas)}`);
    assert.ok(filas['Mateo Mesero'].includes('Dar acceso al panel') && filas['Mateo Mesero'].includes('Cambiar PIN de entrada'), `mesero: ${filas['Mateo Mesero']}`);
    assert.ok(filas['Carla Caja'].includes('Quitar acceso al panel'), `cajera: ${filas['Carla Caja']}`);
    assert.ok(!filas['Elena Encargada'].includes('Quitar acceso al panel'), 'una cuenta con correo ofrece quitar acceso');
    assert.ok(filas['Sergio Sin Pin'].includes('Poner PIN de entrada'), `sin PIN: ${filas['Sergio Sin Pin']}`);
    assert.ok(!filas['Admin Pin'].some(b => /PIN de entrada|acceso al panel/.test(b)), `admin: ${filas['Admin Pin']}`);
    const texto = await conAparato.$eval('#usr-lista', e => e.innerText);
    assert.ok(!/(^|\n)\s*·\s*Operador/.test(texto), 'una fila sin correo empieza con « · Operador»');
    assert.strictEqual(await conAparato.$eval('#btn-cambiar-usuario', b => b.hidden), false, 'el administrador en la caja no ve «Cambiar de usuario»');
    await conAparato.browserContext().close();

    const sinAparato = await pagina({ sesionCookie: C.admin });
    await sinAparato.goto(base + '/app', { waitUntil: 'domcontentloaded' });
    await sinAparato.waitForFunction(() => typeof mostrarTab === 'function', { timeout: 20000 });
    await sinAparato.evaluate(() => mostrarTab('usuarios'));
    await sinAparato.waitForFunction(() => /Este aparato no está dado de alta/.test(document.getElementById('usr-aparatos')?.innerText || ''), { timeout: 10000 });
    assert.ok((await sinAparato.$$eval('#usr-aparatos button', bs => bs.map(b => b.textContent.trim()))).includes('Dar de alta este aparato'));
    await esperar(1500);
    assert.strictEqual(await sinAparato.$eval('#btn-cambiar-usuario', b => b.hidden), true, '«Cambiar de usuario» fuera de un aparato');
    await sinAparato.browserContext().close();
    assert.deepStrictEqual(ERRORES, [], 'errores de entrar-con-pin.js en el navegador');
  });
} finally {
  for (const ws of sockets) { try { ws.close(); } catch { /* ya cerrado */ } }
  if (navegador) await navegador.close().catch(() => {});
  srv.detener();
  await limpiarIntentos().catch(() => {});
  await limpiar().catch(e => console.log('limpieza:', e.message));
  await pool.end().catch(() => {});
}

console.log(`\n${pasadas} pasadas, ${fallidas} fallidas`);
if (fallos.length) { console.log('FALLOS:'); fallos.forEach(f => console.log(' - ' + f)); }
process.exit(fallidas ? 1 : 0);
