// ASISTENTE DEL RESTAURANTE, Fase 5: las cuentas de «Pregúntale al asistente»
// (sin base).
//
// Con ventas INVENTADAS y resultados sacados a mano se comprueba:
//   · los periodos que calcula Xabor (la IA solo los nombra): hoy, ayer, un
//     día por su nombre, una fecha, semanas de lunes a domingo, meses (con
//     febrero y cambio de año), el corte a la hora en curso y los límites;
//   · las 8 consultas, cifra por cifra: venta de un periodo, un día contra el
//     de la semana anterior (canal, franja de 2 horas y platillo, sin envíos),
//     por canal, por platillo, por categoría, por hora, por día de la semana
//     y clientes (solo cuántos, nunca quiénes);
//   · las sugeridas («¿Por qué bajó la venta el martes?» sale solo si un día
//     bajó al menos 10 %) y que una sugerida vieja ya no se acepta;
//   · lo que la IA puede elegir: todo lo que no esté en las listas cerradas
//     es «no entendí», y los campos de más se ignoran;
//   · la revisión de la frase de la IA: cifras que no están, «porque», largo.
import assert from 'assert';
import {
  CONSULTAS, PERIODOS, resolverPeriodo, enRango, sumar, diaCorto, diaLargo, rangoTxt,
  ventaPeriodo, compararDia, porCanal, porProducto, porCategoria, porHora, porDiaSemana, clientes,
  sugeridas, eleccionDeSugerida, SUGERIDAS_FIJAS, DIAS_ATRAS,
} from '../src/asistenteRestaurante/consultas.js';
import {
  ESQUEMA_ELEGIR, ESQUEMA_REDACTAR, eleccionDeIA, limpiarPregunta, faltasDeFrases, respuestaNoSePuede,
  LARGO_PREGUNTA, MOTIVOS_NO_SE_PUEDE,
} from '../src/asistenteRestaurante/preguntas.js';
import { FRASES_CAUSALES } from '../src/asistenteRestaurante/reglas.js';

let pasadas = 0, fallidas = 0; const fallos = [];
async function t(nombre, fn) {
  if (process.env.CASOS && !new RegExp(process.env.CASOS).test(nombre)) return;
  try { await fn(); console.log(`  OK  ${nombre}`); pasadas++; }
  catch (e) { console.log(`FALLO ${nombre}: ${e.message}`); fallidas++; fallos.push(`${nombre}: ${e.message}`); }
}

const HOY = '2026-11-30'; // lunes
const v = (fecha, hora, neta, extra = {}) => ({ clase: 'venta', fecha, hora, neta, canal_etiqueta: 'Mostrador', ...extra });
const rango = (p, hoy = HOY, hora = '13:30') => resolverPeriodo(p, { hoy, hora });
const plano = (r) => JSON.stringify(r);

console.log('\n▶ Fase 5: cuentas de «Pregúntale al asistente»');

// ─── Periodos ─────────────────────────────────────────────────────────────
await t('P1 hoy: hasta la hora en curso, contra el mismo día de la semana pasada a la misma hora', () => {
  const r = rango({ periodo: 'hoy' });
  assert.deepStrictEqual([r.desde, r.hasta, r.corte], [HOY, HOY, '13:30']);
  assert.deepStrictEqual([r.anterior.desde, r.anterior.hasta, r.anterior.corte], ['2026-11-23', '2026-11-23', '13:30']);
  assert.strictEqual(r.etiqueta, 'hoy hasta las 13:30');
  assert.strictEqual(r.anterior.etiqueta, 'el lunes 23 hasta las 13:30');
});

