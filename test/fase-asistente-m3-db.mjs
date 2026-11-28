// ASISTENTE DEL RESTAURANTE, Mejora 3: el encabezado a cualquier hora, contra
// Postgres. Sin red externa y sin IA (el encabezado no la usa).
//
// Dos sucursales y sus ventas INVENTADAS, creadas aquí y borradas al final.
// Cubre:
//   B. la bandera es por sucursal y solo «true» la enciende;
//   S. sin la bandera, el encabezado es EXACTAMENTE el de siempre;
//   M. con la bandera: antes de abrir (el cierre de ayer y lo esperado, con
//      sus cifras), con ventas (lo de siempre tal cual), una hora después
//      del cierre (el resumen) y un día cerrado capturado (no abre);
//   H. un horario dañado se trata como sin horario;
//   F. si la bandera o el encabezado nuevo fallan, sale el de siempre;
//   C. la historia se guarda 15 minutos por sucursal y día;
//   X. ninguna sucursal ve lo de la otra;
//   R. la reversa: apagar la bandera devuelve el de siempre.
import assert from 'node:assert/strict';

// ── Guardas: solo base local de pruebas, solo red local ──────────────────────
if (!process.env.DATABASE_URL) { console.error('Falta DATABASE_URL'); process.exit(2); }
{
  const url = new URL(process.env.DATABASE_URL);
  assert(['127.0.0.1', 'localhost'].includes(url.hostname), 'solo base local');
  assert.match(url.pathname, /^\/test_botones_/, 'solo una base test_botones_*');
  assert.match(process.env.NODE_OPTIONS || '', /red-solo-local/, 'corre con NODE_OPTIONS=--import=./test/red-solo-local.mjs');
}

const { pool, actualizarConfiguracion } = await import('../src/services/database.js');
const { instanteLocal, fechaOperativaDe } = await import('../src/services/cortesCaja.js');
const R = await import('../src/asistenteRestaurante/reglas.js');
const PA = await import('../src/asistenteRestaurante/pantalla.js');
const E = await import('../src/asistenteRestaurante/encabezado.js');

let pasadas = 0, fallidas = 0; const fallos = [];
async function t(nombre, fn) {
  if (process.env.CASOS && !new RegExp(process.env.CASOS).test(nombre)) return;
  try { await fn(); console.log(`  OK  ${nombre}`); pasadas++; }
  catch (e) { console.log(`FALLO ${nombre}: ${e.message}`); fallidas++; fallos.push(`${nombre}: ${e.message}`); }
}

const TZ = 'America/Matamoros';
const HOY = fechaOperativaDe(new Date(), TZ);
const dia = (n) => R.sumarDias(HOY, n);
const a = (fecha, h, mi = 0) => { const [y, mo, d] = fecha.split('-').map(Number); return instanteLocal(y, mo, d, h, mi, 0, TZ); };
const TAG = 'AE' + (Date.now() % 1e8).toString(36).toUpperCase();
const SLUG = (l) => `${TAG.toLowerCase()}-asis-m3-${l}`;
const q = (sql, params) => pool.query(sql, params);
const uno = async (sql, params) => (await q(sql, params)).rows[0];
// Las llaves que agrega la Mejora 3; lo demás es el encabezado de siempre.
const NUEVAS = ['version', 'momento', 'estado', 'plural', 'ayer', 'esperado', 'resumen'];
const deSiempre = (c) => Object.fromEntries(Object.entries(c).filter(([k]) => !NUEVAS.includes(k)));

async function limpiar() {
  const { rows } = await q(`SELECT id FROM negocios WHERE slug LIKE '%-asis-m3-_'`);
  for (const { id } of rows) {
    const del = (sql) => q(sql, [id]).catch(() => {});
    await del('DELETE FROM pedidos_activos WHERE negocio_id = $1');
    await del('DELETE FROM configuracion WHERE negocio_id = $1');
    await del('DELETE FROM negocio_modulos WHERE negocio_id = $1');
    await del('DELETE FROM usuario_negocios WHERE negocio_id = $1');
  }
  for (const { id } of rows) {
    await q('DELETE FROM usuario_negocios WHERE usuario_id IN (SELECT id FROM usuarios WHERE negocio_id = $1)', [id]).catch(() => {});
    await q('DELETE FROM usuarios WHERE negocio_id = $1', [id]).catch(() => {});
    await q('DELETE FROM negocios WHERE id = $1', [id]).catch(() => {});
  }
}

