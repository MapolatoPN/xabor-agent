// ASISTENTE DEL RESTAURANTE, Mejora 3: el encabezado a cualquier hora (sin base).
//
// Con ventas INVENTADAS cuya respuesta se sabe de antemano y el reloj fijo se
// comprueba lo que aprobó el dueño el 28-nov-2026:
//   M. el momento del día: antes de abrir, abierto sin ventas, con ventas,
//      una hora después del cierre, un día que no abre, un día cerrado
//      capturado (todo el día o cerrando temprano), sin horario y un horario
//      dañado;
//   Y. el cierre de ayer contra el mismo día de la semana anterior, y el
//      último día con ventas cuando ayer no abrió;
//   E. lo que se espera hoy: el promedio de los últimos 4 días iguales, sin
//      los días sin ventas ni los días cerrados capturados, su rango y las dos
//      horas seguidas que más venden; con menos de 2 días, nada;
//   A. el encabezado armado: con ventas en curso, lo de siempre tal cual; los
//      demás momentos con sus cifras;
//   F. formatos chicos (horas legibles, plurales).
import assert from 'assert';
import { sumarDias } from '../src/asistenteRestaurante/reglas.js';
import {
  momentoDelDia, ayerDe, esperadoDe, armarEncabezado, resumenDia, jornadaDe, horaDeCierre, proximaApertura,
  tieneHorario, aMinutos, horaLegible, pluralDia, tuvoCierreEspecial, BANDERA_ENCABEZADO, MINUTOS_TRAS_CIERRE,
} from '../src/asistenteRestaurante/encabezado.js';
import { armarComoVa } from '../src/asistenteRestaurante/pantalla.js';

let pasadas = 0, fallidas = 0; const fallos = [];
async function t(nombre, fn) {
  if (process.env.CASOS && !new RegExp(process.env.CASOS).test(nombre)) return;
  try { await fn(); console.log(`  OK  ${nombre}`); pasadas++; }
  catch (e) { console.log(`FALLO ${nombre}: ${e.message}`); fallidas++; fallos.push(`${nombre}: ${e.message}`); }
}

const HOY = '2026-11-28'; // sábado
const NEGOCIO = { id: '00000000-0000-4000-8000-000000000001', nombre: 'Sucursal de prueba', tz: 'America/Matamoros' };
const UMBRAL = 900; // pedido grande: más de $900
const v = (fecha, hora, neta, clase = 'venta') => ({ clase, fecha, hora, neta, canal: 'mostrador' });
const min = (hm) => aMinutos(hm);

// Horario como el de una sucursal real: entre semana 7:30–15:00, sábado
// hasta 14:30, domingo hasta 14:00. Y otra que no abre en domingo.
const SEMANA = (cierreSabado = '14:30', domingo = { abierto: true, apertura: '07:30', cierre: '14:00' }) => ({
  horarios: {
    lunes: { abierto: true, apertura: '07:30', cierre: '15:00' }, martes: { abierto: true, apertura: '07:30', cierre: '15:00' },
    miercoles: { abierto: true, apertura: '07:30', cierre: '15:00' }, jueves: { abierto: true, apertura: '07:30', cierre: '15:00' },
    viernes: { abierto: true, apertura: '07:30', cierre: '15:00' }, sabado: { abierto: true, apertura: '07:30', cierre: cierreSabado },
    domingo,
  },
  cierres_especiales: [],
});
const REGLAS = SEMANA();
const SIN_DOMINGO = SEMANA('14:00', { abierto: false, apertura: '07:30', cierre: '14:00' });
const conCierre = (reglas, cierre) => ({ ...reglas, cierres_especiales: [cierre] });

