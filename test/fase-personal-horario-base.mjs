// PERSONAL · Fase 3 del rediseño (30-nov-2026): horario base + cambios.
//
// Lo que protege:
//   1. Cada día trae su horario base (lo que diría sin cambios por fecha).
//   2. El diagnóstico lista los días cuyo cambio CONTRADICE el horario base
//      (descanso convertido en laboral, o al revés) y cuenta faltas,
//      descansos trabajados y domingos trabajados tal como están y como
//      quedarían al restaurar. Lo que predice es lo que después pasa.
//   3. Restaurar: apagado por omisión, con confirmación y la firma del
//      diagnóstico; solo inserción (el cambio anterior queda en el historial),
//      también para días pasados; una semana cerrada queda «requiere revisión».
//   4. «Cambiar solo esta semana» respeta por omisión el descanso de cada
//      quien y, antes de guardar, pregunta «¿Continuar?» con cuántas personas
//      normalmente descansan ese día.
//   5. La pestaña es «Horarios»; base en gris, cambio en naranja, con
//      «Cambio solo para este día»; «Cambiar horario base» abre el de Empleados.
//
// Base local test_* y nombres de prueba. CASOS=A,B,C,D; TEST_PORT_HORARIO (4789).
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { pool, actualizarModulosNegocioSuperadmin } from '../src/services/database.js';
import * as P from '../src/services/personalService.js';
import * as HB from '../src/services/horarioBaseService.js';
import { calendarioDeSemana, guardarCalendario } from '../src/services/calendarioPersonal.js';
import { horasDeSemana } from '../src/services/horasService.js';
import { crearTokenSesion } from '../src/services/session.js';
import { sumarDias, diaIso, descansoObligatorio } from '../src/services/horasChecador.js';
import { arrancarServidor } from './lib-servidor.mjs';

const db = new URL(process.env.DATABASE_URL || 'postgresql://x@nadie/no');
if (!['localhost', '127.0.0.1', '::1'].includes(db.hostname) || !db.pathname.startsWith('/test_')) throw Error('Requiere PostgreSQL local test_*');
const PARTES = new Set((process.env.CASOS || 'A,B,C,D').split(',').map((s) => s.trim().toUpperCase()));
let pasadas = 0, fallidas = 0; const fallos = [];
async function t(nombre, fn) {
  try { await fn(); console.log(`  OK  ${nombre}`); pasadas++; }
  catch (e) { console.log(`FALLO ${nombre}: ${e.stack}`); fallidas++; fallos.push(`${nombre}: ${e.message}`); }
}
const uno = async (sql, p) => (await pool.query(sql, p)).rows[0];
const cuantos = async (sql, p) => Number((await uno(sql, p)).n);
const ZONA = 'America/Matamoros';
const lunesDe = (f) => sumarDias(f, 1 - diaIso(f));
const conFestivo = (l) => Array.from({ length: 7 }, (_, i) => descansoObligatorio(sumarDias(l, i))).some(Boolean);
const hoy = (await uno(`SELECT to_char(NOW() AT TIME ZONE '${ZONA}', 'YYYY-MM-DD') AS f`)).f;
let PASADA = sumarDias(lunesDe(hoy), -7); while (conFestivo(PASADA)) PASADA = sumarDias(PASADA, -7);
let W = sumarDias(lunesDe(hoy), 14); while (conFestivo(W)) W = sumarDias(W, 7);
const dia = (lunes, i) => sumarDias(lunes, i);   // i: 0 = lunes … 6 = domingo

// ═══ Fixture ═══════════════════════════════════════════════════════════════
const SUF = randomUUID().slice(0, 8);
const N = (await uno(`INSERT INTO negocios (nombre, slug, activo, estado) VALUES ('Negocio Horario Base', $1, true, 'activo') RETURNING id`, [`horario-base-${SUF}`])).id;
const SUC = (await uno(`INSERT INTO sucursales (negocio_id, nombre, activo) VALUES ($1, 'Sucursal Centro', true) RETURNING id`, [N])).id;
const ADMIN = randomUUID(), STAFF = randomUUID(), SUPER = randomUUID();
for (const [id, nombre] of [[ADMIN, 'Admin Horario'], [STAFF, 'Operador Horario'], [SUPER, 'Super Horario']]) {
  await pool.query(`INSERT INTO usuarios (id, negocio_id, nombre, email, password_hash) VALUES ($1, $2, $3, $4, 'x')`, [id, N, nombre, `${SUF}-${id}@horario.test.local`]);
}
await pool.query(`INSERT INTO usuario_negocios (usuario_id, negocio_id, rol) VALUES ($1, $3, 'admin'), ($2, $3, 'staff')`, [ADMIN, STAFF, N]);
await pool.query('INSERT INTO administradores_plataforma (usuario_id, activo) VALUES ($1, true)', [SUPER]);
await actualizarModulosNegocioSuperadmin(N, { personal: 'activo' }, SUPER);
const DISP = (await uno(`INSERT INTO xecador_dispositivos (negocio_id, sucursal_id, nombre, codigo_hash, codigo_expira_at)
  VALUES ($1, $2, 'Tablet de prueba', $3, NOW() + interval '1 hour') RETURNING id`, [N, SUC, randomUUID()])).id;
