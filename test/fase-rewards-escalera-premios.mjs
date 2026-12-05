// La escalera de premios de la tarjeta de visitas (migración 188, 5-dic-2026).
//
// Pedido de Mario (5-dic), al configurar su cupón: «a fuerzas me pidió
// elegir un platillo, una sola vez, no había manera de combinar por ejemplo,
// a la quinta visita recibe X, a la décima recibe Y». Propuesta aprobada el
// mismo día («Sí, ármala así»): hasta 3 premios antes del final, cada uno con
// su tipo; los cupones ganados se guardan y se usa uno por venta (la cajera
// elige); un cupón vale por hasta 5 platillos (se descuenta el más barato de
// los que lleve la venta); la tarjeta vuelve a 0 tras el final.
//
// Regla de oro: sin escalones y con un platillo, TODO queda igual.
//
// Lo que esta suite sostiene:
//
//   MIG   La 188 es aditiva, repetible, va al final del runner, nace NULL, y
//         las CHECK de la base respaldan lo que valida el servidor. La
//         reversa se niega si alguien ya la usa.
//   CFG   Cada error de captura se rechaza con su código; lo válido se limpia
//         y se guarda; un escalón nunca queda en o después de la meta.
//   EST   El estado de la tarjeta: sin escalones, el de siempre campo por
//         campo; con escalones, la vuelta, el siguiente premio y los cupones.
//   TXT   Los WhatsApp (visita sumada y «¿cuántas llevo?»).
//   VIS   Una visita (o un sello a mano) que cae en un escalón guarda su
//         cupón con la foto de su premio; sin escalones nunca.
//   CAJA  La lista de cupones para la cajera, con el platillo más barato.
//   PRE   Cobrar un cupón de escalón (no mueve visitas), elegir cuál, uno por
//         venta, y lo que una cancelación les hace a los cupones.
//   UNI   Unir una sucursal (186) lleva sus cupones a la tarjeta de la dueña.
//   WAL   Apple (pase y franja) y Google con escalera; sin ella, idénticos.
//   TAR   La tarjeta pública y la tienda: escapan, y sin escalera pintan lo
//         mismo que antes de la 188 (se compara contra f1eb6ebf).
//   HTTP  canje-disponible y la venta del mostrador con el cupón elegido.
//   PAN   El script del panel: huella, ganchos opcionales, editor y caja.
import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { createHash } from 'crypto';
import { execFileSync } from 'child_process';
import assert from 'assert';
import vm from 'vm';
import { arrancarServidor } from './lib-servidor.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const RAIZ = join(__dirname, '..');
const SEED = JSON.parse(readFileSync(join(__dirname, '.datos-prueba.json'), 'utf8'));
const PUERTO = process.env.TEST_PORT_RWESCALERA || '4802';
const leer = (...p) => readFileSync(join(RAIZ, ...p), 'utf8');
// La versión de antes de la 188, para comparar lo que no debe cambiar.
const BASE_187 = 'f1eb6ebf';
const deBase = (ruta) => {
  try { return execFileSync('git', ['show', `${BASE_187}:${ruta}`], { cwd: RAIZ, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }); }
  catch { return null; }
};

const { pool } = await import('../src/services/database.js');
const { crearTokenSesion } = await import('../src/services/session.js');
const rw = await import('../src/services/rewardsService.js');
const ap = await import('../src/services/rewardsWalletApple.js');
const gw = await import('../src/services/rewardsWalletGoogle.js');
const fr = await import('../src/services/rewardsWalletFranja.js');
const tar = await import('../src/services/rewardsTarjeta.js');
const tienda = await import('../src/services/tiendaRewards.js');
const prog = await import('../src/services/rewardsPrograma.js');

let pasadas = 0, fallidas = 0;
const fallos = [];
async function t(cat, nombre, fn) {
  try { await fn(); console.log(`  OK  [${cat}] ${nombre}`); pasadas++; }
  catch (e) { console.log(`FALLO [${cat}] ${nombre}: ${e.message}`); fallidas++; fallos.push(`[${cat}] ${nombre}: ${e.message}`); }
}
function rechazaSync(fn, codigo) {
  try { fn(); } catch (e) {
    assert.strictEqual(e.codigo || e.code, codigo, `rechazó con ${e.codigo || e.code}: ${e.message}`);
    return e;
  }
  throw new Error(`debía rechazar con ${codigo}`);
}
async function rechaza(promesa, codigo) {
  try { await promesa; } catch (e) {
    assert.strictEqual(e.codigo || e.code, codigo, `rechazó con ${e.codigo || e.code}: ${e.message}`);
    return e;
  }
  throw new Error(`debía rechazar con ${codigo}`);
}
async function rechazaMsg(promesa, re) {
  try { await promesa; } catch (e) { assert.match(e.message, re); return e; }
  throw new Error(`debía rechazar con ${re}`);
}
const tic = () => new Promise((r) => setImmediate(r));

const NEG_A = SEED.negocioA;
const NEG_B = SEED.negocioB;
const NEG_C = SEED.negocioC;
const SUPER_ID = SEED.superadminUsuarioId;
const sesion = (usuarioId, rol) => `xabor_sesion=${encodeURIComponent(crearTokenSesion({ usuarioId, negocioId: NEG_A, rol }))}`;
const ADMIN_A = sesion(SEED.adminNegocioAUsuarioId, 'admin');
const STAFF_A = sesion(SEED.staffNegocioAUsuarioId, 'staff');
const suf = Date.now().toString().slice(-6);
const TELS = [];
const usar = (n) => { const x = `86${suf}${String(n).padStart(2, '0')}`; TELS.push(x); return x; };
const FOLIO = (n) => `ES-${suf}-${n}`;
const T = {
  mig: usar(1), wa: usar(2), wa2: usar(3), vis: usar(4), vuelta: usar(5), nada: usar(6), legado: usar(7), ajuste: usar(8),
  caja: usar(9), cobro: usar(10), elige: usar(11), prod: usar(12), rev: usar(13), rev2: usar(14), grupo: usar(15),
  union: usar(16), sql: usar(17), http: usar(18), httpLeg: usar(19), tnd: usar(20),
};
// Platillos con nombre propio de la corrida: no chocan con el menú sembrado.
const CAFE = `Café Esc ${suf}`;
const PAN = `Pan Esc ${suf}`;
const COMBO = `Combo Esc ${suf}`;
const ESC = [
  { visitas: 3, tipo: 'pesos', monto: 50 },
  { visitas: 6, tipo: 'producto', productos: [CAFE, PAN] },
];
const NOMBRE_2 = `${CAFE} o ${PAN} gratis`;

// ── Fixtures ────────────────────────────────────────────────────────────
async function fijarModulo(negocioId, modulo, estado = 'activo') {
  await pool.query(`INSERT INTO negocio_modulos (negocio_id, modulo, estado) VALUES ($1,$2,$3)
    ON CONFLICT (negocio_id, modulo) DO UPDATE SET estado = $3`, [negocioId, modulo, estado]);
}
const PREMIO_PESOS = {
  visitas_premio_tipo: 'pesos', visitas_premio_porcentaje: null, visitas_premio_tope: null,
  visitas_premio_producto: null, visitas_premio_nombre: null,
};
async function fijarConfig(negocioId, extra = {}) {
  const c = {
    activo: true, monto_por_punto: 10, puntos_por_peso: 0.5, canje_minimo: 100,
    canal_mostrador: true, canal_whatsapp: true, canal_telefono: true, canal_rappi: false, canal_tienda: true,
    vigencia_dias: null, modo: 'visitas', visitas_meta: 10, visitas_premio: 100, visitas_compra_minima: 100,
    puntos_canje_hasta: null, nombre_programa: 'Programa Escalera', ...PREMIO_PESOS,
    visitas_escalones: null, visitas_premio_productos: null, ...extra,
  };
  const cols = Object.keys(c);
  await pool.query(
    `INSERT INTO rewards_config (tenant_id, ${cols.join(', ')}) VALUES ($1, ${cols.map((_, i) => `$${i + 2}`).join(', ')})
     ON CONFLICT (tenant_id) DO UPDATE SET ${cols.map((k, i) => `${k} = $${i + 2}`).join(', ')}`,
    // jsonb: un arreglo de JS iría como arreglo de Postgres.
    [negocioId, ...cols.map((k) => (Array.isArray(c[k]) ? JSON.stringify(c[k]) : c[k]))]);
}
const inscribir = (tel, negocio, nombre = 'Cliente Escalera') =>
  rw.inscribirCliente({ negocioId: negocio, telefono: tel, nombre, origen: 'caja' }).then((r) => r.cuenta);
async function cuentaDe(tel, negocio) {
  return (await pool.query(
    `SELECT * FROM rewards_accounts WHERE tenant_id = $1 AND right(telefono, 10) = $2 ORDER BY id LIMIT 1`,
    [negocio, tel])).rows[0] || null;
}
const fijarVisitas = (tel, negocio, visitas) => pool.query(
  `UPDATE rewards_accounts SET visitas_balance = $3 WHERE tenant_id = $1 AND right(telefono, 10) = $2`,
  [negocio, tel, visitas]);
const movsDe = async (folio) => (await pool.query(
  `SELECT * FROM rewards_movements WHERE folio_venta = $1 ORDER BY id`, [folio])).rows;
const cuponesDe = async (accountId) => (await pool.query(
  'SELECT * FROM rewards_cupones WHERE account_id = $1 ORDER BY id', [accountId])).rows;
const cupon = async (id) => (await pool.query('SELECT * FROM rewards_cupones WHERE id = $1', [id])).rows[0];
async function darCupon(acc, { escalon = 1, visitas = 3, premio = { visitas: 3, tipo: 'pesos', monto: 50 }, ...extra } = {}) {
  const cols = ['tenant_id', 'account_id', 'escalon', 'visitas', 'premio', ...Object.keys(extra)];
  const vals = [acc.tenant_id, acc.id, escalon, visitas, JSON.stringify(premio), ...Object.values(extra)];
  const { rows: [f] } = await pool.query(
    `INSERT INTO rewards_cupones (${cols.join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING *`, vals);
  return f;
}
async function pedidoEn(negocio, folio, datos, estado = 'nuevo') {
  await pool.query(
    `INSERT INTO pedidos_activos (folio, negocio_id, estado, datos, created_at, updated_at) VALUES ($1, $2, $3, $4, NOW(), NOW())`,
    [folio, negocio, estado, JSON.stringify(datos)]);
}
const pedido = async (folio) => (await pool.query('SELECT * FROM pedidos_activos WHERE folio = $1', [folio])).rows[0];
const venta = (tel, total = 150) => ({ total, canal: 'presencial', cliente: { telefono: tel, nombre: 'Cliente Escalera' } });
const ventaPremio = (tel, total, items) => ({
  total, canal: 'presencial', cliente: { telefono: tel, nombre: 'Cliente Escalera' }, items,
  rewards_pendiente: { tipo: 'premio', telefono: tel },
});
const TORTA = (precio = 200) => ({ nombre: 'Torta', cantidad: 1, precio_unitario: precio });
async function productoMenu(negocio, nombre, precio, categoriaId = null) {
  const { rows: [p] } = await pool.query(
    `INSERT INTO menu_productos (negocio_id, categoria_id, nombre, precio, disponible, agotado, orden)
     VALUES ($1, $2, $3, $4, TRUE, FALSE, 1) RETURNING id`, [negocio, categoriaId, nombre, precio]);
  return p.id;
}

