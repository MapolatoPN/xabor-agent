// Asistente del restaurante, Fase 5 («Pregúntale al asistente»): las cuentas
// de las consultas cerradas. Funciones puras: reciben las ventas YA leídas de
// UNA sucursal (datos.js, las mismas que usan Reportes y las reglas) y
// devuelven la respuesta armada por Xabor:
//
//   { consulta, sinDatos, principal, cifra, frase, numeros, calcule, nota?, grafica?, valores }
//
// · principal — el dato principal, en una línea.
// · frase     — una o dos frases escritas por Xabor. La IA puede reescribirlas
//               (preguntas.js), pero solo con números que estén aquí.
// · numeros   — los números de respaldo ({ e: etiqueta, v: valor, a: antes }).
// · valores   — las cifras permitidas para la IA, además de las de los textos.
//
// La IA nunca calcula nada de esto: solo elige qué consulta y qué periodo
// (preguntas.js). Sin lenguaje de causa y efecto: se dice qué cambió y dónde,
// nunca por qué.
import { sumarDias, dinero } from './reglas.js';
import { diaDeLaSemana } from './resumen.js';
import { esNombreDeEnvio } from '../services/reporteProductos.js';

export const CONSULTAS = Object.freeze([
  'venta_periodo', 'comparar_dia', 'por_canal', 'por_producto', 'por_categoria', 'por_hora', 'por_dia_semana', 'clientes',
]);
export const PERIODOS = Object.freeze([
  'hoy', 'ayer', 'dia', 'fecha', 'esta_semana', 'semana_pasada', 'ultimos_7', 'ultimos_28', 'este_mes', 'mes_pasado',
]);
export const DIAS = Object.freeze(['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado']);
// Lo más atrás que se puede preguntar (el mes antepasado de «mes pasado» cabe).
export const DIAS_ATRAS = 119;

// ─── Fase 5.1 (bandera asistente_restaurante_preguntas_enfoque_v1) ─────────
// «La respuesta empieza por lo que preguntaste»: la IA dice DE QUÉ se
// pregunta (un canal de esta lista, el nombre de un platillo o categoría tal
// como viene en la pregunta, el día o la hora más flojos, los clientes nuevos
// o los frecuentes, «hace N días») y Xabor pone eso en el dato principal.
// Sin la bandera nada de esto se usa: las funciones reciben `enfoque` vacío y
// responden exactamente lo de siempre.
export const PERIODOS_ENFOQUE = Object.freeze([...PERIODOS, 'hace_dias']);
// Las claves de canal que da canalDeVenta (reporteVentas.js) y su nombre.
export const CANALES_PREGUNTA = Object.freeze({
  whatsapp: 'WhatsApp', mostrador: 'Mostrador', restaurante: 'Restaurante (mesas)',
  tienda_online: 'Tienda en línea', rappi: 'Rappi', llamada: 'Llamada',
});

// Las palabras de un nombre, sin acentos, mayúsculas ni signos, y sin las
// palabras vacías («de», «los»…): «los Chilaquiles» → ['chilaquiles'].
const VACIAS = new Set(['de', 'del', 'la', 'las', 'el', 'los', 'lo', 'con', 'y', 'e', 'en', 'al', 'a', 'un', 'una', 'unos', 'unas',
  'mi', 'mis', 'tu', 'tus', 'su', 'sus', 'que', 'se', 'me']);
export function palabrasDeNombre(s) {
  return String(s || '').normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter((w) => w && !VACIAS.has(w));
}
// Singular y plural: «chilaquiles» y «chilaquil», «tacos» y «taco», «panes» y «pan».
const raiz = (w) => (w.length > 4 && w.endsWith('es') ? w.slice(0, -2) : w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w);
const palabraCoincide = (q, w) => {
  if (q === w) return true;
  const rq = raiz(q); const rw = raiz(w);
  if (rq.length < 3 || rw.length < 3) return rq === rw;
  return w.startsWith(rq) || q.startsWith(rw);
};
/** ¿El nombre del menú es lo que se buscó? Cada palabra buscada debe estar en el nombre. */
export function coincideNombre(nombreMenu, buscado) {
  const q = palabrasDeNombre(buscado);
  const w = palabrasDeNombre(nombreMenu);
  if (!q.length || !w.length) return false;
  return q.every((x) => w.some((y) => palabraCoincide(x, y)));
}
const conY = (l) => (l.length <= 1 ? (l[0] || '') : `${l.slice(0, -1).join(', ')} y ${l[l.length - 1]}`);
export const SEMANAS_DIA_SEMANA = 4;
export const DIAS_FRECUENTES = 60;   // «frecuente»: 3 o más compras en los 60 días antes del periodo
export const COMPRAS_FRECUENTE = 3;
export const TOP = 5;

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const r1 = (n) => Math.round((Number(n) || 0) * 10) / 10;
const entero = (n) => Math.round(Number(n) || 0).toLocaleString('es-MX');
const decimal = (n) => r1(n).toLocaleString('es-MX', { maximumFractionDigits: 1 });
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const ticketsTxt = (n) => `${entero(n)} ticket${Math.round(n) === 1 ? '' : 's'}`;
const piezasTxt = (n) => `${decimal(n)} pieza${r1(n) === 1 ? '' : 's'}`;
const pctTxt = (p) => (p === null ? '' : `${p > 0 ? '+' : p < 0 ? '−' : ''}${Math.abs(p).toLocaleString('es-MX')} %`);
const cambio = (a, b) => (b > 0 ? r1(((a - b) / b) * 100) : null);
const parte = (a, total) => (total > 0 ? r1((a / total) * 100) : 0);
const dia = (f) => new Date(`${f}T12:00:00Z`).getUTCDay();
const numDia = (f) => Number(f.slice(8, 10));
const mes = (f) => MESES[Number(f.slice(5, 7)) - 1];
const esFecha = (f) => typeof f === 'string' && FECHA.test(f) && !Number.isNaN(Date.parse(`${f}T00:00:00Z`)) && new Date(`${f}T00:00:00Z`).toISOString().slice(0, 10) === f;
const horaTxt = (h) => `${h}:00`;
const franjaTxt = (h, n = 1) => `${horaTxt(h)} a ${horaTxt(h + n)}`;

/** «martes 24» y «martes 24 de noviembre». */
export const diaCorto = (f) => `${diaDeLaSemana(f)} ${numDia(f)}`;
export const diaLargo = (f) => `${diaCorto(f)} de ${mes(f)}`;

/** «del 16 al 22 de noviembre», «del 28 de octubre al 3 de noviembre», o un solo día. */
export function rangoTxt(desde, hasta) {
  if (desde === hasta) return diaLargo(desde);
  if (desde.slice(0, 7) === hasta.slice(0, 7)) return `del ${numDia(desde)} al ${numDia(hasta)} de ${mes(hasta)}`;
  return `del ${numDia(desde)} de ${mes(desde)} al ${numDia(hasta)} de ${mes(hasta)}`;
}

const ultimoDelMes = (f) => sumarDias(`${sumarDias(`${f.slice(0, 7)}-28`, 4).slice(0, 7)}-01`, -1);
const primeroDelMesAnterior = (f) => `${sumarDias(`${f.slice(0, 7)}-01`, -1).slice(0, 7)}-01`;

/**
 * El periodo pedido, en fechas, con el periodo contra el que se compara. Lo
 * calcula Xabor; la IA solo nombra el periodo. null si no es válido.
 *   p: { periodo, dia (0–6, para 'dia'), fecha ('AAAA-MM-DD', para 'fecha') }
 *   hoy: fecha local; hora: 'HH:MM' local (el corte de los periodos en curso).
 * { desde, hasta, corte, etiqueta, anterior: { desde, hasta, corte, etiqueta } }
 * `corte` ('HH:MM') solo aplica al último día: los anteriores van completos.
 */