const bandera = (valor) => pool.query(`INSERT INTO configuracion (negocio_id, clave, valor) VALUES ($1, $2, $3)
  ON CONFLICT (negocio_id, clave) DO UPDATE SET valor = $3`, [N, HB.BANDERA_RESTAURAR, valor]);

const turno8 = (dias) => dias.map((d) => ({ dia: d, entrada: '08:00', salida: '16:00' }));
const E = {};
// Ana: lun–sáb (descansa domingo). Beto: mar–dom (descansa lunes).
// Caro: lun–vie y domingo (descansa sábado). Dani: sin horario base. Eli: lun–sáb.
const BASES = { Ana: [1, 2, 3, 4, 5, 6], Beto: [2, 3, 4, 5, 6, 7], Caro: [1, 2, 3, 4, 5, 7], Dani: null, Eli: [1, 2, 3, 4, 5, 6] };
let numero = 0;
for (const [nombre, base] of Object.entries(BASES)) {
  E[nombre] = await P.crearEmpleado(N, { numero: ++numero, nombre: `${nombre} Prueba`, sucursal_id: SUC, fecha_ingreso: '2026-01-01' }, { actorId: ADMIN });
  if (base) await P.asignarJornada(N, E[nombre].id, { tipo: 'diurna', vigente_desde: '2026-01-01', dias: turno8(base) }, { actorId: ADMIN });
}
async function checada(e, fecha, hhmm, tipo) {
  await pool.query(`INSERT INTO xecador_checadas (negocio_id, empleado_id, sucursal_id, dispositivo_id, tipo, hora_oficial, clave, foto, revision)
    VALUES ($1, $2, $3, $4, $5, (($6::date + $7::time) AT TIME ZONE '${ZONA}'), $8, 'no_requerida', '{}'::text[])`,
  [N, e.id, SUC, DISP, tipo, fecha, hhmm, randomUUID()]);
}
const vino = async (e, dias) => { for (const i of dias) { await checada(e, dia(PASADA, i), '08:00', 'entrada'); await checada(e, dia(PASADA, i), '16:00', 'salida'); } };
// La asignación masiva vieja (lunes a sábado para todos, domingo descanso), escrita
// como la dejaba la pantalla: no se puede hacer hoy con la planeación normal porque
// esos días ya pasaron.
const OP_VIEJA = randomUUID();
await pool.query(`INSERT INTO xecador_calendario_operaciones (negocio_id, clave, firma, origen, motivo, creado_por)
  VALUES ($1, $2, $3, 'asignar', 'Planeación semanal', $4)`, [N, OP_VIEJA, 'a'.repeat(64), ADMIN]);
async function plan(e, i, accion) {
  await pool.query(`INSERT INTO xecador_turnos_calendario (negocio_id, empleado_id, fecha, operacion_id, base, accion, tipo, entrada, salida)
    VALUES ($1, $2, $3, $4, NULL, $5, $6, $7, $8)`,
  [N, e.id, dia(PASADA, i), OP_VIEJA, accion, accion === 'turno' ? 'diurna' : null, accion === 'turno' ? '08:00' : null, accion === 'turno' ? '16:00' : null]);
}
for (const n of ['Ana', 'Beto', 'Caro', 'Dani']) for (let i = 0; i < 7; i++) await plan(E[n], i, i < 6 ? 'turno' : 'descanso');
await plan(E.Eli, 2, 'descanso');   // Eli: un descanso el miércoles (un cambio de día legítimo)
// Vino cada quien según su horario de verdad.
await vino(E.Ana, [0, 1, 2, 3, 4, 5]);
await vino(E.Beto, [1, 2, 3, 4, 5, 6]);
await vino(E.Caro, [0, 1, 2, 3, 4, 6]);
await vino(E.Dani, [0, 1, 2, 3, 4, 5]);
await vino(E.Eli, [0, 1, 3, 4, 5]);

const foto = async () => [
  await cuantos('SELECT count(*) AS n FROM xecador_checadas WHERE negocio_id = $1', [N]),
  await cuantos('SELECT count(*) AS n FROM xecador_turnos_calendario WHERE negocio_id = $1', [N]),
  await cuantos('SELECT count(*) AS n FROM xecador_calendario_operaciones WHERE negocio_id = $1', [N])];
const cuentas = (r, e) => HB.cuentasDe(r.empleados.find((x) => x.id === e.id));
const fallo = (p) => p.then(() => null, (e) => e);
let diagInicial = null;

