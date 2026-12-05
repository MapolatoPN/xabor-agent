// Rewards por visitas — tarjeta de sellos (migración 183, 4-dic-2026).
//
// Pedido de Mario: «más que rewards o puntos, que fuera por visita». Reglas
// aprobadas: 10 visitas → $100 de descuento que se cobra en caja; una visita
// es una compra de $100 o más, una por día; canales de siempre; el modo es
// por negocio. Desde el 4-dic puntos y visitas van SEPARADOS («debemos
// separar puntos y visitas»): en visitas no se ve, gana, canjea, ajusta ni
// vence ningún punto; el saldo queda guardado y vuelve con el modo puntos. La
// tarjeta se ve como cupón.
//
// Lo que esta suite sostiene:
//
//   MIG   La 183 es aditiva, va después de la 181 (y antes de la 185) y su
//         reversa se niega si ya hay visitas.
//   CFG   El modo y sus reglas se validan en el servidor; nace en puntos.
//   PTS   Un negocio en puntos acumula puntos como siempre (sin visitas).
//   ACU   En visitas: una compra de la mínima suma 1 visita y 0 puntos; una
//         por día (hora de Matamoros); idempotente por folio; solo inscritos;
//         canal apagado no suma; la propina no cuenta; simultáneas = una.
//   REV   Cancelar quita la visita (sin bajar de cero) y libera el día; el
//         reverso no se duplica.
//   WA    El texto del WhatsApp: «Llevas 4 de 10», «te faltan…», premio listo.
//   CAJA  La caja (también la cajera) ve visitas, premio y si cabe; el premio
//         se aparta al crear y se cobra al cobrar, una sola vez; sin visitas
//         suficientes o con una compra menor que el premio, no; cancelar lo
//         devuelve; un premio completo se respeta si el negocio vuelve a puntos.
//   SEP   En visitas los puntos no se canjean, no se ajustan y no vencen; el
//         saldo no se toca y vuelve a canjearse con el modo puntos. El
//         resumen, los movimientos y la ficha del cliente solo hablan de
//         visitas.
//   TARJ  La página pública de la tarjeta habla de visitas, sin teléfono y
//         sin puntos.
//   WAL   Apple: pase «coupon», «VISITAS 4 de 10» arriba, sellos en la franja;
//         al completar, «CUPÓN LISTO» en verde; un solo campo avisa. En modo
//         puntos el diseño queda idéntico (la huella no cambia). Google:
//         saldo «4 de 10» o «$100 listo».
//   TND   La tienda dice si la compra suma visita; no estima ni muestra puntos.
//   PAN   El panel manda el tipo de canje, pinta el cupón y lo retira si deja
//         de caber; la caja no ofrece puntos en visitas.
import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import vm from 'vm';
import assert from 'assert';
import { arrancarServidor } from './lib-servidor.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const RAIZ = join(__dirname, '..');
const SEED = JSON.parse(readFileSync(join(__dirname, '.datos-prueba.json'), 'utf8'));
const PUERTO = process.env.TEST_PORT_RWVIS || '4783';
const leer = (...p) => readFileSync(join(RAIZ, ...p), 'utf8');

const { pool } = await import('../src/services/database.js');
const { crearTokenSesion } = await import('../src/services/session.js');
const rw = await import('../src/services/rewardsService.js');
const tq = await import('../src/services/rewardsTarjeta.js');
const tienda = await import('../src/services/tiendaRewards.js');
const apple = await import('../src/services/rewardsWalletApple.js');
const google = await import('../src/services/rewardsWalletGoogle.js');
const franja = await import('../src/services/rewardsWalletFranja.js');
const { vencerPuntos } = await import('../src/services/rewardsVencimiento.js');
const { obtenerOCrearCliente, rewardsDelCliente } = await import('../src/services/clientesNegocio.js');
const sharp = (await import('sharp')).default;

let pasadas = 0, fallidas = 0;
const fallos = [];
async function t(cat, nombre, fn) {
  try { await fn(); console.log(`  OK  [${cat}] ${nombre}`); pasadas++; }
  catch (e) { console.log(`FALLO [${cat}] ${nombre}: ${e.message}`); fallidas++; fallos.push(`[${cat}] ${nombre}: ${e.message}`); }
}

const NEG_A = SEED.negocioA;
const NEG_B = SEED.negocioB;
const sesion = (usuarioId, rol) => `xabor_sesion=${encodeURIComponent(crearTokenSesion({ usuarioId, negocioId: NEG_A, rol }))}`;
const ADMIN_A = sesion(SEED.adminNegocioAUsuarioId, 'admin');
const STAFF_A = sesion(SEED.staffNegocioAUsuarioId, 'staff');
const suf = Date.now().toString().slice(-6);
const TELS = [];
const usar = (n) => { const x = `86${suf}${String(n).padStart(2, '0')}`; TELS.push(x); return x; };
const FOLIO = (n) => `RV-${suf}-${n}`;

// ── Fixtures ────────────────────────────────────────────────────────────
async function fijarModulo(negocioId, modulo, estado = 'activo') {
  await pool.query(`INSERT INTO negocio_modulos (negocio_id, modulo, estado) VALUES ($1,$2,$3)
    ON CONFLICT (negocio_id, modulo) DO UPDATE SET estado = $3`, [negocioId, modulo, estado]);
}
async function fijarConfig(negocioId, extra = {}) {
  const c = {
    activo: true, monto_por_punto: 10, puntos_por_peso: 0.5, canje_minimo: 100,
    canal_mostrador: true, canal_whatsapp: true, canal_telefono: true, canal_rappi: false, canal_tienda: true,
    vigencia_dias: null, modo: 'puntos', visitas_meta: 10, visitas_premio: 100, visitas_compra_minima: 100,
    puntos_canje_hasta: null, ...extra,
  };
  const cols = Object.keys(c);
  await pool.query(
    `INSERT INTO rewards_config (tenant_id, ${cols.join(', ')}) VALUES ($1, ${cols.map((_, i) => `$${i + 2}`).join(', ')})
     ON CONFLICT (tenant_id) DO UPDATE SET ${cols.map((k, i) => `${k} = $${i + 2}`).join(', ')}`,
    [negocioId, ...cols.map((k) => c[k])]);
  return rw.obtenerConfig(negocioId);
}
const inscribir = (tel, negocio = NEG_A, nombre = 'Cliente Visitas') => rw.obtenerOCrearCuenta(tel, nombre, negocio);
async function cuentaDe(tel, negocio = NEG_A) {
  return (await pool.query(
    `SELECT * FROM rewards_accounts WHERE tenant_id = $1 AND right(telefono, 10) = $2 ORDER BY id LIMIT 1`,
    [negocio, tel])).rows[0] || null;
}
async function fijarVisitas(tel, n, negocio = NEG_A) {
  await pool.query(`UPDATE rewards_accounts SET visitas_balance = $1 WHERE tenant_id = $2 AND right(telefono, 10) = $3`, [n, negocio, tel]);
}
const movsDe = async (folio, negocio = NEG_A) => (await pool.query(
  `SELECT * FROM rewards_movements WHERE tenant_id = $1 AND folio_venta = $2 ORDER BY id`, [negocio, folio])).rows;
