// PERSONAL · Fase 2 del rediseño (30-nov-2026): una incidencia por persona y día.
//
// Lo que protege:
//   1. Todo lo de un empleado en un día (checadas marcadas, alertas de
//      secuencia y avisos) es UNA tarjeta. El turno sin cerrar cuenta en el día
//      del turno anterior, no en el de la nueva entrada.
//   2. Una checada cuyo único problema es la foto no hace tarjeta: va al
//      resumen de su semana, con cuántas por motivo.
//   3. Los avisos que no son de nadie (tablet en pausa) van aparte.
//   4. El arreglo sugerido: «Salir a descanso» al irse → SALIDA a la misma
//      hora; una repetida → quitar la segunda. Si no es claro, ninguno.
//   5. El total (lo que cuenta la pestaña) son los días, más las semanas sin
//      foto, más los avisos generales.
//
// A es puro; B (servicio), C (rutas y el reporte de solo lectura) y D (panel a
// 390 px, con puppeteer) usan una base local test_basico_* y nombres de prueba.
// Variables opcionales: CASOS=A,B,C,D; TEST_PORT_INCIDENCIAS (4788).
import assert from 'assert';

const PARTES = new Set((process.env.CASOS || 'A,B,C,D').split(',').map((s) => s.trim().toUpperCase()));
const I = await import('../src/services/incidenciasPersonal.js');

let pasadas = 0, fallidas = 0; const fallos = [];
async function t(nombre, fn) {
  try { await fn(); console.log(`  OK  ${nombre}`); pasadas++; }
  catch (e) { console.log(`FALLO ${nombre}: ${e.message}`); fallidas++; fallos.push(`${nombre}: ${e.message}`); }
}
// La zona de los negocios es UTC-6 en estas fechas (sin horario de verano).
const fechaLocal = (iso) => new Date(new Date(iso).getTime() - 6 * 3.6e6).toISOString().slice(0, 10);
const L = (fecha, hhmm) => new Date(`${fecha}T${hhmm}:00-06:00`).toISOString();
const ANA = { empleado_id: 'e-ana', numero_empleado: 1, empleado: 'Ana Prueba' };
const BETO = { empleado_id: 'e-beto', numero_empleado: 2, empleado: 'Beto Prueba' };
const ev = (id, tipo, hora) => ({ clave: `c:${id}`, tipo, hora });

