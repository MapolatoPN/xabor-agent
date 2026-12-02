// Fase 6 del rediseño de Personal (30-nov-2026): prenómina en tabla, con pasos,
// detalle por concepto, «Por confirmar» y descargas para pagar.
// Solo PostgreSQL local desechable (test_*). Nombres genéricos de prueba; ninguna persona real.
//   SOLO_MODELO=1  corre solo las pruebas del cálculo (sin base ni navegador).
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import AdmZip from 'adm-zip';
import { calcularPrenomina, ajustesNomina, confirmacionesNomina, csvPrenomina, xlsxPrenomina, htmlRecibos, textoSemana, diaYFecha, mxn } from '../src/services/prenominaPersonalModelo.js';
import { horasDeLaSemana, jornadaDelDia, nombreDescansoObligatorio, descansoObligatorio, sumarDias, msLocal, limitesExtra } from '../src/services/horasChecador.js';
import { horarioDeLaSemana, medidaDelHorario } from '../panel/personal-tarifa.js';

let pasadas = 0, fallidas = 0;
const t = async (nombre, fn) => { try { await fn(); pasadas++; console.log('OK ' + nombre); } catch (e) { fallidas++; console.error('FALLO ' + nombre + ' ' + e.stack); } };

// ── Datos del cálculo: la función real de horas con turnos armados a mano ───
const L = '2026-11-23';                                   // la semana del criterio de aceptación
const lunASab = [1, 2, 3, 4, 5, 6].map((dia) => ({ dia, entrada: '08:00', salida: '16:00' }));
const J = [{ id: 1, vigente_desde: '2026-01-01', tipo: 'diurna', dias: lunASab }];
const tr = (fecha, de, a) => ({ inicio: msLocal(fecha, de), entrada: msLocal(fecha, de), salida: msLocal(fecha, a), descansos: [], eventos: [], notas: new Set() });
function emp(id, { lunes = L, trabaja = [0, 1, 2, 3, 4, 5], extra = [], calendario = [], ausencias = [], ajustes = [], jornadas = J } = {}) {
 const turnos = [...trabaja.map((i) => tr(sumarDias(lunes, i), '08:00', '16:00')), ...extra];
 return { id, numero: 1, nombre: 'Prueba ' + id, sucursal: 'Sucursal de prueba', aceptacion: { estado: 'sin_respuesta' },
  ...horasDeLaSemana({ lunes, ahora: sumarDias(lunes, 8) + 'T18:00:00Z', jornadas, calendario, ausencias, ajustes, fechaIngreso: '2026-01-01', turnos }) };
}
// Igual que el servidor: el horario base (sin el calendario) da los días laborables y el turno de cada fecha.
function baseDe(jornadas, lunes) {
 const turno = {};
 for (let i = 0; i < 7; i++) { const f = sumarDias(lunes, i), { jornada, dia } = jornadaDelDia(jornadas, f); if (jornada) turno[f] = !!dia; }
 return { laborables: medidaDelHorario(horarioDeLaSemana(jornadas, lunes)).dias, turno };
}
function calc(e, { lunes = L, jornadas = J, sueldo = { semanal_centavos: 250000, hora_centavos: 5000 }, ajustes = [], revisados = [], confirmaciones = [], solicitudes = [], sinBase = false } = {}) {
 const reporte = { semana: { lunes, domingo: sumarDias(lunes, 6) }, empleados: [e], solicitudes_pendientes: solicitudes };
 const bases = sinBase ? new Map() : new Map([[e.id, baseDe(jornadas, lunes)]]);
 return calcularPrenomina(reporte, sueldo ? [{ id: 1, empleado_id: e.id, ...sueldo }] : [], { ajustes, revisados, confirmaciones, bases }).empleados[0];
}
const linea = (e, re) => e.lineas.find((l) => re.test(l.texto));
const SALARIO_DIA = 41667;                                 // $2,500 ÷ 6 días, al centavo, la mitad hacia arriba

