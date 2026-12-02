// ASISTENTE DEL RESTAURANTE, Mejora 6: «Clientes frecuentes que dejaron de
// venir» sin cifras infladas (bandera asistente_restaurante_frecuentes_v2).
//
// Clientes y ventas INVENTADOS (nada de una sucursal real). Cubre:
//   P. sin base: con la bandera, 4 días seguidos o 2 semanas ya no son
//      «frecuente»; el gasto al mes se divide entre el tiempo que vino (más
//      su ritmo) y nunca entre menos de un mes; los pedidos grandes siguen
//      fuera; la nota dice la regla nueva; «Preparar campaña» lleva solo a
//      los que quedan. SIN la bandera, todo exactamente como antes;
//   B. con base: la bandera es por sucursal y solo «true» la enciende;
//   E. la revisión de la mañana, de punta a punta: la sucursal con bandera
//      guarda el aviso nuevo y la otra el de siempre;
//   X. ninguna sucursal ve clientes de la otra; apagar la bandera regresa
//      lo de siempre.
import assert from 'node:assert/strict';

// ── Guardas: solo base local de pruebas, solo red local ──────────────────────
if (!process.env.DATABASE_URL) { console.error('Falta DATABASE_URL'); process.exit(2); }
{
  const url = new URL(process.env.DATABASE_URL);
  assert(['127.0.0.1', 'localhost'].includes(url.hostname), 'solo base local');
  assert.match(url.pathname, /^\/test_botones_/, 'solo una base test_botones_*');
  assert.match(process.env.NODE_OPTIONS || '', /red-solo-local/, 'corre con NODE_OPTIONS=--import=./test/red-solo-local.mjs');
}

const R = await import('../src/asistenteRestaurante/reglas.js');
const F = await import('../src/asistenteRestaurante/frecuentes.js');

let pasadas = 0, fallidas = 0; const fallos = [];
async function t(nombre, fn) {
  if (process.env.CASOS && !new RegExp(process.env.CASOS).test(nombre)) return;
  try { await fn(); console.log(`  OK  ${nombre}`); pasadas++; }
  catch (e) { console.log(`FALLO ${nombre}: ${e.message}`); fallidas++; fallos.push(`${nombre}: ${e.message}`); }
}

// ═══ P. Sin base ═══════════════════════════════════════════════════════════
// Hoy martes 1-dic-2026; ayer lunes 30-nov. Cuatro clientes inventados:
//   C4  4 días seguidos (jue 24 a dom 27-sep, una sola semana), $500 c/u;
//   CS  6 martes seguidos (29-sep a 3-nov), $300 c/u, y un pedido grande;
//   C2S lun y mar de dos semanas (5, 6, 12 y 13-oct), $400 c/u;
//   C3C 5 visitas en 3 semanas pero en solo 10 días (17 al 26-oct), $350 c/u.
const HOY_P = '2026-12-01';
const AYER_P = '2026-11-30';
const HORARIO = { horarios: Object.fromEntries(['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado']
  .map((d) => [d, { abierto: true, apertura: '08:00', cierre: '22:00' }])) };
