// Asistente del restaurante, Mejora 3 (plan aprobado por el dueño el
// 28-nov-2026, Fase 3 del plan de mejoras): «Cómo va el día» útil a
// cualquier hora, en cuatro momentos.
//
//   · antes:    antes de abrir, o abierto y todavía sin ventas. En vez de
//               «$0», el cierre de ayer (venta, tickets y ticket promedio
//               contra el mismo día de la semana anterior) y lo que se espera
//               hoy (el promedio de los últimos 4 días iguales, su rango y las
//               dos horas seguidas que más venden).
//   · en_curso: con ventas. EXACTAMENTE la vista de antes (pantalla.js).
//   · cerrado:  una hora después del cierre: el resumen del día completo
//               contra el mismo día de la semana pasada y contra lo esperado.
//   · no_abre:  un día que la sucursal no abre (desmarcado en el horario o
//               con un día cerrado capturado): el cierre de ayer.
//
// Sin horario capturado, decide por las ventas: sin ventas, «antes»; con
// ventas, «en curso»; y el resumen, una hora después de la venta más tardía
// de los días que dan lo esperado.
//
// Las cifras las calcula Xabor con las mismas ventas y la misma cuenta del
// encabezado de siempre (datos.normalizarVenta; pedidos grandes aparte), solo
// de UNA sucursal. Aquí no hay IA. Los días se cuentan por fecha de
// calendario, como en Reportes › Ventas.
//
// Todo lo de aquí es PURO salvo leerHorario, leerHistoria y la bandera, que
// solo LEEN (la historia, en la transacción de solo lectura de
// datos.leerVentasDeResumen). Nace APAGADO por sucursal: bandera
// asistente_restaurante_encabezado_v2 en configuracion ('true' exacto).
import { sumarDias } from './reglas.js';
import { leerVentasDeResumen } from './datos.js';
import { diaDeLaSemana } from './resumen.js';
import { evaluarHorarioLocal, minutosDeHorario } from '../services/horarioSemanal.js';

export const BANDERA_ENCABEZADO = 'asistente_restaurante_encabezado_v2';
export const MINUTOS_TRAS_CIERRE = 60;    // el resumen sale una hora después del cierre
export const SEMANAS_ESPERADO = 4;        // los últimos 4 días iguales
export const MINIMO_DIAS_ESPERADO = 2;    // con menos, no se estima
export const DIAS_BUSCAR_AYER = 7;        // ayer sin ventas: el último día con ventas de la semana
export const MINUTOS_CACHE_HISTORIA = 15;
const MAXIMO_CACHE = 200;

const esUuid = (v) => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const exigirNegocio = (nid) => { if (!esUuid(nid)) { const e = new Error('negocioId requerido'); e.code = 'TENANT_CONTEXT_REQUIRED'; throw e; } };
const redondear = (n) => Math.round((Number(n) || 0) * 100) / 100;
const cambioPct = (a, b) => (b > 0 ? Math.round(((a - b) / b) * 1000) / 10 : null);
const promedioDe = (x) => (x.tickets ? redondear(x.venta / x.tickets) : 0);

// Las llaves del horario semanal (configuración › Horarios), sin acentos.
const LLAVES_DIA = ['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado'];
const PLURALES = { domingo: 'domingos', lunes: 'lunes', martes: 'martes', 'miércoles': 'miércoles', jueves: 'jueves', viernes: 'viernes', 'sábado': 'sábados' };
export const pluralDia = (dia) => PLURALES[dia] || dia;

/** 'HH:MM' → minutos del día (null si no es una hora). */
export function aMinutos(hm) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hm ?? '').trim());
  if (!m) return null;
  const n = Number(m[1]) * 60 + Number(m[2]);
  return Number(m[2]) < 60 && n <= 1440 ? n : null;
}
/** Minutos del día → «7:30» (sin cero a la izquierda, como se lee). */
export function horaLegible(min) {
  const m = ((Math.round(min) % 1440) + 1440) % 1440;
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
}

// ─── El horario ───────────────────────────────────────────────────────────
/** ¿La sucursal tiene algún día con horario capturado? (el mismo criterio de reglas.js) */
export const tieneHorario = (reglas) => !!(reglas && reglas.horarios
  && Object.values(reglas.horarios).some((h) => h && h.abierto === true && h.apertura && h.cierre));

/**
 * La jornada que EMPIEZA en `fecha`: { apertura: '7:30', inicio } o null si
 * ese día no abre (desmarcado, horario inválido o día cerrado todo el día).
 * Mismo criterio que horarioSemanal: un día cerrado sin hora de cierre veta
 * todo el día.
 */
