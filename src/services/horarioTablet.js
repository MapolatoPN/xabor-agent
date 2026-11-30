// Fase 1 del rediseño de Personal (30-nov-2026): la tablet pregunta antes de
// registrar algo que probablemente no es lo que la persona quiso.
//
//   · «Salir a descanso» a 30 min o menos de su salida (o ya pasada):
//     «¿Ya terminaste tu turno?». En Obispado y Acuña se tocaba el descanso al
//     irse, y el turno quedaba abierto (14-nov-2026).
//   · «Registrar SALIDA» con más de 60 min por delante: «¿Vas a salir a
//     descanso?». Con «Salida» siempre resaltada se tocaba queriendo un
//     descanso (10-nov-2026).
//
// Sin horario conocido para ese turno (día de descanso trabajado, sin jornada
// capturada) no se pregunta nada: se registra lo que tocó.
//
// La regla vive aquí, sin base de datos, para probarla sola. El servidor la
// usa en identificar(); la tablet solo compara los minutos que recibe.
import { jornadaDelDia, sumarDias, msLocal } from './horasChecador.js';
import { local } from './exportacionFormato.js';

/** «Salir a descanso» a esta distancia de la salida, o menos, pregunta. */
export const PREGUNTAR_DESCANSO_MIN = 30;
/** «Registrar SALIDA» con más de esto por delante pregunta. */
export const PREGUNTAR_SALIDA_MIN = 60;
/** Quien llega hasta 3 h antes de su entrada sigue en el turno de ese día. */
const LLEGADA_ANTICIPADA_MS = 3 * 3.6e6;

/**
 * La salida programada del turno en curso.
 *   ahora       Date | ISO | ms
 *   entrada     la hora de la entrada del turno (de turnoEnCurso), o null
 *   jornadas    las del empleado, en orden de vigencia (jornadasCalendario)
 *   calendario  sus cambios por fecha (turnosCalendario): un cambio gana a la base
 * Devuelve { salida: ISO, minutos } (minutos de ahora a la salida; negativos
 * si ya pasó) o null si el turno no tiene horario.
 *
 * El turno es el del día de la entrada, o el del día anterior si cruza la
 * medianoche. Sin entrada (el turno empezó con otra checada) se busca con la
 * hora actual, así que pasada la salida ya no se encuentra: no se pregunta.
 */
export function salidaProgramada({ ahora, entrada = null, jornadas = [], calendario = [] }) {
  const ahoraMs = new Date(ahora).getTime();
  const refMs = entrada ? new Date(entrada).getTime() : ahoraMs;
  if (!Number.isFinite(ahoraMs) || !Number.isFinite(refMs)) return null;
  const hoy = local(refMs)?.fecha;
  if (!hoy) return null;
  for (const fecha of [hoy, sumarDias(hoy, -1)]) {
    const { dia } = jornadaDelDia(jornadas, fecha, calendario);
    if (!dia?.entrada || !dia?.salida) continue;
    const inicio = msLocal(fecha, dia.entrada);
    const fin = msLocal(dia.salida <= dia.entrada ? sumarDias(fecha, 1) : fecha, dia.salida);
    if (refMs >= inicio - LLEGADA_ANTICIPADA_MS && refMs < fin) {
      return { salida: new Date(fin).toISOString(), minutos: Math.round((fin - ahoraMs) / 60000) };
    }
  }
  return null;
}

/** Las fechas de horario que salidaProgramada puede necesitar: { desde, hasta } (AAAA-MM-DD), o null. */
export function fechasDelTurno({ ahora, entrada = null }) {
  const hoy = local(entrada ?? ahora)?.fecha;
  return hoy ? { desde: sumarDias(hoy, -1), hasta: hoy } : null;
}

/**
 * ¿Hay que preguntar antes de registrar `tipo`? Devuelve 'termino' («¿Ya
 * terminaste tu turno?»), 'descanso' («¿Vas a salir a descanso?») o null.
 * `minutos` es el de salidaProgramada (null sin horario).
 */
export function preguntaAntesDe(tipo, minutos) {
  if (typeof minutos !== 'number' || !Number.isFinite(minutos)) return null;
  if (tipo === 'inicio_descanso' && minutos <= PREGUNTAR_DESCANSO_MIN) return 'termino';
  if (tipo === 'salida' && minutos > PREGUNTAR_SALIDA_MIN) return 'descanso';
  return null;
}