export function resolverPeriodo(p = {}, { hoy, hora }) {
  if (!esFecha(hoy) || !HORA.test(String(hora))) return null;
  const lunes = sumarDias(hoy, -((dia(hoy) + 6) % 7));
  const un = (f, etiqueta, corte = null) => ({ desde: f, hasta: f, corte, etiqueta });
  switch (p.periodo) {
    case 'hoy': {
      const antes = sumarDias(hoy, -7);
      return { ...un(hoy, `hoy hasta las ${hora}`, hora), anterior: un(antes, `el ${diaCorto(antes)} hasta las ${hora}`, hora) };
    }
    case 'ayer':
    case 'dia':
    case 'fecha': {
      let f = null;
      if (p.periodo === 'ayer') f = sumarDias(hoy, -1);
      else if (p.periodo === 'dia') {
        if (!Number.isInteger(p.dia) || p.dia < 0 || p.dia > 6) return null;
        f = sumarDias(hoy, -(((dia(hoy) - p.dia + 6) % 7) + 1));
      } else {
        if (!esFecha(p.fecha)) return null;
        if (p.fecha === hoy) return resolverPeriodo({ periodo: 'hoy' }, { hoy, hora });
        if (p.fecha > hoy || p.fecha < sumarDias(hoy, -DIAS_ATRAS)) return null;
        f = p.fecha;
      }
      const antes = sumarDias(f, -7);
      const etiqueta = f === sumarDias(hoy, -1) ? `ayer, ${diaLargo(f)}` : `el ${diaLargo(f)}`;
      return { ...un(f, etiqueta), anterior: un(antes, `el ${diaLargo(antes)}`) };
    }
    // Fase 5.1: «hace 3 días», «anteayer». El número lo dice la IA; la fecha la
    // calcula Xabor y se valida como cualquier fecha.
    case 'hace_dias': {
      if (!Number.isInteger(p.dias) || p.dias < 1 || p.dias > DIAS_ATRAS) return null;
      return resolverPeriodo({ periodo: 'fecha', fecha: sumarDias(hoy, -p.dias) }, { hoy, hora });
    }
    case 'esta_semana':
      return { desde: lunes, hasta: hoy, corte: hora, etiqueta: 'esta semana',
        anterior: { desde: sumarDias(lunes, -7), hasta: sumarDias(hoy, -7), corte: hora, etiqueta: 'los mismos días de la semana pasada' } };
    case 'semana_pasada':
      return { desde: sumarDias(lunes, -7), hasta: sumarDias(lunes, -1), corte: null, etiqueta: 'la semana pasada',
        anterior: { desde: sumarDias(lunes, -14), hasta: sumarDias(lunes, -8), corte: null, etiqueta: 'la semana anterior' } };
    case 'ultimos_7':
      return { desde: sumarDias(hoy, -7), hasta: sumarDias(hoy, -1), corte: null, etiqueta: 'los últimos 7 días',
        anterior: { desde: sumarDias(hoy, -14), hasta: sumarDias(hoy, -8), corte: null, etiqueta: 'los 7 días anteriores' } };
    case 'ultimos_28':
      return { desde: sumarDias(hoy, -28), hasta: sumarDias(hoy, -1), corte: null, etiqueta: 'las últimas 4 semanas',
        anterior: { desde: sumarDias(hoy, -56), hasta: sumarDias(hoy, -29), corte: null, etiqueta: 'las 4 semanas anteriores' } };
    case 'este_mes': {
      const ini = `${hoy.slice(0, 7)}-01`;
      const iniA = primeroDelMesAnterior(hoy);
      const finA = sumarDias(iniA, Math.min(numDia(hoy), numDia(ultimoDelMes(iniA))) - 1);
      return { desde: ini, hasta: hoy, corte: hora, etiqueta: 'este mes',
        anterior: { desde: iniA, hasta: finA, corte: hora, etiqueta: `los mismos días de ${mes(iniA)}` } };
    }
    case 'mes_pasado': {
      const ini = primeroDelMesAnterior(hoy);
      const iniA = primeroDelMesAnterior(ini);
      return { desde: ini, hasta: ultimoDelMes(ini), corte: null, etiqueta: `en ${mes(ini)}`,
        anterior: { desde: iniA, hasta: ultimoDelMes(iniA), corte: null, etiqueta: `en ${mes(iniA)}` } };
    }
    default: return null;
  }
}

/** ¿Esta venta cae en el rango? Solo ventas (no cancelados, por cobrar ni sin consumo). */
export function enRango(v, r) {
  if (!v || v.clase !== 'venta' || typeof v.fecha !== 'string' || v.fecha < r.desde || v.fecha > r.hasta) return false;
  return !r.corte || v.fecha < r.hasta || (typeof v.hora === 'string' && v.hora <= r.corte);
}

/** Venta, tickets y ticket promedio de un rango. */
export function sumar(ventas, r) {
  let venta = 0; let tickets = 0;
  for (const v of ventas) if (enRango(v, r)) { venta += Number(v.neta) || 0; tickets++; }
  return { venta: r2(venta), tickets, promedio: tickets ? r2(venta / tickets) : 0 };
}

const porClave = (ventas, r, clave) => {
  const m = new Map();
  for (const v of ventas) {
    if (!enRango(v, r)) continue;
    const k = clave(v);
    const x = m.get(k) || { venta: 0, tickets: 0 };
    x.venta += Number(v.neta) || 0; x.tickets++;
    m.set(k, x);
  }
  return m;
};

const respuesta = (consulta, o) => ({
  consulta, sinDatos: false, cifra: null, nota: null, numeros: [], valores: [], ...o,
});
const sinDatos = (consulta, principal, calcule) => respuesta(consulta, {
  sinDatos: true, principal, frase: 'Cuando haya ventas en ese periodo, te lo podré contestar.', calcule,
});

// ─── 1. Venta de un periodo contra el anterior ─────────────────────────────
export function ventaPeriodo(ventas, r) {
  const a = sumar(ventas, r);
  const b = sumar(ventas, r.anterior);
  const calcule = `la venta de ${r.etiqueta} (${rangoTxt(r.desde, r.hasta)}) contra ${r.anterior.etiqueta}.`;
  if (!a.tickets && !b.tickets) return sinDatos('venta_periodo', `No hubo ventas ${r.etiqueta} ni ${r.anterior.etiqueta}`, calcule);
  const pct = cambio(a.venta, b.venta);
  return respuesta('venta_periodo', {
    principal: `${cap(r.etiqueta)} vendiste ${dinero(a.venta)} en ${ticketsTxt(a.tickets)}`,
    cifra: pct === null ? null : { valor: pctTxt(pct), nota: `contra ${r.anterior.etiqueta}`, tono: pct < 0 ? 'baja' : pct > 0 ? 'sube' : 'igual' },
    frase: b.tickets
      ? `${cap(r.anterior.etiqueta)} fueron ${dinero(b.venta)} en ${ticketsTxt(b.tickets)}. El ticket promedio pasó de ${dinero(b.promedio)} a ${dinero(a.promedio)}.`
      : `${cap(r.anterior.etiqueta)} no hubo ventas para comparar.`,
    numeros: [
      { e: 'Venta', v: dinero(a.venta), a: b.tickets ? `antes ${dinero(b.venta)}` : '' },
      { e: 'Tickets', v: entero(a.tickets), a: b.tickets ? `antes ${entero(b.tickets)}` : '' },
      { e: 'Ticket promedio', v: dinero(a.promedio), a: b.tickets ? `antes ${dinero(b.promedio)}` : '' },
    ],
    calcule,
    valores: [a.venta, b.venta, a.tickets, b.tickets, a.promedio, b.promedio, pct, r1(a.venta - b.venta)],
  });
}

