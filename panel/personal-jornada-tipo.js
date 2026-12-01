// Fase 7 del rediseño de Personal (30-nov-2026): el tipo de jornada ya no se
// elige, se calcula solo con las horas, como pidió el dueño. Ley Federal del
// Trabajo, art. 60:
//
//   diurna   = entre las 6:00 y las 20:00
//   nocturna = entre las 20:00 y las 6:00
//   mixta    = tiene de las dos, siempre que lo nocturno sea MENOS de 3 h 30 min;
//              con 3 h 30 min o más de noche, cuenta como nocturna.
//
// Un horario base tiene un solo tipo para toda la semana: se toma el día más
// nocturno (nocturna > mixta > diurna), que es el que pone el tope de horas más
// bajo. Las versiones ya guardadas conservan el tipo con el que se guardaron.
//
// FUENTE ÚNICA: lo usan el panel (Horario base y Horario de la semana) y el
// servidor (personalService.validarJornada y calendarioPersonal.cambioValido).

const minutosDe = (hhmm) => {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(hhmm || '').slice(0, 5));
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

/** Las ventanas nocturnas (20:00 a 6:00) medidas desde la medianoche del día de entrada; un turno dura menos de 24 h. */
const VENTANAS_NOCTURNAS = [[-240, 360], [1200, 1800], [2640, 3240]];
export const MINIMO_NOCTURNO = 210;       // 3 h 30 min
export const MAXIMO_TURNO_CRUZADO = 720;  // 12 h: un turno que pasa de la medianoche y dura más casi siempre es un a. m. por p. m.

/** { minutos, nocturnos } de un turno, o null si las horas no sirven. Salida antes que entrada = termina al día siguiente. */
export function medirTurno(entrada, salida) {
  const e = minutosDe(entrada), s = minutosDe(salida);
  if (e === null || s === null || e === s) return null;
  const minutos = s > e ? s - e : s + 1440 - e;
  let nocturnos = 0;
  for (const [a, b] of VENTANAS_NOCTURNAS) nocturnos += Math.max(0, Math.min(e + minutos, b) - Math.max(e, a));
  return { minutos, nocturnos, cruza: s < e };
}

/** El tipo de UN turno: 'diurna', 'nocturna', 'mixta', o null si las horas no sirven. */
export function tipoDelTurno(entrada, salida) {
  const m = medirTurno(entrada, salida);
  if (!m) return null;
  if (!m.nocturnos) return 'diurna';
  if (m.nocturnos === m.minutos || m.nocturnos >= MINIMO_NOCTURNO) return 'nocturna';
  return 'mixta';
}

const RANGO = { diurna: 1, mixta: 2, nocturna: 3 };
export const NOMBRE_TIPO = { diurna: 'Diurna', nocturna: 'Nocturna', mixta: 'Mixta' };
const NOMBRE_DIA = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'];   // ISO: 1 = lunes

const duracion = (min) => {
  const h = Math.floor(min / 60), m = min % 60;
  return h && m ? `${h} h ${m} min` : h ? `${h} h` : `${m} min`;
};

/**
 * El tipo de un horario base ({ dia, entrada, salida }[]) y por qué, en palabras:
 * { tipo, razon } o { tipo: null, razon: '' } si todavía no hay horas.
 */
export function tipoDeJornada(dias) {
  let peor = null;
  for (const d of Array.isArray(dias) ? dias : []) {
    const tipo = tipoDelTurno(d?.entrada, d?.salida);
    if (!tipo) continue;
    const m = medirTurno(d.entrada, d.salida);
    if (!peor || RANGO[tipo] > RANGO[peor.tipo] || (RANGO[tipo] === RANGO[peor.tipo] && m.nocturnos > peor.m.nocturnos)) peor = { tipo, m, dia: Number(d.dia) };
  }
  if (!peor) return { tipo: null, razon: '' };
  const trabaja = NOMBRE_DIA[peor.dia - 1] ? `El ${NOMBRE_DIA[peor.dia - 1]} trabaja` : 'Trabaja';
  const razon = peor.tipo === 'diurna' ? 'Todas sus horas caen entre las 6:00 y las 20:00.'
    : peor.m.nocturnos === peor.m.minutos ? `${trabaja} solo entre las 20:00 y las 6:00.`
    : peor.tipo === 'nocturna' ? `${trabaja} ${duracion(peor.m.nocturnos)} entre las 20:00 y las 6:00 (3 h 30 min o más cuenta como nocturna).`
    : `${trabaja} ${duracion(peor.m.nocturnos)} entre las 20:00 y las 6:00 (menos de 3 h 30 min).`;
  return { tipo: peor.tipo, razon };
}

/**
 * El aviso de a. m. / p. m.: un turno que pasa de la medianoche y dura más de
 * 12 h casi siempre es un «3:00 a. m.» elegido por «3:00 p. m.» (la regla del
 * 17-nov-2026, que antes solo revisaba las jornadas diurnas). null = está bien.
 */
export function avisoTurnoLargo(entrada, salida, dia = null) {
  const m = medirTurno(entrada, salida);
  if (!m || !m.cruza || m.minutos <= MAXIMO_TURNO_CRUZADO) return null;
  const cuando = NOMBRE_DIA[Number(dia) - 1] ? `El ${NOMBRE_DIA[Number(dia) - 1]} el turno` : 'El turno';
  return `${cuando} de ${String(entrada).slice(0, 5)} a ${String(salida).slice(0, 5)} terminaría al día siguiente y duraría ${duracion(m.minutos)}. `
    + 'Si sale por la tarde, revisa que diga p.m. (las 3 de la tarde son las 15:00).';
}

// El panel lo usa desde scripts clásicos (personal.html, personal-calendario.js).
if (typeof window !== 'undefined') window.XaborJornadaTipo = { tipoDelTurno, tipoDeJornada, avisoTurnoLargo, medirTurno, NOMBRE_TIPO };