await t('P2 ayer y un día por su nombre: el último antes de hoy, contra 7 días antes', () => {
  const a = rango({ periodo: 'ayer' });
  assert.deepStrictEqual([a.desde, a.hasta, a.corte, a.anterior.desde], ['2026-11-29', '2026-11-29', null, '2026-11-22']);
  assert.strictEqual(a.etiqueta, 'ayer, domingo 29 de noviembre');
  assert.strictEqual(rango({ periodo: 'dia', dia: 2 }).desde, '2026-11-24', 'martes');
  assert.strictEqual(rango({ periodo: 'dia', dia: 1 }).desde, '2026-11-23', 'lunes: el de la semana pasada, no hoy');
  assert.strictEqual(rango({ periodo: 'dia', dia: 0 }).desde, '2026-11-29', 'domingo = ayer');
  assert.strictEqual(rango({ periodo: 'dia', dia: 0 }).etiqueta, 'ayer, domingo 29 de noviembre');
  assert.strictEqual(rango({ periodo: 'dia', dia: 2 }).etiqueta, 'el martes 24 de noviembre');
  assert.strictEqual(rango({ periodo: 'dia', dia: 7 }), null);
  assert.strictEqual(rango({ periodo: 'dia', dia: '2' }), null, 'el día va como número');
});

await t('P3 una fecha: entre hoy y 119 días atrás; hoy es «hoy»; inválidas = null', () => {
  assert.strictEqual(rango({ periodo: 'fecha', fecha: '2026-11-17' }).anterior.desde, '2026-11-10');
  assert.strictEqual(rango({ periodo: 'fecha', fecha: HOY }).corte, '13:30');
  assert.strictEqual(DIAS_ATRAS, 119);
  assert.ok(rango({ periodo: 'fecha', fecha: '2026-08-03' }), 'hoy − 119');
  assert.strictEqual(rango({ periodo: 'fecha', fecha: '2026-08-02' }), null, 'hoy − 120');
  assert.strictEqual(rango({ periodo: 'fecha', fecha: '2026-12-01' }), null, 'futuro');
  assert.strictEqual(rango({ periodo: 'fecha', fecha: '2026-02-30' }), null, 'no existe');
  assert.strictEqual(rango({ periodo: 'fecha', fecha: "2026-11-17' OR 1=1" }), null);
});

await t('P4 semanas de lunes a domingo; esta semana con corte; últimos 7 y 28 sin hoy', () => {
  const jueves = '2026-11-26';
  const s = rango({ periodo: 'esta_semana' }, jueves);
  assert.deepStrictEqual([s.desde, s.hasta, s.corte, s.anterior.desde, s.anterior.hasta, s.anterior.corte],
    ['2026-11-23', jueves, '13:30', '2026-11-16', '2026-11-19', '13:30']);
  const p = rango({ periodo: 'semana_pasada' }, jueves);
  assert.deepStrictEqual([p.desde, p.hasta, p.anterior.desde, p.anterior.hasta], ['2026-11-16', '2026-11-22', '2026-11-09', '2026-11-15']);
  const u7 = rango({ periodo: 'ultimos_7' });
  assert.deepStrictEqual([u7.desde, u7.hasta, u7.anterior.desde, u7.anterior.hasta], ['2026-11-23', '2026-11-29', '2026-11-16', '2026-11-22']);
  const u28 = rango({ periodo: 'ultimos_28' });
  assert.deepStrictEqual([u28.desde, u28.hasta, u28.anterior.desde, u28.anterior.hasta], ['2026-11-02', '2026-11-29', '2026-10-05', '2026-11-01']);
});

await t('P5 meses: los mismos días del mes anterior (febrero corto) y cambio de año', () => {
  const m = rango({ periodo: 'este_mes' }, '2026-03-31');
  assert.deepStrictEqual([m.desde, m.hasta, m.anterior.desde, m.anterior.hasta], ['2026-03-01', '2026-03-31', '2026-02-01', '2026-02-28']);
  assert.strictEqual(m.anterior.etiqueta, 'los mismos días de febrero');
  const p = rango({ periodo: 'mes_pasado' }, '2026-03-05');
  assert.deepStrictEqual([p.desde, p.hasta, p.anterior.desde, p.anterior.hasta], ['2026-02-01', '2026-02-28', '2026-01-01', '2026-01-31']);
  assert.deepStrictEqual([p.etiqueta, p.anterior.etiqueta], ['en febrero', 'en enero']);
  const e = rango({ periodo: 'mes_pasado' }, '2026-01-10');
  assert.deepStrictEqual([e.desde, e.hasta, e.anterior.desde, e.anterior.hasta], ['2025-12-01', '2025-12-31', '2025-11-01', '2025-11-30']);
});