const venta = (telefono, total = 150, extra = {}) => ({ total, canal: 'presencial', cliente: { telefono, nombre: 'Cliente Visitas' }, ...extra });

async function limpiar() {
  const todos = TELS.flatMap((x) => [x, `52${x}`, `521${x}`]);
  const q = async (sql, p) => { try { await pool.query(sql, p); } catch { /* sigue */ } };
  await q(`DELETE FROM rewards_movements WHERE folio_venta LIKE $1`, [`RV-${suf}-%`]);
  await q(`DELETE FROM rewards_movements WHERE account_id IN (SELECT id FROM rewards_accounts WHERE telefono = ANY($1))`, [todos]);
  await q(`DELETE FROM rewards_bitacora WHERE account_id IN (SELECT id FROM rewards_accounts WHERE telefono = ANY($1))`, [todos]);
  await q(`DELETE FROM rewards_wallet_pases WHERE tarjeta_id IN (SELECT id FROM rewards_tarjetas WHERE telefono = ANY($1))`, [todos]);
  await q(`DELETE FROM rewards_tarjetas WHERE telefono = ANY($1)`, [todos]);
  await q(`DELETE FROM rewards_accounts WHERE telefono = ANY($1)`, [todos]);
  await q(`DELETE FROM clientes_negocio WHERE telefono = ANY($1)`, [todos]);
  await q(`DELETE FROM clientes WHERE telefono = ANY($1)`, [todos]);
}

// Catálogo propio para la caja (precios conocidos).
let PROD = {};
async function prepararCatalogo() {
  const { rows: [cat] } = await pool.query(
    `INSERT INTO menu_categorias (negocio_id, nombre, activa, orden) VALUES ($1,$2,TRUE,989) RETURNING id`,
    [NEG_A, `Visitas (test ${suf})`]);
  for (const [nombre, precio] of [['Combo visitas', 100], ['Agua visitas', 25]]) {
    const { rows: [p] } = await pool.query(
      `INSERT INTO menu_productos (negocio_id, categoria_id, nombre, precio, disponible, agotado, orden)
       VALUES ($1,$2,$3,$4,TRUE,FALSE,1) RETURNING id`, [NEG_A, cat.id, nombre, precio]);
    PROD[nombre] = p.id;
  }
}

const T = {
  pts: usar(1), uno: usar(2), chico: usar(3), noIns: usar(4), wa: usar(5), prop: usar(6), conc: usar(7),
  caja: usar(8), premio: usar(9), falta: usar(10), grande: usar(11), cancela: usar(12), vuelta: usar(13),
  viejos: usar(14), tarj: usar(15), tnd: usar(16), servicio: usar(17), sinIns: usar(18),
  sep: usar(19),
};

let srv = null;
let BASE = '';
const api = (ruta, opts = {}, ck = ADMIN_A) => fetch(BASE + ruta, {
  ...opts, headers: { 'Content-Type': 'application/json', Cookie: ck, ...(opts.headers || {}) },
});
async function crearAbierto(extra = {}, items = [{ producto_id: PROD['Combo visitas'], cantidad: 2 }]) {
  const r = await api('/api/pedido-presencial', { method: 'POST', body: JSON.stringify({ items, nombre: 'Cliente visitas', ...extra }) });
  const d = await r.json();
  return { r, d, folio: d?.pedido?.id };
}
const filaPedido = async (folio) => (await pool.query(
  'SELECT datos, estado FROM pedidos_activos WHERE folio = $1 AND negocio_id = $2', [folio, NEG_A])).rows[0];
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
async function hastaQue(fn, ms = 4000) {
  const fin = Date.now() + ms;
  while (Date.now() < fin) { if (await fn()) return true; await esperar(150); }
  return false;
}