try {
  await limpiar();
  async function negocio(l, nombre) {
    const n = await uno('INSERT INTO negocios (nombre, slug, bot_whatsapp_activo) VALUES ($1, $2, true) RETURNING id', [nombre, SLUG(l)]);
    for (const m of ['pos', 'caja']) await q(`INSERT INTO negocio_modulos (negocio_id, modulo, estado) VALUES ($1,$2,'activo')`, [n.id, m]);
    await actualizarConfiguracion({ timezone: TZ }, n.id);
    return n.id;
  }
  async function usuario(neg, nombre, rol) {
    const u = await uno(`INSERT INTO usuarios (negocio_id, nombre, email, password_hash, activo) VALUES ($1,$2,$3,'x',true) RETURNING id`,
      [neg, nombre, `${TAG.toLowerCase()}-${nombre.replace(/\W+/g, '').toLowerCase()}@test.local`]);
    await q('INSERT INTO usuario_negocios (usuario_id, negocio_id, rol, activo) VALUES ($1,$2,$3,true)', [u.id, neg, rol]);
    return u.id;
  }
  async function cfg(neg, clave, valor) {
    await q('DELETE FROM configuracion WHERE negocio_id = $1 AND clave = $2', [neg, clave]);
    if (valor !== undefined) await q('INSERT INTO configuracion (negocio_id, clave, valor) VALUES ($1,$2,$3)', [neg, clave, valor]);
  }
  let folio = 0;
  async function venta(neg, L, instante, total) {
    const f = `ACE-${TAG}-${L}${++folio}`;
    await q('INSERT INTO pedidos_activos (folio, estado, datos, negocio_id, created_at) VALUES ($1,$2,$3,$4,$5::timestamp)',
      [f, 'entregado', JSON.stringify({ id: f, canal: 'pos', modalidad: 'recoger en tienda', forma_pago: 'efectivo', subtotal: total, total,
        items: [{ nombre: 'Café', cantidad: 1, precio_unitario: total }] }), neg, instante.toISOString()]);
    return f;
  }
  // Abre todos los días de 7:30 a 14:30 (así no importa qué día corre la suite).
  const SEMANA = Object.fromEntries(['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado']
    .map((d) => [d, { abierto: true, apertura: '07:30', cierre: '14:30' }]));
  const horario = (cierres = []) => JSON.stringify({ horarios: SEMANA, cierres_especiales: cierres });

  const NOMBRE_A = `${TAG} Sucursal A`, NOMBRE_B = `${TAG} Sucursal B`;
  const A = await negocio('a', NOMBRE_A);
  const B = await negocio('b', NOMBRE_B);
  const NA = { id: A, nombre: NOMBRE_A, tz: TZ };
  const NB = { id: B, nombre: NOMBRE_B, tz: TZ };
  const ADMIN_A = await usuario(A, `${TAG} Dueño A`, 'admin');
  const ADMIN_B = await usuario(B, `${TAG} Dueño B`, 'admin');
  await cfg(A, 'reglas_atencion', horario());
  await cfg(B, 'reglas_atencion', horario());

  // Sucursal A (umbral de pedido grande: $1,000):
  //   ayer: 3 × $100 + un pedido grande de $2,500 → $300 en 3 (promedio $100);
  //   hace 8 días (el mismo día de la semana anterior a ayer): 2 × $100 → +50 %;
  //   hace 7 días: $200 a las 10 y 11 → $400; hace 14: 10, 11 y 12 → $600;
  //   hace 21: 9, 10, 11 y 12 → $800; hace 28: nada.
  //   ⇒ se esperan $600 (de $400 a $800), ≈3 tickets, más venta de 10 a 12.
  for (const h of [8, 9, 10]) await venta(A, 'A', a(dia(-1), h), 100);
  await venta(A, 'A', a(dia(-1), 11), 2500);
  for (const h of [8, 9]) await venta(A, 'A', a(dia(-8), h), 100);
  for (const h of [10, 11]) await venta(A, 'A', a(dia(-7), h), 200);
  for (const h of [10, 11, 12]) await venta(A, 'A', a(dia(-14), h), 200);
  for (const h of [9, 10, 11, 12]) await venta(A, 'A', a(dia(-21), h), 200);
  // Sucursal B: ayer $120 contra $60 (+100 %); hace 7 días $90 y hace 14 $110 → se esperan $100.
  await venta(B, 'B', a(dia(-1), 9), 120);
  await venta(B, 'B', a(dia(-8), 9), 60);
  await venta(B, 'B', a(dia(-7), 10), 90);
  await venta(B, 'B', a(dia(-14), 11), 110);

  const pantalla = async (neg, u, ahora, db = pool) => (await PA.leerPantalla(db, { negocioId: neg, usuarioId: u, ahora })).comoVa;
  const deAntes = (neg, ahora) => PA.comoVaElDia(pool, { negocio: neg, ahora });
  const fresco = () => { E.olvidarHistoria(); PA.olvidarUmbrales(); };

  // ═══ B. La bandera ═════════════════════════════════════════════════════
  await t('B1. la bandera es por sucursal y solo «true» la enciende; sin sucursal no lee nada', async () => {
    assert.equal(E.BANDERA_ENCABEZADO, 'asistente_restaurante_encabezado_v2');
    assert.equal(await E.encabezadoV2Encendido(pool, A), false, 'nace encendida');
    for (const v of ['1', 'si', 'TRUE', 'True', 'false', '', 'verdadero', 'true!']) {
      await cfg(A, E.BANDERA_ENCABEZADO, v);
      assert.equal(await E.encabezadoV2Encendido(pool, A), false, `«${v}» la encendió`);
    }
    await cfg(A, E.BANDERA_ENCABEZADO, ' true ');
    assert.equal(await E.encabezadoV2Encendido(pool, A), true);
    await cfg(A, E.BANDERA_ENCABEZADO, 'true');
    assert.equal(await E.encabezadoV2Encendido(pool, A), true);
    assert.equal(await E.encabezadoV2Encendido(pool, B), false, 'encender A encendió B');
    for (const malo of [null, '', 'x', `${A}' OR 1=1 --`]) {
      await assert.rejects(E.encabezadoV2Encendido(pool, malo), (e) => e.code === 'TENANT_CONTEXT_REQUIRED');
      await assert.rejects(E.leerHorario(pool, malo), (e) => e.code === 'TENANT_CONTEXT_REQUIRED');
      await assert.rejects(E.leerHistoria(pool, { negocio: { id: malo, tz: TZ }, hoy: HOY }), (e) => e.code === 'TENANT_CONTEXT_REQUIRED');
    }
    await cfg(A, E.BANDERA_ENCABEZADO, undefined);
  });

  // ═══ S. Sin la bandera ═════════════════════════════════════════════════
  await t('S1. sin la bandera, a cualquier hora, el encabezado es EXACTAMENTE el de siempre (ni una llave nueva)', async () => {
    fresco();
    for (const ahora of [a(HOY, 6), a(HOY, 10), a(HOY, 16)]) {
      const c = await pantalla(A, ADMIN_A, ahora);
      assert.deepEqual(c, await deAntes(NA, ahora));
      for (const k of NUEVAS) assert.ok(!(k in c), `apareció «${k}» sin la bandera`);
    }
  });

  // ═══ M. Con la bandera ═════════════════════════════════════════════════
  await t('M1. antes de abrir (6:00) sin ventas: el cierre de ayer ($300 en 3, +50 %, el pedido grande aparte) y lo esperado ($600, de $400 a $800, de 10 a 12)', async () => {
    fresco();
    await cfg(A, E.BANDERA_ENCABEZADO, 'true');
    const c = await pantalla(A, ADMIN_A, a(HOY, 6));
    assert.deepEqual([c.version, c.momento, c.estado.tipo, c.estado.abre, c.estado.conHorario], [2, 'antes', 'antes_de_abrir', '7:30', true]);
    assert.deepEqual([c.ayer.fecha, c.ayer.esAyer], [dia(-1), true]);
    assert.deepEqual(c.ayer.actual, { venta: 300, tickets: 3, promedio: 100, grandes: 1, grandesVenta: 2500 });
    assert.deepEqual(c.ayer.antes, { venta: 200, tickets: 2, promedio: 100, grandes: 0, grandesVenta: 0 });
    assert.equal(c.ayer.cambioPct, 50);
    const e = c.esperado;
    assert.deepEqual([e.dias, e.venta, e.min, e.max, e.tickets, e.pico], [3, 600, 400, 800, 3, { desde: 10, hasta: 12 }]);
    assert.deepEqual(e.fechas, [dia(-7), dia(-14), dia(-21)]);
    assert.equal(c.resumen, null);
    // Lo de siempre sigue ahí, idéntico (el panel viejo lo sabe pintar).
    assert.deepEqual(deSiempre(c), await deAntes(NA, a(HOY, 6)));
    // Abierto y todavía sin ventas.
    const abierto = await pantalla(A, ADMIN_A, a(HOY, 8));
    assert.deepEqual([abierto.momento, abierto.estado.tipo, abierto.estado.desde], ['antes', 'abierto_sin_ventas', '7:30']);
  });

  await t('M2. con la primera venta, lo de siempre tal cual (más el momento «en curso»)', async () => {
    await venta(A, 'A', a(HOY, 9), 150);
    fresco();
    const ahora = a(HOY, 9, 30);
    const c = await pantalla(A, ADMIN_A, ahora);
    assert.deepEqual([c.version, c.momento, c.ayer, c.esperado, c.resumen], [2, 'en_curso', null, null, null]);
    assert.deepEqual(deSiempre(c), await deAntes(NA, ahora));
    assert.deepEqual([c.actual.venta, c.actual.tickets, c.antes.venta], [150, 1, 0]);
    const once = await pantalla(A, ADMIN_A, a(HOY, 11));
    assert.deepEqual(deSiempre(once), await deAntes(NA, a(HOY, 11)));
    // Media hora después del cierre (14:30), todavía en curso.
    assert.equal((await pantalla(A, ADMIN_A, a(HOY, 15, 0))).momento, 'en_curso');
  });

  await t('M3. una hora después del cierre: el resumen del día ($150 contra $400 del mismo día pasado, −62.5 %; contra lo esperado, −75 %)', async () => {
    fresco();
    const c = await pantalla(A, ADMIN_A, a(HOY, 15, 31));
    assert.deepEqual([c.momento, c.estado.cerro], ['cerrado', '14:30']);
    const r = c.resumen;
    assert.deepEqual([r.actual.venta, r.actual.tickets, r.antes.venta, r.antes.tickets, r.cambioPct, r.contraEsperadoPct], [150, 1, 400, 2, -62.5, -75]);
    assert.equal(c.esperado.venta, 600);
    assert.equal((await pantalla(A, ADMIN_A, a(HOY, 15, 29))).momento, 'en_curso');
    // Contra el día pasado COMPLETO: un cobro tardío de hace 7 días (15:45) cuenta en el resumen de las 15:31.
    const tarde = await venta(A, 'A', a(dia(-7), 15, 45), 100);
    try {
      fresco();
      const t2 = await pantalla(A, ADMIN_A, a(HOY, 15, 31));
      assert.deepEqual([t2.resumen.antes.venta, t2.resumen.antes.tickets, t2.antes.venta], [500, 3, 400]);
    } finally {
      await q('DELETE FROM pedidos_activos WHERE folio = $1', [tarde]);
      fresco();
    }
  });

  await t('M4. un día cerrado capturado hoy (sucursal B, sin ventas hoy): «no abre», el próximo es mañana, con el cierre de ayer', async () => {
    fresco();
    await cfg(B, E.BANDERA_ENCABEZADO, 'true');
    await cfg(B, 'reglas_atencion', horario([{ fecha: HOY, motivo: 'Inventario' }]));
    const c = await pantalla(B, ADMIN_B, a(HOY, 11));
    assert.deepEqual([c.momento, c.estado.proximo.fecha, c.estado.proximo.esManana, c.estado.proximo.apertura], ['no_abre', dia(1), true, '7:30']);
    assert.deepEqual([c.ayer.actual.venta, c.ayer.antes.venta, c.ayer.cambioPct], [120, 60, 100]);
    assert.equal(c.esperado, null);
    // Un día cerrado en el pasado no cuenta para lo esperado: B con hace 14 días cerrado ya no estima (queda 1 día).
    await cfg(B, 'reglas_atencion', horario([{ fecha: dia(-14), hora_cierre: '12:00' }]));
    fresco();
    const sin = await pantalla(B, ADMIN_B, a(HOY, 6));
    assert.deepEqual([sin.momento, sin.esperado], ['antes', null]);
    await cfg(B, 'reglas_atencion', horario());
    fresco();
    assert.deepEqual([(await pantalla(B, ADMIN_B, a(HOY, 6))).esperado.venta, (await pantalla(B, ADMIN_B, a(HOY, 6))).esperado.dias], [100, 2]);
  });

  // ═══ H. Horario dañado ═════════════════════════════════════════════════
  await t('H1. un horario dañado (no es JSON, es una lista o un texto) se trata como sin horario: decide por las ventas', async () => {
    for (const malo of ['{no es json', '[]', '"texto"', 'null', '']) {
      await cfg(B, 'reglas_atencion', malo);
      assert.equal(await E.leerHorario(pool, B), null, `«${malo}» no se tomó como sin horario`);
      fresco();
      const c = await pantalla(B, ADMIN_B, a(HOY, 11));
      assert.deepEqual([c.momento, c.estado.tipo, c.estado.conHorario], ['antes', 'sin_ventas', false]);
      assert.ok(c.ayer && c.esperado);
    }
    await cfg(B, 'reglas_atencion', undefined);
    assert.equal(await E.leerHorario(pool, B), null);
    await cfg(B, 'reglas_atencion', horario());
    assert.deepEqual((await E.leerHorario(pool, B)).horarios.lunes, { abierto: true, apertura: '07:30', cierre: '14:30' });
  });

  // ═══ F. Si algo falla, el de siempre ═══════════════════════════════════
  await t('F1. si la bandera no se puede leer, el encabezado de siempre (no se cae)', async () => {
    fresco();
    const db = { query: (sql, p) => (JSON.stringify(p || []).includes(E.BANDERA_ENCABEZADO) ? Promise.reject(new Error('sin base')) : pool.query(sql, p)),
      connect: () => pool.connect() };
    const ahora = a(HOY, 6);
    const c = await pantalla(A, ADMIN_A, ahora, db);
    assert.deepEqual(c, await deAntes(NA, ahora));
  });

  await t('F2. si el encabezado nuevo falla (no se puede leer el horario), el de siempre', async () => {
    fresco();
    const db = {
      query: (sql, p) => pool.query(sql, p),
      connect: async () => {
        const cliente = await pool.connect();
        return { query: (sql, p) => (/reglas_atencion/.test(String(sql)) ? Promise.reject(new Error('sin horario')) : cliente.query(sql, p)), release: () => cliente.release() };
      },
    };
    const ahora = a(HOY, 6);
    const c = await pantalla(A, ADMIN_A, ahora, db);
    assert.deepEqual(c, await deAntes(NA, ahora));
    assert.ok(!('momento' in c));
  });

  // ═══ C. La historia en memoria ═════════════════════════════════════════
  await t('C1. la historia se guarda 15 minutos por sucursal y día; pasado ese tiempo se vuelve a leer', async () => {
    fresco();
    const t0 = Date.now();
    const cliente = await pool.connect();
    try {
      const h1 = await E.leerHistoria(cliente, { negocio: NA, hoy: HOY, ahoraMs: t0 });
      const extra = await venta(A, 'A', a(dia(-7), 12), 300);
      const h2 = await E.leerHistoria(cliente, { negocio: NA, hoy: HOY, ahoraMs: t0 + 14 * 60000 });
      assert.equal(h2, h1, 'volvió a leer antes de 15 minutos');
      const h3 = await E.leerHistoria(cliente, { negocio: NA, hoy: HOY, ahoraMs: t0 + 15 * 60000 });
      assert.equal(h3.length, h1.length + 1, 'no volvió a leer a los 15 minutos');
      // La otra sucursal no recibe la historia guardada de A.
      const hb = await E.leerHistoria(cliente, { negocio: NB, hoy: HOY, ahoraMs: t0 + 15 * 60000 });
      assert.ok(hb.length > 0 && hb.length < h3.length, 'B recibió la historia de A');
      // Otro día, otra lectura.
      const manana = await E.leerHistoria(cliente, { negocio: NA, hoy: dia(1), ahoraMs: t0 + 15 * 60000 });
      assert.notEqual(manana, h3);
      // Solo los 28 días anteriores a hoy: nada de hoy ni de hace 29.
      assert.ok(h3.length && h3.every((v) => v.fecha >= dia(-28) && v.fecha <= dia(-1)), 'la historia trae días de fuera');
      await q('DELETE FROM pedidos_activos WHERE folio = $1', [extra]);
    } finally {
      cliente.release();
      fresco();
    }
  });

  // ═══ X. Una sucursal no ve lo de la otra ═══════════════════════════════
  await t('X1. cada sucursal ve solo sus cifras, aunque las dos tengan la bandera y se lean una tras otra', async () => {
    fresco();
    const ca = await pantalla(A, ADMIN_A, a(HOY, 6, 30));
    const cb = await pantalla(B, ADMIN_B, a(HOY, 6, 30));
    // A las 6:30 la venta de A de las 9:00 todavía no cuenta: las dos están «antes de abrir».
    assert.deepEqual([ca.momento, ca.ayer.actual.venta, ca.esperado.venta, ca.esperado.dias], ['antes', 300, 600, 3]);
    assert.deepEqual([cb.momento, cb.ayer.actual.venta, cb.esperado.venta, cb.esperado.dias], ['antes', 120, 100, 2]);
    const ra = await PA.encabezadoDelDia(pool, { negocio: NA, ahora: a(HOY, 15, 31) });
    const rb = await PA.encabezadoDelDia(pool, { negocio: NB, ahora: a(HOY, 15, 31) });
    assert.deepEqual([ra.momento, ra.resumen.actual.venta, ra.esperado.venta], ['cerrado', 150, 600]);
    assert.deepEqual([rb.momento, rb.resumen.actual.venta, rb.esperado.venta], ['cerrado', 0, 100]);
    assert.ok(!JSON.stringify(cb).includes(NOMBRE_A) && !JSON.stringify(ca).includes(NOMBRE_B));
    // Con B apagada, B vuelve al de siempre aunque A siga encendida.
    await cfg(B, E.BANDERA_ENCABEZADO, undefined);
    assert.ok(!('momento' in await pantalla(B, ADMIN_B, a(HOY, 6, 30))), 'A encendió a B');
  });

  // ═══ R. La reversa ═════════════════════════════════════════════════════
  await t('R1. apagar la bandera devuelve el encabezado de siempre en ese momento; no hay tabla nueva', async () => {
    await cfg(A, E.BANDERA_ENCABEZADO, undefined);
    fresco();
    for (const ahora of [a(HOY, 6), a(HOY, 15, 31)]) assert.deepEqual(await pantalla(A, ADMIN_A, ahora), await deAntes(NA, ahora));
    assert.equal((await uno(`SELECT to_regclass('public.asistente_restaurante_encabezado_v2') IS NULL AS no`)).no, true);
  });
} finally {
  await limpiar().catch((e) => console.error('limpieza:', e.message));
}

console.log(`\n${pasadas} pasadas, ${fallidas} fallidas`);
if (fallidas) console.log(fallos.map((f) => ` - ${f}`).join('\n'));
await pool.end().catch(() => {});
process.exit(fallidas ? 1 : 0);