// ═══ A. Diagnóstico (solo lectura) ═════════════════════════════════════════
if (PARTES.has('A')) {
  console.log('\n── A. Diagnóstico');
  await t('A1. cada día trae su horario base: Beto descansa el lunes aunque el cambio lo puso a trabajar; Dani no tiene', async () => {
    const cal = await calendarioDeSemana(N, { semana: PASADA });
    const de = (e) => cal.empleados.find((x) => x.id === e.id).dias;
    assert.deepEqual([de(E.Beto)[0].estado, de(E.Beto)[0].origen, de(E.Beto)[0].horario_base], ['turno', 'calendario', { estado: 'descanso', entrada: null, salida: null }]);
    assert.deepEqual(de(E.Beto)[6].horario_base, { estado: 'turno', entrada: '08:00', salida: '16:00' });
    assert.equal(de(E.Dani)[0].horario_base.estado, 'sin_jornada');
  });

  await t('A2. lista solo los días que contradicen la base: Beto lun y dom, Caro sáb y dom, Eli mié (no Ana, no Dani)', async () => {
    const antes = await foto();
    diagInicial = await HB.diagnosticoHorarioBase(N, { semana: PASADA });
    const r = diagInicial;
    assert.deepEqual(r.empleados.map((e) => `${e.nombre}:${e.dias.map((d) => diaIso(d.fecha)).join(',')}`),
      ['Beto Prueba:1,7', 'Caro Prueba:6,7', 'Eli Prueba:3']);
    assert.deepEqual([r.dias, r.restaurables, r.restaurar_habilitado, /^[a-f0-9]{64}$/.test(r.firma)], [5, 5, false, true]);
    const lunBeto = r.empleados[0].dias[0];
    assert.deepEqual([lunBeto.horario_base.estado, lunBeto.cambio.estado, lunBeto.autor, lunBeto.motivo], ['descanso', 'turno', 'Admin Horario', 'Planeación semanal']);
    assert.deepEqual(await foto(), antes, 'el diagnóstico no escribe nada');
  });

  await t('A3. cuenta faltas, descansos trabajados y domingos: tal como está y si se restaura (incluida la falta que aparecería)', async () => {
    const r = diagInicial;
    const de = (n) => r.empleados.find((e) => e.nombre === `${n} Prueba`);
    assert.deepEqual([de('Beto').antes, de('Beto').despues], [{ faltas: 1, descansos_trabajados: 1, domingos_trabajados: 1 }, { faltas: 0, descansos_trabajados: 0, domingos_trabajados: 1 }]);
    assert.deepEqual([de('Caro').antes, de('Caro').despues], [{ faltas: 1, descansos_trabajados: 1, domingos_trabajados: 1 }, { faltas: 0, descansos_trabajados: 0, domingos_trabajados: 1 }]);
    assert.deepEqual([de('Eli').antes.faltas, de('Eli').despues.faltas], [0, 1], 'el descanso del miércoles era legítimo: restaurarlo deja una falta');
    assert.deepEqual(r.totales, { antes: { faltas: 2, descansos_trabajados: 2, domingos_trabajados: 2 }, despues: { faltas: 1, descansos_trabajados: 0, domingos_trabajados: 2 } });
    const [lun, dom] = de('Beto').dias;
    assert.deepEqual([lun.antes, lun.despues], [{ vino: false, falta: true, descanso_trabajado: false }, { vino: false, falta: false, descanso_trabajado: false }]);
    assert.deepEqual([dom.antes.descanso_trabajado, dom.despues.descanso_trabajado, dom.antes.vino], [true, false, true]);
    assert.deepEqual(de('Eli').dias[0].despues, { vino: false, falta: true, descanso_trabajado: false });
  });

  await t('A5. una ausencia aprobada manda (no cuenta); un día pasado se restaura; hoy, solo si la jornada no ha empezado', () => {
    const d = (fecha, extra = {}) => ({ fecha, origen: 'calendario', estado: 'turno', entrada: '08:00', salida: '16:00', horario_base: { estado: 'descanso', entrada: null, salida: null },
      ausencia: null, editable: false, bloqueo: 'Día anterior: el historial no se reprograma', base: 1, huella: 'h', ...extra });
    const cal = { hoy: '2026-11-30', empleados: [{ id: 'e1', numero: 1, nombre: 'Prueba', dias: [
      d('2026-11-23', { ausencia: { id: 1, categoria: 'permiso' } }),
      d('2026-11-24'),
      d('2026-11-25', { horario_base: { estado: 'sin_jornada', entrada: null, salida: null } }),
      d('2026-11-26', { estado: 'descanso', horario_base: { estado: 'descanso', entrada: null, salida: null } }),
      d('2026-11-30', { bloqueo: 'La jornada de hoy ya empezó' }),
      d('2026-12-01', { editable: true, bloqueo: null })] }] };
    assert.deepEqual(HB.contradicciones(cal).map((c) => [c.fecha, c.restaurable, c.bloqueo]),
      [['2026-11-24', true, null], ['2026-11-30', false, 'La jornada de hoy ya empezó'], ['2026-12-01', true, null]]);
  });

  await t('A4. el script de solo lectura dice lo mismo, con nombres, y no escribe', async () => {
    const antes = await foto();
    const salida = execFileSync(process.execPath, ['scripts/diagnostico-horarios-personal.mjs', `--negocio=${N}`, `--semanas=${PASADA}`], { encoding: 'utf8', env: process.env });
    assert.match(salida, /días que contradicen el horario base: 5 \(de 3 personas\); se pueden restaurar: 5/);
    assert.match(salida, /tal como está: +2 faltas, 2 descansos trabajados, 2 domingos trabajados/);
    assert.match(salida, /si se restaura la base: +1 faltas, 0 descansos trabajados, 2 domingos trabajados/);
    assert.match(salida, /#2 Beto Prueba: faltas 1 → 0, descansos trabajados 1 → 0/);
    assert.match(salida, /mié .*: base turno 08:00–16:00, cambio descanso · no vino → QUEDARÍA UNA FALTA/);
    assert.match(salida, /Este script NO modifica nada/);
    assert.deepEqual(await foto(), antes);
  });
}

// ═══ B. Restaurar (servicio) ═══════════════════════════════════════════════
if (PARTES.has('B')) {
  console.log('\n── B. Restaurar');
  const diag = () => HB.diagnosticoHorarioBase(N, { semana: PASADA });
  const restaurar = (b, actorId = ADMIN) => HB.restaurarHorarioBase(N, { semana: PASADA, clave: randomUUID(), confirmar: true, ...b }, { actorId });

  await t('B1. apagado por omisión: no restaura nada', async () => {
    const antes = await foto(), r = await diag();
    const e = await fallo(restaurar({ firma: r.firma }));
    assert.deepEqual([e?.codigo, e?.http], ['RESTAURAR_APAGADO', 409]);
    assert.deepEqual(await foto(), antes);
  });

  await bandera('true');
  await t('B2. sin confirmar, con una firma vieja o con otra semana: no restaura', async () => {
    const antes = await foto(), r = await diag();
    assert.equal((await fallo(restaurar({ firma: r.firma, confirmar: undefined })))?.codigo, 'CONFIRMACION_REQUERIDA');
    assert.equal((await fallo(restaurar({ firma: 'b'.repeat(64) })))?.codigo, 'DIAGNOSTICO_CAMBIO');
    assert.equal((await fallo(restaurar({ firma: r.firma, semana: sumarDias(PASADA, 1) })))?.codigo, 'SEMANA_INVALIDA');
    assert.equal((await fallo(restaurar({ firma: r.firma, empleado_id: E.Ana.id })))?.codigo, 'NADA_QUE_RESTAURAR', 'Ana no tiene días que contradigan');
    assert.deepEqual(await foto(), antes);
  });

  await t('B2b. si alguien cambia un día después de ver el diagnóstico (los mismos días), la firma ya no sirve', async () => {
    const r = await diag(), fecha = dia(PASADA, 5), op = randomUUID();
    await pool.query(`INSERT INTO xecador_calendario_operaciones (negocio_id, clave, firma, origen, motivo, creado_por) VALUES ($1, $2, $3, 'dia', 'Otro horario', $4)`, [N, op, 'd'.repeat(64), ADMIN]);
    const base = (await uno(`SELECT max(id) AS id FROM xecador_turnos_calendario WHERE negocio_id = $1 AND empleado_id = $2 AND fecha = $3`, [N, E.Caro.id, fecha])).id;
    await pool.query(`INSERT INTO xecador_turnos_calendario (negocio_id, empleado_id, fecha, operacion_id, base, accion, tipo, entrada, salida) VALUES ($1, $2, $3, $4, $5, 'turno', 'diurna', '09:00', '17:00')`, [N, E.Caro.id, fecha, op, base]);
    assert.deepEqual((await diag()).empleados.map((e) => e.dias.length), r.empleados.map((e) => e.dias.length), 'los mismos días contradicen');
    const antes = await foto();
    assert.equal((await fallo(restaurar({ firma: r.firma })))?.codigo, 'DIAGNOSTICO_CAMBIO');
    assert.deepEqual(await foto(), antes);
  });

  await t('B3. restaurar a Beto: dos «volver al horario base», con autor y motivo; nada se borra; sus cuentas quedan como dijo el diagnóstico', async () => {
    const [checadas, turnos, ops] = await foto(), r = await diag(), clave = randomUUID();
    const hecho = await HB.restaurarHorarioBase(N, { semana: PASADA, empleado_id: E.Beto.id, firma: r.firma, clave, confirmar: true }, { actorId: ADMIN });
    assert.deepEqual(hecho, { restaurados: 2, repetida: false });
    assert.deepEqual(await foto(), [checadas, turnos + 2, ops + 1]);
    const nuevas = (await pool.query(`SELECT t.fecha::text, t.accion, t.base, o.motivo, o.creado_por FROM xecador_turnos_calendario t
      JOIN xecador_calendario_operaciones o ON o.negocio_id = t.negocio_id AND o.clave = t.operacion_id WHERE t.operacion_id = $1 ORDER BY t.fecha`, [clave])).rows;
    assert.deepEqual(nuevas.map((x) => [x.fecha, x.accion, x.base !== null, x.creado_por]), [[dia(PASADA, 0), 'habitual', true, ADMIN], [dia(PASADA, 6), 'habitual', true, ADMIN]]);
    assert.match(nuevas[0].motivo, new RegExp(`^Restaurar horario base, semana del ${PASADA} \\(Beto Prueba\\)$`));
    assert.deepEqual(cuentas(await horasDeSemana(N, { semana: PASADA }), E.Beto), r.empleados.find((e) => e.id === E.Beto.id).despues);
    assert.deepEqual((await diag()).empleados.map((e) => e.nombre), ['Caro Prueba', 'Eli Prueba']);
    const cal = await calendarioDeSemana(N, { semana: PASADA });
    assert.deepEqual(cal.empleados.find((e) => e.id === E.Beto.id).dias.map((d) => d.estado), ['descanso', 'turno', 'turno', 'turno', 'turno', 'turno', 'turno']);
  });

  await t('B4. la misma operación dos veces no duplica; con otros datos se rechaza', async () => {
    const r = await diag(), clave = randomUUID(), cuerpo = { semana: PASADA, empleado_id: E.Caro.id, firma: r.firma, clave, confirmar: true };
    assert.equal((await HB.restaurarHorarioBase(N, cuerpo, { actorId: ADMIN })).restaurados, 2);
    const antes = await foto();
    assert.deepEqual(await HB.restaurarHorarioBase(N, cuerpo, { actorId: ADMIN }), { restaurados: 2, repetida: true });
    assert.equal((await fallo(HB.restaurarHorarioBase(N, { ...cuerpo, nota: 'otra cosa' }, { actorId: ADMIN })))?.codigo, 'OPERACION_CAMBIO');
    assert.deepEqual(await foto(), antes);
  });

  await t('B5. semana cerrada: el diagnóstico lo dice; restaurar la deja «requiere revisión» y lo predicho es lo que pasa', async () => {
    const horas = await horasDeSemana(N, { semana: PASADA });
    await pool.query(`INSERT INTO xecador_cierres_personal (negocio_id, clave, semana, accion, huella, resumen, motivo, creado_por)
      VALUES ($1, $2, $3, 'cerrada', $4, '{}'::jsonb, 'Cierre de prueba', $5)`, [N, randomUUID(), PASADA, horas.cierre.huella, ADMIN]);
    const r = await diag();
    assert.deepEqual([r.cierre.estado, r.dias], ['cerrada', 1]);
    const hecho = await restaurar({ firma: r.firma, nota: 'Revisado con el dueño' });
    assert.equal(hecho.restaurados, 1);
    const despues = await horasDeSemana(N, { semana: PASADA });
    assert.equal(despues.cierre.estado, 'requiere_revision');
    assert.deepEqual(despues.empleados.map(HB.cuentasDe).reduce((s, x) => ({ faltas: s.faltas + x.faltas, descansos_trabajados: s.descansos_trabajados + x.descansos_trabajados, domingos_trabajados: s.domingos_trabajados + x.domingos_trabajados })),
      r.totales.despues, 'las cuentas después de restaurar son las que enseñó el diagnóstico');
    assert.deepEqual(diagInicial ? [diagInicial.totales.despues.faltas, despues.empleados.map(HB.cuentasDe).reduce((s, x) => s + x.faltas, 0)] : [1, 1], [1, 1]);
    assert.match((await uno(`SELECT motivo FROM xecador_calendario_operaciones WHERE negocio_id = $1 ORDER BY created_at DESC, clave LIMIT 1`, [N])).motivo, /semana del .*: Revisado con el dueño$/);
    assert.equal((await diag()).dias, 0);
  });

  await t('B6. el historial del día conserva el cambio viejo y la restauración; las tablas siguen siendo de solo inserción', async () => {
    const h = (await pool.query(`SELECT accion FROM xecador_turnos_calendario WHERE negocio_id = $1 AND empleado_id = $2 AND fecha = $3 ORDER BY id`, [N, E.Eli.id, dia(PASADA, 2)])).rows;
    assert.deepEqual(h.map((x) => x.accion), ['descanso', 'habitual']);
    await assert.rejects(pool.query('DELETE FROM xecador_turnos_calendario WHERE negocio_id = $1', [N]), /solo inserción/);
  });
}

// ═══ C. Rutas ══════════════════════════════════════════════════════════════
let servidor = null;
const cookie = (id) => 'xabor_sesion=' + encodeURIComponent(crearTokenSesion({ usuarioId: id, negocioId: N, rol: id === STAFF ? 'staff' : 'admin' }));
async function http(metodo, ruta, cuerpo, actor = ADMIN) {
  const r = await fetch(servidor.base + ruta, { method: metodo, headers: { Cookie: cookie(actor), 'Content-Type': 'application/json' }, body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo) });
  let datos = null; try { datos = await r.json(); } catch { /* no es JSON */ }
  return { status: r.status, datos, cache: r.headers.get('cache-control') };
}
const A = '/api/personal/calendario';
if (PARTES.has('C') || PARTES.has('D')) servidor = await arrancarServidor({ PORT: process.env.TEST_PORT_HORARIO || '4789' }, { timeoutMs: 60000 });