try {
 await t('1. una falta normal descuenta un salario del día y dice qué día fue', () => {
  const e = calc(emp('a', { trabaja: [0, 2, 3, 4, 5] }));
  assert.equal(e.salario_dia_centavos, SALARIO_DIA); assert.equal(e.dias_laborables, 6); assert.equal(e.dias_trabajados, 5);
  assert.equal(e.faltas, 1); assert.equal(e.faltas_centavos, SALARIO_DIA); assert.equal(e.total_centavos, 250000 - SALARIO_DIA);
  const l = linea(e, /^Falta: martes 24/); assert(l, JSON.stringify(e.lineas)); assert.equal(l.texto, 'Falta: martes 24 — no checó');
  assert.equal(l.centavos, -SALARIO_DIA); assert.equal(l.fecha, '2026-11-24'); assert.match(l.detalle, /\$416\.67/);
  assert.deepEqual(e.bloqueos, []);
 });
 await t('2. un descanso base nunca es falta; si el calendario lo puso a trabajar, queda «Por confirmar» y no se descuenta solo', () => {
  let e = calc(emp('a'));
  assert.equal(e.faltas, 0); assert.equal(e.faltas_por_confirmar, 0); assert(!e.lineas.some((l) => l.tipo === 'falta')); assert.equal(e.total_centavos, 250000);
  const calendario = [{ fecha: '2026-11-29', accion: 'turno', tipo: 'diurna', entrada: '10:00', salida: '14:00' }];
  e = calc(emp('a', { calendario }));
  assert.equal(e.faltas, 0); assert.equal(e.faltas_por_confirmar, 1); assert.equal(e.faltas_centavos, 0); assert.equal(e.total_centavos, 250000);
  const l = linea(e, /domingo 29/); assert.equal(l.texto, 'Falta por confirmar: domingo 29'); assert.deepEqual(l.confirmar, { tipo: 'falta', fecha: '2026-11-29' }); assert.equal(l.decision, null);
  assert(e.bloqueos.includes('Decide si se descuenta la falta del domingo 29'), JSON.stringify(e.bloqueos));
  e = calc(emp('a', { calendario }), { confirmaciones: [{ empleado_id: 'a', tipo: 'falta', fecha: '2026-11-29', aplicar: false }] });
  assert.equal(e.faltas, 0); assert.deepEqual(e.bloqueos, []); assert.equal(e.total_centavos, 250000); assert.match(linea(e, /domingo 29/).detalle, /No se descuenta/);
  e = calc(emp('a', { calendario }), { confirmaciones: [{ empleado_id: 'a', tipo: 'falta', fecha: '2026-11-29', aplicar: true }] });
  assert.equal(e.faltas, 1); assert.equal(e.total_centavos, 250000 - SALARIO_DIA);
 });
 await t('3. un permiso o vacaciones aprobados no se descuentan; una solicitud sin resolver deja la falta «Por confirmar»', () => {
  const permiso = { id: 7, categoria: 'permiso', motivo: 'Trámite', desde: '2026-11-25', hasta: '2026-11-25', version: 1, dias: ['2026-11-25'] };
  let e = calc(emp('a', { trabaja: [0, 1, 3, 4, 5], ausencias: [permiso] }));
  assert.equal(e.faltas, 0); assert.equal(e.faltas_centavos, 0); assert.equal(e.total_centavos, 250000);
  const l = linea(e, /^Permiso aprobado/); assert.equal(l.texto, 'Permiso aprobado: miércoles 25'); assert.equal(l.centavos, 0); assert.equal(l.tipo, 'info');
  const vacaciones = { id: 8, categoria: 'vacaciones', motivo: 'Vacaciones', desde: '2026-11-26', hasta: '2026-11-27', version: 1, dias: ['2026-11-26', '2026-11-27'] };
  e = calc(emp('a', { trabaja: [0, 1, 2, 5], ausencias: [vacaciones] }));
  assert.equal(e.faltas, 0); assert.equal(e.total_centavos, 250000); assert.equal(linea(e, /^Vacaciones/).texto, 'Vacaciones: jueves 26, viernes 27'); assert.match(linea(e, /^Vacaciones/).detalle, /prima vacacional/);
  e = calc(emp('a', { trabaja: [0, 2, 3, 4, 5] }), { solicitudes: [{ id: 9, empleado_id: 'a', estado: 'pendiente', dias: ['2026-11-24'] }] });
  assert.equal(e.faltas, 0); assert.equal(e.faltas_por_confirmar, 1); assert.equal(e.total_centavos, 250000); assert.match(linea(e, /martes 24/).detalle, /solicitud de ausencia sin resolver/);
 });
 await t('4. domingo trabajado: prima del 25 %; descanso trabajado: doble; sus extras no se pagan dos veces', () => {
  const ajustes = [{ fecha: L, tipo: 'extra', minutos: 60 }, { fecha: '2026-11-29', tipo: 'extra', minutos: 120 }];
  const e = calc(emp('a', { trabaja: [1, 2, 3, 4, 5], extra: [tr(L, '08:00', '17:00'), tr('2026-11-29', '10:00', '14:00')], ajustes }));
  assert.equal(e.prima_dominical_centavos, 10417, '25 % de $416.67 = $104.1675 → $104.17');
  assert.equal(e.descanso_festivo_centavos, 2 * SALARIO_DIA);
  assert.equal(e.extras_minutos, 60, 'las 2 h autorizadas del domingo ya van en el pago doble'); assert.equal(e.extras_dobles_centavos, 10000);
  assert.equal(e.total_centavos, 250000 + 10417 + 2 * SALARIO_DIA + 10000);
  assert.equal(linea(e, /^Domingo trabajado/).texto, 'Domingo trabajado: domingo 29'); assert.match(linea(e, /^Domingo trabajado/).detalle, /25 %/);
  const d = linea(e, /^Descanso trabajado/); assert.equal(d.texto, 'Descanso trabajado: domingo 29'); assert.match(d.detalle, /2 × su salario del día/); assert.match(d.detalle, /2:00 h extra autorizadas/);
  assert(!e.lineas.some((l) => /festivo/i.test(l.texto)), 'en la semana del 23 nov no hubo festivo');
 });
 await t('5. si el calendario lo puso de descanso un día que su horario base trabaja, el pago doble queda «Por confirmar»', () => {
  const calendario = [{ fecha: '2026-11-25', accion: 'descanso' }];
  let e = calc(emp('a', { calendario }));
  assert.equal(e.descanso_festivo_centavos, 0); assert.equal(e.total_centavos, 250000);
  assert(e.bloqueos.includes('Decide si se paga doble el miércoles 25'), JSON.stringify(e.bloqueos));
  assert.deepEqual(linea(e, /miércoles 25/).confirmar, { tipo: 'descanso', fecha: '2026-11-25' });
  e = calc(emp('a', { calendario }), { confirmaciones: [{ empleado_id: 'a', tipo: 'descanso', fecha: '2026-11-25', aplicar: true }] });
  assert.equal(e.descanso_festivo_centavos, 2 * SALARIO_DIA); assert.deepEqual(e.bloqueos, []);
  e = calc(emp('a', { calendario }), { confirmaciones: [{ empleado_id: 'a', tipo: 'descanso', fecha: '2026-11-25', aplicar: false }] });
  assert.equal(e.descanso_festivo_centavos, 0); assert.match(linea(e, /miércoles 25/).detalle, /No se paga doble/);
 });
 await t('6. festivos reales del calendario oficial: se pagan doble si se trabajan; la semana del 23 nov no tiene ninguno', () => {
  const S = '2026-11-16';
  assert.equal(nombreDescansoObligatorio(S), 'Día de la Revolución');
  for (const [f, n] of [['2026-01-01', 'Año Nuevo'], ['2026-02-02', 'Día de la Constitución'], ['2026-03-16', 'Natalicio de Benito Juárez'], ['2026-05-01', 'Día del Trabajo'],
   ['2026-09-16', 'Día de la Independencia'], ['2026-12-25', 'Navidad'], ['2030-10-01', 'Transmisión del Poder Ejecutivo'], ['2026-11-20', null], ['2026-10-01', null], ['2027-11-15', 'Día de la Revolución']]) assert.equal(nombreDescansoObligatorio(f), n, f);
  for (let i = 0; i < 7; i++) { assert.equal(nombreDescansoObligatorio(sumarDias(L, i)), null, sumarDias(L, i)); assert.equal(descansoObligatorio(sumarDias(L, i)), false); }
  let e = calc(emp('a', { lunes: S }), { lunes: S });
  assert.equal(linea(e, /^Festivo trabajado/).texto, 'Festivo trabajado: lunes 16 (Día de la Revolución)'); assert.equal(e.descanso_festivo_centavos, 2 * SALARIO_DIA); assert.equal(e.total_centavos, 250000 + 2 * SALARIO_DIA);
  e = calc(emp('a', { lunes: S, trabaja: [1, 2, 3, 4, 5] }), { lunes: S });
  assert.equal(e.faltas, 0, 'el festivo no es falta'); assert.equal(e.total_centavos, 250000); assert.equal(linea(e, /^Festivo:/).texto, 'Festivo: lunes 16 (Día de la Revolución)');
  // Festivo que además era su descanso: se paga una vez.
  const marADom = [{ id: 2, vigente_desde: '2026-01-01', tipo: 'diurna', dias: [2, 3, 4, 5, 6, 7].map((dia) => ({ dia, entrada: '08:00', salida: '16:00' })) }];
  e = calc(emp('a', { lunes: S, trabaja: [0, 1, 2, 3, 4, 5, 6], jornadas: marADom }), { lunes: S, jornadas: marADom });
  assert.equal(e.descanso_festivo_centavos, 2 * SALARIO_DIA); assert.match(linea(e, /^Festivo trabajado/).detalle, /se paga una vez/);
 });
 await t('7. horas extra: las primeras 9 h a doble y después a triple, con la explicación en el detalle', () => {
  assert.equal(limitesExtra(L).dobles, 540);
  const extra = [0, 1, 2, 3, 4, 5].map((i) => tr(sumarDias(L, i), '08:00', '18:00'));
  const ajustes = [0, 1, 2, 3, 4, 5].map((i) => ({ fecha: sumarDias(L, i), tipo: 'extra', minutos: 120 }));
  const e = calc(emp('a', { trabaja: [], extra, ajustes }));
  assert.equal(e.extras_minutos, 720); assert.equal(e.extras_dobles_minutos, 540); assert.equal(e.extras_triples_minutos, 180);
  assert.equal(e.extras_dobles_centavos, 90000); assert.equal(e.extras_triples_centavos, 45000); assert.equal(e.total_centavos, 385000);
  const l = linea(e, /^Horas extra/); assert.equal(l.texto, 'Horas extra: 12:00 h'); assert.equal(l.centavos, 135000);
  assert.match(l.detalle, /^Las primeras 9 h a doble, después a triple \(9:00 h a doble y 3:00 h a triple\)/); assert.match(l.detalle, /\$50\.00\/h, acordada/);
 });
 await t('8. total a pagar = sueldo − faltas + extras + primas + bonos − descuentos, y las columnas de siempre siguen sumando', () => {
  const ajustes = ajustesNomina([{ empleado_id: 'a', tipo: 'bono', importe: '200', motivo: 'Bono de puntualidad' },
   { empleado_id: 'a', tipo: 'descuento', concepto: 'prestamo', importe: '100', motivo: 'Préstamo, pago 1 de 4', autorizado: true }], ['a']);
  // Falta el martes y se queda una hora más el lunes (autorizada).
  const e2 = calc(emp('a', { trabaja: [0, 2, 3, 4, 5], extra: [tr(L, '16:00', '17:00')], ajustes: [{ fecha: L, tipo: 'extra', minutos: 60 }] }), { ajustes });
  assert.equal(e2.faltas, 1); assert.equal(e2.extras_dobles_centavos, 10000); assert.equal(e2.bonos_capturados_centavos, 20000); assert.equal(e2.descuentos_capturados_centavos, 10000);
  assert.equal(e2.total_centavos, 250000 - SALARIO_DIA + 10000 + 20000 - 10000);
  assert.equal(e2.adicionales_centavos, 20000); assert.equal(e2.descuentos_centavos, 10000 + SALARIO_DIA);
  assert.equal(e2.base_centavos + e2.extras_dobles_centavos + e2.extras_triples_centavos + e2.adicionales_centavos - e2.descuentos_centavos, e2.total_centavos);
  assert.equal(linea(e2, /^Préstamo/).texto, 'Préstamo: Préstamo, pago 1 de 4'); assert.equal(linea(e2, /^Préstamo/).centavos, -10000); assert.equal(linea(e2, /^Bono:/).centavos, 20000);
 });
 await t('9. faltar toda la semana descuenta exactamente el sueldo, nunca más', () => {
  const e = calc(emp('a', { trabaja: [] }));
  assert.equal(e.faltas, 6); assert.equal(e.faltas_centavos, 250000); assert.equal(e.total_centavos, 0);
  assert.equal(e.lineas.filter((l) => l.tipo === 'falta').reduce((n, l) => n + l.centavos, 0), -250000); assert(!e.bloqueos.some((b) => b.includes('superan')));
  assert(e.lineas.filter((l) => l.tipo === 'falta').every((l) => l.centavos < 0));
 });
 await t('10. el catálogo de bonos y descuentos: Bono, Préstamo, Adelanto, Uniforme y Otro', () => {
  const ids = ['a'];
  assert.throws(() => ajustesNomina([{ empleado_id: 'a', tipo: 'bono', concepto: 'prestamo', importe: '1', motivo: 'x' }], ids), (e) => e.codigo === 'AJUSTES_INVALIDOS');
  assert.throws(() => ajustesNomina([{ empleado_id: 'a', tipo: 'descuento', concepto: 'uniforme', importe: '1', motivo: 'x' }], ids), (e) => e.codigo === 'DESCUENTO_SIN_AUTORIZACION');
  assert.throws(() => ajustesNomina([{ empleado_id: 'b', tipo: 'bono', importe: '1', motivo: 'x' }], ids), (e) => e.codigo === 'AJUSTES_INVALIDOS');
  assert.throws(() => ajustesNomina([{ empleado_id: 'a', tipo: 'prima_dominical', importe: '1', motivo: 'x' }], ids), (e) => e.codigo === 'AJUSTES_INVALIDOS');
  const r = ajustesNomina([{ empleado_id: 'a', tipo: 'bono', importe: '1', motivo: 'x' }, { empleado_id: 'a', tipo: 'descuento', importe: '1', motivo: 'y', autorizado: true },
   { empleado_id: 'a', tipo: 'bono', concepto: 'otro', importe: '1', motivo: 'z' }, { empleado_id: 'a', tipo: 'descuento', concepto: 'adelanto', importe: '1', motivo: 'w', autorizado: true }], ids);
  assert.deepEqual(r.map((a) => [a.tipo, a.concepto]), [['bono', 'bono'], ['descuento', 'otro'], ['bono', 'otro'], ['descuento', 'adelanto']]);
 });
 await t('11. lo que se decide de «Por confirmar» se valida (una decisión por persona, tipo y día)', () => {
  const ok = { empleado_id: 'a', tipo: 'falta', fecha: '2026-11-29', aplicar: false };
  assert.deepEqual(confirmacionesNomina([ok], ['a']), [ok]); assert.deepEqual(confirmacionesNomina(undefined, ['a']), []);
  for (const mal of [[ok, ok], [{ ...ok, tipo: 'bono' }], [{ ...ok, fecha: '29/11/2026' }], [{ ...ok, aplicar: 'no' }], [{ ...ok, empleado_id: 'b' }], 'x'])
   assert.throws(() => confirmacionesNomina(mal, ['a']), (e) => e.codigo === 'CONFIRMACIONES_INVALIDAS', JSON.stringify(mal));
 });
 await t('12. sin horario base no hay salario del día: una falta lo pide en vez de inventarlo', () => {
  const e = calc(emp('a', { trabaja: [0, 2, 3, 4, 5] }), { sinBase: true });
  assert.equal(e.salario_dia_centavos, null); assert.equal(e.faltas_centavos, 0); assert(e.bloqueos.some((b) => b.includes('horario base')), JSON.stringify(e.bloqueos));
  const s = calc(emp('a'), { sueldo: null }); assert(s.bloqueos.includes('Falta el sueldo semanal')); assert.equal(s.total_centavos, 0);
 });
 await t('13. textos: semana, día y pesos', () => {
  assert.equal(textoSemana('2026-11-23', '2026-11-29'), '23 – 29 nov 2026'); assert.equal(textoSemana('2026-11-30', '2026-12-06'), '30 nov – 6 dic 2026');
  assert.equal(textoSemana('2026-12-28', '2027-01-03'), '28 dic 2026 – 3 ene 2027');
  assert.equal(diaYFecha('2026-11-25'), 'miércoles 25'); assert.equal(diaYFecha('2026-11-29'), 'domingo 29');
  assert.equal(mxn(250000), '$2,500.00'); assert.equal(mxn(-41667), '−$416.67'); assert.equal(mxn(5), '$0.05'); assert.equal(mxn(123456789), '$1,234,567.89');
 });
 await t('14. el CSV conserva sus columnas y su orden; las nuevas van al final; una versión vieja se sigue descargando', () => {
  const e = calc(emp('a', { trabaja: [0, 2, 3, 4, 5] }));
  const r = { id: 3, semana: { lunes: L, domingo: '2026-11-29' }, empleados: [e], total_centavos: e.total_centavos, motivo: 'Revisión' };
  const texto = csvPrenomina(r, 'Preparada'); assert.equal(texto.charCodeAt(0), 0xfeff, 'con BOM para Excel');
  const filas = texto.slice(1).split('\r\n');
  const cab = filas[4].split(',');
  assert.deepEqual(cab.slice(0, 9), ['Núm.', 'Empleado', 'Base semanal MXN', 'Extra doble MXN', 'Extra triple MXN', 'Adicionales MXN', 'Descuentos autorizados MXN', 'Total propuesto MXN', 'Notas de revisión']);
  assert.deepEqual(cab.slice(9, 17), ['Días trabajados', 'Faltas descontadas', 'Faltas descontadas MXN', 'Horas extra', 'Prima dominical MXN', 'Descanso o festivo trabajado MXN', 'Bonos capturados MXN', 'Descuentos capturados MXN']);
  // Las de incapacidad (1-dic-2026) van después de las de la Fase 6.
  assert.deepEqual(cab.slice(17), ['Días de incapacidad', 'Incapacidad MXN']);
  assert.match(filas[5], /,2083\.33,/); assert.match(filas[5], /,416\.67,/);
  const vieja = { id: 1, semana: r.semana, motivo: 'x', total_centavos: 280000, empleados: [{ numero: 1, nombre: 'Prueba', base_centavos: 250000, extras_dobles_centavos: 30000, extras_triples_centavos: 0, adicionales_centavos: 0, descuentos_centavos: 0, total_centavos: 280000, alertas: ['Revisar'] }] };
  const v = csvPrenomina(vieja, 'Histórica'); assert.match(v, /,2800\.00,Revisar,/);
 });
 await t('15. Excel y recibos: una fila y una hoja por persona, todo escapado, con la nota de alcance pequeña', async () => {
  const XSS = '<img src=x onerror="window.__xss=1">';
  const e = { ...calc(emp('a', { trabaja: [0, 2, 3, 4, 5] })), nombre: 'Prueba ' + XSS, sucursal: '<b>Sucursal</b>' };
  const r = { id: 4, semana: { lunes: L, domingo: '2026-11-29' }, empleados: [e, { ...e, id: 'b', numero: 2 }], total_centavos: 2 * e.total_centavos, motivo: 'Revisión' };
  const zip = new AdmZip(await xlsxPrenomina(r, 'Preparada', { negocio: 'Negocio & <prueba>' }));
  const hoja = zip.readAsText('xl/worksheets/sheet1.xml');
  assert.match(hoja, /Firma de recibido/); assert.match(hoja, /Total a pagar/); assert.match(hoja, /Prueba &lt;img src=x onerror=&quot;window.__xss=1&quot;&gt;/); assert.doesNotMatch(hoja, /<img/);
  assert.match(hoja, /Negocio &amp; &lt;prueba&gt;/); assert.match(hoja, /<v>2083\.33<\/v>/); assert.match(hoja, /no incluye impuestos ni timbrado/);
  assert.equal(zip.getEntries().length, 6);
  const html = htmlRecibos(r, 'Preparada', { negocio: 'Negocio & <prueba>' });
  assert.equal((html.match(/<section class="recibo">/g) || []).length, 2); assert.doesNotMatch(html, /<img|<b>Sucursal/); assert.match(html, /Recibí \$2,083\.33/);
  assert.match(html, /Falta: martes 24 — no checó/); assert.match(html, /Firma de recibido/); assert.match(html, /class="nota">Preparación para revisión: no incluye impuestos ni timbrado/);
 });
} catch (e) { fallidas++; console.error('FALLO inesperado ' + e.stack); }