await t('P6 periodo desconocido, hoy u hora inválidos = null', () => {
  assert.strictEqual(rango({ periodo: 'siempre' }), null);
  assert.strictEqual(rango({}), null);
  assert.strictEqual(resolverPeriodo({ periodo: 'hoy' }, { hoy: HOY, hora: '25:00' }), null);
  assert.strictEqual(resolverPeriodo({ periodo: 'hoy' }, { hoy: '30/11/2026', hora: '10:00' }), null);
  assert.deepStrictEqual(PERIODOS, ['hoy', 'ayer', 'dia', 'fecha', 'esta_semana', 'semana_pasada', 'ultimos_7', 'ultimos_28', 'este_mes', 'mes_pasado']);
});

await t('P7 textos de fechas', () => {
  assert.strictEqual(diaCorto('2026-11-24'), 'martes 24');
  assert.strictEqual(diaLargo('2026-11-24'), 'martes 24 de noviembre');
  assert.strictEqual(rangoTxt('2026-11-16', '2026-11-22'), 'del 16 al 22 de noviembre');
  assert.strictEqual(rangoTxt('2026-10-28', '2026-11-03'), 'del 28 de octubre al 3 de noviembre');
  assert.strictEqual(rangoTxt('2026-11-24', '2026-11-24'), 'martes 24 de noviembre');
});

await t('P8 el corte solo aplica al último día y solo cuentan las ventas', () => {
  const ventas = [
    v(HOY, '12:00', 100), v(HOY, '13:30', 50), v(HOY, '13:31', 999),
    { ...v(HOY, '10:00', 500), clase: 'cancelado' }, { ...v(HOY, '10:00', 70), clase: 'por_cobrar' },
  ];
  assert.deepStrictEqual(sumar(ventas, rango({ periodo: 'hoy' })), { venta: 150, tickets: 2, promedio: 75 });
  const s = rango({ periodo: 'esta_semana' }, '2026-11-26');
  assert.strictEqual(enRango(v('2026-11-24', '20:00', 1), s), true, 'un día anterior va completo');
  assert.strictEqual(enRango(v('2026-11-26', '20:00', 1), s), false, 'hoy, después de la hora');
  assert.strictEqual(enRango(v('2026-11-22', '09:00', 1), s), false, 'antes del lunes');
});

// ─── Las 8 consultas ──────────────────────────────────────────────────────
await t('C1 venta de un periodo contra el anterior', () => {
  const r = rango({ periodo: 'ultimos_7' });
  const ventas = [v('2026-11-23', '10:00', 100), v('2026-11-25', '10:00', 200), v('2026-11-29', '21:00', 300),
    v('2026-11-16', '10:00', 250), v('2026-11-22', '10:00', 250), v(HOY, '09:00', 5000), v('2026-11-15', '10:00', 7000)];
  const a = ventaPeriodo(ventas, r);
  assert.strictEqual(a.principal, 'Los últimos 7 días vendiste $600 en 3 tickets');
  assert.deepStrictEqual(a.cifra, { valor: '+20 %', nota: 'contra los 7 días anteriores', tono: 'sube' });
  assert.strictEqual(a.frase, 'Los 7 días anteriores fueron $500 en 2 tickets. El ticket promedio pasó de $250 a $200.');
  assert.deepStrictEqual(a.numeros.map((n) => n.v), ['$600', '3', '$200']);
  const vacio = ventaPeriodo([], r);
  assert.strictEqual(vacio.sinDatos, true);
});

const DIA_ACTUAL = [
  v('2026-11-24', '13:10', 300, { canal_etiqueta: 'WhatsApp' }), v('2026-11-24', '13:40', 200, { canal_etiqueta: 'WhatsApp' }),
  v('2026-11-24', '19:00', 500),
];
const DIA_ANTES = [
  v('2026-11-17', '13:10', 600, { canal_etiqueta: 'WhatsApp' }), v('2026-11-17', '14:20', 600, { canal_etiqueta: 'WhatsApp' }),
  v('2026-11-17', '19:00', 500),
];
const PRODUCTOS = {
  actual: { productos: [{ clave: 'p1', nombre: 'Chilaquiles', venta: 300 }, { clave: 'p2', nombre: 'Café', venta: 200 }, { clave: 'e', nombre: 'Envío', venta: 50 }] },
  antes: { productos: [{ clave: 'p1', nombre: 'Chilaquiles', venta: 900 }, { clave: 'p2', nombre: 'Café', venta: 100 }, { clave: 'e', nombre: 'Envío', venta: 2000 }] },
};