async function limpiar() {
  const todos = TELS.flatMap((x) => [x, `52${x}`, `521${x}`]);
  const q = async (sql, p) => { try { await pool.query(sql, p); } catch { /* sigue */ } };
  await q('DELETE FROM rewards_programa_sucursales WHERE negocio_id = ANY($1::uuid[])', [[NEG_B, NEG_C]]);
  await q(`DELETE FROM rewards_movements WHERE folio_venta LIKE $1`, [`ES-${suf}-%`]);
  await q(`DELETE FROM rewards_movements WHERE account_id IN (SELECT id FROM rewards_accounts WHERE telefono = ANY($1))`, [todos]);
  await q(`DELETE FROM rewards_bitacora WHERE account_id IN (SELECT id FROM rewards_accounts WHERE telefono = ANY($1))`, [todos]);
  await q(`DELETE FROM rewards_cupones WHERE account_id IN (SELECT id FROM rewards_accounts WHERE telefono = ANY($1))`, [todos]);
  await q(`DELETE FROM rewards_tarjetas WHERE telefono = ANY($1)`, [todos]);
  await q(`DELETE FROM rewards_accounts WHERE telefono = ANY($1)`, [todos]);
  await q(`DELETE FROM clientes_negocio WHERE telefono = ANY($1)`, [todos]);
  await q(`DELETE FROM pedidos WHERE folio LIKE $1`, [`ES-${suf}-%`]);
  await q(`DELETE FROM pedidos_activos WHERE folio LIKE $1`, [`ES-${suf}-%`]);
  await q(`DELETE FROM pedidos_activos WHERE datos->'cliente'->>'telefono' = ANY($1)`, [todos]);
  await q(`DELETE FROM clientes WHERE telefono = ANY($1)`, [todos]);
  await q(`DELETE FROM menu_productos WHERE nombre ILIKE $1`, [`% esc ${suf}`]);
  await q(`DELETE FROM menu_categorias WHERE nombre = $1`, [`Escalera (test ${suf})`]);
}

let srv = null;
let BASE = '';
const api = (ruta, opts = {}, ck = ADMIN_A) => fetch(BASE + ruta, {
  ...opts, headers: { 'Content-Type': 'application/json', Cookie: ck, ...(opts.headers || {}) },
});

// Configuraciones como las devuelve la base (la 187 no traía las llaves de la 188).
const CFG = { nombre_programa: 'Mapolato Rewards', modo: 'visitas', visitas_meta: 10, visitas_premio: 100, visitas_compra_minima: 100, ...PREMIO_PESOS };
const CFG_NULOS = { ...CFG, visitas_escalones: null, visitas_premio_productos: null };
const CFG_ESC = { ...CFG_NULOS, visitas_escalones: ESC };
const FILA = { id: 77, escalon: 1, visitas: 3, premio: { visitas: 3, tipo: 'pesos', monto: 50 }, ganado_at: '2026-12-05T12:00:00.000Z' };