// ─── 2. Un día contra el mismo día de la semana anterior ──────────────────
// Dónde estuvo la diferencia: por canal, por franja de 2 horas y por platillo.
// `productos`: { actual, antes } del reporte de Productos de cada día (o null).
export function compararDia(ventas, r, productos = null) {
  const a = sumar(ventas, r);
  const b = sumar(ventas, r.anterior);
  const f = r.desde; const fa = r.anterior.desde;
  const calcule = `la venta del ${diaLargo(f)} contra la del ${diaLargo(fa)}, por canal, hora y platillo.`;
  if (!a.tickets && !b.tickets) return sinDatos('comparar_dia', `No hubo ventas el ${diaCorto(f)} ni el ${diaCorto(fa)}`, calcule);
  const dif = r2(a.venta - b.venta);
  const baja = dif < 0;
  const masMenos = (d) => `${dinero(Math.abs(d))} ${d < 0 ? 'menos' : 'más'}`;
  const pct = cambio(a.venta, b.venta);

  // Canales: el que más se movió en la dirección del total.
  const ca = porClave(ventas, r, (v) => v.canal_etiqueta || 'Sin canal');
  const cb = porClave(ventas, r.anterior, (v) => v.canal_etiqueta || 'Sin canal');
  const canales = [...new Set([...ca.keys(), ...cb.keys()])].map((k) => {
    const va = r2(ca.get(k)?.venta || 0); const vb = r2(cb.get(k)?.venta || 0);
    return { k, a: va, b: vb, d: r2(va - vb) };
  }).sort((x, y) => (baja ? x.d - y.d : y.d - x.d) || y.b - x.b || x.k.localeCompare(y.k, 'es'));

  // Franjas de 2 horas seguidas: la que más se movió en la dirección del total.
  const hora = (v) => Number(String(v.hora).slice(0, 2));
  const ha = porClave(ventas, r, hora); const hb = porClave(ventas, r.anterior, hora);
  let franja = null;
  for (let h = 0; h < 23; h++) {
    const va = r2((ha.get(h)?.venta || 0) + (ha.get(h + 1)?.venta || 0));
    const vb = r2((hb.get(h)?.venta || 0) + (hb.get(h + 1)?.venta || 0));
    const d = r2(va - vb);
    if (!d || (baja ? d > 0 : d < 0)) continue;
    if (!franja || (baja ? d < franja.d : d > franja.d)) franja = { h, a: va, b: vb, d };
  }

  // Platillo: el que más se movió, con los importes del reporte de Productos.
  let platillo = null;
  if (productos && productos.actual && productos.antes) {
    const m = new Map();
    const sumarP = (lista, campo) => {
      for (const p of lista || []) {
        if (!p || esNombreDeEnvio(p.nombre)) continue;
        const x = m.get(p.clave) || { nombre: p.nombre, a: 0, b: 0 };
        x[campo] += Number(p.venta) || 0;
        m.set(p.clave, x);
      }
    };
    sumarP(productos.actual.productos, 'a'); sumarP(productos.antes.productos, 'b');
    for (const x of m.values()) {
      const d = r2(x.a - x.b);
      if (!d || (baja ? d > 0 : d < 0)) continue;
      if (!platillo || (baja ? d < platillo.d : d > platillo.d)) platillo = { nombre: x.nombre, d };
    }
  }

  const principal = dif
    ? `El ${diaCorto(f)} vendiste ${dinero(a.venta)}: ${masMenos(dif)} que el ${diaCorto(fa)}`
    : `El ${diaCorto(f)} vendiste ${dinero(a.venta)}, lo mismo que el ${diaCorto(fa)}`;
  const partes = [];
  const c1 = canales[0];
  if (dif && c1 && (baja ? c1.d < 0 : c1.d > 0)) partes.push(`en ${c1.k} (${masMenos(c1.d)})`);
  if (dif && franja) partes.push(`entre las ${horaTxt(franja.h)} y las ${horaTxt(franja.h + 2)} (${masMenos(franja.d)})`);
  let frase = dif
    ? (partes.length ? `La diferencia estuvo sobre todo ${partes.join(' y ')}.` : 'La diferencia se repartió entre canales y horas.')
    : 'Vendiste lo mismo que ese día de la semana anterior.';
  const parejo = canales.find((c) => c !== c1 && c.b > 0 && Math.abs(c.d) <= Math.max(50, c.b * 0.03));
  if (dif && parejo) frase += ` ${parejo.k} vendió casi lo mismo que el ${diaCorto(fa)}.`;

  const numeros = [
    { e: `Venta del ${diaCorto(f)}`, v: dinero(a.venta), a: '' },
    { e: `Venta del ${diaCorto(fa)}`, v: dinero(b.venta), a: '' },
    { e: 'Tickets', v: entero(a.tickets), a: `antes ${entero(b.tickets)}` },
    { e: 'Ticket promedio', v: dinero(a.promedio), a: `antes ${dinero(b.promedio)}` },
    ...canales.slice(0, 5).map((c) => ({ e: c.k, v: dinero(c.a), a: `antes ${dinero(c.b)}` })),
    ...(franja ? [{ e: `De ${franjaTxt(franja.h, 2)}`, v: dinero(franja.a), a: `antes ${dinero(franja.b)}` }] : []),
    ...(platillo ? [{ e: `Platillo que más ${platillo.d < 0 ? 'bajó' : 'subió'}`, v: platillo.nombre, a: `${platillo.d < 0 ? '−' : '+'}${dinero(Math.abs(platillo.d))}` }] : []),
  ];
  return respuesta('comparar_dia', {
    principal,
    cifra: pct === null ? null : { valor: pctTxt(pct), nota: `contra el ${diaCorto(fa)}`, tono: pct < 0 ? 'baja' : pct > 0 ? 'sube' : 'igual' },
    frase, numeros, calcule,
    nota: 'Digo dónde estuvo la diferencia, no por qué: eso no viene en las ventas.',
    valores: [a.venta, b.venta, dif, pct, a.tickets, b.tickets, a.promedio, b.promedio,
      ...canales.flatMap((c) => [c.a, c.b, c.d]), ...(franja ? [franja.a, franja.b, franja.d, franja.h, franja.h + 2] : []),
      ...(platillo ? [platillo.d] : [])],
  });
}

