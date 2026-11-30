// Solo interpreta el reporte de horas existente. No cambia jornadas ni totales.
const categorias = { permiso: ['P', 'Permiso'], vacaciones: ['V', 'Vacaciones'], incapacidad: ['I', 'Incapacidad'], otro: ['J', 'Ausencia justificada'] };

// Fase 4 (30-nov-2026): en la casilla se ven como mucho CINCO estados, con
// color y palabra: asistio · tarde · falto · permiso · descanso. `vista` es
// null cuando el día todavía no tiene nada que decir (por venir, hoy antes de
// la entrada). `revisar` marca un día con algo por resolver, sin ser un
// estado aparte. `tipo`, `simbolo` y `titulo` siguen igual (filtros y balance).
export const VISTAS = ['asistio', 'tarde', 'falto', 'permiso', 'descanso'];
const PALABRAS = {
  Asistió: 'Asistió', Tarde: 'Tarde', 'Salió antes': 'Salió', Incompleta: 'Incomp.', Faltó: 'Faltó',
  Permiso: 'Perm.', Vacaciones: 'Vacac.', Incapacidad: 'Incap.', Justificada: 'Justif.',
  Descanso: 'Desc.', 'Sin horario': 'Sin hor.', Revisar: 'Revisar', '': '',
};
const palabraAusencia = { permiso: 'Permiso', vacaciones: 'Vacaciones', incapacidad: 'Incapacidad', otro: 'Justificada' };
const vistaDe = (tipo, dia, titulo) => {
  const turnos = (dia.turnos || []).length;
  switch (tipo) {
    case 'completa': case 'curso': case 'fuera_jornada': return ['asistio', 'Asistió', false];
    case 'parcial': return ['tarde', dia.retardo ? 'Tarde' : dia.salida_antes ? 'Salió antes' : 'Incompleta', false];
    case 'falta': return ['falto', 'Faltó', false];
    case 'justificada': return ['permiso', palabraAusencia[dia.ausencia?.categoria || dia.ajustes?.falta?.categoria] || 'Justificada', false];
    case 'descanso': case 'no_laboraba': return ['descanso', tipo === 'no_laboraba' ? '' : 'Descanso', false];
    case 'revision':
      if (turnos) return ['asistio', 'Asistió', true];
      if (dia.sin_jornada) return ['descanso', 'Sin horario', true];
      return [null, titulo === 'Sin registro: revisar' ? 'Revisar' : '', true];
    default: return [null, '', false];
  }
};
const armar = (tipo, simbolo, titulo, dia) => {
  const [vista, palabra, revisar] = vistaDe(tipo, dia, titulo);
  return { tipo, simbolo, titulo, vista, palabra, corta: PALABRAS[palabra] ?? palabra, revisar };
};

export function fechaDeCorte(reporte, alternativa) {
  const fecha=new Date(reporte?.generado);
  if(!reporte?.timezone || Number.isNaN(fecha.getTime()))return alternativa;
  return new Intl.DateTimeFormat('en-CA',{timeZone:reporte.timezone,year:'numeric',month:'2-digit',day:'2-digit'}).format(fecha);
}

export function asistenciaDelDia(dia, hoy) {
  const estado = (tipo, simbolo, titulo) => armar(tipo, simbolo, titulo, dia);
  const turnos = dia.turnos || [];
  const notas = dia.notas || [];
  if (dia.empleado === false) {
    return turnos.length ? estado('revision', '!', 'Checada fuera del periodo de empleo') : estado('no_laboraba', '—', 'No laboraba');
  }
  if (dia.pendientes || dia.incompletos || notas.includes('asistencia_en_ausencia')) {
    return estado('revision', '!', notas.includes('asistencia_en_ausencia') ? 'Checada durante una ausencia aprobada' : dia.incompletos ? 'Turno incompleto' : 'Checadas por revisar');
  }
  if (dia.sin_jornada) return estado('revision', '!', 'Sin jornada asignada');
  if (dia.ausencia || (dia.falta && dia.justificada)) {
    const categoria = dia.ausencia?.categoria || dia.ajustes?.falta?.categoria || 'otro';
    const [simbolo, titulo] = categorias[categoria] || categorias.otro;
    return estado('justificada', simbolo, titulo);
  }
  if (dia.en_curso) return estado('curso', '◷', 'En turno');
  if (dia.falta) return estado('falta', '×', 'Falta sin justificar');
  if (turnos.length) {
    if (dia.fecha > hoy) return estado('revision', '!', 'Registro en una fecha futura');
    if (!dia.jornada || dia.festivo) return estado('fuera_jornada', '+', dia.festivo ? 'Asistió en descanso obligatorio' : 'Asistió en su descanso');
    if (dia.retardo || dia.salida_antes || dia.dentro < dia.programado) {
      return estado('parcial', '!', dia.retardo ? 'Retardo' : dia.salida_antes ? 'Salida antes de tiempo' : 'Jornada parcial');
    }
    return estado('completa', '✓', 'Jornada completa');
  }
  if (dia.festivo) return estado('descanso', '—', 'Descanso obligatorio');
  if (!dia.jornada) return estado('descanso', '—', 'Descanso');
  if (dia.fecha < hoy && !dia.sin_llegar) return estado('revision', '!', 'Sin registro: revisar');
  return estado('programado', '·', dia.sin_llegar ? 'Sin entrada todavía' : dia.fecha === hoy ? 'Programado para hoy' : dia.fecha > hoy ? 'Día por venir' : 'Sin registro: revisar');
}

export function asistenciaDelEmpleado(empleado, { hoy, domingo }) {
  const dias = (empleado.dias || []).map(dia => ({ ...asistenciaDelDia(dia, hoy), dia,
    programado: dia.empleado !== false && !!dia.jornada && !dia.festivo }));
  const contar = tipo => dias.filter(d => d.tipo === tipo).length;
  const programados = dias.filter(d => d.programado).length;
  const asistencias = dias.filter(d => d.programado && ['completa', 'parcial'].includes(d.tipo)).length;
  const justificadas = dias.filter(d => d.programado && d.tipo === 'justificada').length;
  const faltas = contar('falta'), revision = contar('revision'), parciales = contar('parcial');
  const sinResolver = dias.some(d => d.tipo === 'curso' || (d.programado && d.tipo === 'programado'));
  let tipo, titulo;
  if (revision) [tipo, titulo] = ['revision', 'Por revisar'];
  else if (faltas) [tipo, titulo] = ['faltas', 'Con faltas'];
  else if (parciales) [tipo, titulo] = ['parcial', 'Con incidencias'];
  else if (!programados) [tipo, titulo] = ['sin_programacion', 'Sin días programados'];
  else if (sinResolver) [tipo, titulo] = ['curso', 'Semana en curso'];
  else if (justificadas) [tipo, titulo] = ['justificada', 'Con ausencia justificada'];
  else if (domingo < hoy && asistencias === programados) [tipo, titulo] = ['cumplida', 'Semana cumplida'];
  else [tipo, titulo] = ['curso', 'Al corriente'];
  return { empleado, dias, programados, asistencias, justificadas, faltas, revision, parciales, tipo, titulo };
}

export function coincideAsistencia(resumen, filtro) {
  if (filtro === 'faltas') return resumen.faltas > 0;
  if (filtro === 'revision') return resumen.revision > 0;
  if (filtro === 'parcial') return resumen.parciales > 0;
  if (filtro === 'justificada') return resumen.justificadas > 0;
  return filtro === 'todos' || resumen.tipo === filtro;
}
