// «¿Cambió su día de descanso?» en la prenómina (2-dic-2026, decisión del dueño).
// Una falta en un día que su horario base trabaja y un descanso de su horario
// base que sí trabajó, en la misma semana y sin cambio en el calendario, quedan
// «Por confirmar» con una sola pregunta. Sin ella, cada cambio de descanso que
// nadie registró en Horarios cobraba un día de más (−1 falta, +2 descanso).
// Solo el cálculo: sin base de datos ni navegador. Nombres genéricos de prueba.
import assert from 'node:assert/strict';
import { calcularPrenomina, emparejarCambiosDescanso, htmlRecibos } from '../src/services/prenominaPersonalModelo.js';
import { horasDeLaSemana, jornadaDelDia, sumarDias, msLocal } from '../src/services/horasChecador.js';
import { horarioDeLaSemana, medidaDelHorario } from '../panel/personal-tarifa.js';

let pasadas = 0, fallidas = 0;
const t = async (nombre, fn) => { try { await fn(); pasadas++; console.log('OK ' + nombre); } catch (e) { fallidas++; console.error('FALLO ' + nombre + ' ' + e.stack); } };

// Lunes a sábado de 8 a 4; descansa el domingo. La semana del 23 al 29 de noviembre.
const L = '2026-11-23';
const lunASab = [1, 2, 3, 4, 5, 6].map((dia) => ({ dia, entrada: '08:00', salida: '16:00' }));
const J = [{ id: 1, vigente_desde: '2026-01-01', tipo: 'diurna', dias: lunASab }];
const tr = (fecha, de, a) => ({ inicio: msLocal(fecha, de), entrada: msLocal(fecha, de), salida: msLocal(fecha, a), descansos: [], eventos: [], notas: new Set() });
// trabaja: índices 0 (lunes) … 6 (domingo) de los días que checó de 8 a 4.
function emp(id, { lunes = L, trabaja = [0, 1, 2, 3, 4, 5], calendario = [], ausencias = [], ajustes = [], jornadas = J } = {}) {
 return { id, numero: 1, nombre: 'Prueba ' + id, sucursal: 'Sucursal de prueba', aceptacion: { estado: 'sin_respuesta' },
  ...horasDeLaSemana({ lunes, ahora: sumarDias(lunes, 8) + 'T18:00:00Z', jornadas, calendario, ausencias, ajustes, fechaIngreso: '2026-01-01', turnos: trabaja.map((i) => tr(sumarDias(lunes, i), '08:00', '16:00')) }) };
}
function baseDe(jornadas, lunes) {
 const turno = {};
 for (let i = 0; i < 7; i++) { const f = sumarDias(lunes, i), { jornada, dia } = jornadaDelDia(jornadas, f); if (jornada) turno[f] = !!dia; }
 return { laborables: medidaDelHorario(horarioDeLaSemana(jornadas, lunes)).dias, turno };
}
function calc(e, { lunes = L, jornadas = J, confirmaciones = [], solicitudes = [], sinBase = false } = {}) {
 const reporte = { semana: { lunes, domingo: sumarDias(lunes, 6) }, empleados: [e], solicitudes_pendientes: solicitudes };
 const bases = sinBase ? new Map() : new Map([[e.id, baseDe(jornadas, lunes)]]);
 return calcularPrenomina(reporte, [{ id: 1, empleado_id: e.id, semanal_centavos: 250000, hora_centavos: 5000 }], { confirmaciones, bases }).empleados[0];
}
const linea = (e, re) => e.lineas.find((l) => re.test(l.texto));
const S = 41667, PRIMA = 10417;                         // $2,500 ÷ 6; 25 % del domingo
const respuesta = (id, falta, descanso, si) => [{ empleado_id: id, tipo: 'falta', fecha: falta, aplicar: !si }, { empleado_id: id, tipo: 'descanso', fecha: descanso, aplicar: !si }];
const PREGUNTA = '¿Cambió su día de descanso? Faltó el jueves 26 y trabajó su descanso del domingo 29';
// Faltó el jueves 26 y trabajó el domingo 29, su descanso.
const cambio = () => emp('a', { trabaja: [0, 1, 2, 4, 5, 6] });