// ─── 3. Por canal ─────────────────────────────────────────────────────────
// enfoque (Fase 5.1): { canal: clave de CANALES_PREGUNTA u 'otro', orden: 'menos' }.
export function porCanal(ventas, r, enfoque = {}) {
  const a = sumar(ventas, r); const b = sumar(ventas, r.anterior);
  const calcule = `la venta por canal de ${r.etiqueta} (${rangoTxt(r.desde, r.hasta)}) contra ${r.anterior.etiqueta}.`;
  if (!a.tickets) return sinDatos('por_canal', `No hubo ventas ${r.etiqueta}`, calcule);
  const ca = porClave(ventas, r, (v) => v.canal_etiqueta || 'Sin canal');
  const cb = porClave(ventas, r.anterior, (v) => v.canal_etiqueta || 'Sin canal');
  const canales = [...new Set([...ca.keys(), ...cb.keys()])].map((k) => {
    const x = ca.get(k) || { venta: 0, tickets: 0 }; const y = cb.get(k) || { venta: 0, tickets: 0 };
    return { k, a: r2(x.venta), t: x.tickets, b: r2(y.venta), d: r2(x.venta - y.venta), parte: parte(x.venta, a.venta) };
  }).sort((x, y) => y.a - x.a || x.k.localeCompare(y.k, 'es'));
  const top = canales[0];
  const movio = b.tickets ? [...canales].sort((x, y) => Math.abs(y.d) - Math.abs(x.d))[0] : null;
  const dTotal = r2(a.venta - b.venta);
  let frase = canales.length > 1 ? `Le sigue ${canales[1].k} con ${dinero(canales[1].a)} (${decimal(canales[1].parte)} %).` : 'Fue tu único canal con ventas.';
  if (movio && movio.d) {
    frase += ` Contra ${r.anterior.etiqueta}, el que más cambió es ${movio.k} (${movio.d < 0 ? '−' : '+'}${dinero(Math.abs(movio.d))}); la venta total ${dTotal < 0 ? 'bajó' : dTotal > 0 ? 'subió' : 'quedó igual'}${dTotal ? ` ${dinero(Math.abs(dTotal))}` : ''}.`;
  }
  const base = respuesta('por_canal', {
    principal: `${cap(r.etiqueta)}, ${top.k} fue tu canal más fuerte: ${dinero(top.a)} de ${dinero(a.venta)}`,
    cifra: { valor: `${decimal(top.parte)} %`, nota: 'de la venta', tono: 'igual' },
    frase,
    numeros: [
      ...canales.slice(0, 8).map((c) => ({ e: c.k, v: dinero(c.a), a: b.tickets ? `antes ${dinero(c.b)}` : '' })),
      { e: 'Total', v: dinero(a.venta), a: b.tickets ? `antes ${dinero(b.venta)}` : '' },
    ],
    calcule,
    valores: [a.venta, b.venta, dTotal, ...canales.flatMap((c) => [c.a, c.b, c.d, c.parte, c.t])],
  });
  if (!enfoque.canal && enfoque.orden !== 'menos') return base;

  const conVenta = canales.filter((c) => c.a > 0);
  // Un canal que Xabor no separa (Uber Eats, DiDi…): lo dice, sin adivinar.
  if (enfoque.canal === 'otro') {
    return { ...base, principal: 'Ese canal no lo tengo separado en las ventas', cifra: null, frase: `${base.principal}.`, sinRedaccion: true, encontrado: false };
  }
  if (enfoque.canal) {
    const etq = CANALES_PREGUNTA[enfoque.canal];
    const c = canales.find((x) => x.k === etq);
    if (!c || !c.a) {
      return { ...base, principal: `${etq} no tuvo ventas ${r.etiqueta}`, cifra: null,
        frase: `${c && c.b ? `${cap(r.anterior.etiqueta)} vendió ${dinero(c.b)}. ` : ''}${base.principal}.`, enfoque: etq, encontrado: true };
    }
    const lugar = conVenta.indexOf(c) + 1;
    return {
      ...base,
      principal: `${cap(r.etiqueta)}, ${etq} vendió ${dinero(c.a)} en ${ticketsTxt(c.t)}`,
      cifra: { valor: `${decimal(c.parte)} %`, nota: 'de la venta', tono: 'igual' },
      frase: `${!b.tickets ? '' : c.b ? `${cap(r.anterior.etiqueta)} fueron ${dinero(c.b)}. ` : `${cap(r.anterior.etiqueta)}, ${etq} no tuvo ventas. `}${lugar === 1 ? 'Es tu canal más fuerte.'
        : `Va en el lugar ${lugar} de ${conVenta.length} canales; el más fuerte es ${top.k} con ${dinero(top.a)}.`}`,
      calcule: `la venta de ${etq} ${r.etiqueta} (${rangoTxt(r.desde, r.hasta)}) contra ${r.anterior.etiqueta}, junto a los demás canales.`,
      enfoque: etq, encontrado: true,
      valores: [...base.valores, lugar, conVenta.length],
    };
  }
  if (conVenta.length < 2) return base;
  const ult = conVenta[conVenta.length - 1];
  return {
    ...base,
    principal: `${cap(r.etiqueta)}, ${ult.k} fue el canal que menos vendió: ${dinero(ult.a)} de ${dinero(a.venta)}`,
    cifra: { valor: `${decimal(ult.parte)} %`, nota: 'de la venta', tono: 'igual' },
    frase: `El más fuerte fue ${top.k} con ${dinero(top.a)} (${decimal(top.parte)} %).`,
    enfoque: ult.k,
  };
}

// ─── 4. Por platillo (más o menos vendidos) ───────────────────────────────
// `reporte`: el de Productos de la sucursal para el rango (sin el anterior).
export function porProducto(reporte, r, orden = 'menos') {
  const calcule = `las piezas vendidas de cada platillo ${r.etiqueta} (${rangoTxt(r.desde, r.hasta)}), sin envíos.`;
  const lista = (reporte?.productos || []).filter((p) => p && !esNombreDeEnvio(p.nombre) && Number(p.unidades) > 0);
  if (!lista.length) return sinDatos('por_producto', `No hubo platillos vendidos ${r.etiqueta}`, calcule);
  const menos = orden === 'menos';
  const orden2 = [...lista].sort((x, y) => (menos ? x.unidades - y.unidades || x.venta - y.venta : y.unidades - x.unidades || y.venta - x.venta)
    || String(x.nombre).localeCompare(String(y.nombre), 'es'));
  const top = orden2.slice(0, TOP);
  const [p1, p2, p3] = top;
  const sinVenta = menos ? (reporte?.sin_movimiento?.productos || []).filter((p) => p && Number(p.unidades) === 0 && !esNombreDeEnvio(p.nombre)) : [];
  let frase = p2 ? `Le sigue${p3 ? 'n' : ''} ${p2.nombre} (${piezasTxt(p2.unidades)})${p3 ? ` y ${p3.nombre} (${piezasTxt(p3.unidades)})` : ''}.` : '';
  if (sinVenta.length) {
    const nombres = sinVenta.slice(0, 3).map((p) => p.nombre).join(', ');
    frase += ` Además, ${sinVenta.length === 1 ? 'un platillo del menú no se vendió' : `${entero(sinVenta.length)} platillos del menú no se vendieron`}: ${nombres}${sinVenta.length > 3 ? ' y otros' : ''}.`;
  }
  return respuesta('por_producto', {
    principal: `${p1.nombre} es el que ${menos ? 'menos' : 'más'} se vendió ${r.etiqueta}: ${piezasTxt(p1.unidades)}, ${dinero(p1.venta)}`,
    cifra: { valor: decimal(p1.unidades), nota: 'piezas', tono: 'igual' },
    frase: frase.trim() || `Fue el único platillo con ventas ${r.etiqueta}.`,
    numeros: [
      ...top.map((p) => ({ e: p.nombre, v: piezasTxt(p.unidades), a: dinero(p.venta) })),
      ...(sinVenta.length ? [{ e: 'Platillos del menú sin venta', v: entero(sinVenta.length), a: '' }] : []),
    ],
    calcule,
    valores: [...top.flatMap((p) => [p.unidades, p.venta, p.tickets]), sinVenta.length],
  });
}

// ─── 5. Por categoría ─────────────────────────────────────────────────────
// enfoque (Fase 5.1): { orden: 'menos' }. El de una categoría con nombre es porNombreDeMenu.
export function porCategoria(reporte, r, enfoque = {}) {
  const calcule = `la venta de productos por categoría ${r.etiqueta} (${rangoTxt(r.desde, r.hasta)}), sin envíos ni descuentos.`;
  const cats = (reporte?.categorias || []).filter((c) => c && Number(c.venta) > 0 && !esNombreDeEnvio(c.nombre))
    .sort((x, y) => y.venta - x.venta || String(x.nombre).localeCompare(String(y.nombre), 'es'));
  if (!cats.length) return sinDatos('por_categoria', `No hubo venta de productos ${r.etiqueta}`, calcule);
  const total = cats.reduce((s, c) => s + Number(c.venta), 0);
  const conParte = cats.map((c) => ({ ...c, parte: parte(c.venta, total) }));
  const [c1, c2, c3] = conParte;
  const base = respuesta('por_categoria', {
    principal: `${c1.nombre} es tu categoría más fuerte ${r.etiqueta}: ${dinero(c1.venta)}`,
    cifra: { valor: `${decimal(c1.parte)} %`, nota: 'de la venta de productos', tono: 'igual' },
    frase: c2 ? `Le sigue${c3 ? 'n' : ''} ${c2.nombre} (${decimal(c2.parte)} %)${c3 ? ` y ${c3.nombre} (${decimal(c3.parte)} %)` : ''}.` : 'Fue la única categoría con ventas.',
    numeros: conParte.slice(0, 8).map((c) => ({ e: c.nombre, v: dinero(c.venta), a: `${decimal(c.parte)} %` })),
    calcule,
    valores: [r2(total), ...conParte.flatMap((c) => [c.venta, c.parte, c.unidades, c.tickets])],
  });
  if (enfoque.orden !== 'menos' || conParte.length < 2) return base;
  const u = conParte[conParte.length - 1];
  return {
    ...base,
    principal: `${u.nombre} es tu categoría más floja ${r.etiqueta}: ${dinero(u.venta)}`,
    cifra: { valor: `${decimal(u.parte)} %`, nota: 'de la venta de productos', tono: 'igual' },
    frase: `La más fuerte es ${c1.nombre} con ${dinero(c1.venta)} (${decimal(c1.parte)} %).`,
    numeros: [...conParte].reverse().slice(0, 8).map((c) => ({ e: c.nombre, v: dinero(c.venta), a: `${decimal(c.parte)} %` })),
    enfoque: u.nombre,
  };
}