// Los 4 sábados anteriores (respuesta conocida, umbral $900):
//   21-nov: 100 (8:00) + 400 (10:10) + 500 (11:30)            = $1,000 en 3
//   14-nov: 600 (10:00) + 600 (11:00) + 200 (13:59)           = $1,400 en 3
//    7-nov: 200 (9:00) + 300 (10:30) + 300 (11:45)            =   $800 en 3
//   31-oct: 300 (10:05) + 300 (11:05) + 200 (12:00) + 1,000 grande = $800 en 3
//   promedio $1,000; rango $800–$1,400; ≈3 tickets.
//   por hora: 8 → 25, 9 → 50, 10 → 400, 11 → 425, 12 → 50, 13 → 50 ⇒ pico de 10 a 12.
const SABADOS = [
  v('2026-11-21', '08:00', 100), v('2026-11-21', '10:10', 400), v('2026-11-21', '11:30', 500),
  v('2026-11-14', '10:00', 600), v('2026-11-14', '11:00', 600), v('2026-11-14', '13:59', 200),
  v('2026-11-07', '09:00', 200), v('2026-11-07', '10:30', 300), v('2026-11-07', '11:45', 300),
  v('2026-10-31', '10:05', 300), v('2026-10-31', '11:05', 300), v('2026-10-31', '12:00', 200), v('2026-10-31', '12:30', 1000),
];
// Ayer (viernes 27): 200 + 300 + un pedido grande de 1,000 → $500 en 2 (prom. $250).
// El viernes anterior (20): 400 en 1 → +25 %.
const VIERNES = [
  v('2026-11-27', '08:00', 200), v('2026-11-27', '09:30', 300), v('2026-11-27', '14:00', 1000),
  v('2026-11-20', '08:30', 400),
];
const RUIDO = [v('2026-11-26', '10:00', 999999, 'cancelado'), v('2026-11-21', '10:00', 5000, 'prueba')];
const HISTORIA = [...SABADOS, ...VIERNES, ...RUIDO];
const hay = true; const nada = false;
const momento = (reglas, hm, h, esperado = null, fecha = HOY) => momentoDelDia({ reglas, hoy: fecha, minuto: min(hm), hay: h, esperado });

// ═══ M. El momento del día ═════════════════════════════════════════════════
await t('M1. antes de abrir (6:45) sin ventas: «antes», abre a las 7:30; con una venta antes de abrir ya es «en curso»', () => {
  assert.deepStrictEqual(momento(REGLAS, '06:45', nada), { momento: 'antes', estado: { conHorario: true, tipo: 'antes_de_abrir', abre: '7:30', desde: null, cerro: null, proximo: null } });
  assert.strictEqual(momento(REGLAS, '06:45', hay).momento, 'en_curso');
  assert.strictEqual(momento(REGLAS, '00:00', nada).estado.tipo, 'antes_de_abrir');
});

await t('M2. abierto y todavía sin ventas (7:40): «antes», abierto desde las 7:30; justo a las 7:30 también', () => {
  const r = momento(REGLAS, '07:40', nada);
  assert.strictEqual(r.momento, 'antes');
  assert.deepStrictEqual([r.estado.tipo, r.estado.desde], ['abierto_sin_ventas', '7:30']);
  assert.strictEqual(momento(REGLAS, '07:30', nada).estado.tipo, 'abierto_sin_ventas');
  assert.strictEqual(momento(REGLAS, '07:29', nada).estado.tipo, 'antes_de_abrir');
});

await t('M3. con ventas (10:20) es «en curso», igual que siempre', () => {
  assert.strictEqual(momento(REGLAS, '10:20', hay).momento, 'en_curso');
});

await t(`M4. después del cierre (14:30): ${MINUTOS_TRAS_CIERRE} minutos de margen con ventas; a los 60 minutos ya es el resumen`, () => {
  assert.strictEqual(MINUTOS_TRAS_CIERRE, 60);
  const dentro = momento(REGLAS, '15:29', hay);
  assert.strictEqual(dentro.momento, 'en_curso');
  assert.strictEqual(dentro.estado.cerro, '14:30');
  const fuera = momento(REGLAS, '15:30', hay);
  assert.deepStrictEqual([fuera.momento, fuera.estado.tipo, fuera.estado.cerro], ['cerrado', 'cerrado', '14:30']);
  assert.strictEqual(momento(REGLAS, '23:59', hay).momento, 'cerrado');
  // Sin ninguna venta hoy, al cerrar ya es el resumen (no «abierto sin ventas»).
  assert.strictEqual(momento(REGLAS, '14:45', nada).momento, 'cerrado');
  // Entre semana cierra a las 15:00 (viernes 27).
  assert.strictEqual(momento(REGLAS, '15:59', hay, null, '2026-11-27').momento, 'en_curso');
  assert.strictEqual(momento(REGLAS, '16:00', hay, null, '2026-11-27').estado.cerro, '15:00');
});

