// Fase 2 del rediseño de Personal (30-nov-2026): UNA incidencia por persona y día.
//
// Antes, «Para revisar» enseñaba cada cosa por separado: una checada sin foto,
// un descanso sin cerrar y el turno sin salida de ese mismo descanso eran tres
// tarjetas (54 en Obispado), y la pestaña contaba solo los avisos guardados (3).
// Aquí se juntan las tres fuentes por empleado y fecha:
//
//   · checadas marcadas (listarParaRevisar): reloj desfasado, PIN no válido…
//   · alertas de secuencia (listarAlertasSecuencia): sin salida, descanso sin cerrar…
//   · avisos guardados (listarAvisos): turno sin cerrar, PIN en pausa…
//
// Las checadas cuyo ÚNICO problema es que no traen foto no hacen tarjeta: van a
// un resumen por semana. Los avisos que no son de nadie (tablet en pausa, PIN
// de nadie) van aparte, como avisos generales.
//
// Para cada día se propone un arreglo cuando el caso es claro:
//   · «Salir a descanso» al irse (el descanso nunca se cerró y el turno quedó
//     sin salida): cambiar ese descanso por SALIDA, a la misma hora.
//   · una checada repetida (doble toque): quitar la segunda.
// Lo demás se arregla a mano («Ver día») o se da por bueno («Está bien así»).
//
// Puro (sin base): lo usan la ruta y sus pruebas. Nada se borra ni se cambia:
// un arreglo es una corrección nueva (correccionesService) y «Listo» es una
// revisión nueva (solo inserción).
import { sumarDias, diaIso } from './horasChecador.js';

/** Un descanso a menos de esto de empezar el turno no se toma por la salida. */
export const MIN_TURNO_PARA_SUGERIR_MS = 4 * 3600 * 1000;

/** Las checadas «sin foto» y nada más van al resumen semanal. */
export const solo_sin_foto = (c) => (c.motivos || []).length > 0 && c.motivos.every((m) => m === 'sin_foto');
const lunesDe = (fecha) => sumarDias(fecha, 1 - diaIso(fecha));

/** El aviso, ¿de qué día habla? El turno sin cerrar habla del turno anterior. */
function fechaDeAviso(a, fechaLocal) {
  const d = a.detalle || {};
  if (a.tipo === 'turno_sin_cerrar' && d.ultima_hora) return fechaLocal(d.ultima_hora);
  if (d.hora) return fechaLocal(d.hora);
  return fechaLocal(a.created_at);
}

/**
 * El arreglo que se propone para un día, o null. `secuencia` son las alertas
 * de ese empleado y ese día.
 *
 * Devuelve { tipo, texto, correcciones: [{ accion, checada_id | correccion_id, tipo?, hora? }] }.
 * La hora va como ISO (la del evento); la ruta la pasa a la hora local.
 */
export function sugerirArreglo(secuencia) {
  // «Salir a descanso» al irse: el descanso quedó abierto y el turno se dio por
  // terminado sin salida. El inicio de descanso fue lo último del turno.
  // Si fue a menos de 4 h de empezar, más bien era un descanso de verdad y se
  // le olvidó checar al irse: ahí no se adivina (pagarle de menos es peor).
  for (const a of secuencia) {
    if (a.motivo !== 'descanso_sin_cerrar' || a.eventos.length !== 1) continue;
    const inicio = a.eventos[0];
    const sinSalida = secuencia.find((s) => s.motivo === 'sin_salida' && s.eventos.at(-1)?.clave === inicio.clave);
    if (!sinSalida) continue;
    const empezo = new Date(sinSalida.eventos[0].hora).getTime();
    if (!(new Date(inicio.hora).getTime() - empezo >= MIN_TURNO_PARA_SUGERIR_MS)) continue;
    return { tipo: 'descanso_era_salida', texto: `Cambiar «Salir a descanso» de las {hora:${inicio.hora}} por SALIDA a la misma hora`,
      correcciones: [{ ...objetivo(inicio.clave), accion: 'modificar', tipo: 'salida', hora: inicio.hora }] };
  }
  // Doble toque: la segunda sobra.
  const rep = secuencia.find((a) => a.motivo === 'repetida' && a.eventos.length === 2);
  if (rep) {
    const [, segunda] = rep.eventos;
    return { tipo: 'repetida', texto: `Quitar la checada repetida de las {hora:${segunda.hora}}`,
      correcciones: [{ ...objetivo(segunda.clave), accion: 'anular' }] };
  }
  return null;
}
const objetivo = (clave) => {
  const [clase, id] = String(clave).split(':');
  return clase === 'c' ? { checada_id: Number(id) } : { correccion_id: Number(id) };
};

/**
 * Junta todo por empleado y día. `fechaLocal(iso)` da 'AAAA-MM-DD' en la zona
 * de los negocios. Devuelve { dias, sin_foto, generales, total }:
 *   dias       [{ clave, empleado_id, numero_empleado, empleado, fecha, checadas, secuencia, avisos, sugerencia }]
 *              más reciente primero
 *   sin_foto   [{ semana, total, por_motivo, por_empleado, checadas: [ids] }] más reciente primero
 *   generales  avisos que no son de ningún empleado
 *   total      lo que hay que resolver: días + semanas sin foto + avisos generales
 */
export function agruparIncidencias({ checadas = [], secuencia = [], avisos = [] }, { fechaLocal }) {
  const dias = new Map();
  const dia = (empleado_id, fecha, quien) => {
    const clave = `${empleado_id}|${fecha}`;
    if (!dias.has(clave)) {
      dias.set(clave, { clave, empleado_id, numero_empleado: quien.numero_empleado ?? null, empleado: quien.empleado ?? null, fecha,
        checadas: [], secuencia: [], avisos: [], sugerencia: null });
    }
    const d = dias.get(clave);
    if (d.empleado === null && quien.empleado) { d.empleado = quien.empleado; d.numero_empleado = quien.numero_empleado ?? null; }
    return d;
  };
  const semanas = new Map();
  for (const c of checadas) {
    if (solo_sin_foto(c)) {
      const semana = lunesDe(c.fecha);
      if (!semanas.has(semana)) semanas.set(semana, { semana, total: 0, por_motivo: {}, por_empleado: {}, checadas: [] });
      const s = semanas.get(semana);
      s.total += 1;
      const m = c.foto_motivo || 'sin_dato';
      s.por_motivo[m] = (s.por_motivo[m] || 0) + 1;
      const quien = c.empleado || 'Sin nombre';
      s.por_empleado[quien] = (s.por_empleado[quien] || 0) + 1;
      s.checadas.push(c.id);
      continue;
    }
    dia(c.empleado_id, c.fecha, c).checadas.push(c);
  }
  for (const a of secuencia) dia(a.empleado_id, a.fecha, a).secuencia.push(a);
  const generales = [];
  for (const a of avisos) {
    if (!a.empleado_id) { generales.push(a); continue; }
    dia(a.empleado_id, fechaDeAviso(a, fechaLocal), a).avisos.push(a);
  }
  const lista = [...dias.values()];
  for (const d of lista) d.sugerencia = sugerirArreglo(d.secuencia);
  lista.sort((x, y) => (x.fecha === y.fecha ? String(x.empleado).localeCompare(String(y.empleado)) : x.fecha < y.fecha ? 1 : -1));
  const sinFoto = [...semanas.values()].sort((x, y) => (x.semana < y.semana ? 1 : -1));
  return { dias: lista, sin_foto: sinFoto, generales, total: lista.length + sinFoto.length + generales.length };
}
