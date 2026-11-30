// Fase 3 del rediseño de Personal (30-nov-2026): el horario base contra los
// cambios por fecha del calendario.
//
// «Asignar horario» de la semana aplicaba los mismos días a todas las personas
// y marcaba el resto como descanso, sin mirar el descanso de cada quien. Un
// cambio así CONTRADICE el horario base:
//   · un día de descanso convertido en laboral → falta si no vino;
//   · un día laboral convertido en descanso   → descanso trabajado si vino.
//
// diagnosticoHorarioBase (solo lectura) lista esos días por empleado y cuenta
// las faltas, los descansos trabajados y los domingos trabajados de la semana
// tal como está y como quedaría al restaurar el horario base. Las cuentas salen
// del MISMO reporte de horas (horasDeSemana), sin reglas propias: lo que diga
// aquí es lo que dirán Asistencia y la prenómina después de restaurar.
//
// restaurarHorarioBase agrega, por semana o por empleado, un «volver al
// horario base» (accion 'habitual') en cada día que contradice la base. Las
// tablas del calendario son de solo inserción: el cambio anterior queda en el
// historial del día. Pide:
//   · la firma del diagnóstico que vio la persona (si algo cambió, 409);
//   · confirmar: true;
//   · que el negocio lo tenga encendido: configuracion
//     `personal_restaurar_horario_base` = 'true'. Nace apagado: el dueño lo
//     enciende después de revisar el diagnóstico.
// A diferencia de la planeación normal, también llega a días pasados: es la
// única forma de corregir las faltas que inventó una asignación masiva. Si la
// semana estaba cerrada, queda «requiere revisión» (cierrePersonalDatos.js) y
// quien ya la aceptó tiene que volver a aceptarla.
import { pool } from './database.js';
import { huellaSemana } from './aceptacionPersonal.js';
import { calendarioDeSemana } from './calendarioPersonal.js';
import { horasDeSemana } from './horasService.js';
import { exigirId, exigirMotivo, fallar, transaccion } from './personalOperacionComun.js';
import { esLunes, sumarDias } from './horasChecador.js';

export const BANDERA_RESTAURAR = 'personal_restaurar_horario_base';
const ESTADOS = ['turno', 'descanso'];
const claveDia = (eid, fecha) => `${eid}|${fecha}`;
const soloConsulta = () => process.env.XABOR_CALENDARIO_ESCRITURA === 'false';

export async function restaurarHabilitado(nid, q = pool) {
  const { rows: [r] } = await q.query('SELECT valor FROM configuracion WHERE negocio_id = $1 AND clave = $2', [nid, BANDERA_RESTAURAR]);
  return r?.valor === 'true';
}

function semanaValida(v) {
  if (!esLunes(v) || v < '2000-01-01' || v > '2100-12-31') fallar('Elige el lunes de la semana', 'SEMANA_INVALIDA');
  return v;
}

/** Los días cuyo cambio por fecha contradice el horario base (con o sin ausencia: la ausencia manda, así que no cuenta). */
export function contradicciones(cal) {
  const lista = [];
  for (const e of cal.empleados) {
    for (const d of e.dias) {
      if (d.origen !== 'calendario' || d.ausencia) continue;
      const base = d.horario_base?.estado;
      if (!ESTADOS.includes(base) || !ESTADOS.includes(d.estado) || base === d.estado) continue;
      // Un día pasado sí se restaura; hoy y lo que viene, con las reglas de siempre.
      const restaurable = !soloConsulta() && (d.fecha < cal.hoy || d.editable);
      lista.push({
        empleado_id: e.id, numero: e.numero, nombre: e.nombre, fecha: d.fecha, base_id: d.base, huella: d.huella,
        horario_base: d.horario_base, cambio: { estado: d.estado, entrada: d.entrada, salida: d.salida },
        autor: d.autor, motivo: d.motivo, cambiado_at: d.cambiado_at,
        restaurable, bloqueo: restaurable ? null : soloConsulta() ? 'La planeación está temporalmente disponible solo para consulta' : d.bloqueo,
      });
    }
  }
  return lista;
}
const firmaDe = (lunes, lista) => huellaSemana({ semana: lunes,
  dias: lista.map((c) => [c.empleado_id, c.fecha, c.base_id, c.huella, c.restaurable]) });

const CERO = Object.freeze({ faltas: 0, descansos_trabajados: 0, domingos_trabajados: 0 });
/** Las tres cuentas de un empleado en el reporte de horas. */
export function cuentasDe(e) {
  if (!e) return { ...CERO };
  return {
    faltas: e.totales.faltas,
    descansos_trabajados: e.dias.filter((d) => d.notas.includes('descanso_trabajado')).length,
    domingos_trabajados: e.dias.filter((d) => d.dia === 7 && d.turnos.length).length,
  };
}
const sumar = (xs) => xs.reduce((s, x) => ({ faltas: s.faltas + x.faltas,
  descansos_trabajados: s.descansos_trabajados + x.descansos_trabajados,
  domingos_trabajados: s.domingos_trabajados + x.domingos_trabajados }), { ...CERO });
const estadoDia = (d) => ({ vino: !!d?.turnos.length, falta: !!(d?.falta && !d.justificada),
  descanso_trabajado: !!d?.notas.includes('descanso_trabajado') });

