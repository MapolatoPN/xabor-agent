// Fase 5 del rediseño de Personal (30-nov-2026): la ficha del empleado y la
// captura de sueldos. Aquí solo hay cuentas y textos; la pantalla está en
// personal-ficha.js. Los importes van en centavos (MXN).
import { tarifaAutomatica } from './personal-tarifa.js?v=175f5';
import { asistenciaDelDia } from './personal-asistencia-modelo.js?v=174f4';

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

/** 250000 → '$2,500.00' (pesos mexicanos). */
export function pesos(centavos) {
  const c = Math.round(Number(centavos) || 0), signo = c < 0 ? '-' : '';
  const a = Math.abs(c), enteros = String(Math.floor(a / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${signo}$${enteros}.${String(a % 100).padStart(2, '0')}`;
}

/** 250000 → '2500.00', el formato que acepta el servidor. */
export const decimal = (centavos) => `${Math.floor(centavos / 100)}.${String(centavos % 100).padStart(2, '0')}`;

/**
 * Lo que la persona escribió en un importe, listo para el servidor:
 * { valor: '2500.00', centavos } · { vacio: true } · { error }. Acepta «$2,500»,
 * «2500», «2500.5» y «2 500»; rechaza lo ambiguo («2,50», «2.500,00»).
 */
export function leerImporte(texto) {
  const t = String(texto ?? '').trim().replace(/^\$\s*/, '').replace(/\s+/g, '');
  if (!t) return { vacio: true };
  const conComas = /^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(t);
  if (!conComas && !/^\d+(\.\d{1,2})?$/.test(t)) return { error: 'Escribe el importe en pesos, por ejemplo 2500 o 2,500.00' };
  const limpio = t.replace(/,/g, '');
  const [p, d = ''] = limpio.split('.');
  const centavos = Number(p) * 100 + Number(d.padEnd(2, '0'));
  if (!Number.isSafeInteger(centavos) || centavos < 1 || centavos > 100000000) return { error: 'El importe debe estar entre $0.01 y $1,000,000' };
  return { valor: decimal(centavos), centavos };
}

const dia = (iso) => new Date(`${iso}T12:00:00Z`);
const iso = (d) => d.toISOString().slice(0, 10);
export function sumar(fecha, n) { const d = dia(fecha); d.setUTCDate(d.getUTCDate() + n); return iso(d); }
/** El lunes de la semana de esa fecha ('AAAA-MM-DD'). */
export function lunesDe(fecha) { const d = dia(fecha); return sumar(fecha, -((d.getUTCDay() + 6) % 7)); }

/** El sueldo que rige en la semana de `lunes` y, si ya hay uno capturado para después, el próximo. */
export function sueldoVigente(historial, lunes) {
  const orden = (historial || []).slice().sort((a, b) => b.semana_desde.localeCompare(a.semana_desde) || b.id - a.id);
  const actual = orden.find((s) => s.semana_desde <= lunes) || null;
  const proximos = orden.filter((s) => s.semana_desde > lunes);
  return { actual, proximo: proximos.at(-1) || null };
}

const horas = (h) => (Number.isInteger(h) ? String(h) : h.toFixed(2).replace(/0$/, ''));

/**
 * Qué tarifa por hora se usa y cómo se explica:
 *   acordada  «Tarifa acordada: $60.00/h»
 *   automática «Calculada automáticamente: $52.08/h» + «$2,500.00 ÷ 6 días ÷ 8 h»
 *   sin horario: no se puede calcular.
 */
export function tarifaDelSueldo(sueldo, horario) {
  if (!sueldo) return { tipo: 'sin_sueldo', texto: 'Sin sueldo capturado', detalle: '' };
  if (sueldo.hora_centavos) return { tipo: 'acordada', centavos: sueldo.hora_centavos, texto: `Tarifa acordada: ${pesos(sueldo.hora_centavos)}/h`, detalle: 'Se capturó a mano con «Usar otra tarifa».' };
  const t = tarifaAutomatica(sueldo.semanal_centavos, horario);
  if (!t) return { tipo: 'sin_horario', texto: 'Sin horario base: la tarifa no se puede calcular', detalle: 'Captura su horario o usa otra tarifa.' };
  const promedio = new Set((horario.dias || []).map((d) => `${d.entrada}-${d.salida}`)).size > 1 ? ' en promedio' : '';
  return { tipo: 'automatica', centavos: t.centavos, texto: `Calculada automáticamente: ${pesos(t.centavos)}/h`,
    detalle: `${pesos(sueldo.semanal_centavos)} ÷ ${t.dias} ${t.dias === 1 ? 'día' : 'días'} ÷ ${horas(t.horas_por_dia)} h${promedio}` };
}

/** 'AAAA-MM' → «noviembre 2026». */
export function nombreDelMes(mes) { const [a, m] = mes.split('-').map(Number); return `${MESES[m - 1]} ${a}`; }
export function mesVecino(mes, n) { const [a, m] = mes.split('-').map(Number); const d = new Date(Date.UTC(a, m - 1 + n, 1)); return iso(d).slice(0, 7); }

/** Los lunes de las semanas que tocan el mes (de 4 a 6). */
export function semanasDelMes(mes) {
  const primero = `${mes}-01`, ultimo = sumar(`${mesVecino(mes, 1)}-01`, -1);
  const lunes = [];
  for (let l = lunesDe(primero); l <= ultimo; l = sumar(l, 7)) lunes.push(l);
  return lunes;
}

/**
 * El calendario del mes de una persona con los reportes de horas de esas
 * semanas: una casilla por día (el mismo color y palabra que Asistencia) y los
 * totales del mes: horas trabajadas, retardos y faltas.
 */
export function asistenciaDelMes(reportes, empleadoId, mes, hoy) {
  const porFecha = new Map();
  for (const r of reportes || []) {
    const e = (r?.empleados || []).find((x) => x.id === empleadoId);
    for (const d of e?.dias || []) if (d.fecha.startsWith(mes)) porFecha.set(d.fecha, d);
  }
  const primero = `${mes}-01`, ultimo = sumar(`${mesVecino(mes, 1)}-01`, -1);
  const casillas = [];
  // Huecos antes del día 1, para que el lunes quede en la primera columna.
  for (let i = 0, n = (dia(primero).getUTCDay() + 6) % 7; i < n; i++) casillas.push(null);
  let minutos = 0, retardos = 0, faltas = 0;
  for (let f = primero; f <= ultimo; f = sumar(f, 1)) {
    const d = porFecha.get(f);
    if (!d || f > hoy) { casillas.push({ fecha: f, numero: Number(f.slice(8)), vista: null, palabra: '', corta: '', revisar: false, titulo: f > hoy ? 'Día por venir' : 'Sin datos' }); continue; }
    const a = asistenciaDelDia(d, hoy);
    if (d.empleado !== false) {
      minutos += Number(d.trabajado) || 0;
      if (d.retardo > 0 && (d.turnos || []).length) retardos++;
      if (a.tipo === 'falta') faltas++;
    }
    casillas.push({ fecha: f, numero: Number(f.slice(8)), vista: a.vista, palabra: a.palabra, corta: a.corta, revisar: a.revisar, titulo: a.titulo });
  }
  const hm = `${Math.floor(minutos / 60)}:${String(minutos % 60).padStart(2, '0')}`;
  const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;
  return { casillas, minutos, retardos, faltas,
    texto: `${hm} h trabajadas · ${plural(retardos, 'retardo', 'retardos')} · ${plural(faltas, 'falta', 'faltas')}` };
}
