// El premio de la tarjeta de visitas a la medida (migración 187, 5-dic-2026).
//
// Pedido de Mario (4-dic): «deberíamos de ser capaces de editar los premios
// como queramos y las visitas que queramos, poniéndonos en el lugar de cada
// negocio». Plan aprobado el 5-dic («Sí, ármalo así»; «Sí, arráncala»):
// además del descuento en pesos de siempre, un porcentaje con tope o un
// producto del menú gratis, y un nombre propio para el cupón. La escalera de
// varios premios queda para después.
//
// Lo que esta suite sostiene:
//
//   MIG   La 187 es aditiva, va al final del runner, nace en 'pesos' y la
//         CHECK de la base respalda lo que valida el servidor. La reversa se
//         niega si algún negocio ya usa otro tipo o un nombre propio.
//   CFG   Cada error de captura se rechaza con su código; guardar persiste y
//         lo que un tipo no usa se conserva.
//   TXT   Regla de oro: 'pesos' sin nombre propio deja TODO igual (WhatsApp,
//         pases, huella). Los otros tipos dicen el nombre del cupón y su
//         letra chica en WhatsApp, Apple, Google, la tarjeta y la tienda.
//   CAJA  Lo que la caja ofrece por tipo: el porcentaje con su tope, el
//         producto solo si va en la venta y con el precio del menú de ESA
//         sucursal.
//   PRE   Cobrar el cupón rebaja la venta con el monto de su tipo, deja dicho
//         qué cupón fue, y cancelar lo devuelve. Con tarjeta compartida (186)
//         el producto se busca por nombre en la venta de la sucursal.
//   HTTP  Config y canje-disponible por la red; el personal no configura.
//   PAN   El panel configura el cupón escapando lo que viene de la base, y la
//         caja dice el nombre del cupón y sigue su monto si cambia el carrito.
import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { createHash } from 'crypto';
import assert from 'assert';
import vm from 'vm';
import { arrancarServidor } from './lib-servidor.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const RAIZ = join(__dirname, '..');
const SEED = JSON.parse(readFileSync(join(__dirname, '.datos-prueba.json'), 'utf8'));
const PUERTO = process.env.TEST_PORT_RWPREMIO || '4793';
const leer = (...p) => readFileSync(join(RAIZ, ...p), 'utf8');

const { pool } = await import('../src/services/database.js');
const { crearTokenSesion } = await import('../src/services/session.js');
const rw = await import('../src/services/rewardsService.js');
const ap = await import('../src/services/rewardsWalletApple.js');
const gw = await import('../src/services/rewardsWalletGoogle.js');
const { visitasDeTarjeta } = await import('../src/services/rewardsTarjeta.js');
const { programaRewards } = await import('../src/services/rewardsProgramaDe.js');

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
async function rechazaMsg(promesa, re) {
  try { await promesa; } catch (e) { assert.match(e.message, re); return e; }
  throw new Error(`debía rechazar con ${re}`);
}

const NEG_A = SEED.negocioA;
const NEG_B = SEED.negocioB;
const sesion = (usuarioId, rol) => `xabor_sesion=${encodeURIComponent(crearTokenSesion({ usuarioId, negocioId: NEG_A, rol }))}`;
const ADMIN_A = sesion(SEED.adminNegocioAUsuarioId, 'admin');
const STAFF_A = sesion(SEED.staffNegocioAUsuarioId, 'staff');
const suf = Date.now().toString().slice(-6);
const TELS = [];
const usar = (n) => { const x = `87${suf}${String(n).padStart(2, '0')}`; TELS.push(x); return x; };
const FOLIO = (n) => `PT-${suf}-${n}`;
const T = { pct: usar(1), prod: usar(2), pesos: usar(3), grupo: usar(4), http: usar(5), falta: usar(6) };
// Un producto con nombre propio de la corrida: no choca con el menú sembrado.
const CAFE = `Café Premio ${suf}`;
const CAFE_SIN_ACENTO = `cafe  premio ${suf}`;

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
    puntos_canje_hasta: null, nombre_programa: 'Programa Premio', ...PREMIO_PESOS, ...extra,
  };
  const cols = Object.keys(c);
  await pool.query(
    `INSERT INTO rewards_config (tenant_id, ${cols.join(', ')}) VALUES ($1, ${cols.map((_, i) => `$${i + 2}`).join(', ')})
     ON CONFLICT (tenant_id) DO UPDATE SET ${cols.map((k, i) => `${k} = $${i + 2}`).join(', ')}`,
    [negocioId, ...cols.map((k) => c[k])]);
}
const inscribir = (tel, negocio, nombre = 'Cliente Premio') =>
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
async function pedidoEn(negocio, folio, datos, estado = 'nuevo') {
  await pool.query(
    `INSERT INTO pedidos_activos (folio, negocio_id, estado, datos, created_at, updated_at) VALUES ($1, $2, $3, $4, NOW(), NOW())`,
    [folio, negocio, estado, JSON.stringify(datos)]);
}
const pedido = async (folio) => (await pool.query('SELECT * FROM pedidos_activos WHERE folio = $1', [folio])).rows[0];
const ventaPremio = (tel, total, items) => ({
  total, canal: 'presencial', cliente: { telefono: tel, nombre: 'Cliente Premio' }, items,
  rewards_pendiente: { tipo: 'premio', telefono: tel },
});
async function productoMenu(negocio, nombre, precio, disponible = true) {
  await pool.query(`INSERT INTO menu_productos (negocio_id, nombre, precio, disponible) VALUES ($1, $2, $3, $4)`,
    [negocio, nombre, precio, disponible]);
}

async function limpiar() {
  const todos = TELS.flatMap((x) => [x, `52${x}`, `521${x}`]);
  const q = async (sql, p) => { try { await pool.query(sql, p); } catch { /* sigue */ } };
  await q('DELETE FROM rewards_programa_sucursales WHERE negocio_id = $1', [NEG_B]);
  await q(`DELETE FROM rewards_movements WHERE folio_venta LIKE $1`, [`PT-${suf}-%`]);
  await q(`DELETE FROM rewards_movements WHERE account_id IN (SELECT id FROM rewards_accounts WHERE telefono = ANY($1))`, [todos]);
  await q(`DELETE FROM rewards_bitacora WHERE account_id IN (SELECT id FROM rewards_accounts WHERE telefono = ANY($1))`, [todos]);
  await q(`DELETE FROM rewards_accounts WHERE telefono = ANY($1)`, [todos]);
  await q(`DELETE FROM clientes_negocio WHERE telefono = ANY($1)`, [todos]);
  await q(`DELETE FROM clientes WHERE telefono = ANY($1)`, [todos]);
  await q(`DELETE FROM pedidos_activos WHERE folio LIKE $1`, [`PT-${suf}-%`]);
  await q(`DELETE FROM menu_productos WHERE nombre ILIKE $1`, [`%premio ${suf}%`]);
}