await t('C2 un día contra el de la semana anterior: dónde estuvo la diferencia, nunca por qué', () => {
  const r = rango({ periodo: 'fecha', fecha: '2026-11-24' });
  const a = compararDia([...DIA_ACTUAL, ...DIA_ANTES], r, PRODUCTOS);
  assert.strictEqual(a.principal, 'El martes 24 vendiste $1,000: $700 menos que el martes 17');
  assert.deepStrictEqual(a.cifra, { valor: '−41.2 %', nota: 'contra el martes 17', tono: 'baja' });
  assert.strictEqual(a.frase, 'La diferencia estuvo sobre todo en WhatsApp ($700 menos) y entre las 13:00 y las 15:00 ($700 menos). Mostrador vendió casi lo mismo que el martes 17.');
  const plat = a.numeros.find((n) => n.e.startsWith('Platillo'));
  assert.deepStrictEqual(plat, { e: 'Platillo que más bajó', v: 'Chilaquiles', a: '−$600' }, 'el envío bajó más, pero no es platillo');
  assert.ok(a.numeros.some((n) => n.e === 'De 13:00 a 15:00' && n.v === '$500' && n.a === 'antes $1,200'));
  assert.match(a.nota, /no por qué/);
  assert.ok(!FRASES_CAUSALES.test(`${a.principal} ${a.frase}`), 'sin lenguaje de causa');
});

await t('C2b un día que subió y un día igual', () => {
  const r = rango({ periodo: 'fecha', fecha: '2026-11-24' });
  const sube = compararDia([v('2026-11-24', '10:00', 800), v('2026-11-17', '10:00', 500)], r);
  assert.strictEqual(sube.principal, 'El martes 24 vendiste $800: $300 más que el martes 17');
  assert.strictEqual(sube.cifra.tono, 'sube');
  const igual = compararDia([v('2026-11-24', '10:00', 500), v('2026-11-17', '12:00', 500)], r);
  assert.strictEqual(igual.principal, 'El martes 24 vendiste $500, lo mismo que el martes 17');
  assert.strictEqual(igual.frase, 'Vendiste lo mismo que ese día de la semana anterior.');
});

await t('C3 por canal: el más fuerte, su parte y el que más cambió', () => {
  const r = rango({ periodo: 'ultimos_7' });
  const W = { canal_etiqueta: 'WhatsApp' }; const R = { canal_etiqueta: 'Rappi' };
  const ventas = [
    v('2026-11-23', '10:00', 300, W), v('2026-11-24', '10:00', 300, W), v('2026-11-25', '10:00', 300), v('2026-11-26', '10:00', 100, R),
    v('2026-11-16', '10:00', 400, W), v('2026-11-17', '10:00', 300), v('2026-11-18', '10:00', 300, R),
  ];
  const a = porCanal(ventas, r);
  assert.strictEqual(a.principal, 'Los últimos 7 días, WhatsApp fue tu canal más fuerte: $600 de $1,000');
  assert.strictEqual(a.cifra.valor, '60 %');
  assert.strictEqual(a.frase, 'Le sigue Mostrador con $300 (30 %). Contra los 7 días anteriores, el que más cambió es WhatsApp (+$200); la venta total quedó igual.');
  assert.deepStrictEqual(a.numeros.map((n) => `${n.e} ${n.v} ${n.a}`), [
    'WhatsApp $600 antes $400', 'Mostrador $300 antes $300', 'Rappi $100 antes $300', 'Total $1,000 antes $1,000']);
});