// ─── 4b/5b. Un platillo o una categoría por su nombre (Fase 5.1) ──────────
// `reporte` y `anterior`: el de Productos de ESTA sucursal para el periodo y
// para el anterior. `nombre`: como lo dijo la pregunta (lo copió la IA); solo
// sirve para buscar aquí: nunca se repite en la respuesta ni va a la IA.
// Varios platillos con ese nombre se suman y se listan. Si no está, se dice
// y se muestra la lista general, sin IA.
const sumaDe = (l, campo) => l.reduce((s, x) => s + (Number(x[campo]) || 0), 0);
const porPiezas = (x, y) => (Number(y.unidades) || 0) - (Number(x.unidades) || 0) || (Number(y.venta) || 0) - (Number(x.venta) || 0)
  || String(x.nombre).localeCompare(String(y.nombre), 'es');

const platillosDe = (reporte) => {
  const vendidos = (reporte?.productos || []).filter((p) => p && !esNombreDeEnvio(p.nombre));
  const claves = new Set(vendidos.map((p) => p.clave));
  const quietos = (reporte?.sin_movimiento?.productos || []).filter((p) => p && !esNombreDeEnvio(p.nombre) && !claves.has(p.clave));
  return [...vendidos, ...quietos];
};

// `menu` (Fase 5.2, bandera asistente_restaurante_preguntas_menu_v1): el
// «no lo encontré» dice que Xabor no supo cuál es, no que no se vendió.
export function porNombreDeMenu(reporte, anterior, r, nombre, prefiere = 'producto', { menu = false } = {}) {
  const coincide = (n) => coincideNombre(n, nombre);
  const ps = platillosDe(reporte).filter((p) => coincide(p.nombre));
  const cs = (reporte?.categorias || []).filter((c) => c && !esNombreDeEnvio(c.nombre) && coincide(c.nombre));
  const orden = prefiere === 'categoria' ? [['c', cs], ['p', ps]] : [['p', ps], ['c', cs]];
  const hallado = orden.find(([, l]) => l.length);
  if (hallado && hallado[0] === 'p') return enfoqueProducto(reporte, anterior, r, ps, coincide);
  if (hallado) return enfoqueCategoria(reporte, anterior, r, cs, coincide);
  return noLoEncontre(reporte, r, prefiere, menu);
}

function noLoEncontre(reporte, r, prefiere, menu) {
  const general = prefiere === 'categoria' ? porCategoria(reporte, r) : porProducto(reporte, r, 'mas');
  if (general.sinDatos) return { ...general, encontrado: false };
  if (menu) {
    return {
      ...general,
      principal: 'No supe qué platillo de tu menú es',
      cifra: null, frase: `Escríbelo como aparece en el menú. ${general.principal}.`, sinRedaccion: true, encontrado: false,
    };
  }
  return {
    ...general,
    principal: `No encontré ventas de ese platillo ni de esa categoría ${r.etiqueta}`,
    cifra: null, frase: `${general.principal}.`, sinRedaccion: true, encontrado: false,
  };
}

// ─── 4c. Lo que la IA escogió del menú (Fase 5.2) ─────────────────────────
// `sel`: { platillos, opciones, categorias }, nombres EXACTOS del menú de esta
// sucursal (preguntas.js ya comprobó que están ahí). Se busca por el nombre
// completo (sin acentos ni mayúsculas), nunca por parecido. Un platillo del
// menú sin renglón en el reporte no se vendió en el periodo. Las opciones
// (lo que se escoge dentro de otro platillo) se cuentan APARTE y nunca se
// suman a las piezas.
/** El nombre sin acentos, mayúsculas, signos ni espacios de más: «Hotcakes de Proteína» → «hotcakes de proteina». */
export function claveDeNombre(s) {
  return String(s || '').normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}
const enLista = (lista) => { const s = new Set(lista.map(claveDeNombre)); return (n) => s.has(claveDeNombre(n)); };
const vecesTxt = (n) => `${decimal(n)} ${r1(n) === 1 ? 'vez' : 'veces'}`;

/** Cuántas veces se escogieron esas opciones, en total y por platillo. */
export function vecesComoOpcion(reporte, opciones) {
  const coincide = enLista(opciones);
  const porPlatillo = new Map();
  let total = 0;
  for (const g of reporte?.modificadores || []) {
    if (!g || esNombreDeEnvio(g.producto_nombre)) continue;
    for (const o of g.opciones || []) {
      const veces = Number(o?.veces) || 0;
      if (!veces || !coincide(o.opcion)) continue;
      total += veces;
      porPlatillo.set(g.producto_nombre, (porPlatillo.get(g.producto_nombre) || 0) + veces);
    }
  }
  const lista = [...porPlatillo.entries()].map(([platillo, veces]) => ({ platillo, veces: r1(veces) }))
    .sort((x, y) => y.veces - x.veces || String(x.platillo).localeCompare(String(y.platillo), 'es'));
  return { total: r1(total), lista };
}
const dondeTxt = (lista) => `${conY(lista.slice(0, 3).map((x) => `${x.platillo} (${decimal(x.veces)})`))}${lista.length > 3 ? ' y otros' : ''}`;

export function porSeleccionDelMenu(reporte, anterior, r, sel = {}, prefiere = 'producto') {
  const platillos = sel.platillos || []; const opciones = sel.opciones || []; const categorias = sel.categorias || [];
  const conProductos = platillos.length || opciones.length;
  if (categorias.length && (prefiere === 'categoria' || !conProductos)) {
    const coincide = enLista(categorias);
    const cs = (reporte?.categorias || []).filter((c) => c && !esNombreDeEnvio(c.nombre) && coincide(c.nombre));
    return enfoqueCategoria(reporte, anterior, r, cs.length ? cs : categorias.map((nombre) => ({ nombre, venta: 0 })), coincide);
  }
  if (!conProductos) return noLoEncontre(reporte, r, prefiere, true);
  const op = vecesComoOpcion(reporte, opciones);
  if (!platillos.length) return enfoqueOpcion(r, opciones, op, vecesComoOpcion(anterior, opciones));
  const coincide = enLista(platillos);
  const ps = platillosDe(reporte).filter((p) => coincide(p.nombre));
  for (const nombre of platillos) {
    if (!ps.some((p) => claveDeNombre(p.nombre) === claveDeNombre(nombre))) ps.push({ clave: null, nombre, unidades: 0, venta: 0 });
  }
  const base = enfoqueProducto(reporte, anterior, r, ps, coincide);
  if (!op.total) return base;
  return {
    ...base,
    frase: `${base.frase} Como opción dentro de otros platillos se pidió ${vecesTxt(op.total)}: ${dondeTxt(op.lista)}.`,
    numeros: [...base.numeros, ...op.lista.slice(0, 5).map((x) => ({ e: `Opción en ${x.platillo}`, v: vecesTxt(x.veces), a: '' }))],
    calcule: `${base.calcule} Aparte, las veces que se escogió ${conY(opciones)} como opción.`,
    valores: [...base.valores, op.total, ...op.lista.map((x) => x.veces)],
  };
}

