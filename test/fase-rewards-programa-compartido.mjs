// Tarjeta de Rewards compartida entre sucursales (migración 186, 5-dic-2026).
//
// Pedido de Mario (4-dic): «estaría bien que la misma tarjeta de visitas sea
// válida en Obispado y en Acuña». Plan aprobado el 5-dic («Sí, ármalo así»):
// una sucursal (Acuña) se une al programa de otra (Obispado, la dueña) desde
// Superadmin; se puede separar después. Una visita por día en todo el grupo y
// cada movimiento dice en qué sucursal pasó.
//
// Lo que esta suite sostiene:
//
//   MIG   La 186 es aditiva, va al final del runner y su reversa se niega si
//         hay sucursales unidas. El disparador no deja cadenas.
//   UNIR  Sin unir, cada negocio es su propio programa. La vista previa da lo
//         mismo que la unión y no deja rastro. Al unir, visitas y puntos pasan
//         a la tarjeta de la dueña sin perderse ni duplicarse (movimientos de
//         ida y vuelta), las tarjetas QR de la sucursal se dan de baja y queda
//         la auditoría. No se une dos veces, ni la dueña, ni en cadena, ni a
//         un negocio sin programa.
//   RES   Unida, la sucursal usa la configuración, las cuentas y la tarjeta de
//         la dueña; inscribir en la sucursal crea la cuenta en el programa y
//         la fila en SU Lista; el teléfono de cualquier sucursal no se inscribe.
//   ACU   Una compra en la sucursal suma en la tarjeta compartida con
//         `sucursal_id`; una visita por día en todo el grupo; el aviso sale
//         con el WhatsApp de la sucursal.
//   PRE   El premio se cobra en la sucursal (rebaja SU pedido); cancelar lo
//         devuelve; el reconciliador de cancelados lo encuentra; una venta de
//         antes de unirse se revierte sin bajar de cero.
//   CORTE El corte de la sucursal ve el canje hecho con la tarjeta compartida.
//   CIF   El resumen da lo de cada sucursal; los movimientos dicen dónde.
//   SEP   Separar regresa a la sucursal a su programa propio y deja lo
//         juntado con la dueña; queda auditado.
//   HTTP  Solo Superadmin une y separa (con `confirmar`); el administrador ve
//         con quién comparte; el personal no.
//   PAN   Superadmin y el panel enseñan la tarjeta compartida, escapando lo
//         que viene de la base.
import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { randomUUID } from 'crypto';
import assert from 'assert';
import { arrancarServidor } from './lib-servidor.mjs';
import { cookieSuperadminCon2fa } from './lib-superadmin-2fa.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const RAIZ = join(__dirname, '..');
const SEED = JSON.parse(readFileSync(join(__dirname, '.datos-prueba.json'), 'utf8'));
const PUERTO = process.env.TEST_PORT_RWPROG || '4791';
const leer = (...p) => readFileSync(join(RAIZ, ...p), 'utf8');

const { pool } = await import('../src/services/database.js');
const { crearTokenSesion } = await import('../src/services/session.js');
const rw = await import('../src/services/rewardsService.js');
const tq = await import('../src/services/rewardsTarjeta.js');
const prog = await import('../src/services/rewardsPrograma.js');
const { programaRewards, infoProgramaRewards } = await import('../src/services/rewardsProgramaDe.js');
const { reconciliarCanjesDePedidosCancelados } = await import('../src/services/tiendaRewards.js');
const { calcularCorteVivo } = await import('../src/services/cortesCaja.js');

let pasadas = 0, fallidas = 0;
const fallos = [];
async function t(cat, nombre, fn) {
  try { await fn(); console.log(`  OK  [${cat}] ${nombre}`); pasadas++; }
  catch (e) { console.log(`FALLO [${cat}] ${nombre}: ${e.message}`); fallidas++; fallos.push(`[${cat}] ${nombre}: ${e.message}`); }
}
async function rechaza(promesa, codigo) {
  try { await promesa; } catch (e) {
    assert.strictEqual(e.codigo || e.code, codigo, `rechazó con ${e.codigo || e.code}: ${e.message}`);
    return e;
  }
  throw new Error(`debía rechazar con ${codigo}`);
}

const NEG_A = SEED.negocioA; // la dueña
const NEG_B = SEED.negocioB; // la sucursal que se une
const NEG_C = SEED.negocioC;
const NEG_D = SEED.negocioD;
const SUPER_ID = SEED.superadminUsuarioId;
const sesion = (usuarioId, rol) => `xabor_sesion=${encodeURIComponent(crearTokenSesion({ usuarioId, negocioId: NEG_A, rol }))}`;
const ADMIN_A = sesion(SEED.adminNegocioAUsuarioId, 'admin');
const STAFF_A = sesion(SEED.staffNegocioAUsuarioId, 'staff');
const suf = Date.now().toString().slice(-6);
const TELS = [];
const usar = (n) => { const x = `86${suf}${String(n).padStart(2, '0')}`; TELS.push(x); return x; };
const FOLIO = (n) => `RP-${suf}-${n}`;
const T = {
  mov: usar(1), ambos: usar(2), cero: usar(3), saldo: usar(4), pre: usar(5), nueva: usar(6), propio: usar(7),
  propioB: usar(8),
};