if (PARTES.has('A')) {
  console.log('\n── A. Agrupar y sugerir');

  await t('A1. el descanso que se tocó al irse: tres cosas del mismo día en UNA tarjeta, con el arreglo «descanso → SALIDA»', () => {
    const entrada = ev(10, 'entrada', L('2026-11-23', '08:00'));
    const descanso = ev(11, 'inicio_descanso', L('2026-11-23', '15:02'));
    const r = I.agruparIncidencias({
      checadas: [{ id: 11, ...ANA, fecha: '2026-11-23', motivos: ['ip_distinta_no', 'sin_foto'].slice(1), foto_motivo: 'camara_no_lista' },
        { id: 12, ...ANA, fecha: '2026-11-23', motivos: ['reloj_desfasado', 'sin_foto'] }],
      secuencia: [
        { ...ANA, fecha: '2026-11-23', motivo: 'descanso_sin_cerrar', ancla: 'c:11', hora: descanso.hora, eventos: [descanso] },
        { ...ANA, fecha: '2026-11-23', motivo: 'sin_salida', ancla: 'c:10', hora: entrada.hora, eventos: [entrada, descanso] }],
      avisos: [{ id: 7, tipo: 'turno_sin_cerrar', ...ANA, created_at: L('2026-11-24', '08:01'),
        detalle: { ultima: 'inicio_descanso', ultima_hora: descanso.hora } }],
    }, { fechaLocal });
    assert.strictEqual(r.dias.length, 1, JSON.stringify(r.dias.map((d) => d.clave)));
    const d = r.dias[0];
    assert.deepStrictEqual([d.empleado, d.fecha, d.checadas.length, d.secuencia.length, d.avisos.length], ['Ana Prueba', '2026-11-23', 1, 2, 1],
      'la checada con reloj desfasado es del día; la que solo no trae foto, no; el aviso del día siguiente cuenta en el 23');
    assert.deepStrictEqual(d.sugerencia.correcciones, [{ checada_id: 11, accion: 'modificar', tipo: 'salida', hora: descanso.hora }]);
    assert.strictEqual(d.sugerencia.tipo, 'descanso_era_salida');
    assert.deepStrictEqual(r.sin_foto, [{ semana: '2026-11-23', total: 1, por_motivo: { camara_no_lista: 1 }, por_empleado: { 'Ana Prueba': 1 }, checadas: [11] }]);
    assert.strictEqual(r.total, 2, 'un día y una semana sin foto');
  });

  await t('A2. sin foto: por semana (lunes a domingo) y por motivo; ninguna hace tarjeta', () => {
    const c = (id, fecha, foto_motivo) => ({ id, ...BETO, fecha, motivos: ['sin_foto'], foto_motivo });
    const r = I.agruparIncidencias({ checadas: [c(1, '2026-11-16', null), c(2, '2026-11-22', 'permiso_denegado'), c(3, '2026-11-23', 'permiso_denegado'),
      c(4, '2026-11-29', 'permiso_denegado'), c(5, '2026-11-30', 'camara_no_lista')] }, { fechaLocal });
    assert.deepStrictEqual(r.dias, []);
    assert.deepStrictEqual(r.sin_foto.map((s) => [s.semana, s.total, s.por_motivo]), [
      ['2026-11-30', 1, { camara_no_lista: 1 }],
      ['2026-11-23', 2, { permiso_denegado: 2 }],
      ['2026-11-16', 2, { sin_dato: 1, permiso_denegado: 1 }]]);
    assert.strictEqual(r.total, 3);
  });

  await t('A3. una repetida sugiere quitar la segunda; un descanso que sí se cerró con salida no sugiere nada', () => {
    const a = ev(20, 'entrada', L('2026-11-24', '09:00')), b = ev(21, 'entrada', L('2026-11-24', '09:01'));
    const r1 = I.agruparIncidencias({ secuencia: [{ ...BETO, fecha: '2026-11-24', motivo: 'repetida', ancla: 'c:21', hora: b.hora, eventos: [a, b] }] }, { fechaLocal });
    assert.deepStrictEqual(r1.dias[0].sugerencia.correcciones, [{ checada_id: 21, accion: 'anular' }]);
    // Se fue a descanso y después registró su salida: falta el regreso, pero no se sabe a qué hora.
    const i = ev(30, 'inicio_descanso', L('2026-11-25', '13:00')), s = ev(31, 'salida', L('2026-11-25', '17:00'));
    const r2 = I.agruparIncidencias({ secuencia: [{ ...BETO, fecha: '2026-11-25', motivo: 'descanso_sin_cerrar', ancla: 'c:30', hora: i.hora, eventos: [i, s] }] }, { fechaLocal });
    assert.strictEqual(r2.dias[0].sugerencia, null);
    // Turno sin salida sin descanso de por medio: tampoco hay arreglo automático (no se sabe a qué hora salió).
    const e = ev(40, 'entrada', L('2026-11-26', '09:00'));
    const r3 = I.agruparIncidencias({ secuencia: [{ ...BETO, fecha: '2026-11-26', motivo: 'sin_salida', ancla: 'c:40', hora: e.hora, eventos: [e] }] }, { fechaLocal });
    assert.strictEqual(r3.dias[0].sugerencia, null);
  });

  await t('A3b. un descanso a 3 h de entrar no se toma por la salida (era un descanso de verdad); a 4 h, sí', () => {
    const caso = (hhmm) => {
      const e = ev(50, 'entrada', L('2026-11-28', '09:00')), d = ev(51, 'inicio_descanso', L('2026-11-28', hhmm));
      return I.agruparIncidencias({ secuencia: [
        { ...BETO, fecha: '2026-11-28', motivo: 'descanso_sin_cerrar', ancla: 'c:51', hora: d.hora, eventos: [d] },
        { ...BETO, fecha: '2026-11-28', motivo: 'sin_salida', ancla: 'c:50', hora: e.hora, eventos: [e, d] }] }, { fechaLocal }).dias[0].sugerencia;
    };
    assert.strictEqual(caso('12:00'), null);
    assert.strictEqual(caso('12:59'), null);
    assert.strictEqual(caso('13:00')?.tipo, 'descanso_era_salida');
  });

  await t('A4. una checada agregada (a:) también se puede corregir con el arreglo', () => {
    const entrada = { clave: 'a:5', tipo: 'entrada', hora: L('2026-11-27', '08:00') };
    const descanso = { clave: 'a:6', tipo: 'inicio_descanso', hora: L('2026-11-27', '16:00') };
    const r = I.agruparIncidencias({ secuencia: [
      { ...ANA, fecha: '2026-11-27', motivo: 'descanso_sin_cerrar', ancla: 'a:6', hora: descanso.hora, eventos: [descanso] },
      { ...ANA, fecha: '2026-11-27', motivo: 'sin_salida', ancla: 'a:5', hora: entrada.hora, eventos: [entrada, descanso] }] }, { fechaLocal });
    assert.deepStrictEqual(r.dias[0].sugerencia.correcciones, [{ correccion_id: 6, accion: 'modificar', tipo: 'salida', hora: descanso.hora }]);
  });

  await t('A5. dos personas y dos días: cuatro tarjetas, la más reciente primero; los avisos de nadie, aparte', () => {
    const al = (q, fecha, motivo, id) => ({ ...q, fecha, motivo, ancla: `c:${id}`, hora: L(fecha, '10:00'), eventos: [ev(id, 'salida', L(fecha, '10:00'))] });
    const r = I.agruparIncidencias({
      secuencia: [al(ANA, '2026-11-23', 'sin_entrada', 1), al(BETO, '2026-11-23', 'sin_entrada', 2), al(ANA, '2026-11-24', 'sin_entrada', 3),
        al(BETO, '2026-11-24', 'sin_entrada', 4), al(ANA, '2026-11-24', 'turno_largo', 5)],
      avisos: [{ id: 1, tipo: 'dispositivo_pausado', empleado_id: null, created_at: L('2026-11-24', '11:00'), detalle: { dispositivo: 'T' } }],
    }, { fechaLocal });
    assert.deepStrictEqual(r.dias.map((d) => `${d.empleado}|${d.fecha}|${d.secuencia.length}`),
      ['Ana Prueba|2026-11-24|2', 'Beto Prueba|2026-11-24|1', 'Ana Prueba|2026-11-23|1', 'Beto Prueba|2026-11-23|1']);
    assert.strictEqual(r.generales.length, 1);
    assert.strictEqual(r.total, 5);
  });
}