const REPORTE = {
  productos: [
    { nombre: 'Chilaquiles', unidades: 40, venta: 4000, tickets: 35 }, { nombre: 'Café', unidades: 5, venta: 250, tickets: 5 },
    { nombre: 'Agua', unidades: 5, venta: 150, tickets: 5 }, { nombre: 'Envío', unidades: 1, venta: 30, tickets: 1 },
    { nombre: 'Pan', unidades: 0, venta: 0, tickets: 0 },
  ],
  sin_movimiento: { productos: [{ nombre: 'Tamal', unidades: 0 }, { nombre: 'Envío a domicilio', unidades: 0 }] },
  categorias: [
    { nombre: 'Desayunos', venta: 3000, unidades: 30, tickets: 20 }, { nombre: 'Bebidas', venta: 1000, unidades: 50, tickets: 40 },
    { nombre: 'Envíos', venta: 500, unidades: 10, tickets: 10 }, { nombre: 'Postres', venta: 0, unidades: 0, tickets: 0 },
  ],
};

await t('C4 por platillo: menos y más vendidos, sin envíos, con los del menú sin venta', () => {
  const r = rango({ periodo: 'ultimos_28' });
  const menos = porProducto(REPORTE, r, 'menos');
  assert.strictEqual(menos.principal, 'Agua es el que menos se vendió las últimas 4 semanas: 5 piezas, $150');
  assert.strictEqual(menos.frase, 'Le siguen Café (5 piezas) y Chilaquiles (40 piezas). Además, un platillo del menú no se vendió: Tamal.');
  assert.ok(!plano(menos).includes('Envío'), 'nunca el envío');
  const mas = porProducto(REPORTE, r, 'mas');
  assert.strictEqual(mas.principal, 'Chilaquiles es el que más se vendió las últimas 4 semanas: 40 piezas, $4,000');
  assert.ok(!mas.frase.includes('Tamal'), 'los sin venta solo en «menos»');
});

await t('C5 por categoría: su parte de la venta de productos, sin envíos ni vacías', () => {
  const a = porCategoria(REPORTE, rango({ periodo: 'ultimos_28' }));
  assert.strictEqual(a.principal, 'Desayunos es tu categoría más fuerte las últimas 4 semanas: $3,000');
  assert.strictEqual(a.cifra.valor, '75 %');
  assert.strictEqual(a.frase, 'Le sigue Bebidas (25 %).');
  assert.deepStrictEqual(a.numeros.map((n) => n.e), ['Desayunos', 'Bebidas']);
});

await t('C6 por hora: promedio por día con ventas, las 3 más altas y la gráfica completa', () => {
  const ventas = [
    v('2026-11-10', '13:05', 100), v('2026-11-10', '13:50', 100), v('2026-11-10', '14:10', 200), v('2026-11-10', '19:00', 100),
    v('2026-11-11', '13:20', 150), v('2026-11-11', '13:25', 150), v('2026-11-11', '19:30', 100),
    v(HOY, '13:00', 9999), v('2026-11-11', 'xx', 9999),
  ];
  const a = porHora(ventas, rango({ periodo: 'ultimos_28' }));
  assert.strictEqual(a.principal, 'De 13:00 a 14:00 es tu hora con más pedidos: 2 en promedio');
  assert.strictEqual(a.frase, 'Le siguen de 19:00 a 20:00, con 1, y de 14:00 a 15:00, con 0.5. Conté 2 días con ventas.');
  assert.deepStrictEqual(a.grafica.map((g) => `${g.hora}=${g.valor}${g.top ? '*' : ''}`),
    ['13:00=2*', '14:00=0.5*', '15:00=0', '16:00=0', '17:00=0', '18:00=0', '19:00=1*']);
  assert.ok(a.numeros.some((n) => n.e === 'De 13:00 a 14:00' && n.v === '2 pedidos' && n.a === '$250 por día'));
  assert.match(a.nota, /no turnos/);
});