function enfoqueOpcion(r, opciones, op, antes) {
  const etq = opciones.length <= 3 ? conY(opciones) : `${entero(opciones.length)} opciones`;
  const pct = cambio(op.total, antes.total);
  return respuesta('por_producto', {
    principal: op.total > 0 ? `${etq} como opción ${r.etiqueta}: ${vecesTxt(op.total)}` : `${etq} no se pidió como opción ${r.etiqueta}`,
    cifra: pct === null
      ? { valor: decimal(op.total), nota: 'veces como opción', tono: 'igual' }
      : { valor: pctTxt(pct), nota: `contra ${r.anterior.etiqueta}`, tono: pct < 0 ? 'baja' : pct > 0 ? 'sube' : 'igual' },
    frase: [antes.total > 0 ? `${cap(r.anterior.etiqueta)} fueron ${vecesTxt(antes.total)}.` : `${cap(r.anterior.etiqueta)} no se pidió.`,
      op.lista.length ? `Se pidió en ${dondeTxt(op.lista)}.` : ''].filter(Boolean).join(' '),
    numeros: [
      ...op.lista.slice(0, 8).map((x) => ({ e: x.platillo, v: vecesTxt(x.veces), a: '' })),
      { e: cap(r.anterior.etiqueta), v: vecesTxt(antes.total), a: '' },
    ],
    calcule: `las veces que se escogió ${etq} como opción dentro de otros platillos ${r.etiqueta} (${rangoTxt(r.desde, r.hasta)}) contra ${r.anterior.etiqueta}.`,
    enfoque: `${etq} (como opción)`,
    encontrado: true,
    valores: [op.total, antes.total, pct, ...op.lista.map((x) => x.veces)],
  });
}

function enfoqueProducto(reporte, anterior, r, ps, coincide) {
  const lista = [...ps].sort(porPiezas);
  const uds = r1(sumaDe(lista, 'unidades')); const venta = r2(sumaDe(lista, 'venta'));
  const antes = (anterior?.productos || []).filter((p) => p && !esNombreDeEnvio(p.nombre) && coincide(p.nombre));
  const udsA = r1(sumaDe(antes, 'unidades')); const ventaA = r2(sumaDe(antes, 'venta'));
  const nombres = lista.map((p) => p.nombre);
  const uno = nombres.length === 1;
  const etq = nombres.length <= 3 ? conY(nombres) : `${entero(nombres.length)} platillos de tu menú`;
  const ranking = (reporte?.productos || []).filter((p) => p && !esNombreDeEnvio(p.nombre) && Number(p.unidades) > 0).sort(porPiezas);
  const lugar = uno && uds > 0 ? ranking.findIndex((p) => p.clave === lista[0].clave) + 1 : 0;
  const pct = cambio(venta, ventaA);
  const verbo = uno ? 'se vendió' : 'se vendieron';
  const antesTxt = udsA > 0 ? `${cap(r.anterior.etiqueta)} ${uno ? 'fueron' : 'sumaron'} ${piezasTxt(udsA)}, ${dinero(ventaA)}.` : `${cap(r.anterior.etiqueta)} no ${verbo}.`;
  const lugarTxt = lugar === 1 ? 'Es el platillo que más se vendió.' : lugar > 1 ? `Va en el lugar ${lugar} de ${ranking.length} platillos por piezas.` : '';
  return respuesta('por_producto', {
    principal: uds > 0 ? `${etq} ${r.etiqueta}: ${piezasTxt(uds)}, ${dinero(venta)}` : `${etq} no ${verbo} ${r.etiqueta}`,
    cifra: pct === null
      ? { valor: decimal(uds), nota: 'piezas', tono: 'igual' }
      : { valor: pctTxt(pct), nota: `contra ${r.anterior.etiqueta}`, tono: pct < 0 ? 'baja' : pct > 0 ? 'sube' : 'igual' },
    frase: [antesTxt, lugarTxt].filter(Boolean).join(' '),
    numeros: [
      ...lista.slice(0, 8).map((p) => ({ e: p.nombre, v: piezasTxt(p.unidades), a: dinero(p.venta) })),
      { e: cap(r.anterior.etiqueta), v: piezasTxt(udsA), a: dinero(ventaA) },
    ],
    calcule: `las piezas de ${etq} ${r.etiqueta} (${rangoTxt(r.desde, r.hasta)}) contra ${r.anterior.etiqueta}, sin envíos.`,
    enfoque: nombres.length <= 3 ? conY(nombres) : `${nombres.slice(0, 3).join(', ')} y otros`,
    encontrado: true,
    valores: [uds, venta, udsA, ventaA, pct, lugar, ranking.length, nombres.length, ...lista.flatMap((p) => [p.unidades, p.venta])],
  });
}

function enfoqueCategoria(reporte, anterior, r, cs, coincide) {
  const todas = (reporte?.categorias || []).filter((c) => c && Number(c.venta) > 0 && !esNombreDeEnvio(c.nombre))
    .sort((x, y) => y.venta - x.venta || String(x.nombre).localeCompare(String(y.nombre), 'es'));
  const total = sumaDe(todas, 'venta');
  const venta = r2(sumaDe(cs, 'venta'));
  const parteC = parte(venta, total);
  const antes = (anterior?.categorias || []).filter((c) => c && !esNombreDeEnvio(c.nombre) && coincide(c.nombre));
  const ventaA = r2(sumaDe(antes, 'venta'));
  const nombres = [...new Set(cs.map((c) => c.nombre))];
  const etq = nombres.length <= 3 ? conY(nombres) : `${entero(nombres.length)} categorías`;
  const lugar = cs.length === 1 && venta > 0 ? todas.findIndex((c) => c.clave === cs[0].clave) + 1 : 0;
  const antesTxt = ventaA > 0 ? `${cap(r.anterior.etiqueta)} fueron ${dinero(ventaA)}.` : `${cap(r.anterior.etiqueta)} no tuvo ventas.`;
  const lugarTxt = lugar === 1 ? 'Es tu categoría más fuerte.' : lugar > 1 ? `Va en el lugar ${lugar} de ${todas.length} categorías.` : '';
  return respuesta('por_categoria', {
    principal: venta > 0 ? `${etq} ${r.etiqueta}: ${dinero(venta)}` : `${etq} no tuvo ventas ${r.etiqueta}`,
    cifra: { valor: `${decimal(parteC)} %`, nota: 'de la venta de productos', tono: 'igual' },
    frase: [antesTxt, lugarTxt].filter(Boolean).join(' '),
    numeros: [
      ...cs.slice(0, 8).map((c) => ({ e: c.nombre, v: dinero(c.venta), a: `${decimal(parte(c.venta, total))} %` })),
      { e: cap(r.anterior.etiqueta), v: dinero(ventaA), a: '' },
    ],
    calcule: `la venta de ${etq} ${r.etiqueta} (${rangoTxt(r.desde, r.hasta)}) contra ${r.anterior.etiqueta}, sin envíos ni descuentos.`,
    enfoque: nombres.length <= 3 ? conY(nombres) : `${nombres.slice(0, 3).join(', ')} y otras`,
    encontrado: true,
    valores: [venta, ventaA, parteC, r2(total), lugar, todas.length, ...cs.flatMap((c) => [c.venta, parte(c.venta, total)])],
  });
}