// ═══ Fixture para B, C y D (base local; nombres de prueba) ═════════════════
const conBase = PARTES.has('B') || PARTES.has('C') || PARTES.has('D');
let pool = null, S = null, N = null, SUC = null, ADMIN = null, DISP = null;
const q1 = async (sql, p) => (await pool.query(sql, p)).rows[0];
const ZONA = 'America/Matamoros';
// Un instante a la hora local `hhmm` de hace `atras` días.
const hl = async (atras, hhmm) => (await q1(
  `SELECT ((((NOW() AT TIME ZONE '${ZONA}')::date - $1::int) + $2::time) AT TIME ZONE '${ZONA}') AS h`, [atras, hhmm])).h;
const fechaHace = async (atras) => (await q1(`SELECT to_char((NOW() AT TIME ZONE '${ZONA}')::date - $1::int, 'YYYY-MM-DD') AS f`, [atras])).f;
const E = {};
async function checada(e, tipo, atras, hhmm, extra = {}) {
  const r = await q1(
    `INSERT INTO xecador_checadas (negocio_id, empleado_id, sucursal_id, dispositivo_id, tipo, hora_oficial, clave, foto, foto_motivo, revision)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::text[]) RETURNING id`,
    [N, e.id, SUC, DISP, tipo, await hl(atras, hhmm), randomUUID(), extra.foto || 'no_requerida', extra.foto_motivo || null, extra.revision || []]);
  return Number(r.id);
}
const fotoDe = (checadas) => checadas.map((c) => `${c.id}|${c.tipo}|${new Date(c.hora_oficial).toISOString()}|${c.foto}|${c.foto_motivo}|${c.revision}`).join('\n');
const todasLasChecadas = async () => (await pool.query(
  `SELECT id, tipo, hora_oficial, foto, foto_motivo, revision FROM xecador_checadas WHERE negocio_id = $1 ORDER BY id`, [N])).rows;
let randomUUID = null;

if (conBase) {
  ({ randomUUID } = await import('node:crypto'));
  ({ pool } = await import('../src/services/database.js'));
  const P = await import('../src/services/personalService.js');
  S = await import('../src/services/incidenciasService.js');
  const SUF = randomUUID().slice(0, 8);
  N = (await q1(`INSERT INTO negocios (nombre, slug, activo, estado) VALUES ('Negocio Incidencias', $1, true, 'activo') RETURNING id`,
    [`incidencias-${SUF}`])).id;
  SUC = (await q1(`INSERT INTO sucursales (negocio_id, nombre, activo) VALUES ($1, 'Sucursal Centro', true) RETURNING id`, [N])).id;
  ADMIN = (await q1(`INSERT INTO usuarios (negocio_id, nombre, email, activo) VALUES ($1, 'Admin Incidencias', $2, true) RETURNING id`,
    [N, `admin-${SUF}@incidencias.test.local`])).id;
  await pool.query(`INSERT INTO usuario_negocios (usuario_id, negocio_id, rol, activo) VALUES ($1, $2, 'admin', true)`, [ADMIN, N]);
  DISP = (await q1(`INSERT INTO xecador_dispositivos (negocio_id, sucursal_id, nombre, codigo_hash, codigo_expira_at)
    VALUES ($1, $2, 'Tablet de prueba', $3, NOW() + interval '1 hour') RETURNING id`, [N, SUC, randomUUID()])).id;
  let numero = 0;
  for (const nombre of ['Ana Prueba', 'Beto Prueba', 'Caro Prueba', 'Dani Prueba', 'Eli Prueba', 'Fer Prueba', 'Gil Prueba']) {
    E[nombre.split(' ')[0]] = await P.crearEmpleado(N, { numero: ++numero, nombre, sucursal_id: SUC }, { actorId: ADMIN });
  }
  // Ana: «Salir a descanso» a las 3:02 pm al irse (el caso del 14-nov).
  E.Ana.entrada = await checada(E.Ana, 'entrada', 3, '08:00');
  E.Ana.descanso = await checada(E.Ana, 'inicio_descanso', 3, '15:02');
  // Beto: doble toque en la entrada.
  await checada(E.Beto, 'entrada', 3, '09:00');
  E.Beto.segunda = await checada(E.Beto, 'entrada', 3, '09:01');
  await checada(E.Beto, 'salida', 3, '17:00');
  // Caro: una salida sola, con el reloj de la tablet desfasado, y su aviso.
  E.Caro.salida = await checada(E.Caro, 'salida', 4, '18:00', { revision: ['reloj_desfasado'] });
  E.Caro.aviso = Number((await q1(`INSERT INTO xecador_avisos (negocio_id, tipo, empleado_id, dispositivo_id, detalle)
    VALUES ($1, 'turno_sin_cerrar', $2, $3, $4::jsonb) RETURNING id`,
  [N, E.Caro.id, DISP, JSON.stringify({ ultima: 'salida', ultima_hora: await hl(4, '18:00') })])).id);
  // Dani: un turno completo, las dos sin foto (por motivos distintos).
  await checada(E.Dani, 'entrada', 2, '09:00', { foto: 'no_disponible', foto_motivo: 'permiso_denegado' });
  await checada(E.Dani, 'salida', 2, '17:00', { foto: 'no_disponible', foto_motivo: 'camara_no_lista' });
  // Eli: se fue a descanso a las 3 h de entrar y no volvió a checar: no se adivina.
  await checada(E.Eli, 'entrada', 5, '09:00');
  await checada(E.Eli, 'inicio_descanso', 5, '12:00');
  // Un aviso que no es de nadie.
  E.general = Number((await q1(`INSERT INTO xecador_avisos (negocio_id, tipo, empleado_id, dispositivo_id, detalle)
    VALUES ($1, 'dispositivo_pausado', NULL, $2, '{}'::jsonb) RETURNING id`, [N, DISP])).id);
}