// Números internos con la forma de los reales (el botón de campaña no acepta otra).
const ID = {
  cuatro: '00000000-0000-4000-8000-000000000004', semanal: '00000000-0000-4000-8000-000000000006',
  dos: '00000000-0000-4000-8000-000000000002', tres: '00000000-0000-4000-8000-000000000003',
};
const CLIENTES_P = {
  [ID.cuatro]: { nombre: 'CLIENTE CUATRO', fechas: ['2026-09-24', '2026-09-25', '2026-09-26', '2026-09-27'], neta: 500 },
  [ID.semanal]: { nombre: 'CLIENTE SEMANAL', fechas: ['2026-09-29', '2026-10-06', '2026-10-13', '2026-10-20', '2026-10-27', '2026-11-03'], neta: 300 },
  [ID.dos]: { nombre: 'CLIENTE DOS', fechas: ['2026-10-05', '2026-10-06', '2026-10-12', '2026-10-13'], neta: 400 },
  [ID.tres]: { nombre: 'CLIENTE TRES', fechas: ['2026-10-17', '2026-10-18', '2026-10-19', '2026-10-25', '2026-10-26'], neta: 350 },
};
function sucursalP({ frecuentesV2, grande = true } = {}) {
  const ventas = [];
  let n = 0;
  const venta = (id, c, fecha, neta) => {
    n++;
    ventas.push({
      folio: `XAB-${n}`, clase: 'venta', instante: new Date(Date.parse(`${fecha}T11:10:00-06:00`)).toISOString(),
      fecha, hora: '11:10', neta, canal: 'mostrador', canal_etiqueta: 'Mostrador', forma_pago: 'efectivo', n_items: 1,
      items: [{ nombre: 'Chilaquiles' }], cortesia: false, cortesia_monto: 0, descuento: 0, descuento_motivo: null, descuento_autorizo: null,
      cancelacion_motivo: null, cancelacion_autorizo: null,
      cliente_id: id, cliente_nombre: c?.nombre || null, cliente_primera: c ? c.fechas[0] : null, nombre_en_venta: null,
    });
  };
  for (const [id, c] of Object.entries(CLIENTES_P)) for (const f of c.fechas) venta(id, c, f, c.neta);
  // El pedido grande del semanal: el mismo día que otra visita (no es visita nueva).
  if (grande) venta(ID.semanal, CLIENTES_P[ID.semanal], '2026-10-13', 9000);
  // Ventas sin cliente para que el ticket típico sea el de siempre.
  for (let d = 0; d < 30; d++) venta(null, null, R.sumarDias(AYER_P, -d), 320);
  return {
    negocio: { id: 'n1', nombre: 'Sucursal de prueba' }, tz: 'America/Matamoros', hoy: HOY_P, ayer: AYER_P, ventas, eventosMesa: [],
    productos: null, menu90: { tickets: 0, sinMovimiento: [] }, reglasAtencion: HORARIO,
    ...(frecuentesV2 === undefined ? {} : { frecuentesV2 }),
  };
}
const avisoDe = (ctx) => R.buscarHallazgos(ctx).hallazgos.find((h) => h.tipo === 'clientes_dejaron');
const notasDe = (ctx) => R.buscarHallazgos(ctx).notas.clientes_dejaron;
const clientesDe = (h) => h.detalle.numeros.find((x) => x.etiqueta === 'Clientes').valor;
const alMesDe = (h) => h.detalle.numeros.find((x) => x.etiqueta === 'Lo que gastaban al mes, juntos').valor;
const NOTA_VIEJA = 'Frecuente = 4 visitas o más en 120 días, con una visita cada 14 días o menos. Solo los clientes que dejan su teléfono (casi nunca los de mesa y mostrador).';

await t('P1. sin la bandera, el aviso es EXACTAMENTE el de antes (4 clientes, gasto al mes de siempre)', () => {
  const h = avisoDe(sucursalP());
  assert.ok(h, 'no salió el aviso');
  assert.equal(clientesDe(h), 4);
  // 2000 + 1542.86 (1800 ÷ 35/30) + 1600 + 1750: lo de antes, con todo y lo inflado.
  assert.equal(alMesDe(h), 6892.86);
  assert.equal(h.impacto, 6892.86);
  assert.equal(h.detalle.nota, NOTA_VIEJA);
  assert.deepEqual(h.detalle.tabla.filas.map((f) => [f[0], f[4]]),
    [['Cliente Cuatro', 2000], ['Cliente Tres', 1750], ['Cliente Dos', 1600], ['Cliente Semanal', 1542.86]]);
  assert.deepEqual([...h.accion.clientes].sort(), [ID.cuatro, ID.dos, ID.semanal, ID.tres].sort());
  assert.equal(notasDe(sucursalP()).comparados, 4);
  // Lo que no sea exactamente true deja la regla de antes (falla cerrada).
  for (const v of ['true', 1, 'si', null, false]) assert.deepEqual(avisoDe(sucursalP({ frecuentesV2: v })), h, `«${v}» cambió el aviso`);
});

