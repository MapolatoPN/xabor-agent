// Asistente del restaurante, Mejora 4 (29-nov-2026, plan aprobado por el
// dueño): ver qué revisó.
//
// Antes, la pestaña decía «3 de 14 cosas revisadas», y el 14 eran los avisos
// que encontraron las reglas, no lo que revisaron. Lo que salió sin novedad o
// sin datos no quedaba en ningún lado. Ahora cada corrida guarda su lista de
// revisiones (17 los lunes, 12 los demás días) y la pestaña enseña
// «Revisé 12 cosas · 3 avisos», que se abre en cuatro grupos:
//   · te muestro abajo        — las tarjetas de hoy;
//   · encontré y no te muestro — con su porqué («no cupo», «te lo mostré
//                                hace 2 días y no empeoró»…);
//   · sin novedad             — y cuántas cosas comparó;
//   · no pude revisar         — y por qué («la sucursal no tiene horario
//                                capturado», «ningún producto llega a 100
//                                tickets en 4 semanas»).
//
// Funciones PURAS salvo la bandera. Lo que se guarda en la base son solo
// claves de una lista cerrada y números: ningún texto, ningún nombre. Los
// textos se escriben al leer, así se pueden corregir sin volver a revisar.
// Las cuentas las hace reglas.js (cada regla anota qué pudo comparar): aquí
// no se calcula ninguna cifra de venta.
import { TIPOS_HALLAZGO, TIPOS_CONTROL } from './reglas.js';
import { grupoDe } from './priorizar.js';
import { grupoV2 } from './recomendaciones.js';
import { NOMBRES_TIPOS } from './configuracion.js';

export const BANDERA_REVISADO = 'asistente_restaurante_revisiones_v1';
export const MAXIMO_NO_MOSTRADOS = 50;

// La lista CERRADA de revisiones, en el orden en que se enseñan. Cada tipo de
// hallazgo pertenece a exactamente una (lo exige la prueba C1).
//   unidad: [singular, plural, artículo] para «comparé los 7 días»;
//   comparables: si no comparó nada, es que no hubo datos suficientes.
export const REVISIONES = Object.freeze([
  { clave: 'descuentos', nombre: 'Descuentos', tipos: ['descuentos_altos'] },
  { clave: 'cancelaciones', nombre: 'Cancelaciones', tipos: ['cancelaciones_altas'] },
  { clave: 'cortesias', nombre: 'Cortesías', tipos: ['cortesias_altas'] },
  { clave: 'sin_forma_pago', nombre: 'Ventas sin forma de pago', tipos: ['ventas_sin_forma_pago'] },
  { clave: 'fuera_horario', nombre: 'Ventas fuera del horario', tipos: ['ventas_fuera_horario'] },
  { clave: 'incompletas', nombre: 'Ventas con datos incompletos', tipos: ['ventas_incompletas'] },
  { clave: 'productos', nombre: 'Productos', tipos: ['producto_baja', 'producto_sube'], comparables: true, unidad: ['producto', 'productos', 'los'] },
  { clave: 'categorias', nombre: 'Categorías', tipos: ['categoria_baja', 'categoria_sube'], comparables: true, unidad: ['categoría', 'categorías', 'las'] },
  { clave: 'canales', nombre: 'Canales de venta', tipos: ['canal_baja', 'canal_sube'], comparables: true, unidad: ['canal', 'canales', 'los'] },
  { clave: 'dias', nombre: 'Días de la semana', tipos: ['dia_flojo'], comparables: true, unidad: ['día', 'días', 'los'] },
  { clave: 'franjas', nombre: 'Horas del día', tipos: ['franja_floja'], comparables: true, unidad: ['franja', 'franjas', 'las'] },
  { clave: 'clientes_dejaron', nombre: 'Clientes frecuentes que no han vuelto', tipos: ['clientes_dejaron'], comparables: true },
  { clave: 'nuevos_regresan', nombre: 'Clientes nuevos que regresan', tipos: ['nuevos_regresan_menos'], lunes: true },
  { clave: 'pedidos_grandes', nombre: 'Pedidos grandes', tipos: ['pedidos_grandes'], lunes: true },
  { clave: 'combinaciones', nombre: 'Platillos que se piden juntos', tipos: ['combinaciones'], lunes: true, comparables: true, unidad: ['par', 'pares', 'los'] },
  { clave: 'poca_venta', nombre: 'Productos con poca venta', tipos: ['poca_venta'], lunes: true },
  { clave: 'clientes_cambiaron', nombre: 'Clientes que cambiaron su forma de pedir', tipos: ['clientes_cambiaron'], lunes: true, comparables: true },
]);
const POR_CLAVE = new Map(REVISIONES.map((r) => [r.clave, r]));
export const REVISION_DE_TIPO = Object.freeze(Object.fromEntries(REVISIONES.flatMap((r) => r.tipos.map((t) => [t, r.clave]))));

