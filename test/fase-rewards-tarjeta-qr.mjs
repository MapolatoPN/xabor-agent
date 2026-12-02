// Tarjeta de Rewards con QR — Fase 1 de la tarjeta digital (1-dic-2026).
//
// Lo que esta suite sostiene:
//
//   COD   El código: XR + 10 Crockford, tolerante a minúsculas, espacios,
//         guiones y O/I/L; nada más es un código («Ana», un teléfono).
//   MIG   La 179 es aditiva, va al final del runner y su reversa no borra
//         tarjetas emitidas.
//   OFF   Apagada por omisión: sin rewards_tarjeta_qr_v1 no se emite, la
//         página no abre y la caja no reconoce códigos (ni cae a la búsqueda
//         por nombre).
//   TND   Mi cuenta: solo la persona inscrita, para sí misma; idempotente.
//   PUB   Página pública: nombre de pila, saldo, nivel y QR; nunca el
//         teléfono; sin caché ni Referer; logo y color filtrados.
//   CAJA  La búsqueda de la caja resuelve el código a su persona inscrita,
//         solo dentro del negocio; el personal no emite tarjetas.
//   REE   Reemitir da de baja la anterior (página y caja) sin tocar puntos.
//   CONC  Emisiones simultáneas dan una sola tarjeta y ninguna falla.
//   EST   Pausa, interno o módulo suspendido: la tarjeta deja de abrir.
//   PAN   El panel: un Enter con código asigna a la persona de la tarjeta y
//         nunca al primer resultado viejo; sin código, todo igual que antes.
//   HTML  La página escapa todo lo que pinta.
//
// Negocios: A (del seed) para las rutas del panel y la caja; T, propio de la
// suite, con tienda publicada y cuentas de cliente.
import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import vm from 'vm';
import assert from 'assert';
import { arrancarServidor } from './lib-servidor.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const RAIZ = join(__dirname, '..');
const SEED = JSON.parse(readFileSync(join(__dirname, '.datos-prueba.json'), 'utf8'));
const PUERTO = process.env.TEST_PORT_RWTQ || '4761';

const { pool } = await import('../src/services/database.js');
const { crearTokenSesion } = await import('../src/services/session.js');
const tq = await import('../src/services/rewardsTarjeta.js');
const { generarMatrizQr } = await import('../src/services/autofacturaQr.js');

let pasadas = 0, fallidas = 0;
const fallos = [];
async function t(cat, nombre, fn) {
  try { await fn(); console.log(`  OK  [${cat}] ${nombre}`); pasadas++; }
  catch (e) { console.log(`FALLO [${cat}] ${nombre}: ${e.message}`); fallidas++; fallos.push(`[${cat}] ${nombre}: ${e.message}`); }
}
const leer = (...p) => readFileSync(join(RAIZ, ...p), 'utf8');

const NEG_A = SEED.negocioA;
const sesion = (usuarioId, rol) => `xabor_sesion=${encodeURIComponent(crearTokenSesion({ usuarioId, negocioId: NEG_A, rol }))}`;
const ADMIN_A = sesion(SEED.adminNegocioAUsuarioId, 'admin');
const STAFF_A = sesion(SEED.staffNegocioAUsuarioId, 'staff');
const suf = Date.now().toString().slice(-6);
const tel = (n) => `67${suf}${String(n).padStart(2, '0')}`;
const SLUG_T = `rw-tq-${suf}`;
let NEG_T = null;
const TELS = [];
const usar = (n) => { const x = tel(n); TELS.push(x); return x; };
const T_INS = usar(1), T_NO = usar(2), A_INS = usar(3), A_CONC = usar(4);
const RE_RUTA = /^\/tarjeta\/XR[0-9A-HJKMNP-TV-Z]{10}$/;