await t('C7 por día de la semana: promedio de las 4 semanas completas', () => {
  const ventas = [
    v('2026-11-02', '10:00', 1000), v('2026-11-09', '10:00', 1000),
    v('2026-11-06', '10:00', 2000), v('2026-11-13', '10:00', 2000), v('2026-11-20', '10:00', 3000), v('2026-11-27', '10:00', 3000),
    v(HOY, '10:00', 99999), v('2026-11-01', '10:00', 99999),
  ];
  const a = porDiaSemana(ventas, { hoy: HOY });
  assert.strictEqual(a.principal, 'El viernes es tu mejor día: $2,500 en promedio');
  assert.strictEqual(a.frase, 'Le sigue el lunes con $1,000. Sin ventas: domingo, martes, miércoles, jueves, sábado.');
  assert.deepStrictEqual(a.numeros.map((n) => `${n.e} ${n.v} ${n.a}`), ['Lunes $1,000 2 días · 1 ticket', 'Viernes $2,500 4 días · 1 ticket']);
  const tres = porDiaSemana([...ventas, v('2026-11-04', '10:00', 400)], { hoy: HOY });
  assert.strictEqual(tres.frase.split('.')[0], 'Le sigue el lunes con $1,000; el más flojo es el miércoles con $400');
});

await t('C8 clientes: cuántos, nuevos y frecuentes que no volvieron; nunca nombres', () => {
  const c = (id, fecha, primera) => v(fecha, '10:00', 100, { cliente_id: id, cliente_primera: primera, cliente_nombre: 'Fulana Inventada' });
  const ventas = [
    c('c1', '2026-11-24', '2026-11-24'), c('c1', '2026-11-25', '2026-11-24'), c('c2', '2026-11-26', '2026-10-01'),
    v('2026-11-27', '10:00', 100),
    c('c2', '2026-10-05', '2026-10-01'), c('c2', '2026-10-20', '2026-10-01'), c('c2', '2026-11-10', '2026-10-01'),
    c('c3', '2026-10-01', '2026-09-01'), c('c3', '2026-10-15', '2026-09-01'), c('c3', '2026-11-01', '2026-09-01'),
    c('c4', '2026-10-01', '2026-09-01'), c('c4', '2026-10-02', '2026-09-01'),
    c('c5', '2026-09-23', '2026-09-01'), c('c5', '2026-09-23', '2026-09-01'), c('c5', '2026-11-20', '2026-09-01'),
  ];
  const a = clientes(ventas, rango({ periodo: 'ultimos_7' }));
  assert.strictEqual(a.principal, 'Los últimos 7 días te compraron 2 clientes con teléfono; 1 fue nuevo');
  assert.strictEqual(a.frase, '75 % de los tickets tienen cliente con teléfono. De 2 clientes frecuentes de antes, 1 no ha vuelto en este periodo.');
  assert.ok(!plano(a).includes('Fulana'), 'sin nombres');
  assert.ok(!/c[1-5]/.test(plano({ ...a, valores: [] })), 'sin identificadores');
});

await t('C9 la lista cerrada de consultas', () => {
  assert.deepStrictEqual(CONSULTAS, ['venta_periodo', 'comparar_dia', 'por_canal', 'por_producto', 'por_categoria', 'por_hora', 'por_dia_semana', 'clientes']);
});

// ─── Sugeridas ────────────────────────────────────────────────────────────
await t('S1 «¿Por qué bajó…?» solo si un día bajó al menos 10 %; el peor de los últimos 6', () => {
  const ventas = [v('2026-11-24', '10:00', 1000), v('2026-11-17', '10:00', 2000), v('2026-11-27', '10:00', 800), v('2026-11-20', '10:00', 1000)];
  const s = sugeridas(ventas, { hoy: HOY });
  assert.strictEqual(s.length, 4);
  assert.deepStrictEqual(s[0], { id: 'bajo:2026-11-24', texto: '¿Por qué bajó la venta el martes?' });
  assert.deepStrictEqual(s.slice(1).map((x) => x.id), SUGERIDAS_FIJAS.map((x) => x.id));
  assert.ok(!('eleccion' in s[1]), 'al panel solo va id y texto');
  const ayer = sugeridas([v('2026-11-29', '10:00', 700), v('2026-11-22', '10:00', 1000)], { hoy: HOY });
  assert.strictEqual(ayer[0].texto, '¿Por qué bajó la venta ayer?');
  const poco = sugeridas([v('2026-11-29', '10:00', 910), v('2026-11-22', '10:00', 1000)], { hoy: HOY });
  assert.deepStrictEqual(poco[0], { id: 'semana_pasada', texto: '¿Cómo me fue la semana pasada?' });
  const lejos = sugeridas([v('2026-11-23', '10:00', 100), v('2026-11-16', '10:00', 1000)], { hoy: HOY });
  assert.strictEqual(lejos[0].id, 'semana_pasada', 'hace 7 días ya no cuenta');
});