export const ESTADOS = Object.freeze(['aviso', 'sin_novedad', 'sin_datos', 'no_toca']);
// Por qué no se pudo revisar. Lista CERRADA: lo que no esté aquí no se guarda.
export const FALTAS = Object.freeze([
  'sin_ventas', 'pocas_ventas', 'sin_horario', 'sin_detalle', 'sin_historia',
  'pocos_tickets', 'pocos_nuevos', 'sin_comparables', 'sin_nota',
]);
const NUMEROS = ['comparados', 'total', 'minimo', 'ventas', 'tickets', 'avisos'];

const esUuid = (v) => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const entero = (n) => Math.round(Number(n) || 0).toLocaleString('es-MX');
const esCuenta = (n) => Number.isSafeInteger(n) && n >= 0;
const texto = (v, max = 80) => {
  const s = String(v ?? '').replace(/\s+/g, ' ').trim();
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
};

/** ¿Está encendida la lista en ESTA sucursal? Solo 'true' exacto. */
export async function revisionesEncendidas(db, negocioId) {
  if (!esUuid(negocioId)) { const e = new Error('negocioId requerido'); e.code = 'TENANT_CONTEXT_REQUIRED'; throw e; }
  const { rows: [r] } = await db.query(
    'SELECT valor FROM configuracion WHERE negocio_id = $1 AND clave = $2', [negocioId, BANDERA_REVISADO]);
  return String(r?.valor ?? '').trim() === 'true';
}

// Solo los números de una nota (lo demás no se guarda).
function numerosDe(nota) {
  const out = {};
  for (const k of NUMEROS) if (nota && esCuenta(nota[k])) out[k] = nota[k];
  return out;
}

/**
 * La lista de la corrida. `notas`: lo que anotó cada regla (reglas.js);
 * `hallazgos`: TODOS los candidatos del día (los mostrados y los que no);
 * `esLunes`: los semanales solo se revisan ese día.
 * Devuelve [{ clave, estado, falta?, comparados?, total?, minimo?, ventas?, tickets?, avisos? }].
 */
export function armarRevisiones({ notas = {}, hallazgos = [], esLunes = false } = {}) {
  const avisosPor = new Map();
  for (const h of hallazgos || []) {
    const r = REVISION_DE_TIPO[h?.tipo];
    if (r) avisosPor.set(r, (avisosPor.get(r) || 0) + 1);
  }
  return REVISIONES.map((r) => {
    if (r.lunes && !esLunes) return { clave: r.clave, estado: 'no_toca' };
    const nota = notas && typeof notas === 'object' ? notas[r.clave] : null;
    const nums = numerosDe(nota);
    const avisos = avisosPor.get(r.clave) || 0;
    if (avisos) return { clave: r.clave, estado: 'aviso', ...nums, avisos };
    if (!nota || typeof nota !== 'object') return { clave: r.clave, estado: 'sin_datos', falta: 'sin_nota' };
    if (nota.falta) return { clave: r.clave, estado: 'sin_datos', falta: FALTAS.includes(nota.falta) ? nota.falta : 'sin_nota', ...nums };
    if (r.comparables && nums.comparados === 0) return { clave: r.clave, estado: 'sin_datos', falta: 'sin_comparables', ...nums };
    return { clave: r.clave, estado: 'sin_novedad', ...nums };
  });
}

/** Lo guardado en la corrida, revisado otra vez al leer: solo lo que cumple la lista cerrada. */
export function revisionesDeCorrida(valor) {
  if (!Array.isArray(valor)) return null;
  const vistas = new Set();
  const lista = [];
  for (const x of valor) {
    if (!x || typeof x !== 'object' || !POR_CLAVE.has(x.clave) || vistas.has(x.clave) || !ESTADOS.includes(x.estado)) continue;
    if (x.falta !== undefined && !FALTAS.includes(x.falta)) continue;
    vistas.add(x.clave);
    lista.push({ clave: x.clave, estado: x.estado, ...(x.falta ? { falta: x.falta } : {}), ...numerosDe(x) });
  }
  return lista.length ? lista : null;
}

// ─── Los textos (se escriben al leer) ─────────────────────────────────────
const plural = (n, uno, varios) => (n === 1 ? uno : varios);