// ── Fixtures ────────────────────────────────────────────────────────────
async function fijarModulo(negocioId, modulo, estado = 'activo') {
  await pool.query(`INSERT INTO negocio_modulos (negocio_id, modulo, estado) VALUES ($1,$2,$3)
    ON CONFLICT (negocio_id, modulo) DO UPDATE SET estado = $3`, [negocioId, modulo, estado]);
}
async function fijarConfig(negocioId, extra = {}) {
  const c = {
    activo: true, monto_por_punto: 10, puntos_por_peso: 0.5, canje_minimo: 100,
    canal_mostrador: true, canal_whatsapp: true, canal_telefono: true, canal_rappi: false, canal_tienda: true,
    vigencia_dias: null, modo: 'visitas', visitas_meta: 10, visitas_premio: 100, visitas_compra_minima: 100,
    puntos_canje_hasta: null, ...extra,
  };
  const cols = Object.keys(c);
  await pool.query(
    `INSERT INTO rewards_config (tenant_id, ${cols.join(', ')}) VALUES ($1, ${cols.map((_, i) => `$${i + 2}`).join(', ')})
     ON CONFLICT (tenant_id) DO UPDATE SET ${cols.map((k, i) => `${k} = $${i + 2}`).join(', ')}`,
    [negocioId, ...cols.map((k) => c[k])]);
}
async function encenderTarjeta(negocioId) {
  await pool.query('DELETE FROM configuracion WHERE negocio_id = $1 AND clave = $2', [negocioId, tq.CLAVE_TARJETA_QR]);
  await pool.query(`INSERT INTO configuracion (negocio_id, clave, valor) VALUES ($1,$2,'true')`, [negocioId, tq.CLAVE_TARJETA_QR]);
}
const inscribir = (tel, negocio, nombre = 'Cliente Grupo') =>
  rw.inscribirCliente({ negocioId: negocio, telefono: tel, nombre, origen: 'caja' }).then((r) => r.cuenta);
async function cuentaDe(tel, negocio) {
  return (await pool.query(
    `SELECT * FROM rewards_accounts WHERE tenant_id = $1 AND right(telefono, 10) = $2 ORDER BY id LIMIT 1`,
    [negocio, tel])).rows[0] || null;
}
async function cuentaSinInscribir(tel, negocio, puntos = 0) {
  await pool.query(`INSERT INTO clientes (telefono, nombre, negocio_id) VALUES ($1, 'Sin inscribir', $2) ON CONFLICT (telefono) DO NOTHING`, [tel, negocio]);
  await pool.query(`INSERT INTO rewards_accounts (telefono, tenant_id, nombre, puntos_balance) VALUES ($1, $2, 'Sin inscribir', $3)`, [tel, negocio, puntos]);
}
const fijarSaldo = (tel, negocio, visitas, puntos = 0) => pool.query(
  `UPDATE rewards_accounts SET visitas_balance = $3, puntos_balance = $4 WHERE tenant_id = $1 AND right(telefono, 10) = $2`,
  [negocio, tel, visitas, puntos]);
const movsDe = async (folio) => (await pool.query(
  `SELECT * FROM rewards_movements WHERE folio_venta = $1 ORDER BY id`, [folio])).rows;
const venta = (telefono, total = 150) => ({ total, canal: 'presencial', cliente: { telefono, nombre: 'Cliente Grupo' } });
async function pedidoEn(negocio, folio, datos, estado = 'nuevo') {
  await pool.query(
    `INSERT INTO pedidos_activos (folio, negocio_id, estado, datos, created_at, updated_at) VALUES ($1, $2, $3, $4, NOW(), NOW())`,
    [folio, negocio, estado, JSON.stringify(datos)]);
}
const pedido = async (folio) => (await pool.query('SELECT * FROM pedidos_activos WHERE folio = $1', [folio])).rows[0];

async function limpiar() {
  const todos = TELS.flatMap((x) => [x, `52${x}`, `521${x}`]);
  const q = async (sql, p) => { try { await pool.query(sql, p); } catch { /* sigue */ } };
  await q('DELETE FROM rewards_programa_sucursales WHERE negocio_id = ANY($1::uuid[])', [[NEG_B, NEG_C, NEG_D]]);
  await q(`DELETE FROM rewards_movements WHERE folio_venta LIKE $1`, [`RP-${suf}-%`]);
  await q(`DELETE FROM rewards_movements WHERE account_id IN (SELECT id FROM rewards_accounts WHERE telefono = ANY($1))`, [todos]);
  await q(`DELETE FROM rewards_bitacora WHERE account_id IN (SELECT id FROM rewards_accounts WHERE telefono = ANY($1))`, [todos]);
  await q(`DELETE FROM rewards_wallet_pases WHERE tarjeta_id IN (SELECT id FROM rewards_tarjetas WHERE telefono = ANY($1))`, [todos]);
  await q(`DELETE FROM rewards_tarjetas WHERE telefono = ANY($1)`, [todos]);
  await q(`DELETE FROM rewards_accounts WHERE telefono = ANY($1)`, [todos]);
  await q(`DELETE FROM negocio_telefonos_propios WHERE telefono = ANY($1)`, [todos]);
  await q(`DELETE FROM clientes_negocio WHERE telefono = ANY($1)`, [todos]);
  await q(`DELETE FROM clientes WHERE telefono = ANY($1)`, [todos]);
  await q(`DELETE FROM pedidos_activos WHERE folio LIKE $1`, [`RP-${suf}-%`]);
}

let srv = null;
let BASE = '';
const api = (ruta, opts = {}, ck = ADMIN_A) => fetch(BASE + ruta, {
  ...opts, headers: { 'Content-Type': 'application/json', Cookie: ck, ...(opts.headers || {}) },
});