// ═══ B. Servicio ═══════════════════════════════════════════════════════════
if (PARTES.has('B')) {
  console.log('\n── B. Servicio (base local)');
  const [f2, f3, f4, f5] = [await fechaHace(2), await fechaHace(3), await fechaHace(4), await fechaHace(5)];
  const antes = fotoDe(await todasLasChecadas());
  const dia = (r, e, f) => r.dias.find((d) => d.empleado_id === e.id && d.fecha === f);

  await t('B1. la lista: una tarjeta por persona y día, el resumen sin foto y el aviso general; el total los suma', async () => {
    const r = await S.listarIncidencias(N);
    assert.deepStrictEqual(r.dias.map((d) => `${d.empleado}|${d.fecha}`),
      [`Ana Prueba|${f3}`, `Beto Prueba|${f3}`, `Caro Prueba|${f4}`, `Eli Prueba|${f5}`]);
    const ana = dia(r, E.Ana, f3);
    assert.strictEqual(ana.sugerencia?.tipo, 'descanso_era_salida');
    assert.ok(ana.sugerencia.texto.includes('3:02 pm'), ana.sugerencia.texto);
    assert.deepStrictEqual(ana.secuencia.map((a) => a.motivo).sort(), ['descanso_sin_cerrar', 'sin_salida']);
    assert.strictEqual(dia(r, E.Beto, f3).sugerencia?.tipo, 'repetida');
    const caro = dia(r, E.Caro, f4);
    assert.deepStrictEqual([caro.checadas.length, caro.secuencia.length, caro.avisos.length, caro.sugerencia], [1, 1, 1, null]);
    assert.strictEqual(dia(r, E.Eli, f5).sugerencia, null, 'a 3 h de entrar, el descanso no se toma por la salida');
    assert.strictEqual(r.sin_foto.length, 1);
    assert.deepStrictEqual([r.sin_foto[0].total, r.sin_foto[0].por_motivo, r.sin_foto[0].por_empleado],
      [2, { permiso_denegado: 1, camara_no_lista: 1 }, { 'Dani Prueba': 2 }]);
    assert.deepStrictEqual(r.generales.map((a) => a.id), [E.general]);
    assert.strictEqual(r.total, 6);
  });

  await t('B2. «Sí, corregir» (descanso → SALIDA): una corrección con autor y motivo; la checada no cambia; la tarjeta se va', async () => {
    const malo = await S.arreglarDia(N, { empleado_id: E.Ana.id, fecha: f3, tipo: 'repetida' }, { actorId: ADMIN }).catch((e) => e);
    assert.deepStrictEqual([malo.codigo, malo.http], ['ARREGLO_YA_NO_APLICA', 409], 'el arreglo que no es el sugerido no se aplica');
    const r = await S.arreglarDia(N, { empleado_id: E.Ana.id, fecha: f3, tipo: 'descanso_era_salida' }, { actorId: ADMIN });
    assert.strictEqual(r.correcciones.length, 1);
    const c = await q1(`SELECT accion, tipo, hora, motivo, creado_por, objetivo_checada_id FROM xecador_correcciones WHERE negocio_id = $1 AND empleado_id = $2`, [N, E.Ana.id]);
    assert.deepStrictEqual([c.accion, c.tipo, Number(c.objetivo_checada_id), c.creado_por], ['modificar', 'salida', E.Ana.descanso, ADMIN]);
    assert.strictEqual(new Date(c.hora).getTime(), new Date(await hl(3, '15:02')).getTime());
    assert.ok(c.motivo.startsWith('Arreglo sugerido (Para resolver):') && c.motivo.includes('3:02 pm'), c.motivo);
    assert.strictEqual((await q1(`SELECT tipo FROM xecador_checadas WHERE id = $1`, [E.Ana.descanso])).tipo, 'inicio_descanso');
    assert.strictEqual(dia(await S.listarIncidencias(N), E.Ana, f3), undefined);
    const otra = await S.arreglarDia(N, { empleado_id: E.Ana.id, fecha: f3, tipo: 'descanso_era_salida' }, { actorId: ADMIN }).catch((e) => e);
    assert.deepStrictEqual([otra.codigo, otra.http], ['ARREGLO_YA_NO_APLICA', 409], 'dos veces no');
    assert.strictEqual(Number((await q1(`SELECT count(*) AS n FROM xecador_correcciones WHERE empleado_id = $1`, [E.Ana.id])).n), 1);
  });

  await t('B3. la repetida: se anula la segunda (corrección), la primera queda', async () => {
    await S.arreglarDia(N, { empleado_id: E.Beto.id, fecha: f3, tipo: 'repetida' }, { actorId: ADMIN });
    const c = await q1(`SELECT accion, objetivo_checada_id FROM xecador_correcciones WHERE empleado_id = $1`, [E.Beto.id]);
    assert.deepStrictEqual([c.accion, Number(c.objetivo_checada_id)], ['anular', E.Beto.segunda]);
    assert.strictEqual(dia(await S.listarIncidencias(N), E.Beto, f3), undefined);
  });

  await t('B4. «Está bien así»: la checada, la alerta y el aviso de ese día quedan revisados, con autor y nota', async () => {
    const r = await S.marcarDiaListo(N, { empleado_id: E.Caro.id, fecha: f4 }, { actorId: ADMIN });
    assert.deepStrictEqual([r.checadas, r.secuencia, r.avisos, r.nota], [1, 1, 1, 'Está bien así']);
    const rv = await q1(`SELECT revisada_por, nota FROM xecador_revisiones WHERE checada_id = $1`, [E.Caro.salida]);
    assert.deepStrictEqual([rv.revisada_por, rv.nota], [ADMIN, 'Está bien así']);
    const rs = await q1(`SELECT motivo, revisada_por FROM xecador_revisiones_secuencia WHERE negocio_id = $1 AND empleado_id = $2`, [N, E.Caro.id]);
    assert.deepStrictEqual([rs.motivo, rs.revisada_por], ['sin_entrada', ADMIN]);
    const av = await q1(`SELECT atendido_at, atendido_por FROM xecador_avisos WHERE id = $1`, [E.Caro.aviso]);
    assert.ok(av.atendido_at && av.atendido_por === ADMIN);
    assert.strictEqual(dia(await S.listarIncidencias(N), E.Caro, f4), undefined);
    const otra = await S.marcarDiaListo(N, { empleado_id: E.Caro.id, fecha: f4 }, { actorId: ADMIN }).catch((e) => e);
    assert.deepStrictEqual([otra.codigo, otra.http], ['DIA_SIN_PENDIENTES', 409]);
  });

  await t('B5. «Listo» del resumen sin foto: sus checadas quedan revisadas; la semana sale de la lista', async () => {
    const { sin_foto } = await S.listarIncidencias(N);
    const r = await S.marcarSinFotoListo(N, { semana: sin_foto[0].semana }, { actorId: ADMIN });
    assert.deepStrictEqual([r.checadas, r.nota], [2, 'Sin foto: revisada la semana']);
    assert.deepStrictEqual((await S.listarIncidencias(N)).sin_foto, []);
    const otra = await S.marcarSinFotoListo(N, { semana: sin_foto[0].semana }, { actorId: ADMIN }).catch((e) => e);
    assert.deepStrictEqual([otra.codigo, otra.http], ['SEMANA_SIN_PENDIENTES', 409]);
  });

  await t('B6. lo que se rechaza: sin autor, fecha mal escrita, nota larga, arreglo inventado, el día de otro negocio', async () => {
    const err = (p) => p.then(() => null, (e) => e.codigo);
    assert.strictEqual(await err(S.marcarDiaListo(N, { empleado_id: E.Eli.id, fecha: f5 }, {})), 'AUTOR_REQUERIDO');
    assert.strictEqual(await err(S.marcarDiaListo(N, { empleado_id: E.Eli.id, fecha: 'ayer' }, { actorId: ADMIN })), 'FECHA_INVALIDA');
    assert.strictEqual(await err(S.marcarDiaListo(N, { empleado_id: E.Eli.id, fecha: f5, nota: 'x'.repeat(301) }, { actorId: ADMIN })), 'NOTA_INVALIDA');
    assert.strictEqual(await err(S.arreglarDia(N, { empleado_id: E.Eli.id, fecha: f5, tipo: 'borrar' }, { actorId: ADMIN })), 'ARREGLO_INVALIDO');
    assert.strictEqual(await err(S.arreglarDia(N, { empleado_id: E.Eli.id, fecha: f5, tipo: 'descanso_era_salida' }, { actorId: ADMIN })),
      'ARREGLO_YA_NO_APLICA', 'Eli no tiene arreglo sugerido');
    const otro = (await q1(`INSERT INTO negocios (nombre, slug, activo, estado) VALUES ('Otro', $1, true, 'activo') RETURNING id`, [`otro-${randomUUID().slice(0, 8)}`])).id;
    assert.strictEqual(await err(S.marcarDiaListo(otro, { empleado_id: E.Eli.id, fecha: f5 }, { actorId: ADMIN })), 'DIA_SIN_PENDIENTES');
    assert.strictEqual((await S.listarIncidencias(otro)).total, 0);
  });

  await t('B7. las checadas no cambiaron (ni una): todo fue corrección o revisión nueva', async () => {
    assert.strictEqual(fotoDe(await todasLasChecadas()), antes);
    const r = await S.listarIncidencias(N);
    assert.deepStrictEqual([r.dias.map((d) => d.empleado), r.sin_foto.length, r.generales.length, r.total], [['Eli Prueba'], 0, 1, 2]);
  });
}