/** Por qué no se pudo revisar, en una frase corta. */
export function porqueSinDatos(item) {
  const r = POR_CLAVE.get(item?.clave);
  const m = esCuenta(item?.minimo) ? item.minimo : null;
  switch (item?.falta) {
    case 'sin_horario': return 'la sucursal no tiene horario capturado';
    case 'sin_ventas': return 'no hubo ventas en la semana';
    case 'pocas_ventas':
      return m !== null && esCuenta(item.ventas)
        ? `hubo ${entero(item.ventas)} ${plural(item.ventas, 'venta', 'ventas')} en la semana y hacen falta ${entero(m)}`
        : 'hubo muy pocas ventas en la semana';
    case 'sin_detalle': return 'no se pudo leer el detalle de los productos';
    case 'sin_historia': return 'faltan ventas de las 8 semanas que compara';
    case 'pocos_tickets':
      return m !== null ? `hacen falta ${entero(m)} tickets en 90 días` : 'hacen falta más tickets en 90 días';
    case 'pocos_nuevos':
      return m !== null ? `hacen falta ${entero(m)} clientes nuevos al mes` : 'hay muy pocos clientes nuevos';
    case 'sin_comparables': {
      const lim = m !== null ? entero(m) : null;
      switch (r?.clave) {
        case 'productos': return lim ? `ningún producto llega a ${lim} tickets en 4 semanas` : 'ningún producto tiene ventas suficientes';
        case 'categorias': return lim ? `ninguna categoría llega a ${lim} tickets en 4 semanas` : 'ninguna categoría tiene ventas suficientes';
        case 'canales': return lim ? `ningún canal llega a ${lim} tickets en 4 semanas` : 'ningún canal tiene ventas suficientes';
        case 'dias': return lim ? `ningún día llega a ${lim} tickets en 4 semanas` : 'ningún día tiene ventas suficientes';
        case 'franjas': return lim ? `ninguna franja llega a ${lim} tickets en 4 semanas` : 'ninguna franja tiene ventas suficientes';
        case 'combinaciones': return lim ? `ninguna combinación llega a ${lim} tickets juntos` : 'ninguna combinación se repite lo suficiente';
        case 'clientes_dejaron':
        case 'clientes_cambiaron':
          return lim ? `no hay clientes con ${lim} visitas o más registradas` : 'no hay clientes frecuentes registrados';
        default: return 'no hubo datos suficientes';
      }
    }
    default: return 'no se pudo revisar';
  }
}

/** Cuánto comparó una revisión sin novedad («comparé los 7 días»); vacío si no aplica. */
export function detalleSinNovedad(item) {
  const r = POR_CLAVE.get(item?.clave);
  const n = esCuenta(item?.comparados) ? item.comparados : null;
  if (!r || n === null || n === 0) return '';
  if (r.clave === 'clientes_dejaron') return `seguí a ${entero(n)} ${plural(n, 'cliente frecuente', 'clientes frecuentes')}`;
  if (r.clave === 'clientes_cambiaron') return `seguí a ${entero(n)} ${plural(n, 'cliente', 'clientes')}`;
  if (!r.unidad) return '';
  const [uno, varios, art] = r.unidad;
  const t = esCuenta(item.total) ? item.total : null;
  if (t !== null && t > n) return `comparé ${entero(n)} de ${entero(t)} ${varios}`;
  return n > 1 ? `comparé ${art} ${entero(n)} ${varios}` : `comparé 1 ${uno}`;
}

/**
 * Por qué no salió un hallazgo, en palabras del dueño. Solo frases de una
 * lista cerrada: el motivo guardado nunca llega tal cual a la pantalla.
 */
export function textoDeMotivo(motivo, { silenciado = false } = {}) {
  if (silenciado) return 'pediste no avisar de esto';
  const m = String(motivo || '');
  let x;
  if ((x = /^no cupo \(máximo (\d{1,2}) al día\)$/.exec(m))) return `no cupo (máximo ${x[1]} al día)`;
  if ((x = /^ya se mostró hace (\d{1,3}) días( y no empeoró)?$/.exec(m))) {
    const d = Number(x[1]);
    const cuando = d === 0 ? 'te lo mostré hoy' : d === 1 ? 'te lo mostré ayer' : `te lo mostré hace ${d} días`;
    return `${cuando}${x[2] ? ' y no empeoró' : ''}`;
  }
  if ((x = /^menos de \$(\d{1,12}) en juego$/.exec(m))) return `menos de $${entero(Number(x[1]))} en juego`;
  if (m === 'tipo apagado') return 'lo apagaste en Configuración';
  if (m === 'no avisar de esto') return 'pediste no avisar de esto';
  if (m === 'no útil (informativo)') return 'lo marcaste como no útil';
  if (m === 'la IA eligió otro') return 'la IA eligió otros';
  if (m.startsWith('forma: ')) return 'no pasó la revisión de Xabor';
  return 'no se muestra';
}