await t('M5. un día que no abre (domingo, desmarcado): «no abre» y mañana abre a las 7:30; con ventas se decide por las ventas', () => {
  const dom = '2026-11-29';
  const r = momento(SIN_DOMINGO, '10:00', nada, null, dom);
  assert.strictEqual(r.momento, 'no_abre');
  assert.deepStrictEqual(r.estado.proximo, { fecha: '2026-11-30', dia: 'lunes', esManana: true, apertura: '7:30' });
  assert.strictEqual(momento(SIN_DOMINGO, '10:00', hay, null, dom).momento, 'en_curso');
  // El sábado 28 por la noche el próximo es el lunes («el lunes», no «mañana»).
  assert.deepStrictEqual(proximaApertura(SIN_DOMINGO, '2026-11-28'), { fecha: '2026-11-30', dia: 'lunes', esManana: false, apertura: '7:30' });
});

await t('M6. un día cerrado capturado: todo el día → «no abre» (el próximo es mañana); cerrando temprano a las 12:00 → resumen a las 13:00', () => {
  const festivo = conCierre(REGLAS, { fecha: HOY, motivo: 'Festivo' });
  const r = momento(festivo, '10:00', nada);
  assert.strictEqual(r.momento, 'no_abre');
  assert.deepStrictEqual([r.estado.proximo.dia, r.estado.proximo.esManana], ['domingo', true]);
  assert.strictEqual(jornadaDe(festivo, HOY), null);
  const temprano = conCierre(REGLAS, { fecha: HOY, hora_cierre: '12:00' });
  assert.strictEqual(momento(temprano, '11:00', hay).momento, 'en_curso');
  assert.strictEqual(momento(temprano, '12:59', hay).momento, 'en_curso');
  const c = momento(temprano, '13:00', hay);
  assert.deepStrictEqual([c.momento, c.estado.cerro], ['cerrado', '12:00']);
  assert.strictEqual(horaDeCierre(temprano, HOY, min('16:00')), '12:00');
});

await t('M7. sin horario capturado decide por las ventas: sin ventas «antes»; con ventas «en curso»; el resumen 1 h después de la venta más tardía de lo esperado', () => {
  const esperado = { ultima: '13:59' };
  for (const reglas of [null, {}, { horarios: {} }, { horarios: { lunes: { abierto: false } } }]) {
    assert.strictEqual(tieneHorario(reglas), false);
    assert.deepStrictEqual(momento(reglas, '06:00', nada, esperado), { momento: 'antes', estado: { conHorario: false, tipo: 'sin_ventas', abre: null, desde: null, cerro: null, proximo: null } });
    assert.strictEqual(momento(reglas, '10:00', hay, esperado).momento, 'en_curso');
    assert.strictEqual(momento(reglas, '14:58', hay, esperado).momento, 'en_curso');
    assert.strictEqual(momento(reglas, '14:59', hay, esperado).momento, 'cerrado');
    // Sin días para estimar no hay resumen: «en curso» todo el día.
    assert.strictEqual(momento(reglas, '23:00', hay, null).momento, 'en_curso');
  }
});

await t('M8. un horario dañado (hora que no es hora) se trata como sin horario; una jornada que pasa de medianoche no truena', () => {
  const danado = { horarios: { sabado: { abierto: true, apertura: 'xx', cierre: '14:30' } } };
  assert.strictEqual(tieneHorario(danado), true);
  assert.strictEqual(momento(danado, '06:00', nada).estado.conHorario, false);
  assert.strictEqual(momento(danado, '10:00', hay).momento, 'en_curso');
  const bar = { horarios: Object.fromEntries(['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado'].map((d) => [d, { abierto: true, apertura: '18:00', cierre: '02:00' }])) };
  const madrugada = momento(bar, '01:00', nada);
  assert.deepStrictEqual([madrugada.momento, madrugada.estado.tipo, madrugada.estado.desde], ['antes', 'abierto_sin_ventas', null]);
  assert.strictEqual(momento(bar, '12:00', nada).estado.tipo, 'antes_de_abrir');
  assert.strictEqual(momento(bar, '20:00', hay).momento, 'en_curso');
});