// ═══ C. Rutas (servidor local) ═════════════════════════════════════════════
let servidor = null, COOKIE = null;
async function http(metodo, ruta, { cookie = COOKIE, cuerpo } = {}) {
  const headers = {};
  if (cookie) headers.Cookie = `xabor_sesion=${encodeURIComponent(cookie)}`;
  if (cuerpo !== undefined) headers['Content-Type'] = 'application/json';
  const r = await fetch(servidor.base + ruta, { method: metodo, headers, body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo) });
  let datos = null;
  try { datos = await r.json(); } catch { /* no es JSON */ }
  return { status: r.status, datos };
}
const CHK = '/api/personal/checador';
if (PARTES.has('C') || PARTES.has('D')) {
  const { arrancarServidor } = await import('./lib-servidor.mjs');
  const { crearTokenSesion } = await import('../src/services/session.js');
  const { cookie2faDe } = await import('./lib-superadmin-2fa.mjs');
  const SUF = randomUUID().slice(0, 8);
  const PLAT = (await q1(`INSERT INTO negocios (nombre, slug, activo, estado) VALUES ('Plataforma Incidencias', $1, true, 'activo') RETURNING id`,
    [`incidencias-plataforma-${SUF}`])).id;
  const SUPER = (await q1(`INSERT INTO usuarios (negocio_id, nombre, email, activo) VALUES ($1, 'Super Incidencias', $2, true) RETURNING id`,
    [PLAT, `super-${SUF}@incidencias.test.local`])).id;
  await pool.query(`INSERT INTO usuario_negocios (usuario_id, negocio_id, rol, activo) VALUES ($1, $2, 'admin', true)`, [SUPER, PLAT]);
  await pool.query(`INSERT INTO administradores_plataforma (usuario_id, activo) VALUES ($1, true)`, [SUPER]);
  COOKIE = crearTokenSesion({ usuarioId: ADMIN, negocioId: N, rol: 'admin' });
  const COOKIE_SUPER = crearTokenSesion({ usuarioId: SUPER, negocioId: PLAT, rol: 'admin' });
  const SA2FA = await cookie2faDe({ usuarioId: SUPER, tokenSesion: COOKIE_SUPER });
  servidor = await arrancarServidor({ PORT: process.env.TEST_PORT_INCIDENCIAS || '4788' }, { timeoutMs: 120000 });
  const m = await fetch(`${servidor.base}/api/superadmin/negocios/${N}/modulos`, { method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: `xabor_sesion=${encodeURIComponent(COOKIE_SUPER)}; ${SA2FA}` },
    body: JSON.stringify({ modulos: { personal: 'activo' } }) });
  assert.strictEqual(m.status, 200, 'precondición: módulo Personal encendido');
}

