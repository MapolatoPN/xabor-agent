// Asistente del restaurante, Mejora 6 (1-dic-2026, plan aprobado por el
// dueño): «Clientes frecuentes que dejaron de venir» con cuentas que no inflan.
//
// Medido en Obispado: el aviso decía 9 clientes que «gastaban $22,656 al mes»
// y uno solo pesaba $10,229. Vino 4 días seguidos y no volvió: para la regla
// eso era «frecuente» (una visita al día) y, como sus visitas cabían en menos
// de un mes, todo lo que gastó contaba como su gasto MENSUAL. Por esos pesos
// el aviso salió primero en la pantalla.
//
// Con la bandera asistente_restaurante_frecuentes_v2 (nace apagada; sin ella
// la regla queda exactamente como antes):
//   · «frecuente» pide además que las visitas caigan en 3 semanas distintas
//     o más (de lunes a domingo): 4 días seguidos ya no lo son;
//   · el gasto al mes es lo que gastó entre el tiempo que lo vimos venir (de
//     la primera visita a la última, más su ritmo de siempre), y nunca se
//     divide entre menos de un mes: no se proyecta hacia arriba.
//
// Las funciones de cuenta son PURAS (las usa reglas.js); la única que toca
// la base lee la bandera de UNA sucursal.

export const BANDERA_FRECUENTES_V2 = 'asistente_restaurante_frecuentes_v2';

const DIA_MS = 24 * 60 * 60 * 1000;
const esUuid = (v) => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

/** Cuántas semanas distintas (de lunes a domingo) tocan estas fechas AAAA-MM-DD. */
export function semanasDistintas(fechas) {
  const lunes = new Set();
  for (const f of fechas || []) {
    const t = Date.parse(`${f}T00:00:00Z`);
    if (!Number.isFinite(t)) continue;
    const dia = new Date(t).getUTCDay(); // 0 = domingo
    lunes.add(t - ((dia + 6) % 7) * DIA_MS);
  }
  return lunes.size;
}

/**
 * Lo que gastaba al mes: lo gastado entre los días que lo vimos venir
 * (`lapso` de la primera visita a la última, más `cada`, su ritmo), con un
 * mes como mínimo. En pesos, a dos decimales.
 */
export function gastoAlMes(gasto, lapso, cada) {
  const dias = Math.max(30, (Number(lapso) || 0) + (Number(cada) || 0));
  return Math.round(((Number(gasto) || 0) * 30 / dias) * 100) / 100;
}

/** ¿Está encendida en ESTA sucursal? Solo el texto 'true' la enciende. */
export async function frecuentesV2Encendida(db, negocioId) {
  if (!esUuid(negocioId)) { const e = new Error('negocioId requerido'); e.code = 'TENANT_CONTEXT_REQUIRED'; throw e; }
  const { rows: [r] } = await db.query(
    'SELECT valor FROM configuracion WHERE negocio_id = $1 AND clave = $2', [negocioId, BANDERA_FRECUENTES_V2]);
  return String(r?.valor ?? '').trim() === 'true';
}