// ═══ Y. El cierre de ayer ══════════════════════════════════════════════════
await t('Y1. ayer (viernes) $500 en 2 tickets contra $400 en 1: +25 %, promedio $250 contra $400, el pedido grande aparte', () => {
  const a = ayerDe(HISTORIA, HOY, UMBRAL);
  assert.deepStrictEqual([a.fecha, a.dia, a.esAyer, a.comparadoCon], ['2026-11-27', 'viernes', true, 'viernes']);
  assert.deepStrictEqual(a.actual, { venta: 500, tickets: 2, promedio: 250, grandes: 1, grandesVenta: 1000 });
  assert.deepStrictEqual(a.antes, { venta: 400, tickets: 1, promedio: 400, grandes: 0, grandesVenta: 0 });
  assert.strictEqual(a.cambioPct, 25);
  // Por hora, sin el pedido grande (de las 14:00).
  assert.deepStrictEqual(a.porHora, [{ hora: 8, hoy: 200, antes: 400 }, { hora: 9, hoy: 300, antes: 0 }]);
});

await t('Y2. si ayer no abrió (lunes tras el domingo cerrado), el último día con ventas: el sábado, contra el sábado anterior', () => {
  // Sábado 28: 500 + 700 + 300 = $1,500 en 3; sábado 21: $1,000 en 3 (la de prueba no cuenta) → +50 %.
  const a = ayerDe([...HISTORIA, v(HOY, '10:00', 500), v(HOY, '11:00', 700), v(HOY, '14:20', 300)], '2026-11-30', UMBRAL);
  assert.deepStrictEqual([a.fecha, a.dia, a.esAyer, a.comparadoCon], ['2026-11-28', 'sábado', false, 'sábado']);
  assert.deepStrictEqual([a.actual.venta, a.actual.tickets, a.antes.venta, a.antes.tickets, a.cambioPct], [1500, 3, 1000, 3, 50]);
});

await t('Y3. ayer cerrado y con ventas del viernes: lunes 30 → busca hacia atrás hasta el último día con ventas (viernes 27)', () => {
  const a = ayerDe(HISTORIA, '2026-11-30', UMBRAL);
  assert.deepStrictEqual([a.fecha, a.dia, a.esAyer, a.actual.venta, a.antes.venta], ['2026-11-27', 'viernes', false, 500, 400]);
  // Un día con solo un pedido grande también cuenta como día con ventas.
  const soloGrande = ayerDe([v('2026-11-27', '10:00', 2000)], HOY, UMBRAL);
  assert.deepStrictEqual([soloGrande.fecha, soloGrande.actual.tickets, soloGrande.actual.grandes, soloGrande.cambioPct], ['2026-11-27', 0, 1, null]);
  // Una semana entera sin ventas: nada.
  assert.strictEqual(ayerDe([v('2026-11-10', '10:00', 100)], HOY, UMBRAL), null);
  // Las canceladas y las de prueba no son ventas.
  assert.strictEqual(ayerDe(RUIDO, HOY, UMBRAL), null);
});

// ═══ E. Lo que se espera hoy ═══════════════════════════════════════════════
await t('E1. el promedio de los 4 sábados: $1,000 (de $800 a $1,400), ≈3 tickets, más venta de 10 a 12', () => {
  const e = esperadoDe(HISTORIA, HOY, UMBRAL, REGLAS);
  assert.deepStrictEqual([e.dia, e.plural, e.dias], ['sábado', 'sábados', 4]);
  assert.deepStrictEqual(e.fechas, ['2026-11-21', '2026-11-14', '2026-11-07', '2026-10-31']);
  assert.deepStrictEqual([e.venta, e.min, e.max, e.tickets], [1000, 800, 1400, 3]);
  assert.deepStrictEqual(e.pico, { desde: 10, hasta: 12 });
  assert.deepStrictEqual(e.porHora, [
    { hora: 8, venta: 25, pico: false }, { hora: 9, venta: 50, pico: false }, { hora: 10, venta: 400, pico: true },
    { hora: 11, venta: 425, pico: true }, { hora: 12, venta: 50, pico: false }, { hora: 13, venta: 50, pico: false },
  ]);
  // La venta más tardía de esos días (sin el pedido grande de las 12:30).
  assert.strictEqual(e.ultima, '13:59');
});