try {
 await t('1. el emparejamiento: cada descanso con la falta más cercana; a igual distancia, la anterior', () => {
  assert.deepEqual(emparejarCambiosDescanso(['2026-11-26'], ['2026-11-29']), [{ falta: '2026-11-26', descanso: '2026-11-29' }]);
  assert.deepEqual(emparejarCambiosDescanso(['2026-11-28', '2026-11-24'], ['2026-11-26']), [{ falta: '2026-11-24', descanso: '2026-11-26' }]);
  assert.deepEqual(emparejarCambiosDescanso(['2026-11-23', '2026-11-27'], ['2026-11-29']), [{ falta: '2026-11-27', descanso: '2026-11-29' }]);
  assert.deepEqual(emparejarCambiosDescanso(['2026-11-25'], ['2026-11-23', '2026-11-29']), [{ falta: '2026-11-25', descanso: '2026-11-23' }], 'un descanso de más se queda sin par');
  assert.deepEqual(emparejarCambiosDescanso([], ['2026-11-29']), []); assert.deepEqual(emparejarCambiosDescanso(['2026-11-25'], []), []);
 });
 await t('2. sin responder: ni se descuenta la falta ni se paga doble el descanso, y una sola pregunta detiene la prenómina', () => {
  const e = calc(cambio());
  assert.deepEqual(e.cambios_descanso, [{ falta: '2026-11-26', descanso: '2026-11-29', respuesta: null }]);
  assert.equal(e.faltas, 0); assert.equal(e.faltas_por_confirmar, 1); assert.equal(e.faltas_centavos, 0); assert.equal(e.descanso_festivo_centavos, 0);
  assert.equal(e.prima_dominical_centavos, PRIMA, 'trabajó en domingo: la prima va con o sin cambio'); assert.equal(e.total_centavos, 250000 + PRIMA);
  assert.deepEqual(e.bloqueos, [PREGUNTA], 'una pregunta, no «Decide si se descuenta…» y «Decide si se paga doble…» por separado');
  const f = linea(e, /jueves 26/), d = linea(e, /domingo 29 —/);
  assert.equal(f.texto, 'Falta por confirmar: jueves 26'); assert.deepEqual(f.confirmar, { tipo: 'falta', fecha: '2026-11-26' }); assert.deepEqual(f.par, { falta: '2026-11-26', descanso: '2026-11-29' });
  assert.match(f.detalle, /^¿Cambió su día de descanso\? Trabajó su descanso del domingo 29\. No se descuenta hasta que lo decidas\.$/);
  assert.equal(d.texto, 'Descanso trabajado: domingo 29 — por confirmar'); assert.deepEqual(d.confirmar, { tipo: 'descanso', fecha: '2026-11-29' }); assert.deepEqual(d.par, f.par);
  assert.match(d.detalle, /Faltó el jueves 26\. No se paga doble hasta que lo decidas/);
 });
 await t('3. «Sí, lo cambió»: queda neutro, y los textos (también el recibo) dicen que fue un cambio de descanso', () => {
  const e = calc(cambio(), { confirmaciones: respuesta('a', '2026-11-26', '2026-11-29', true) });
  assert.equal(e.cambios_descanso[0].respuesta, 'si'); assert.deepEqual(e.bloqueos, []);
  assert.equal(e.faltas, 0); assert.equal(e.faltas_por_confirmar, 0); assert.equal(e.descanso_festivo_centavos, 0); assert.equal(e.total_centavos, 250000 + PRIMA);
  assert.equal(linea(e, /jueves 26/).texto, 'Cambio de descanso: no vino el jueves 26'); assert.equal(linea(e, /jueves 26/).detalle, 'Cambió su descanso por el domingo 29: no se descuenta.');
  assert.equal(linea(e, /^Cambio de descanso: trabajó/).texto, 'Cambio de descanso: trabajó el domingo 29');
  assert.equal(linea(e, /^Cambio de descanso: trabajó/).detalle, 'Era su descanso y lo cambió por el jueves 26: no se paga doble.');
  const html = htmlRecibos({ id: 1, semana: { lunes: L, domingo: '2026-11-29' }, empleados: [e], total_centavos: e.total_centavos }, 'Preparada', { negocio: 'Negocio de prueba' });
  assert.match(html, /Cambio de descanso: no vino el jueves 26/); assert.match(html, /Cambio de descanso: trabajó el domingo 29/); assert.doesNotMatch(html, /Falta: jueves 26/);
 });
 await t('4. «No lo cambió»: falta y descanso trabajado como siempre; la diferencia con «Sí» es justo un salario del día', () => {
  const no = calc(cambio(), { confirmaciones: respuesta('a', '2026-11-26', '2026-11-29', false) }), si = calc(cambio(), { confirmaciones: respuesta('a', '2026-11-26', '2026-11-29', true) });
  assert.equal(no.cambios_descanso[0].respuesta, 'no'); assert.deepEqual(no.bloqueos, []);
  assert.equal(no.faltas, 1); assert.equal(no.faltas_centavos, S); assert.equal(no.descanso_festivo_centavos, 2 * S); assert.equal(no.total_centavos, 250000 - S + 2 * S + PRIMA);
  assert.equal(linea(no, /jueves 26/).texto, 'Falta: jueves 26 — no checó'); assert.match(linea(no, /jueves 26/).detalle, /Revisaste: no fue un cambio de descanso\.$/);
  assert.equal(linea(no, /^Descanso trabajado/).texto, 'Descanso trabajado: domingo 29'); assert.match(linea(no, /^Descanso trabajado/).detalle, /Revisaste: no fue un cambio de descanso\.$/);
  assert.equal(no.total_centavos - si.total_centavos, S, 'el día de más que cobraba sin la pregunta');
 });
 await t('5. respuestas que no coinciden (solo por la API) no cierran la pregunta', () => {
  const e = calc(cambio(), { confirmaciones: [{ empleado_id: 'a', tipo: 'falta', fecha: '2026-11-26', aplicar: false }, { empleado_id: 'a', tipo: 'descanso', fecha: '2026-11-29', aplicar: true }] });
  assert.equal(e.cambios_descanso[0].respuesta, null); assert.deepEqual(e.bloqueos, [PREGUNTA]);
  const solo = calc(cambio(), { confirmaciones: [{ empleado_id: 'a', tipo: 'falta', fecha: '2026-11-26', aplicar: true }] });
  assert.deepEqual(solo.bloqueos, [PREGUNTA]);
 });
 await t('6. las horas extra del descanso: con «Sí» son extra normal; con «No» ya van en el pago doble', () => {
  const e = emp('a', { trabaja: [0, 1, 2, 4, 5, 6], ajustes: [{ fecha: '2026-11-29', tipo: 'extra', minutos: 120 }] });
  assert.equal(calc(e, { confirmaciones: respuesta('a', '2026-11-26', '2026-11-29', true) }).extras_minutos, 120);
  assert.equal(calc(e, { confirmaciones: respuesta('a', '2026-11-26', '2026-11-29', false) }).extras_minutos, 0);
 });
 await t('7. un cambio registrado en Horarios no pregunta nada', () => {
  const calendario = [{ fecha: '2026-11-26', accion: 'descanso' }, { fecha: '2026-11-29', accion: 'turno', tipo: 'diurna', entrada: '08:00', salida: '16:00' }];
  const e = calc(emp('a', { trabaja: [0, 1, 2, 4, 5, 6], calendario }));
  assert.deepEqual(e.cambios_descanso, []); assert.deepEqual(e.bloqueos, []); assert.equal(e.faltas, 0); assert.equal(e.faltas_por_confirmar, 0);
  assert.equal(e.descanso_festivo_centavos, 0); assert.equal(e.total_centavos, 250000 + PRIMA);
 });
 await t('8. dos faltas y un descanso: el descanso va con la falta más cercana; la otra se descuenta como siempre', () => {
  const e = calc(emp('a', { trabaja: [1, 2, 3, 5, 6] }));
  assert.deepEqual(e.cambios_descanso, [{ falta: '2026-11-27', descanso: '2026-11-29', respuesta: null }]);
  assert.equal(e.faltas, 1); assert.equal(e.faltas_por_confirmar, 1); assert.equal(linea(e, /lunes 23/).texto, 'Falta: lunes 23 — no checó');
  assert.deepEqual(e.bloqueos, ['¿Cambió su día de descanso? Faltó el viernes 27 y trabajó su descanso del domingo 29']);
 });
 await t('9. una falta con solicitud sin resolver no entra al par: sigue su propia pregunta y el descanso se paga doble', () => {
  const e = calc(emp('a', { trabaja: [0, 1, 2, 4, 5, 6] }), { solicitudes: [{ id: 9, empleado_id: 'a', estado: 'pendiente', dias: ['2026-11-26'] }] });
  assert.deepEqual(e.cambios_descanso, []); assert.match(linea(e, /jueves 26/).detalle, /solicitud de ausencia sin resolver/);
  assert.equal(e.descanso_festivo_centavos, 2 * S); assert.deepEqual(e.bloqueos, ['Decide si se descuenta la falta del jueves 26']);
 });
 await t('10. un festivo trabajado que era su descanso no es un cambio: se paga doble una vez', () => {
  const S16 = '2026-11-16', marADom = [{ id: 2, vigente_desde: '2026-01-01', tipo: 'diurna', dias: [2, 3, 4, 5, 6, 7].map((dia) => ({ dia, entrada: '08:00', salida: '16:00' })) }];
  const e = calc(emp('a', { lunes: S16, jornadas: marADom, trabaja: [0, 1, 3, 4, 5, 6] }), { lunes: S16, jornadas: marADom });
  assert.deepEqual(e.cambios_descanso, []); assert.equal(e.faltas, 1); assert.equal(e.descanso_festivo_centavos, 2 * S); assert.match(linea(e, /^Festivo trabajado/).detalle, /se paga una vez/);
 });
 await t('11. lo que ya preguntaba el calendario sigue igual; sin horario base no se empareja', () => {
  // El calendario lo puso a trabajar el domingo (su descanso) y no vino: la pregunta de siempre.
  const e = calc(emp('a', { calendario: [{ fecha: '2026-11-29', accion: 'turno', tipo: 'diurna', entrada: '10:00', salida: '14:00' }] }));
  assert.deepEqual(e.cambios_descanso, []); assert.deepEqual(e.bloqueos, ['Decide si se descuenta la falta del domingo 29']);
  assert.deepEqual(calc(cambio(), { sinBase: true }).cambios_descanso, []);
 });
 await t('12. un cambio del calendario que no se cumplió sigue con sus dos preguntas de siempre, no con esta', () => {
  // Horarios le movió el descanso al jueves, pero vino el jueves y no vino el domingo.
  const calendario = [{ fecha: '2026-11-26', accion: 'descanso' }, { fecha: '2026-11-29', accion: 'turno', tipo: 'diurna', entrada: '08:00', salida: '16:00' }];
  const e = calc(emp('a', { calendario }));
  assert.deepEqual(e.cambios_descanso, []);
  assert.deepEqual(e.bloqueos, ['Decide si se paga doble el jueves 26', 'Decide si se descuenta la falta del domingo 29']);
 });
 await t('13. solo cuenta lo que el calendario no tocó: una falta de un turno que puso Horarios no entra al par', () => {
  // Lunes a viernes; Horarios lo puso a trabajar el domingo y no vino; trabajó el sábado, su descanso.
  const lunAVie = [{ id: 3, vigente_desde: '2026-01-01', tipo: 'diurna', dias: [1, 2, 3, 4, 5].map((dia) => ({ dia, entrada: '08:00', salida: '16:00' })) }];
  const e = calc(emp('a', { jornadas: lunAVie, calendario: [{ fecha: '2026-11-29', accion: 'turno', tipo: 'diurna', entrada: '08:00', salida: '16:00' }] }), { jornadas: lunAVie });
  assert.deepEqual(e.cambios_descanso, []); assert.deepEqual(e.bloqueos, ['Decide si se descuenta la falta del domingo 29']);
  assert.equal(e.descanso_festivo_centavos, 2 * 50000, 'el sábado, su descanso, se paga doble como siempre');
 });
 await t('14. … ni un descanso que puso Horarios: su pregunta de siempre, y la otra falta se descuenta', () => {
  // Horarios le dio descanso el jueves, pero vino; faltó el martes.
  const e = calc(emp('a', { trabaja: [0, 2, 3, 4, 5], calendario: [{ fecha: '2026-11-26', accion: 'descanso' }] }));
  assert.deepEqual(e.cambios_descanso, []); assert.deepEqual(e.bloqueos, ['Decide si se paga doble el jueves 26']);
  assert.equal(linea(e, /martes 24/).texto, 'Falta: martes 24 — no checó'); assert.equal(e.faltas, 1);
 });
} catch (e) { fallidas++; console.error('FALLO inesperado ' + e.stack); }
console.log(`RESULTADO ${pasadas} pasadas, ${fallidas} fallidas`); if (fallidas) process.exitCode = 1;