await t('S2 una sugerida se convierte en su consulta; una vieja o inventada no', () => {
  assert.deepStrictEqual(eleccionDeSugerida('bajo:2026-11-24', { hoy: HOY }),
    { texto: '¿Por qué bajó la venta el martes?', eleccion: { consulta: 'comparar_dia', periodo: 'fecha', fecha: '2026-11-24' } });
  assert.strictEqual(eleccionDeSugerida('bajo:2026-11-23', { hoy: HOY }), null, 'hace 7 días');
  assert.strictEqual(eleccionDeSugerida(`bajo:${HOY}`, { hoy: HOY }), null, 'hoy');
  assert.strictEqual(eleccionDeSugerida('bajo:2026-11-31', { hoy: HOY }), null);
  assert.deepStrictEqual(eleccionDeSugerida('semana_pasada', { hoy: HOY }).eleccion, { consulta: 'venta_periodo', periodo: 'semana_pasada' });
  assert.deepStrictEqual(eleccionDeSugerida('horas', { hoy: HOY }).eleccion, { consulta: 'por_hora', periodo: 'ultimos_28' });
  for (const id of ['x', '', null, 42, 'a'.repeat(41), '__proto__', 'constructor']) assert.strictEqual(eleccionDeSugerida(id, { hoy: HOY }), null, String(id));
  const e = eleccionDeSugerida('menos_vendidos', { hoy: HOY });
  e.eleccion.orden = 'mas';
  assert.strictEqual(SUGERIDAS_FIJAS[0].eleccion.orden, 'menos', 'la lista fija no se toca');
});

// ─── Lo que la IA puede elegir ────────────────────────────────────────────
await t('I1 todo lo que no está en las listas cerradas es «no entendí»', () => {
  assert.deepStrictEqual(eleccionDeIA({ consulta: 'no_se_puede', motivo: 'otra_sucursal' }), { noSePuede: 'otra_sucursal' });
  assert.deepStrictEqual(eleccionDeIA({ consulta: 'no_se_puede', motivo: 'borrar' }), { noSePuede: 'no_entiendo' });
  assert.deepStrictEqual(eleccionDeIA({ consulta: 'SELECT * FROM pedidos_activos' }), { noSePuede: 'no_entiendo' });
  for (const d of [null, undefined, [], 'venta_periodo', 7]) assert.deepStrictEqual(eleccionDeIA(d), { noSePuede: 'no_entiendo' });
  assert.deepStrictEqual(eleccionDeIA({ consulta: 'venta_periodo', periodo: 'dia', dia: 'ninguno' }), { noSePuede: 'no_entiendo' });
  assert.deepStrictEqual(eleccionDeIA({ consulta: 'venta_periodo', periodo: 'fecha', fecha: 'ayer' }), { noSePuede: 'no_entiendo' });
  assert.deepStrictEqual(MOTIVOS_NO_SE_PUEDE, ['otro_tema', 'otra_sucursal', 'no_entiendo', 'muy_atras']);
});

await t('I2 periodos por omisión, un «por qué bajó» de varios días y campos de más', () => {
  assert.deepStrictEqual(eleccionDeIA({ consulta: 'comparar_dia', periodo: 'semana_pasada' }), { consulta: 'venta_periodo', periodo: 'semana_pasada' });
  assert.deepStrictEqual(eleccionDeIA({ consulta: 'comparar_dia', periodo: 'ninguno' }), { consulta: 'comparar_dia', periodo: 'ayer' });
  assert.deepStrictEqual(eleccionDeIA({ consulta: 'por_hora', periodo: 'ninguno' }), { consulta: 'por_hora', periodo: 'ultimos_28' });
  assert.deepStrictEqual(eleccionDeIA({ consulta: 'venta_periodo', periodo: 'dia', dia: 'martes' }), { consulta: 'venta_periodo', periodo: 'dia', dia: 2 });
  assert.deepStrictEqual(eleccionDeIA({ consulta: 'por_producto', periodo: 'este_mes', orden: 'mas' }), { consulta: 'por_producto', periodo: 'este_mes', orden: 'mas' });
  assert.deepStrictEqual(eleccionDeIA({ consulta: 'por_producto', periodo: 'este_mes', orden: 'x' }).orden, 'menos');
  const raro = eleccionDeIA({ consulta: 'clientes', periodo: 'ayer', negocio_id: 'otro', sql: 'DROP', motivo: 'ninguno' });
  assert.deepStrictEqual(raro, { consulta: 'clientes', periodo: 'ayer' });
});