// ─── 6. Por hora ──────────────────────────────────────────────────────────
// Pedidos y venta promedio por día que hubo ventas, por hora del día.
// enfoque (Fase 5.1): { orden: 'menos' } = la hora con menos pedidos.
export function porHora(ventas, r, enfoque = {}) {
  const calcule = `los pedidos por hora ${rangoTxt(r.desde, r.hasta)}, promedio por día con ventas.`;
  const dias = new Set();
  const horas = new Map();
  for (const v of ventas) {
    if (!enRango(v, r) || !HORA.test(String(v.hora))) continue;
    dias.add(v.fecha);
    const h = Number(v.hora.slice(0, 2));
    const x = horas.get(h) || { tickets: 0, venta: 0 };
    x.tickets++; x.venta += Number(v.neta) || 0;
    horas.set(h, x);
  }
  if (!dias.size) return sinDatos('por_hora', `No hubo ventas ${r.etiqueta}`, calcule);
  const n = dias.size;
  const lista = [...horas.entries()].map(([h, x]) => ({ h, prom: r1(x.tickets / n), venta: r2(x.venta / n) })).sort((x, y) => x.h - y.h);
  const orden = [...lista].sort((x, y) => y.prom - x.prom || y.venta - x.venta || x.h - y.h);
  const [h1, h2, h3] = orden;
  const top = new Set(orden.slice(0, 3).map((x) => x.h));
  const desde = lista[0].h; const hasta = lista[lista.length - 1].h;
  const grafica = [];
  for (let h = desde; h <= hasta; h++) {
    const x = lista.find((y) => y.h === h);
    grafica.push({ hora: horaTxt(h), valor: x ? x.prom : 0, top: top.has(h) });
  }
  const siguen = [h2, h3].filter(Boolean).map((x) => `de ${franjaTxt(x.h)}, con ${decimal(x.prom)}`);
  const base = respuesta('por_hora', {
    principal: `De ${franjaTxt(h1.h)} es tu hora con más pedidos: ${decimal(h1.prom)} en promedio`,
    cifra: { valor: decimal(h1.prom), nota: 'pedidos por día, promedio', tono: 'igual' },
    frase: `${siguen.length ? `Le siguen ${siguen.join(', y ')}. ` : ''}Conté ${entero(n)} día${n === 1 ? '' : 's'} con ventas.`,
    numeros: lista.map((x) => ({ e: `De ${franjaTxt(x.h)}`, v: `${decimal(x.prom)} pedidos`, a: `${dinero(x.venta)} por día` })),
    calcule,
    nota: 'Cuento pedidos, no turnos: no cruzo con los horarios del personal.',
    grafica,
    valores: [n, ...lista.flatMap((x) => [x.h, x.h + 1, x.prom, x.venta])],
  });
  if (enfoque.orden !== 'menos' || lista.length < 2) return base;
  // Las más flojas entre las horas con al menos un pedido (las de cero pueden
  // ser horas en que no se abre: eso no viene en las ventas).
  const asc = [...lista].sort((x, y) => x.prom - y.prom || x.venta - y.venta || x.h - y.h);
  const [f1, f2, f3] = asc;
  const flojas = new Set(asc.slice(0, 3).map((x) => x.h));
  const siguenF = [f2, f3].filter(Boolean).map((x) => `de ${franjaTxt(x.h)}, con ${decimal(x.prom)}`);
  return {
    ...base,
    principal: `De ${franjaTxt(f1.h)} es tu hora con menos pedidos: ${decimal(f1.prom)} en promedio`,
    cifra: { valor: decimal(f1.prom), nota: 'pedidos por día, promedio', tono: 'igual' },
    frase: `${siguenF.length ? `Le siguen ${siguenF.join(', y ')}. ` : ''}Solo cuento las horas con al menos un pedido, en ${entero(n)} día${n === 1 ? '' : 's'} con ventas.`,
    grafica: grafica.map((g) => ({ ...g, top: flojas.has(Number(String(g.hora).split(':')[0])) })),
    enfoque: `de ${franjaTxt(f1.h)}`,
  };
}

// ─── 7. Por día de la semana ──────────────────────────────────────────────
// Promedio de las últimas 4 semanas completas, por día que hubo ventas.
// enfoque (Fase 5.1): { orden: 'menos' } = el día más flojo; { dia: 0–6 } = ese día.
export function porDiaSemana(ventas, { hoy }, enfoque = {}) {
  const r = { desde: sumarDias(hoy, -7 * SEMANAS_DIA_SEMANA), hasta: sumarDias(hoy, -1), corte: null };
  const calcule = `la venta de cada día de la semana ${rangoTxt(r.desde, r.hasta)}, promedio de los días con ventas.`;
  const porFecha = porClave(ventas, r, (v) => v.fecha);
  if (!porFecha.size) return sinDatos('por_dia_semana', 'No hubo ventas en las últimas 4 semanas', calcule);
  const dias = new Map();
  for (const [f, x] of porFecha) {
    const d = dia(f);
    const y = dias.get(d) || { n: 0, venta: 0, tickets: 0 };
    y.n++; y.venta += x.venta; y.tickets += x.tickets;
    dias.set(d, y);
  }
  const lista = [...dias.entries()].map(([d, y]) => ({ d, n: y.n, prom: r2(y.venta / y.n), tickets: r1(y.tickets / y.n) }))
    .sort((x, y) => y.prom - x.prom || x.d - y.d);
  const [m1, m2] = lista; const ult = lista[lista.length - 1];
  const sinVentas = DIAS.map((_, i) => i).filter((d) => !dias.has(d));
  let frase = !m2 ? 'Fue el único día con ventas.'
    : m2 === ult ? `Le sigue el ${DIAS[m2.d]} con ${dinero(m2.prom)}.`
      : `Le sigue el ${DIAS[m2.d]} con ${dinero(m2.prom)}; el más flojo es el ${DIAS[ult.d]} con ${dinero(ult.prom)}.`;
  if (sinVentas.length) frase += ` Sin ventas: ${sinVentas.map((d) => DIAS[d]).join(', ')}.`;
  const base = respuesta('por_dia_semana', {
    principal: `El ${DIAS[m1.d]} es tu mejor día: ${dinero(m1.prom)} en promedio`,
    cifra: { valor: dinero(m1.prom), nota: `promedio por ${DIAS[m1.d]}`, tono: 'igual' },
    frase,
    numeros: [1, 2, 3, 4, 5, 6, 0].filter((d) => dias.has(d)).map((d) => {
      const x = lista.find((y) => y.d === d);
      return { e: cap(DIAS[d]), v: dinero(x.prom), a: `${entero(x.n)} día${x.n === 1 ? '' : 's'} · ${decimal(x.tickets)} ticket${r1(x.tickets) === 1 ? '' : 's'}` };
    }),
    calcule,
    valores: [SEMANAS_DIA_SEMANA, ...lista.flatMap((x) => [x.prom, x.n, x.tickets])],
  });
  if (Number.isInteger(enfoque.dia) && enfoque.dia >= 0 && enfoque.dia <= 6) {
    const nombre = DIAS[enfoque.dia];
    const x = lista.find((y) => y.d === enfoque.dia);
    if (!x) return { ...base, principal: `No hubo ventas ningún ${nombre} de las últimas 4 semanas`, cifra: null, frase: `${base.principal}.`, enfoque: nombre };
    const lugar = lista.indexOf(x) + 1;
    const donde = lugar === 1 ? 'Es tu mejor día' : lugar === lista.length ? 'Es tu día más flojo' : `Va en el lugar ${lugar} de ${lista.length} días`;
    const otros = [m1 !== x ? `el mejor es el ${DIAS[m1.d]} con ${dinero(m1.prom)}` : null,
      ult !== x && ult !== m1 ? `el más flojo, el ${DIAS[ult.d]} con ${dinero(ult.prom)}` : null].filter(Boolean);
    return {
      ...base,
      principal: `En promedio, cada ${nombre} vendes ${dinero(x.prom)}`,
      cifra: { valor: dinero(x.prom), nota: `promedio por ${nombre}`, tono: 'igual' },
      frase: `${donde}, con ${decimal(x.tickets)} ticket${r1(x.tickets) === 1 ? '' : 's'} en promedio.${otros.length ? ` ${cap(otros.join('; '))}.` : ''}`,
      enfoque: nombre,
      valores: [...base.valores, lugar, lista.length],
    };
  }
  if (enfoque.orden !== 'menos' || lista.length < 2) return base;
  const pen = lista[lista.length - 2];
  const partes = [pen !== m1 ? `le sigue el ${DIAS[pen.d]} con ${dinero(pen.prom)}` : null, `el mejor es el ${DIAS[m1.d]} con ${dinero(m1.prom)}`].filter(Boolean);
  return {
    ...base,
    principal: `El ${DIAS[ult.d]} es tu día más flojo: ${dinero(ult.prom)} en promedio`,
    cifra: { valor: dinero(ult.prom), nota: `promedio por ${DIAS[ult.d]}`, tono: 'igual' },
    frase: `${cap(partes.join('; '))}.${sinVentas.length ? ` Sin ventas: ${sinVentas.map((d) => DIAS[d]).join(', ')}.` : ''}`,
    enfoque: DIAS[ult.d],
  };
}