await t('E2. un día cerrado capturado (festivo o cierre temprano) no cuenta: 3 sábados, $866.67 (de $800 a $1,000)', () => {
  for (const cierre of [{ fecha: '2026-11-14', motivo: 'Festivo' }, { fecha: '2026-11-14', hora_cierre: '12:00' }]) {
    const e = esperadoDe(HISTORIA, HOY, UMBRAL, conCierre(REGLAS, cierre));
    assert.deepStrictEqual([e.dias, e.venta, e.min, e.max], [3, 866.67, 800, 1000]);
    assert.ok(!e.fechas.includes('2026-11-14'));
  }
  assert.strictEqual(tuvoCierreEspecial(conCierre(REGLAS, { fecha: '2026-11-14' }), '2026-11-14'), true);
});

await t('E3. un sábado sin ventas no cuenta; con menos de 2 sábados no se estima', () => {
  const sin21 = HISTORIA.filter((x) => x.fecha !== '2026-11-21');
  const e = esperadoDe(sin21, HOY, UMBRAL, REGLAS);
  assert.deepStrictEqual([e.dias, e.venta], [3, 1000]);
  const uno = HISTORIA.filter((x) => x.fecha === '2026-11-21');
  assert.strictEqual(esperadoDe(uno, HOY, UMBRAL, REGLAS), null);
  assert.strictEqual(esperadoDe([], HOY, UMBRAL, null), null);
  // Solo cuentan los mismos días de la semana: los viernes no entran.
  assert.strictEqual(esperadoDe(VIERNES, HOY, UMBRAL, REGLAS), null);
});

await t('E4. las horas pico son las dos SEGUIDAS que más venden (no las dos más altas sueltas); en empate, la primera', () => {
  // 9 → 500, 10 → 0, 11 → 480, 12 → 300: sueltas serían 9 y 11; seguidas, 11 a 13.
  const dias = ['2026-11-21', '2026-11-14'].flatMap((f) => [v(f, '09:00', 500), v(f, '11:00', 480), v(f, '12:00', 300)]);
  assert.deepStrictEqual(esperadoDe(dias, HOY, UMBRAL, null).pico, { desde: 11, hasta: 13 });
  const empate = ['2026-11-21', '2026-11-14'].flatMap((f) => [v(f, '09:00', 100), v(f, '10:00', 100), v(f, '11:00', 100)]);
  assert.deepStrictEqual(esperadoDe(empate, HOY, UMBRAL, null).pico, { desde: 9, hasta: 11 });
});

// ═══ A. El encabezado armado ═══════════════════════════════════════════════
const HOY_VENTAS = [v(HOY, '10:00', 500), v(HOY, '11:00', 700), v(HOY, '14:20', 300)];
// Lo que lee pantalla.js: hoy y los 7 días anteriores; la historia, los 28 anteriores.
const OCHO = [...HISTORIA, ...HOY_VENTAS].filter((x) => x.fecha >= sumarDias(HOY, -7) && x.fecha <= HOY);
const HIST = HISTORIA.filter((x) => x.fecha >= sumarDias(HOY, -28) && x.fecha < HOY);
const armar = (horaCorte, ventas = OCHO, reglas = REGLAS) => armarEncabezado({
  base: armarComoVa({ negocio: NEGOCIO, ventas, hoy: HOY, horaCorte, umbralGrande: UMBRAL }),
  completo: armarComoVa({ negocio: NEGOCIO, ventas, hoy: HOY, horaCorte: '23:59', umbralGrande: UMBRAL }),
  historia: HIST, reglas, umbralGrande: UMBRAL,
});

await t('A1. con ventas en curso sale lo de siempre TAL CUAL (cada campo de antes, idéntico), más el momento', () => {
  const base = armarComoVa({ negocio: NEGOCIO, ventas: OCHO, hoy: HOY, horaCorte: '10:20', umbralGrande: UMBRAL });
  const c = armar('10:20');
  for (const k of Object.keys(base)) assert.deepStrictEqual(c[k], base[k], `cambió «${k}»`);
  assert.deepStrictEqual([c.version, c.momento, c.ayer, c.esperado, c.resumen], [2, 'en_curso', null, null, null]);
  assert.strictEqual(c.actual.venta, 500);
});