if (PARTES.has('C')) {
  console.log('\n── C. Rutas');
  const P = await import('../src/services/personalService.js');
  const fer = await P.crearEmpleado(N, { numero: 20, nombre: 'Fer Ruta', sucursal_id: SUC }, { actorId: ADMIN });
  const gil = await P.crearEmpleado(N, { numero: 21, nombre: 'Gil Ruta', sucursal_id: SUC }, { actorId: ADMIN });
  await checada(fer, 'entrada', 6, '07:00');
  await checada(fer, 'inicio_descanso', 6, '15:30');
  await checada(gil, 'entrada', 6, '09:00', { foto: 'no_disponible', foto_motivo: 'sin_camara' });
  await checada(gil, 'salida', 6, '17:00', { foto: 'no_disponible', foto_motivo: 'sin_camara' });
  const f6 = await fechaHace(6);

  await t('C1. GET /incidencias: sin sesión 401; con sesión, días, sin foto, generales y total', async () => {
    assert.strictEqual((await http('GET', `${CHK}/incidencias`, { cookie: null })).status, 401);
    const r = await http('GET', `${CHK}/incidencias`);
    assert.strictEqual(r.status, 200, JSON.stringify(r.datos));
    assert.deepStrictEqual(Object.keys(r.datos).sort(), ['dias', 'generales', 'sin_foto', 'total']);
    const d = r.datos.dias.find((x) => x.empleado_id === fer.id);
    assert.strictEqual(d?.sugerencia?.tipo, 'descanso_era_salida');
    assert.ok(d.sugerencia.texto.includes('3:30 pm'), d.sugerencia.texto);
    assert.strictEqual(r.datos.total, r.datos.dias.length + r.datos.sin_foto.length + r.datos.generales.length);
  });

  await t('C2. POST /incidencias/arreglar: corrige una vez; la segunda, 409; un cuerpo raro, 400', async () => {
    const r = await http('POST', `${CHK}/incidencias/arreglar`, { cuerpo: { empleado_id: fer.id, fecha: f6, tipo: 'descanso_era_salida' } });
    assert.strictEqual(r.status, 201, JSON.stringify(r.datos));
    assert.deepStrictEqual([r.datos.correcciones.length, r.datos.correcciones[0].tipo], [1, 'salida']);
    const otra = await http('POST', `${CHK}/incidencias/arreglar`, { cuerpo: { empleado_id: fer.id, fecha: f6, tipo: 'descanso_era_salida' } });
    assert.deepStrictEqual([otra.status, otra.datos?.codigo], [409, 'ARREGLO_YA_NO_APLICA']);
    const raro = await http('POST', `${CHK}/incidencias/arreglar`, { cuerpo: { empleado_id: fer.id, fecha: f6, tipo: ['x'] } });
    assert.deepStrictEqual([raro.status, raro.datos?.codigo], [400, 'ARREGLO_INVALIDO']);
  });

  await t('C3. POST /incidencias/listo y /incidencias/sin-foto/listo: con nota; la tarjeta y la semana se van', async () => {
    const r = await http('POST', `${CHK}/incidencias/listo`, { cuerpo: { empleado_id: E.Eli.id, fecha: await fechaHace(5), nota: 'Sí fue a descanso; salió a las 5' } });
    assert.strictEqual(r.status, 201, JSON.stringify(r.datos));
    assert.strictEqual(r.datos.nota, 'Sí fue a descanso; salió a las 5');
    const semana = (await http('GET', `${CHK}/incidencias`)).datos.sin_foto.find((s) => s.por_empleado['Gil Ruta'])?.semana;
    const s = await http('POST', `${CHK}/incidencias/sin-foto/listo`, { cuerpo: { semana } });
    assert.strictEqual(s.status, 201, JSON.stringify(s.datos));
    const despues = (await http('GET', `${CHK}/incidencias`)).datos;
    assert.deepStrictEqual([despues.dias.length, despues.sin_foto.length], [0, 0], JSON.stringify(despues.dias.map((d) => d.empleado)));
    assert.strictEqual(despues.total, despues.generales.length);
  });

  await t('C4. el reporte de solo lectura cuenta antes y ahora, y no escribe nada', async () => {
    const { execFileSync } = await import('node:child_process');
    const cuenta = async () => JSON.stringify(await q1(`SELECT (SELECT count(*) FROM xecador_revisiones WHERE negocio_id = $1) AS r,
      (SELECT count(*) FROM xecador_revisiones_secuencia WHERE negocio_id = $1) AS s, (SELECT count(*) FROM xecador_correcciones WHERE negocio_id = $1) AS c,
      (SELECT count(*) FROM xecador_avisos WHERE negocio_id = $1 AND atendido_at IS NULL) AS a`, [N]));
    const antes = await cuenta();
    const salida = execFileSync(process.execPath, ['scripts/reporte-incidencias-personal.mjs', `--negocio=${N}`], { encoding: 'utf8', env: process.env });
    assert.match(salida, /Negocio Incidencias/);
    assert.match(salida, /ahora: \d+ por resolver = \d+ días \(persona y fecha\), \d+ semanas sin foto/);
    assert.match(salida, /NO modifica nada/);
    assert.doesNotMatch(salida, /Prueba|Ruta/, 'no imprime nombres de empleados');
    assert.strictEqual(await cuenta(), antes);
  });
}