if (process.env.SOLO_MODELO === '1') { console.log(`RESULTADO ${pasadas} pasadas, ${fallidas} fallidas`); process.exit(fallidas ? 1 : 0); }

// ── Servidor y pantalla ─────────────────────────────────────────────────────
const { default: puppeteer } = await import('puppeteer');
const { pool, actualizarModulosNegocioSuperadmin } = await import('../src/services/database.js');
const P = await import('../src/services/personalService.js');
const C = await import('../src/services/checadorService.js');
const { crearAusencia } = await import('../src/services/ausenciasPersonal.js');
const { guardarSueldo } = await import('../src/services/prenominaPersonal.js');
const { crearTokenSesion } = await import('../src/services/session.js');
const { arrancarServidor } = await import('./lib-servidor.mjs');
const db = new URL(process.env.DATABASE_URL || 'postgresql://x@nadie/no');
if (!['localhost', '127.0.0.1', '::1'].includes(db.hostname) || !db.pathname.startsWith('/test_')) throw Error('Requiere base local test_*');
let server, browser;
const W = L;
const nid = randomUUID(), uid = randomUUID(), staff = randomUUID(), sup = randomUUID(), suc = randomUUID(), slug = 'tabla-' + randomUUID().slice(0, 8);
try {
 await pool.query('INSERT INTO negocios(id,nombre,slug) VALUES($1,$2,$2)', [nid, slug]);
 for (const [id, nombre] of [[uid, 'Administradora'], [staff, 'Operador'], [sup, 'Superadmin']]) await pool.query("INSERT INTO usuarios(id,negocio_id,nombre,email,password_hash) VALUES($1,$2,$3,$4,'x')", [id, nid, nombre, slug + id + '@test.local']);
 await pool.query("INSERT INTO usuario_negocios(usuario_id,negocio_id,rol) VALUES($1,$3,'admin'),($2,$3,'staff')", [uid, staff, nid]);
 await pool.query('INSERT INTO administradores_plataforma(usuario_id,activo) VALUES($1,true)', [sup]);
 await actualizarModulosNegocioSuperadmin(nid, { personal: 'activo' }, sup);
 await pool.query("INSERT INTO sucursales(id,negocio_id,nombre) VALUES($1,$2,'Sucursal Centro')", [suc, nid]);
 const disp = await C.crearDispositivo(nid, { nombre: 'Tablet Centro', sucursal_id: suc }, { actorId: uid });
 const XSS = '<img src=x onerror="window.__xss=1">';
 const alta = (numero, nombre) => P.crearEmpleado(nid, { numero, nombre, sucursal_id: suc, fecha_ingreso: '2026-01-01' }, { actorId: uid });
 const ana = await alta(1, 'Ana Prueba'), beto = await alta(2, 'Beto ' + XSS), carla = await alta(3, 'Carla Prueba');
 for (const e of [ana, carla]) await P.asignarJornada(nid, e.id, { vigente_desde: '2026-01-01', tipo: 'diurna', dias: lunASab }, { actorId: uid });
 await P.asignarJornada(nid, beto.id, { vigente_desde: '2026-01-01', tipo: 'diurna', dias: [1, 2, 3, 4, 5].map((dia) => ({ dia, entrada: '09:00', salida: '17:00' })) }, { actorId: uid });
 for (const [e, semanal] of [[ana, '2500.00'], [carla, '3000.00']]) await guardarSueldo(nid, { empleado_id: e.id, clave: randomUUID(), base: null, semana_desde: '2026-11-02', semanal, motivo: 'Sueldo acordado al ingresar' }, { actorId: uid });
 const checar = (e, fecha, de, a) => pool.query(`INSERT INTO xecador_checadas(negocio_id,empleado_id,sucursal_id,dispositivo_id,tipo,hora_oficial,clave,foto,revision)
  VALUES($1,$2,$3,$4,'entrada',$5,$7,'no_requerida','{}'),($1,$2,$3,$4,'salida',$6,$8,'no_requerida','{}')`, [nid, e.id, suc, disp.dispositivo.id, `${fecha}T${de}:00-06:00`, `${fecha}T${a}:00-06:00`, randomUUID(), randomUUID()]);
 // Ana: falta el miércoles 25, el lunes se queda una hora más (autorizada) y trabaja el domingo, su descanso.
 await checar(ana, W, '08:00', '17:00'); for (const i of [1, 3, 4, 5]) await checar(ana, sumarDias(W, i), '08:00', '16:00'); await checar(ana, '2026-11-29', '10:00', '14:00');
 // Carla: permiso aprobado el martes 24.
 for (const i of [0, 2, 3, 4, 5]) await checar(carla, sumarDias(W, i), '08:00', '16:00');
 await crearAusencia(nid, { clave: randomUUID(), empleado_id: carla.id, categoria: 'permiso', desde: '2026-11-24', hasta: '2026-11-24', motivo: 'Permiso por trámite', aprobar: true }, { actorId: uid });
 // Beto: va de lunes a viernes; el calendario lo puso a trabajar el sábado 28 (su descanso) y no vino.
 for (const i of [0, 1, 2, 3, 4]) await checar(beto, sumarDias(W, i), '09:00', '17:00');
 const op = randomUUID();
 await pool.query("INSERT INTO xecador_calendario_operaciones(negocio_id,clave,firma,origen,motivo,creado_por) VALUES($1,$2,$3,'dia','Turno extra de prueba',$4)", [nid, op, createHash('sha256').update(op).digest('hex'), uid]);
 await pool.query("INSERT INTO xecador_turnos_calendario(negocio_id,empleado_id,fecha,operacion_id,base,accion,tipo,entrada,salida) VALUES($1,$2,'2026-11-28',$3,NULL,'turno','diurna','09:00','13:00')", [nid, beto.id, op]);

 server = await arrancarServidor({ PORT: '4799' }, { timeoutMs: 30000 });
 const cookie = (id) => 'xabor_sesion=' + encodeURIComponent(crearTokenSesion({ usuarioId: id, negocioId: nid, rol: id === staff ? 'staff' : 'admin' }));
 const api = async (path, body, actor = uid) => {
  const r = await fetch(server.base + path, { method: body ? 'POST' : 'GET', headers: { Cookie: cookie(actor), 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const buf = Buffer.from(await r.arrayBuffer()), texto = buf.toString('utf8'); let datos; try { datos = JSON.parse(texto); } catch { datos = texto; }
  return { status: r.status, datos, texto, buf, tipo: r.headers.get('content-type') };
 };
 for (const [fecha, minutos] of [[W, 60], ['2026-11-29', 120]]) {
  const r = await api('/api/personal/checador/ajustes-dia', { empleado_id: ana.id, fecha, tipo: 'extra', minutos, base: null, motivo: 'Extra autorizada de prueba' }); assert.equal(r.status, 201, r.texto);
 }
 const vista = (extra = {}) => api('/api/personal/prenomina/vista', { semana: W, ...extra });
 const de = (v, e) => v.empleados.find((x) => x.id === e.id);
 // Ana faltó el miércoles 25 y trabajó el domingo 29, su descanso: desde el 2-dic-2026 la
 // prenómina pregunta «¿Cambió su día de descanso?». «No lo cambió» = los dos como siempre.
 const CAMBIO_ANA = (si) => [{ empleado_id: ana.id, tipo: 'falta', fecha: '2026-11-25', aplicar: !si }, { empleado_id: ana.id, tipo: 'descanso', fecha: '2026-11-29', aplicar: !si }];

 await t('16. la vista trae el estado real de los pasos: cierre, pendientes, aceptación y quién no tiene sueldo', async () => {
  const r = await vista(); assert.equal(r.status, 200, r.texto); const v = r.datos;
  assert.equal(v.terminada, true); assert.equal(v.cierre.estado, 'abierta'); assert.deepEqual(v.cierre.bloqueos, []); assert.equal(v.cierre.sin_respuesta, 3);
  assert.deepEqual(v.aceptacion, { confirmaron: 0, total: 3 }); assert.equal(v.sin_sueldo, 1);
  const a0 = de(v, ana);
  assert.deepEqual(a0.cambios_descanso, [{ falta: '2026-11-25', descanso: '2026-11-29', respuesta: null }]);
  assert.equal(a0.faltas, 0); assert.equal(a0.faltas_por_confirmar, 1); assert.equal(a0.descanso_festivo_centavos, 0);
  assert(a0.bloqueos.includes('¿Cambió su día de descanso? Faltó el miércoles 25 y trabajó su descanso del domingo 29'), JSON.stringify(a0.bloqueos));
  const a = de((await vista({ confirmaciones: CAMBIO_ANA(false) })).datos, ana);
  assert.equal(a.cambios_descanso[0].respuesta, 'no'); assert.deepEqual(a.bloqueos, []);
  assert.equal(a.faltas, 1); assert.equal(a.prima_dominical_centavos, 10417); assert.equal(a.descanso_festivo_centavos, 2 * SALARIO_DIA); assert.equal(a.extras_minutos, 60);
  assert.equal(a.hora_origen, 'automatica'); assert.equal(a.extras_dobles_centavos, 10416); assert.equal(a.total_centavos, 312500);
  const c = de(v, carla); assert.equal(c.faltas, 0); assert.equal(c.total_centavos, 300000); assert(c.lineas.some((l) => l.texto === 'Permiso aprobado: martes 24'));
  const b = de(v, beto); assert.equal(b.faltas_por_confirmar, 1, 'el horario base del servidor no mezcla el calendario'); assert(b.bloqueos.includes('Falta el sueldo semanal'));
  assert(b.bloqueos.includes('Decide si se descuenta la falta del sábado 28'), JSON.stringify(b.bloqueos));
  assert(!v.empleados.some((e) => e.lineas.some((l) => /festivo/i.test(l.texto))), 'semana del 23 nov: ningún «festivo trabajado»');
  assert.equal((await vista({ confirmaciones: [{ empleado_id: beto.id, tipo: 'falta', fecha: '2026-11-28', aplicar: 'si' }] })).datos.codigo, 'CONFIRMACIONES_INVALIDAS');
  assert.equal((await vista({ ajustes: [{ empleado_id: ana.id, tipo: 'bono', concepto: 'uniforme', importe: '1', motivo: 'x' }] })).datos.codigo, 'AJUSTES_INVALIDOS');
 });

 // ── Pantalla ──
 browser = await puppeteer.launch({ headless: true, executablePath: process.env.PUPPETEER_EXECUTABLE_PATH, args: ['--no-sandbox'] });
 const page = await browser.newPage(), errores = [];
 page.on('pageerror', (e) => errores.push(e.message));
 await page.setCookie({ name: 'xabor_sesion', value: encodeURIComponent(crearTokenSesion({ usuarioId: uid, negocioId: nid, rol: 'admin' })), url: server.base });
 const capturas = resolve('informes/personal-prenomina-tabla'); mkdirSync(capturas, { recursive: true });
 const foto = (n) => page.screenshot({ path: resolve(capturas, n + '.png'), fullPage: true });
 const abrir = async () => {
  await page.goto(server.base + '/personal.html', { waitUntil: 'networkidle0' });
  await page.waitForFunction(() => !!window.XaborPrenomina && !!window.XaborFicha && !document.querySelector('#pestanas').classList.contains('oculto'));
  await page.evaluate(() => {
   window.__descargas = [];
   window.guardarDescarga = async (r, porOmision) => {
    const b = await r.blob();
    window.__descargas.push({ nombre: /filename="([^"]+)"/.exec(r.headers.get('Content-Disposition') || '')?.[1] || porOmision, tipo: r.headers.get('Content-Type'), tamano: b.size, inicio: await b.slice(0, 4).text() });
   };
  });
  await page.click('#tab-prenomina');
  await page.evaluate((w) => window.XaborPrenomina.irASemana(w), W);
  await page.waitForFunction(() => document.querySelectorAll('#pn-filas tr').length === 3 && document.querySelector('#pn-explica').textContent !== 'Cargando…');
 };
 const paso = (n) => page.$eval(`#pn-pasos .pn-paso:nth-child(${n})`, (x) => ({ clase: x.className, texto: x.textContent }));
 const fila = (e) => `#pn-filas tr[data-empleado="${e.id}"]`;
 const celdas = (e) => page.$$eval(fila(e) + ' > *', (xs) => xs.map((x) => x.textContent.trim()));
 // Dentro del detalle, el pie fijo («Cambiar sueldo», «Revisado») puede tapar lo que está al final de la vista:
 // se centra antes de tocarlo, como haría la persona al desplazarse (puppeteer no detecta que algo lo tapa).
 const enDetalle = async (sel) => { await page.$eval(sel, (x) => x.scrollIntoView({ block: 'center' })); await page.click(sel); };
 const esperaTotal = (texto) => page.waitForFunction((x) => document.querySelector('#pn-total').textContent === x, { timeout: 10000 }, texto);
 await page.setViewport({ width: 1280, height: 1000 });

 await t('17. una tabla, no tarjetas: ceros como «—», faltas por confirmar señaladas y un solo aviso de sueldos', async () => {
  await abrir();
  assert.equal(await page.$$eval('.pn-card', (x) => x.length), 0);
  assert.deepEqual(await page.$$eval('#pn-tabla thead th', (xs) => xs.map((x) => x.textContent.trim())), ['Empleado', 'Días trabajados', 'Faltas', 'Horas extra', 'Bonos', 'Descuentos', 'Total a pagar', 'Revisión']);
  const c = await celdas(carla); assert.equal(c[0], '#3Carla Prueba'); assert.deepEqual(c.slice(1, 7), ['5', '—', '—', '—', '—', '$3,000.00']);
  const a = await celdas(ana); assert.match(a[0], /1 por decidir/); assert.equal(a[2], '—1 por confirmar');
  const b = await celdas(beto); assert.match(b[0], /1 por decidir/); assert(!/pendiente/.test(b[0]), 'la fila no dice «pendiente»: ese nombre es del paso ①'); assert.equal(b[2], '—1 por confirmar'); assert.equal(b[6], 'Falta sueldo'); assert(!b.join(' ').includes('$0.00'));
  assert.equal(await page.$eval('#pn-vacio', (x) => x.textContent), 'Te falta capturar el sueldo de 1 empleadoCapturar sueldos');
  assert.match(await page.$eval('#pn-aceptacion', (x) => x.textContent), /^0 de 3 confirmaron sus horas.*tablet al checar/);
  assert.equal(await page.$$eval('.pn-falta-sueldo, .pn-acepta', (x) => x.length), 2, 'un solo resumen de cada uno');
  assert.equal(await page.$eval('#pn-semana', (x) => x.textContent), '23 – 29 nov');
  assert.equal(await page.$eval('#pn-pie', (x) => getComputedStyle(x).position), 'sticky');
  await foto('1-antes-de-cerrar-1280');
 });
 await t('17b. «¿Cambió su día de descanso?»: una pregunta en el detalle; «Sí» deja la semana neutra y «No» paga falta y descanso como siempre', async () => {
  await page.click(fila(ana) + ' .pn-nombre'); await page.waitForFunction(() => document.querySelector('#pn-detalle').open);
  const caja = () => page.$eval('#pn-det-alertas .pn-pregunta', (x) => ({ texto: x.textContent, botones: [...x.querySelectorAll('button')].map((b) => [b.textContent, b.getAttribute('aria-pressed')]) }));
  const c0 = await caja();
  assert.match(c0.texto, /^¿Cambió su día de descanso\?Faltó el miércoles 25 nov y trabajó su descanso del domingo 29 nov\. Si lo cambió, la falta no se descuenta y el descanso no se paga doble\./);
  assert.deepEqual(c0.botones, [['Sí, lo cambió', 'false'], ['No lo cambió', 'false']]);
  assert(!(await page.$$eval('#pn-det-alertas .pn-alerta', (xs) => xs.some((x) => x.textContent.startsWith('¿Cambió')))), 'la pregunta no se repite como aviso rojo');
  assert.equal(await page.$$eval('#pn-det-lineas .pn-decide', (x) => x.length), 0, 'los dos días se deciden con la pregunta, no línea por línea');
  await foto('1b-pregunta-cambio-descanso-1280');
  // «Sí»: ni falta ni pago doble (el domingo conserva su prima) = un salario del día menos que «No».
  const si = de((await vista({ confirmaciones: CAMBIO_ANA(true) })).datos, ana);
  assert.equal(si.total_centavos, 312500 - SALARIO_DIA + (si.extras_dobles_centavos - 10416), 'un día menos, más las 2 h del domingo como extra normal');
  // Sin responder, el total ya es el de «Sí» (ni falta ni pago doble): se espera a que el botón quede elegido.
  const elegido = (texto) => page.waitForFunction((x) => [...document.querySelectorAll('#pn-det-alertas .pn-pregunta button')].some((b) => b.textContent === x && b.getAttribute('aria-pressed') === 'true'), { timeout: 10000 }, texto);
  assert.equal(await page.$eval('#pn-det-total', (x) => x.textContent), mxn(si.total_centavos), 'sin responder no se descuenta ni se paga doble');
  await page.evaluate(() => [...document.querySelectorAll('#pn-det-alertas .pn-pregunta button')].find((b) => b.textContent === 'Sí, lo cambió').click());
  await elegido('Sí, lo cambió');
  assert.equal(await page.$eval('#pn-det-total', (x) => x.textContent), mxn(si.total_centavos));
  assert.deepEqual((await caja()).botones, [['Sí, lo cambió', 'true'], ['No lo cambió', 'false']]);
  assert(await page.$$eval('#pn-det-lineas .pn-linea-que', (xs) => xs.some((x) => x.textContent === 'Cambio de descanso: no vino el miércoles 25')));
  await page.evaluate(() => [...document.querySelectorAll('#pn-det-alertas .pn-pregunta button')].find((b) => b.textContent === 'No lo cambió').click());
  await elegido('No lo cambió');
  assert.equal(await page.$eval('#pn-det-total', (x) => x.textContent), '$3,125.00');
  assert.deepEqual((await caja()).botones, [['Sí, lo cambió', 'false'], ['No lo cambió', 'true']]);
  await page.click('#pn-det-cerrar');
  const a = await celdas(ana); assert.deepEqual(a.slice(1, 7), ['6', '1', '$104.161:00 h', '$937.51', '$416.67', '$3,125.00']); assert(!/por decidir/.test(a[0]));
 });
 await t('18. los pasos se habilitan en orden: sin cerrar, nadie se puede marcar revisado ni descargar', async () => {
  assert.match((await paso(1)).clase, /hecho/); assert.match((await paso(1)).texto, /Sin pendientes/);
  assert.match((await paso(2)).clase, /activo/); assert.match((await paso(2)).texto, /Cerrar semana/);
  assert.match((await paso(3)).clase, /espera/); assert.match((await paso(4)).clase, /espera/);
  assert(await page.$$eval('#pn-filas .pn-rev', (xs) => xs.every((b) => b.disabled)));
  assert(await page.$eval('#pn-todos', (b) => b.disabled)); assert(await page.$eval('#pn-pdf', (b) => b.disabled));
  assert.match(await page.$eval('#pn-explica', (x) => x.textContent), /preliminares/);
 });
 await t('19. «Capturar sueldos» abre la captura masiva en la semana que se revisa y al guardar se recalcula', async () => {
  await page.click('#pn-vacio .btn');
  await page.waitForFunction(() => document.querySelector('#dlg-sueldos').open && !document.querySelector('#ss-guardar').disabled);
  assert.equal(await page.$eval('#ss-desde', (x) => x.value), W);
  await page.type(`#ss-filas tr[data-empleado="${beto.id}"] input`, '2000');
  await page.click('#ss-guardar');
  await page.waitForFunction(() => !document.querySelector('#dlg-sueldos').open);
  await page.waitForFunction(() => document.querySelector('#pn-vacio').textContent === '', { timeout: 10000 });
  assert.equal((await celdas(beto))[6], '$2,000.00');
 });
 await t('20. «Cerrar semana» se hace aquí mismo, informa quién no confirmó y no lo exige', async () => {
  await page.click('#pn-pasos .pn-paso:nth-child(2) .btn');
  await page.waitForFunction(() => document.querySelector('#pn-cierre').open);
  assert.match(await page.$eval('#pn-cierre-acept', (x) => x.textContent), /^0 de 3 confirmaron sus horas en la tablet\. Se cierra igual/);
  await page.click('#pn-cierre-guardar');
  await page.waitForFunction(() => !document.querySelector('#pn-cierre').open && document.querySelector('#pn-pasos .pn-paso:nth-child(2)').classList.contains('hecho'), { timeout: 10000 });
  assert.match((await paso(3)).clase, /activo/); assert.match((await paso(3)).texto, /0 de 3 revisados/);
  const v = (await vista()).datos; assert.equal(v.cierre_estado, 'cerrada');
 });
 await t('21. «Marcar todos como revisados» respeta a quien tiene algo por decidir', async () => {
  await page.click('#pn-todos');
  await page.waitForFunction(() => document.querySelectorAll('#pn-filas tr.revisado').length === 2);
  assert(!(await page.$eval(fila(beto), (x) => x.classList.contains('revisado'))));
  assert(await page.$eval(fila(beto) + ' .pn-rev', (b) => b.disabled)); assert.match((await paso(3)).texto, /2 de 3 revisados/);
  assert.match(await page.$eval('#pn-explica', (x) => x.textContent), /Decide si se descuenta la falta del sábado 28/);
 });
 await t('22. el detalle: decidir la falta por confirmar y marcar revisado ahí mismo', async () => {
  await page.click(fila(beto) + ' .pn-nombre'); await page.waitForFunction(() => document.querySelector('#pn-detalle').open);
  assert.equal(await page.$eval('#pn-det-titulo', (x) => x.textContent), 'Beto ' + XSS);
  assert(await page.$eval('#pn-det-revisado', (b) => b.disabled));
  await page.evaluate(() => [...document.querySelectorAll('#pn-det-lineas .pn-decide')].find((b) => b.textContent === 'No descontar').click());
  await page.waitForFunction(() => [...document.querySelectorAll('#pn-det-lineas .pn-linea-que')].some((x) => x.textContent === 'Falta: sábado 28') && !document.querySelector('#pn-det-revisado').disabled, { timeout: 10000 });
  assert.equal(await page.$eval('.pn-decide.elegido', (b) => b.textContent), 'No descontar');
  await page.click('#pn-det-revisado'); await page.waitForFunction(() => document.querySelector('#pn-det-revisado').getAttribute('aria-pressed') === 'true');
  await page.click('#pn-det-cerrar');
  assert.match((await paso(3)).clase, /hecho/); assert.match((await paso(4)).clase, /activo/);
 });
 await t('23. el detalle explica cada número y «+ Bono / Descuento» pide nota y acuerdo para descontar', async () => {
  await page.click(fila(ana) + ' td:nth-child(2)'); await page.waitForFunction(() => document.querySelector('#pn-detalle').open);
  const lineas = await page.$$eval('#pn-det-lineas .pn-linea', (xs) => xs.map((x) => [x.querySelector('.pn-linea-que').textContent, x.querySelector('.pn-linea-monto').textContent]));
  const m = Object.fromEntries(lineas);
  assert.equal(m['Sueldo semanal'], '$2,500.00'); assert.equal(m['Falta: miércoles 25 — no checó'], '−$416.67'); assert.equal(m['Horas extra: 1:00 h'], '+$104.16');
  assert.equal(m['Domingo trabajado: domingo 29'], '+$104.17'); assert.equal(m['Descanso trabajado: domingo 29'], '+$833.34');
  assert(!lineas.some(([x]) => /festivo/i.test(x)));
  assert.match(await page.$eval('#pn-det-lineas', (x) => x.textContent), /Las primeras 9 h a doble, después a triple/);
  assert.equal(await page.$eval('#pn-det-total', (x) => x.textContent), '$3,125.00');
  await enDetalle('#pn-aj-abrir'); await page.select('#pn-aj-concepto', 'prestamo');
  assert(!(await page.$eval('#pn-aj-acordado-l', (x) => x.classList.contains('oculto'))));
  assert.deepEqual(await page.$$eval('#pn-aj-concepto option', (xs) => xs.map((x) => x.textContent)), ['Bono', 'Préstamo', 'Adelanto', 'Uniforme', 'Otro']);
  await page.type('#pn-aj-importe', '150'); await page.type('#pn-aj-nota', 'Préstamo de prueba'); await enDetalle('#pn-aj-agregar');
  assert.match(await page.$eval('#pn-aj-error', (x) => x.textContent), /acordaste con la persona/);
  await enDetalle('#pn-aj-acordado'); assert.equal(await page.$eval('#pn-aj-error', (x) => x.textContent), '', 'el aviso se quita al corregir');
  await enDetalle('#pn-aj-agregar');
  await page.waitForFunction(() => document.querySelector('#pn-det-total').textContent === '$2,975.00', { timeout: 10000 });
  assert.equal((await page.$$eval('#pn-det-lineas .pn-linea', (xs) => xs.map((x) => [x.querySelector('.pn-linea-que').textContent, x.querySelector('.pn-linea-monto').textContent]))).find(([x]) => x.startsWith('Préstamo'))[1], '−$150.00');
  assert.equal(await page.$eval('#pn-det-revisado', (b) => b.getAttribute('aria-pressed')), 'false', 'un cambio pide revisarlo de nuevo');
  await page.click('#pn-det-revisado'); await page.waitForFunction(() => document.querySelector('#pn-det-revisado').getAttribute('aria-pressed') === 'true');
  await foto('2-detalle-1280');
 });
 await t('24. «Ver el día» lleva a ese día en Asistencia y al volver sigue todo lo capturado', async () => {
  await page.evaluate(() => [...document.querySelectorAll('#pn-det-lineas li.falta button')].find((b) => b.textContent === 'Ver el día').click());
  await page.waitForFunction(() => !document.querySelector('#checador').classList.contains('oculto') && !document.querySelector('#pn-detalle').open);
  assert.equal(await page.$eval('#ch-fecha', (x) => x.value), '2026-11-25');
  await page.click('#tab-prenomina'); await esperaTotal('$7,975.00');
  assert.equal(await page.$$eval('#pn-filas tr.revisado', (x) => x.length), 3);
 });
 await t('25. «Descargar para pagar»: PDF, Excel y CSV de la MISMA versión, sin guardar otra por cada descarga', async () => {
  await page.click('#pn-pdf'); await page.waitForFunction(() => window.__descargas.length === 1, { timeout: 60000 });
  await page.click('#pn-xlsx'); await page.waitForFunction(() => window.__descargas.length === 2, { timeout: 20000 });
  await page.click('#pn-csv'); await page.waitForFunction(() => window.__descargas.length === 3, { timeout: 20000 });
  const d = await page.evaluate(() => window.__descargas);
  const id = Number(/_v(\d+)\.pdf$/.exec(d[0].nombre)[1]);
  assert.deepEqual(d.map((x) => x.nombre), [`recibos-prenomina_${W}_v${id}.pdf`, `prenomina_${W}_v${id}.xlsx`, `prenomina_${W}_v${id}.csv`]);
  assert.equal(d[0].tipo, 'application/pdf'); assert.equal(d[0].inicio, '%PDF'); assert.match(d[1].tipo, /spreadsheetml/); assert.equal(d[1].inicio.slice(0, 2), 'PK'); assert.match(d[2].tipo, /text\/csv/);
  assert.equal(Number((await pool.query('SELECT count(*) FROM xecador_prenominas WHERE negocio_id=$1', [nid])).rows[0].count), 1);
  await page.waitForFunction(() => document.querySelector('#pn-pasos .pn-paso:nth-child(4)').classList.contains('hecho'));
  assert.match((await paso(4)).texto, new RegExp(`Versión ${id} guardada`)); assert.equal(await page.$$eval('#pn-historial .fila', (x) => x.length), 1);
  assert.match(await page.$eval('.pn-alcance', (x) => x.textContent), /no incluye impuestos \(ISR, IMSS\) ni timbrado/);
  // «Versiones guardadas» se ve como algo que se abre (flecha y cuántas hay), y al abrirlo trae sus tres descargas.
  const sum = await page.$eval('#pn-versiones summary', (s) => ({ texto: s.textContent, flecha: getComputedStyle(s, '::before').content }));
  assert.equal(sum.texto, 'Versiones guardadas (1)'); assert.notEqual(sum.flecha, 'none', 'la flecha del <details> se ve');
  // offsetHeight no sirve: Chrome le da alto al contenido de un <details> cerrado. checkVisibility() sí distingue.
  assert.deepEqual(await page.$eval('#pn-historial .fila', (f) => [f.closest('details').open, f.checkVisibility()]), [false, false], 'cerrado de inicio');
  await page.click('#pn-versiones summary');
  const v = await page.$eval('#pn-historial .fila', (f) => ({ visible: f.checkVisibility(), botones: [...f.querySelectorAll('button')].map((b) => b.textContent) }));
  assert(v.visible, 'al abrirlo se ve la versión'); assert.deepEqual(v.botones, ['PDF', 'Excel', 'CSV']);
  await foto('3-descargado-1280');
 });
 await t('26. el borrador se queda en este equipo: al recargar siguen el préstamo, la decisión y los revisados', async () => {
  await abrir(); await esperaTotal('$7,975.00');
  assert.equal(await page.$$eval('#pn-filas tr.revisado', (x) => x.length), 3); assert.match((await paso(3)).clase, /hecho/);
 });
 await t('27. celular: lista con el total a la vista, sin desplazamiento lateral y botones de 44 px', async () => {
  await page.setViewport({ width: 390, height: 860 }); await abrir(); await esperaTotal('$7,975.00');
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'sin scroll horizontal');
  assert.equal(await page.$eval('#pn-tabla thead', (x) => getComputedStyle(x).display), 'none');
  for (const e of [ana, beto, carla]) {
   const caja = await page.$eval(fila(e) + ' .pn-col-total', (x) => { const r = x.getBoundingClientRect(); return { izq: r.left, der: r.right }; });
   assert(caja.izq >= 0 && caja.der <= 390, JSON.stringify(caja));
  }
  const bajos = await page.$$eval('#prenomina button:not([disabled]), #prenomina button[disabled]', (xs) => xs.filter((b) => b.offsetParent && b.getBoundingClientRect().height < 44).map((b) => b.textContent));
  assert.deepEqual(bajos, []);
  await foto('4-celular-390');
  await page.click(fila(ana) + ' .pn-nombre'); await page.waitForFunction(() => document.querySelector('#pn-detalle').open);
  assert(await page.evaluate(() => document.querySelector('#pn-detalle').scrollWidth <= document.querySelector('#pn-detalle').clientWidth + 1));
  await foto('5-detalle-390'); await page.click('#pn-det-cerrar');
  await page.setViewport({ width: 1280, height: 1000 });
 });
 await t('28. Excel, PDF y CSV del servidor: tipo, contenido escapado y el formato de siempre', async () => {
  const id = Number((await pool.query('SELECT max(id) AS id FROM xecador_prenominas WHERE negocio_id=$1', [nid])).rows[0].id);
  const x = await api(`/api/personal/prenomina/${id}.xlsx`); assert.equal(x.status, 200); assert.match(x.tipo, /spreadsheetml/);
  const hoja = new AdmZip(x.buf).readAsText('xl/worksheets/sheet1.xml');
  assert.match(hoja, /Beto &lt;img src=x onerror=&quot;window.__xss=1&quot;&gt;/); assert.doesNotMatch(hoja, /<img/); assert.match(hoja, /<v>2975\.00<\/v>/); assert.match(hoja, /<v>7975\.00<\/v>/);
  const p = await api(`/api/personal/prenomina/${id}.pdf`); assert.equal(p.status, 200); assert.equal(p.tipo, 'application/pdf'); assert.equal(p.buf.subarray(0, 4).toString(), '%PDF');
  const c = await api(`/api/personal/prenomina/${id}.csv`); assert.equal(c.status, 200);
  assert.match(c.texto, /\r\nNúm\.,Empleado,Base semanal MXN,Extra doble MXN,Extra triple MXN,Adicionales MXN,Descuentos autorizados MXN,Total propuesto MXN,Notas de revisión,Días trabajados,/);
  assert.match(c.texto, /\r\nTotal propuesto MXN,7975\.00\r\n/);
  for (const f of ['xlsx', 'pdf']) {
   assert.equal((await api(`/api/personal/prenomina/${id}.${f}`, undefined, staff)).status, 403);
   assert.equal((await fetch(`${server.base}/api/personal/prenomina/${id}.${f}`)).status, 401);
   assert.equal((await api(`/api/personal/prenomina/999999999.${f}`)).status, 404);
  }
 });
 await t('29. sin errores de JavaScript ni HTML del empleado en la página', async () => {
  assert.equal(await page.evaluate(() => window.__xss), undefined);
  assert.equal(await page.$$eval('#pn-filas img, #pn-detalle img, #pn-filas script', (x) => x.length), 0);
  assert.deepEqual(errores, []);
 });
} catch (e) { fallidas++; console.error('FALLO inesperado ' + e.stack); }
finally { if (browser) await browser.close(); if (server) server.detener(); await pool.end(); }
console.log(`RESULTADO ${pasadas} pasadas, ${fallidas} fallidas`); if (fallidas) process.exitCode = 1;