await t('A2. antes de abrir: el cierre de ayer y lo esperado (nunca $0 como cifra principal)', () => {
  const c = armar('06:45', OCHO.filter((x) => x.fecha !== HOY));
  assert.deepStrictEqual([c.momento, c.estado.tipo, c.estado.abre, c.plural], ['antes', 'antes_de_abrir', '7:30', 'sábados']);
  assert.deepStrictEqual([c.ayer.fecha, c.ayer.actual.venta, c.ayer.cambioPct], ['2026-11-27', 500, 25]);
  assert.deepStrictEqual([c.esperado.venta, c.esperado.min, c.esperado.max, c.esperado.pico], [1000, 800, 1400, { desde: 10, hasta: 12 }]);
  assert.strictEqual(c.resumen, null);
});

await t('A3. una hora después del cierre: el resumen del día completo, +50 % contra el sábado pasado y +50 % contra lo esperado', () => {
  const c = armar('15:40');
  assert.deepStrictEqual([c.momento, c.estado.cerro], ['cerrado', '14:30']);
  const r = c.resumen;
  assert.deepStrictEqual([r.actual.venta, r.actual.tickets, r.antes.venta, r.antes.tickets, r.cambioPct, r.comparadoCon], [1500, 3, 1000, 3, 50, 'sábado']);
  assert.strictEqual(r.contraEsperadoPct, 50);
  assert.strictEqual(c.esperado.venta, 1000);
  // El resumen compara el día COMPLETO: una venta de la semana pasada a las 14:00 cuenta aunque el corte de «a esta hora» fuera antes.
  assert.ok(r.porHora.every((h) => h.hoy !== null));
  assert.strictEqual(c.ayer, null);
});

await t('A4. un día que no abre: el cierre de ayer, sin lo esperado; un festivo hoy también', () => {
  const festivo = conCierre(REGLAS, { fecha: HOY, motivo: 'Festivo' });
  const c = armar('10:00', OCHO.filter((x) => x.fecha !== HOY), festivo);
  assert.deepStrictEqual([c.momento, c.ayer.fecha, c.esperado, c.resumen], ['no_abre', '2026-11-27', null, null]);
  assert.deepStrictEqual(c.estado.proximo, { fecha: '2026-11-29', dia: 'domingo', esManana: true, apertura: '7:30' });
});

await t('A5. sin horario y sin ventas hoy: «todavía no hay ventas hoy», con ayer y lo esperado', () => {
  const c = armar('09:00', OCHO.filter((x) => x.fecha !== HOY), null);
  assert.deepStrictEqual([c.momento, c.estado.tipo, c.estado.conHorario], ['antes', 'sin_ventas', false]);
  assert.ok(c.ayer && c.esperado);
});

await t('A6. el resumen compara contra el día pasado COMPLETO: un cobro tardío del sábado pasado (15:50) cuenta aunque sean las 15:40', () => {
  const tarde = [...OCHO, v('2026-11-21', '15:50', 100)];
  const c = armar('15:40', tarde);
  assert.strictEqual(c.momento, 'cerrado');
  assert.deepStrictEqual([c.resumen.antes.venta, c.resumen.antes.tickets, c.resumen.cambioPct], [1100, 4, 36.4]);
  // «A esta hora» (lo de siempre) no lo cuenta todavía.
  assert.deepStrictEqual([c.antes.venta, c.antes.tickets], [1000, 3]);
});

// ═══ F. Formatos ═══════════════════════════════════════════════════════════
await t('F1. horas legibles, minutos, plurales y el nombre de la bandera', () => {
  assert.strictEqual(BANDERA_ENCABEZADO, 'asistente_restaurante_encabezado_v2');
  assert.deepStrictEqual([horaLegible(450), horaLegible(870), horaLegible(0), horaLegible(1440)], ['7:30', '14:30', '0:00', '0:00']);
  assert.deepStrictEqual([aMinutos('07:30'), aMinutos('7:30'), aMinutos('24:00'), aMinutos('7:75'), aMinutos(''), aMinutos(null)], [450, 450, 1440, null, null, null]);
  assert.deepStrictEqual(['sábado', 'domingo', 'lunes', 'miércoles'].map(pluralDia), ['sábados', 'domingos', 'lunes', 'miércoles']);
  const r = resumenDia(SABADOS, '2026-10-31', UMBRAL);
  assert.deepStrictEqual([r.venta, r.tickets, r.grandes, r.grandesVenta, r.promedio, r.ultima], [800, 3, 1, 1000, 266.67, '12:00']);
});

console.log(`\n${pasadas} pasadas, ${fallidas} fallidas`);
if (fallidas) { for (const f of fallos) console.log(`  · ${f}`); process.exit(1); }
