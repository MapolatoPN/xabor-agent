// Fase 4 del rediseño de Personal (30-nov-2026): «Hoy», cómo va cada persona
// en este momento. Solo interpreta el reporte de horas de la semana (el mismo
// de Asistencia y la prenómina): el retardo, la falta y «sin entrada todavía»
// los decide el servidor; aquí no hay reglas propias.
//
//   🟢 Llegó 7:02 · 🟡 Llegó tarde (12 min) · 🔴 No ha llegado · 🔴 Faltó
//   🔵 En descanso · ✅ Ya salió · ⏳ Entra a las 9:00 · ⚪ Descansa hoy
//   ⚪ Vacaciones / Permiso / Incapacidad hoy · ⚪ Sin horario
const AUSENCIA = { permiso: 'Permiso', vacaciones: 'Vacaciones', incapacidad: 'Incapacidad', otro: 'Ausencia justificada' };
// Primero lo que pide atención.
const ORDEN = ['falta', 'sin_llegar', 'tarde', 'descanso_turno', 'llego', 'salio', 'por_entrar', 'sin_horario', 'ausencia', 'descansa'];
const estado = (tipo, icono, texto, detalle = '') => ({ tipo, icono, texto, detalle });

/** ¿Le toca trabajar hoy? (jornada del día, sin festivo ni ausencia aprobada, y ya era empleado). */
export const programadoHoy = (d) => !!d && d.empleado !== false && !!d.jornada && !d.festivo && !d.ausencia;

/**
 * El estado de una persona hoy. `d` es su día en el reporte de horas; `hora`
 * convierte una hora ISO a «7:02» en la zona del negocio. null si no laboraba.
 */
export function estadoDeHoy(d, hora) {
  if (!d || d.empleado === false) return null;
  const turnos = d.turnos || [];
  const programado = programadoHoy(d);
  if (turnos.length) {
    const primero = turnos[0], ultimo = turnos.at(-1);
    // Checó sin que le tocara: se dice por qué no le tocaba.
    const suDescanso = programado ? ''
      : d.sin_jornada ? 'Sin horario capturado'
      : d.ausencia ? `Tenía ${(AUSENCIA[d.ausencia.categoria] || AUSENCIA.otro).toLowerCase()} hoy`
      : d.festivo ? 'En descanso obligatorio' : 'En su día de descanso';
    if (!ultimo.salida) {
      const pausa = (ultimo.descansos || []).at(-1);
      if (pausa?.desde && !pausa.hasta) return estado('descanso_turno', '🔵', 'En descanso', [`Desde las ${hora(pausa.desde)}`, suDescanso].filter(Boolean).join(' · '));
      if (programado && d.retardo > 0) return estado('tarde', '🟡', `Llegó tarde (${d.retardo} min)`, primero.entrada ? `Entró a las ${hora(primero.entrada)}` : '');
      return estado('llego', '🟢', primero.entrada ? `Llegó ${hora(primero.entrada)}` : 'Llegó', suDescanso);
    }
    const tarde = programado && d.retardo > 0 ? `Llegó tarde (${d.retardo} min)` : '';
    return estado('salio', '✅', 'Ya salió', [`A las ${hora(ultimo.salida)}`, tarde, suDescanso].filter(Boolean).join(' · '));
  }
  if (d.ausencia) return estado('ausencia', '⚪', `${AUSENCIA[d.ausencia.categoria] || AUSENCIA.otro} hoy`, d.ausencia.motivo || '');
  // Sin horario capturado no es descanso: no se sabe si le toca.
  if (d.sin_jornada) return estado('sin_horario', '⚪', 'Sin horario', 'Captúralo en Equipo › ⋯ › Cambiar horario');
  if (!d.jornada) return estado('descansa', '⚪', 'Descansa hoy');
  if (d.festivo) return estado('descansa', '⚪', 'Descansa hoy', 'Descanso obligatorio');
  const horario = `Su horario: ${d.jornada.entrada} a ${d.jornada.salida}`;
  if (d.falta && d.justificada) return estado('ausencia', '⚪', 'Falta justificada', d.ajustes?.falta?.motivo || '');
  if (d.falta) return estado('falta', '🔴', 'Faltó', horario);
  if (d.sin_llegar) return estado('sin_llegar', '🔴', 'No ha llegado', `Entra a las ${d.jornada.entrada}`);
  return estado('por_entrar', '⏳', `Entra a las ${d.jornada.entrada}`, horario);
}

const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;

/**
 * Todo el equipo hoy: una fila por persona (primero lo que pide atención) y el
 * resumen «11 de 13 ya llegaron · 1 tarde · 1 no ha llegado · 1 falta».
 */
export function resumenDeHoy(empleados, hoy, hora) {
  const filas = [];
  for (const e of empleados || []) {
    const d = (e.dias || []).find((x) => x.fecha === hoy);
    const est = estadoDeHoy(d, hora);
    if (est) filas.push({ empleado: { id: e.id, numero: e.numero, nombre: e.nombre, sucursal: e.sucursal || null }, programado: programadoHoy(d), llego: !!d.turnos?.length, retardo: d.retardo || 0, ...est });
  }
  filas.sort((a, b) => ORDEN.indexOf(a.tipo) - ORDEN.indexOf(b.tipo) || a.empleado.numero - b.empleado.numero);
  const prog = filas.filter((f) => f.programado);
  const cuentas = {
    programados: prog.length,
    llegaron: prog.filter((f) => f.llego).length,
    tarde: prog.filter((f) => f.retardo > 0 && f.llego).length,
    sin_llegar: filas.filter((f) => f.tipo === 'sin_llegar').length,
    faltas: filas.filter((f) => f.tipo === 'falta').length,
  };
  const partes = cuentas.programados ? [`${cuentas.llegaron} de ${cuentas.programados} ya llegaron`] : ['Hoy nadie tiene turno programado'];
  if (cuentas.tarde) partes.push(`${cuentas.tarde} tarde`);
  if (cuentas.sin_llegar) partes.push(plural(cuentas.sin_llegar, 'no ha llegado', 'no han llegado'));
  if (cuentas.faltas) partes.push(plural(cuentas.faltas, 'falta', 'faltas'));
  return { filas, ...cuentas, texto: partes.join(' · ') };
}