let base;
async function pedir(ruta, { method = 'GET', body, cookie } = {}) {
  const r = await fetch(`${base}${ruta}`, {
    method, headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const set = r.headers.get('set-cookie') || '';
  const texto = await r.text();
  let json = {};
  try { json = JSON.parse(texto); } catch { /* HTML */ }
  return { status: r.status, body: json, texto, set, headers: r.headers };
}
async function entrarTienda(slug, telefono, nombre) {
  const otp = await pedir(`/api/tienda/${slug}/cuenta/otp`, { method: 'POST', body: { telefono } });
  assert.strictEqual(otp.status, 200, `OTP: ${JSON.stringify(otp.body)}`);
  const v = await pedir(`/api/tienda/${slug}/cuenta/otp/verificar`, { method: 'POST', body: { telefono, codigo: otp.body.codigoDev, nombre } });
  assert.strictEqual(v.status, 200, `verificar: ${JSON.stringify(v.body)}`);
  const m = /xabor_cliente=([^;]*)/.exec(v.set);
  assert.ok(m && m[1], 'no quedó cookie de cliente');
  return `xabor_cliente=${m[1]}`;
}

// ── Fixtures ────────────────────────────────────────────────────────────
async function fijarModulo(negocioId, modulo, estado = 'activo') {
  await pool.query(`INSERT INTO negocio_modulos (negocio_id, modulo, estado) VALUES ($1,$2,$3)
    ON CONFLICT (negocio_id, modulo) DO UPDATE SET estado = $3`, [negocioId, modulo, estado]);
}
async function fijarRewards(negocioId, activo = true) {
  await pool.query(
    `INSERT INTO rewards_config (tenant_id, activo, monto_por_punto, puntos_por_peso, canje_minimo,
       canal_mostrador, canal_whatsapp, canal_telefono, canal_rappi, canal_tienda, vigencia_dias, vigencia_desde)
     VALUES ($1,$2,10,0.5,100,TRUE,TRUE,TRUE,FALSE,TRUE,NULL,NULL)
     ON CONFLICT (tenant_id) DO UPDATE SET activo=$2, monto_por_punto=10, puntos_por_peso=0.5, canje_minimo=100,
       canal_mostrador=TRUE, canal_tienda=TRUE`, [negocioId, activo]);
}
async function bandera(negocioId, encendida) {
  if (encendida) {
    await pool.query(`INSERT INTO configuracion (negocio_id, clave, valor) VALUES ($1,$2,'true')
      ON CONFLICT (negocio_id, clave) DO UPDATE SET valor = 'true'`, [negocioId, tq.CLAVE_TARJETA_QR]);
  } else {
    await pool.query('DELETE FROM configuracion WHERE negocio_id = $1 AND clave = $2', [negocioId, tq.CLAVE_TARJETA_QR]);
  }
}
async function cuenta(negocioId, telefono, puntos, { inscrita = false, nombre = null } = {}) {
  await pool.query(`INSERT INTO clientes (telefono, nombre) VALUES ($1,$2) ON CONFLICT (telefono) DO NOTHING`, [telefono, nombre]);
  const { rows: [a] } = await pool.query(
    `INSERT INTO rewards_accounts (telefono, tenant_id, nombre, puntos_balance, puntos_acumulados_total,
       inscrito_at, inscripcion_origen, inscrito_por)
     VALUES ($1,$2,$3,$4,$4, CASE WHEN $5 THEN NOW() END, CASE WHEN $5 THEN 'caja' END, CASE WHEN $5 THEN 'suite' END)
     RETURNING *`, [telefono, negocioId, nombre, puntos, inscrita]);
  return a;
}
const tarjetasDe = async (negocioId, telefono) => (await pool.query(
  'SELECT * FROM rewards_tarjetas WHERE negocio_id = $1 AND telefono = $2 ORDER BY id', [negocioId, telefono])).rows;
const buscar = (q, cookie = STAFF_A) => pedir(`/api/rewards/clientes/buscar?q=${encodeURIComponent(q)}`, { cookie });

async function limpiar() {
  for (const n of [NEG_A, NEG_T].filter(Boolean)) {
    await pool.query('DELETE FROM rewards_tarjetas WHERE negocio_id = $1 AND telefono = ANY($2)', [n, TELS]).catch(() => {});
    await pool.query('DELETE FROM rewards_accounts WHERE tenant_id = $1 AND telefono = ANY($2)', [n, TELS]).catch(() => {});
    await pool.query('DELETE FROM clientes_negocio WHERE negocio_id = $1 AND telefono = ANY($2)', [n, TELS]).catch(() => {});
    await pool.query('DELETE FROM cliente_sesiones WHERE negocio_id = $1', [n]).catch(() => {});
  }
  await pool.query('DELETE FROM cliente_otp WHERE telefono = ANY($1)', [TELS]).catch(() => {});
  await pool.query('DELETE FROM clientes WHERE telefono = ANY($1)', [TELS]).catch(() => {});
}
async function borrarNegocio(id) {
  if (!id) return;
  await pool.query('DELETE FROM rewards_tarjetas WHERE negocio_id = $1', [id]).catch(() => {});
  await pool.query('DELETE FROM rewards_config WHERE tenant_id = $1', [id]).catch(() => {});
  for (const tb of ['cliente_consentimientos', 'cliente_direcciones', 'cliente_sesiones', 'tienda_config', 'negocio_modulos', 'configuracion', 'clientes_negocio']) {
    await pool.query(`DELETE FROM ${tb} WHERE negocio_id = $1`, [id]).catch(() => {});
  }
  await pool.query('DELETE FROM negocios WHERE id = $1', [id]).catch(e => console.log(`  (el negocio de prueba ${id} quedó: ${e.message})`));
}

// ── Panel en un sandbox: las funciones reales de index.html con un DOM falso ──
function sandboxCaja({ respuesta }) {
  const html = leer('panel', 'index.html');
  const ini = html.indexOf('function rwCodigoTarjetaEn');
  const fin = html.indexOf('// ─── Helper de nivel');
  assert.ok(ini > 0 && fin > ini, 'no encontré el bloque de la caja en index.html');
  const el = {
    'rw-pos-input': { value: '' },
    'rw-pos-resultados': { innerHTML: '', get firstElementChild() {
      return this.innerHTML ? { click: () => log.clics.push(this.innerHTML) } : null;
    } },
  };
  const log = { asignados: [], clics: [], fetches: [], timers: new Map() };
  let nTimer = 0;
  const ctx = {
    document: { getElementById: (id) => el[id] || null },
    rwPosBuscTimer: null, rwClienteAsignado: null,
    jsArg: (v) => JSON.stringify(v), esc: (s) => String(s),
    setTimeout: (fn) => { const id = ++nTimer; log.timers.set(id, fn); return id; },
    clearTimeout: (id) => { log.timers.delete(id); },
    apiFetch: async (url) => { log.fetches.push(url); return { ok: true, json: async () => respuesta(url) }; },
    rwPosAsignar: (telefono, nombre, puntos) => { log.asignados.push({ telefono, nombre, puntos }); ctx.rwClienteAsignado = { telefono }; },
  };
  vm.createContext(ctx);
  vm.runInContext(`${html.slice(ini, fin)}\nthis.rwCodigoTarjetaEn = rwCodigoTarjetaEn; this.rwPosBuscar = rwPosBuscar; this.rwPosSelPrimero = rwPosSelPrimero;`, ctx);
  // El lector de QR: una tecla a la vez sobre lo que ya hay, y Enter al final.
  const escanear = (texto) => { for (const ch of texto) { el['rw-pos-input'].value += ch; ctx.rwPosBuscar(el['rw-pos-input'].value); } };
  return { ctx, el, log, escanear };
}
const tic = () => new Promise(r => setImmediate(r));

let servidor = null;
let rwConfigA = null, moduloA = null;
try {
  // ════════════ COD / MIG / PAN / HTML: sin servidor ════════════
  await t('COD', 'normaliza lo que teclea un lector o una persona, y nada más', () => {
    const c = 'XR7K2M9QP4ZA';
    assert.strictEqual(tq.normalizarCodigoTarjeta(c), c);
    assert.strictEqual(tq.normalizarCodigoTarjeta('xr7k2m9qp4za'), c, 'Bloq Mayús');
    assert.strictEqual(tq.normalizarCodigoTarjeta('XR7K 2M9Q P4ZA'), c, 'agrupado como en la página');
    assert.strictEqual(tq.normalizarCodigoTarjeta(' XR-7K2M-9QP4-ZA '), c, 'guiones');
    assert.strictEqual(tq.normalizarCodigoTarjeta('XRO1IL23456A'), 'XR011123456A', 'O→0, I/L→1');
    for (const malo of ['', null, 'Ana', '8781234567', 'XR7K2M9QP4Z', 'XR7K2M9QP4ZAB', 'XR7K2M9QP4ZU', 'YR7K2M9QP4ZA',
      'https://xabor.mx/tarjeta/XR7K2M9QP4ZA', 'XR7K2M9QP4Z!']) {
      assert.strictEqual(tq.normalizarCodigoTarjeta(malo), null, `«${malo}» no es un código`);
    }
  });

  await t('COD', 'los códigos generados cumplen el formato y no se repiten', () => {
    const vistos = new Set();
    for (let i = 0; i < 2000; i++) {
      const c = tq.generarCodigoTarjeta();
      assert.ok(/^XR[0-9A-HJKMNP-TV-Z]{10}$/.test(c), `formato: ${c}`);
      assert.strictEqual(tq.normalizarCodigoTarjeta(c), c);
      vistos.add(c);
    }
    assert.strictEqual(vistos.size, 2000, 'se repitió un código en 2000');
  });

  await t('MIG', 'la 179 es aditiva, va al final del runner y su reversa protege lo emitido', () => {
    const runner = leer('scripts', 'predeploy-run-032-033.mjs');
    const i179 = runner.indexOf("'179-rewards-tarjetas'");
    assert.ok(i179 > runner.indexOf("'178-personal-incapacidades'"), 'la 179 va después de la 178');
    assert.strictEqual(runner.split("'179-rewards-tarjetas'").length - 1, 1, 'la 179 aparece dos veces');
    // Que el runner termine en la última migración lo vigila la suite de la
    // más reciente (la 180 de Google Wallet va después de esta).
    // La llave foránea dice «ON DELETE CASCADE»: eso no borra nada al migrar.
    const sql = leer('migrations', '179_rewards_tarjetas.sql').replace(/--[^\n]*/g, '').replace(/ON DELETE CASCADE/g, '');
    assert.ok(!/\b(DROP|DELETE|TRUNCATE|UPDATE|ALTER)\b/i.test(sql), 'la 179 no es aditiva');
    assert.ok(/CREATE UNIQUE INDEX IF NOT EXISTS rewards_tarjetas_vigente[\s\S]*WHERE revocada_at IS NULL/.test(sql), 'falta la única vigente por persona');
    const down = leer('migrations', '179_rewards_tarjetas_down.sql');
    assert.ok(/EXISTS \(SELECT 1 FROM rewards_tarjetas\)[\s\S]*RAISE EXCEPTION/.test(down), 'la reversa borraría tarjetas emitidas');
  });

  await t('PAN', 'caja: con resultados viejos en pantalla, escanear y Enter asigna a la persona de la tarjeta', async () => {
    const codigo = 'XR7K2M9QP4ZA';
    const s = sandboxCaja({ respuesta: (url) => url.includes(codigo)
      ? [{ telefono: '6700000001', nombre: 'De la tarjeta', puntos_balance: 120, puntos_acumulados_total: 300, por_tarjeta: true }] : [] });
    s.el['rw-pos-input'].value = 'ana';
    s.el['rw-pos-resultados'].innerHTML = '<div onclick="VIEJO">Ana Vieja</div>';
    s.escanear(codigo.toLowerCase());
    assert.strictEqual(s.el['rw-pos-resultados'].innerHTML, '', 'los resultados viejos siguen en pantalla tras escanear');
    s.ctx.rwPosSelPrimero();
    await tic(); await tic();
    assert.deepStrictEqual(s.log.clics, [], `el Enter eligió un resultado de antes: ${s.log.clics}`);
    assert.strictEqual(s.log.asignados.length, 1, 'no asignó a nadie');
    assert.strictEqual(s.log.asignados[0].telefono, '6700000001');
    assert.ok(s.log.fetches.at(-1).endsWith(`q=${codigo}`), `buscó otra cosa: ${s.log.fetches.at(-1)}`);
    assert.strictEqual(s.log.timers.size, 0, 'quedó una búsqueda pendiente que pintaría resultados tarde');
  });

  await t('PAN', 'caja: una tarjeta que el servidor no reconoce no asigna a nadie y lo dice', async () => {
    const s = sandboxCaja({ respuesta: () => [] });
    s.escanear('XR7K2M9QP4ZB');
    s.ctx.rwPosSelPrimero();
    await tic(); await tic();
    assert.strictEqual(s.log.asignados.length, 0);
    assert.ok(s.el['rw-pos-resultados'].innerHTML.includes('Tarjeta no válida'), s.el['rw-pos-resultados'].innerHTML);
  });

  await t('PAN', 'caja: sin código, el Enter sigue eligiendo el primer resultado (igual que antes)', async () => {
    const s = sandboxCaja({ respuesta: () => [] });
    s.el['rw-pos-input'].value = 'Ana';
    s.el['rw-pos-resultados'].innerHTML = '<div>Ana</div>';
    s.ctx.rwPosSelPrimero();
    assert.strictEqual(s.log.clics.length, 1);
    assert.strictEqual(s.log.fetches.length, 0);
    assert.strictEqual(s.ctx.rwCodigoTarjetaEn('Ana'), null);
    assert.strictEqual(s.ctx.rwCodigoTarjetaEn('8781234567'), null);
  });

  await t('PAN', 'perfil y tienda: el bloque de la tarjeta solo para admin e inscritos; la tienda solo con disponible', () => {
    const html = leer('panel', 'index.html');
    assert.ok(html.includes(`\${ROL==='admin' && p.inscrito_at ? '<div id="rw-perfil-tarjeta"></div>' : ''}`), 'el bloque del perfil no está protegido');
    const tienda = leer('panel', 'tienda.html');
    const i = tienda.indexOf('if (w.tarjeta?.disponible)');
    assert.ok(i > 0 && tienda.indexOf('abrirMiTarjeta()', i) > i && tienda.indexOf('abrirMiTarjeta()', i) < i + 300, 'el botón no depende de disponible');
    assert.ok(tienda.includes("/^\\/tarjeta\\/XR[0-9A-Z]{10}$/.test(r.ruta)"), 'la tienda navega a una ruta sin validar');
  });

  async function correrPagina(respuesta, status = 200, codigo = 'XR7K2M9QP4ZA') {
    const html = leer('panel', 'tarjeta.html');
    const js = html.slice(html.indexOf('<script>') + 8, html.lastIndexOf('</script>'));
    const app = { innerHTML: '' };
    const ctx = {
      // Solo #app existe: el botón de Google Wallet (Fase 2) no sale sin `wallet`.
      document: { getElementById: (id) => (id === 'app' ? app : null), querySelector: () => null, documentElement: { style: { setProperty() {} } }, title: '' },
      location: { pathname: `/tarjeta/${codigo}` },
      fetch: async () => ({ ok: status === 200, status, json: async () => respuesta }),
      Number, String, Math,
    };
    vm.createContext(ctx);
    vm.runInContext(js, ctx);
    for (let i = 0; i < 5; i++) await tic();
    return app.innerHTML;
  }

  await t('HTML', 'la página escapa nombre, negocio, programa y logo', async () => {
    const malo = '<img src=x onerror=alert(1)>';
    const out = await correrPagina({
      negocio: { nombre: malo, color: '#123abc', logo: '/logo.png" onerror="alert(1)' }, programa: malo, nombre: malo, pausado: false,
      codigo: 'XR7K2M9QP4ZA', puntos: 250, nivel: { nombre: 'Bronze', emoji: '🥉', siguiente: 'Silver', falta: 250 },
      canjeMinimo: 100, valorPunto: 0.5, qr: generarMatrizQr('XR7K2M9QP4ZA'),
    });
    assert.ok(!out.includes('<img src=x'), 'se pintó HTML del dato');
    assert.ok(!out.includes('" onerror="'), 'el logo rompió el atributo');
    assert.ok(out.includes('&lt;img src=x'), 'no se ve el texto escapado');
    assert.ok(out.includes('<svg') && out.includes('XR7K 2M9Q P4ZA'), 'falta el QR o el código agrupado');
    assert.ok(out.includes('$50'), 'la regla de canje no se pintó');
  });

  await t('HTML', 'en pausa no hay QR ni saldo; un 404 dice que no existe', async () => {
    const pausa = await correrPagina({ negocio: { nombre: 'N' }, programa: 'P', nombre: 'Ana', pausado: true });
    assert.ok(pausa.includes('en pausa') && !pausa.includes('<svg'), pausa);
    const no = await correrPagina({ error: 'x' }, 404);
    assert.ok(no.includes('Tarjeta no encontrada'), no);
  });

  // ════════════ Con base y servidor ════════════
  const { rows: [na] } = await pool.query(
    `INSERT INTO negocios (nombre, slug) VALUES ($1, $2) RETURNING id::text AS id`, [`RW Tarjeta ${suf}`, `rw-tq-${suf}`]);
  NEG_T = na.id;
  await limpiar();
  // A es compartido con otras suites: se guarda su configuración y se devuelve.
  rwConfigA = (await pool.query('SELECT * FROM rewards_config WHERE tenant_id = $1', [NEG_A])).rows[0] || null;
  moduloA = (await pool.query(`SELECT estado FROM negocio_modulos WHERE negocio_id = $1 AND modulo = 'rewards'`, [NEG_A])).rows[0]?.estado || null;

  for (const n of [NEG_A, NEG_T]) { await fijarModulo(n, 'rewards'); await fijarRewards(n); await bandera(n, false); }
  for (const m of ['tienda_online', 'pos', 'menu']) await fijarModulo(NEG_T, m);
  await pool.query(
    `INSERT INTO tienda_config (negocio_id, estado, slug_publico, titular, modalidades, cuentas_clientes, color_primario, logo_url)
     VALUES ($1,'publicada',$2,'Taquería RWTQ',$3,TRUE,'#123abc','javascript:alert(1)')`,
    [NEG_T, SLUG_T, JSON.stringify(['recoger'])]);

  await cuenta(NEG_T, T_INS, 250, { inscrita: true, nombre: 'María José López' });
  await cuenta(NEG_T, T_NO, 40, { inscrita: false, nombre: 'Sin Inscribir' });
  await cuenta(NEG_A, A_INS, 120, { inscrita: true, nombre: 'Cliente Caja RWTQ' });
  await cuenta(NEG_A, A_CONC, 10, { inscrita: true, nombre: 'Concurrencia RWTQ' });

  servidor = await arrancarServidor({
    PORT: PUERTO, XABOR_OTP_DEV_EXPONER: 'true', XABOR_OTP_LIMITE_IP: '100000', XABOR_TARJETA_LIMITE_LECTURA: '100000',
  });
  base = `http://127.0.0.1:${PUERTO}`;

  const cookieIns = await entrarTienda(SLUG_T, T_INS, 'María José López');
  const cookieNo = await entrarTienda(SLUG_T, T_NO, 'Sin Inscribir');

  await t('OFF', 'apagada: ni tienda ni panel emiten, y lo emitido antes no abre ni se reconoce en caja', async () => {
    const g = await pedir(`/api/tienda/${SLUG_T}/cuenta/rewards`, { cookie: cookieIns });
    assert.strictEqual(g.status, 200);
    assert.strictEqual(g.body.activo, true);
    assert.deepStrictEqual(g.body.tarjeta, { disponible: false, ruta: null });
    const p = await pedir(`/api/tienda/${SLUG_T}/cuenta/rewards/tarjeta`, { method: 'POST', cookie: cookieIns });
    assert.strictEqual(p.status, 404, JSON.stringify(p.body));
    const pg = await pedir(`/api/rewards/cliente/${A_INS}/tarjeta`, { cookie: ADMIN_A });
    assert.deepStrictEqual(pg.body, { disponible: false, ruta: null });
    const pp = await pedir(`/api/rewards/cliente/${A_INS}/tarjeta`, { method: 'POST', cookie: ADMIN_A, body: {} });
    assert.strictEqual(pp.status, 404, JSON.stringify(pp.body));
    assert.strictEqual((await tarjetasDe(NEG_A, A_INS)).length, 0);
    // Una tarjeta que ya existía cuando se apagó.
    await pool.query(`INSERT INTO rewards_tarjetas (negocio_id, telefono, codigo, origen) VALUES ($1,$2,'XR00000000A1','panel')`, [NEG_A, A_INS]);
    try {
      assert.strictEqual((await pedir('/api/tarjeta/XR00000000A1')).status, 404);
      const b = await buscar('XR00000000A1');
      assert.strictEqual(b.status, 200);
      assert.deepStrictEqual(b.body, [], 'apagada, la caja reconoció el código o cayó a la búsqueda por nombre');
    } finally { await pool.query(`DELETE FROM rewards_tarjetas WHERE codigo = 'XR00000000A1'`); }
  });

  await bandera(NEG_T, true);
  await bandera(NEG_A, true);
  let CODIGO_T = null;

  await t('TND', 'Mi cuenta: la persona inscrita obtiene su tarjeta, siempre la misma', async () => {
    const g = await pedir(`/api/tienda/${SLUG_T}/cuenta/rewards`, { cookie: cookieIns });
    assert.deepStrictEqual(g.body.tarjeta, { disponible: true, ruta: null });
    const p1 = await pedir(`/api/tienda/${SLUG_T}/cuenta/rewards/tarjeta`, { method: 'POST', cookie: cookieIns, body: { telefono: A_INS } });
    assert.strictEqual(p1.status, 200, JSON.stringify(p1.body));
    assert.ok(RE_RUTA.test(p1.body.ruta), p1.body.ruta);
    const p2 = await pedir(`/api/tienda/${SLUG_T}/cuenta/rewards/tarjeta`, { method: 'POST', cookie: cookieIns });
    assert.strictEqual(p2.body.ruta, p1.body.ruta, 'el segundo clic creó otra tarjeta');
    const filas = await tarjetasDe(NEG_T, T_INS);
    assert.strictEqual(filas.length, 1);
    assert.strictEqual(filas[0].origen, 'tienda');
    assert.ok(/^cliente:/.test(filas[0].creada_por), filas[0].creada_por);
    assert.strictEqual((await tarjetasDe(NEG_T, A_INS)).length, 0, 'tomó el teléfono del cuerpo');
    CODIGO_T = filas[0].codigo;
    const g2 = await pedir(`/api/tienda/${SLUG_T}/cuenta/rewards`, { cookie: cookieIns });
    assert.strictEqual(g2.body.tarjeta.ruta, p1.body.ruta);
  });

  await t('TND', 'Mi cuenta: sin inscribir no hay tarjeta', async () => {
    const g = await pedir(`/api/tienda/${SLUG_T}/cuenta/rewards`, { cookie: cookieNo });
    assert.strictEqual(g.body.tarjeta?.disponible, false);
    const p = await pedir(`/api/tienda/${SLUG_T}/cuenta/rewards/tarjeta`, { method: 'POST', cookie: cookieNo });
    assert.strictEqual(p.status, 409, JSON.stringify(p.body));
    assert.strictEqual((await tarjetasDe(NEG_T, T_NO)).length, 0);
  });

  await t('PUB', 'página pública: nombre de pila, saldo, nivel y QR; nunca el teléfono; sin caché ni Referer', async () => {
    const r = await pedir(`/api/tarjeta/${CODIGO_T}`);
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.strictEqual(r.body.negocio.nombre, 'Taquería RWTQ');
    assert.strictEqual(r.body.negocio.color, '#123abc');
    assert.strictEqual(r.body.negocio.logo, null, 'pasó un logo javascript:');
    assert.strictEqual(r.body.nombre, 'María');
    assert.strictEqual(r.body.puntos, 250);
    assert.strictEqual(r.body.nivel.nombre, 'Bronze');
    assert.strictEqual(r.body.codigo, CODIGO_T);
    assert.deepStrictEqual(r.body.qr, generarMatrizQr(CODIGO_T, { nivel: 'M' }));
    assert.ok(!r.texto.includes(T_INS) && !r.texto.includes(T_INS.slice(-7)), 'la respuesta trae el teléfono');
    assert.strictEqual(r.headers.get('cache-control'), 'no-store');
    assert.strictEqual(r.headers.get('referrer-policy'), 'no-referrer');
    assert.ok(/noindex/.test(r.headers.get('x-robots-tag') || ''));
    const chica = await pedir(`/api/tarjeta/${CODIGO_T.toLowerCase()}`);
    assert.strictEqual(chica.body.codigo, CODIGO_T, 'en minúsculas no abre');
    const pag = await pedir(`/tarjeta/${CODIGO_T}`);
    assert.strictEqual(pag.status, 200);
    assert.ok(pag.texto.includes('Mi tarjeta de puntos'), 'no sirvió tarjeta.html');
    assert.strictEqual(pag.headers.get('cache-control'), 'no-store');
    for (const c of ['XR0000000000', 'nada', 'XR7K2M9QP4Z']) {
      const n = await pedir(`/api/tarjeta/${c}`);
      assert.strictEqual(n.status, 404, `${c}: ${n.status}`);
      assert.strictEqual(n.body.codigo, 'NO_EXISTE');
    }
  });

  let CODIGO_A = null;
  await t('CAJA', 'el admin crea la tarjeta desde el perfil; el personal no puede', async () => {
    const st = await pedir(`/api/rewards/cliente/${A_INS}/tarjeta`, { method: 'POST', cookie: STAFF_A, body: {} });
    assert.strictEqual(st.status, 403, `staff: ${st.status} ${JSON.stringify(st.body)}`);
    assert.strictEqual((await tarjetasDe(NEG_A, A_INS)).length, 0);
    const g0 = await pedir(`/api/rewards/cliente/${A_INS}/tarjeta`, { cookie: ADMIN_A });
    assert.deepStrictEqual(g0.body, { disponible: true, ruta: null });
    const p = await pedir(`/api/rewards/cliente/${A_INS}/tarjeta`, { method: 'POST', cookie: ADMIN_A, body: {} });
    assert.strictEqual(p.status, 200, JSON.stringify(p.body));
    assert.strictEqual(p.body.nueva, true);
    CODIGO_A = p.body.codigo;
    const g = await pedir(`/api/rewards/cliente/${A_INS}/tarjeta`, { cookie: ADMIN_A });
    assert.strictEqual(g.body.ruta, `/tarjeta/${CODIGO_A}`);
  });

  await t('CAJA', 'la búsqueda de la caja resuelve el código (como lo teclee el lector) a su persona', async () => {
    for (const q of [CODIGO_A, CODIGO_A.toLowerCase(), `${CODIGO_A.slice(0, 4)} ${CODIGO_A.slice(4, 8)} ${CODIGO_A.slice(8)}`]) {
      const r = await buscar(q);
      assert.strictEqual(r.status, 200);
      assert.strictEqual(r.body.length, 1, `«${q}»: ${JSON.stringify(r.body)}`);
      assert.strictEqual(r.body[0].telefono, A_INS);
      assert.strictEqual(r.body[0].por_tarjeta, true);
      assert.strictEqual(r.body[0].puntos_balance, 120);
    }
    const nombre = await buscar('Cliente Caja RWTQ');
    assert.ok(nombre.body.some(c => c.telefono === A_INS && !c.por_tarjeta), 'la búsqueda por nombre dejó de funcionar');
  });

  await t('CAJA', 'una tarjeta de otro negocio o inexistente no es nadie en esta caja', async () => {
    // La misma persona también está inscrita en A: aun así, la tarjeta de T
    // no la identifica en la caja de A.
    await cuenta(NEG_A, T_INS, 5, { inscrita: true, nombre: 'Misma persona en A' });
    assert.deepStrictEqual((await buscar(CODIGO_T)).body, [], 'la caja de A reconoció una tarjeta de T');
    assert.deepStrictEqual((await buscar('XR0000000000')).body, []);
  });

  await t('REE', 'reemitir da de baja la anterior en la página y en la caja; los puntos no cambian', async () => {
    const r = await pedir(`/api/rewards/cliente/${A_INS}/tarjeta`, { method: 'POST', cookie: ADMIN_A, body: { reemitir: true } });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.notStrictEqual(r.body.codigo, CODIGO_A);
    assert.strictEqual((await pedir(`/api/tarjeta/${CODIGO_A}`)).status, 404, 'la vieja sigue abriendo');
    assert.deepStrictEqual((await buscar(CODIGO_A)).body, [], 'la caja sigue reconociendo la vieja');
    const nueva = await buscar(r.body.codigo);
    assert.strictEqual(nueva.body[0]?.telefono, A_INS);
    const filas = await tarjetasDe(NEG_A, A_INS);
    assert.strictEqual(filas.length, 2);
    assert.strictEqual(filas.filter(f => !f.revocada_at).length, 1, 'quedaron dos vigentes');
    assert.ok(filas[0].revocada_por, 'la baja no dice quién');
    const { rows: [a] } = await pool.query('SELECT puntos_balance FROM rewards_accounts WHERE tenant_id = $1 AND telefono = $2', [NEG_A, A_INS]);
    assert.strictEqual(a.puntos_balance, 120);
    CODIGO_A = r.body.codigo;
  });

  await t('CONC', 'seis emisiones simultáneas: una sola tarjeta y ninguna falla', async () => {
    // Una conexión retiene el candado de la persona para que todas lleguen a
    // la vez; al soltarlo compiten de verdad.
    const ret = await pool.connect();
    try {
      await ret.query('BEGIN');
      await ret.query("SELECT pg_advisory_xact_lock(hashtextextended('rewards-tarjeta:' || $1::text || ':' || $2::text, 0))", [NEG_A, A_CONC]);
      const intentos = Array.from({ length: 6 }, () =>
        tq.emitirTarjeta({ negocioId: NEG_A, telefono: A_CONC, origen: 'panel', usuario: 'suite' }).then(r => r, e => e));
      await new Promise(r => setTimeout(r, 400));
      await ret.query('COMMIT');
      const res = await Promise.all(intentos);
      const errores = res.filter(r => r instanceof Error);
      assert.strictEqual(errores.length, 0, `fallaron: ${errores.map(e => e.message).join(' | ')}`);
      assert.strictEqual(new Set(res.map(r => r.codigo)).size, 1, 'se emitieron códigos distintos');
    } finally { ret.release(); }
    assert.strictEqual((await tarjetasDe(NEG_A, A_CONC)).length, 1);
  });

  await t('EST', 'en pausa la página no trae QR, código ni saldo, y no se emite', async () => {
    await fijarRewards(NEG_T, false);
    try {
      const r = await pedir(`/api/tarjeta/${CODIGO_T}`);
      assert.strictEqual(r.status, 200);
      assert.strictEqual(r.body.pausado, true);
      for (const k of ['codigo', 'qr', 'puntos']) assert.ok(!(k in r.body), `en pausa trae ${k}`);
      await assert.rejects(tq.emitirTarjeta({ negocioId: NEG_T, telefono: T_INS, origen: 'tienda' }), { codigo: 'REWARDS_NO_DISPONIBLE' });
    } finally { await fijarRewards(NEG_T, true); }
  });

  await t('EST', 'un cliente interno o un módulo suspendido: la tarjeta deja de abrir', async () => {
    await pool.query(`INSERT INTO clientes_negocio (negocio_id, telefono, es_interno) VALUES ($1,$2,TRUE)
      ON CONFLICT (negocio_id, telefono) DO UPDATE SET es_interno = TRUE`, [NEG_T, T_INS]);
    try {
      assert.strictEqual((await pedir(`/api/tarjeta/${CODIGO_T}`)).status, 404, 'interno');
    } finally { await pool.query('UPDATE clientes_negocio SET es_interno = FALSE WHERE negocio_id = $1 AND telefono = $2', [NEG_T, T_INS]); }
    await fijarModulo(NEG_T, 'rewards', 'suspendido');
    try {
      assert.strictEqual((await pedir(`/api/tarjeta/${CODIGO_T}`)).status, 404, 'módulo suspendido');
    } finally { await fijarModulo(NEG_T, 'rewards', 'activo'); }
    assert.strictEqual((await pedir(`/api/tarjeta/${CODIGO_T}`)).status, 200, 'no volvió a abrir al restaurar');
  });

} catch (e) {
  console.error('ERROR FATAL EN LA SUITE:', e);
  fallidas++; fallos.push(`fatal: ${e.message}`);
} finally {
  if (servidor) servidor.detener();
  await limpiar().catch(() => {});
  await borrarNegocio(NEG_T);
  await bandera(NEG_A, false).catch(() => {});
  if (rwConfigA) {
    await pool.query(`UPDATE rewards_config SET activo=$2, monto_por_punto=$3, puntos_por_peso=$4, canje_minimo=$5,
      canal_mostrador=$6, canal_tienda=$7 WHERE tenant_id=$1`,
      [NEG_A, rwConfigA.activo, rwConfigA.monto_por_punto, rwConfigA.puntos_por_peso, rwConfigA.canje_minimo,
        rwConfigA.canal_mostrador, rwConfigA.canal_tienda]).catch(() => {});
  } else {
    await pool.query('DELETE FROM rewards_config WHERE tenant_id = $1', [NEG_A]).catch(() => {});
  }
  if (moduloA) await fijarModulo(NEG_A, 'rewards', moduloA).catch(() => {});
  else await pool.query(`DELETE FROM negocio_modulos WHERE negocio_id = $1 AND modulo = 'rewards'`, [NEG_A]).catch(() => {});
  await pool.end().catch(() => {});
}

console.log(`\n${pasadas} pasadas, ${fallidas} fallidas`);
if (fallos.length) { console.log('FALLOS:'); fallos.forEach(f => console.log(' - ' + f)); }
process.exit(fallidas ? 1 : 0);