export function jornadaDe(reglas, fecha) {
  const dia = LLAVES_DIA[new Date(`${fecha}T12:00:00Z`).getUTCDay()];
  const h = reglas?.horarios?.[dia];
  if (!h || h.abierto !== true) return null;
  const inicio = minutosDeHorario(h.apertura);
  const fin = minutosDeHorario(h.cierre, { cierre: true });
  if (inicio === null || fin === null) return null;
  const especiales = Array.isArray(reglas?.cierres_especiales) ? reglas.cierres_especiales : [];
  const vetado = especiales.some((e) => e && e.fecha === fecha
    && (!e.hora_cierre || minutosDeHorario(e.hora_cierre, { cierre: true }) === null));
  return vetado ? null : { apertura: horaLegible(inicio), inicio };
}

/** ¿Ese día tuvo un día cerrado capturado (todo el día o cerró temprano)? */
export function tuvoCierreEspecial(reglas, fecha) {
  const especiales = Array.isArray(reglas?.cierres_especiales) ? reglas.cierres_especiales : [];
  return especiales.some((e) => e && e.fecha === fecha);
}

const abiertoEn = (reglas, fecha, minuto) => {
  if (minuto < 0) return evaluarHorarioLocal(reglas, sumarDias(fecha, -1), minuto + 1440).abierto;
  return evaluarHorarioLocal(reglas, fecha, minuto).abierto;
};

/** La hora a la que cerró hoy (el minuto siguiente al último abierto de hoy), o null. */
export function horaDeCierre(reglas, fecha, minuto) {
  for (let m = Math.min(minuto, 1440) - 1; m >= 0; m--) {
    if (evaluarHorarioLocal(reglas, fecha, m).abierto) return horaLegible(m + 1);
  }
  return null;
}

/** El siguiente día que abre (hasta 7 días): { dia, esManana, apertura } o null. */
export function proximaApertura(reglas, fecha) {
  for (let d = 1; d <= 7; d++) {
    const f = sumarDias(fecha, d);
    const j = jornadaDe(reglas, f);
    if (j) return { fecha: f, dia: diaDeLaSemana(f), esManana: d === 1, apertura: j.apertura };
  }
  return null;
}

// ─── Las cifras de un día ─────────────────────────────────────────────────
/** Venta, tickets y venta por hora de UN día, sin pedidos grandes (los cuenta aparte). */
export function resumenDia(ventas, fecha, umbralGrande) {
  let venta = 0; let tickets = 0; let grandes = 0; let grandesVenta = 0; let ultima = null;
  const porHora = new Array(24).fill(0);
  for (const v of ventas) {
    if (v.clase !== 'venta' || v.fecha !== fecha) continue;
    if (!(v.neta <= umbralGrande)) { grandes++; grandesVenta += Number(v.neta) || 0; continue; }
    venta += v.neta; tickets++;
    if (typeof v.hora === 'string' && /^\d{2}:\d{2}$/.test(v.hora)) {
      porHora[Number(v.hora.slice(0, 2))] += v.neta;
      if (!ultima || v.hora > ultima) ultima = v.hora;
    }
  }
  const r = { fecha, venta: redondear(venta), tickets, grandes, grandesVenta: redondear(grandesVenta) };
  return { ...r, promedio: promedioDe(r), porHora: porHora.map(redondear), ultima };
}

/** Las barras de dos días por hora, del primer al último hora con venta. */
function horasDeDos(a, b) {
  let min = 24; let max = -1;
  for (let h = 0; h < 24; h++) if (a.porHora[h] > 0 || b.porHora[h] > 0) { min = Math.min(min, h); max = Math.max(max, h); }
  const salida = [];
  for (let h = min; h <= max; h++) salida.push({ hora: h, hoy: a.porHora[h], antes: b.porHora[h] });
  return salida;
}

const cifras = (d) => ({ venta: d.venta, tickets: d.tickets, promedio: d.promedio, grandes: d.grandes, grandesVenta: d.grandesVenta });

/**
 * El cierre de ayer contra el mismo día de la semana anterior. Si ayer no
 * hubo ventas (no abrió), el último día con ventas de los 7 anteriores.
 */