// ─── 8. Clientes ──────────────────────────────────────────────────────────
// Solo cuántos, nunca quiénes. `ventas` desde 60 días antes del periodo, con
// cliente_id (el de clientes_negocio) y cliente_primera (su primera compra).
// enfoque (Fase 5.1): { clientes: 'nuevos' | 'frecuentes' }.
export function clientes(ventas, r, enfoque = {}) {
  const calcule = `los clientes con teléfono de ${r.etiqueta} (${rangoTxt(r.desde, r.hasta)}); «frecuente»: ${COMPRAS_FRECUENTE} o más compras en los ${DIAS_FRECUENTES} días antes.`;
  const enP = ventas.filter((v) => enRango(v, r));
  if (!enP.length) return sinDatos('clientes', `No hubo ventas ${r.etiqueta}`, calcule);
  const ids = new Set(enP.filter((v) => v.cliente_id).map((v) => v.cliente_id));
  const primeras = new Map();
  for (const v of enP) if (v.cliente_id && v.cliente_primera) primeras.set(v.cliente_id, v.cliente_primera);
  const nuevos = [...ids].filter((id) => (primeras.get(id) || r.desde) >= r.desde).length;
  const conCliente = enP.filter((v) => v.cliente_id).length;
  const previo = { desde: sumarDias(r.desde, -DIAS_FRECUENTES), hasta: sumarDias(r.desde, -1), corte: null };
  const cuenta = new Map();
  for (const v of ventas) if (v.cliente_id && enRango(v, previo)) cuenta.set(v.cliente_id, (cuenta.get(v.cliente_id) || 0) + 1);
  const frecuentes = [...cuenta.entries()].filter(([, n]) => n >= COMPRAS_FRECUENTE).map(([id]) => id);
  const noVolvieron = frecuentes.filter((id) => !ids.has(id)).length;
  const pctCon = parte(conCliente, enP.length);
  const base = respuesta('clientes', {
    principal: `${cap(r.etiqueta)} te compraron ${entero(ids.size)} cliente${ids.size === 1 ? '' : 's'} con teléfono; ${entero(nuevos)} ${nuevos === 1 ? 'fue nuevo' : 'fueron nuevos'}`,
    cifra: { valor: entero(ids.size), nota: 'clientes con teléfono', tono: 'igual' },
    frase: `${decimal(pctCon)} % de los tickets tienen cliente con teléfono. ${frecuentes.length
      ? `De ${entero(frecuentes.length)} cliente${frecuentes.length === 1 ? '' : 's'} frecuente${frecuentes.length === 1 ? '' : 's'} de antes, ${entero(noVolvieron)} no ${noVolvieron === 1 ? 'ha' : 'han'} vuelto en este periodo.`
      : 'No había clientes frecuentes en los días antes para comparar.'}`,
    numeros: [
      { e: 'Clientes con teléfono', v: entero(ids.size), a: '' },
      { e: 'Nuevos', v: entero(nuevos), a: '' },
      { e: 'De antes', v: entero(ids.size - nuevos), a: '' },
      { e: 'Tickets con cliente', v: `${decimal(pctCon)} %`, a: `${entero(conCliente)} de ${entero(enP.length)}` },
      { e: 'Frecuentes que no han vuelto', v: entero(noVolvieron), a: `de ${entero(frecuentes.length)}` },
    ],
    calcule,
    valores: [ids.size, nuevos, ids.size - nuevos, pctCon, conCliente, enP.length, frecuentes.length, noVolvieron, COMPRAS_FRECUENTE, DIAS_FRECUENTES],
  });
  const total = `${cap(r.etiqueta)} te compraron ${entero(ids.size)} cliente${ids.size === 1 ? '' : 's'} con teléfono; ${decimal(pctCon)} % de los tickets tienen cliente con teléfono.`;
  if (enfoque.clientes === 'nuevos') {
    return {
      ...base,
      principal: `${cap(r.etiqueta)} tuviste ${entero(nuevos)} cliente${nuevos === 1 ? '' : 's'} nuevo${nuevos === 1 ? '' : 's'}, de ${entero(ids.size)} con teléfono`,
      cifra: { valor: entero(nuevos), nota: 'clientes nuevos', tono: 'igual' },
      enfoque: 'clientes nuevos',
    };
  }
  if (enfoque.clientes === 'frecuentes') {
    if (!frecuentes.length) {
      return { ...base, principal: 'No había clientes frecuentes antes de este periodo para comparar', cifra: null, frase: total, enfoque: 'clientes frecuentes' };
    }
    const f = frecuentes.length;
    return {
      ...base,
      principal: `De ${entero(f)} cliente${f === 1 ? '' : 's'} frecuente${f === 1 ? '' : 's'}, ${entero(noVolvieron)} no ${noVolvieron === 1 ? 'ha' : 'han'} vuelto ${r.etiqueta}`,
      cifra: { valor: entero(noVolvieron), nota: 'frecuentes que no han vuelto', tono: noVolvieron ? 'baja' : 'igual' },
      frase: total,
      enfoque: 'clientes frecuentes',
    };
  }
  return base;
}

// ─── Las preguntas sugeridas ──────────────────────────────────────────────
export const BAJA_MINIMA_PCT = 10;   // «bajó»: al menos 10 % menos que el mismo día de la semana anterior

/**
 * Las 4 sugeridas. La primera la decide Xabor: el día de los últimos 6 que
 * más bajó contra el mismo día de la semana anterior (al menos 10 %); si
 * ninguno bajó, «¿Cómo me fue la semana pasada?». `ventas`: los últimos 13 días.
 */
export function sugeridas(ventas, { hoy }) {
  let peor = null;
  for (let k = 1; k <= 6; k++) {
    const f = sumarDias(hoy, -k);
    const a = sumar(ventas, { desde: f, hasta: f, corte: null });
    const b = sumar(ventas, { desde: sumarDias(f, -7), hasta: sumarDias(f, -7), corte: null });
    const pct = cambio(a.venta, b.venta);
    if (pct === null || pct > -BAJA_MINIMA_PCT) continue;
    if (!peor || pct < peor.pct) peor = { f, pct, k };
  }
  const primera = peor
    ? { id: `bajo:${peor.f}`, texto: peor.k === 1 ? '¿Por qué bajó la venta ayer?' : `¿Por qué bajó la venta el ${diaDeLaSemana(peor.f)}?` }
    : { id: 'semana_pasada', texto: '¿Cómo me fue la semana pasada?' };
  return [primera, ...SUGERIDAS_FIJAS.map((s) => ({ id: s.id, texto: s.texto }))];
}
export const SUGERIDAS_FIJAS = Object.freeze([
  { id: 'menos_vendidos', texto: '¿Qué platillos se venden menos?', eleccion: { consulta: 'por_producto', periodo: 'ultimos_28', orden: 'menos' } },
  { id: 'horas', texto: '¿Qué horas necesitan más personal?', eleccion: { consulta: 'por_hora', periodo: 'ultimos_28' } },
  { id: 'dia_semana', texto: '¿Qué día de la semana vendo más?', eleccion: { consulta: 'por_dia_semana', periodo: 'ultimos_28' } },
]);

/** Una sugerida (por su id) → su consulta, o null. Valida la fecha de «bajó». */
export function eleccionDeSugerida(id, { hoy }) {
  if (typeof id !== 'string' || id.length > 40) return null;
  if (id === 'semana_pasada') return { texto: '¿Cómo me fue la semana pasada?', eleccion: { consulta: 'venta_periodo', periodo: 'semana_pasada' } };
  const m = /^bajo:(\d{4}-\d{2}-\d{2})$/.exec(id);
  if (m) {
    const f = m[1];
    if (!esFecha(f) || f > sumarDias(hoy, -1) || f < sumarDias(hoy, -6)) return null;
    const texto = f === sumarDias(hoy, -1) ? '¿Por qué bajó la venta ayer?' : `¿Por qué bajó la venta el ${diaDeLaSemana(f)}?`;
    return { texto, eleccion: { consulta: 'comparar_dia', periodo: 'fecha', fecha: f } };
  }
  const s = SUGERIDAS_FIJAS.find((x) => x.id === id);
  return s ? { texto: s.texto, eleccion: { ...s.eleccion } } : null;
}