if (PARTES.has('C')) {
  console.log('\n── C. Rutas');
  // Una semana nueva con un cambio que contradice: Beto a trabajar su lunes de descanso (futuro).
  const W2 = sumarDias(W, 7);
  await t('C1. GET diagnostico: el administrador lo ve sin caché; el operador no; una semana mal escrita, 400', async () => {
    const d = (await calendarioDeSemana(N, { semana: W2 })).empleados.find((e) => e.id === E.Beto.id).dias[0];
    await guardarCalendario(N, { clave: randomUUID(), origen: 'dia', motivo: 'Cubre un turno', cambios: [{ empleado_id: E.Beto.id, fecha: d.fecha, base: d.base, huella: d.huella, accion: 'turno', tipo: 'diurna', entrada: '10:00', salida: '18:00' }] }, { actorId: ADMIN });
    const r = await http('GET', `${A}/diagnostico?semana=${W2}`);
    assert.equal(r.status, 200, JSON.stringify(r.datos));
    assert.equal(r.cache, 'no-store');
    assert.deepEqual([r.datos.dias, r.datos.restaurables, r.datos.empleados[0].dias[0].restaurable], [1, 1, true], 'un día futuro se restaura con las reglas de siempre');
    assert.equal((await http('GET', `${A}/diagnostico?semana=${W2}`, undefined, STAFF)).status, 403);
    assert.equal((await http('GET', `${A}/diagnostico?semana=2026-02-31`)).status, 400);
  });
  await t('C2. POST restaurar: 201; repetida, 200; apagado, 409; sin confirmar, 400', async () => {
    const r = (await http('GET', `${A}/diagnostico?semana=${W2}`)).datos, clave = randomUUID();
    assert.equal((await http('POST', `${A}/restaurar`, { semana: W2, firma: r.firma, clave })).datos.codigo, 'CONFIRMACION_REQUERIDA');
    await bandera('false');
    const apagado = await http('POST', `${A}/restaurar`, { semana: W2, firma: r.firma, clave, confirmar: true });
    assert.deepEqual([apagado.status, apagado.datos.codigo], [409, 'RESTAURAR_APAGADO']);
    await bandera('true');
    const ok = await http('POST', `${A}/restaurar`, { semana: W2, firma: r.firma, clave, confirmar: true });
    assert.deepEqual([ok.status, ok.datos], [201, { restaurados: 1, repetida: false }]);
    assert.equal((await http('POST', `${A}/restaurar`, { semana: W2, firma: r.firma, clave, confirmar: true })).status, 200);
    assert.equal((await http('GET', `${A}/diagnostico?semana=${W2}`)).datos.dias, 0);
  });
}