await t('I3 el formato que se le pide a la IA es de listas cerradas, sin campos libres de más', () => {
  assert.strictEqual(ESQUEMA_ELEGIR.additionalProperties, false);
  assert.deepStrictEqual(ESQUEMA_ELEGIR.properties.consulta.enum, [...CONSULTAS, 'no_se_puede']);
  assert.deepStrictEqual(ESQUEMA_ELEGIR.properties.periodo.enum, [...PERIODOS, 'ninguno']);
  const libres = Object.entries(ESQUEMA_ELEGIR.properties).filter(([, p]) => !p.enum).map(([k]) => k);
  assert.deepStrictEqual(libres, ['fecha'], 'solo la fecha es texto, y la valida Xabor');
  assert.strictEqual(ESQUEMA_REDACTAR.additionalProperties, false);
  assert.ok(!plano(ESQUEMA_ELEGIR).includes('negocio'), 'la IA no elige la sucursal');
});

await t('I4 la pregunta escrita: sin saltos, hasta 200 letras', () => {
  assert.strictEqual(limpiarPregunta('  ¿Cuánto\n\nvendí   ayer?\t'), '¿Cuánto vendí ayer?');
  assert.strictEqual(limpiarPregunta('a'.repeat(LARGO_PREGUNTA)).length, 200);
  assert.strictEqual(limpiarPregunta('a'.repeat(LARGO_PREGUNTA + 1)), null);
  for (const x of ['', '   ', null, 5, { a: 1 }]) assert.strictEqual(limpiarPregunta(x), null);
});

await t('I5 la frase de la IA: solo cifras que están, sin «porque», sin datos personales, corta', () => {
  const r = rango({ periodo: 'ultimos_7' });
  const a = ventaPeriodo([v('2026-11-23', '10:00', 100), v('2026-11-25', '10:00', 200), v('2026-11-29', '21:00', 300),
    v('2026-11-16', '10:00', 250), v('2026-11-22', '10:00', 250)], r);
  assert.deepStrictEqual(faltasDeFrases('Vendiste $100 más que los 7 días anteriores, con un ticket promedio de $200.', a), []);
  assert.ok(faltasDeFrases('Vendiste $900 más.', a).some((f) => f.startsWith('cifra')), 'cifra inventada');
  assert.ok(faltasDeFrases('Subió porque hubo partido.', a).includes('lenguaje causal'));
  assert.ok(faltasDeFrases('Le escribió 8781234567.', a).length, 'teléfono');
  assert.ok(faltasDeFrases(`Bien. ${'a'.repeat(300)}`, a).some((f) => f.startsWith('más de')));
  assert.ok(faltasDeFrases('Bien.\nMuy bien.', a).includes('salto de línea'));
});

await t('I6 lo que no se puede contestar lo dice, sin números', () => {
  const o = respuestaNoSePuede('otra_sucursal', { sucursal: 'Sucursal Prueba' });
  assert.strictEqual(o.principal, 'Aquí solo veo las ventas de Sucursal Prueba');
  for (const m of MOTIVOS_NO_SE_PUEDE) {
    const x = respuestaNoSePuede(m, { sucursal: 'S' });
    assert.ok(x.principal && x.frase, m);
    assert.deepStrictEqual([x.cifra, x.numeros.length], [null, 0], m);
  }
  assert.strictEqual(respuestaNoSePuede('otro_tema', { sucursal: 'S' }).principal, 'Eso no está en las ventas de Xabor');
});

console.log(`\n${pasadas} pasadas, ${fallidas} fallidas`);
if (fallidas) { console.log(fallos.join('\n')); process.exit(1); }