try {
  await limpiar();
  for (const n of [NEG_A, NEG_B, NEG_C]) await fijarModulo(n, 'rewards');
  await fijarModulo(NEG_A, 'pos');
  await fijarModulo(NEG_A, 'caja');
  await fijarConfig(NEG_A);
  await fijarConfig(NEG_B);

  // ── MIG ───────────────────────────────────────────────────────────────
  await t('MIG', 'la 188 es aditiva, repetible y va al final del runner', () => {
    const runner = leer('scripts', 'predeploy-run-032-033.mjs');
    const inicio = runner.indexOf('const SCRIPTS = [');
    const nombres = [...runner.slice(inicio, runner.indexOf('];', inicio)).matchAll(/'(\d{3}-[a-z][a-z0-9-]*)'/g)].map((m) => m[1]);
    assert.deepStrictEqual(nombres.slice(-2), ['187-rewards-premio-tipos', '188-rewards-escalera-premios'], `el final es ${nombres.slice(-2).join(', ')}`);
    const pd = leer('scripts', 'predeploy-188-rewards-escalera-premios.mjs');
    assert.ok(pd.includes('188_rewards_escalera_premios.sql') && pd.includes("'rewards-escalera-188'"), 'el predeploy no aplica la 188 con su candado');
    const sql = leer('migrations', '188_rewards_escalera_premios.sql').replace(/--[^\n]*/g, '');
    // «ON DELETE CASCADE / SET NULL» de una llave foránea no borra nada hoy.
    assert.ok(!/\b(DROP|DELETE|TRUNCATE|UPDATE)\b/i.test(sql.replace(/\bON DELETE (CASCADE|SET NULL)\b/gi, '')), 'la 188 no es aditiva');
    for (const a of sql.match(/ALTER TABLE[^;]*;/g) || []) {
      assert.ok(/ADD COLUMN IF NOT EXISTS|ADD CONSTRAINT rewards_config_escalera_valida/.test(a), `ALTER que no agrega: ${a.slice(0, 80)}`);
    }
    assert.ok(/CREATE TABLE IF NOT EXISTS rewards_cupones/.test(sql), 'la tabla no es repetible');
    assert.ok((sql.match(/CREATE INDEX/g) || []).length === (sql.match(/CREATE INDEX IF NOT EXISTS/g) || []).length, 'un índice no es repetible');
    assert.ok(/IF NOT EXISTS \(SELECT 1 FROM pg_constraint WHERE conname = 'rewards_config_escalera_valida'\)/.test(sql), 'la CHECK no es repetible');
  });

  await t('MIG', 'las columnas nacen NULL (nadie cambia) y la reversa revisa antes de borrar', async () => {
    const { rows } = await pool.query(
      `SELECT column_name, column_default, is_nullable FROM information_schema.columns
        WHERE table_name = 'rewards_config' AND column_name IN ('visitas_escalones', 'visitas_premio_productos') ORDER BY 1`);
    assert.deepStrictEqual(rows.map((r) => [r.column_name, r.column_default, r.is_nullable]),
      [['visitas_escalones', null, 'YES'], ['visitas_premio_productos', null, 'YES']]);
    const down = leer('migrations', '188_rewards_escalera_premios_down.sql');
    assert.ok(/visitas_escalones IS NOT NULL OR visitas_premio_productos IS NOT NULL\)[\s\S]*RAISE EXCEPTION/.test(down), 'la reversa borraría escaleras en uso');
    assert.ok(/EXISTS \(SELECT 1 FROM rewards_cupones\)[\s\S]*RAISE EXCEPTION/.test(down), 'la reversa borraría cupones ganados');
    assert.ok(down.lastIndexOf('RAISE EXCEPTION') < down.indexOf('DROP TABLE'), 'la reversa borra antes de revisar');
  });

  await t('MIG', 'las CHECK de la base respaldan lo que valida el servidor', async () => {
    const acc = await inscribir(T.mig, NEG_A);
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      const intento = async (sql, params = []) => {
        await c.query('SAVEPOINT s');
        try { await c.query(sql, params); await c.query('RELEASE SAVEPOINT s'); return null; }
        catch (e) { await c.query('ROLLBACK TO SAVEPOINT s'); return e.code; }
      };
      const cfg = (set) => intento(`UPDATE rewards_config SET ${set} WHERE tenant_id = $1`, [NEG_A]);
      assert.strictEqual(await cfg(`visitas_escalones = '{"visitas": 3}'`), '23514', 'aceptó escalones que no son lista');
      assert.strictEqual(await cfg(`visitas_escalones = '[]'`), '23514', 'aceptó una lista vacía (debe ser NULL)');
      assert.strictEqual(await cfg(`visitas_escalones = '[1,2,3,4]'`), '23514', 'aceptó 4 escalones');
      assert.strictEqual(await cfg(`visitas_premio_productos = '["A"]'`), '23514', 'aceptó una lista de un platillo');
      assert.strictEqual(await cfg(`visitas_premio_productos = '["A","B","C","D","E","F"]'`), '23514', 'aceptó 6 platillos');
      assert.strictEqual(await cfg(`visitas_escalones = '[{"visitas":3}]', visitas_premio_productos = '["A","B"]'`), null);
      const fila = (escalon, visitas, premio, extra = '') => intento(
        `INSERT INTO rewards_cupones (tenant_id, account_id, escalon, visitas, premio${extra ? ', canjeado_at, revocado_at' : ''})
         VALUES ($1, $2, $3, $4, $5${extra})`, [NEG_A, acc.id, escalon, visitas, premio]);
      assert.strictEqual(await fila(4, 3, '{}'), '23514', 'aceptó un cuarto escalón');
      assert.strictEqual(await fila(1, 50, '{}'), '23514', 'aceptó 50 visitas');
      assert.strictEqual(await fila(1, 3, '[]'), '23514', 'aceptó un premio que no es objeto');
      assert.strictEqual(await fila(1, 3, '{}', ', NOW(), NOW()'), '23514', 'aceptó un cupón cobrado Y revocado');
      assert.strictEqual(await fila(1, 3, '{"tipo":"pesos","monto":50}'), null);
    } finally {
      await c.query('ROLLBACK').catch(() => {});
      c.release();
    }
  });

  // ── CFG ───────────────────────────────────────────────────────────────
  await t('CFG', 'cada error de captura de un escalón se rechaza con su código', () => {
    const n = rw.normalizarEscalones;
    const p = (x) => ({ visitas: 3, tipo: 'pesos', monto: 50, ...x });
    rechazaSync(() => n('x'), 'ESCALONES_INVALIDOS');
    rechazaSync(() => n([p({ visitas: 1 }), p({ visitas: 2 }), p({ visitas: 3 }), p({ visitas: 4 })]), 'ESCALONES_INVALIDOS');
    for (const v of [0, 50, 2.5, 'tres', null]) rechazaSync(() => n([p({ visitas: v })]), 'ESCALON_VISITAS_INVALIDAS');
    rechazaSync(() => n([p({ tipo: 'regalo' })]), 'ESCALON_TIPO_INVALIDO');
    rechazaSync(() => n([p({ monto: 0 })]), 'ESCALON_MONTO_INVALIDO');
    rechazaSync(() => n([p({ monto: 100001 })]), 'ESCALON_MONTO_INVALIDO');
    rechazaSync(() => n([{ visitas: 3, tipo: 'porcentaje', porcentaje: 0, tope: 50 }]), 'ESCALON_PORCENTAJE_INVALIDO');
    rechazaSync(() => n([{ visitas: 3, tipo: 'porcentaje', porcentaje: 101, tope: 50 }]), 'ESCALON_PORCENTAJE_INVALIDO');
    rechazaSync(() => n([{ visitas: 3, tipo: 'porcentaje', porcentaje: 15 }]), 'ESCALON_TOPE_INVALIDO');
    rechazaSync(() => n([{ visitas: 3, tipo: 'porcentaje', porcentaje: 15, tope: 0 }]), 'ESCALON_TOPE_INVALIDO');
    rechazaSync(() => n([{ visitas: 3, tipo: 'producto', productos: [] }]), 'ESCALON_PRODUCTO_FALTA');
    rechazaSync(() => n([{ visitas: 3, tipo: 'producto', productos: ['  ', ''] }]), 'ESCALON_PRODUCTO_FALTA');
    rechazaSync(() => n([{ visitas: 3, tipo: 'producto', productos: ['A', 'B', 'C', 'D', 'E', 'F'] }]), 'ESCALON_PRODUCTO_INVALIDO');
    rechazaSync(() => n([{ visitas: 3, tipo: 'producto', productos: 'Café' }]), 'ESCALON_PRODUCTO_INVALIDO');
    rechazaSync(() => n([{ visitas: 3, tipo: 'producto', productos: ['x'.repeat(151)] }]), 'ESCALON_PRODUCTO_INVALIDO');
    rechazaSync(() => n([p({ nombre: 'x'.repeat(41) })]), 'ESCALON_NOMBRE_INVALIDO');
    rechazaSync(() => n([p({ visitas: 4 }), p({ visitas: 4, monto: 20 })]), 'ESCALON_VISITAS_REPETIDAS');
    rechazaSync(() => rw.normalizarConfigVisitas({ visitas_premio_productos: ['A', 'B', 'C', 'D', 'E', 'F'] }), 'PREMIO_PRODUCTOS_INVALIDOS');
    rechazaSync(() => rw.normalizarConfigVisitas({ visitas_premio_productos: 'A' }), 'PREMIO_PRODUCTOS_INVALIDOS');
  });

  await t('CFG', 'lo válido se limpia: en orden, solo lo que el tipo usa, platillos sin repetir', () => {
    assert.deepStrictEqual(rw.normalizarEscalones([
      { visitas: '6', tipo: 'producto', productos: [' Café   X ', 'cafe x', 'Pan', ''], nombre: '  Desayuno   gratis ', monto: 99 },
      { visitas: 3, tipo: 'pesos', monto: '50', porcentaje: 10, productos: ['x'], nombre: '   ' },
      { visitas: 2, tipo: 'porcentaje', porcentaje: '15', tope: '80' },
    ]), [
      { visitas: 2, tipo: 'porcentaje', porcentaje: 15, tope: 80 },
      { visitas: 3, tipo: 'pesos', monto: 50 },
      { visitas: 6, tipo: 'producto', productos: ['Café X', 'Pan'], nombre: 'Desayuno gratis' },
    ]);
    for (const vacio of [null, undefined, '', []]) assert.strictEqual(rw.normalizarEscalones(vacio), null, `${JSON.stringify(vacio)} no quedó en null`);
    const n = rw.normalizarConfigVisitas;
    assert.deepStrictEqual(n({ visitas_premio_productos: ['Café', ' cafe '] }), { visitas_premio_productos: null, visitas_premio_producto: 'Café' },
      'un solo platillo (repetido) debe quedar como el de siempre');
    assert.deepStrictEqual(n({ visitas_premio_productos: ['A', 'B'] }), { visitas_premio_productos: ['A', 'B'], visitas_premio_producto: 'A' });
    assert.deepStrictEqual(n({ visitas_premio_productos: [] }), { visitas_premio_productos: null });
    assert.deepStrictEqual(n({ visitas_premio_tipo: 'producto', visitas_premio_productos: ['A', 'B'] }),
      { visitas_premio_productos: ['A', 'B'], visitas_premio_producto: 'A', visitas_premio_tipo: 'producto' });
  });

  await t('CFG', 'guardar persiste la escalera; un escalón nunca queda en la meta o después', async () => {
    const g = await rw.actualizarConfig(NEG_A, { visitas_escalones: ESC, visitas_premio_tipo: 'producto', visitas_premio_productos: [CAFE, PAN] });
    assert.deepStrictEqual(g.visitas_escalones, ESC);
    assert.deepStrictEqual(g.visitas_premio_productos, [CAFE, PAN]);
    assert.strictEqual(g.visitas_premio_producto, CAFE, 'el primer platillo no quedó en la columna de la 187');
    await rechaza(rw.actualizarConfig(NEG_A, { visitas_escalones: [{ visitas: 10, tipo: 'pesos', monto: 5 }] }), 'ESCALON_FUERA_DE_META');
    await rechaza(rw.actualizarConfig(NEG_A, { visitas_meta: 6 }), 'ESCALON_FUERA_DE_META');
    const sigue = await rw.obtenerConfig(NEG_A);
    assert.strictEqual(sigue.visitas_meta, 10, 'bajar la meta debajo de un escalón se guardó');
    assert.deepStrictEqual(sigue.visitas_escalones, ESC, 'un rechazo borró la escalera');
    const juntos = await rw.actualizarConfig(NEG_A, { visitas_meta: 12, visitas_escalones: [{ visitas: 11, tipo: 'pesos', monto: 20 }] });
    assert.strictEqual(juntos.visitas_meta, 12);
    const uno = await rw.actualizarConfig(NEG_A, { visitas_premio_productos: [CAFE] });
    assert.strictEqual(uno.visitas_premio_productos, null, 'un platillo debe dejar la lista vacía');
    assert.strictEqual(uno.visitas_premio_producto, CAFE);
    const sin = await rw.actualizarConfig(NEG_A, { visitas_escalones: null });
    assert.strictEqual(sin.visitas_escalones, null, 'quitar los escalones no los quitó');
    await fijarConfig(NEG_A);
  });

  // ── EST ───────────────────────────────────────────────────────────────
  await t('EST', 'regla de oro: sin escalones, el estado de siempre campo por campo', () => {
    for (const B of [0, 4, 9, 10, 13, 25]) {
      const e = rw.estadoVisitas(B, CFG);
      const fin = Math.floor(B / 10);
      const { visitas, meta, premios, sellos, faltan, premio, compraMinima } = e;
      assert.deepStrictEqual({ visitas, meta, premios, sellos, faltan, premio, compraMinima },
        { visitas: B, meta: 10, premios: fin, sellos: Math.min(B, 10), faltan: fin > 0 ? 0 : 10 - B, premio: 100, compraMinima: 100 }, `con ${B}`);
      assert.strictEqual(e.escalera, false); assert.strictEqual(e.siguiente, null);
      assert.deepStrictEqual(e.cupones.map((c) => c.id), Array(fin).fill('final'));
      assert.deepStrictEqual(rw.estadoVisitas(B, CFG_NULOS), e, 'las columnas nuevas en NULL cambiaron el estado');
      assert.strictEqual(rw.conEscalera(e), false);
    }
    const prod = { ...CFG, visitas_premio_tipo: 'producto', visitas_premio_producto: 'Café Americano' };
    const de187 = { tipo: 'producto', nombre: 'Café Americano gratis', corto: 'GRATIS', clasico: false,
      condicion: 'Pide Café Americano en caja y no se cobra.', monto: null, porcentaje: null, tope: null, producto: 'Café Americano' };
    assert.deepStrictEqual(rw.premioVisitas(prod), de187, 'el premio de un platillo cambió de forma');
    assert.deepStrictEqual(rw.premioVisitas({ ...prod, visitas_premio_productos: null }), de187);
  });

  await t('EST', 'con escalones: la vuelta, el siguiente premio y los cupones', () => {
    const e0 = rw.estadoVisitas(0, CFG_ESC);
    assert.strictEqual(e0.escalera, true); assert.strictEqual(e0.sellos, 0); assert.strictEqual(e0.premios, 0);
    assert.deepStrictEqual(e0.siguiente, { visitas: 3, faltan: 3, premio: rw.armarPremio({ tipo: 'pesos', monto: 50 }), final: false });
    assert.deepStrictEqual(e0.escalones.map((s) => [s.visitas, s.premio.nombre, !!s.final]),
      [[3, '$50 de descuento', false], [6, NOMBRE_2, false], [10, '$100 de descuento', true]]);
    const e3 = rw.estadoVisitas(3, CFG_ESC);
    assert.strictEqual(e3.sellos, 3); assert.strictEqual(e3.siguiente.visitas, 6); assert.strictEqual(e3.siguiente.premio.nombre, NOMBRE_2);
    const e7 = rw.estadoVisitas(7, CFG_ESC);
    assert.deepStrictEqual([e7.siguiente.visitas, e7.siguiente.faltan, e7.siguiente.final], [10, 3, true]);
    const e10 = rw.estadoVisitas(10, CFG_ESC);
    assert.strictEqual(e10.sellos, 0, 'la tarjeta no volvió a empezar tras el final');
    assert.strictEqual(e10.premios, 1); assert.deepStrictEqual(e10.cupones.map((c) => c.id), ['final']);
    assert.deepStrictEqual([e10.siguiente.visitas, e10.siguiente.faltan], [3, 3]);
    const e23 = rw.estadoVisitas(23, CFG_ESC, [FILA]);
    assert.strictEqual(e23.sellos, 3); assert.strictEqual(e23.premios, 3);
    assert.deepStrictEqual(e23.cupones.map((c) => c.id), ['final', 'final', 77], 'los finales van primero');
    assert.strictEqual(e23.cupones[2].premio.nombre, '$50 de descuento');
    // La escalera también la marca un cupón guardado aunque ya no haya escalones.
    assert.strictEqual(rw.conEscalera(rw.estadoVisitas(4, CFG, [FILA])), true);
    assert.strictEqual(rw.conEscalera(e0), true);
    assert.deepStrictEqual(rw.siguientePremioDe(rw.estadoVisitas(4, CFG_ESC)),
      { nombre: NOMBRE_2, faltan: 2, condicion: `Pide ${CAFE} o ${PAN} en caja y no se cobra.` });
    assert.deepStrictEqual(rw.siguientePremioDe(rw.estadoVisitas(4, CFG)), { nombre: '$100 de descuento', faltan: 6, condicion: null });
    assert.strictEqual(rw.siguientePremioDe(rw.estadoVisitas(10, CFG)), null);
    const raros = { ...CFG_NULOS, visitas_escalones: [12, 2, 4, 5, 7].map((v) => ({ visitas: v, tipo: 'pesos', monto: v })) };
    assert.deepStrictEqual(rw.escalonesDe(raros).map((s) => s.visitas), [2, 4, 5], 'fuera de la meta, en desorden o de más');
    // Un escalón en la meta o después (la meta se bajó a mano en la base) no
    // cuenta: el premio de esa visita es el final.
    const fuera = { ...CFG_NULOS, visitas_escalones: [12, 10, 4].map((v) => ({ visitas: v, tipo: 'pesos', monto: v })) };
    assert.deepStrictEqual(rw.escalonesDe(fuera).map((s) => s.visitas), [4], 'un escalón en la meta o después contó');
    assert.deepStrictEqual(rw.estadoVisitas(5, fuera).siguiente, { visitas: 10, faltan: 5, premio: rw.premioVisitas(fuera), final: true });
  });

  await t('EST', 'varios platillos: la lista legible y el más barato de la venta', () => {
    const p = rw.armarPremio({ tipo: 'producto', productos: ['A', 'B', 'C'] });
    assert.strictEqual(p.producto, 'A, B o C'); assert.deepStrictEqual(p.productos, ['A', 'B', 'C']);
    assert.strictEqual(p.nombre, 'A, B o C gratis'); assert.strictEqual(p.condicion, 'Pide A, B o C en caja y no se cobra.');
    assert.ok(!('productos' in rw.armarPremio({ tipo: 'producto', productos: ['A'] })), 'con un platillo el premio ganó una llave');
    const items = [{ nombre: 'a', cantidad: 2, precio_unitario: 55, precio_base: 45 }, { nombre: 'B', cantidad: 1, precio_unitario: 30 }, TORTA(120)];
    assert.deepStrictEqual(rw.montoPremioEnVenta(p, { total: 300, items }), { monto: 30, cabe: true }, 'no tomó el más barato');
    assert.deepStrictEqual(rw.montoPremioEnVenta(p, { total: 300, items: [items[0], items[2]] }), { monto: 45, cabe: true });
    assert.deepStrictEqual(rw.montoPremioEnVenta(p, { total: 300, items: [items[2]] }),
      { monto: 0, cabe: false, motivo: 'Agrega A, B o C a la venta para usar el cupón' });
    assert.strictEqual(rw.premioVisitas({ ...CFG, visitas_premio_tipo: 'producto', visitas_premio_producto: 'A', visitas_premio_productos: ['A', 'B'] }).producto, 'A o B');
  });

  // ── TXT ───────────────────────────────────────────────────────────────
  await t('TXT', 'el aviso de visita: sin escalera el de siempre; con ella, el cupón ganado o el que sigue', () => {
    assert.strictEqual(rw.textoVisitaSumada(CFG, rw.estadoVisitas(4, CFG)),
      '🎉 ¡Sumaste una visita en Mapolato Rewards! Llevas *4 de 10*.\n\nTe faltan *6 visitas* para tu cupón de $100.');
    assert.strictEqual(rw.textoVisitaSumada(CFG, rw.estadoVisitas(10, CFG)),
      '🎉 ¡Completaste tu tarjeta de Mapolato Rewards! Llevas *10 de 10 visitas*.\n\nTu cupón de *$100* está listo: pídelo en caja en tu próxima visita.');
    const ganado = [{ premio: rw.armarPremio({ tipo: 'pesos', monto: 50 }) }];
    assert.strictEqual(rw.textoVisitaSumada(CFG_ESC, rw.estadoVisitas(3, CFG_ESC), ganado),
      `🎉 ¡Ganaste tu cupón de *$50* en Mapolato Rewards! Llevas *3 de 10 visitas*.\n\nPídelo en caja en tu próxima visita.\n\nTe faltan *3 visitas* para tu cupón «${NOMBRE_2}».`);
    assert.strictEqual(rw.textoVisitaSumada(CFG_ESC, rw.estadoVisitas(4, CFG_ESC)),
      `🎉 ¡Sumaste una visita en Mapolato Rewards! Llevas *4 de 10*.\n\nTe faltan *2 visitas* para tu cupón «${NOMBRE_2}».`);
    assert.strictEqual(rw.textoVisitaSumada(CFG_ESC, rw.estadoVisitas(9, CFG_ESC)),
      '🎉 ¡Sumaste una visita en Mapolato Rewards! Llevas *9 de 10*.\n\nTe falta *1 visita* para tu cupón de $100.');
    assert.strictEqual(rw.textoVisitaSumada(CFG_ESC, rw.estadoVisitas(10, CFG_ESC)),
      '🎉 ¡Completaste tu tarjeta de Mapolato Rewards!\n\nTu cupón de *$100* está listo: pídelo en caja en tu próxima visita. Tu tarjeta vuelve a empezar.');
  });

  await t('TXT', '«¿cuántas llevo?» por WhatsApp dice los cupones guardados y el siguiente premio', async () => {
    await fijarConfig(NEG_A, { visitas_escalones: ESC });
    const acc = await inscribir(T.wa, NEG_A); await fijarVisitas(T.wa, NEG_A, 4);
    assert.strictEqual(await rw.textoPuntosWhatsApp(NEG_A, T.wa),
      `🏆 Tu tarjeta de Programa Escalera:\n\n*4 de 10 visitas*\nTe faltan *2 visitas* para tu cupón «${NOMBRE_2}».`);
    await darCupon(acc);
    assert.strictEqual(await rw.textoPuntosWhatsApp(NEG_A, T.wa),
      `🏆 Tu tarjeta de Programa Escalera:\n\n*4 de 10 visitas*\nTu cupón de *$50* está listo. Pídelo en caja.\nTe faltan *2 visitas* para tu cupón «${NOMBRE_2}».`);
    await darCupon(acc, { escalon: 2, visitas: 6, premio: { visitas: 6, tipo: 'pesos', monto: 20, nombre: 'Postre' } });
    assert.match(await rw.textoPuntosWhatsApp(NEG_A, T.wa), /Tienes 2 cupones listos: \*«\$50 de descuento»\*, \*«Postre»\*\. Pide uno en cada visita\./);
    // Sin escalera y sin cupones guardados, el texto de siempre.
    await fijarConfig(NEG_A);
    await inscribir(T.wa2, NEG_A); await fijarVisitas(T.wa2, NEG_A, 4);
    assert.strictEqual(await rw.textoPuntosWhatsApp(NEG_A, T.wa2),
      '🏆 Tu tarjeta de Programa Escalera:\n\n*4 de 10 visitas*\nTe faltan *6 visitas* para tu cupón de $100.');
  });

  // ── VIS ───────────────────────────────────────────────────────────────
  await fijarConfig(NEG_A, { visitas_escalones: ESC });

  await t('VIS', 'una visita que cae en un escalón guarda su cupón con la foto de su premio', async () => {
    await inscribir(T.vis, NEG_A); await fijarVisitas(T.vis, NEG_A, 2);
    const r = await rw.acumularPuntos(FOLIO('v1'), venta(T.vis), NEG_A);
    assert.deepStrictEqual(r?.cuponesGanados?.map((c) => c.nombre), ['$50 de descuento'], JSON.stringify(r));
    const acc = await cuentaDe(T.vis, NEG_A);
    const [f] = await cuponesDe(acc.id);
    const [mov] = (await movsDe(FOLIO('v1'))).filter((m) => m.tipo === 'visita');
    assert.deepStrictEqual(
      { tenant: f.tenant_id, escalon: f.escalon, visitas: f.visitas, premio: f.premio, folio: f.ganado_folio, mov: Number(f.ganado_movimiento_id), suc: f.ganado_sucursal },
      { tenant: NEG_A, escalon: 1, visitas: 3, premio: { visitas: 3, tipo: 'pesos', monto: 50 }, folio: FOLIO('v1'), mov: Number(mov.id), suc: NEG_A });
    assert.strictEqual(Number(r.cuponesGanados[0].id), Number(f.id));
    // Editar la escalera después no cambia el cupón que ya se ganó.
    await fijarConfig(NEG_A, { visitas_escalones: [{ visitas: 3, tipo: 'pesos', monto: 80 }, ESC[1]] });
    const e = await rw.estadoVisitasDeCuenta(acc, await rw.obtenerConfig(NEG_A));
    assert.strictEqual(e.cupones.find((c) => !c.final).premio.monto, 50, 'el cupón ganado cambió con la configuración');
    await fijarConfig(NEG_A, { visitas_escalones: ESC });
  });

  await t('VIS', 'fuera de un escalón no hay cupón; en la segunda vuelta sí', async () => {
    await inscribir(T.nada, NEG_A); await fijarVisitas(T.nada, NEG_A, 3);
    const r = await rw.acumularPuntos(FOLIO('v2'), venta(T.nada), NEG_A);
    assert.strictEqual(r?.visitas, 1); assert.ok(!('cuponesGanados' in r), JSON.stringify(r));
    assert.strictEqual((await cuponesDe((await cuentaDe(T.nada, NEG_A)).id)).length, 0);
    await inscribir(T.vuelta, NEG_A); await fijarVisitas(T.vuelta, NEG_A, 12);
    const r2 = await rw.acumularPuntos(FOLIO('v3'), venta(T.vuelta), NEG_A);
    assert.strictEqual(r2?.cuponesGanados?.length, 1, 'la visita 13 (3 de la segunda vuelta) no dio el cupón');
  });

  await t('VIS', 'sin escalones una visita nunca guarda cupones (y responde lo de siempre)', async () => {
    await fijarConfig(NEG_A);
    await inscribir(T.legado, NEG_A); await fijarVisitas(T.legado, NEG_A, 2);
    const r = await rw.acumularPuntos(FOLIO('v4'), venta(T.legado), NEG_A);
    assert.deepStrictEqual(Object.keys(r).sort(), ['premioListo', 'telefono', 'visitas', 'visitasBalance'], JSON.stringify(r));
    assert.strictEqual((await cuponesDe((await cuentaDe(T.legado, NEG_A)).id)).length, 0);
    await fijarConfig(NEG_A, { visitas_escalones: ESC });
  });

  await t('VIS', 'un sello puesto a mano da los cupones que cruza; quitar sellos no los quita', async () => {
    await inscribir(T.ajuste, NEG_A);
    const acc = await cuentaDe(T.ajuste, NEG_A);
    const r = await rw.ajustarVisitasManual(acc.telefono, 7, 'ajuste_positivo', 'sellos olvidados', 'prueba', NEG_A);
    assert.deepStrictEqual(r.cuponesGanados.map((c) => c.nombre), ['$50 de descuento', NOMBRE_2]);
    const filas = await cuponesDe(acc.id);
    assert.deepStrictEqual(filas.map((f) => [f.escalon, f.ganado_folio, f.ganado_sucursal]), [[1, null, NEG_A], [2, null, NEG_A]]);
    assert.ok(filas.every((f) => f.ganado_movimiento_id != null), 'el cupón no dice qué ajuste lo dio');
    const menos = await rw.ajustarVisitasManual(acc.telefono, 5, 'ajuste_negativo', 'corrección', 'prueba', NEG_A);
    assert.ok(!('cuponesGanados' in menos));
    assert.strictEqual((await cuponesDe(acc.id)).filter((f) => !f.revocado_at).length, 2, 'quitar sellos quitó cupones');
  });

  // ── CAJA ──────────────────────────────────────────────────────────────
  const { rows: [categoria] } = await pool.query(
    `INSERT INTO menu_categorias (negocio_id, nombre, activa, orden) VALUES ($1, $2, TRUE, 988) RETURNING id`,
    [NEG_A, `Escalera (test ${suf})`]);
  await productoMenu(NEG_A, CAFE, 40, categoria.id);
  await productoMenu(NEG_A, PAN, 30, categoria.id);
  const ID_COMBO = await productoMenu(NEG_A, COMBO, 200, categoria.id);

  await t('CAJA', 'la cajera ve cada cupón con su monto, el final primero y el platillo más barato', async () => {
    await inscribir(T.caja, NEG_A); await fijarVisitas(T.caja, NEG_A, 10);
    const acc = await cuentaDe(T.caja, NEG_A);
    const f = await darCupon(acc, { escalon: 2, visitas: 6, premio: { visitas: 6, tipo: 'producto', productos: [CAFE, PAN] } });
    const cfg = await rw.obtenerConfig(NEG_A);
    const d = await rw.disponibleEnCaja(acc, 300, cfg, NEG_A, { productos: [CAFE.toUpperCase(), PAN, 'Torta'] });
    assert.strictEqual(d.escalera, true); assert.strictEqual(d.premio.cupon, 'final');
    assert.strictEqual(d.premio.monto, 100); assert.strictEqual(d.premio.cabe, true);
    assert.deepStrictEqual(d.cupones, [
      { id: 'final', final: true, escalon: 'final', visitas: 10, cantidad: 1, tipo: 'pesos', nombre: '$100 de descuento', clasico: true, condicion: null, monto: 100, cabe: true },
      { id: String(f.id), final: false, escalon: 2, visitas: 6, tipo: 'producto', nombre: NOMBRE_2, clasico: false,
        condicion: `Pide ${CAFE} o ${PAN} en caja y no se cobra.`, productos: [CAFE, PAN], monto: 30, cabe: true },
    ]);
    assert.deepStrictEqual(d.siguiente, { visitas: 3, faltan: 3, final: false, nombre: '$50 de descuento' });
    const soloCafe = await rw.disponibleEnCaja(acc, 300, cfg, NEG_A, { productos: [CAFE] });
    assert.strictEqual(soloCafe.cupones[1].monto, 40);
    const nada = await rw.disponibleEnCaja(acc, 300, cfg, NEG_A, { productos: ['Torta'] });
    assert.deepStrictEqual([nada.cupones[1].cabe, nada.cupones[1].motivo], [false, `Agrega ${CAFE} o ${PAN} a la venta para usar el cupón`]);
    await fijarVisitas(T.caja, NEG_A, 3);
    const sinFinal = await rw.disponibleEnCaja(await cuentaDe(T.caja, NEG_A), 300, cfg, NEG_A, { productos: [PAN] });
    assert.strictEqual(sinFinal.premio.cupon, String(f.id), 'sin final, el de escalón más viejo es el que se ofrece');
    assert.strictEqual(sinFinal.premio.tipo, 'producto'); assert.strictEqual(sinFinal.premio.monto, 30);
  });

  await t('CAJA', 'regla de oro: sin escalera ni cupones guardados, la respuesta de siempre', async () => {
    await fijarConfig(NEG_A);
    const acc = await cuentaDe(T.legado, NEG_A);
    const d = await rw.disponibleEnCaja({ ...acc, visitas_balance: 10 }, 300, await rw.obtenerConfig(NEG_A), NEG_A);
    assert.deepStrictEqual(Object.keys(d), ['puntos_balance', 'bloques', 'puntos', 'valor', 'modo', 'visitas', 'meta', 'sellos', 'faltan',
      'premios', 'premio', 'compra_minima', 'ya_visito_hoy', 'suma_visita']);
    assert.deepStrictEqual(d.premio, { monto: 100, disponible: true, cabe: true, tipo: 'pesos', nombre: '$100 de descuento', clasico: true, condicion: null });
    await fijarConfig(NEG_A, { visitas_escalones: ESC });
  });

  // ── PRE ───────────────────────────────────────────────────────────────
  let filaCobro = null;
  await t('PRE', 'cobrar un cupón de escalón: no mueve visitas, rebaja la venta y deja dicho cuál fue', async () => {
    await inscribir(T.cobro, NEG_A);
    const acc = await cuentaDe(T.cobro, NEG_A);
    await rw.ajustarVisitasManual(acc.telefono, 3, 'ajuste_positivo', 'sello olvidado', 'prueba', NEG_A);
    [filaCobro] = await cuponesDe(acc.id);
    await pedidoEn(NEG_A, FOLIO('c1'), ventaPremio(T.cobro, 200, [TORTA()]));
    const r = await rw.registrarCanje(FOLIO('c1'), T.cobro, 0, 'prueba', NEG_A);
    const id = Number(filaCobro.id);
    assert.deepStrictEqual(r, { tipo: 'premio', puntos: 0, visitas: 0, monto: 50, balancePosterior: 3, premio: '$50 de descuento', cupon: { id, escalon: 1 } });
    const [m] = (await movsDe(FOLIO('c1'))).filter((x) => x.tipo === 'premio');
    assert.deepStrictEqual(m.metadata, { monto_descuento: 50, visitas: 0, unidad: 'visitas', cupon_id: String(id), escalon: 1, escalon_visitas: 3,
      premio_tipo: 'pesos', premio: '$50 de descuento' });
    assert.deepStrictEqual([m.puntos, m.balance_anterior, m.balance_posterior, m.sucursal_id], [0, 3, 3, NEG_A]);
    const f = await cupon(id);
    assert.deepStrictEqual([f.canjeado_folio, Number(f.canjeado_movimiento_id), f.canjeado_sucursal, f.revocado_at], [FOLIO('c1'), Number(m.id), NEG_A, null]);
    const c = await cuentaDe(T.cobro, NEG_A);
    assert.strictEqual(c.visitas_balance, 3, 'el cupón de escalón quitó visitas');
    assert.strictEqual(c.premios_canjeados_total, 1);
    const p = await pedido(FOLIO('c1'));
    assert.strictEqual(Number(p.datos.total), 150);
    assert.deepStrictEqual(p.datos.rewards_canje, { tipo: 'premio', visitas: 0, puntos: 0, monto: 50, usuario: 'prueba', premio: '$50 de descuento', cupon: { id, escalon: 1 } });
    assert.deepStrictEqual(await rw.obtenerCanjeDeFolio(FOLIO('c1'), NEG_A),
      { tipo: 'premio', puntos: 0, visitas: 0, monto: 50, usuario: 'prueba', premio: '$50 de descuento', cupon: { id, escalon: 1 } });
    assert.strictEqual(await rw.registrarCanje(FOLIO('c1'), T.cobro, 0, 'prueba', NEG_A, { tipo: 'premio', cupon: 'final' }), null, 'una venta usó dos cupones');
  });

  await t('PRE', 'qué cupón se cobra: el final si hay, el que se elige, y nunca uno que ya no está', async () => {
    await inscribir(T.elige, NEG_A);
    const acc = await cuentaDe(T.elige, NEG_A);
    await rw.ajustarVisitasManual(acc.telefono, 3, 'ajuste_positivo', 'sello olvidado', 'prueba', NEG_A);
    const [f] = await cuponesDe(acc.id);
    await fijarVisitas(T.elige, NEG_A, 10);
    for (const n of ['e1', 'e2', 'e3', 'e4']) await pedidoEn(NEG_A, FOLIO(n), ventaPremio(T.elige, 200, [TORTA()]));
    const r1 = await rw.registrarCanje(FOLIO('e1'), T.elige, 0, 'prueba', NEG_A);
    assert.deepStrictEqual([r1.visitas, r1.monto, r1.balancePosterior, 'cupon' in r1], [10, 100, 0, false], 'sin elegir no se cobró el final');
    assert.strictEqual((await cupon(f.id)).canjeado_at, null, 'el final se llevó también el de escalón');
    const r2 = await rw.registrarCanje(FOLIO('e2'), T.elige, 0, 'prueba', NEG_A, { tipo: 'premio', cupon: String(f.id) });
    assert.deepStrictEqual([r2.cupon?.id, r2.monto, r2.visitas], [Number(f.id), 50, 0]);
    await rechazaMsg(rw.registrarCanje(FOLIO('e3'), T.elige, 0, 'prueba', NEG_A, { tipo: 'premio', cupon: 'final' }), /faltan 10 visitas/);
    const usado = await rechaza(rw.registrarCanje(FOLIO('e3'), T.elige, 0, 'prueba', NEG_A, { tipo: 'premio', cupon: String(f.id) }), 'CUPON_NO_DISPONIBLE');
    assert.strictEqual(usado.status, 409);
    await rechaza(rw.registrarCanje(FOLIO('e3'), T.elige, 0, 'prueba', NEG_A, { tipo: 'premio', cupon: '999999999' }), 'CUPON_NO_DISPONIBLE');
    await rechaza(rw.registrarCanje(FOLIO('e3'), T.elige, 0, 'prueba', NEG_A, { tipo: 'premio', cupon: '1 OR 1=1' }), 'CUPON_INVALIDO');
    await rechazaMsg(rw.registrarCanje(FOLIO('e3'), T.elige, 0, 'prueba', NEG_A), /faltan 10 visitas/);
    // El de otra persona tampoco se cobra aquí.
    await rechaza(rw.registrarCanje(FOLIO('e4'), T.elige, 0, 'prueba', NEG_A, { tipo: 'premio', cupon: String(filaCobro.id) }), 'CUPON_NO_DISPONIBLE');
    assert.strictEqual((await movsDe(FOLIO('e3'))).length + (await movsDe(FOLIO('e4'))).length, 0, 'un rechazo dejó movimientos');
    assert.strictEqual((await cuentaDe(T.elige, NEG_A)).visitas_balance, 0);
  });

  await t('PRE', 'cupón de platillos: solo si va en la venta, y el más barato', async () => {
    await inscribir(T.prod, NEG_A); await fijarVisitas(T.prod, NEG_A, 6);
    const acc = await cuentaDe(T.prod, NEG_A);
    const f = await darCupon(acc, { escalon: 2, visitas: 6, premio: { visitas: 6, tipo: 'producto', productos: [CAFE, PAN] } });
    await pedidoEn(NEG_A, FOLIO('p1'), ventaPremio(T.prod, 200, [TORTA()]));
    await rechazaMsg(rw.registrarCanje(FOLIO('p1'), T.prod, 0, 'prueba', NEG_A), new RegExp(`Agrega ${CAFE} o ${PAN} a la venta`));
    assert.strictEqual((await cupon(f.id)).canjeado_at, null); assert.strictEqual((await movsDe(FOLIO('p1'))).length, 0);
    await pedidoEn(NEG_A, FOLIO('p2'), ventaPremio(T.prod, 270, [
      { nombre: CAFE, cantidad: 1, precio_unitario: 40, precio_base: 40 }, { nombre: PAN.toLowerCase(), cantidad: 1, precio_unitario: 30 }, TORTA()]));
    const r = await rw.registrarCanje(FOLIO('p2'), T.prod, 0, 'prueba', NEG_A);
    assert.strictEqual(r?.monto, 30, JSON.stringify(r));
    const [m] = (await movsDe(FOLIO('p2'))).filter((x) => x.tipo === 'premio');
    assert.deepStrictEqual([m.metadata.premio_tipo, m.metadata.producto], ['producto', `${CAFE} o ${PAN}`]);
    assert.strictEqual(Number((await pedido(FOLIO('p2'))).datos.total), 240);
  });

  await t('PRE', 'cancelar: el cupón cobrado regresa; el ganado sin usar se revoca; el usado de una visita cancelada, también', async () => {
    // a) La venta que usó el cupón se cancela: regresa a la persona.
    await rw.revertirMovimientosFolio(FOLIO('c1'), NEG_A);
    const f = await cupon(filaCobro.id);
    assert.deepStrictEqual([f.canjeado_at, f.canjeado_folio, f.revocado_at], [null, null, null], 'el cupón no regresó');
    const c = await cuentaDe(T.cobro, NEG_A);
    assert.deepStrictEqual([c.visitas_balance, c.premios_canjeados_total], [3, 0]);
    const rev = (await movsDe(FOLIO('c1'))).find((x) => x.tipo === 'visita_reverso');
    assert.ok(rev && rev.puntos === 0, 'el reverso del cupón movió visitas');
    // b) La venta que lo GANÓ se cancela sin que se usara: se revoca.
    await inscribir(T.rev, NEG_A); await fijarVisitas(T.rev, NEG_A, 2);
    await rw.acumularPuntos(FOLIO('r1'), venta(T.rev), NEG_A);
    const [g] = await cuponesDe((await cuentaDe(T.rev, NEG_A)).id);
    await rw.revertirMovimientosFolio(FOLIO('r1'), NEG_A);
    const gr = await cupon(g.id);
    assert.ok(gr.revocado_at, 'el cupón de una visita cancelada sigue vivo');
    assert.strictEqual(gr.revocado_motivo, `Venta cancelada (${FOLIO('r1')})`);
    assert.strictEqual((await cuentaDe(T.rev, NEG_A)).visitas_balance, 2);
    // c) Ganado, usado en otra venta, y luego se cancelan las dos.
    await inscribir(T.rev2, NEG_A); await fijarVisitas(T.rev2, NEG_A, 2);
    await rw.acumularPuntos(FOLIO('r2'), venta(T.rev2), NEG_A);
    const [h] = await cuponesDe((await cuentaDe(T.rev2, NEG_A)).id);
    await pedidoEn(NEG_A, FOLIO('r3'), ventaPremio(T.rev2, 200, [TORTA()]));
    await rw.registrarCanje(FOLIO('r3'), T.rev2, 0, 'prueba', NEG_A);
    await rw.revertirMovimientosFolio(FOLIO('r2'), NEG_A);
    const h1 = await cupon(h.id);
    assert.deepStrictEqual([h1.canjeado_folio, h1.revocado_at], [FOLIO('r3'), null], 'cancelar la visita deshizo un cupón ya usado');
    await rw.revertirMovimientosFolio(FOLIO('r3'), NEG_A);
    const h2 = await cupon(h.id);
    assert.strictEqual(h2.canjeado_at, null);
    assert.ok(h2.revocado_at, 'regresó un cupón cuya visita se canceló');
    assert.match(h2.revocado_motivo, /Se canceló la venta que lo ganó/);
  });

  await t('PRE', 'tarjeta compartida (186): el cupón es del programa y dice en qué sucursal se ganó y se usó', async () => {
    await pool.query('INSERT INTO rewards_programa_sucursales (negocio_id, programa_negocio_id) VALUES ($1, $2)', [NEG_B, NEG_A]);
    try {
      await inscribir(T.grupo, NEG_B); await fijarVisitas(T.grupo, NEG_A, 2);
      const r = await rw.acumularPuntos(FOLIO('g1'), venta(T.grupo), NEG_B);
      assert.strictEqual(r?.cuponesGanados?.length, 1, JSON.stringify(r));
      const [f] = await cuponesDe((await cuentaDe(T.grupo, NEG_A)).id);
      assert.deepStrictEqual([f.tenant_id, f.ganado_sucursal], [NEG_A, NEG_B]);
      await pedidoEn(NEG_B, FOLIO('g2'), ventaPremio(T.grupo, 200, [TORTA()]));
      const c = await rw.registrarCanje(FOLIO('g2'), T.grupo, 0, 'prueba', NEG_B);
      assert.strictEqual(c?.cupon?.id, Number(f.id));
      assert.strictEqual((await cupon(f.id)).canjeado_sucursal, NEG_B);
      const [m] = (await movsDe(FOLIO('g2'))).filter((x) => x.tipo === 'premio');
      assert.deepStrictEqual([m.tenant_id, m.sucursal_id], [NEG_A, NEG_B]);
      assert.strictEqual(Number((await pedido(FOLIO('g2'))).datos.total), 150);
    } finally {
      await pool.query('DELETE FROM rewards_programa_sucursales WHERE negocio_id = $1', [NEG_B]);
    }
  });

  // ── UNI ───────────────────────────────────────────────────────────────
  await t('UNI', 'unir una sucursal lleva sus cupones guardados a la tarjeta de la dueña', async () => {
    await fijarConfig(NEG_C, { nombre_programa: 'Programa C', visitas_escalones: ESC });
    await inscribir(T.union, NEG_C);
    const vista0 = await prog.unirSucursal({ negocioId: NEG_C, programaNegocioId: NEG_A });
    assert.ok(!('cupones' in vista0.resumen), 'sin cupones, el resumen ganó una llave');
    const accC = await cuentaDe(T.union, NEG_C);
    await rw.ajustarVisitasManual(accC.telefono, 3, 'ajuste_positivo', 'sello olvidado', 'prueba', NEG_C);
    const [f] = await cuponesDe(accC.id);
    assert.strictEqual(f.tenant_id, NEG_C);
    const vista = await prog.unirSucursal({ negocioId: NEG_C, programaNegocioId: NEG_A });
    assert.strictEqual(vista.resumen.cupones, 1);
    assert.strictEqual((await cupon(f.id)).tenant_id, NEG_C, 'la vista previa movió el cupón');
    try {
      const union = await prog.unirSucursal({ negocioId: NEG_C, programaNegocioId: NEG_A, superadminId: SUPER_ID, aplicar: true });
      assert.strictEqual(union.resumen.cupones, 1);
      const accA = await cuentaDe(T.union, NEG_A);
      const movido = await cupon(f.id);
      assert.deepStrictEqual([movido.tenant_id, Number(movido.account_id), movido.premio, movido.ganado_sucursal],
        [NEG_A, Number(accA.id), f.premio, NEG_C]);
      assert.strictEqual(accA.visitas_balance, 3);
    } finally {
      await prog.separarSucursal({ negocioId: NEG_C, superadminId: SUPER_ID }).catch(() => {});
      await pool.query('DELETE FROM rewards_programa_sucursales WHERE negocio_id = $1', [NEG_C]).catch(() => {});
    }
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
  const pase = (d) => ap.paseDeseado(cred, { serial: 's1', token: 'tk', datos: d });

  await t('WAL', 'Apple con escalera: sellos de la vuelta, cupón listo, siguiente premio y el premio en su sello', () => {
    const con = pase(datosPase(CFG_ESC, { cupones: [FILA] }));
    assert.deepStrictEqual(con.coupon.headerFields, [{ key: 'visitas', label: 'VISITAS', value: '4 de 10' }]);
    assert.deepStrictEqual(con.coupon.secondaryFields[1], { key: 'premio', label: 'CUPÓN LISTO', value: '$50 de descuento' });
    assert.deepStrictEqual(con.coupon.auxiliaryFields, [{ key: 'estado', label: 'SIGUIENTE PREMIO', value: `${NOMBRE_2} en 2 visitas` }]);
    assert.strictEqual(con.backgroundColor, fr.VERDE_CUPON, 'con un cupón listo el pase no se pintó de verde');
    const atras = Object.fromEntries(con.coupon.backFields.map((f) => [f.key, f]));
    assert.strictEqual(atras.novedad.value, '¡Tu cupón de $50 está listo! Pídelo en caja. Llevas 4 de 10 visitas.');
    assert.strictEqual(atras.cupones.value, '$50 de descuento. Se usa uno por compra.');
    assert.ok(atras.reglas.value.includes(`Premios: 3 visitas: $50 de descuento · 6 visitas: ${NOMBRE_2} · 10 visitas: $100 de descuento. Después del último, tu tarjeta vuelve a empezar.`), atras.reglas.value);
    const campos = ['headerFields', 'primaryFields', 'secondaryFields', 'auxiliaryFields', 'backFields'].flatMap((k) => con.coupon[k] || []);
    assert.deepStrictEqual(campos.filter((f) => f.changeMessage).map((f) => f.key), ['novedad'], 'un cambio avisaría dos veces');
    const sin = pase(datosPase(CFG_ESC));
    assert.deepStrictEqual(sin.coupon.secondaryFields[1], { key: 'premio', label: 'SIGUIENTE PREMIO', value: NOMBRE_2 });
    assert.deepStrictEqual(sin.coupon.auxiliaryFields, [{ key: 'estado', label: 'TE FALTAN', value: '2 visitas' }]);
    assert.notStrictEqual(sin.backgroundColor, fr.VERDE_CUPON);
    assert.strictEqual(sin.coupon.backFields.find((f) => f.key === 'novedad').value, `Llevas 4 de 10 visitas: te faltan 2 para tu cupón «${NOMBRE_2}».`);
    assert.strictEqual(pase(datosPase(CFG_ESC, { visitas: 0 })).coupon.backFields.find((f) => f.key === 'novedad').value, 'Junta 3 visitas y gana tu cupón: $50 de descuento.');
    assert.deepStrictEqual(ap.disenoDelPase(datosPase(CFG_ESC)).sellos, { llenos: 4, meta: 10, marcas: [{ en: 3, premio: '$50' }, { en: 6, premio: 'GRATIS' }] });
    // Un cupón guardado de una escalera que ya se quitó también se ve.
    const viejo = pase(datosPase(CFG, { cupones: [FILA] }));
    assert.strictEqual(viejo.coupon.secondaryFields[1].label, 'CUPÓN LISTO');
    assert.deepStrictEqual(viejo.coupon.auxiliaryFields, [{ key: 'estado', label: 'SIGUIENTE PREMIO', value: '$100 de descuento en 6 visitas' }]);
  });

  await t('WAL', 'regla de oro: sin escalera ni cupones, el pase de Apple, su diseño y el objeto de Google no cambian', () => {
    for (const B of [0, 4, 10, 12]) {
      for (const cfg of [CFG, { ...CFG, visitas_premio_tipo: 'producto', visitas_premio_producto: 'Café' }]) {
        const viejo = datosPase(cfg, { visitas: B });
        const nuevo = datosPase({ ...cfg, visitas_escalones: null, visitas_premio_productos: null }, { visitas: B, cupones: [] });
        assert.strictEqual(JSON.stringify(pase(nuevo)), JSON.stringify(pase(viejo)), `el pase cambió con ${B}`);
        assert.deepStrictEqual(ap.disenoDelPase(nuevo), ap.disenoDelPase(viejo));
        assert.ok(!('marcas' in (ap.disenoDelPase(nuevo).sellos || {})), 'el diseño sin escalera ganó marcas (cambia la huella)');
        const g = (d, cupones) => gw.objetoDeseado({ issuerId: '3388000000000000000' },
          { negocioId: NEG_A, tarjetaId: '77', codigo: 'XR0123456789', nombre: 'Ana', puntos: 0, nivel: null, programa: d.programa, visitas: B, cupones });
        assert.strictEqual(JSON.stringify(g(nuevo, [])), JSON.stringify(g(viejo, undefined)), `el objeto de Google cambió con ${B}`);
        assert.ok(!('secondaryLoyaltyPoints' in g(nuevo, [])));
      }
    }
  });

  await t('WAL', 'la franja dibuja el premio en el sello de cada escalón', async () => {
    const base = { version: fr.VERSION_DISENO, fondo: 'rgb(200, 30, 45)', tinta: 'rgb(255, 255, 255)', etiqueta: 'REWARDS', nombre: 'Mapolato', cupon: { premio: '$100' } };
    const sin = await fr.franjaPng(null, { ...base, sellos: { llenos: 4, meta: 10 } });
    const con = await fr.franjaPng(null, { ...base, sellos: { llenos: 4, meta: 10, marcas: [{ en: 6, premio: 'GRATIS' }] } });
    const largo = await fr.franjaPng(null, { ...base, sellos: { llenos: 4, meta: 10, marcas: [{ en: 6, premio: 'HAMBURGUESA' }] } });
    for (const f of [sin, con, largo]) assert.ok(f['strip@2x.png'].subarray(1, 4).toString() === 'PNG');
    assert.notStrictEqual(Buffer.compare(sin['strip@2x.png'], con['strip@2x.png']), 0, 'el sello del escalón no lleva su premio');
    assert.notStrictEqual(Buffer.compare(con['strip@2x.png'], largo['strip@2x.png']), 0);
  });

  await t('WAL', 'Google con escalera: visitas grandes, cupones listos aparte, siguiente premio y la escalera', () => {
    const o = gw.objetoDeseado({ issuerId: '3388000000000000000' }, {
      negocioId: NEG_A, tarjetaId: '77', codigo: 'XR0123456789', nombre: 'Ana', puntos: 0, nivel: null,
      programa: { nombre: 'R', config: CFG_ESC }, visitas: 4, cupones: [FILA],
    });
    assert.deepStrictEqual(o.loyaltyPoints, { label: 'Visitas', balance: { string: '4 de 10' } });
    assert.deepStrictEqual(o.secondaryLoyaltyPoints, { label: 'Cupones listos', balance: { int: 1 } });
    const mods = Object.fromEntries(o.textModulesData.map((m) => [m.id, m]));
    assert.deepStrictEqual(o.textModulesData.map((m) => m.id), ['premio', 'siguiente', 'escalera', 'reglas']);
    assert.deepStrictEqual([mods.premio.header, mods.premio.body], ['¡Tu cupón está listo!', '$50 de descuento: pídelo en caja en tu próxima compra.']);
    assert.strictEqual(mods.siguiente.body, `${NOMBRE_2} en 2 visitas. Pide ${CAFE} o ${PAN} en caja y no se cobra.`);
    assert.strictEqual(mods.escalera.body, `3 visitas: $50 de descuento\n6 visitas: ${NOMBRE_2}\n10 visitas: $100 de descuento`);
  });

  // ── TAR ───────────────────────────────────────────────────────────────
  await t('TAR', 'los pases leen solo los cupones vigentes, en orden', async () => {
    await inscribir(T.sql, NEG_A);
    const acc = await cuentaDe(T.sql, NEG_A);
    const a = await darCupon(acc);
    await darCupon(acc, { canjeado_at: new Date() });
    await darCupon(acc, { revocado_at: new Date() });
    const b = await darCupon(acc, { escalon: 2, visitas: 6, premio: { visitas: 6, tipo: 'pesos', monto: 20 } });
    const leerCupones = async (id) => (await pool.query(`SELECT cup.cupones FROM (SELECT $1::int AS account_id) per ${tar.SQL_CUPONES_DE_PER}`, [id])).rows[0].cupones;
    assert.deepStrictEqual((await leerCupones(acc.id)).map((c) => Number(c.id)), [Number(a.id), Number(b.id)]);
    assert.deepStrictEqual(await leerCupones(-1), []);
    const v = tar.visitasDeTarjeta({ programa: { config: CFG_ESC }, visitas: 13, cupones: await leerCupones(acc.id) });
    assert.deepStrictEqual(v.cupones.map((c) => c.id), ['final', Number(a.id), Number(b.id)]);
    assert.deepStrictEqual(await rw.cuponesVigentes(pool, acc.id).then((r) => r.map((x) => Number(x.id))), [Number(a.id), Number(b.id)]);
  });

  async function correrTarjeta(html, t0) {
    const js = html.slice(html.indexOf('<script>') + 8, html.lastIndexOf('</script>'));
    const app = { innerHTML: '' };
    const ctx = {
      document: { getElementById: (id) => (id === 'app' ? app : null), querySelector: () => null, documentElement: { style: { setProperty() {} } }, title: '' },
      location: { pathname: '/tarjeta/XR7K2M9QP4ZA' },
      fetch: async () => ({ ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(t0)) }),
      Number, String, Math,
    };
    vm.createContext(ctx);
    vm.runInContext(js, ctx);
    for (let i = 0; i < 5; i++) await tic();
    return app.innerHTML;
  }
  const paginaTarjeta = (config, B, cupones = []) => ({
    negocio: { nombre: 'Mapolato', color: '#123abc' }, programa: 'Mapolato Rewards', nombre: 'Ana', pausado: false,
    codigo: 'XR7K2M9QP4ZA', modo: 'visitas', visitas: tar.visitasDeTarjeta({ programa: { config }, visitas: B, cupones }), qr: null,
  });

  await t('TAR', 'la tarjeta pública con escalera: cupones listos, el siguiente premio y la regla, escapados', async () => {
    const malo = '<img src=x onerror=alert(1)>';
    const cfg = { ...CFG_ESC, visitas_escalones: [{ visitas: 3, tipo: 'pesos', monto: 50, nombre: malo }, ESC[1]] };
    const out = await correrTarjeta(leer('panel', 'tarjeta.html'), paginaTarjeta(cfg, 4, [{ ...FILA, premio: { ...FILA.premio, nombre: malo } }]));
    assert.ok(!out.includes('<img src=x'), 'la tarjeta pintó HTML del negocio');
    assert.ok(out.includes('Visitas <b>4 de 10</b>'), out);
    assert.ok(out.includes('¡Tu cupón está listo!</b>&lt;img src=x'), 'no dice el cupón listo');
    assert.ok(out.includes(`Te faltan <b>2 visitas</b> para tu cupón «${NOMBRE_2}».`), 'no dice el siguiente premio');
    assert.ok(out.includes(`Premios: 3 visitas: &lt;img src=x onerror=alert(1)&gt; · 6 visitas: ${NOMBRE_2} · 10 visitas: $100 de descuento. Después del último, tu tarjeta vuelve a empezar.`), 'falta la regla');
    assert.strictEqual((out.match(/class="sello escalon"/g) || []).length, 2, 'los sellos de escalón pendientes no se marcan');
    assert.ok(out.includes('Premios en 3, 6 y 10 visitas'));
  });

  await t('TAR', 'regla de oro: sin escalera, la tarjeta pública pinta lo mismo que antes de la 188', async () => {
    const vieja = deBase('panel/tarjeta.html');
    assert.ok(vieja, `no se pudo leer ${BASE_187}`);
    const nueva = leer('panel', 'tarjeta.html');
    for (const [cfg, B] of [[CFG, 4], [CFG, 10], [{ ...CFG, visitas_premio_tipo: 'porcentaje', visitas_premio_porcentaje: 15, visitas_premio_tope: 150 }, 7],
      [{ ...CFG, visitas_premio_tipo: 'producto', visitas_premio_producto: 'Café' }, 10]]) {
      const pag = paginaTarjeta(cfg, B);
      assert.strictEqual(await correrTarjeta(nueva, pag), await correrTarjeta(vieja, pag), `la tarjeta cambió con ${B}`);
    }
  });

  await t('TAR', 'la tienda: escalera escapada, estrellas en los escalones, y sin escalera lo de siempre', () => {
    const tie = leer('panel', 'tienda.html');
    const trozo = (src, desde, hasta) => {
      const i = src.indexOf(desde); const j = src.indexOf(hasta, i);
      assert.ok(i >= 0 && j > i, `no encontré ${desde}`);
      return src.slice(i, j);
    };
    const lineaEsc = tie.split('\n').find((l) => l.startsWith('const esc = '));
    const ctx = vm.createContext({});
    vm.runInContext(`${lineaEsc.replace('const esc', 'var esc')}
      ${trozo(tie, 'function sellosHtml(v) {', '\n// 187: las frases del cupón').replace('const faltanVisitas', 'var faltanVisitas')}
      ${trozo(tie, 'const conEscalera = ', 'function pintarVisitasRewards').replace('const conEscalera', 'var conEscalera').replace('const textoEscalera', 'var textoEscalera')}`, ctx);
    const malo = '<img src=x onerror=alert(1)>';
    const est = ctx.estadoEscalera({ cupones: [{ premio: { nombre: malo } }, { premio: { nombre: 'B' } }], siguiente: { faltan: 1, premio: { nombre: malo } } });
    assert.ok(!est.includes('<img'), est);
    assert.ok(est.includes('¡Tienes 2 cupones listos!') && est.includes('Te falta 1 visita para tu cupón «&lt;img'), est);
    assert.ok(!ctx.textoEscalera({ escalones: [{ visitas: 3, premio: { nombre: malo } }] }).includes('<img'));
    const v = rw.estadoVisitas(1, CFG_ESC);
    assert.strictEqual((ctx.sellosHtml(v).match(/★/g) || []).length, 3, 'faltan las estrellas de los escalones');
    assert.strictEqual(ctx.conEscalera(rw.estadoVisitas(1, CFG)), false);
    assert.strictEqual(ctx.conEscalera(rw.estadoVisitas(1, CFG, [FILA])), true);
    const vieja = deBase('panel/tienda.html');
    assert.ok(vieja, `no se pudo leer ${BASE_187}`);
    const ctxV = vm.createContext({});
    vm.runInContext(`${vieja.split('\n').find((l) => l.startsWith('const esc = ')).replace('const esc', 'var esc')}
      ${trozo(vieja, 'function sellosHtml(v) {', '\nconst faltanVisitas')}`, ctxV);
    for (const B of [0, 4, 10]) assert.strictEqual(ctx.sellosHtml(rw.estadoVisitas(B, CFG)), ctxV.sellosHtml(rw.estadoVisitas(B, CFG)), `los sellos cambiaron con ${B}`);
  });

  await t('TAR', 'la tienda pública dice la escalera, nunca los cupones de nadie', async () => {
    await fijarConfig(NEG_A);
    const sin = await tienda.saldoParaTienda(NEG_A, null, 150);
    assert.strictEqual(sin.activo, true, 'Rewards no está activo en la tienda de prueba');
    assert.ok(!('escalones' in sin), 'sin escalera la tienda ganó una llave');
    await fijarConfig(NEG_A, { visitas_escalones: ESC });
    const con = await tienda.saldoParaTienda(NEG_A, null, 150);
    assert.deepStrictEqual(con.escalones, [
      { visitas: 3, nombre: '$50 de descuento', final: false }, { visitas: 6, nombre: NOMBRE_2, final: false }, { visitas: 10, nombre: '$100 de descuento', final: true }]);
    await inscribir(T.tnd, NEG_A); await fijarVisitas(T.tnd, NEG_A, 4);
    await darCupon(await cuentaDe(T.tnd, NEG_A), { premio: { visitas: 3, tipo: 'pesos', monto: 50, nombre: 'Secreto de Ana' } });
    const suyo = await tienda.saldoParaTienda(NEG_A, T.tnd, 150);
    assert.ok(!JSON.stringify(suyo).includes('Secreto de Ana'), 'la respuesta por teléfono revela el cupón de la persona');
    assert.strictEqual(suyo.visitas, 4); assert.strictEqual(suyo.premiosListos, 1);
  });

  // ── HTTP ──────────────────────────────────────────────────────────────
  srv = await arrancarServidor({ PORT: PUERTO, TZ: 'America/Matamoros' }, { timeoutMs: 60000 });
  BASE = srv.base;

  await t('HTTP', 'canje-disponible trae la lista de cupones con escalera; sin ella, la respuesta de siempre', async () => {
    await inscribir(T.http, NEG_A);
    const acc = await cuentaDe(T.http, NEG_A);
    await rw.ajustarVisitasManual(acc.telefono, 3, 'ajuste_positivo', 'sello olvidado', 'prueba', NEG_A);
    const d = await (await api(`/api/rewards/cliente/${T.http}/canje-disponible?total=200&productos=${encodeURIComponent(JSON.stringify([COMBO]))}`, {}, STAFF_A)).json();
    assert.strictEqual(d.cupones?.length, 1, JSON.stringify(d));
    assert.deepStrictEqual([d.cupones[0].nombre, d.cupones[0].monto, d.cupones[0].cabe, d.premio.cupon], ['$50 de descuento', 50, true, d.cupones[0].id]);
    await fijarConfig(NEG_A);
    await inscribir(T.httpLeg, NEG_A); await fijarVisitas(T.httpLeg, NEG_A, 10);
    const l = await (await api(`/api/rewards/cliente/${T.httpLeg}/canje-disponible?total=200`, {}, STAFF_A)).json();
    assert.ok(!('cupones' in l) && !('escalera' in l) && !('cupon' in l.premio), JSON.stringify(l));
    await fijarConfig(NEG_A, { visitas_escalones: ESC });
  });

  await t('HTTP', 'la venta del mostrador aparta el cupón elegido y lo cobra al cobrar; uno sin forma se rechaza', async () => {
    const crear = (extra) => api('/api/pedido-presencial', { method: 'POST', body: JSON.stringify({
      items: [{ producto_id: ID_COMBO, cantidad: 1 }], nombre: 'Cliente Escalera', ...extra }) });
    const mal = await crear({ rewards_telefono: T.http, rewards_canje_puntos: 3, rewards_canje_tipo: 'premio', rewards_canje_cupon: 'x; DROP' });
    assert.strictEqual(mal.status, 400); assert.deepStrictEqual(await mal.json(), { error: 'Cupón inválido' });
    const acc = await cuentaDe(T.http, NEG_A);
    const [f] = await cuponesDe(acc.id);
    // Otro cupón, MÁS VIEJO: sin elegir sería el que se cobra. La cajera
    // eligió el de $50 y ese es el que debe salir al cobrar.
    const viejo = await darCupon(acc, { premio: { visitas: 3, tipo: 'pesos', monto: 20 }, ganado_at: '2026-01-01T12:00:00Z' });
    const r = await crear({ rewards_telefono: T.http, rewards_canje_puntos: 3, rewards_canje_tipo: 'premio', rewards_canje_cupon: String(f.id) });
    const d = await r.json();
    assert.strictEqual(r.status, 200, JSON.stringify(d));
    const folio = d.pedido.id;
    const fila = await pedido(folio);
    assert.deepStrictEqual([fila.datos.rewards_pendiente?.tipo, fila.datos.rewards_pendiente?.cupon], ['premio', String(f.id)]);
    assert.strictEqual((await cupon(f.id)).canjeado_at, null, 'el cupón se cobró al CREAR');
    const rc = await api(`/pedidos/${folio}/cobro`, { method: 'PATCH', body: JSON.stringify({ forma_pago: 'efectivo' }) });
    const dc = await rc.json();
    assert.ok(rc.ok, JSON.stringify(dc));
    assert.strictEqual(Number(dc.total), 150, `200 − 50 del cupón; llegó ${dc.total}`);
    const cobrado = await cupon(f.id);
    assert.strictEqual(cobrado.canjeado_folio, folio);
    assert.strictEqual((await cupon(viejo.id)).canjeado_at, null, 'se cobró el cupón más viejo en vez del elegido');
    assert.strictEqual((await cuentaDe(T.http, NEG_A)).premios_canjeados_total, 1);
    // Sin elegir, la venta queda como siempre (sin la llave nueva).
    const s = await crear({ rewards_telefono: T.httpLeg, rewards_canje_puntos: 10, rewards_canje_tipo: 'premio' });
    const ds = await s.json();
    assert.ok(!('cupon' in (await pedido(ds.pedido.id)).datos.rewards_pendiente), 'una venta sin cupón elegido ganó la llave');
  });

  // ── PAN ───────────────────────────────────────────────────────────────
  const html = leer('panel', 'index.html');
  const js = leer('panel', 'rewards-escalera.js');

  await t('PAN', 'el script va con su huella y cada gancho del panel es opcional', () => {
    const huella = createHash('sha256').update(readFileSync(join(RAIZ, 'panel', 'rewards-escalera.js'))).digest('hex').slice(0, 8);
    assert.ok(html.includes(`<script src="/rewards-escalera.js?v=${huella}"></script>`), `falta el script con la huella ${huella} (caché del panel)`);
    const llamadas = [...html.matchAll(/\b(rwEsc[A-Za-z]+)\(/g)];
    assert.ok(llamadas.length >= 8, `solo ${llamadas.length} ganchos`);
    for (const m of llamadas) {
      const antes = html.slice(Math.max(0, m.index - 160), m.index);
      assert.ok(antes.includes(`typeof ${m[1]} === 'function'`), `${m[1]} se llama sin revisar que exista`);
    }
    assert.ok(/\.\.\.\(rwCanjeAplicado\?\.cupon \? \{ rewards_canje_cupon: rwCanjeAplicado\.cupon \} : \{\}\)/.test(html), 'la venta no manda el cupón elegido');
  });

  function contextoPanel(extra = {}) {
    const els = {};
    const el = (id) => (els[id] ||= { id, style: {}, dataset: {}, textContent: '', innerHTML: '', value: '' });
    // Como el navegador: pintar la lista deja elegido el <option selected> (o
    // el oculto, con un solo cupón) en #rw-esc-cupon.
    let infoHtml = '';
    Object.defineProperty(el('rw-canje-disponible'), 'innerHTML', {
      get: () => infoHtml,
      set: (v) => {
        infoHtml = v;
        const m = v.match(/<option value="([^"]*)" selected>/) || v.match(/id="rw-esc-cupon" value="([^"]*)"/);
        if (m) el('rw-esc-cupon').value = m[1];
      },
    });
    const ctx = vm.createContext({
      document: { getElementById: (id) => el(id), querySelectorAll: () => [] },
      confirm: () => true, quitados: 0, pintados: 0, avisos: [], ...extra,
    });
    vm.runInContext(`var rwCanjeAplicado = null;
      function rwQuitarCanje() { quitados++; rwCanjeAplicado = null; }
      function posAviso(t) { avisos.push(t); }
      function renderCarrito() { pintados++; }
      ${js}
      this.leerAplicado = () => rwCanjeAplicado;
      this.ponerAplicado = (v) => { rwCanjeAplicado = v; };`, ctx);
    return { ctx, els, el };
  }

  await t('PAN', 'el editor escapa lo que viene de la base y manda solo lo que cada tipo usa', () => {
    const { ctx, el } = contextoPanel();
    const malo = '"><img src=x onerror=alert(1)>';
    const bloque = ctx.rwEscBloqueConfig({ visitas_escalones: [{ visitas: 3, tipo: 'producto', productos: [malo], nombre: '<script>x</script>' }] });
    assert.ok(bloque.includes('id="rw-esc-filas"'));
    const fila = vm.runInContext('rwEscFilaHtml(rwEscFilas[0], 0)', ctx);
    assert.ok(!/<img|<script>/.test(fila), 'el editor inserta HTML del negocio');
    assert.ok(!/<img/.test(ctx.rwEscPlatillosExtra({ visitas_premio_productos: ['A', malo] })));
    // Lo que se manda: las filas sin visitas no van, y cada una con lo suyo.
    ctx.rwEscBloqueConfig({ visitas_escalones: [{ visitas: 6, tipo: 'producto', productos: [] }, { visitas: 2, tipo: 'pesos', monto: 5 }, { visitas: 4, tipo: 'pesos' }] });
    el('rw-esc');
    Object.assign(el('rw-esc-0-visitas'), { value: '6' }); Object.assign(el('rw-esc-0-tipo'), { value: 'producto' });
    Object.assign(el('rw-esc-0-prod-0'), { value: ' A ' }); Object.assign(el('rw-esc-0-prod-1'), { value: '' });
    Object.assign(el('rw-esc-0-nombre'), { value: '' }); Object.assign(el('rw-esc-0-monto'), { value: '99' });
    Object.assign(el('rw-esc-1-visitas'), { value: '2' }); Object.assign(el('rw-esc-1-tipo'), { value: 'porcentaje' });
    Object.assign(el('rw-esc-1-porcentaje'), { value: '15' }); Object.assign(el('rw-esc-1-tope'), { value: '' }); Object.assign(el('rw-esc-1-nombre'), { value: 'Martes' });
    Object.assign(el('rw-esc-2-visitas'), { value: '' }); Object.assign(el('rw-esc-2-tipo'), { value: 'pesos' });
    Object.assign(el('rw-cfg-premio_producto'), { value: 'Chilaquiles' });
    const datos = JSON.parse(JSON.stringify(ctx.rwEscLeerConfig()));
    assert.deepStrictEqual(datos, {
      visitas_escalones: [{ visitas: 6, tipo: 'producto', productos: ['A'] }, { visitas: 2, tipo: 'porcentaje', porcentaje: 15, tope: null, nombre: 'Martes' }],
      visitas_premio_productos: ['Chilaquiles'],
    });
    // Sin el bloque en pantalla (otro modo), no se manda nada de la escalera.
    const { ctx: otro } = contextoPanel({ document: { getElementById: () => null, querySelectorAll: () => [] } });
    assert.deepStrictEqual(JSON.parse(JSON.stringify(otro.rwEscLeerConfig())), {});
  });

  await t('PAN', 'la caja: la cajera elige el cupón, escapado; el aplicado sigue al carrito o se retira', () => {
    const { ctx, els } = contextoPanel();
    const malo = '<img src=x onerror=alert(1)>';
    const d = (cupones, premioCupon) => ({ modo: 'visitas', sellos: 4, meta: 10, compra_minima: 100, suma_visita: true, ya_visito_hoy: false,
      premio: { cupon: premioCupon }, cupones, siguiente: { visitas: 6, faltan: 2, final: false, nombre: 'Café gratis' } });
    const final = { id: 'final', final: true, escalon: 'final', visitas: 10, cantidad: 1, nombre: '$100 de descuento', monto: 100, cabe: true };
    const esc1 = { id: '55', final: false, escalon: 1, visitas: 3, nombre: malo, monto: 50, cabe: true };
    const esc2 = { id: '56', final: false, escalon: 2, visitas: 6, nombre: 'Café gratis', monto: 0, cabe: false, motivo: 'Agrega Café a la venta para usar el cupón' };
    ctx.rwEscPintarCuponesCaja(d([final, esc1, esc2], 'final'));
    assert.strictEqual(els['rw-pos-puntos'].textContent, 'Visitas 4 de 10 · esta compra suma 1 · siguiente: Café gratis en 2 visitas');
    const info = els['rw-canje-disponible'].innerHTML;
    assert.ok(!info.includes('<img'), 'la caja pinta HTML del negocio');
    assert.ok(info.includes('¡3 cupones listos! Elige uno:') && info.includes('<option value="final" selected>'), info);
    assert.strictEqual(els['rw-canje-wrap'].dataset.tipo, 'cupones');
    assert.strictEqual(els['rw-btn-canjear'].style.display, '');
    // Elige uno que no aplica: no se puede usar y dice por qué.
    els['rw-esc-cupon'].value = '56'; ctx.rwEscCuponCambio();
    assert.strictEqual(els['rw-btn-canjear'].style.display, 'none');
    assert.strictEqual(els['rw-esc-cupon-motivo'].textContent, 'Agrega Café a la venta para usar el cupón');
    ctx.rwEscAplicarCupon();
    assert.strictEqual(ctx.leerAplicado(), null, 'aplicó un cupón que no cabe');
    els['rw-esc-cupon'].value = '55'; ctx.rwEscCuponCambio(); ctx.rwEscAplicarCupon();
    assert.deepStrictEqual(JSON.parse(JSON.stringify(ctx.leerAplicado())), { puntos: 3, monto: 50, tipo: 'premio', cupon: '55', nombre: malo });
    // El carrito cambia: el aplicado sigue su monto, y si ya no está, se retira.
    ctx.rwEscPintarCuponesCaja(d([final, { ...esc1, monto: 40 }], 'final'));
    assert.strictEqual(ctx.leerAplicado().monto, 40);
    ctx.rwEscPintarCuponesCaja(d([final], 'final'));
    assert.strictEqual(ctx.quitados, 1, 'un cupón que ya no está siguió aplicado');
    assert.match(ctx.avisos.at(-1), /^Se retiró el cupón «/);
    // Sin cupones, la caja no ofrece nada.
    ctx.rwEscPintarCuponesCaja(d([], null));
    assert.strictEqual(els['rw-canje-wrap'].style.display, 'none');
  });
} finally {
  if (srv) {
    srv.detener();
    await new Promise((r) => { srv.proc.once('exit', r); setTimeout(r, 3000); });
  }
  await fijarConfig(NEG_A, { modo: 'puntos', nombre_programa: 'Rewards' }).catch(() => {});
  await fijarConfig(NEG_B, { modo: 'puntos', nombre_programa: 'Rewards' }).catch(() => {});
  await pool.query('DELETE FROM rewards_config WHERE tenant_id = $1', [NEG_C]).catch(() => {});
  await limpiar().catch(() => {});
  await pool.end().catch(() => {});
}

console.log(`\nRESULTADO: ${pasadas} pasadas, ${fallidas} fallidas de ${pasadas + fallidas}`);
if (fallidas) { console.log('\nFallos:'); fallos.forEach((f) => console.log(' - ' + f)); process.exit(1); }