/**
 * El título del botón: «Revisé 12 cosas · 3 avisos», o «Revisé 9 de 12 cosas
 * · 1 aviso» si a alguna le faltaron datos. Las que no tocaban hoy no cuentan.
 */
export function tituloRevisado(revisiones, avisos) {
  const hoy = (revisiones || []).filter((x) => x.estado !== 'no_toca');
  const n = hoy.length;
  const sinDatos = hoy.filter((x) => x.estado === 'sin_datos').length;
  const a = esCuenta(avisos) ? avisos : 0;
  const cuantas = sinDatos ? `Revisé ${entero(n - sinDatos)} de ${entero(n)} cosas` : `Revisé ${entero(n)} ${plural(n, 'cosa', 'cosas')}`;
  return `${cuantas} · ${a === 0 ? 'sin avisos' : `${entero(a)} ${plural(a, 'aviso', 'avisos')}`}`;
}

const minusculaInicial = (s) => s.charAt(0).toLowerCase() + s.slice(1);
const enLista = (xs) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} y ${xs[xs.length - 1]}`);

/**
 * La lista que pinta la pestaña. `revisiones` (de revisionesDeCorrida),
 * `hallazgos`: [{ id, tipo, impacto, motivo, encabezado, titulo, silenciado }]
 * de ESTA corrida, `tarjetas`: las que se enseñan (pantalla.js), `v2`: el
 * orden en tres grupos de la Mejora 2.
 */
export function armarRevisado({ revisiones, hallazgos = [], tarjetas = [], v2 = false }) {
  const lista = revisionesDeCorrida(revisiones);
  if (!lista) return null;
  const mostradas = new Set((tarjetas || []).map((t) => String(t.id)));
  const grupo = v2 ? grupoV2 : grupoDe;
  const fuera = (hallazgos || [])
    .filter((h) => h && TIPOS_HALLAZGO.includes(h.tipo) && !mostradas.has(String(h.id)))
    .sort((a, b) => grupo(a.tipo) - grupo(b.tipo) || (Number(b.impacto) || 0) - (Number(a.impacto) || 0)
      || String(a.id).localeCompare(String(b.id), 'en', { numeric: true }));
  const noMuestro = fuera.slice(0, MAXIMO_NO_MOSTRADOS).map((h) => ({
    texto: texto(h.encabezado, 80) || NOMBRES_TIPOS[h.tipo] || texto(h.titulo, 80) || 'Aviso del asistente',
    porque: textoDeMotivo(h.motivo, { silenciado: h.silenciado === true }),
  }));
  const lunes = lista.filter((x) => x.estado === 'no_toca').map((x) => minusculaInicial(POR_CLAVE.get(x.clave).nombre));
  return {
    titulo: tituloRevisado(lista, (tarjetas || []).length),
    muestro: (tarjetas || []).map((t) => ({ texto: texto(t.encabezado, 80) })),
    noMuestro,
    noMuestroMas: Math.max(0, fuera.length - MAXIMO_NO_MOSTRADOS),
    sinNovedad: lista.filter((x) => x.estado === 'sin_novedad')
      .map((x) => ({ texto: POR_CLAVE.get(x.clave).nombre, detalle: detalleSinNovedad(x) })),
    noPude: lista.filter((x) => x.estado === 'sin_datos')
      .map((x) => ({ texto: POR_CLAVE.get(x.clave).nombre, porque: porqueSinDatos(x) })),
    lunes: lunes.length ? `Los lunes reviso además ${lunes.length} ${plural(lunes.length, 'cosa', 'cosas')}: ${enLista(lunes)}.` : null,
  };
}

/**
 * La nota del orden, según las tarjetas que de verdad salieron (antes decía
 * «las de control van primero» aunque no hubiera ninguna). Con una tarjeta o
 * ninguna, no hay orden que explicar.
 */
export function notaDeOrden({ tarjetas = [], v2 = false } = {}) {
  if (!Array.isArray(tarjetas) || tarjetas.length < 2) return null;
  if (v2) {
    const g = tarjetas.map((t) => grupoV2(t.tipo));
    if (new Set(g).size > 1) return g[0] === 0 ? 'primero lo que pide una decisión' : 'primero las buenas noticias';
    return 'de más a menos pesos en juego';
  }
  const control = tarjetas.map((t) => TIPOS_CONTROL.includes(t.tipo));
  if (control.some(Boolean) && !control.every(Boolean)) return 'las de control van primero';
  if (tarjetas.some((t) => t.redactadoConIA)) return 'en el orden que propuso la IA';
  return 'de más a menos pesos en juego';
}
