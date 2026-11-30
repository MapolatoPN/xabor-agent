// ASISTENTE DEL RESTAURANTE, Mejora 4: «qué revisé», contra Postgres. Sin
// red externa y sin IA.
//
// Dos sucursales y sus ventas INVENTADAS, creadas aquí y borradas al final.
// Cubre:
//   M. la 169 se aplica vacía, se repite sin hacer nada, se repara, tiene
//      reversa, va en el runner después de la 168 y su regla rechaza lo que
//      no es una lista corta;
//   G. la revisión de la mañana guarda su lista en TODA sucursal con
//      asistente, con la bandera apagada también (decisión del dueño);
//   B. la bandera es por sucursal y solo «true» la enciende;
//   S. sin la bandera, la pestaña responde EXACTAMENTE lo de siempre;
//   P. con la bandera: el título del botón, los cuatro grupos y la nota del
//      orden calculada con las tarjetas que salieron; lo callado dice por qué;
//   F. una corrida de antes (sin lista) y una base sin la columna: la
//      revisión sigue y la pestaña enseña la línea de siempre;
//   X. ninguna sucursal ve ni escribe lo de la otra;
//   R. la reversa: apagar la bandera devuelve lo de siempre.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// ── Guardas: solo base local de pruebas, solo red local ──────────────────────
if (!process.env.DATABASE_URL) { console.error('Falta DATABASE_URL'); process.exit(2); }
{
  const url = new URL(process.env.DATABASE_URL);
  assert(['127.0.0.1', 'localhost'].includes(url.hostname), 'solo base local');
  assert.match(url.pathname, /^\/test_botones_/, 'solo una base test_botones_*');
  assert.match(process.env.NODE_OPTIONS || '', /red-solo-local/, 'corre con NODE_OPTIONS=--import=./test/red-solo-local.mjs');
}
const RAIZ = fileURLToPath(new URL('..', import.meta.url));
const leer = (r) => readFileSync(new URL(`../${r}`, import.meta.url), 'utf8');

const { pool, actualizarConfiguracion } = await import('../src/services/database.js');
const { instanteLocal, fechaOperativaDe } = await import('../src/services/cortesCaja.js');
const R = await import('../src/asistenteRestaurante/reglas.js');
const P = await import('../src/asistenteRestaurante/proceso.js');
const AV = await import('../src/asistenteRestaurante/avisos.js');
const PA = await import('../src/asistenteRestaurante/pantalla.js');
const RV = await import('../src/asistenteRestaurante/revisiones.js');

let pasadas = 0, fallidas = 0; const fallos = [];
async function t(nombre, fn) {
  if (process.env.CASOS && !new RegExp(process.env.CASOS).test(nombre)) return;
  try { await fn(); console.log(`  OK  ${nombre}`); pasadas++; }
  catch (e) { console.log(`FALLO ${nombre}: ${e.message}`); fallidas++; fallos.push(`${nombre}: ${e.message}`); }
}

const TZ = 'America/Matamoros';
const HOY = fechaOperativaDe(new Date(), TZ);
const AYER = R.sumarDias(HOY, -1);
const ES_LUNES = new Date(`${HOY}T12:00:00Z`).getUTCDay() === 1;
const a = (fecha, h, mi = 0) => { const [y, mo, d] = fecha.split('-').map(Number); return instanteLocal(y, mo, d, h, mi, 0, TZ); };
const TAG = 'AR' + (Date.now() % 1e8).toString(36).toUpperCase();
const SLUG = (l) => `${TAG.toLowerCase()}-asis-m4-${l}`;
const q = (sql, params) => pool.query(sql, params);
const uno = async (sql, params) => (await q(sql, params)).rows[0];
const NUEVAS = ['revisado', 'notaOrden'];