// ═══ D. Panel (navegador a 390 px) ═════════════════════════════════════════
if (PARTES.has('D')) {
  console.log('\n── D. Panel');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const CAPTURAS = process.env.XECADOR_CAPTURAS || tmpdir();
  const P = await import('../src/services/personalService.js');
  const hugo = await P.crearEmpleado(N, { numero: 30, nombre: 'Hugo Panel', sucursal_id: SUC }, { actorId: ADMIN });
  const ivan = await P.crearEmpleado(N, { numero: 31, nombre: 'Iván Panel', sucursal_id: SUC }, { actorId: ADMIN });
  const juan = await P.crearEmpleado(N, { numero: 32, nombre: 'Juan Panel', sucursal_id: SUC }, { actorId: ADMIN });
  await checada(hugo, 'entrada', 2, '07:00');
  await checada(hugo, 'inicio_descanso', 2, '15:02');
  await checada(ivan, 'entrada', 6, '09:00');
  await checada(juan, 'entrada', 1, '09:00', { foto: 'no_disponible', foto_motivo: 'sin_camara' });
  await checada(juan, 'salida', 1, '17:00', { foto: 'no_disponible', foto_motivo: 'sin_camara' });
  const [f2, f6] = [await fechaHace(2), await fechaHace(6)];
  const SEMANA_JUAN = (await q1(`SELECT to_char(date_trunc('week', (NOW() AT TIME ZONE '${ZONA}')::date - 1), 'YYYY-MM-DD') AS s`)).s;
  const total = async () => (await http('GET', `${CHK}/incidencias`)).datos.total;
  const { default: puppeteer } = await import('puppeteer');
  const navegador = await puppeteer.launch({ headless: true, args: ['--no-sandbox'] });
  const ESPERA = { timeout: 15000 };
  const ctx = await navegador.createBrowserContext();
  const pagina = await ctx.newPage();
  await pagina.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await pagina.setCookie({ name: 'xabor_sesion', value: COOKIE, url: servidor.base });
  const tarjeta = (dato) => `#ch-revisar .incidencia[${dato}]`;
  const botones = (sel) => pagina.$$eval(`${sel} .inc-acciones button`, (bs) => bs.map((b) => b.textContent));
  const tocar = (sel, texto) => pagina.$$eval(`${sel} .inc-acciones button`, (bs, t) => bs.find((b) => b.textContent === t).click(), texto);
  const cuentaPestana = () => pagina.$eval('#tab-avisos', (el) => (el.classList.contains('oculto') ? 0 : Number(el.textContent)));
  const HUGO = tarjeta(`data-dia="${hugo.id}|${f2}"`), IVAN = tarjeta(`data-dia="${ivan.id}|${f6}"`);

  await t('D1. la pestaña cuenta lo que hay por resolver; una tarjeta por persona y día, con sus botones', async () => {
    await pagina.goto(servidor.base + '/personal', { waitUntil: 'networkidle0' });
    // Fase 4: Personal abre en «Hoy», no en el directorio.
    await pagina.waitForSelector('#pestanas:not(.oculto)', ESPERA);
    const esperado = await total();
    await pagina.waitForFunction((n) => document.getElementById('tab-avisos').textContent === String(n), ESPERA, esperado);
    // Desde la Fase 4, «Para resolver» vive en «Hoy».
    await pagina.click('#tab-hoy');
    await pagina.waitForSelector(HUGO, ESPERA);
    assert.strictEqual(await pagina.$eval(HUGO, (el) => el.closest('section').id), 'hoy');
    assert.strictEqual(await pagina.$eval('#ch-resolver-cuenta', (el) => el.textContent), `${esperado} pendientes`);
    const hugoTexto = await pagina.$eval(HUGO, (el) => el.innerText);
    assert.match(hugoTexto, /#30 Hugo Panel/);
    assert.match(hugoTexto, /¿Lo corrijo\? Cambiar «Salir a descanso» de las 3:02 pm por SALIDA a la misma hora\./);
    assert.match(hugoTexto, /Turno sin salida/i);
    assert.match(hugoTexto, /Descanso sin cerrar/i);
    assert.deepStrictEqual(await botones(HUGO), ['Sí, corregir', 'Editar a mano', 'Está bien así']);
    assert.deepStrictEqual(await botones(IVAN), ['Editar a mano', 'Agregar salida', 'Listo']);
    const sinFoto = await pagina.$eval(tarjeta(`data-semana="${SEMANA_JUAN}"`), (el) => el.innerText);
    assert.match(sinFoto, /Sin foto: 2 checadas/);
    assert.match(sinFoto, /2 la tablet no encontró la cámara/);
    assert.match(sinFoto, /Juan Panel \(2\)/);
    assert.ok(await pagina.$(tarjeta(`data-aviso="${E.general}"`)), 'el aviso general es su propia tarjeta');
    assert.ok(await pagina.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'sin scroll horizontal a 390 px');
    const bajos = await pagina.$$eval('#ch-revisar .inc-acciones button', (bs) => bs.map((b) => b.getBoundingClientRect().height).filter((h) => h < 44));
    assert.deepStrictEqual(bajos, [], 'los botones miden al menos 44 px');
    await pagina.screenshot({ path: join(CAPTURAS, 'personal-para-resolver.png'), fullPage: true });
    await (await pagina.$('#ch-revisar-bloque')).screenshot({ path: join(CAPTURAS, 'personal-para-resolver-bloque.png') });
  });

  await t('D2. «Sí, corregir»: la tarjeta se va, la pestaña baja uno y queda la corrección', async () => {
    const antes = await cuentaPestana();
    await tocar(HUGO, 'Sí, corregir');
    await pagina.waitForFunction((sel) => !document.querySelector(sel), ESPERA, HUGO);
    await pagina.waitForFunction((n) => document.getElementById('tab-avisos').textContent === String(n), ESPERA, antes - 1);
    const c = await q1(`SELECT accion, tipo FROM xecador_correcciones WHERE empleado_id = $1`, [hugo.id]);
    assert.deepStrictEqual([c?.accion, c?.tipo], ['modificar', 'salida']);
  });

  await t('D3. «Listo» con nota: pide confirmación, guarda la nota y la tarjeta se va', async () => {
    await tocar(IVAN, 'Listo');
    await pagina.waitForSelector('#dlg-revisada[open]', ESPERA);
    assert.match(await pagina.$eval('#rv-texto', (el) => el.textContent), /#31 Iván Panel, .*: 1 cosa queda revisada tal como está\./);
    assert.strictEqual(await pagina.$eval('#rv-confirmar', (el) => el.textContent), 'Listo');
    await pagina.type('#rv-nota', 'Se fue sin checar; lo confirmó el gerente');
    await pagina.click('#rv-confirmar');
    await pagina.waitForFunction((sel) => !document.querySelector(sel), ESPERA, IVAN);
    assert.strictEqual((await q1(`SELECT nota FROM xecador_revisiones_secuencia WHERE empleado_id = $1`, [ivan.id]))?.nota,
      'Se fue sin checar; lo confirmó el gerente');
  });

  await t('D4. el resumen sin foto y el aviso general: «Listo» los quita; al final la pestaña dice lo mismo que el servidor', async () => {
    const semana = tarjeta(`data-semana="${SEMANA_JUAN}"`);
    await tocar(semana, 'Listo');
    await pagina.waitForSelector('#dlg-revisada[open]', ESPERA);
    assert.match(await pagina.$eval('#rv-texto', (el) => el.textContent), /2 checadas sin foto quedan revisadas/);
    await pagina.click('#rv-confirmar');
    await pagina.waitForFunction((sel) => !document.querySelector(sel), ESPERA, semana);
    const general = tarjeta(`data-aviso="${E.general}"`);
    await tocar(general, 'Listo');
    await pagina.waitForFunction((sel) => !document.querySelector(sel), ESPERA, general);
    const n = await total();
    await pagina.waitForFunction((x) => (document.getElementById('tab-avisos').classList.contains('oculto') ? 0 : Number(document.getElementById('tab-avisos').textContent)) === x, ESPERA, n);
    assert.strictEqual(await pagina.$eval('#ch-revisar-bloque', (el) => el.classList.contains('oculto')), n === 0);
    assert.strictEqual(Number((await q1(`SELECT count(*) AS n FROM xecador_revisiones WHERE checada_id IN (SELECT id FROM xecador_checadas WHERE empleado_id = $1)`, [juan.id])).n), 2);
  });

  await ctx.close();
  await navegador.close();
}

if (servidor) servidor.detener();
if (pool) await pool.end();
console.log(`\n${pasadas} pasadas, ${fallidas} fallidas de ${pasadas + fallidas}`);
if (fallidas) { console.log('\nFallos:'); fallos.forEach((f) => console.log(' - ' + f)); }
process.exit(fallidas ? 1 : 0);