try {
  await limpiar();
  await fijarModulo(NEG_A, 'rewards');
  await fijarModulo(NEG_A, 'pos');
  await fijarModulo(NEG_A, 'caja');
  await fijarModulo(NEG_B, 'rewards');
  await prepararCatalogo();

  // ── MIG ───────────────────────────────────────────────────────────────
  await t('MIG', 'la 183 va después de la 181 y antes de la 185 (mensajes)', () => {
    const runner = leer('scripts', 'predeploy-run-032-033.mjs');
    const inicio = runner.indexOf('const SCRIPTS = [');
    const lista = runner.slice(inicio, runner.indexOf('];', inicio));
    const nombres = [...lista.matchAll(/'(\d{3}-[a-z][a-z0-9-]*)'/g)].map((m) => m[1]);
    assert.deepStrictEqual(nombres.slice(-6), ['181-rewards-wallet-apple', '183-rewards-visitas', '185-rewards-mensajes', '186-rewards-programa-compartido', '187-rewards-premio-tipos', '188-rewards-escalera-premios'],
      `el final del runner es ${nombres.slice(-6).join(', ')}`);
    assert.ok(leer('scripts', 'predeploy-183-rewards-visitas.mjs').includes('183_rewards_visitas.sql'));
  });

  await t('MIG', 'aditiva: todo nace en modo puntos; reversa que se niega con visitas', () => {
    const sql = leer('migrations', '183_rewards_visitas.sql');
    assert.match(sql, /modo\s+text\s+NOT NULL DEFAULT 'puntos'/i);
    assert.ok(!/\bDROP\s+(TABLE|COLUMN)\b/i.test(sql), 'la 183 no puede borrar nada');
    assert.ok(!/\bUPDATE\s+rewards_config\b/i.test(sql), 'la 183 no puede cambiar el modo de nadie');
    for (const tipo of ['visita', 'premio', 'visita_ajuste', 'visita_reverso']) assert.ok(sql.includes(`'${tipo}'`), `falta el tipo ${tipo}`);
    assert.match(sql, /idx_rewards_movements_visitas_no_dup/);
    const down = leer('migrations', '183_rewards_visitas_down.sql');
    assert.match(down, /RAISE EXCEPTION/i);
    assert.match(down, /modo\s*=\s*'visitas'/i);
  });

  await t('MIG', 'en la base: columnas con su DEFAULT y el índice único', async () => {
    const { rows } = await pool.query(
      `SELECT column_name, column_default FROM information_schema.columns
        WHERE table_name = 'rewards_config' AND column_name IN ('modo','visitas_meta','visitas_premio','visitas_compra_minima','puntos_canje_hasta')`);
    assert.strictEqual(rows.length, 5);
    assert.match(rows.find((r) => r.column_name === 'modo').column_default, /puntos/);
    const { rows: [i] } = await pool.query(`SELECT indexdef FROM pg_indexes WHERE indexname = 'idx_rewards_movements_visitas_no_dup'`);
    assert.ok(i && /UNIQUE/i.test(i.indexdef) && /visita/.test(i.indexdef), 'falta el índice único de visitas');
  });

  // ── CFG ───────────────────────────────────────────────────────────────
  await t('CFG', 'el servidor valida modo, meta, premio y mínima', () => {
    const mal = [
      [{ modo: 'sellos' }, 'MODO_INVALIDO'], [{ visitas_meta: 1 }, 'VISITAS_META_INVALIDA'],
      [{ visitas_meta: 51 }, 'VISITAS_META_INVALIDA'], [{ visitas_meta: 2.5 }, 'VISITAS_META_INVALIDA'],
      [{ visitas_premio: 0 }, 'VISITAS_PREMIO_INVALIDO'], [{ visitas_compra_minima: -1 }, 'VISITAS_MINIMA_INVALIDA'],
    ];
    for (const [datos, codigo] of mal) {
      assert.throws(() => rw.normalizarConfigVisitas(datos), (e) => e.codigo === codigo, `${JSON.stringify(datos)} debía dar ${codigo}`);
    }
    // La fecha para canjear los puntos de antes (183) ya no existe: se ignora.
    assert.deepStrictEqual(rw.normalizarConfigVisitas({ puntos_canje_hasta: '2027-03-04' }), {});
    assert.deepStrictEqual(rw.normalizarConfigVisitas({ modo: 'visitas', visitas_meta: '8', visitas_premio: '99.999' }),
      { modo: 'visitas', visitas_meta: 8, visitas_premio: 100 });
  });

  // ── PTS: el modo de siempre no cambia ─────────────────────────────────
  await t('PTS', 'un negocio en modo puntos acumula puntos y ninguna visita', async () => {
    await fijarConfig(NEG_A, { modo: 'puntos' });
    await inscribir(T.pts);
    const r = await rw.acumularPuntos(FOLIO('pts'), venta(T.pts, 300), NEG_A);
    assert.ok(r && r.puntos === 30, `esperaba 30 puntos, llegó ${JSON.stringify(r)}`);
    const c = await cuentaDe(T.pts);
    assert.strictEqual(Number(c.visitas_balance), 0);
    assert.ok((await movsDe(FOLIO('pts'))).every((m) => m.tipo === 'acumulacion'));
  });

  // Desde aquí, A está en modo visitas.
  let configA = await fijarConfig(NEG_A, { modo: 'visitas' });

  // ── ACU ───────────────────────────────────────────────────────────────
  await t('ACU', 'compra de la mínima: +1 visita y 0 puntos', async () => {
    await inscribir(T.uno);
    const antes = await cuentaDe(T.uno);
    const r = await rw.acumularPuntos(FOLIO('uno'), venta(T.uno, 150), NEG_A);
    assert.ok(r && r.visitas === 1, JSON.stringify(r));
    const c = await cuentaDe(T.uno);
    assert.strictEqual(Number(c.visitas_balance), 1);
    assert.strictEqual(Number(c.visitas_total), 1);
    assert.strictEqual(Number(c.puntos_balance), Number(antes.puntos_balance), 'en modo visitas una compra no da puntos');
    const [m] = await movsDe(FOLIO('uno'));
    assert.strictEqual(m.tipo, 'visita');
    assert.strictEqual(m.metadata.unidad, 'visitas');
  });

  await t('ACU', 'una por día: otra compra hoy no suma; el mismo folio tampoco', async () => {
    const r2 = await rw.acumularPuntos(FOLIO('uno-b'), venta(T.uno, 400), NEG_A);
    assert.ok(r2?.yaVisitoHoy, `la segunda compra del día sumó: ${JSON.stringify(r2)}`);
    await rw.acumularPuntos(FOLIO('uno'), venta(T.uno, 150), NEG_A);
    assert.strictEqual(Number((await cuentaDe(T.uno)).visitas_balance), 1);
    assert.strictEqual((await movsDe(FOLIO('uno'))).length, 1, 'el mismo folio sumó dos veces');
  });

  await t('ACU', 'la visita de ayer no tapa la de hoy', async () => {
    await pool.query(`UPDATE rewards_movements SET created_at = NOW() - INTERVAL '1 day'
      WHERE tenant_id = $1 AND folio_venta = $2`, [NEG_A, FOLIO('uno')]);
    const r = await rw.acumularPuntos(FOLIO('uno-c'), venta(T.uno, 150), NEG_A);
    assert.strictEqual(r?.visitas, 1, JSON.stringify(r));
    assert.strictEqual(Number((await cuentaDe(T.uno)).visitas_balance), 2);
  });

  await t('ACU', 'debajo de la mínima, sin inscripción o con el canal apagado: nada', async () => {
    await inscribir(T.chico);
    assert.strictEqual(await rw.acumularPuntos(FOLIO('chico'), venta(T.chico, 99), NEG_A), null);
    assert.strictEqual(Number((await cuentaDe(T.chico)).visitas_balance), 0);

    assert.strictEqual(await rw.acumularPuntos(FOLIO('noins'), venta(T.noIns, 500), NEG_A), null);
    assert.strictEqual(await cuentaDe(T.noIns), null, 'comprar no inscribe');
    await pool.query("INSERT INTO clientes (telefono, nombre) VALUES ($1, 'Sin inscribir') ON CONFLICT (telefono) DO NOTHING", [T.sinIns]);
    await pool.query("INSERT INTO rewards_accounts (telefono, tenant_id, nombre) VALUES ($1, $2, 'Sin inscribir')", [T.sinIns, NEG_A]);
    assert.strictEqual(await rw.acumularPuntos(FOLIO('sinins'), venta(T.sinIns, 500), NEG_A), null);
    assert.strictEqual(Number((await cuentaDe(T.sinIns)).visitas_balance), 0, 'una cuenta sin inscribir sumó visita');

    await inscribir(T.wa);
    configA = await fijarConfig(NEG_A, { modo: 'visitas', canal_whatsapp: false });
    assert.strictEqual(await rw.acumularPuntos(FOLIO('wa'), venta(T.wa, 500, { canal: 'whatsapp' }), NEG_A), null);
    configA = await fijarConfig(NEG_A, { modo: 'visitas' });
    assert.strictEqual((await rw.acumularPuntos(FOLIO('wa2'), venta(T.wa, 500, { canal: 'whatsapp' }), NEG_A))?.visitas, 1);
  });

  await t('ACU', 'la propina no cuenta para la mínima', async () => {
    await inscribir(T.prop);
    assert.strictEqual(await rw.acumularPuntos(FOLIO('prop'), venta(T.prop, 120, { propina: 30 }), NEG_A), null);
    assert.strictEqual(Number((await cuentaDe(T.prop)).visitas_balance), 0);
  });

  await t('ACU', 'dos compras simultáneas del mismo cliente: una sola visita', async () => {
    await inscribir(T.conc);
    await Promise.all([1, 2, 3].map((n) => rw.acumularPuntos(FOLIO(`conc-${n}`), venta(T.conc, 200), NEG_A)));
    assert.strictEqual(Number((await cuentaDe(T.conc)).visitas_balance), 1);
    const { rows: [n] } = await pool.query(
      `SELECT count(*)::int AS n FROM rewards_movements WHERE tenant_id = $1 AND folio_venta LIKE $2 AND tipo = 'visita'`,
      [NEG_A, `RV-${suf}-conc-%`]);
    assert.strictEqual(n.n, 1);
  });

  // ── REV ───────────────────────────────────────────────────────────────
  await t('REV', 'cancelar quita la visita y libera el día; el reverso no se duplica', async () => {
    const folio = FOLIO('uno-c');
    await rw.revertirMovimientosFolio(folio, NEG_A);
    let c = await cuentaDe(T.uno);
    assert.strictEqual(Number(c.visitas_balance), 1);
    assert.strictEqual(Number(c.visitas_total), 1);
    await rw.revertirMovimientosFolio(folio, NEG_A);
    assert.strictEqual((await movsDe(folio)).filter((m) => m.tipo === 'visita_reverso').length, 1, 'reverso duplicado');
    const r = await rw.acumularPuntos(FOLIO('uno-d'), venta(T.uno, 150), NEG_A);
    assert.strictEqual(r?.visitas, 1, 'el día no quedó libre tras el reverso');
    c = await cuentaDe(T.uno);
    assert.strictEqual(Number(c.visitas_balance), 2);
  });

  await t('REV', 'el reverso de una visita ya gastada no deja saldo negativo', async () => {
    await fijarVisitas(T.uno, 0);
    await rw.revertirMovimientosFolio(FOLIO('uno-d'), NEG_A);
    assert.strictEqual(Number((await cuentaDe(T.uno)).visitas_balance), 0);
  });

  // ── WA ────────────────────────────────────────────────────────────────
  await t('WA', 'el aviso dice cuántas lleva, cuántas faltan y cuándo hay premio', () => {
    const cfg = { nombre_programa: 'Mapolato Rewards', visitas_meta: 10, visitas_premio: 100 };
    const a = rw.textoVisitaSumada(cfg, rw.estadoVisitas(4, cfg));
    assert.match(a, /Llevas \*4 de 10\*/);
    assert.match(a, /faltan \*6 visitas\*/);
    assert.match(a, /\$100/);
    assert.match(rw.textoVisitaSumada(cfg, rw.estadoVisitas(9, cfg)), /falta \*1 visita\*/);
    const listo = rw.textoVisitaSumada(cfg, rw.estadoVisitas(10, cfg));
    assert.match(listo, /Completaste/);
    assert.match(listo, /pídelo en caja/);
  });

  // ── Servidor ──────────────────────────────────────────────────────────
  srv = await arrancarServidor({ PORT: PUERTO, TZ: 'America/Matamoros' }, { timeoutMs: 60000 });
  BASE = srv.base;

  await t('CFG', 'el administrador elige visitas y la base lo guarda; la cajera no', async () => {
    const r = await api('/api/rewards/config', { method: 'PATCH', body: JSON.stringify({
      modo: 'visitas', visitas_meta: 10, visitas_premio: 100, visitas_compra_minima: 100, puntos_canje_hasta: '2027-03-04' }) });
    const d = await r.json();
    assert.strictEqual(r.status, 200, JSON.stringify(d));
    assert.strictEqual(d.config.modo, 'visitas');
    assert.ok(!d.config.puntos_canje_hasta, 'la fecha de los puntos de antes ya no se guarda');
    assert.strictEqual(Number(d.config.visitas_premio), 100);
    const mal = await api('/api/rewards/config', { method: 'PATCH', body: JSON.stringify({ visitas_meta: 1 }) });
    assert.strictEqual(mal.status, 400);
    assert.strictEqual((await mal.json()).codigo, 'VISITAS_META_INVALIDA');
    const staff = await api('/api/rewards/config', { method: 'PATCH', body: JSON.stringify({ modo: 'puntos' }) }, STAFF_A);
    assert.ok([401, 403].includes(staff.status), `la cajera cambió el modo (${staff.status})`);
    const res = await (await api('/api/rewards/resumen')).json();
    assert.strictEqual(res.modo, 'visitas');
    configA = await fijarConfig(NEG_A, { modo: 'visitas' });
  });

  await t('CAJA', 'la cajera ve visitas, premio, si cabe y si esta compra suma', async () => {
    await inscribir(T.caja);
    const ver = async (total) => (await api(`/api/rewards/cliente/${T.caja}/canje-disponible?total=${total}`, {}, STAFF_A)).json();
    let d = await ver(150);
    assert.strictEqual(d.modo, 'visitas');
    assert.strictEqual(d.sellos, 0);
    assert.strictEqual(d.meta, 10);
    assert.strictEqual(d.premio.disponible, false);
    assert.strictEqual(d.suma_visita, true);
    assert.strictEqual((await ver(50)).suma_visita, false);
    await fijarVisitas(T.caja, 10);
    d = await ver(200);
    assert.strictEqual(d.premio.disponible, true);
    assert.strictEqual(d.premio.cabe, true);
    assert.strictEqual(d.premio.monto, 100);
    assert.strictEqual((await ver(50)).premio.cabe, false, 'un premio de $100 no cabe en una compra de $50');
    await rw.acumularPuntos(FOLIO('caja'), venta(T.caja, 150), NEG_A);
    d = await ver(150);
    assert.strictEqual(d.ya_visito_hoy, true);
    assert.strictEqual(d.suma_visita, false);
  });

  let folioPremio = null;
  await t('CAJA', 'premio por cobrar: se aparta al crear y se cobra al cobrar, una vez', async () => {
    await inscribir(T.premio);
    await fijarVisitas(T.premio, 12);
    const { r, d, folio } = await crearAbierto({ rewards_telefono: T.premio, rewards_nombre: 'Ana', rewards_canje_puntos: 10, rewards_canje_tipo: 'premio' });
    assert.strictEqual(r.status, 200, JSON.stringify(d));
    folioPremio = folio;
    const fila = await filaPedido(folio);
    assert.strictEqual(fila.datos.rewards_pendiente?.tipo, 'premio');
    assert.strictEqual(Number((await cuentaDe(T.premio)).visitas_balance), 12, 'el premio se cobró al CREAR');

    const rc = await api(`/pedidos/${folio}/cobro`, { method: 'PATCH', body: JSON.stringify({ forma_pago: 'efectivo' }) });
    const dc = await rc.json();
    assert.ok(rc.ok, JSON.stringify(dc));
    assert.strictEqual(Number(dc.total), 100, `200 − 100 de premio; llegó ${dc.total}`);
    const c = await cuentaDe(T.premio);
    assert.strictEqual(Number(c.visitas_balance), 2, 'se descuentan las 10 de la meta, no todas');
    assert.strictEqual(Number(c.premios_canjeados_total), 1);
    const premios = (await movsDe(folio)).filter((m) => m.tipo === 'premio');
    assert.strictEqual(premios.length, 1);
    assert.strictEqual(Number(premios[0].metadata.monto_descuento), 100);
    assert.strictEqual(Number((await filaPedido(folio)).datos.descuentos?.rewards?.monto), 100);

    await api(`/pedidos/${folio}/cobro`, { method: 'PATCH', body: JSON.stringify({ forma_pago: 'efectivo' }) });
    assert.strictEqual((await movsDe(folio)).filter((m) => m.tipo === 'premio').length, 1, 'el reintento cobró otro premio');
    assert.strictEqual(Number((await cuentaDe(T.premio)).visitas_balance), 2);
  });

  await t('CAJA', 'sin visitas suficientes, o con una compra menor que el premio, no se cobra', async () => {
    await inscribir(T.falta);
    await fijarVisitas(T.falta, 9);
    const a = await crearAbierto({ rewards_telefono: T.falta, rewards_canje_puntos: 10, rewards_canje_tipo: 'premio' });
    const ra = await api(`/pedidos/${a.folio}/cobro`, { method: 'PATCH', body: JSON.stringify({ forma_pago: 'efectivo' }) });
    assert.strictEqual(ra.status, 400);
    assert.match((await ra.json()).error, /falta 1 visita/);
    assert.strictEqual(Number((await cuentaDe(T.falta)).visitas_balance), 9);

    await inscribir(T.grande);
    await fijarVisitas(T.grande, 10);
    const b = await crearAbierto({ rewards_telefono: T.grande, rewards_canje_puntos: 10, rewards_canje_tipo: 'premio' },
      [{ producto_id: PROD['Agua visitas'], cantidad: 2 }]);
    const rb = await api(`/pedidos/${b.folio}/cobro`, { method: 'PATCH', body: JSON.stringify({ forma_pago: 'efectivo' }) });
    assert.strictEqual(rb.status, 400);
    assert.match((await rb.json()).error, /El premio es de \$100/);
    assert.strictEqual(Number((await cuentaDe(T.grande)).visitas_balance), 10);
  });

  await t('CAJA', 'un tipo de canje desconocido es «puntos», nunca premio', async () => {
    await inscribir(T.servicio);
    await fijarVisitas(T.servicio, 10);
    const { folio } = await crearAbierto({ rewards_telefono: T.servicio, rewards_canje_puntos: 10, rewards_canje_tipo: 'PREMIO ' });
    assert.strictEqual((await filaPedido(folio)).datos.rewards_pendiente?.tipo, 'puntos');
  });

  await t('REV', 'cancelar una venta con premio devuelve las visitas', async () => {
    const r = await api(`/api/admin/pedido/${folioPremio}/cancelar`, { method: 'POST', body: JSON.stringify({ motivo: 'prueba de visitas' }) });
    assert.ok(r.ok, `no se canceló (${r.status})`);
    const ok = await hastaQue(async () => Number((await cuentaDe(T.premio)).visitas_balance) === 12);
    assert.ok(ok, `las visitas no regresaron: ${(await cuentaDe(T.premio)).visitas_balance}`);
    assert.strictEqual(Number((await cuentaDe(T.premio)).premios_canjeados_total), 0);
  });

  await t('CAJA', 'un premio completo se cobra aunque el negocio vuelva a puntos', async () => {
    await inscribir(T.vuelta);
    await fijarVisitas(T.vuelta, 10);
    await fijarConfig(NEG_A, { modo: 'puntos' });
    const r = await rw.registrarCanje(FOLIO('vuelta'), T.vuelta, 10, 'suite', NEG_A, { tipo: 'premio' });
    assert.strictEqual(r?.tipo, 'premio');
    assert.strictEqual(r.monto, 100);
    assert.strictEqual(Number((await cuentaDe(T.vuelta)).visitas_balance), 0);
    const leido = await rw.obtenerCanjeDeFolio(FOLIO('vuelta'), NEG_A);
    assert.deepStrictEqual({ tipo: leido.tipo, puntos: leido.puntos, monto: leido.monto }, { tipo: 'premio', puntos: 0, monto: 100 });
    assert.strictEqual(await rw.registrarCanje(FOLIO('vuelta'), T.vuelta, 10, 'suite', NEG_A, { tipo: 'premio' }), null, 'el mismo folio cobró dos premios');
    configA = await fijarConfig(NEG_A, { modo: 'visitas' });
  });

  // ── SEP: puntos y visitas separados (4-dic) ───────────────────────────
  await t('SEP', 'en visitas los puntos no se canjean ni se ajustan; el saldo no se toca', async () => {
    await inscribir(T.viejos);
    await pool.query(`UPDATE rewards_accounts SET puntos_balance = 300 WHERE tenant_id = $1 AND right(telefono, 10) = $2`, [NEG_A, T.viejos]);
    // Aunque la columna vieja traiga una fecha futura, en visitas no se canjea.
    const manana = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
    const cfg = await fijarConfig(NEG_A, { modo: 'visitas', puntos_canje_hasta: manana });
    assert.strictEqual(rw.calcularBloquesDisponibles(300, 1000, cfg).puntos, 0);
    assert.strictEqual(rw.puntosCanjeables(cfg), false);
    await assert.rejects(rw.registrarCanje(FOLIO('viejos-1'), T.viejos, 100, 'suite', NEG_A, { tipo: 'puntos' }), /es por visitas: no se canjean puntos/);
    await assert.rejects(rw.ajustarPuntosManual(T.viejos, 50, 'ajuste_positivo', 'suite', 'suite', NEG_A), /los puntos no se ajustan/);
    const caja = await (await api(`/api/rewards/cliente/${T.viejos}/canje-disponible?total=1000`, {}, STAFF_A)).json();
    assert.strictEqual(caja.modo, 'visitas');
    assert.deepStrictEqual([caja.puntos_balance, caja.bloques, caja.puntos, caja.valor], [0, 0, 0, 0], `la caja ofreció puntos: ${JSON.stringify(caja)}`);
    assert.strictEqual(Number((await cuentaDe(T.viejos)).puntos_balance), 300, 'el saldo de puntos se tocó');
    configA = await fijarConfig(NEG_A, { modo: 'visitas' });
  });

  await t('SEP', 'en visitas los puntos no vencen', async () => {
    const lejos = new Date(Date.now() + 5 * 365 * 86400000);
    await fijarConfig(NEG_A, { modo: 'visitas', vigencia_dias: 30, vigencia_desde: '2020-01-01' });
    const v = await vencerPuntos({ ahora: lejos, negocioId: NEG_A });
    assert.strictEqual(Number(v?.cuentas) || 0, 0, `vencieron puntos en modo visitas: ${JSON.stringify(v)}`);
    assert.strictEqual(Number((await cuentaDe(T.viejos)).puntos_balance), 300);
    configA = await fijarConfig(NEG_A, { modo: 'visitas' });
  });

  await t('SEP', 'al regresar a puntos, el saldo guardado se vuelve a canjear', async () => {
    const cfg = await fijarConfig(NEG_A, { modo: 'puntos' });
    assert.strictEqual(rw.calcularBloquesDisponibles(300, 1000, cfg).puntos, 300);
    const r = await rw.registrarCanje(FOLIO('viejos-2'), T.viejos, 100, 'suite', NEG_A, { tipo: 'puntos' });
    assert.strictEqual(r?.puntos, 100);
    assert.strictEqual(Number((await cuentaDe(T.viejos)).puntos_balance), 200);
    configA = await fijarConfig(NEG_A, { modo: 'visitas' });
  });

  await t('SEP', 'resumen, movimientos y ficha del cliente solo hablan de visitas', async () => {
    await inscribir(T.sep);
    await fijarVisitas(T.sep, 11);
    const res = await (await api('/api/rewards/resumen')).json();
    assert.strictEqual(res.modo, 'visitas');
    assert.ok(Number(res.premios_listos) >= 1, `el resumen no cuenta cupones listos: ${JSON.stringify(res)}`);
    const movs = await (await api('/api/rewards/movimientos')).json();
    assert.ok(Array.isArray(movs) && movs.length > 0, 'sin movimientos de visitas');
    assert.ok(movs.every((m) => rw.TIPOS_MOVIMIENTO_VISITA.includes(m.tipo)),
      `en visitas se listaron movimientos de puntos: ${[...new Set(movs.map((m) => m.tipo))].join(', ')}`);
    const movsPts = await rw.obtenerMovimientosRecientes(NEG_A, 200);
    assert.ok(movsPts.some((m) => m.tipo === 'acumulacion'), 'la base sí tiene movimientos de puntos (no se borran)');
    const cli = await obtenerOCrearCliente({ negocioId: NEG_A, telefono: T.viejos, nombre: 'Cliente Visitas' });
    const ficha = await rewardsDelCliente(NEG_A, cli);
    assert.strictEqual(ficha.modo, 'visitas');
    for (const k of ['puntos', 'puntosCanjeables', 'puntosGuardados', 'nivel', 'valorCanjeable']) {
      assert.ok(!(k in ficha), `la ficha en visitas trae ${k}`);
    }
    assert.ok(ficha.movimientos.every((m) => m.unidad === 'visitas'), 'la ficha trae movimientos de puntos');
  });

  // ── TARJ ──────────────────────────────────────────────────────────────
  await t('TARJ', 'la página de la tarjeta habla de visitas y nunca del teléfono', async () => {
    await pool.query(`INSERT INTO configuracion (negocio_id, clave, valor) VALUES ($1,$2,'true')
      ON CONFLICT (negocio_id, clave) DO UPDATE SET valor = 'true'`, [NEG_A, tq.CLAVE_TARJETA_QR]);
    await inscribir(T.tarj, NEG_A, 'Ana María');
    await fijarVisitas(T.tarj, 4);
    await pool.query(`UPDATE rewards_accounts SET puntos_balance = 250 WHERE tenant_id = $1 AND right(telefono, 10) = $2`, [NEG_A, T.tarj]);
    const { codigo } = await tq.emitirTarjeta({ negocioId: NEG_A, telefono: T.tarj, origen: 'panel' });
    let p = await tq.tarjetaPublica(codigo);
    assert.strictEqual(p.modo, 'visitas');
    assert.strictEqual(p.visitas.sellos, 4);
    assert.strictEqual(p.visitas.meta, 10);
    assert.strictEqual(p.visitas.faltan, 6);
    for (const k of ['puntos', 'nivel', 'canjeMinimo', 'valorPunto']) assert.ok(!(k in p), `la tarjeta en visitas trae ${k}`);
    assert.ok(!('puntosAnteriores' in p.visitas), 'la tarjeta en visitas presume puntos');
    assert.ok(!JSON.stringify(p).includes(T.tarj), 'la página pública trae el teléfono');
    await fijarVisitas(T.tarj, 10);
    p = await tq.tarjetaPublica(codigo);
    assert.strictEqual(p.visitas.premios, 1, 'con 10 de 10 el cupón está listo');
    await fijarVisitas(T.tarj, 4);
    configA = await fijarConfig(NEG_A, { modo: 'visitas' });
    const html = leer('panel', 'tarjeta.html');
    assert.ok(html.includes("modo === 'visitas'") || html.includes('modo==="visitas"') || html.includes("modo === \"visitas\""), 'tarjeta.html no pinta el modo visitas');
    assert.ok(!/puntos de antes|puntosAnteriores/i.test(html), 'tarjeta.html sigue pintando los puntos de antes');
    assert.ok(html.includes('¡CUPÓN LISTO!') || html.includes('Cupón listo'), 'tarjeta.html no pinta el cupón listo');
  });

  // ── WAL ───────────────────────────────────────────────────────────────
  const cred = { passTypeId: 'pass.mx.xabor.prueba', teamId: 'EQUIPO0000' };
  const datosPase = (config, extra = {}) => ({
    negocioId: NEG_A, tarjetaId: '77',
    negocio: { nombre: 'Mapolato Obispado', color: '#c81e2d', logo: null },
    programa: { nombre: 'Mapolato Rewards', pausado: false, config },
    codigo: 'XR0123456789', nombre: 'Ana', puntos: 0, visitas: 4,
    nivel: { nombre: 'Bronze', emoji: '🥉', siguiente: 'Silver', falta: 500 }, ...extra,
  });
  const cfgVis = { modo: 'visitas', visitas_meta: 10, visitas_premio: 100, visitas_compra_minima: 100, canje_minimo: 100, puntos_por_peso: 0.5, puntos_canje_hasta: null };
  const cfgPts = { ...cfgVis, modo: 'puntos' };

  await t('WAL', 'Apple: cupón con «VISITAS 4 de 10» arriba, el cupón y lo que falta abajo, sellos en la franja', () => {
    const d = datosPase(cfgVis);
    const pase = apple.paseDeseado(cred, { serial: 's1', token: 'tk', datos: d });
    assert.ok(pase.coupon && !pase.storeCard, 'en visitas el pase es un cupón (estilo coupon)');
    assert.deepStrictEqual(pase.coupon.headerFields[0], { key: 'visitas', label: 'VISITAS', value: '4 de 10' });
    assert.ok(pase.coupon.secondaryFields.some((f) => f.key === 'premio' && f.value === '$100 de descuento'));
    assert.ok(!pase.coupon.secondaryFields.some((f) => f.key === 'nivel'), 'en visitas no hay nivel');
    assert.deepStrictEqual(pase.coupon.auxiliaryFields[0], { key: 'estado', label: 'TE FALTAN', value: '6 visitas' });
    assert.ok(pase.coupon.backFields.some((f) => f.key === 'reglas' && f.value.includes('$100 o más')));
    const novedad = pase.coupon.backFields.find((f) => f.key === 'novedad');
    assert.match(novedad.changeMessage, /%@/);
    assert.match(novedad.value, /Llevas 4 de 10 visitas: te faltan 6/);
    // Un cambio = UNA notificación: solo «novedad» avisa (sin mensajes encendidos).
    const campos = ['headerFields', 'primaryFields', 'secondaryFields', 'auxiliaryFields', 'backFields'].flatMap((k) => pase.coupon[k] || []);
    assert.deepStrictEqual(campos.filter((f) => f.changeMessage).map((f) => f.key), ['novedad']);
    assert.deepStrictEqual(apple.disenoDelPase(d).sellos, { llenos: 4, meta: 10 });
    assert.notStrictEqual(pase.backgroundColor, franja.VERDE_CUPON);
    const listo = apple.paseDeseado(cred, { serial: 's1', token: 'tk', datos: datosPase(cfgVis, { visitas: 12 }) });
    assert.deepStrictEqual(listo.coupon.headerFields[0], { key: 'visitas', label: 'CUPÓN', value: 'LISTO' });
    assert.strictEqual(listo.coupon.auxiliaryFields[0].value, '¡Listo! Pídelo en caja');
    assert.strictEqual(listo.backgroundColor, franja.VERDE_CUPON, 'el cupón listo se pinta de verde');
    assert.match(listo.coupon.backFields.find((f) => f.key === 'novedad').value, /¡Tu cupón de \$100 está listo!/);
    const conPuntos = apple.paseDeseado(cred, { serial: 's1', token: 'tk', datos: datosPase(cfgVis, { puntos: 250 }) });
    assert.ok(!/puntos/i.test(JSON.stringify(conPuntos)) && !JSON.stringify(conPuntos).includes('250'),
      'el pase de visitas habla de puntos');
    const cambio = apple.huellaPase(apple.paseDeseado(cred, { serial: 's1', token: 'tk', datos: datosPase(cfgVis, { visitas: 5 }) }), null, apple.disenoDelPase(datosPase(cfgVis, { visitas: 5 })));
    assert.notStrictEqual(cambio, apple.huellaPase(apple.paseDeseado(cred, { serial: 's1', token: 'tk', datos: d }), null, apple.disenoDelPase(d)),
      'una visita nueva debe cambiar la huella (y avisar al iPhone)');
  });

  await t('WAL', 'Apple en modo puntos: el diseño queda idéntico (sin sellos), la huella no cambia', () => {
    const d = datosPase(cfgPts, { puntos: 120, visitas: 7 });
    const dis = apple.disenoDelPase(d);
    assert.ok(!('sellos' in dis), 'el modo puntos no puede llevar sellos: cambiaría la huella de todos los pases');
    assert.deepStrictEqual(Object.keys(dis).sort(), ['etiqueta', 'fondo', 'nombre', 'tinta', 'version']);
    const pase = apple.paseDeseado(cred, { serial: 's1', token: 'tk', datos: d });
    assert.strictEqual(pase.storeCard.headerFields[0].key, 'puntos');
    assert.strictEqual(pase.storeCard.headerFields[0].value, 120);
    assert.strictEqual(pase.description, 'Tarjeta de puntos de Mapolato Obispado');
  });

  await t('WAL', 'Google: saldo «4 de 10» y el premio en pesos; en puntos, igual que antes', () => {
    const g = { issuerId: '3388000000000000000' };
    const o = google.objetoDeseado(g, datosPase(cfgVis));
    assert.deepStrictEqual(o.loyaltyPoints, { label: 'Visitas', balance: { string: '4 de 10' } });
    const premio = o.textModulesData.find((m) => m.id === 'premio');
    assert.match(premio.body, /^\$100 de descuento al juntar 10 visitas\. Te faltan 6 visitas\.$/);
    const listo = google.objetoDeseado(g, datosPase(cfgVis, { visitas: 10 }));
    assert.deepStrictEqual(listo.loyaltyPoints, { label: 'Tu cupón', balance: { string: '$100 listo' } });
    assert.strictEqual(listo.textModulesData[0].header, '¡Tu cupón está listo!');
    assert.match(listo.textModulesData[0].body, /^\$100 de descuento: pídelo en caja/);
    const conPuntos = google.objetoDeseado(g, datosPase(cfgVis, { puntos: 250 }));
    assert.ok(!/puntos/i.test(JSON.stringify(conPuntos)), 'el objeto de visitas habla de puntos');
    const pts = google.objetoDeseado(g, datosPase(cfgPts, { puntos: 120 }));
    assert.deepStrictEqual(pts.loyaltyPoints, { label: 'Puntos', balance: { int: 120 } });
  });

  await t('WAL', 'la franja con sellos mide lo que pide Apple y cambia con cada visita', async () => {
    const base = { version: 2, fondo: 'rgb(200, 30, 45)', tinta: 'rgb(255, 255, 255)', etiqueta: 'REWARDS', nombre: 'Mapolato' };
    const a = await franja.franjaPng(null, { ...base, sellos: { llenos: 3, meta: 10 } });
    const b = await franja.franjaPng(null, { ...base, sellos: { llenos: 4, meta: 10 } });
    for (const [archivo, s] of franja.ARCHIVOS_FRANJA) {
      const m = await sharp(a[archivo]).metadata();
      assert.deepStrictEqual([m.width, m.height], [375 * s, 144 * s], archivo);
    }
    assert.ok(!a['strip@2x.png'].equals(b['strip@2x.png']), 'la franja no cambió con una visita más');
    await franja.franjaPng(null, { ...base, sellos: { llenos: 12, meta: 31 } }); // barra
    assert.strictEqual(franja.medidasSellos(31).tipo, 'barra');
    assert.deepStrictEqual([franja.medidasSellos(30).tipo, franja.medidasSellos(30).filas], ['circulos', 3]);
    assert.strictEqual(franja.medidasSellos(16).filas, 2);
    assert.strictEqual(franja.medidasSellos(5).filas, 1);
    // Completo: la franja dice «¡CUPÓN LISTO!» en lugar de los sellos.
    const listo = await franja.franjaPng(null, { ...base, sellos: { llenos: 10, meta: 10 }, cupon: { premio: '$100' } });
    const casi = await franja.franjaPng(null, { ...base, sellos: { llenos: 9, meta: 10 }, cupon: { premio: '$100' } });
    assert.ok(!listo['strip@2x.png'].equals(casi['strip@2x.png']), 'la franja no cambió al completar el cupón');
    const m = await sharp(listo['strip@2x.png']).metadata();
    assert.deepStrictEqual([m.width, m.height], [750, 288]);
  });

  // ── TND ───────────────────────────────────────────────────────────────
  await t('TND', 'la tienda dice si la compra suma visita y no estima puntos', async () => {
    configA = await fijarConfig(NEG_A, { modo: 'visitas', canal_tienda: true });
    let s = await tienda.saldoParaTienda(NEG_A, null, 150);
    assert.strictEqual(s.modo, 'visitas');
    assert.strictEqual(s.puntosQueGanaria, 0);
    assert.strictEqual(s.sumaVisita, true);
    assert.strictEqual((await tienda.saldoParaTienda(NEG_A, null, 50)).sumaVisita, false);
    await inscribir(T.tnd);
    await fijarVisitas(T.tnd, 3);
    await pool.query('UPDATE rewards_accounts SET puntos_balance = 300 WHERE tenant_id = $1 AND right(telefono, 10) = $2', [NEG_A, T.tnd]);
    s = await tienda.saldoParaTienda(NEG_A, T.tnd, 150);
    assert.strictEqual(s.visitas, 3);
    assert.strictEqual(s.yaVisitoHoy, false);
    // La forma de siempre (puntos: 0) sin el saldo guardado de 300.
    assert.ok(s.puntos === 0 && s.puntosAplicables === 0 && s.descuento === 0 && !s.canjeMinimo && !s.valorPunto,
      `la tienda en visitas trae puntos: ${JSON.stringify(s)}`);
  });

  // ── PAN ───────────────────────────────────────────────────────────────
  await t('PAN', 'la caja manda el tipo de canje y ya no depende de la configuración del admin', () => {
    const html = leer('panel', 'index.html');
    assert.match(html, /rewards_canje_tipo:\s*rwCanjeAplicado\?\.tipo\s*\|\|\s*null/);
    assert.ok(html.includes("if (MODALIDAD === 'llevar' && rwClienteAsignado) rwActualizarEstimacion();"),
      'el carrito sigue exigiendo rwConfig para refrescar Rewards (la cajera no la tiene)');
    assert.ok(html.includes('id="rw-cfg-modo"'), 'falta el selector de modo en Config');
    assert.match(html, /datos\.modo = modoNuevo;/);
    assert.match(html, /rewards_pendiente\.tipo === 'premio'\s*\?\s*'Cupón de visitas'/,
      'Confirmar cobro llamaría «Rewards (10 pts)» a un cupón de visitas');
    assert.ok(!html.includes('Puntos de antes'), 'el panel sigue ofreciendo los puntos de antes');
  });

  await t('PAN', 'el widget pinta el premio, lo ofrece solo si cabe y lo retira si deja de caber', () => {
    const html = leer('panel', 'index.html');
    const corte = (desde, hasta) => {
      const i = html.indexOf(desde);
      const j = html.indexOf(hasta, i + desde.length);
      assert.ok(i >= 0 && j > i, `no encontré ${desde}`);
      return html.slice(i, j);
    };
    const ayudas = corte('let rwModoSabido = null;', '// ─── Entrada al tab');
    const pintar = corte('function rwPintarVisitasCaja(d) {', '\nfunction rwAplicarCanje()');
    const els = {};
    const el = (id) => (els[id] ||= { id, style: {}, dataset: {}, textContent: '' });
    const ctx = vm.createContext({
      document: { getElementById: el }, rwConfig: null, rwCanjeAplicado: null, quitados: 0, avisos: [],
    });
    vm.runInContext(`${ayudas}
      function rwQuitarCanje() { quitados++; rwCanjeAplicado = null; }
      function posAviso(t) { avisos.push(t); }
      ${pintar}`, ctx);
    const d = (extra) => ({ modo: 'visitas', sellos: 10, meta: 10, compra_minima: 100, suma_visita: true, ya_visito_hoy: false,
      bloques: 0, puntos: 0, valor: 0, premio: { monto: 100, disponible: true, cabe: true }, ...extra });

    ctx.rwPintarVisitasCaja(d());
    assert.strictEqual(els['rw-pos-puntos'].textContent, 'Visitas 10 de 10 · esta compra suma 1');
    assert.strictEqual(els['rw-canje-wrap'].dataset.tipo, 'premio');
    assert.strictEqual(String(els['rw-canje-wrap'].dataset.monto), '100');
    assert.strictEqual(els['rw-btn-canjear'].textContent, 'Usar cupón');
    assert.strictEqual(els['rw-btn-canjear'].style.display, '');

    ctx.rwPintarVisitasCaja(d({ premio: { monto: 100, disponible: true, cabe: false } }));
    assert.strictEqual(els['rw-btn-canjear'].style.display, 'none', 'ofreció un premio que no cabe');

    ctx.rwCanjeAplicado = { tipo: 'premio', puntos: 10, monto: 100 };
    ctx.rwPintarVisitasCaja(d({ premio: { monto: 100, disponible: true, cabe: false } }));
    assert.strictEqual(ctx.quitados, 1, 'un premio aplicado que dejó de caber debe retirarse');
    assert.match(ctx.avisos.at(-1), /Se retiró el cupón/);

    ctx.rwCanjeAplicado = null;
    // Aunque llegaran puntos (un servidor viejo), en visitas la caja no los ofrece.
    ctx.rwPintarVisitasCaja(d({ sellos: 3, ya_visito_hoy: true, premio: { monto: 100, disponible: false, cabe: false }, bloques: 1, puntos: 100, valor: 50 }));
    assert.strictEqual(els['rw-pos-puntos'].textContent, 'Visitas 3 de 10 · ya sumó la de hoy');
    assert.strictEqual(els['rw-canje-wrap'].style.display, 'none', 'en visitas la caja ofreció puntos');
  });

  await t('PAN', 'la tienda pinta la tarjeta de sellos en modo visitas', () => {
    const html = leer('panel', 'tienda.html');
    assert.ok(html.includes('function pintarVisitasRewards('), 'falta la vista de visitas en Mi cuenta');
    assert.ok(html.includes('function bloqueVisitas('), 'falta el aviso de visita en el checkout');
  });
} finally {
  if (srv) {
    srv.detener();
    await new Promise((r) => { srv.proc.once('exit', r); setTimeout(r, 3000); });
  }
  await fijarConfig(NEG_A, { modo: 'puntos' }).catch(() => {});
  await pool.query('DELETE FROM configuracion WHERE negocio_id = $1 AND clave = $2', [NEG_A, tq.CLAVE_TARJETA_QR]).catch(() => {});
  await limpiar().catch(() => {});
  await pool.query(`DELETE FROM menu_categorias WHERE negocio_id = $1 AND nombre = $2`, [NEG_A, `Visitas (test ${suf})`]).catch(() => {});
  await pool.end().catch(() => {});
}

console.log(`\nRESULTADO: ${pasadas} pasadas, ${fallidas} fallidas de ${pasadas + fallidas}`);
if (fallidas) { console.log('\nFallos:'); fallos.forEach((f) => console.log(' - ' + f)); process.exit(1); }