await t('P2. con la bandera, 4 días seguidos y 2 semanas ya no son «frecuente»', () => {
  const h = avisoDe(sucursalP({ frecuentesV2: true }));
  assert.ok(h, 'no salió el aviso');
  assert.equal(clientesDe(h), 2);
  const nombres = h.detalle.tabla.filas.map((f) => f[0]);
  assert.ok(!nombres.includes('Cliente Cuatro'), '4 días seguidos sigue contando');
  assert.ok(!nombres.includes('Cliente Dos'), '2 semanas sigue contando');
  assert.deepEqual(nombres, ['Cliente Tres', 'Cliente Semanal']);
  // Los que no cumplen las 3 semanas no se cuentan como «seguí a N frecuentes».
  assert.equal(notasDe(sucursalP({ frecuentesV2: true })).comparados, 2);
});

await t('P3. con la bandera, el gasto al mes se divide entre el tiempo que vino más su ritmo', () => {
  const h = avisoDe(sucursalP({ frecuentesV2: true }));
  const fila = (n) => h.detalle.tabla.filas.find((f) => f[0] === n);
  // Semanal: $1,800 en 35 días + 7 de su ritmo = 42 días → $1,285.71 al mes (antes $1,542.86).
  assert.equal(fila('Cliente Semanal')[4], 1285.71);
  // 5 visitas en 10 días: cuenta lo que gastó ($1,750), nunca lo proyecta a $5,250.
  assert.equal(fila('Cliente Tres')[4], 1750);
  assert.equal(alMesDe(h), 3035.71);
  assert.equal(h.impacto, 3035.71);
  assert.match(h.titulo, /^2 clientes frecuentes llevan 3 semanas o más sin pedir \(gastaban \$3,036 al mes\)\.$/);
});

await t('P4. los pedidos grandes siguen fuera del gasto, con y sin la bandera', () => {
  for (const frecuentesV2 of [undefined, true]) {
    const con = avisoDe(sucursalP({ frecuentesV2 }));
    const sin = avisoDe(sucursalP({ frecuentesV2, grande: false }));
    assert.deepEqual(con.detalle.tabla.filas, sin.detalle.tabla.filas, `el pedido grande entró al gasto (bandera ${frecuentesV2})`);
  }
});

await t('P5. la nota dice la regla nueva solo con la bandera y ningún texto trae causas ni datos personales', () => {
  const h = avisoDe(sucursalP({ frecuentesV2: true }));
  assert.equal(h.detalle.nota, 'Frecuente = 4 visitas o más en 120 días, en 3 semanas distintas o más, con una visita cada 14 días o menos. '
    + 'Gasto al mes: lo que gastó entre el tiempo que vino (un mes como mínimo). Solo los clientes que dejan su teléfono (casi nunca los de mesa y mostrador).');
  for (const x of [h, avisoDe(sucursalP())]) assert.deepEqual(R.faltasDeHallazgo(x), [], JSON.stringify(R.faltasDeHallazgo(x)));
});

await t('P6. «Preparar campaña» lleva solo a los que quedan', () => {
  const h = avisoDe(sucursalP({ frecuentesV2: true }));
  assert.deepEqual([...h.accion.clientes].sort(), [ID.semanal, ID.tres].sort());
});

await t('P7. un solo cliente que queda: el aviso en singular; ninguno: sin aviso', () => {
  const s = sucursalP({ frecuentesV2: true });
  s.ventas = s.ventas.filter((v) => v.cliente_id !== ID.tres);
  const h = avisoDe(s);
  assert.match(h.titulo, /^1 cliente frecuente lleva 3 semanas o más sin pedir \(gastaban \$1,286 al mes\)\.$/);
  const s2 = sucursalP({ frecuentesV2: true });
  s2.ventas = s2.ventas.filter((v) => ![ID.tres, ID.semanal].includes(v.cliente_id));
  assert.equal(avisoDe(s2), undefined, 'salió un aviso solo con clientes de 4 días seguidos y 2 semanas');
  assert.ok(avisoDe({ ...s2, frecuentesV2: undefined }), 'sin la bandera esos dos sí deben salir, como antes');
});