export async function diagnosticoHorarioBase(nid, { semana } = {}) {
  exigirId(nid, 'Negocio');
  const lunes = semanaValida(semana);
  const cal = await calendarioDeSemana(nid, { semana: lunes });
  const lista = contradicciones(cal);
  const sin = new Set(lista.filter((c) => c.restaurable).map((c) => claveDia(c.empleado_id, c.fecha)));
  const [antes, conBase, habilitado] = await Promise.all([
    horasDeSemana(nid, { semana: lunes }),
    sin.size ? horasDeSemana(nid, { semana: lunes, sinCambios: sin }) : null,
    restaurarHabilitado(nid)]);
  const despues = conBase || antes;
  const A = new Map(antes.empleados.map((e) => [e.id, e])), D = new Map(despues.empleados.map((e) => [e.id, e]));
  const dia = (mapa, eid, fecha) => mapa.get(eid)?.dias.find((d) => d.fecha === fecha);
  const empleados = [];
  for (const c of lista) {
    let e = empleados.find((x) => x.id === c.empleado_id);
    if (!e) {
      e = { id: c.empleado_id, numero: c.numero, nombre: c.nombre, aceptacion: A.get(c.empleado_id)?.aceptacion?.estado || null,
        antes: cuentasDe(A.get(c.empleado_id)), despues: cuentasDe(D.get(c.empleado_id)), dias: [] };
      empleados.push(e);
    }
    const { empleado_id, numero, nombre, base_id, huella, ...resto } = c;
    const da = estadoDia(dia(A, c.empleado_id, c.fecha));
    e.dias.push({ ...resto, antes: da, despues: c.restaurable ? estadoDia(dia(D, c.empleado_id, c.fecha)) : da });
  }
  return {
    semana: { lunes, domingo: sumarDias(lunes, 6) }, hoy: cal.hoy, cierre: { estado: antes.cierre.estado },
    restaurar_habilitado: habilitado, solo_lectura: soloConsulta(), firma: firmaDe(lunes, lista),
    dias: lista.length, restaurables: sin.size,
    totales: { antes: sumar(antes.empleados.map(cuentasDe)), despues: sumar(despues.empleados.map(cuentasDe)) },
    empleados,
  };
}

/**
 * Vuelve al horario base los días de la semana que lo contradicen, de todos o
 * de un empleado: { semana, empleado_id?, firma, clave, confirmar: true, nota? }.
 */
export async function restaurarHorarioBase(nid, b, { actorId } = {}) {
  if (soloConsulta()) fallar('La planeación está temporalmente disponible solo para consulta. Los turnos guardados siguen vigentes.', 'CALENDARIO_SOLO_LECTURA', 503);
  exigirId(nid, 'Negocio'); exigirId(actorId, 'Administrador');
  const operacion = exigirId(b?.clave, 'Operación'), lunes = semanaValida(b.semana);
  const empleado = b.empleado_id === undefined || b.empleado_id === null ? null : exigirId(b.empleado_id, 'Empleado');
  if (typeof b.firma !== 'string' || !/^[a-f0-9]{64}$/.test(b.firma)) fallar('Vuelve a revisar el diagnóstico antes de restaurar', 'VERSION_REQUERIDA');
  if (b.confirmar !== true) fallar('Confirma que quieres restaurar el horario base', 'CONFIRMACION_REQUERIDA');
  const nota = b.nota === undefined || b.nota === null || (typeof b.nota === 'string' && !b.nota.trim()) ? null : exigirMotivo(b.nota, 200);
  const firmaOperacion = huellaSemana({ restaurar: lunes, empleado, firma: b.firma, nota });
  return transaccion(async (q) => {
    if (!(await restaurarHabilitado(nid, q))) {
      fallar('Restaurar el horario base está apagado en este negocio. Lo enciende el dueño después de revisar el diagnóstico.', 'RESTAURAR_APAGADO', 409);
    }
    await q.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [`calendario:${nid}:${operacion}`]);
    const { rows: [previa] } = await q.query('SELECT firma, creado_por FROM xecador_calendario_operaciones WHERE negocio_id = $1 AND clave = $2', [nid, operacion]);
    if (previa) {
      if (previa.firma !== firmaOperacion || previa.creado_por !== actorId) fallar('Esta operación ya se usó con otros datos', 'OPERACION_CAMBIO', 409);
      const { rows: [n] } = await q.query('SELECT count(*)::int AS n FROM xecador_turnos_calendario WHERE negocio_id = $1 AND operacion_id = $2', [nid, operacion]);
      return { restaurados: n.n, repetida: true };
    }
    // El mismo orden que la planeación normal (por id): sin abrazos mortales.
    await q.query('SELECT id FROM xecador_empleados WHERE negocio_id = $1 ORDER BY id FOR UPDATE', [nid]);
    const lista = contradicciones(await calendarioDeSemana(nid, { semana: lunes }, q));
    if (firmaDe(lunes, lista) !== b.firma) fallar('El horario de esta semana cambió. Vuelve a revisar el diagnóstico.', 'DIAGNOSTICO_CAMBIO', 409);
    const elegidos = lista.filter((c) => c.restaurable && (!empleado || c.empleado_id === empleado));
    if (!elegidos.length) fallar('No hay días que restaurar', 'NADA_QUE_RESTAURAR', 409);
    const motivo = `Restaurar horario base, semana del ${lunes}${empleado ? ` (${elegidos[0].nombre})` : ''}${nota ? `: ${nota}` : ''}`.slice(0, 300);
    await q.query(`INSERT INTO xecador_calendario_operaciones (negocio_id, clave, firma, origen, motivo, creado_por)
      VALUES ($1, $2, $3, 'asignar', $4, $5)`, [nid, operacion, firmaOperacion, motivo, actorId]);
    for (const c of elegidos) {
      await q.query(`INSERT INTO xecador_turnos_calendario (negocio_id, empleado_id, fecha, operacion_id, base, accion)
        VALUES ($1, $2, $3, $4, $5, 'habitual')`, [nid, c.empleado_id, c.fecha, operacion, c.base_id]);
    }
    return { restaurados: elegidos.length, repetida: false };
  });
}