async function limpiar() {
  const { rows } = await q(`SELECT id FROM negocios WHERE slug LIKE '%-asis-m4-_'`);
  for (const { id } of rows) {
    const del = (sql) => q(sql, [id]).catch(() => {});
    await del('DELETE FROM asistente_restaurante_acciones WHERE negocio_id = $1');
    await del('DELETE FROM avisos_panel WHERE negocio_id = $1');
    await del('DELETE FROM asistente_restaurante_gasto_ia WHERE negocio_id = $1');
    await del('DELETE FROM asistente_restaurante_silenciados WHERE negocio_id = $1');
    await del('DELETE FROM asistente_restaurante_opiniones WHERE negocio_id = $1');
    await del('DELETE FROM asistente_restaurante_hallazgos WHERE negocio_id = $1');
    await del('DELETE FROM asistente_restaurante_corridas WHERE negocio_id = $1');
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

const predeploy = () => spawnSync(process.execPath, ['scripts/predeploy-169-asistente-revisiones.mjs'], { cwd: RAIZ, env: process.env, encoding: 'utf8' });
const salida = (r) => `${r.stdout || ''}${r.stderr || ''}`;
const hayColumna = async () => (await uno(`SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public'
  AND table_name = 'asistente_restaurante_corridas' AND column_name = 'revisiones') AS hay`)).hay;
const aplicar169 = () => { const r = predeploy(); assert.equal(r.status, 0, salida(r)); return salida(r); };

try {
  // ═══ M. La 169 ═════════════════════════════════════════════════════════
  await t('M1. la 169 se aplica vacía, se repite sin hacer nada, se repara y tiene reversa; va en el runner después de la 168', async () => {
    const huella = async () => uno(`SELECT (SELECT COUNT(*) FROM asistente_restaurante_corridas)::int AS c,
      (SELECT md5(COALESCE(string_agg(id::text || estado || COALESCE(candidatos::text, '') || COALESCE(elegidos::text, ''), ',' ORDER BY id), ''))
         FROM asistente_restaurante_corridas) AS cm,
      (SELECT COUNT(*) FROM asistente_restaurante_hallazgos)::int AS h, (SELECT COUNT(*) FROM configuracion)::int AS k`);
    await q(leer('migrations/169_asistente_revisiones_down.sql'));
    assert.equal(await hayColumna(), false);
    const antes = await huella();
    assert.match(aplicar169(), /\[predeploy-169\] Aplicada/);
    assert.equal(await hayColumna(), true);
    assert.equal((await uno('SELECT COUNT(*)::int AS n FROM asistente_restaurante_corridas WHERE revisiones IS NOT NULL')).n, 0, 'la 169 llenó corridas viejas');
    assert.match(aplicar169(), /\[predeploy-169\] Ya aplicada/);
    await q('ALTER TABLE asistente_restaurante_corridas DROP CONSTRAINT asistente_restaurante_corridas_revisiones');
    assert.match(aplicar169(), /\[predeploy-169\] Reparada \(faltaba: regla asistente_restaurante_corridas_revisiones\)/);
    assert.match(aplicar169(), /\[predeploy-169\] Ya aplicada/);
    assert.deepEqual(await huella(), antes, 'la 169 cambió corridas, hallazgos o configuración');
    const runner = leer('scripts/predeploy-run-032-033.mjs');
    // Después de la última que ya corre en producción (la 168 de Personal).
    const i167 = runner.indexOf("'167-personal-semanas'");
    const i168 = runner.indexOf("'168-personal-ausencias-cierres'");
    const i169 = runner.indexOf("'169-asistente-revisiones'");
    assert.ok(i167 > 0 && i168 > i167 && i169 > i168, 'la 169 no va en el runner después de la 168');
  });

  await t('M2. la regla de la columna: null o una lista de hasta 40; nada más', async () => {
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      const n = await c.query(`INSERT INTO negocios (nombre, slug) VALUES ('${TAG} regla', '${SLUG('z')}') RETURNING id`);
      const nid = n.rows[0].id;
      const corrida = (await c.query(`INSERT INTO asistente_restaurante_corridas (negocio_id, fecha, estado, modo)
        VALUES ($1, $2, 'lista', 'visible') RETURNING id`, [nid, HOY])).rows[0].id;
      const poner = async (v) => {
        await c.query('SAVEPOINT p');
        try { await c.query('UPDATE asistente_restaurante_corridas SET revisiones = $2::jsonb WHERE id = $1', [corrida, v]); await c.query('RELEASE SAVEPOINT p'); return true; }
        catch (e) { await c.query('ROLLBACK TO SAVEPOINT p'); if (e.code !== '23514') throw e; return false; }
      };
      assert.equal(await poner(null), true);
      assert.equal(await poner('[]'), true);
      assert.equal(await poner(JSON.stringify(Array(40).fill({ clave: 'descuentos', estado: 'aviso' }))), true);
      assert.equal(await poner(JSON.stringify(Array(41).fill({ clave: 'descuentos', estado: 'aviso' }))), false, 'aceptó 41');
      for (const malo of ['{}', '"texto"', '7', 'true']) assert.equal(await poner(malo), false, `aceptó ${malo}`);
    } finally {
      await c.query('ROLLBACK').catch(() => {});
      c.release();
    }
  });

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
  async function venta(neg, folio, instante, total, extra = {}) {
    await q('INSERT INTO pedidos_activos (folio, estado, datos, negocio_id, created_at) VALUES ($1,$2,$3,$4,$5::timestamp)',
      [folio, 'entregado', JSON.stringify({ id: folio, canal: 'pos', modalidad: 'recoger en tienda', forma_pago: 'efectivo', subtotal: total, total,
        items: [{ nombre: 'Café', cantidad: 1, precio_unitario: total }], ...extra }), neg, instante.toISOString()]);
  }

  const NOMBRE_A = `${TAG} Sucursal A`, NOMBRE_B = `${TAG} Sucursal B`;
  const A = await negocio('a', NOMBRE_A);
  const B = await negocio('b', NOMBRE_B);
  const NA = { id: A, nombre: NOMBRE_A, tz: TZ };
  const NB = { id: B, nombre: NOMBRE_B, tz: TZ };
  const ADMIN_A = await usuario(A, `${TAG} Dueño A`, 'admin');
  const ADMIN_B = await usuario(B, `${TAG} Dueño B`, 'admin');
  for (const [n, quienes] of [[A, [ADMIN_A]], [B, [ADMIN_B]]]) {
    await cfg(n, AV.BANDERA, 'true');
    await cfg(n, AV.CLAVE_MODO, 'visible');
    await cfg(n, AV.CLAVE_DESTINATARIOS, JSON.stringify(quienes));
  }
  // A: ayer 5 ventas normales, 3 sin forma de pago y una fuera del horario
  // (A sí tiene horario; B no). B: las mismas 8, sin horario capturado.
  const SEMANA = Object.fromEntries(['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado']
    .map((d) => [d, { abierto: true, apertura: '08:00', cierre: '20:00' }]));
  await cfg(A, 'reglas_atencion', JSON.stringify({ horarios: SEMANA }));
  for (const [n, L] of [[A, 'A'], [B, 'B']]) {
    for (let i = 1; i <= 5; i++) await venta(n, `ACR-${TAG}-${L}OK${i}`, a(AYER, 9 + i), 120);
    for (let i = 1; i <= 3; i++) await venta(n, `ACR-${TAG}-${L}SF${i}`, a(AYER, 10 + i, 30), 100 + i * 50, { forma_pago: undefined });
  }
  await venta(A, `ACR-${TAG}-AFH1`, a(AYER, 22, 15), 90);

  const correr = async (neg) => {
    await q('DELETE FROM asistente_restaurante_corridas WHERE negocio_id = $1', [neg.id]);
    const r = await P.correrSucursal({ negocio: neg, modo: 'visible', hoy: HOY, ahora: a(HOY, 7) });
    assert.ok(r.corridaId, `la corrida no corrió: ${JSON.stringify(r)}`);
    return r;
  };
  const corridaDe = (neg) => uno(`SELECT id, estado, candidatos, elegidos, revisiones FROM asistente_restaurante_corridas
    WHERE negocio_id = $1 ORDER BY id DESC LIMIT 1`, [neg]);
  const AHORA_PESTANA = a(HOY, 14);
  const pantalla = (neg, u, db = pool) => PA.leerPantalla(db, { negocioId: neg, usuarioId: u, ahora: AHORA_PESTANA });
  const sinNuevas = (d) => Object.fromEntries(Object.entries(d).filter(([k]) => !NUEVAS.includes(k)));
  const estadoDe = (lista, clave) => lista.find((x) => x.clave === clave);

  let corridaA = null, corridaB = null;
  // ═══ G. La revisión guarda su lista ════════════════════════════════════
  await t('G1. con la bandera apagada en las dos, cada corrida guarda su lista cerrada de 17 revisiones', async () => {
    corridaA = (await correr(NA)).corridaId;
    corridaB = (await correr(NB)).corridaId;
    for (const [neg, nombre] of [[A, 'A'], [B, 'B']]) {
      const c = await corridaDe(neg);
      assert.equal(c.estado, 'lista', `${nombre}: la corrida no quedó lista`);
      assert.ok(Array.isArray(c.revisiones), `${nombre}: no guardó la lista`);
      assert.equal(c.revisiones.length, RV.REVISIONES.length);
      assert.deepEqual(RV.revisionesDeCorrida(c.revisiones), c.revisiones, `${nombre}: guardó algo fuera de la lista cerrada`);
      assert.equal(c.revisiones.filter((x) => x.estado === 'no_toca').length, ES_LUNES ? 0 : 5);
      assert.equal(estadoDe(c.revisiones, 'sin_forma_pago').estado, 'aviso', `${nombre}: sin forma de pago`);
      assert.ok(!JSON.stringify(c.revisiones).includes(TAG), `${nombre}: el nombre de la sucursal o un folio terminó en la lista`);
    }
    // A tiene horario y una venta a las 22:15; B no tiene horario.
    assert.equal(estadoDe((await corridaDe(A)).revisiones, 'fuera_horario').estado, 'aviso');
    assert.deepEqual(estadoDe((await corridaDe(B)).revisiones, 'fuera_horario'), { clave: 'fuera_horario', estado: 'sin_datos', falta: 'sin_horario' });
  });

  await t('G2. los avisos de la corrida son los mismos que sin la lista (la lista va aparte)', async () => {
    const tiposDe = async (neg) => (await q(`SELECT tipo, elegido, motivo FROM asistente_restaurante_hallazgos WHERE negocio_id = $1 ORDER BY tipo, firma`, [neg])).rows;
    const conLista = await tiposDe(A);
    await q(leer('migrations/169_asistente_revisiones_down.sql'));
    const avisos = [];
    const avisar = console.warn;
    console.warn = (...x) => { avisos.push(x.join(' ')); };
    try { await correr(NA); } finally { console.warn = avisar; }
    const sinColumna = await tiposDe(A);
    assert.deepEqual(sinColumna, conLista, 'sin la columna, la revisión eligió otra cosa');
    assert.equal((await uno(`SELECT estado FROM asistente_restaurante_corridas WHERE negocio_id = $1 ORDER BY id DESC LIMIT 1`, [A])).estado, 'lista',
      'sin la columna la corrida no quedó lista');
    assert.ok(avisos.some((x) => /no se guardó la lista de lo revisado/.test(x)), 'no avisó en el log');
    assert.match(aplicar169(), /\[predeploy-169\] Aplicada/);
    // Quitar la columna se llevó las listas de las dos: se revisa otra vez.
    corridaA = (await correr(NA)).corridaId;
    corridaB = (await correr(NB)).corridaId;
    assert.ok(Array.isArray((await corridaDe(B)).revisiones));
  });

  // ═══ B. La bandera ═════════════════════════════════════════════════════
  await t('B1. la bandera es por sucursal y solo «true» la enciende; sin sucursal no lee nada', async () => {
    assert.equal(RV.BANDERA_REVISADO, 'asistente_restaurante_revisiones_v1');
    assert.equal(await RV.revisionesEncendidas(pool, A), false, 'nace encendida');
    for (const v of ['1', 'si', 'TRUE', 'True', 'false', '', 'verdadero', 'true!']) {
      await cfg(A, RV.BANDERA_REVISADO, v);
      assert.equal(await RV.revisionesEncendidas(pool, A), false, `«${v}» la encendió`);
    }
    await cfg(A, RV.BANDERA_REVISADO, ' true ');
    assert.equal(await RV.revisionesEncendidas(pool, A), true);
    assert.equal(await RV.revisionesEncendidas(pool, B), false, 'encender A encendió B');
    await cfg(A, RV.BANDERA_REVISADO, undefined);
    for (const malo of [null, '', 'x', `${A}' OR 1=1 --`]) {
      await assert.rejects(RV.revisionesEncendidas(pool, malo), (e) => e.code === 'TENANT_CONTEXT_REQUIRED');
    }
  });

  // ═══ S. Sin la bandera, lo de siempre ══════════════════════════════════
  let deSiempreA = null;
  await t('S1. sin la bandera, la pestaña no trae nada nuevo (ni la lista ni la nota)', async () => {
    deSiempreA = await pantalla(A, ADMIN_A);
    assert.equal(deSiempreA.activo, true);
    for (const k of NUEVAS) assert.ok(!(k in deSiempreA), `trae ${k} sin la bandera`);
    await cfg(A, RV.BANDERA_REVISADO, 'false');
    assert.deepEqual(await pantalla(A, ADMIN_A), deSiempreA, '«false» cambió la respuesta');
    await cfg(A, RV.BANDERA_REVISADO, undefined);
  });

  // ═══ P. Con la bandera ═════════════════════════════════════════════════
  await t('P1. con la bandera en A: el título del botón, los cuatro grupos y la nota del orden; lo demás, igual', async () => {
    await cfg(A, RV.BANDERA_REVISADO, 'true');
    const d = await pantalla(A, ADMIN_A);
    assert.deepEqual(sinNuevas(d), deSiempreA, 'la bandera cambió algo más que la lista');
    const R4 = d.revisado;
    assert.ok(R4 && typeof R4 === 'object', 'no llegó la lista');
    const hoyCuenta = ES_LUNES ? 17 : 12;
    assert.match(R4.titulo, new RegExp(`^Revisé (\\d+ de )?${hoyCuenta} cosas · (sin avisos|\\d+ avisos?)$`));
    assert.ok(R4.titulo.endsWith(d.tarjetas.length === 1 ? '1 aviso' : `${d.tarjetas.length} avisos`), R4.titulo);
    assert.deepEqual(R4.muestro.map((x) => x.texto), d.tarjetas.map((x) => x.encabezado));
    // Todo lo que encontró está en «te muestro» o en «no te muestro», una vez.
    const c = await corridaDe(A);
    assert.equal(R4.muestro.length + R4.noMuestro.length + R4.noMuestroMas, c.candidatos);
    for (const x of R4.noMuestro) assert.ok(x.texto && x.porque && x.porque !== 'no se muestra', JSON.stringify(x));
    assert.ok(R4.sinNovedad.every((x) => typeof x.texto === 'string' && typeof x.detalle === 'string'));
    assert.ok(R4.noPude.every((x) => typeof x.texto === 'string' && x.porque.length > 5));
    assert.equal(R4.lunes === null, ES_LUNES);
    assert.equal(d.notaOrden, RV.notaDeOrden({ tarjetas: d.tarjetas, v2: false }));
    if (d.tarjetas.length < 2) assert.equal(d.notaOrden, null);
  });

  await t('P2. lo que se pidió no avisar sale en «no te muestro» con su porqué, y ya no en las tarjetas', async () => {
    const h = await uno(`SELECT firma, contenido->'pantalla'->>'encabezado' AS encabezado FROM asistente_restaurante_hallazgos
      WHERE negocio_id = $1 AND corrida_id = $2 AND tipo = 'ventas_sin_forma_pago'`, [A, corridaA]);
    assert.ok(h, 'no hubo aviso de ventas sin forma de pago');
    await q('INSERT INTO asistente_restaurante_silenciados (negocio_id, firma, usuario_id) VALUES ($1, $2, $3)', [A, h.firma, ADMIN_A]);
    try {
      const d = await pantalla(A, ADMIN_A);
      assert.ok(!d.tarjetas.some((x) => x.tipo === 'ventas_sin_forma_pago'), 'lo callado sigue en las tarjetas');
      assert.ok(d.revisado.noMuestro.some((x) => x.texto === h.encabezado && x.porque === 'pediste no avisar de esto'),
        JSON.stringify(d.revisado.noMuestro));
      assert.ok(!d.revisado.muestro.some((x) => x.texto === h.encabezado));
      // B no se entera de lo que calló A.
      await cfg(B, RV.BANDERA_REVISADO, 'true');
      const db = await pantalla(B, ADMIN_B);
      assert.ok(!db.revisado.noMuestro.some((x) => x.porque === 'pediste no avisar de esto'), 'lo callado en A salió callado en B');
      assert.ok(db.tarjetas.some((x) => x.tipo === 'ventas_sin_forma_pago'), 'callar en A calló en B');
      // El porqué solo se lee en lo que NO salió: con `tarjetas: []` todo
      // aviso de B cae en «no te muestro», también el de la MISMA firma que
      // calló A. En B debe seguir con su motivo de siempre.
      const firmaB = await uno(`SELECT motivo FROM asistente_restaurante_hallazgos
        WHERE negocio_id = $1 AND corrida_id = $2 AND firma = $3`, [B, corridaB, h.firma]);
      assert.ok(firmaB, 'B no tuvo el aviso con la firma que calló A');
      const listaB = await PA.revisadoDe(pool, { negocioId: B, corridaId: corridaB, tarjetas: [], v2: false });
      assert.ok(!listaB.noMuestro.some((x) => x.porque === 'pediste no avisar de esto'),
        `lo callado en A salió callado en B: ${JSON.stringify(listaB.noMuestro)}`);
      assert.ok(listaB.noMuestro.some((x) => x.porque === RV.textoDeMotivo(firmaB.motivo)), 'el aviso de B perdió su porqué');
    } finally {
      await q('DELETE FROM asistente_restaurante_silenciados WHERE negocio_id = $1', [A]);
      await cfg(B, RV.BANDERA_REVISADO, undefined);
    }
  });

  await t('P3. el porqué de lo que no se muestra viene de la lista cerrada, no del texto guardado', async () => {
    // El último aviso de la corrida pasa a «no elegido» con un motivo raro.
    const fila = await uno(`SELECT id, motivo, elegido, mostrado FROM asistente_restaurante_hallazgos
      WHERE negocio_id = $1 AND corrida_id = $2 ORDER BY id DESC LIMIT 1`, [A, corridaA]);
    await q(`UPDATE asistente_restaurante_hallazgos SET motivo = '<img src=x onerror=alert(1)>', elegido = false, mostrado = false WHERE id = $1`, [fila.id]);
    try {
      const d = await pantalla(A, ADMIN_A);
      const json = JSON.stringify(d.revisado);
      assert.ok(!json.includes('<img'), 'el motivo guardado llegó tal cual');
      assert.ok(d.revisado.noMuestro.some((x) => x.porque === 'no se muestra'));
    } finally {
      await q('UPDATE asistente_restaurante_hallazgos SET motivo = $2, elegido = $3, mostrado = $4 WHERE id = $1', [fila.id, fila.motivo, fila.elegido, fila.mostrado]);
    }
  });

  // ═══ F. Lo que puede fallar ════════════════════════════════════════════
  await t('F1. una corrida de antes (sin lista): sin «qué revisé», con la nota del orden; lo demás igual', async () => {
    const guardada = (await corridaDe(A)).revisiones;
    await q('UPDATE asistente_restaurante_corridas SET revisiones = NULL WHERE negocio_id = $1 AND id = $2', [A, corridaA]);
    try {
      const d = await pantalla(A, ADMIN_A);
      assert.equal(d.revisado, null);
      assert.ok('notaOrden' in d);
      assert.deepEqual(sinNuevas(d), deSiempreA);
    } finally {
      await q(`UPDATE asistente_restaurante_corridas SET revisiones = $3::jsonb WHERE negocio_id = $1 AND id = $2`, [A, corridaA, JSON.stringify(guardada)]);
    }
  });

  await t('F2. una lista dañada en la base se descarta al leer', async () => {
    const guardada = (await corridaDe(A)).revisiones;
    await q(`UPDATE asistente_restaurante_corridas SET revisiones = $3::jsonb WHERE negocio_id = $1 AND id = $2`,
      [A, corridaA, JSON.stringify([{ clave: 'descuentos', estado: 'aviso', avisos: 1, texto: '<script>x</script>' }, { clave: 'inventada', estado: 'aviso' }])]);
    try {
      const d = await pantalla(A, ADMIN_A);
      assert.ok(!JSON.stringify(d).includes('<script>'));
      assert.equal(d.revisado.titulo.startsWith('Revisé 1 cosa'), true, d.revisado.titulo);
    } finally {
      await q(`UPDATE asistente_restaurante_corridas SET revisiones = $3::jsonb WHERE negocio_id = $1 AND id = $2`, [A, corridaA, JSON.stringify(guardada)]);
    }
  });

  await t('F3. sin la columna (base sin la 169), la pestaña con la bandera enseña la línea de siempre', async () => {
    const conLista = await pantalla(A, ADMIN_A);
    const guardadas = (await q('SELECT id, revisiones FROM asistente_restaurante_corridas WHERE negocio_id IN ($1, $2)', [A, B])).rows;
    await q(leer('migrations/169_asistente_revisiones_down.sql'));
    const errores = [];
    const error = console.error;
    console.error = (...x) => { errores.push(x.join(' ')); };
    let d;
    try { d = await pantalla(A, ADMIN_A); } finally {
      console.error = error;
      aplicar169();
      for (const g of guardadas) {
        await q('UPDATE asistente_restaurante_corridas SET revisiones = $2::jsonb WHERE id = $1', [g.id, g.revisiones === null ? null : JSON.stringify(g.revisiones)]);
      }
    }
    assert.equal(d.revisado, null);
    assert.equal(d.notaOrden, conLista.notaOrden);
    assert.deepEqual(sinNuevas(d), sinNuevas(conLista));
    assert.ok(errores.some((x) => /lista de revisiones/.test(x)), 'no quedó en el log');
  });

  await t('F4. si no se puede leer la bandera, la pestaña sale como siempre', async () => {
    const db = { query: (sql, p) => (/configuracion/.test(sql) && p && p[1] === RV.BANDERA_REVISADO ? Promise.reject(new Error('sin conexión')) : pool.query(sql, p)), connect: () => pool.connect() };
    const error = console.error;
    console.error = () => {};
    let d;
    try { d = await pantalla(A, ADMIN_A, db); } finally { console.error = error; }
    for (const k of NUEVAS) assert.ok(!(k in d), `trae ${k} sin poder leer la bandera`);
  });

  // ═══ X. Cada sucursal lo suyo ══════════════════════════════════════════
  await t('X1. la lista de A nunca trae la corrida ni los avisos de B; ni a la inversa', async () => {
    assert.equal(await PA.revisadoDe(pool, { negocioId: A, corridaId: corridaB, tarjetas: [], v2: false }), null, 'A leyó la corrida de B');
    assert.equal(await PA.revisadoDe(pool, { negocioId: B, corridaId: corridaA, tarjetas: [], v2: false }), null, 'B leyó la corrida de A');
    const propia = await PA.revisadoDe(pool, { negocioId: A, corridaId: corridaA, tarjetas: [], v2: false });
    const deA = (await q('SELECT COUNT(*)::int AS n FROM asistente_restaurante_hallazgos WHERE negocio_id = $1 AND corrida_id = $2', [A, corridaA])).rows[0].n;
    assert.equal(propia.noMuestro.length + propia.noMuestroMas, deA);
    // Con la misma corrida en las dos, la pestaña de B no enseña nada de A.
    await cfg(B, RV.BANDERA_REVISADO, 'true');
    try {
      const db = await pantalla(B, ADMIN_B);
      assert.ok(!JSON.stringify(db).includes(NOMBRE_A));
      // Con la usuaria de B pidiendo la pestaña de A (la ruta ya lo impide),
      // nada de B se cuela en la lista de A.
      const cruzada = await pantalla(A, ADMIN_B);
      assert.ok(!cruzada || !JSON.stringify(cruzada).includes(NOMBRE_B));
    } finally { await cfg(B, RV.BANDERA_REVISADO, undefined); }
  });

  await t('X2. guardar la lista con la sucursal equivocada no escribe en la corrida de la otra', async () => {
    const antes = (await uno('SELECT revisiones FROM asistente_restaurante_corridas WHERE id = $1', [corridaB])).revisiones;
    const ok = await P.guardarRevisiones(pool, { nid: A, corridaId: corridaB, hoy: HOY, notas: {}, todos: [], esLunes: false });
    assert.equal(ok, true);
    assert.deepEqual((await uno('SELECT revisiones FROM asistente_restaurante_corridas WHERE id = $1', [corridaB])).revisiones, antes, 'A escribió en la corrida de B');
  });

  // ═══ R. La reversa ═════════════════════════════════════════════════════
  await t('R1. apagar la bandera devuelve la pestaña de siempre', async () => {
    await cfg(A, RV.BANDERA_REVISADO, 'true');
    const encendida = await pantalla(A, ADMIN_A);
    assert.ok('revisado' in encendida);
    await cfg(A, RV.BANDERA_REVISADO, undefined);
    const d = await pantalla(A, ADMIN_A);
    for (const k of NUEVAS) assert.ok(!(k in d), `trae ${k} con la bandera apagada`);
    assert.deepEqual(d, sinNuevas(encendida));
    assert.deepEqual(d, deSiempreA, 'la pestaña de siempre cambió en el camino');
  });
} finally {
  await limpiar().catch((e) => console.error('limpieza:', e.message));
  await pool.end().catch(() => {});
}

console.log(`\n${pasadas} pasadas, ${fallidas} fallidas`);
if (fallidas) { for (const f of fallos) console.log(` - ${f}`); process.exit(1); }