await t('P8. semanas de lunes a domingo y gasto al mes sin proyectar hacia arriba', () => {
  assert.equal(F.semanasDistintas(['2026-11-29', '2026-11-30']), 2, 'domingo y lunes son semanas distintas');
  assert.equal(F.semanasDistintas(['2026-11-23', '2026-11-29']), 1, 'de lunes a domingo es la misma semana');
  assert.equal(F.semanasDistintas(['2026-11-23', '2026-11-23', 'basura', null]), 1);
  assert.equal(F.semanasDistintas([]), 0);
  assert.equal(F.gastoAlMes(1663, 15, 3.5), 1663, 'menos de un mes: lo gastado, no una proyección');
  assert.equal(F.gastoAlMes(2402, 41, 5), 1566.52);
  assert.equal(F.gastoAlMes(0, 40, 7), 0);
  assert.equal(F.gastoAlMes('x', null, undefined), 0);
  assert.equal(R.UMBRALES_ASISTENTE.clienteSemanas, 3, 'la decisión del dueño: 3 semanas distintas');
});

// ═══ Con base ══════════════════════════════════════════════════════════════
const { pool, actualizarConfiguracion } = await import('../src/services/database.js');
const { instanteLocal, fechaOperativaDe } = await import('../src/services/cortesCaja.js');
const P = await import('../src/asistenteRestaurante/proceso.js');
const AV = await import('../src/asistenteRestaurante/avisos.js');

const TZ = 'America/Matamoros';
const HOY = fechaOperativaDe(new Date(), TZ);
const AYER = R.sumarDias(HOY, -1);
const a = (fecha, h, mi = 0) => { const [y, mo, d] = fecha.split('-').map(Number); return instanteLocal(y, mo, d, h, mi, 0, TZ); };
const TAG = 'AF' + (Date.now() % 1e8).toString(36).toUpperCase();
const SLUG = (l) => `${TAG.toLowerCase()}-asis-m6-${l}`;
const q = (sql, params) => pool.query(sql, params);
const uno = async (sql, params) => (await q(sql, params)).rows[0];

async function limpiar() {
  const { rows } = await q(`SELECT id FROM negocios WHERE slug LIKE '%-asis-m6-_'`);
  for (const { id } of rows) {
    const del = (sql) => q(sql, [id]).catch(() => {});
    await del('DELETE FROM asistente_restaurante_hallazgos WHERE negocio_id = $1');
    await del('DELETE FROM asistente_restaurante_corridas WHERE negocio_id = $1');
    await del('DELETE FROM pedidos_activos WHERE negocio_id = $1');
    await del('DELETE FROM clientes_negocio WHERE negocio_id = $1');
    await del('DELETE FROM configuracion WHERE negocio_id = $1');
    await del('DELETE FROM negocio_modulos WHERE negocio_id = $1');
    await q('DELETE FROM negocios WHERE id = $1', [id]).catch(() => {});
  }
}