try {
  await limpiar();
  for (const n of [NEG_A, NEG_B]) { await fijarModulo(n, 'rewards'); }
  await fijarConfig(NEG_A, { visitas_meta: 3, visitas_premio: 50, nombre_programa: 'Programa A' });
  await fijarConfig(NEG_B, { visitas_meta: 10, visitas_premio: 100, nombre_programa: 'Programa B' });
  // NEG_C y NEG_D sin programa: sirven para las cadenas y «sin programa».
  await pool.query('DELETE FROM rewards_config WHERE tenant_id = ANY($1::text[])', [[NEG_C, NEG_D]]);

  // ── MIG ───────────────────────────────────────────────────────────────
  await t('MIG', 'la 186 es aditiva y va al final del runner (solo la 187 detrás)', () => {
    const runner = leer('scripts', 'predeploy-run-032-033.mjs');
    const inicio = runner.indexOf('const SCRIPTS = [');
    const nombres = [...runner.slice(inicio, runner.indexOf('];', inicio)).matchAll(/'(\d{3}-[a-z][a-z0-9-]*)'/g)].map((m) => m[1]);
    assert.deepStrictEqual(nombres.slice(-4), ['185-rewards-mensajes', '186-rewards-programa-compartido', '187-rewards-premio-tipos', '188-rewards-escalera-premios'], `el final es ${nombres.slice(-4).join(', ')}`);
    assert.ok(leer('scripts', 'predeploy-186-rewards-programa-compartido.mjs').includes('186_rewards_programa_compartido.sql'));
    const sql = leer('migrations', '186_rewards_programa_compartido.sql').replace(/--[^\n]*/g, '').replace(/ON DELETE CASCADE/g, '');
    assert.ok(!/\b(DROP|DELETE|TRUNCATE|UPDATE)\b/i.test(sql.replace(/BEFORE INSERT OR UPDATE/g, '').replace(/DROP TRIGGER IF EXISTS[^;]*;/g, '')), 'la 186 no es aditiva');
    for (const a of sql.match(/ALTER TABLE[^;]*;/g) || []) assert.ok(/ADD COLUMN IF NOT EXISTS/.test(a), `ALTER que no agrega: ${a}`);
  });

  await t('MIG', 'la reversa se niega con sucursales unidas o movimientos de otra sucursal', () => {
    const down = leer('migrations', '186_rewards_programa_compartido_down.sql');
    assert.ok(/EXISTS \(SELECT 1 FROM rewards_programa_sucursales\)[\s\S]*RAISE EXCEPTION/.test(down), 'la reversa borraría uniones');
    assert.ok(/sucursal_id <> tenant_id[\s\S]*RAISE EXCEPTION/.test(down), 'la reversa borraría de qué sucursal es cada movimiento');
  });

  await t('MIG', 'el disparador no deja cadenas ni que un negocio sea su propia dueña', async () => {
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      await c.query('INSERT INTO rewards_programa_sucursales (negocio_id, programa_negocio_id) VALUES ($1, $2)', [NEG_C, NEG_A]);
      const intento = async (sql, p) => {
        await c.query('SAVEPOINT s');
        try { await c.query(sql, p); await c.query('RELEASE SAVEPOINT s'); return null; }
        catch (e) { await c.query('ROLLBACK TO SAVEPOINT s'); return e.code; }
      };
      assert.strictEqual(await intento('INSERT INTO rewards_programa_sucursales (negocio_id, programa_negocio_id) VALUES ($1, $2)', [NEG_D, NEG_C]), '23514', 'dejó unir a una sucursal que ya es miembro');
      assert.strictEqual(await intento('INSERT INTO rewards_programa_sucursales (negocio_id, programa_negocio_id) VALUES ($1, $2)', [NEG_A, NEG_D]), '23514', 'dejó que la dueña se uniera a otro');
      assert.strictEqual(await intento('INSERT INTO rewards_programa_sucursales (negocio_id, programa_negocio_id) VALUES ($1, $1)', [NEG_D]), '23514', 'dejó un negocio dueño de sí mismo');
    } finally {
      await c.query('ROLLBACK').catch(() => {});
      c.release();
    }
  });

  // ── Antes de unir ─────────────────────────────────────────────────────
  // Sucursal B: una persona con visitas y puntos (mov), una inscrita en las
  // dos (ambos), una sin nada (cero), una sin inscribir con puntos (saldo) y
  // una con una visita real de antes de unirse (pre). Y una tarjeta QR.
  await inscribir(T.mov, NEG_B); await fijarSaldo(T.mov, NEG_B, 2, 30);
  await inscribir(T.ambos, NEG_A); await fijarSaldo(T.ambos, NEG_A, 1);
  await inscribir(T.ambos, NEG_B); await fijarSaldo(T.ambos, NEG_B, 1);
  await cuentaSinInscribir(T.cero, NEG_B, 0);
  await cuentaSinInscribir(T.saldo, NEG_B, 15);
  await inscribir(T.pre, NEG_B);
  const visitaPre = await rw.acumularPuntos(FOLIO('pre'), venta(T.pre), NEG_B);
  await encenderTarjeta(NEG_B);
  const tarjetaB = await tq.emitirTarjeta({ negocioId: NEG_B, telefono: T.mov, origen: 'panel' });

  await t('UNIR', 'sin unir, cada negocio es su propio programa', async () => {
    assert.strictEqual(visitaPre?.visitas, 1, 'la visita de antes de unirse no se sumó');
    assert.strictEqual(await programaRewards(NEG_B), NEG_B);
    assert.strictEqual((await infoProgramaRewards(NEG_B)).compartido, false);
    assert.strictEqual((await rw.obtenerConfig(NEG_B)).visitas_meta, 10);
    const est = await prog.estadoProgramaNegocio(NEG_B);
    assert.strictEqual(est.unida, false);
    assert.ok(est.candidatas.some((c) => c.id === NEG_A && c.programa === 'Programa A' && c.modo === 'visitas'), 'falta la dueña en las candidatas');
    assert.ok(!est.candidatas.some((c) => c.id === NEG_C), 'ofreció un negocio sin programa');
  });

  const sumasB = (await pool.query(
    `SELECT COALESCE(sum(visitas_balance), 0)::int AS v, COALESCE(sum(puntos_balance), 0)::int AS p, count(*)::int AS n
       FROM rewards_accounts WHERE tenant_id = $1 AND activo AND telefono ~ '^[0-9]{10,13}$'`, [NEG_B])).rows[0];
  let vista = null, union = null;

  await t('UNIR', 'la vista previa da lo mismo que la unión y no deja rastro', async () => {
    vista = await prog.unirSucursal({ negocioId: NEG_B, programaNegocioId: NEG_A });
    assert.strictEqual(vista.aplicado, false);
    assert.strictEqual((await pool.query('SELECT count(*)::int AS n FROM rewards_programa_sucursales WHERE negocio_id = $1', [NEG_B])).rows[0].n, 0, 'la vista previa unió');
    assert.strictEqual((await cuentaDe(T.mov, NEG_B)).visitas_balance, 2, 'la vista previa movió visitas');
    assert.strictEqual(await cuentaDe(T.mov, NEG_A), null, 'la vista previa creó la cuenta');
    assert.strictEqual((await pool.query(`SELECT revocada_at FROM rewards_tarjetas WHERE codigo = $1`, [tarjetaB.codigo])).rows[0].revocada_at, null, 'la vista previa dio de baja la tarjeta');
    union = await prog.unirSucursal({ negocioId: NEG_B, programaNegocioId: NEG_A, superadminId: SUPER_ID, aplicar: true });
    assert.strictEqual(union.aplicado, true);
    assert.deepStrictEqual(union.resumen, vista.resumen, 'la vista previa no dijo lo que pasó');
    assert.deepStrictEqual(union.duena, { id: NEG_A, nombre: union.duena.nombre, programa: 'Programa A', modo: 'visitas' });
  });

  await t('UNIR', 'visitas y puntos pasan a la tarjeta de la dueña, sin perderse ni duplicarse', async () => {
    const r = union.resumen;
    assert.strictEqual(r.personas, sumasB.n, 'no contó a todas las personas');
    assert.strictEqual(r.visitas, sumasB.v, 'las visitas traídas no cuadran');
    assert.strictEqual(r.puntos, sumasB.p, 'los puntos traídos no cuadran');
    assert.deepStrictEqual({ nuevas: r.nuevas, yaEstaban: r.yaEstaban, sinNada: r.sinNada, inscritas: r.inscritas, noSeTrajeron: r.noSeTrajeron },
      { nuevas: 3, yaEstaban: 1, sinNada: 1, inscritas: 0, noSeTrajeron: 0 });
    const mov = await cuentaDe(T.mov, NEG_A);
    assert.ok(mov?.inscrito_at, 'la cuenta nueva no quedó inscrita');
    assert.strictEqual(mov.visitas_balance, 2); assert.strictEqual(mov.puntos_balance, 30);
    assert.strictEqual(mov.puntos_acumulados_total, 30, 'el acumulado (nivel) no viajó con los puntos');
    const movB = await cuentaDe(T.mov, NEG_B);
    assert.strictEqual(movB.visitas_balance, 0); assert.strictEqual(movB.puntos_balance, 0);
    assert.strictEqual((await cuentaDe(T.ambos, NEG_A)).visitas_balance, 2, 'las visitas de quien estaba en las dos no se sumaron');
    assert.strictEqual((await cuentaDe(T.pre, NEG_A)).visitas_balance, 1);
    const saldo = await cuentaDe(T.saldo, NEG_A);
    assert.strictEqual(saldo.puntos_balance, 15); assert.strictEqual(saldo.inscrito_at, null, 'inscribió a quien no lo estaba');
    assert.strictEqual(await cuentaDe(T.cero, NEG_A), null, 'creó una cuenta vacía en la dueña');
    // Ida y vuelta, cada una con la sucursal de donde vienen.
    const { rows: pares } = await pool.query(
      `SELECT tenant_id, tipo, puntos, sucursal_id FROM rewards_movements
        WHERE account_id = ANY($1) AND metadata ? 'union' ORDER BY tenant_id, tipo`, [[mov.id, movB.id]]);
    const v = (ten, tipo) => pares.find((p) => p.tenant_id === ten && p.tipo === tipo);
    assert.strictEqual(v(NEG_A, 'visita_ajuste')?.puntos, 2); assert.strictEqual(v(NEG_B, 'visita_ajuste')?.puntos, -2);
    assert.strictEqual(v(NEG_A, 'ajuste_positivo')?.puntos, 30); assert.strictEqual(v(NEG_B, 'ajuste_negativo')?.puntos, -30);
    assert.ok(pares.every((p) => p.sucursal_id === NEG_B), 'un movimiento de la unión no dice de qué sucursal viene');
  });

  await t('UNIR', 'las tarjetas QR de la sucursal se dan de baja y la unión queda auditada', async () => {
    const { rows: [tar] } = await pool.query('SELECT revocada_at, revocada_por FROM rewards_tarjetas WHERE codigo = $1', [tarjetaB.codigo]);
    assert.ok(tar.revocada_at, 'la tarjeta de la sucursal sigue vigente');
    assert.strictEqual(tar.revocada_por, `union:${NEG_A}`);
    assert.strictEqual(union.resumen.tarjetasDadasDeBaja, 1);
    const { rows: [fila] } = await pool.query('SELECT * FROM rewards_programa_sucursales WHERE negocio_id = $1', [NEG_B]);
    assert.strictEqual(fila.programa_negocio_id, NEG_A);
    assert.strictEqual(String(fila.unido_por), String(SUPER_ID));
    assert.deepStrictEqual(fila.resumen_union, union.resumen);
    const { rows: aud } = await pool.query(
      `SELECT superadmin_id, estado_nuevo FROM auditoria_plataforma WHERE negocio_id = $1 AND accion = 'rewards_programa_unido' ORDER BY id DESC LIMIT 1`, [NEG_B]);
    assert.strictEqual(String(aud[0]?.superadmin_id), String(SUPER_ID), 'falta la auditoría de la unión');
    assert.strictEqual(aud[0].estado_nuevo.programa, NEG_A);
  });

  await t('UNIR', 'no se une dos veces, ni la dueña, ni en cadena, ni a un negocio sin programa', async () => {
    const unir = (negocioId, programaNegocioId, extra = {}) => prog.unirSucursal({ negocioId, programaNegocioId, superadminId: SUPER_ID, aplicar: true, ...extra });
    await rechaza(unir(NEG_B, NEG_A), 'YA_UNIDA');
    await rechaza(unir(NEG_A, NEG_C), 'ES_DUENA');
    await rechaza(unir(NEG_C, NEG_B), 'DUENA_UNIDA');
    await rechaza(unir(NEG_C, NEG_D), 'SIN_PROGRAMA');
    await rechaza(unir(NEG_C, NEG_C), 'MISMO_NEGOCIO');
    await rechaza(unir(NEG_C, randomUUID()), 'NO_EXISTE');
    await rechaza(unir('no-es-uuid', NEG_A), 'NEGOCIO_INVALIDO');
    await rechaza(unir(NEG_C, NEG_A, { superadminId: null }), 'SIN_ACTOR');
    assert.strictEqual((await pool.query('SELECT count(*)::int AS n FROM rewards_programa_sucursales WHERE negocio_id = ANY($1::uuid[])', [[NEG_A, NEG_C, NEG_D]])).rows[0].n, 0);
  });

  // ── RES ───────────────────────────────────────────────────────────────
  await t('RES', 'la sucursal usa la configuración de la dueña; cambiarla desde la sucursal cambia la de la dueña', async () => {
    assert.strictEqual(await programaRewards(NEG_B), NEG_A);
    const cfg = await rw.obtenerConfig(NEG_B);
    assert.strictEqual(cfg.visitas_meta, 3); assert.strictEqual(Number(cfg.visitas_premio), 50);
    await rw.actualizarConfig(NEG_B, { nombre_programa: 'Programa Grupo' });
    const filas = Object.fromEntries((await pool.query(
      'SELECT tenant_id, nombre_programa FROM rewards_config WHERE tenant_id = ANY($1::text[])', [[NEG_A, NEG_B]])).rows.map((r) => [r.tenant_id, r.nombre_programa]));
    assert.strictEqual(filas[NEG_A], 'Programa Grupo', 'el cambio no llegó a la dueña');
    assert.strictEqual(filas[NEG_B], 'Programa B', 'se tocó la configuración guardada de la sucursal');
  });

  await t('RES', 'la cuenta es una sola: la caja de la sucursal la encuentra con sus visitas', async () => {
    const c = await rw.obtenerCuentaPorTelefono(T.mov, NEG_B);
    assert.strictEqual(c?.tenant_id, NEG_A);
    const enCaja = await rw.buscarClientesRewards(T.mov, NEG_B);
    assert.deepStrictEqual(enCaja.map((x) => x.visitas_balance), [2], 'la caja de la sucursal no ve la tarjeta compartida');
    const perfil = await rw.obtenerPerfilRewards(T.mov, NEG_B);
    assert.strictEqual(perfil?.cuenta?.visitas_balance ?? perfil?.visitas_balance, 2);
  });

  await t('RES', '«Mi cuenta» de la tienda de la sucursal enseña la tarjeta compartida', async () => {
    const { rows: [cli] } = await pool.query('SELECT id, telefono FROM clientes_negocio WHERE negocio_id = $1 AND telefono = $2', [NEG_B, T.mov]);
    const r = await (await import('../src/services/clientesNegocio.js')).rewardsDelCliente(NEG_B, cli);
    assert.strictEqual(r.modo, 'visitas'); assert.strictEqual(r.inscrito, true);
    assert.strictEqual(r.visitas?.sellos, 2, 'la tienda de la sucursal no ve las visitas');
    assert.strictEqual(r.visitas?.meta, 3, 'la tienda de la sucursal no usa la meta de la dueña');
  });

  await t('RES', 'inscribir en la sucursal crea la cuenta en el programa y la fila en la Lista de la sucursal', async () => {
    const c = await inscribir(T.nueva, NEG_B, 'Nueva Grupo');
    assert.strictEqual(c.tenant_id, NEG_A);
    assert.strictEqual(await cuentaDe(T.nueva, NEG_B), null, 'creó cuenta en el programa guardado de la sucursal');
    const enLista = (await pool.query('SELECT negocio_id::text AS n FROM clientes_negocio WHERE telefono = $1', [T.nueva])).rows.map((r) => r.n);
    assert.deepStrictEqual(enLista, [NEG_B], 'la Lista de Clientes no es la de la sucursal');
    const crm = await (await import('../src/services/clientesCrm.js')).listarClientesCrm(NEG_B, { q: T.nueva });
    assert.deepStrictEqual(crm.clientes.map((x) => x.conRewards), [true], 'la Lista de la sucursal no la ve en Rewards');
  });

  await t('RES', 'el teléfono de cualquier sucursal del grupo no se inscribe', async () => {
    // El de la dueña, en la sucursal; y el de la sucursal, en la dueña.
    await pool.query(`INSERT INTO negocio_telefonos_propios (negocio_id, telefono, origen) VALUES ($1, $2, 'manual')`, [NEG_A, T.propio]);
    await rechaza(rw.inscribirCliente({ negocioId: NEG_B, telefono: T.propio, nombre: 'Teléfono de A', origen: 'caja' }), 'TELEFONO_DEL_NEGOCIO');
    await pool.query(`INSERT INTO negocio_telefonos_propios (negocio_id, telefono, origen) VALUES ($1, $2, 'manual')`, [NEG_B, T.propioB]);
    await rechaza(rw.inscribirCliente({ negocioId: NEG_A, telefono: T.propioB, nombre: 'Teléfono de B', origen: 'caja' }), 'TELEFONO_DEL_NEGOCIO');
  });

  // ── ACU ───────────────────────────────────────────────────────────────
  await t('ACU', 'una compra en la sucursal suma en la tarjeta compartida y anota la sucursal', async () => {
    const r = await rw.acumularPuntos(FOLIO('b1'), venta(T.ambos), NEG_B);
    assert.strictEqual(r?.visitas, 1, JSON.stringify(r));
    const [m] = await movsDe(FOLIO('b1'));
    assert.strictEqual(m.tenant_id, NEG_A); assert.strictEqual(m.sucursal_id, NEG_B);
    assert.strictEqual((await cuentaDe(T.ambos, NEG_A)).visitas_balance, 3);
  });

  await t('ACU', 'una visita por día en todo el grupo', async () => {
    const r = await rw.acumularPuntos(FOLIO('a1'), venta(T.ambos), NEG_A);
    assert.strictEqual(r?.yaVisitoHoy, true, 'sumó dos visitas el mismo día en sucursales distintas');
    assert.strictEqual((await cuentaDe(T.ambos, NEG_A)).visitas_balance, 3);
  });

  await t('ACU', 'el aviso de WhatsApp sale con el número de la sucursal, no el de la dueña', () => {
    const src = leer('src', 'services', 'rewardsService.js');
    const llamadas = [...src.matchAll(/obtenerCredencialesWhatsappNegocio\(([^)]*)\)/g)].map((m) => m[1]);
    assert.ok(llamadas.length >= 2, 'no encontré los avisos');
    assert.ok(llamadas.every((a) => a === 'sucursal'), `un aviso usa ${llamadas.join(', ')}`);
  });

  // ── PRE ───────────────────────────────────────────────────────────────
  await t('PRE', 'el premio se cobra en la sucursal: baja la tarjeta compartida y rebaja el pedido de la sucursal', async () => {
    await pedidoEn(NEG_B, FOLIO('p1'), { total: 120, canal: 'presencial', cliente: { telefono: T.ambos, nombre: 'Cliente Grupo' }, rewards_pendiente: { tipo: 'premio', telefono: T.ambos } });
    const r = await rw.registrarCanje(FOLIO('p1'), T.ambos, 0, 'prueba', NEG_B);
    assert.strictEqual(r?.tipo, 'premio', JSON.stringify(r));
    assert.strictEqual(r.monto, 50); assert.strictEqual(r.balancePosterior, 0);
    const [m] = (await movsDe(FOLIO('p1'))).filter((x) => x.tipo === 'premio');
    assert.strictEqual(m.tenant_id, NEG_A); assert.strictEqual(m.sucursal_id, NEG_B);
    const p = await pedido(FOLIO('p1'));
    assert.strictEqual(Number(p.datos.total), 70, 'no rebajó el pedido de la sucursal');
    assert.strictEqual(p.datos.rewards_canje?.tipo, 'premio');
    assert.strictEqual(await rw.registrarCanje(FOLIO('p1'), T.ambos, 0, 'prueba', NEG_B), null, 'cobró el premio dos veces');
    const canje = await rw.obtenerCanjeDeFolio(FOLIO('p1'), NEG_B);
    assert.strictEqual(canje?.tipo, 'premio'); assert.strictEqual(canje.monto, 50);
  });

  await t('PRE', 'cancelar en la sucursal regresa el premio a la tarjeta compartida', async () => {
    await rw.revertirMovimientosFolio(FOLIO('p1'), NEG_B);
    const rev = (await movsDe(FOLIO('p1'))).find((x) => x.tipo === 'visita_reverso');
    assert.ok(rev, 'no hubo reverso');
    assert.strictEqual(rev.tenant_id, NEG_A); assert.strictEqual(rev.sucursal_id, NEG_B);
    assert.strictEqual((await cuentaDe(T.ambos, NEG_A)).visitas_balance, 3);
  });

  await t('PRE', 'el reconciliador de cancelados encuentra el premio cobrado en una sucursal', async () => {
    await pedidoEn(NEG_B, FOLIO('p2'), { total: 200, canal: 'presencial', cliente: { telefono: T.ambos, nombre: 'Cliente Grupo' }, rewards_pendiente: { tipo: 'premio', telefono: T.ambos } });
    assert.strictEqual((await rw.registrarCanje(FOLIO('p2'), T.ambos, 0, 'prueba', NEG_B))?.tipo, 'premio');
    assert.strictEqual((await cuentaDe(T.ambos, NEG_A)).visitas_balance, 0);
    await pool.query(`UPDATE pedidos_activos SET estado = 'cancelado', updated_at = NOW() WHERE folio = $1`, [FOLIO('p2')]);
    assert.ok(await reconciliarCanjesDePedidosCancelados(500) >= 1, 'el reconciliador no lo vio');
    assert.ok((await movsDe(FOLIO('p2'))).some((x) => x.tipo === 'visita_reverso' && x.tenant_id === NEG_A), 'no devolvió el premio');
    assert.strictEqual((await cuentaDe(T.ambos, NEG_A)).visitas_balance, 3);
  });

  await t('PRE', 'una venta de antes de unirse se revierte en su programa de origen, sin bajar de cero', async () => {
    await rw.revertirMovimientosFolio(FOLIO('pre'), NEG_B);
    const rev = (await movsDe(FOLIO('pre'))).find((x) => x.tipo === 'visita_reverso');
    assert.ok(rev, 'no encontró la venta de antes de unirse');
    assert.strictEqual(rev.tenant_id, NEG_B);
    assert.strictEqual((await cuentaDe(T.pre, NEG_B)).visitas_balance, 0, 'bajó de cero');
  });

  // ── CORTE ─────────────────────────────────────────────────────────────
  await t('CORTE', 'el corte de la sucursal ve el canje hecho con la tarjeta compartida', async () => {
    await pedidoEn(NEG_B, FOLIO('c1'), { total: 150, forma_pago: 'efectivo', pago_confirmado: true, canal: 'presencial', cliente: { nombre: 'Corte Grupo', telefono: T.mov } }, 'entregado');
    const cuenta = await cuentaDe(T.mov, NEG_A);
    await pool.query(
      `INSERT INTO rewards_movements (account_id, tenant_id, tipo, puntos, balance_anterior, balance_posterior, folio_venta, usuario, motivo, metadata, sucursal_id)
       VALUES ($1, $2, 'canje', -100, 130, 30, $3, 'prueba', 'Canje de puntos en venta', $4, $5)`,
      [cuenta.id, NEG_A, FOLIO('c1'), JSON.stringify({ monto_descuento: 50, puntos_canjeados: 100 }), NEG_B]);
    const corte = JSON.stringify(await calcularCorteVivo(NEG_B));
    assert.ok(corte.includes(FOLIO('c1')), 'el pedido no salió en el corte');
    assert.ok(corte.includes('"origen_dato":"rewards_movements"'), 'el corte no vio el canje de la tarjeta compartida');
  });

  // ── CIF ───────────────────────────────────────────────────────────────
  await t('CIF', 'el resumen dice qué pasó en cada sucursal', async () => {
    const res = await rw.obtenerResumenRewards(NEG_B);
    assert.strictEqual(res.programa?.compartido, true);
    assert.strictEqual(res.modo, 'visitas');
    const por = Object.fromEntries(res.programa.por_sucursal.map((s) => [s.id, s]));
    assert.strictEqual(por[NEG_A]?.duena, true);
    assert.strictEqual(por[NEG_B]?.visitas, 1, 'la visita de la sucursal no quedó a su nombre');
    assert.strictEqual(por[NEG_B]?.premios, 0, 'contó premios cancelados');
    assert.strictEqual(por[NEG_B]?.descuento, 50, 'el canje de la sucursal no se contó');
    const deA = await rw.obtenerResumenRewards(NEG_A);
    assert.ok(res.clientes_inscritos >= 4, `inscritos ${res.clientes_inscritos}`);
    assert.strictEqual(res.clientes_inscritos, deA.clientes_inscritos, 'la sucursal cuenta otras personas que la dueña');
    assert.strictEqual(res.visitas_actuales, deA.visitas_actuales);
    assert.strictEqual((await rw.obtenerResumenRewards(NEG_C)).programa?.compartido, false);
  });

  await t('CIF', 'los movimientos dicen en qué sucursal pasaron', async () => {
    const nombreB = (await pool.query('SELECT nombre FROM negocios WHERE id = $1', [NEG_B])).rows[0].nombre;
    const recientes = await rw.obtenerMovimientosRecientes(NEG_A, 200);
    const m = recientes.find((x) => x.folio_venta === FOLIO('b1'));
    assert.strictEqual(m?.sucursal, nombreB);
  });

  await t('CIF', 'la tarjeta QR se da en el programa, aunque se pida en la sucursal', async () => {
    await encenderTarjeta(NEG_A);
    const tar = await tq.emitirTarjeta({ negocioId: NEG_B, telefono: T.mov, origen: 'panel' });
    assert.notStrictEqual(tar.codigo, tarjetaB.codigo);
    const { rows: [f] } = await pool.query('SELECT negocio_id::text AS n FROM rewards_tarjetas WHERE codigo = $1', [tar.codigo]);
    assert.strictEqual(f.n, NEG_A);
  });

  // ── SEP ───────────────────────────────────────────────────────────────
  await t('SEP', 'separar regresa la sucursal a su programa y deja lo juntado con la dueña', async () => {
    const r = await prog.separarSucursal({ negocioId: NEG_B, superadminId: SUPER_ID });
    assert.strictEqual(r.separado, true);
    assert.strictEqual(await programaRewards(NEG_B), NEG_B);
    const cfg = await rw.obtenerConfig(NEG_B);
    assert.strictEqual(cfg.visitas_meta, 10); assert.strictEqual(cfg.nombre_programa, 'Programa B');
    assert.strictEqual((await cuentaDe(T.mov, NEG_A)).visitas_balance, 2, 'la dueña perdió lo juntado');
    const { rows: aud } = await pool.query(
      `SELECT estado_anterior FROM auditoria_plataforma WHERE negocio_id = $1 AND accion = 'rewards_programa_separado' ORDER BY id DESC LIMIT 1`, [NEG_B]);
    assert.strictEqual(aud[0]?.estado_anterior?.programa, NEG_A, 'falta la auditoría de la separación');
    await rechaza(prog.separarSucursal({ negocioId: NEG_B, superadminId: SUPER_ID }), 'NO_UNIDA');
    await rechaza(prog.separarSucursal({ negocioId: NEG_B }), 'SIN_ACTOR');
  });

  // ── HTTP ──────────────────────────────────────────────────────────────
  srv = await arrancarServidor({ PORT: PUERTO, TZ: 'America/Matamoros' }, { timeoutMs: 60000 });
  BASE = srv.base;
  const SUPER = await cookieSuperadminCon2fa({ usuarioId: SUPER_ID, negocioId: NEG_A });
  const ruta = (neg, extra = '') => `/api/superadmin/negocios/${neg}/rewards/programa${extra}`;
  const post = (url, body, ck = SUPER) => api(url, { method: 'POST', body: JSON.stringify(body) }, ck);

  await t('HTTP', 'solo Superadmin ve y usa las rutas del programa', async () => {
    assert.strictEqual((await api(ruta(NEG_B), {}, ADMIN_A)).status, 403);
    assert.strictEqual((await post(ruta(NEG_B, '/unir'), { programaNegocioId: NEG_A, confirmar: true }, ADMIN_A)).status, 403);
    assert.strictEqual((await post(ruta(NEG_B, '/separar'), { confirmar: true }, STAFF_A)).status, 403);
    assert.strictEqual((await fetch(BASE + ruta(NEG_B))).status, 401);
    assert.strictEqual(await programaRewards(NEG_B), NEG_B, 'alguien sin permiso la unió');
  });

  await t('HTTP', 'Superadmin: estado, vista previa, unir con confirmar, separar', async () => {
    const est = await api(ruta(NEG_B), {}, SUPER);
    assert.strictEqual(est.status, 200);
    assert.strictEqual(est.headers.get('cache-control'), 'no-store');
    const ej = await est.json();
    assert.ok(ej.candidatas.some((c) => c.id === NEG_A));
    const vp = await post(ruta(NEG_B, '/vista-previa'), { programaNegocioId: NEG_A });
    assert.strictEqual(vp.status, 200);
    assert.strictEqual((await vp.json()).aplicado, false);
    assert.strictEqual(await programaRewards(NEG_B), NEG_B, 'la vista previa unió');
    const sin = await post(ruta(NEG_B, '/unir'), { programaNegocioId: NEG_A });
    assert.strictEqual(sin.status, 400); assert.strictEqual((await sin.json()).codigo, 'SIN_CONFIRMAR');
    const ok = await post(ruta(NEG_B, '/unir'), { programaNegocioId: NEG_A, confirmar: true });
    assert.strictEqual(ok.status, 200);
    const oj = await ok.json();
    assert.strictEqual(oj.ok, true); assert.strictEqual(oj.aplicado, true);
    assert.strictEqual(await programaRewards(NEG_B), NEG_A);
    const otra = await post(ruta(NEG_B, '/unir'), { programaNegocioId: NEG_A, confirmar: true });
    assert.strictEqual(otra.status, 409); assert.strictEqual((await otra.json()).codigo, 'YA_UNIDA');
    const raro = await api(ruta('no-es-uuid'), {}, SUPER);
    assert.strictEqual(raro.status, 400);
    const sinSep = await post(ruta(NEG_B, '/separar'), {});
    assert.strictEqual(sinSep.status, 400);
    assert.strictEqual(await programaRewards(NEG_B), NEG_A, 'separó sin confirmar');
  });

  await t('HTTP', 'el administrador ve con quién comparte la tarjeta; el personal no', async () => {
    const r = await api('/api/rewards/programa', {}, ADMIN_A);
    assert.strictEqual(r.status, 200);
    const j = await r.json();
    assert.strictEqual(j.compartido, true); assert.strictEqual(j.esDuena, true);
    assert.deepStrictEqual(j.sucursales.map((s) => s.id).sort(), [NEG_A, NEG_B].sort());
    assert.strictEqual((await api('/api/rewards/programa', {}, STAFF_A)).status, 403);
    const sep = await post(ruta(NEG_B, '/separar'), { confirmar: true });
    assert.strictEqual(sep.status, 200);
    assert.strictEqual(await programaRewards(NEG_B), NEG_B);
    const j2 = await (await api('/api/rewards/programa', {}, ADMIN_A)).json();
    assert.strictEqual(j2.compartido, false);
  });

  // ── PAN ───────────────────────────────────────────────────────────────
  await t('PAN', 'Superadmin enseña la tarjeta compartida y escapa lo que viene de la base', () => {
    const html = leer('panel', 'superadmin.html');
    for (const s of ['id="dt-rewards-programa"', 'function cargarProgramaRewards(', 'function vistaPreviaProgramaRewards(',
      'function unirProgramaRewards(', 'function separarProgramaRewards(', '/rewards/programa/unir', 'confirmar: true']) {
      assert.ok(html.includes(s), `falta ${s}`);
    }
    const ini = html.indexOf('function pintarProgramaRewards(');
    const cuerpo = html.slice(ini, html.indexOf('\nfunction ', ini + 10));
    for (const campo of ['s.nombre', 'c.nombre', 'c.programa']) {
      assert.ok(cuerpo.includes(`escaparHTML(${campo})`), `${campo} se pinta sin escapar`);
    }
    assert.ok(/cargarProgramaRewards\(\)/.test(html.slice(html.indexOf('function verDetalleNegocio'))), 'no se carga al abrir el negocio');
  });

  await t('PAN', 'el panel avisa en Config y da las cifras por sucursal', () => {
    const html = leer('panel', 'index.html');
    for (const s of ['id="rw-por-sucursal"', 'id="rw-config-compartido"', "'/api/rewards/programa'", 'function rwPintarPorSucursal(', 'esc(m.sucursal)']) {
      assert.ok(html.includes(s), `falta ${s}`);
    }
    const ini = html.indexOf('function rwPintarPorSucursal(');
    const cuerpo = html.slice(ini, html.indexOf('\nfunction ', ini + 10));
    assert.ok(cuerpo.includes('esc(s.nombre'), 'el nombre de la sucursal se pinta sin escapar');
    const srvJs = leer('src', 'server.js');
    assert.ok(/registrarRutasProgramaRewards\(app, \{ requireSuperadmin, requireAdminSeguro, requireModulo \}\)/.test(srvJs), 'las rutas no se montan');
  });
} finally {
  if (srv) {
    srv.detener();
    await new Promise((r) => { srv.proc.once('exit', r); setTimeout(r, 3000); });
  }
  await pool.query('DELETE FROM configuracion WHERE negocio_id = ANY($1::uuid[]) AND clave = $2', [[NEG_A, NEG_B], tq.CLAVE_TARJETA_QR]).catch(() => {});
  await fijarConfig(NEG_A, { modo: 'puntos', nombre_programa: 'Rewards' }).catch(() => {});
  await limpiar().catch(() => {});
  await pool.end().catch(() => {});
}

console.log(`\nRESULTADO: ${pasadas} pasadas, ${fallidas} fallidas de ${pasadas + fallidas}`);
if (fallidas) { console.log('\nFallos:'); fallos.forEach((f) => console.log(' - ' + f)); process.exit(1); }