// ═══ D. Panel ══════════════════════════════════════════════════════════════
if (PARTES.has('D')) {
  console.log('\n── D. Panel');
  const { default: puppeteer } = await import('puppeteer');
  const navegador = await puppeteer.launch({ headless: true, args: ['--no-sandbox'] });
  const pagina = await navegador.newPage(), errores = [];
  pagina.on('pageerror', (e) => errores.push(e.message));
  const ESPERA = { timeout: 15000 };
  await pagina.setCookie({ name: 'xabor_sesion', value: cookie(ADMIN).split('=')[1], url: servidor.base });
  await pagina.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const capturas = resolve('informes/personal-horario-base'); mkdirSync(capturas, { recursive: true });
  const celda = (e, fecha) => `[data-ct-empleado="${e.id}"] [data-fecha="${fecha}"]`;
  const semanaApi = async (w = W) => (await http('GET', `${A}?semana=${w}`)).datos;
  const diaApi = async (e, fecha) => (await semanaApi(lunesDe(fecha))).empleados.find((x) => x.id === e.id).dias.find((d) => d.fecha === fecha);
  const irA = async (lunes) => {
    // Cerrar el horario base recarga la semana: se espera a que la tabla vuelva.
    await pagina.waitForNetworkIdle(); await pagina.waitForSelector('#ct-tabla .ct-dia', ESPERA);
    const actual = await pagina.$eval('#ct-tabla .ct-dia', (b) => b.dataset.fecha);
    const pasos = Math.round((Date.parse(lunes) - Date.parse(lunesDe(actual))) / 604800000);
    for (let i = 0; i < Math.abs(pasos); i++) { await pagina.click(pasos > 0 ? '#ct-siguiente' : '#ct-anterior'); await pagina.waitForNetworkIdle(); }
    await pagina.waitForFunction((f) => document.querySelector('#ct-tabla .ct-dia')?.dataset.fecha === f, ESPERA, lunes);
  };
  const resumen = () => pagina.$eval('#ct-asignar-resumen', (e) => e.textContent);
  const elegir = async (...es) => { for (const e of es) await pagina.click(`#ct-asignar-equipo input[value="${e.id}"]`); };
  const marcarSolo = async (indices) => {
    for (let i = 0; i < 7; i++) {
      const sel = `#ct-asignar-dias input[value="${i}"]`;
      if ((await pagina.$eval(sel, (c) => c.checked)) !== indices.includes(i)) await pagina.click(sel);
    }
  };
  const horas = async (entrada, salida) => {
    for (const [id, v] of [['ct-asignar-entrada', entrada], ['ct-asignar-salida', salida]]) {
      await pagina.$eval('#' + id, (e, v) => { e.value = v; e.dispatchEvent(new Event('change', { bubbles: true })); }, v);
    }
  };
  const cerrado = (id) => pagina.waitForFunction((x) => !document.getElementById(x).open, ESPERA, id);

  await bandera('false');
  await pagina.goto(servidor.base + '/personal', { waitUntil: 'networkidle0' });
  await pagina.waitForFunction(() => !!window.XaborCalendario, ESPERA);

  await t('D1. la pestaña se llama «Horarios»; base en gris, cambio en naranja con «Cambio solo para este día»; botones de 44 px', async () => {
    assert.equal(await pagina.$eval('#tab-turnos', (b) => b.textContent.trim()), 'Horarios');
    await pagina.click('#tab-turnos'); await pagina.waitForSelector('#ct-tabla [data-ct-empleado]', ESPERA);
    await irA(W);
    assert.deepEqual(await pagina.$$eval('.ct-acciones .btn', (bs) => bs.slice(0, 3).map((b) => b.textContent)), ['Cambiar horario base', 'Cambiar solo esta semana', 'Copiar semana anterior']);
    assert.match(await pagina.$eval('.ct-leyenda', (e) => e.textContent), /Horario base.*Cambio solo para este día/);
    assert.equal(await pagina.$eval(celda(E.Ana, W), (b) => getComputedStyle(b).backgroundColor), 'rgb(241, 243, 245)');
    assert.equal(await pagina.$eval(celda(E.Ana, W), (b) => b.title), '08:00 a 16:00 · Horario base');
    assert.ok(await pagina.$$eval('.ct-acciones .btn', (bs) => bs.every((b) => b.getBoundingClientRect().height >= 44)));
    assert.equal(await pagina.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  });

  await t('D2. «Cambiar solo esta semana»: por omisión respeta el descanso de cada quien y pregunta «¿Continuar?» antes de guardar', async () => {
    await pagina.click('#ct-asignar'); await pagina.waitForSelector('#ct-asignar-dialogo[open]', ESPERA);
    assert.equal(await pagina.$eval('[name=ct-asignar-modo]:checked', (r) => r.value), 'respetar');
    await elegir(E.Ana, E.Beto, E.Caro); await horas('09:00', '17:00');
    assert.match(await resumen(), /Esto cambiará el horario de 3 personas, solo esta semana: 18 turnos y 0 descansos/);
    assert.match(await resumen(), /Se respeta el descanso de siempre de 3 personas/);
    assert.doesNotMatch(await resumen(), /normalmente descansa/);
    await pagina.click('#ct-asignar-guardar');
    assert.equal(await pagina.$eval('#ct-asignar-confirmar', (e) => e.textContent), 'Esto cambiará el horario de 3 personas. ¿Continuar?');
    assert.equal(await pagina.$eval('#ct-asignar-dialogo', (d) => d.open), true, 'el primer toque solo pregunta');
    await (await pagina.$('#ct-asignar-dialogo')).screenshot({ path: resolve(capturas, 'vista-previa-390.png') });
    await pagina.click('#ct-asignar-guardar'); await cerrado('ct-asignar-dialogo');
    const lunBeto = await diaApi(E.Beto, W), martesBeto = await diaApi(E.Beto, dia(W, 1)), sabCaro = await diaApi(E.Caro, dia(W, 5));
    assert.deepEqual([lunBeto.estado, lunBeto.origen, martesBeto.entrada, sabCaro.estado], ['descanso', 'habitual', '09:00', 'descanso']);
  });

  await t('D3. «Solo los días marcados» sí cambia un descanso: avisa quién descansa ese día; cambiar algo vuelve a pedir la vista previa', async () => {
    await pagina.click('#ct-asignar'); await pagina.waitForSelector('#ct-asignar-dialogo[open]', ESPERA);
    await elegir(E.Beto); await marcarSolo([0]); await pagina.click('[name=ct-asignar-modo][value=marcados]'); await horas('10:00', '18:00');
    assert.match(await resumen(), new RegExp(`Incluye a 1 persona que normalmente descansa ese día: Beto Prueba \\(lun ${Number(W.slice(-2))}\\)`));
    await pagina.click('#ct-asignar-guardar');
    assert.equal(await pagina.$eval('#ct-asignar-confirmar', (e) => e.textContent), 'Esto cambiará el horario de 1 persona, incluyendo 1 que normalmente descansa ese día. ¿Continuar?');
    await horas('10:00', '19:00');
    assert.deepEqual(await pagina.$eval('#ct-asignar-guardar', (b) => [b.textContent, document.getElementById('ct-asignar-confirmar').classList.contains('oculto')]), ['Revisar y guardar', true]);
    await pagina.click('#ct-asignar-guardar'); await pagina.click('#ct-asignar-guardar'); await cerrado('ct-asignar-dialogo');
    assert.deepEqual([(await diaApi(E.Beto, W)).estado, (await diaApi(E.Beto, W)).salida], ['turno', '19:00']);
    await pagina.waitForSelector(celda(E.Beto, W) + '.contradice', ESPERA);
    assert.deepEqual(await pagina.$eval(celda(E.Beto, W), (b) => [getComputedStyle(b).backgroundColor, getComputedStyle(b).borderTopWidth]),
      ['rgb(255, 247, 237)', '2px'], 'el cambio va en naranja y, si contradice la base, con borde');
    assert.equal(await pagina.$eval(celda(E.Beto, W), (b) => b.title), '10:00 a 19:00 · Cambio solo para este día. Horario base: Descanso');
    assert.match(await pagina.$eval(celda(E.Beto, W), (b) => b.textContent), /Base: desc\./);
  });

  await t('D4. el diagnóstico de la semana: apagado, sin botón; encendido, «Restaurar» con confirmación y el día vuelve a su base', async () => {
    await pagina.waitForSelector('#ct-diagnostico .ct-diag-empleado', ESPERA);
    assert.match(await pagina.$eval('#ct-diagnostico', (e) => e.textContent), /1 día de 1 persona.*su horario base dice que descansa; el cambio lo puso a trabajar de 10:00 a 19:00/s);
    assert.equal(await pagina.$$eval('#ct-diagnostico button', (bs) => bs.length), 0);
    assert.match(await pagina.$eval('#ct-diagnostico .ct-apagado', (e) => e.textContent), /lo enciende el dueño/);
    await (await pagina.$('#ct-diagnostico')).screenshot({ path: resolve(capturas, 'diagnostico-apagado-390.png') });
    await bandera('true'); await pagina.click('#ct-recargar'); await pagina.waitForNetworkIdle();
    await pagina.waitForFunction(() => [...document.querySelectorAll('#ct-diagnostico button')].some((b) => b.textContent === 'Restaurar horario base de Beto Prueba'), ESPERA);
    assert.ok(await pagina.$$eval('#ct-diagnostico button', (bs) => bs.every((b) => b.getBoundingClientRect().height >= 44)));
    await pagina.$$eval('#ct-diagnostico button', (bs) => bs.find((b) => b.textContent === 'Restaurar horario base de Beto Prueba').click());
    await pagina.waitForSelector('#ct-restaurar-dialogo[open]', ESPERA);
    assert.match(await pagina.$eval('#ct-restaurar-lista', (e) => e.textContent), /Beto Prueba · lun \d+: de «10:00 a 19:00» a «Descanso»/);
    assert.equal(await pagina.$eval('#ct-restaurar-guardar', (b) => b.textContent), 'Sí, restaurar 1 día');
    await pagina.screenshot({ path: resolve(capturas, 'restaurar-390.png') });
    await pagina.click('#ct-restaurar-guardar'); await cerrado('ct-restaurar-dialogo');
    await pagina.waitForFunction(() => /no hay cambios que contradigan/.test(document.getElementById('ct-diagnostico').textContent), ESPERA);
    assert.deepEqual([(await diaApi(E.Beto, W)).estado, (await diaApi(E.Beto, W)).origen], ['descanso', 'habitual']);
  });

  await t('D5. «Cambiar horario base» abre el horario base de la persona (el mismo de Empleados)', async () => {
    await pagina.click('#ct-base'); await pagina.waitForSelector('#ct-base-dialogo[open]', ESPERA);
    await pagina.select('#ct-base-empleado', E.Caro.id); await pagina.click('#ct-base-abrir');
    await pagina.waitForSelector('#dlg-jornada[open]', ESPERA);
    await pagina.waitForFunction(() => !document.getElementById('jor-guardar').disabled, ESPERA);
    assert.equal(await pagina.$eval('#jor-titulo', (e) => e.textContent), 'Horario base de Caro Prueba (#3)');
    await pagina.click('#jor-cancelar'); await cerrado('dlg-jornada');
  });

  await t('D6. la semana pasada enseña el diagnóstico con sus cuentas; a 390 px no se sale de la pantalla; sin errores', async () => {
    // Una contradicción nueva en la semana pasada (escrita como la dejaba la pantalla vieja).
    const op = randomUUID(), fecha = dia(PASADA, 0);
    await pool.query(`INSERT INTO xecador_calendario_operaciones (negocio_id, clave, firma, origen, motivo, creado_por) VALUES ($1, $2, $3, 'asignar', 'Planeación semanal', $4)`, [N, op, 'c'.repeat(64), ADMIN]);
    const base = (await uno(`SELECT max(id) AS id FROM xecador_turnos_calendario WHERE negocio_id = $1 AND empleado_id = $2 AND fecha = $3`, [N, E.Beto.id, fecha])).id;
    await pool.query(`INSERT INTO xecador_turnos_calendario (negocio_id, empleado_id, fecha, operacion_id, base, accion, tipo, entrada, salida) VALUES ($1, $2, $3, $4, $5, 'turno', 'diurna', '08:00', '16:00')`, [N, E.Beto.id, fecha, op, base]);
    await irA(PASADA);
    await pagina.waitForSelector('#ct-diagnostico .ct-diag-empleado', ESPERA);
    assert.match(await pagina.$eval('#ct-diagnostico .ct-cuentas', (e) => e.textContent), /^Faltas 2 → 1 · Descansos trabajados 0 → 0 · Domingos trabajados 2 → 2$/);
    assert.match(await pagina.$eval('#ct-diagnostico', (e) => e.textContent), /La semana ya se cerró/);
    assert.match(await pagina.$eval('#ct-diagnostico', (e) => e.textContent), /No vino: hoy cuenta como falta; con su horario base, no\./);
    assert.equal(await pagina.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    // El radio del modo de descanso, junto a su texto (no estirado a lo ancho).
    await pagina.click('#ct-hoy'); await pagina.waitForNetworkIdle(); await pagina.click('#ct-asignar'); await pagina.waitForSelector('#ct-asignar-dialogo[open]', ESPERA);
    assert.equal(await pagina.$eval('[name=ct-asignar-modo]:checked', (r) => r.value), 'respetar', 'al volver a abrir, cada quien conserva su descanso');
    assert.ok(await pagina.$$eval('.ct-modo input[type=radio]', (rs) => rs.every((r) => r.getBoundingClientRect().width <= 24)));
    await pagina.click('[data-ct-cerrar="ct-asignar-dialogo"]'); await cerrado('ct-asignar-dialogo');
    await irA(PASADA); await pagina.waitForSelector('#ct-diagnostico .ct-diag-empleado', ESPERA);
    await pagina.waitForFunction(() => document.getElementById('aviso').classList.contains('oculto'), { timeout: 20000 });
    await (await pagina.$('#turnos .bloque')).screenshot({ path: resolve(capturas, 'horario-semana-pasada-390.png') });
    assert.deepEqual(errores, []);
  });

  await navegador.close();
}

if (servidor) servidor.detener();
await pool.end();
console.log(`\n${pasadas} pasadas, ${fallidas} fallidas de ${pasadas + fallidas}`);
if (fallidas) { console.log('\nFallos:'); fallos.forEach((f) => console.log(' - ' + f)); }
process.exit(fallidas ? 1 : 0);