export function ayerDe(ventas, hoy, umbralGrande) {
  for (let d = 1; d <= DIAS_BUSCAR_AYER; d++) {
    const fecha = sumarDias(hoy, -d);
    const dia = resumenDia(ventas, fecha, umbralGrande);
    if (!dia.tickets && !dia.grandes) continue;
    const antes = resumenDia(ventas, sumarDias(fecha, -7), umbralGrande);
    return {
      fecha, dia: diaDeLaSemana(fecha), esAyer: d === 1, comparadoCon: diaDeLaSemana(fecha),
      actual: cifras(dia), antes: cifras(antes),
      cambioPct: cambioPct(dia.venta, antes.venta),
      porHora: horasDeDos(dia, antes),
    };
  }
  return null;
}

/**
 * Lo que se espera hoy: el promedio de los últimos 4 días iguales. No cuentan
 * los días sin ventas ni los que tuvieron un día cerrado capturado (todo el
 * día o cerrando temprano). Con menos de 2 días, null.
 * Horas pico: las dos horas SEGUIDAS con más venta en promedio.
 */
export function esperadoDe(ventas, hoy, umbralGrande, reglas) {
  const dias = [];
  for (let k = 1; k <= SEMANAS_ESPERADO; k++) {
    const f = sumarDias(hoy, -7 * k);
    if (tuvoCierreEspecial(reglas, f)) continue;
    const r = resumenDia(ventas, f, umbralGrande);
    if (r.tickets > 0) dias.push(r);
  }
  if (dias.length < MINIMO_DIAS_ESPERADO) return null;
  const n = dias.length;
  const venta = redondear(dias.reduce((s, d) => s + d.venta, 0) / n);
  const porHora = new Array(24).fill(0);
  for (const d of dias) d.porHora.forEach((x, h) => { porHora[h] += x / n; });
  let pico = null; let mejor = 0;
  for (let h = 0; h < 23; h++) {
    const s = porHora[h] + porHora[h + 1];
    if (s > mejor + 1e-9) { mejor = s; pico = { desde: h, hasta: h + 2 }; }
  }
  let min = 24; let max = -1;
  for (let h = 0; h < 24; h++) if (porHora[h] > 0) { min = Math.min(min, h); max = Math.max(max, h); }
  const barras = [];
  for (let h = min; h <= max; h++) barras.push({ hora: h, venta: redondear(porHora[h]), pico: !!pico && h >= pico.desde && h < pico.hasta });
  const ultimas = dias.map((d) => d.ultima).filter(Boolean).sort();
  const dia = diaDeLaSemana(hoy);
  return {
    dia, plural: pluralDia(dia), dias: n, fechas: dias.map((d) => d.fecha),
    venta, min: Math.min(...dias.map((d) => d.venta)), max: Math.max(...dias.map((d) => d.venta)),
    tickets: Math.round(dias.reduce((s, d) => s + d.tickets, 0) / n),
    pico, porHora: barras, ultima: ultimas[ultimas.length - 1] || null,
  };
}

// ─── El momento del día ───────────────────────────────────────────────────
/**
 * Qué momento enseñar. PURA.
 *   hay: ¿hubo alguna venta hoy hasta ahora (pedidos grandes incluidos)?
 *   minuto: el minuto del día de ahora, en la zona de la sucursal.
 * Devuelve { momento, estado } con estado = { conHorario, tipo, abre, desde, cerro, proximo }.
 */
export function momentoDelDia({ reglas, hoy, minuto, hay, esperado }) {
  const porVentas = (estado) => {
    if (!hay) return { momento: 'antes', estado: { ...estado, tipo: estado.tipo || 'sin_ventas' } };
    const ultima = aMinutos(esperado?.ultima);
    if (ultima !== null && minuto >= ultima + MINUTOS_TRAS_CIERRE) return { momento: 'cerrado', estado };
    return { momento: 'en_curso', estado };
  };
  const base = { conHorario: false, tipo: null, abre: null, desde: null, cerro: null, proximo: null };
  if (!tieneHorario(reglas)) return porVentas(base);
  const r = evaluarHorarioLocal(reglas, hoy, minuto);
  if (r.horarioInvalido) return porVentas(base);
  const jornada = jornadaDe(reglas, hoy);
  const e = { ...base, conHorario: true };
  if (r.abierto) {
    if (hay) return { momento: 'en_curso', estado: e };
    const desde = jornada && minuto >= jornada.inicio ? jornada.apertura : null;
    return { momento: 'antes', estado: { ...e, tipo: 'abierto_sin_ventas', desde } };
  }
  if (r.preApertura) {
    if (hay) return { momento: 'en_curso', estado: e };
    return { momento: 'antes', estado: { ...e, tipo: 'antes_de_abrir', abre: jornada ? jornada.apertura : null } };
  }
  if (!jornada) {
    // Hoy no abre. Si aun así hubo ventas, se decide por las ventas.
    if (hay) return porVentas({ ...e, tipo: 'sin_jornada' });
    return { momento: 'no_abre', estado: { ...e, tipo: 'no_abre', proximo: proximaApertura(reglas, hoy) } };
  }
  // Ya cerró: con ventas, una hora de margen (cuentas que se cobran tarde).
  const cerro = horaDeCierre(reglas, hoy, minuto);
  if (hay && abiertoEn(reglas, hoy, minuto - MINUTOS_TRAS_CIERRE)) return { momento: 'en_curso', estado: { ...e, cerro } };
  return { momento: 'cerrado', estado: { ...e, tipo: 'cerrado', cerro } };
}