let srv = null;
let BASE = '';
const api = (ruta, opts = {}, ck = ADMIN_A) => fetch(BASE + ruta, {
  ...opts, headers: { 'Content-Type': 'application/json', Cookie: ck, ...(opts.headers || {}) },
});

const CFG_PESOS = { nombre_programa: 'Mapolato Rewards', modo: 'visitas', visitas_meta: 10, visitas_premio: 100, ...PREMIO_PESOS };
const CFG_PCT = { ...CFG_PESOS, visitas_premio_tipo: 'porcentaje', visitas_premio_porcentaje: '15.00', visitas_premio_tope: '150.00' };
const CFG_PROD = { ...CFG_PESOS, visitas_premio_tipo: 'producto', visitas_premio_producto: 'Café Americano' };
const CFG_NOMBRE = { ...CFG_PESOS, visitas_premio_nombre: 'Postre de la casa' };

try {
  await limpiar();
  for (const n of [NEG_A, NEG_B]) await fijarModulo(n, 'rewards');
  await fijarConfig(NEG_A);
  await fijarConfig(NEG_B);

  // ── MIG ───────────────────────────────────────────────────────────────
  await t('MIG', 'la 187 es aditiva y va al final del runner', () => {
    const runner = leer('scripts', 'predeploy-run-032-033.mjs');
    const inicio = runner.indexOf('const SCRIPTS = [');
    const nombres = [...runner.slice(inicio, runner.indexOf('];', inicio)).matchAll(/'(\d{3}-[a-z][a-z0-9-]*)'/g)].map((m) => m[1]);
    assert.deepStrictEqual(nombres.slice(-3), ['186-rewards-programa-compartido', '187-rewards-premio-tipos', '188-rewards-escalera-premios'], `el final es ${nombres.slice(-3).join(', ')}`);
    assert.ok(leer('scripts', 'predeploy-187-rewards-premio-tipos.mjs').includes('187_rewards_premio_tipos.sql'));
    const sql = leer('migrations', '187_rewards_premio_tipos.sql').replace(/--[^\n]*/g, '');
    assert.ok(!/\b(DROP|DELETE|TRUNCATE|UPDATE)\b/i.test(sql), 'la 187 no es aditiva');
    for (const a of sql.match(/ALTER TABLE[^;]*;/g) || []) {
      assert.ok(/ADD COLUMN IF NOT EXISTS|ADD CONSTRAINT rewards_config_premio_valido/.test(a), `ALTER que no agrega: ${a.slice(0, 80)}`);
    }
    assert.ok(/IF NOT EXISTS \(SELECT 1 FROM pg_constraint WHERE conname = 'rewards_config_premio_valido'\)/.test(sql), 'la CHECK no es repetible');
  });

  await t('MIG', 'todos nacen en «pesos» sin nombre, y la reversa se niega si alguien ya usa otro', async () => {
    const { rows: [col] } = await pool.query(
      `SELECT column_default, is_nullable FROM information_schema.columns WHERE table_name = 'rewards_config' AND column_name = 'visitas_premio_tipo'`);
    assert.match(col.column_default, /'pesos'/); assert.strictEqual(col.is_nullable, 'NO');
    const down = leer('migrations', '187_rewards_premio_tipos_down.sql');
    assert.ok(/visitas_premio_tipo <> 'pesos' OR visitas_premio_nombre IS NOT NULL[\s\S]*RAISE EXCEPTION/.test(down), 'la reversa borraría cupones en uso');
    assert.ok(down.indexOf('RAISE EXCEPTION') < down.indexOf('DROP COLUMN'), 'la reversa borra antes de revisar');
  });

  await t('MIG', 'la CHECK de la base respalda lo que valida el servidor', async () => {
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      const intento = async (set) => {
        await c.query('SAVEPOINT s');
        try { await c.query(`UPDATE rewards_config SET ${set} WHERE tenant_id = $1`, [NEG_A]); await c.query('RELEASE SAVEPOINT s'); return null; }
        catch (e) { await c.query('ROLLBACK TO SAVEPOINT s'); return e.code; }
      };
      assert.strictEqual(await intento(`visitas_premio_tipo = 'regalo'`), '23514', 'aceptó un tipo inventado');
      assert.strictEqual(await intento(`visitas_premio_tipo = 'porcentaje', visitas_premio_porcentaje = 15`), '23514', 'aceptó un porcentaje sin tope');
      assert.strictEqual(await intento(`visitas_premio_porcentaje = 0`), '23514', 'aceptó 0%');
      assert.strictEqual(await intento(`visitas_premio_porcentaje = 101`), '23514', 'aceptó más de 100%');
      assert.strictEqual(await intento(`visitas_premio_tope = 0`), '23514', 'aceptó un tope de $0');
      assert.strictEqual(await intento(`visitas_premio_tipo = 'producto'`), '23514', 'aceptó un producto sin producto');
      assert.strictEqual(await intento(`visitas_premio_producto = '   '`), '23514', 'aceptó un producto en blanco');
      assert.strictEqual(await intento(`visitas_premio_nombre = '${'x'.repeat(41)}'`), '23514', 'aceptó un nombre de 41 letras');
      assert.strictEqual(await intento(`visitas_premio_tipo = 'porcentaje', visitas_premio_porcentaje = 15, visitas_premio_tope = 150`), null);
      assert.strictEqual(await intento(`visitas_premio_tipo = 'producto', visitas_premio_producto = 'Café'`), null);
    } finally {
      await c.query('ROLLBACK').catch(() => {});
      c.release();
    }
  });

  // ── CFG ───────────────────────────────────────────────────────────────
  await t('CFG', 'cada error de captura se rechaza con su código, sin recortar a escondidas', () => {
    const n = rw.normalizarConfigVisitas;
    rechazaSync(() => n({ visitas_premio_tipo: 'regalo' }), 'PREMIO_TIPO_INVALIDO');
    rechazaSync(() => n({ visitas_premio_porcentaje: 0 }), 'PREMIO_PORCENTAJE_INVALIDO');
    rechazaSync(() => n({ visitas_premio_porcentaje: 101 }), 'PREMIO_PORCENTAJE_INVALIDO');
    rechazaSync(() => n({ visitas_premio_porcentaje: 'diez' }), 'PREMIO_PORCENTAJE_INVALIDO');
    rechazaSync(() => n({ visitas_premio_tope: -5 }), 'PREMIO_TOPE_INVALIDO');
    rechazaSync(() => n({ visitas_premio_tope: 100001 }), 'PREMIO_TOPE_INVALIDO');
    rechazaSync(() => n({ visitas_premio_producto: 'x'.repeat(151) }), 'PREMIO_PRODUCTO_INVALIDO');
    rechazaSync(() => n({ visitas_premio_nombre: 'x'.repeat(41) }), 'PREMIO_NOMBRE_INVALIDO');
    rechazaSync(() => n({ visitas_premio_tipo: 'porcentaje', visitas_premio_porcentaje: 15 }), 'PREMIO_PORCENTAJE_INCOMPLETO');
    rechazaSync(() => n({ visitas_premio_tipo: 'porcentaje', visitas_premio_tope: 150 }), 'PREMIO_PORCENTAJE_INCOMPLETO');
    rechazaSync(() => n({ visitas_premio_tipo: 'producto', visitas_premio_producto: '  ' }), 'PREMIO_PRODUCTO_FALTA');
    assert.deepStrictEqual(n({ visitas_premio_tipo: 'porcentaje', visitas_premio_porcentaje: '15', visitas_premio_tope: '150', visitas_premio_nombre: '  Martes   de  15% ' }),
      { visitas_premio_tipo: 'porcentaje', visitas_premio_porcentaje: 15, visitas_premio_tope: 150, visitas_premio_nombre: 'Martes de 15%' });
    assert.deepStrictEqual(n({ visitas_premio_producto: '', visitas_premio_nombre: '   ', visitas_premio_tope: null }),
      { visitas_premio_producto: null, visitas_premio_nombre: null, visitas_premio_tope: null }, 'lo vacío no queda como null');
  });

  await t('CFG', 'guardar persiste el cupón y lo que un tipo no usa se conserva', async () => {
    const g = await rw.actualizarConfig(NEG_A, {
      visitas_premio_tipo: 'porcentaje', visitas_premio_porcentaje: 15, visitas_premio_tope: 150, visitas_premio_producto: 'Café',
    });
    assert.strictEqual(g.visitas_premio_tipo, 'porcentaje');
    assert.strictEqual(Number(g.visitas_premio_porcentaje), 15); assert.strictEqual(Number(g.visitas_premio_tope), 150);
    const p = await rw.actualizarConfig(NEG_A, { visitas_premio_tipo: 'pesos' });
    assert.strictEqual(p.visitas_premio_tipo, 'pesos');
    assert.strictEqual(Number(p.visitas_premio_porcentaje), 15, 'regresar a pesos borró el porcentaje');
    assert.strictEqual(p.visitas_premio_producto, 'Café', 'regresar a pesos borró el producto');
    assert.strictEqual(Number(p.visitas_premio), 100, 'el monto en pesos cambió');
    const nom = await rw.actualizarConfig(NEG_A, { visitas_premio_nombre: 'Cupón de cumpleaños' });
    assert.strictEqual(nom.visitas_premio_tipo, 'pesos', 'guardar solo el nombre cambió el tipo');
    assert.strictEqual(nom.visitas_premio_nombre, 'Cupón de cumpleaños');
    await fijarConfig(NEG_A);
  });

  // ── TXT ───────────────────────────────────────────────────────────────
  await t('TXT', 'pesos sin nombre propio: los textos de WhatsApp de siempre, letra por letra', () => {
    const p = rw.premioVisitas(CFG_PESOS);
    assert.deepStrictEqual(p, { tipo: 'pesos', nombre: '$100 de descuento', corto: '$100', clasico: true, condicion: null,
      monto: 100, porcentaje: null, tope: null, producto: null });
    const e4 = rw.estadoVisitas(4, CFG_PESOS);
    assert.strictEqual(e4.premio, 100, 'el premio del estado cambió');
    assert.strictEqual(rw.textoVisitaSumada(CFG_PESOS, e4),
      '🎉 ¡Sumaste una visita en Mapolato Rewards! Llevas *4 de 10*.\n\nTe faltan *6 visitas* para tu cupón de $100.');
    assert.strictEqual(rw.textoVisitaSumada(CFG_PESOS, rw.estadoVisitas(9, CFG_PESOS)),
      '🎉 ¡Sumaste una visita en Mapolato Rewards! Llevas *9 de 10*.\n\nTe falta *1 visita* para tu cupón de $100.');
    assert.strictEqual(rw.textoVisitaSumada(CFG_PESOS, rw.estadoVisitas(10, CFG_PESOS)),
      '🎉 ¡Completaste tu tarjeta de Mapolato Rewards! Llevas *10 de 10 visitas*.\n\nTu cupón de *$100* está listo: pídelo en caja en tu próxima visita.');
    const cents = { ...CFG_PESOS, visitas_premio: '99.50' };
    assert.strictEqual(rw.textoVisitaSumada(cents, rw.estadoVisitas(10, cents)),
      '🎉 ¡Completaste tu tarjeta de Mapolato Rewards! Llevas *10 de 10 visitas*.\n\nTu cupón de *$99.50* está listo: pídelo en caja en tu próxima visita.');
    // Una configuración de antes de la 187 (sin las columnas) es la clásica.
    const { visitas_premio_tipo, ...vieja } = CFG_PESOS;
    assert.strictEqual(rw.premioVisitas(vieja).clasico, true);
  });

  await t('TXT', 'pesos sin nombre propio: el pase de Apple y el de Google no cambian (ni su huella)', () => {
    const v = rw.estadoVisitas(10, CFG_PESOS);
    assert.deepStrictEqual(ap.textosCupon(v), { clasico: true, corto: '$100', nombre: '$100 de descuento',
      cuponDe: 'cupón de $100', unCupon: 'un cupón de $100 de descuento', condicion: '' });
    const datos = { negocio: { nombre: 'Mapolato Obispado', color: '#E8590C' }, programa: { nombre: 'Mapolato Rewards', config: CFG_PESOS }, visitas: 10 };
    const d = ap.disenoDelPase(datos);
    assert.deepStrictEqual(d.cupon, { premio: '$100' }, 'el diseño clásico ganó llaves (cambiaría la huella)');
    assert.strictEqual(ap.novedadDeVisitas(rw.estadoVisitas(0, CFG_PESOS)), ap.novedadDeVisitas(rw.estadoVisitas(0, { ...CFG_PESOS, visitas_premio_porcentaje: 15 })),
      'un campo que el tipo pesos no usa cambió el pase');
    assert.deepStrictEqual(gw.saldoGoogleDeVisitas(v), { label: 'Tu cupón', balance: { string: '$100 listo' } });
  });

  await t('TXT', 'porcentaje: nombre, corto y letra chica en WhatsApp, Apple y Google', () => {
    const p = rw.premioVisitas(CFG_PCT);
    assert.deepStrictEqual(p, { tipo: 'porcentaje', nombre: '15% de descuento', corto: '15%', clasico: false,
      condicion: 'Hasta $150 de descuento.', monto: null, porcentaje: 15, tope: 150, producto: null });
    assert.strictEqual(rw.estadoVisitas(10, CFG_PCT).premio, 0, 'un porcentaje dijo un monto fijo');
    assert.strictEqual(rw.textoVisitaSumada(CFG_PCT, rw.estadoVisitas(10, CFG_PCT)),
      '🎉 ¡Completaste tu tarjeta de Mapolato Rewards! Llevas *10 de 10 visitas*.\n\nTu cupón *«15% de descuento»* está listo: pídelo en caja en tu próxima visita.');
    assert.strictEqual(rw.textoVisitaSumada(CFG_PCT, rw.estadoVisitas(3, CFG_PCT)),
      '🎉 ¡Sumaste una visita en Mapolato Rewards! Llevas *3 de 10*.\n\nTe faltan *7 visitas* para tu cupón «15% de descuento».');
    const v = rw.estadoVisitas(10, CFG_PCT);
    const tc = ap.textosCupon(v);
    assert.strictEqual(tc.nombre, '15% de descuento'); assert.strictEqual(tc.corto, '15%');
    assert.strictEqual(tc.condicion, ' Hasta $150 de descuento.');
    const datos = { negocio: { nombre: 'Mapolato Obispado' }, programa: { nombre: 'Mapolato Rewards', config: CFG_PCT }, visitas: 10 };
    assert.deepStrictEqual(ap.disenoDelPase(datos).cupon, { premio: '15%', nombre: '15% de descuento' });
    assert.deepStrictEqual(gw.saldoGoogleDeVisitas(v), { label: 'Tu cupón', balance: { string: '¡Listo!' } });
    const vg = visitasDeTarjeta(datos);
    assert.ok(vg?.premioInfo?.nombre === '15% de descuento', 'la tarjeta no lleva el cupón a los pases');
  });

  await t('TXT', 'producto gratis y nombre propio: lo que ve el cliente', () => {
    const p = rw.premioVisitas(CFG_PROD);
    assert.strictEqual(p.nombre, 'Café Americano gratis'); assert.strictEqual(p.corto, 'GRATIS');
    assert.strictEqual(p.condicion, 'Pide Café Americano en caja y no se cobra.'); assert.strictEqual(p.clasico, false);
    assert.strictEqual(ap.novedadDeVisitas(rw.estadoVisitas(0, CFG_PROD)), 'Junta 10 visitas y gana tu cupón: Café Americano gratis.');
    const n = rw.premioVisitas(CFG_NOMBRE);
    assert.strictEqual(n.nombre, 'Postre de la casa'); assert.strictEqual(n.corto, '$100');
    assert.strictEqual(n.clasico, false, 'un nombre propio en pesos debe decirse');
    assert.strictEqual(rw.cuponDe(n), 'cupón «Postre de la casa»');
    assert.strictEqual(rw.unCuponDe(n), 'el cupón «Postre de la casa»');
    assert.strictEqual(rw.cuponDe(rw.premioVisitas(CFG_PESOS)), 'cupón de $100');
    const huella = (cfg) => createHash('sha256').update(JSON.stringify(ap.disenoDelPase({ negocio: { nombre: 'X' }, programa: { nombre: 'R', config: cfg }, visitas: 10 }))).digest('hex');
    assert.notStrictEqual(huella(CFG_NOMBRE), huella(CFG_PESOS), 'cambiar el nombre del cupón no actualiza los pases');
    assert.notStrictEqual(huella(CFG_PROD), huella(CFG_PCT));
  });

  await t('TXT', 'la consulta por WhatsApp dice el cupón del negocio', async () => {
    await fijarConfig(NEG_A, { visitas_premio_tipo: 'producto', visitas_premio_producto: 'Café Americano' });
    await inscribir(T.falta, NEG_A); await fijarVisitas(T.falta, NEG_A, 10);
    const txt = await rw.textoPuntosWhatsApp(NEG_A, T.falta);
    assert.match(txt, /¡Tu cupón \*«Café Americano gratis»\* está listo! Pídelo en caja\./);
    await fijarConfig(NEG_A);
    assert.match(await rw.textoPuntosWhatsApp(NEG_A, T.falta), /¡Tu cupón de \*\$100\* está listo! Pídelo en caja\./);
  });

  await t('TXT', 'la tarjeta y la tienda escapan el nombre del cupón (lo escribe el negocio)', () => {
    const tar = leer('panel', 'tarjeta.html');
    // Cada uso va dentro de esc(…), salvo uno: la declaración (o, para la
    // letra chica, la pregunta de si hay).
    for (const v of ['nombreCupon', 'cuponDe', 'pi.condicion']) {
      const usos = tar.split(v).length - 1 - 1;
      const escapados = tar.split(`esc(${v})`).length - 1;
      assert.ok(escapados >= 1 && escapados === usos, `la tarjeta pinta ${v} sin escapar (${escapados} de ${usos})`);
    }
    assert.ok(/esc\(pi \? 'el cupón «' \+ pi\.nombre/.test(tar), 'la regla de la tarjeta pinta el nombre sin escapar');
    const tie = leer('panel', 'tienda.html');
    const ini = tie.indexOf('function frasesCupon(v) {');
    const fin = tie.indexOf('\n}\n', ini) + 2;
    assert.ok(ini > 0 && fin > ini, 'falta frasesCupon en la tienda');
    const lineaEsc = tie.split('\n').find((l) => l.startsWith('const esc = '));
    assert.ok(lineaEsc, 'falta el esc de la tienda');
    const ctx = vm.createContext({ dineroCorto: (n) => `$${n}` });
    vm.runInContext(`${lineaEsc.replace('const esc', 'var esc')}\n${tie.slice(ini, fin)}`, ctx);
    const malo = ctx.frasesCupon({ premio: 0, premioInfo: { clasico: false, nombre: '<img src=x onerror=alert(1)>', condicion: '<b>' } });
    assert.ok(!/<img|<b>/.test(JSON.stringify(malo)), `la tienda pintó HTML del negocio: ${JSON.stringify(malo)}`);
    const clasico = ctx.frasesCupon({ premio: 100, premioInfo: { clasico: true, nombre: '$100 de descuento' } });
    assert.deepStrictEqual({ ...clasico }, {
      listo: '¡Cupón listo! Pide tus <strong>$100</strong> de descuento en caja.',
      cuponDe: 'cupón de $100', ganas: 'un cupón de $100 de descuento.',
    }, 'la tienda cambió los textos del cupón de pesos');
  });

  // ── CAJA ──────────────────────────────────────────────────────────────
  await productoMenu(NEG_A, CAFE, 45);
  await productoMenu(NEG_A, `Pan Premio ${suf}`, 30, false);
  await productoMenu(NEG_A, `pan premio ${suf}`, 32, true);

  await t('CAJA', 'porcentaje: el % de la venta sin pasar del tope', async () => {
    const cuenta = { visitas_balance: 10 };
    const caro = await rw.disponibleEnCaja(cuenta, 2000, CFG_PCT, NEG_A);
    assert.deepStrictEqual(caro.premio, { monto: 150, disponible: true, cabe: true, tipo: 'porcentaje',
      nombre: '15% de descuento', clasico: false, condicion: 'Hasta $150 de descuento.' });
    assert.strictEqual((await rw.disponibleEnCaja(cuenta, 400, CFG_PCT, NEG_A)).premio.monto, 60);
    const cero = await rw.disponibleEnCaja(cuenta, 0, CFG_PCT, NEG_A);
    assert.strictEqual(cero.premio.cabe, false); assert.strictEqual(cero.premio.monto, 0);
    const sin = await rw.disponibleEnCaja({ visitas_balance: 9 }, 2000, CFG_PCT, NEG_A);
    assert.strictEqual(sin.premio.disponible, false); assert.strictEqual(sin.premio.cabe, false);
  });

  await t('CAJA', 'producto: solo si va en la venta, con el precio del menú de la sucursal', async () => {
    const cfg = { ...CFG_PESOS, visitas_premio_tipo: 'producto', visitas_premio_producto: CAFE };
    const cuenta = { visitas_balance: 10 };
    const sinProducto = await rw.disponibleEnCaja(cuenta, 300, cfg, NEG_A, { productos: ['Torta'] });
    assert.strictEqual(sinProducto.premio.cabe, false);
    assert.strictEqual(sinProducto.premio.motivo, `Agrega ${CAFE} a la venta para usar el cupón`);
    const con = await rw.disponibleEnCaja(cuenta, 300, cfg, NEG_A, { productos: ['Torta', CAFE_SIN_ACENTO.toUpperCase()] });
    assert.strictEqual(con.premio.cabe, true, JSON.stringify(con.premio));
    assert.strictEqual(con.premio.monto, 45, 'no tomó el precio del menú');
    assert.strictEqual(con.premio.nombre, `${CAFE} gratis`);
    assert.strictEqual((await rw.disponibleEnCaja(cuenta, 20, cfg, NEG_A, { productos: [CAFE] })).premio.monto, 20, 'descontó más que la venta');
    const otra = await rw.disponibleEnCaja(cuenta, 300, cfg, NEG_B, { productos: [CAFE] });
    assert.strictEqual(otra.premio.cabe, false);
    assert.strictEqual(otra.premio.motivo, `${CAFE} no está en el menú de esta sucursal`);
    const pan = { ...cfg, visitas_premio_producto: `Pan Premio ${suf}` };
    assert.strictEqual((await rw.disponibleEnCaja(cuenta, 300, pan, NEG_A, { productos: [`PAN PREMIO ${suf}`] })).premio.monto, 32,
      'con dos productos del mismo nombre ganó el apagado');
  });

  await t('CAJA', 'pesos: lo de siempre (monto completo o no cabe), con su tipo', async () => {
    const r = await rw.disponibleEnCaja({ visitas_balance: 10 }, 150, CFG_PESOS, NEG_A);
    assert.deepStrictEqual(r.premio, { monto: 100, disponible: true, cabe: true, tipo: 'pesos', nombre: '$100 de descuento', clasico: true, condicion: null });
    const chico = await rw.disponibleEnCaja({ visitas_balance: 10 }, 80, CFG_PESOS, NEG_A);
    assert.strictEqual(chico.premio.cabe, false); assert.strictEqual(chico.premio.monto, 100);
  });

  await t('CAJA', 'montoPremioEnVenta: porcentaje sobre los productos, producto por una pieza', () => {
    const items = [{ nombre: 'café premio', cantidad: 2, precio_unitario: 55, precio_base: 45 }, { nombre: 'Torta', cantidad: 1, precio_unitario: 120 }];
    const pct = rw.premioVisitas(CFG_PCT);
    assert.deepStrictEqual(rw.montoPremioEnVenta(pct, { total: 230, items }), { monto: 34.5, cabe: true });
    assert.deepStrictEqual(rw.montoPremioEnVenta(pct, { total: 5000, items: [{ nombre: 'x', cantidad: 1, precio_unitario: 5000 }] }), { monto: 150, cabe: true });
    // Una promoción ya bajó la venta: el cupón nunca descuenta más que lo que queda.
    assert.deepStrictEqual(rw.montoPremioEnVenta({ ...pct, porcentaje: 100, tope: 1000 }, { total: 50, items }), { monto: 50, cabe: true }, 'descontó más que la venta');
    const prod = rw.premioVisitas({ ...CFG_PESOS, visitas_premio_tipo: 'producto', visitas_premio_producto: 'Café Premio' });
    assert.deepStrictEqual(rw.montoPremioEnVenta(prod, { total: 230, items }), { monto: 45, cabe: true }, 'cobró los extras o las dos piezas');
    assert.strictEqual(rw.montoPremioEnVenta(prod, { total: 120, items: items.slice(1) }).cabe, false);
    assert.strictEqual(rw.claveProducto('  Café   PREMIO '), 'cafe premio');
  });

  // ── PRE ───────────────────────────────────────────────────────────────
  await t('PRE', 'porcentaje: rebaja la venta con su monto y deja dicho qué cupón fue', async () => {
    await fijarConfig(NEG_A, { visitas_premio_tipo: 'porcentaje', visitas_premio_porcentaje: 15, visitas_premio_tope: 150 });
    await inscribir(T.pct, NEG_A); await fijarVisitas(T.pct, NEG_A, 12);
    await pedidoEn(NEG_A, FOLIO('pct'), ventaPremio(T.pct, 300, [
      { nombre: 'Torta', cantidad: 2, precio_unitario: 100 }, { nombre: 'Agua', cantidad: 4, precio_unitario: 25 }]));
    const r = await rw.registrarCanje(FOLIO('pct'), T.pct, 0, 'prueba', NEG_A);
    assert.deepStrictEqual(r, { tipo: 'premio', puntos: 0, visitas: 10, monto: 45, balancePosterior: 2, premio: '15% de descuento' });
    const [m] = (await movsDe(FOLIO('pct'))).filter((x) => x.tipo === 'premio');
    assert.deepStrictEqual(m.metadata, { monto_descuento: 45, visitas: 10, unidad: 'visitas', premio_tipo: 'porcentaje', premio: '15% de descuento', porcentaje: 15, tope: 150 });
    const p = await pedido(FOLIO('pct'));
    assert.strictEqual(Number(p.datos.total), 255, 'no rebajó la venta');
    assert.strictEqual(p.datos.rewards_canje?.premio, '15% de descuento');
    const canje = await rw.obtenerCanjeDeFolio(FOLIO('pct'), NEG_A);
    assert.strictEqual(canje.monto, 45); assert.strictEqual(canje.premio, '15% de descuento');
    assert.strictEqual(await rw.registrarCanje(FOLIO('pct'), T.pct, 0, 'prueba', NEG_A), null, 'cobró el cupón dos veces');
  });

  await t('PRE', 'porcentaje: cancelar regresa las visitas', async () => {
    await rw.revertirMovimientosFolio(FOLIO('pct'), NEG_A);
    assert.ok((await movsDe(FOLIO('pct'))).some((x) => x.tipo === 'visita_reverso'), 'no hubo reverso');
    assert.strictEqual((await cuentaDe(T.pct, NEG_A)).visitas_balance, 12);
  });

  await t('PRE', 'producto: descuenta una pieza al precio base; sin el producto no se cobra nada', async () => {
    await fijarConfig(NEG_A, { visitas_premio_tipo: 'producto', visitas_premio_producto: CAFE });
    await inscribir(T.prod, NEG_A); await fijarVisitas(T.prod, NEG_A, 10);
    await pedidoEn(NEG_A, FOLIO('sin'), ventaPremio(T.prod, 120, [{ nombre: 'Torta', cantidad: 1, precio_unitario: 120 }]));
    await rechazaMsg(rw.registrarCanje(FOLIO('sin'), T.prod, 0, 'prueba', NEG_A), new RegExp(`Agrega ${CAFE} a la venta`));
    assert.strictEqual((await cuentaDe(T.prod, NEG_A)).visitas_balance, 10, 'quitó visitas sin cobrar el cupón');
    assert.strictEqual((await movsDe(FOLIO('sin'))).length, 0);
    await pedidoEn(NEG_A, FOLIO('prod'), ventaPremio(T.prod, 230, [
      { nombre: CAFE_SIN_ACENTO, cantidad: 2, precio_unitario: 55, precio_base: 45 }, { nombre: 'Torta', cantidad: 1, precio_unitario: 120 }]));
    const r = await rw.registrarCanje(FOLIO('prod'), T.prod, 0, 'prueba', NEG_A);
    assert.strictEqual(r?.monto, 45, JSON.stringify(r)); assert.strictEqual(r.premio, `${CAFE} gratis`);
    const [m] = (await movsDe(FOLIO('prod'))).filter((x) => x.tipo === 'premio');
    assert.strictEqual(m.metadata.premio_tipo, 'producto'); assert.strictEqual(m.metadata.producto, CAFE);
    assert.strictEqual(Number((await pedido(FOLIO('prod'))).datos.total), 185);
    // Sin la venta no hay con qué calcular: no se cobra a ciegas.
    await fijarVisitas(T.prod, NEG_A, 10);
    await rechazaMsg(rw.registrarCanje(FOLIO('nada'), T.prod, 0, 'prueba', NEG_A, { tipo: 'premio' }), /No se encontró la venta para calcular el cupón/);
    assert.strictEqual((await cuentaDe(T.prod, NEG_A)).visitas_balance, 10);
  });

  await t('PRE', 'pesos sin nombre: el movimiento y la venta quedan como siempre', async () => {
    await fijarConfig(NEG_A);
    await inscribir(T.pesos, NEG_A); await fijarVisitas(T.pesos, NEG_A, 10);
    await pedidoEn(NEG_A, FOLIO('pesos'), ventaPremio(T.pesos, 150, [{ nombre: 'Torta', cantidad: 1, precio_unitario: 150 }]));
    const r = await rw.registrarCanje(FOLIO('pesos'), T.pesos, 0, 'prueba', NEG_A);
    assert.deepStrictEqual(r, { tipo: 'premio', puntos: 0, visitas: 10, monto: 100, balancePosterior: 0 });
    const [m] = (await movsDe(FOLIO('pesos'))).filter((x) => x.tipo === 'premio');
    assert.deepStrictEqual(m.metadata, { monto_descuento: 100, visitas: 10, unidad: 'visitas' });
    const canje = (await pedido(FOLIO('pesos'))).datos.rewards_canje;
    assert.ok(!('premio' in canje), 'la venta ganó una llave nueva');
    assert.strictEqual((await rw.obtenerCanjeDeFolio(FOLIO('pesos'), NEG_A)).premio, undefined);
  });

  await t('PRE', 'tarjeta compartida: el producto se busca por nombre en el menú y la venta de la sucursal', async () => {
    await pool.query('INSERT INTO rewards_programa_sucursales (negocio_id, programa_negocio_id) VALUES ($1, $2)', [NEG_B, NEG_A]);
    assert.strictEqual(await programaRewards(NEG_B), NEG_A);
    await fijarConfig(NEG_A, { visitas_premio_tipo: 'producto', visitas_premio_producto: CAFE });
    await productoMenu(NEG_B, CAFE_SIN_ACENTO, 39);
    await inscribir(T.grupo, NEG_B); await fijarVisitas(T.grupo, NEG_A, 10);
    const config = await rw.obtenerConfig(NEG_B);
    assert.strictEqual(config.visitas_premio_tipo, 'producto', 'la sucursal no ve el cupón de la dueña');
    const cuenta = await cuentaDe(T.grupo, NEG_A);
    const caja = await rw.disponibleEnCaja(cuenta, 200, config, NEG_B, { productos: [CAFE] });
    assert.strictEqual(caja.premio.monto, 39, 'la sucursal tomó el precio de la dueña');
    await pedidoEn(NEG_B, FOLIO('grupo'), ventaPremio(T.grupo, 200, [{ nombre: CAFE, cantidad: 1, precio_unitario: 39, precio_base: 39 }, { nombre: 'Torta', cantidad: 1, precio_unitario: 161 }]));
    const r = await rw.registrarCanje(FOLIO('grupo'), T.grupo, 0, 'prueba', NEG_B);
    assert.strictEqual(r?.monto, 39, JSON.stringify(r));
    const [m] = (await movsDe(FOLIO('grupo'))).filter((x) => x.tipo === 'premio');
    assert.strictEqual(m.tenant_id, NEG_A); assert.strictEqual(m.sucursal_id, NEG_B);
    assert.strictEqual(Number((await pedido(FOLIO('grupo'))).datos.total), 161);
    await pool.query('DELETE FROM rewards_programa_sucursales WHERE negocio_id = $1', [NEG_B]);
    await fijarConfig(NEG_A);
  });

  // ── HTTP ──────────────────────────────────────────────────────────────
  srv = await arrancarServidor({ PORT: PUERTO, TZ: 'America/Matamoros' }, { timeoutMs: 60000 });
  BASE = srv.base;
  const patch = (body, ck = ADMIN_A) => api('/api/rewards/config', { method: 'PATCH', body: JSON.stringify(body) }, ck);

  await t('HTTP', 'el administrador guarda el cupón; un error de captura da su código; el personal no entra', async () => {
    const ok = await patch({ modo: 'visitas', visitas_premio_tipo: 'porcentaje', visitas_premio_porcentaje: 20, visitas_premio_tope: 80, visitas_premio_nombre: 'Martes 20%' });
    assert.strictEqual(ok.status, 200);
    const j = await ok.json();
    assert.strictEqual(j.config.visitas_premio_tipo, 'porcentaje'); assert.strictEqual(j.config.visitas_premio_nombre, 'Martes 20%');
    const mal = await patch({ visitas_premio_tipo: 'porcentaje', visitas_premio_porcentaje: 20 });
    assert.strictEqual(mal.status, 400); assert.strictEqual((await mal.json()).codigo, 'PREMIO_PORCENTAJE_INCOMPLETO');
    const staff = await patch({ visitas_premio_tipo: 'pesos' }, STAFF_A);
    assert.strictEqual(staff.status, 403);
    assert.strictEqual((await rw.obtenerConfig(NEG_A)).visitas_premio_tipo, 'porcentaje', 'el personal cambió el cupón');
    const cfg = await (await api('/api/rewards/config')).json();
    assert.strictEqual(Number(cfg.visitas_premio_tope), 80);
  });

  await t('HTTP', 'canje-disponible usa los productos del carrito; una lista rota no tumba la caja', async () => {
    await fijarConfig(NEG_A, { visitas_premio_tipo: 'producto', visitas_premio_producto: CAFE });
    await inscribir(T.http, NEG_A); await fijarVisitas(T.http, NEG_A, 10);
    const url = (q) => `/api/rewards/cliente/${T.http}/canje-disponible?total=300${q}`;
    const con = await (await api(url(`&productos=${encodeURIComponent(JSON.stringify(['Torta', CAFE]))}`), {}, STAFF_A)).json();
    assert.strictEqual(con.premio?.cabe, true, JSON.stringify(con)); assert.strictEqual(con.premio.monto, 45);
    const sin = await (await api(url(''), {}, STAFF_A)).json();
    assert.strictEqual(sin.premio.cabe, false); assert.match(sin.premio.motivo, /Agrega/);
    const roto = await api(url('&productos=%7Bno-es-json'), {}, STAFF_A);
    assert.strictEqual(roto.status, 200);
    assert.strictEqual((await roto.json()).premio.cabe, false);
    const objeto = await api(url(`&productos=${encodeURIComponent(JSON.stringify({ a: CAFE }))}`), {}, STAFF_A);
    assert.strictEqual(objeto.status, 200); assert.strictEqual((await objeto.json()).premio.cabe, false);
    await fijarConfig(NEG_A);
  });

  // ── PAN ───────────────────────────────────────────────────────────────
  const html = leer('panel', 'index.html');
  const corte = (desde, hasta) => {
    const i = html.indexOf(desde);
    const j = html.indexOf(hasta, i + desde.length);
    assert.ok(i >= 0 && j > i, `no encontré ${desde}`);
    return html.slice(i, j);
  };

  await t('PAN', 'Config pinta el cupón con sus tres tipos y escapa lo que viene de la base', () => {
    const bloque = corte('function rwCfgBloquePremio(', '\n// Lo que verá el cliente');
    const escPanel = corte('function esc(s) {', '\n// Argumento de un manejador');
    const ctx = vm.createContext({});
    vm.runInContext(`${escPanel}\n${bloque}`, ctx);
    const num = (v, d) => (v == null ? d : Number(v));
    const h = ctx.rwCfgBloquePremio({ visitas_premio_tipo: 'producto', visitas_premio_producto: '"><img src=x onerror=alert(1)>', visitas_premio_nombre: '<script>x</script>', visitas_premio: 100 }, '', '', num);
    assert.ok(!/<img|<script>/.test(h), 'el panel inserta HTML del negocio');
    for (const s of ['value="pesos"', 'value="porcentaje"', 'value="producto" selected', 'id="rw-cfg-premio_tope"', 'id="rw-cfg-premio_nombre"', 'maxlength="40"', 'list="rw-cfg-premio-menu"']) {
      assert.ok(h.includes(s), `falta ${s}`);
    }
    assert.match(h, /id="rw-cfg-premio-producto" style=""/, 'el bloque del producto no se ve con tipo producto');
    assert.match(h, /id="rw-cfg-premio-porcentaje" style="display:none;/);
    const guardar = corte('async function guardarConfigRewards()', '\n}\n');
    for (const c of ['visitas_premio_tipo', 'visitas_premio_porcentaje', 'visitas_premio_tope', 'visitas_premio_producto', 'visitas_premio_nombre']) {
      assert.ok(guardar.includes(`datos.${c}`), `guardar no manda ${c}`);
    }
    const llenar = corte('async function rwCfgPremioLlenarMenu()', '\n}\n');
    assert.ok(llenar.includes('esc(n)'), 'la lista del menú se pinta sin escapar');
    assert.ok(corte('async function rwActualizarEstimacion()', '\n}\n').includes('&productos='), 'la caja no manda los productos del carrito');
  });

  await t('PAN', 'la caja dice el nombre del cupón, su motivo, y sigue el monto si cambia el carrito', () => {
    const ayudas = corte('let rwModoSabido = null;', '// ─── Entrada al tab');
    const pintar = corte('function rwPintarVisitasCaja(d) {', '\nfunction rwAplicarCanje()');
    const els = {};
    const el = (id) => (els[id] ||= { id, style: {}, dataset: {}, textContent: '' });
    const ctx = vm.createContext({
      document: { getElementById: el }, rwConfig: null, rwCanjeAplicado: null, quitados: 0, pintados: 0, avisos: [],
    });
    vm.runInContext(`${ayudas}
      function rwQuitarCanje() { quitados++; rwCanjeAplicado = null; }
      function posAviso(t) { avisos.push(t); }
      function renderCarrito() { pintados++; }
      ${pintar}`, ctx);
    const d = (premio) => ({ modo: 'visitas', sellos: 10, meta: 10, compra_minima: 100, suma_visita: true, ya_visito_hoy: false,
      bloques: 0, puntos: 0, valor: 0, premio });
    const pct = { monto: 60, disponible: true, cabe: true, tipo: 'porcentaje', nombre: '15% de descuento', clasico: false };

    ctx.rwPintarVisitasCaja(d(pct));
    assert.strictEqual(els['rw-canje-disponible'].textContent, '🎉 ¡Cupón listo! 15% de descuento (-$60)');
    assert.strictEqual(els['rw-canje-wrap'].dataset.nombre, '15% de descuento');
    assert.strictEqual(String(els['rw-canje-wrap'].dataset.monto), '60');

    ctx.rwPintarVisitasCaja(d({ monto: 0, disponible: true, cabe: false, tipo: 'producto', nombre: 'Café gratis', clasico: false, motivo: 'Agrega Café a la venta para usar el cupón' }));
    assert.strictEqual(els['rw-canje-disponible'].textContent, '🎉 Cupón listo (Café gratis): Agrega Café a la venta para usar el cupón');
    assert.strictEqual(els['rw-btn-canjear'].style.display, 'none');

    ctx.rwCanjeAplicado = { tipo: 'premio', puntos: 10, monto: 60 };
    ctx.rwPintarVisitasCaja(d({ ...pct, monto: 90 }));
    assert.strictEqual(ctx.rwCanjeAplicado.monto, 90, 'el cupón aplicado no siguió al carrito');
    assert.strictEqual(ctx.pintados, 1, 'no repintó el total');
    assert.strictEqual(els['rw-canje-aplicado-info'].textContent, '✓ Cupón aplicado («15% de descuento»): -$90');

    ctx.rwPintarVisitasCaja(d({ monto: 0, disponible: true, cabe: false, tipo: 'producto', nombre: 'Café gratis', clasico: false, motivo: 'Agrega Café a la venta para usar el cupón' }));
    assert.strictEqual(ctx.quitados, 1, 'un cupón que dejó de aplicar debe retirarse');
    assert.strictEqual(ctx.avisos.at(-1), 'Se retiró el cupón «Café gratis»: Agrega Café a la venta para usar el cupón.');

    // El de pesos de siempre, igual que antes (también sin las llaves nuevas).
    ctx.rwCanjeAplicado = null;
    ctx.rwPintarVisitasCaja(d({ monto: 100, disponible: true, cabe: true }));
    assert.strictEqual(els['rw-canje-disponible'].textContent, '🎉 ¡Cupón listo! $100 de descuento');
    assert.strictEqual(els['rw-canje-wrap'].dataset.nombre, '');
    ctx.rwPintarVisitasCaja(d({ monto: 100, disponible: true, cabe: false, tipo: 'pesos', clasico: true }));
    assert.strictEqual(els['rw-canje-disponible'].textContent, '🎉 Cupón listo ($100): la compra debe ser de al menos esa cantidad');
    ctx.rwCanjeAplicado = { tipo: 'premio', puntos: 10, monto: 100 };
    const antes = ctx.pintados;
    ctx.rwPintarVisitasCaja(d({ monto: 100, disponible: true, cabe: true, tipo: 'pesos', clasico: true }));
    assert.strictEqual(ctx.pintados, antes, 'el cupón de pesos aplicado se repintó sin cambiar');
    ctx.rwPintarVisitasCaja(d({ monto: 100, disponible: true, cabe: false, tipo: 'pesos', clasico: true }));
    assert.strictEqual(ctx.avisos.at(-1), 'Se retiró el cupón: la compra debe ser de al menos $100.');
  });
} finally {
  if (srv) {
    srv.detener();
    await new Promise((r) => { srv.proc.once('exit', r); setTimeout(r, 3000); });
  }
  await fijarConfig(NEG_A, { modo: 'puntos', nombre_programa: 'Rewards' }).catch(() => {});
  await fijarConfig(NEG_B, { modo: 'puntos', nombre_programa: 'Rewards' }).catch(() => {});
  await limpiar().catch(() => {});
  await pool.end().catch(() => {});
}

console.log(`\nRESULTADO: ${pasadas} pasadas, ${fallidas} fallidas de ${pasadas + fallidas}`);
if (fallidas) { console.log('\nFallos:'); fallos.forEach((f) => console.log(' - ' + f)); process.exit(1); }