try {
  await limpiar();
  async function negocio(l, nombre) {
    const n = await uno('INSERT INTO negocios (nombre, slug) VALUES ($1, $2) RETURNING id', [nombre, SLUG(l)]);
    for (const m of ['pos', 'caja']) await q(`INSERT INTO negocio_modulos (negocio_id, modulo, estado) VALUES ($1,$2,'activo')`, [n.id, m]);
    await actualizarConfiguracion({ timezone: TZ }, n.id);
    return n.id;
  }
  async function cfg(neg, clave, valor) {
    await q('DELETE FROM configuracion WHERE negocio_id = $1 AND clave = $2', [neg, clave]);
    if (valor !== undefined) await q('INSERT INTO configuracion (negocio_id, clave, valor) VALUES ($1,$2,$3)', [neg, clave, valor]);
  }
  async function venta(neg, folio, instante, total, tel) {
    await q('INSERT INTO pedidos_activos (folio, estado, datos, negocio_id, created_at) VALUES ($1,$2,$3,$4,$5::timestamp)',
      [folio, 'entregado', JSON.stringify({ id: folio, canal: 'pos', modalidad: 'recoger en tienda', forma_pago: 'efectivo', subtotal: total, total,
        items: [{ nombre: 'Chilaquiles', cantidad: 1, precio_unitario: total }], ...(tel ? { cliente: { nombre: 'Cliente', telefono: tel } } : {}) }),
      neg, instante.toISOString()]);
  }
  // En cada sucursal, con teléfonos inventados distintos: uno que vino 4 días
  // seguidos ($500 c/u) y uno semanal (6 visitas, $300 c/u), los dos ausentes.
  const lunes = (f) => R.sumarDias(f, -((new Date(`${f}T12:00:00Z`).getUTCDay() + 6) % 7));
  const L0 = lunes(R.sumarDias(AYER, -63));
  const CUATRO = [0, 1, 2, 3].map((d) => R.sumarDias(L0, d));
  const SEMANAL = [62, 55, 48, 41, 34, 27].map((d) => R.sumarDias(AYER, -d));
  async function sembrar(neg, L, telCuatro, telSemanal) {
    const ids = {};
    for (const [clave, tel, nombre] of [['cuatro', telCuatro, `${TAG} Cliente Cuatro ${L}`], ['semanal', telSemanal, `${TAG} Cliente Semanal ${L}`]]) {
      ids[clave] = (await uno('INSERT INTO clientes_negocio (negocio_id, telefono, nombre) VALUES ($1,$2,$3) RETURNING id::text AS id', [neg, tel, nombre])).id;
    }
    for (const [i, f] of CUATRO.entries()) await venta(neg, `ACM6-${TAG}-${L}C${i}`, a(f, 11), 500, telCuatro);
    for (const [i, f] of SEMANAL.entries()) await venta(neg, `ACM6-${TAG}-${L}S${i}`, a(f, 12), 300, telSemanal);
    for (let i = 1; i <= 5; i++) await venta(neg, `ACM6-${TAG}-${L}OK${i}`, a(AYER, 9 + i), 320);
    return ids;
  }
  const NOMBRE_A = `${TAG} Sucursal A`, NOMBRE_B = `${TAG} Sucursal B`;
  const A = await negocio('a', NOMBRE_A);
  const B = await negocio('b', NOMBRE_B);
  const NA = { id: A, nombre: NOMBRE_A, tz: TZ };
  const NB = { id: B, nombre: NOMBRE_B, tz: TZ };
  const IDS_A = await sembrar(A, 'A', '5550000101', '5550000102');
  const IDS_B = await sembrar(B, 'B', '5550000201', '5550000202');
  for (const n of [A, B]) { await cfg(n, AV.BANDERA, 'true'); await cfg(n, AV.CLAVE_MODO, 'ensayo'); }

  const correr = async (neg) => {
    await q('DELETE FROM asistente_restaurante_hallazgos WHERE negocio_id = $1', [neg.id]);
    await q('DELETE FROM asistente_restaurante_corridas WHERE negocio_id = $1', [neg.id]);
    const r = await P.correrSucursal({ negocio: neg, modo: 'ensayo', hoy: HOY, ahora: a(HOY, 7) });
    assert.ok(r.corridaId, `la corrida no corrió: ${JSON.stringify(r)}`);
    return uno(`SELECT impacto::float AS impacto, titulo, contenido FROM asistente_restaurante_hallazgos
      WHERE negocio_id = $1 AND tipo = 'clientes_dejaron'`, [neg.id]);
  };

  // ═══ B. La bandera ═══════════════════════════════════════════════════════
  await t('B1. la bandera es por sucursal y solo «true» la enciende', async () => {
    assert.equal(F.BANDERA_FRECUENTES_V2, 'asistente_restaurante_frecuentes_v2');
    assert.equal(await F.frecuentesV2Encendida(pool, A), false, 'sin fila debe estar apagada');
    for (const [valor, esperado] of [['true', true], [' true ', true], ['TRUE', false], ['false', false], ['1', false], ['si', false], ['', false]]) {
      await cfg(A, F.BANDERA_FRECUENTES_V2, valor);
      assert.equal(await F.frecuentesV2Encendida(pool, A), esperado, `«${valor}»`);
    }
    await cfg(A, F.BANDERA_FRECUENTES_V2, 'true');
    assert.equal(await F.frecuentesV2Encendida(pool, A), true);
    assert.equal(await F.frecuentesV2Encendida(pool, B), false, 'la bandera de A encendió a B');
  });

  await t('B2. sin sucursal válida no lee nada', async () => {
    for (const malo of [undefined, null, '', 'no-uuid', `${A}' OR '1'='1`]) {
      await assert.rejects(F.frecuentesV2Encendida(pool, malo), (e) => e.code === 'TENANT_CONTEXT_REQUIRED', `«${malo}»`);
    }
  });

  // ═══ E. La revisión de la mañana ══════════════════════════════════════════
  await t('E1. con la bandera, la sucursal guarda el aviso corregido (sale el de 4 días seguidos)', async () => {
    await cfg(A, F.BANDERA_FRECUENTES_V2, 'true');
    const h = await correr(NA);
    assert.ok(h, 'no salió el aviso en A');
    assert.match(h.titulo, /^1 cliente frecuente lleva 3 semanas o más sin pedir \(gastaban \$1,286 al mes\)\.$/);
    assert.equal(h.impacto, 1285.71);
    assert.match(h.contenido.detalle.nota, /en 3 semanas distintas o más/);
    assert.deepEqual(h.contenido.accion.clientes, [IDS_A.semanal]);
  });

  await t('E2. sin la bandera, la otra sucursal guarda el aviso de siempre', async () => {
    const h = await correr(NB);
    assert.ok(h, 'no salió el aviso en B');
    // 4 × $500 contados como un mes + $1,800 ÷ (35/30) = $3,542.86, como antes.
    assert.match(h.titulo, /^2 clientes frecuentes llevan 3 semanas o más sin pedir \(gastaban \$3,543 al mes\)\.$/);
    assert.equal(h.impacto, 3542.86);
    assert.equal(h.contenido.detalle.nota, NOTA_VIEJA);
    assert.deepEqual([...h.contenido.accion.clientes].sort(), [IDS_B.cuatro, IDS_B.semanal].sort());
  });

  // ═══ X. Aislamiento y reversa ═════════════════════════════════════════════
  await t('X1. ninguna sucursal ve clientes de la otra', async () => {
    const hA = await correr(NA);
    const hB = await correr(NB);
    const deA = new Set(Object.values(IDS_A)), deB = new Set(Object.values(IDS_B));
    assert.ok(hA.contenido.accion.clientes.every((id) => deA.has(id)), 'A trae clientes que no son suyos');
    assert.ok(hB.contenido.accion.clientes.every((id) => deB.has(id)), 'B trae clientes que no son suyos');
    for (const f of hA.contenido.detalle.tabla.filas) assert.ok(!String(f[0]).includes(' B'), `A nombra a un cliente de B: ${f[0]}`);
    for (const f of hB.contenido.detalle.tabla.filas) assert.ok(!String(f[0]).includes(' A'), `B nombra a un cliente de A: ${f[0]}`);
  });

  await t('X2. apagar la bandera regresa el aviso de siempre en la siguiente revisión', async () => {
    await cfg(A, F.BANDERA_FRECUENTES_V2, undefined);
    const h = await correr(NA);
    assert.equal(h.impacto, 3542.86);
    assert.equal(h.contenido.detalle.nota, NOTA_VIEJA);
    assert.deepEqual([...h.contenido.accion.clientes].sort(), [IDS_A.cuatro, IDS_A.semanal].sort());
  });
} finally {
  await limpiar().catch((e) => console.log(`(limpieza: ${e.message})`));
  await pool.end().catch(() => {});
}

console.log(`\n${pasadas} pasadas, ${fallidas} fallidas`);
if (fallidas) { for (const f of fallos) console.log(` - ${f}`); process.exit(1); }