/**
 * El encabezado completo. PURA.
 *   base:     lo de siempre, a esta hora (pantalla.armarComoVa).
 *   completo: lo mismo con el día completo (para el resumen después del cierre).
 *   historia: las ventas de los 28 días anteriores a hoy, de ESTA sucursal.
 *   reglas:   reglas_atencion de ESTA sucursal (puede ser null).
 * Con ventas en curso devuelve `base` tal cual, con momento 'en_curso'.
 */
export function armarEncabezado({ base, completo, historia = [], reglas = null, umbralGrande }) {
  const hoy = base.hoy;
  const minuto = aMinutos(base.horaCorte) ?? 0;
  const hay = (base.actual.tickets + (base.actual.grandes || 0)) > 0;
  const esperado = esperadoDe(historia, hoy, umbralGrande, reglas);
  const { momento, estado } = momentoDelDia({ reglas, hoy, minuto, hay, esperado });
  const salida = { ...base, version: 2, momento, estado, plural: pluralDia(base.dia), ayer: null, esperado: null, resumen: null };
  if (momento === 'en_curso') return salida;
  if (momento === 'antes' || momento === 'no_abre') salida.ayer = ayerDe(historia, hoy, umbralGrande);
  if (momento === 'antes') salida.esperado = esperado;
  if (momento === 'cerrado') {
    salida.esperado = esperado;
    salida.resumen = {
      actual: completo.actual, antes: completo.antes, cambioPct: completo.cambioPct,
      porHora: completo.porHora, comparadoCon: completo.comparadoCon,
      contraEsperadoPct: esperado ? cambioPct(completo.actual.venta, esperado.venta) : null,
    };
  }
  return salida;
}

// ─── Lecturas ─────────────────────────────────────────────────────────────
/** La bandera de ESTA sucursal: solo 'true' exacto la enciende. */
export async function encabezadoV2Encendido(db, negocioId) {
  exigirNegocio(negocioId);
  const { rows: [r] } = await db.query(
    'SELECT valor FROM configuracion WHERE negocio_id = $1 AND clave = $2', [negocioId, BANDERA_ENCABEZADO]);
  return String(r?.valor ?? '').trim() === 'true';
}

/** El horario de ESTA sucursal (reglas_atencion). Dañado o ausente: null (= sin horario). */
export async function leerHorario(db, negocioId) {
  exigirNegocio(negocioId);
  const { rows: [r] } = await db.query(
    `SELECT valor FROM configuracion WHERE negocio_id = $1 AND clave = 'reglas_atencion'`, [negocioId]);
  try {
    const v = JSON.parse(r?.valor || 'null');
    return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
  } catch { return null; }
}

const cacheHistoria = new Map();
/** Para las pruebas: olvidar las historias guardadas. */
export function olvidarHistoria() { cacheHistoria.clear(); }

/**
 * Las ventas de los 28 días anteriores a hoy de UNA sucursal, guardadas en
 * memoria 15 minutos por sucursal y día: el encabezado se refresca cada 5
 * minutos y no relee cuatro semanas cada vez. `cliente`: una conexión propia
 * (pool.connect()).
 */
export async function leerHistoria(cliente, { negocio, hoy, ahoraMs = Date.now() }) {
  exigirNegocio(negocio?.id);
  const llave = `${negocio.id}|${hoy}|${negocio.tz}`;
  const guardada = cacheHistoria.get(llave);
  if (guardada && ahoraMs - guardada.en < MINUTOS_CACHE_HISTORIA * 60000) return guardada.ventas;
  const ventas = await leerVentasDeResumen(cliente, { negocio, desde: sumarDias(hoy, -7 * SEMANAS_ESPERADO), hasta: sumarDias(hoy, -1) });
  if (cacheHistoria.size >= MAXIMO_CACHE) cacheHistoria.clear();
  cacheHistoria.set(llave, { en: ahoraMs, ventas });
  return ventas;
}
