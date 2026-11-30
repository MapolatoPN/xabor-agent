// XECADOR · Horas y faltas de la semana — Parte B4.
//
// Sobre los turnos del resumen (exportacionFormato.turnosCrudos: un turno es
// el mismo en el resumen y aquí) y la jornada que regía cada día, calcula lo
// que pide la nómina: horas contra la jornada, extra autorizada, retardos y
// faltas. No toca la base; los datos los junta horasService.js.
//
// Reglas que decidió Mario (14-nov-2026):
//   · Cuenta la jornada. Lo checado antes de la entrada o después de la salida
//     (y un turno en un día de descanso) se ve aparte, «fuera de jornada», y
//     solo suma si el administrador lo autoriza como extra.
//   · El descanso se paga: no se descuenta de las horas.
//   · Sin tolerancia: una entrada en un minuto posterior al de la jornada es
//     retardo (7:01 con jornada de 7:00). A las 7:00:59 todavía no.
//   · La semana va de lunes a domingo.
// Lo que dice la Ley Federal del Trabajo (no lo decide el negocio):
//   · Límites por vigencia (DOF 01-05-2026, transitorios segundo y cuarto).
//     Las semanas que cruzan un cambio requieren revisión administrativa.
//   · Los días de descanso obligatorio (art. 74) no son falta y, si se
//     trabajan, se marca. El día de elecciones no se calcula: lo fija la ley
//     electoral.
//   · Un turno de más de 6 h sin ningún descanso se marca (art. 63: en jornada
//     continua corresponde al menos media hora).
import { empleadoEnFecha } from './periodosLaborales.js';
import { local, celdaCsv } from './exportacionFormato.js';

const MIN_MS = 6e4;
const HORA_MS = 36e5;
export const SIN_DESCANSO_HORAS = 6;
// Máximo de la jornada semanal. Cada renglón rige desde su fecha: si la ley
// baja el máximo (la reducción gradual a 40 h), se agrega un renglón aquí.
export const MAXIMO_SEMANAL = [{ desde: '1970-01-01', horas: 48 },
 {desde:'2027-01-01',horas:46},{desde:'2028-01-01',horas:44},
 {desde:'2029-01-01',horas:42},{desde:'2030-01-01',horas:40}];

export const maximoSemanalHoras = (lunes) => MAXIMO_SEMANAL.filter((m) => m.desde <= lunes).at(-1).horas;
export function limitesExtra(fecha) {
 const anio=Number(fecha.slice(0,4));
 return {dobles:(anio>=2030?12:anio===2029?11:anio===2028?10:9)*60,
  dia:(fecha>='2026-05-01'?4:3)*60,dias:fecha>='2026-05-01'?4:3};
}

// ── Fechas ──────────────────────────────────────────────────────────────────
export function sumarDias(iso, n) {
  const [a, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(a, m - 1, d + n)).toISOString().slice(0, 10);
}
/** 1 = lunes … 7 = domingo (como guarda la jornada). */
export function diaIso(iso) {
  const [a, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(a, m - 1, d)).getUTCDay() || 7;
}
export const esLunes = (iso) => typeof iso === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(iso)
  && sumarDias(iso, 0) === iso && diaIso(iso) === 1;
const fechaLocal = (ms) => local(ms)?.fecha ?? '';

/** Una hora de pared en America/Matamoros ('AAAA-MM-DD', 'HH:MM') → ms. */
export function msLocal(fecha, hhmm) {
  const [a, m, d] = fecha.split('-').map(Number);
  const [h, mi] = hhmm.split(':').map(Number);
  const objetivo = Date.UTC(a, m - 1, d, h, mi);
  let t = objetivo;
  for (let i = 0; i < 3; i++) {
    const l = local(t);
    const [la, lm, ld] = l.fecha.split('-').map(Number);
    const [lh, lmi, ls] = l.hora.split(':').map(Number);
    const visto = Date.UTC(la, lm - 1, ld, lh, lmi, ls);
    if (visto === objetivo) return t;
    t += objetivo - visto;
  }
  return t;   // una hora que no existe (cambio de horario): la más cercana
}

function enesimoLunes(anio, mes, n) {
  const primero = new Date(Date.UTC(anio, mes - 1, 1)).getUTCDay();
  return new Date(Date.UTC(anio, mes - 1, 1 + ((8 - primero) % 7) + 7 * (n - 1))).toISOString().slice(0, 10);
}
/** El nombre del día de descanso obligatorio (LFT art. 74), o null si ese día no lo es. Sin el día de elecciones. */
export function nombreDescansoObligatorio(iso) {
  const anio = Number(iso.slice(0, 4));
  const dias = {
    [`${anio}-01-01`]: 'Año Nuevo', [enesimoLunes(anio, 2, 1)]: 'Día de la Constitución',
    [enesimoLunes(anio, 3, 3)]: 'Natalicio de Benito Juárez', [`${anio}-05-01`]: 'Día del Trabajo',
    [`${anio}-09-16`]: 'Día de la Independencia', [enesimoLunes(anio, 11, 3)]: 'Día de la Revolución',
    [`${anio}-12-25`]: 'Navidad',
  };
  // El 1 de octubre de cada seis años, con la transmisión del Poder Ejecutivo.
  if (anio >= 2024 && (anio - 2024) % 6 === 0) dias[`${anio}-10-01`] = 'Transmisión del Poder Ejecutivo';
  return dias[iso] || null;
}
/** ¿Día de descanso obligatorio (LFT art. 74)? Sin el día de elecciones. */
export function descansoObligatorio(iso) {
  return nombreDescansoObligatorio(iso) !== null;
}

/** La jornada que regía en esa fecha y su horario de ese día (null = descanso). */
export function jornadaDelDia(jornadas, fecha, calendario = []) {
  const plan=calendario.find(p=>p.fecha===fecha);
  if(plan && plan.accion!=='habitual')return {jornada:{tipo:plan.tipo || 'diurna'},dia:plan.accion==='turno'?{dia:diaIso(fecha),entrada:plan.entrada,salida:plan.salida}:null,calendario:plan};
  let rige = null;
  for (const j of jornadas || []) if (j.vigente_desde <= fecha) rige = j;   // en orden de vigencia
  if (!rige) return { jornada: null, dia: null };
  const d = (rige.dias || []).find((x) => Number(x.dia) === diaIso(fecha));
  return { jornada: rige, dia: d || null };
}

const minutos = (ms) => Math.round(ms / MIN_MS);
const iso = (ms) => (ms === null || ms === undefined ? null : new Date(ms).toISOString());

/**
 * Las horas de UN empleado en la semana que empieza en `lunes`.
 *   turnos     los de turnosCrudos (ms), los que empiezan en esa semana
 *   jornadas   [{ vigente_desde, tipo, dias: [{ dia, entrada, salida }] }] en orden de vigencia
 *   ajustes    [{ id, fecha, tipo: 'extra'|'falta', minutos, justificada, motivo, autor, created_at }]
 *              en orden de creación: el último de cada día y tipo es el que manda
 * Todo lo que regresa en minutos.
 */
export function horasDeLaSemana({ lunes, turnos = [], jornadas = [], calendario = [], ajustes = [], fechaIngreso = null, bajaFecha = null, periodos = null, ausencias = [], ahora }) {
  const ahoraMs = new Date(ahora).getTime();
  const ultimo = new Map();
  for (const a of ajustes) ultimo.set(`${a.fecha}|${a.tipo}`, a);
  const dias = [];
  for (let i = 0; i < 7; i++) {
    const fecha = sumarDias(lunes, i);
    const { jornada, dia: jd, calendario:plan } = jornadaDelDia(jornadas, fecha, calendario);
    const festivo = descansoObligatorio(fecha);
    const j0 = jd ? msLocal(fecha, jd.entrada) : null;
    // Salida antes que entrada: el turno cruza la medianoche.
    const j1 = jd ? msLocal(jd.salida <= jd.entrada ? sumarDias(fecha, 1) : fecha, jd.salida) : null;

    const suyos = turnos.filter((t) => fechaLocal(t.inicio) === fecha);
    let dentro = 0, fuera = 0, pendientes = 0, incompletos = 0, enCurso = false;
    const notas = new Set();
    for (const t of suyos) {
      if (t.entrada !== null && t.salida !== null) {
        const total = Math.max(0, t.salida - t.entrada);
        if (t.eventos?.some(e => !e.revisada && e.revisar?.length)) {
          pendientes += total; notas.add('pendiente_revision'); continue;
        }
        const solapa = jd ? Math.max(0, Math.min(t.salida, j1) - Math.max(t.entrada, j0)) : 0;
        dentro += solapa;
        fuera += total - solapa;
        const descanso = t.descansos.reduce((s, d) => s + (d.desde !== null && d.hasta !== null ? d.hasta - d.desde : 0), 0);
        if (total > SIN_DESCANSO_HORAS * HORA_MS && descanso < MIN_MS) notas.add('sin_descanso');
      } else if (t.notas.has('en_turno') || t.notas.has('en_descanso')) {
        enCurso = true;
      } else {
        incompletos += 1;
      }
    }
    if (incompletos) notas.add('incompleto');
    if (suyos.length && !jornada) notas.add('sin_jornada');
    else if (suyos.length && !jd) notas.add('descanso_trabajado');
    if (suyos.length && festivo) notas.add('festivo_trabajado');

    // Retardo: la entrada del primer turno del día contra la de la jornada.
    const confirmados = suyos.filter(t => !t.eventos?.some(e => !e.revisada && e.revisar?.length));
    const primera = confirmados[0]?.entrada ?? null;
    const retardo = jd && primera !== null && primera - j0 >= MIN_MS ? Math.floor((primera - j0) / MIN_MS) : 0;
    const ultimaSalida = confirmados.at(-1)?.salida ?? null;
    const salidaAntes = jd && ultimaSalida !== null && j1 - ultimaSalida >= MIN_MS ? Math.floor((j1 - ultimaSalida) / MIN_MS) : 0;

    // Falta: día con jornada, ya terminado, sin ningún turno, mientras era
    // empleado y que no sea de descanso obligatorio.
    const empleado = periodos ? empleadoEnFecha(fecha, periodos) : (!fechaIngreso || fecha >= fechaIngreso) && (!bajaFecha || fecha < bajaFecha);
    const aprobada = empleado && jd && !festivo ? ausencias.find(a=>a.dias.includes(fecha)) : null;
    const ausencia = aprobada ? {id:aprobada.id,categoria:aprobada.categoria,motivo:aprobada.motivo,desde:aprobada.desde,hasta:aprobada.hasta,version:aprobada.version} : null;
    if(ausencia && suyos.length) notas.add('asistencia_en_ausencia');
    let falta = false, sinLlegar = false;
    if (jd && !festivo && empleado && !suyos.length) {
      if (ahoraMs >= j1) falta = true;
      else if (ahoraMs >= j0) sinLlegar = true;
    }
    const ajusteFalta = ultimo.get(`${fecha}|falta`) || null;
    const ajusteExtra = ultimo.get(`${fecha}|extra`) || null;
    const justificada = falta && (!!ausencia || ajusteFalta?.justificada === true);

    const dentroMin = minutos(dentro);
    const fueraMin = minutos(fuera);
    const autorizado = Math.min(ajusteExtra ? ajusteExtra.minutos : 0, fueraMin);
    dias.push({
      fecha, dia: diaIso(fecha), festivo, ...(ausencia ? {ausencia} : {}),
      ...(plan?{calendario:{id:plan.id,accion:plan.accion,motivo:plan.motivo,autor:plan.autor,created_at:plan.created_at}}:{}),
      jornada: jd ? { tipo: jornada.tipo, entrada: jd.entrada, salida: jd.salida } : null,
      sin_jornada: !jornada,
      turnos: suyos.map((t) => ({
        entrada: iso(t.entrada), salida: iso(t.salida),
        descansos: t.descansos.map((d) => ({ desde: iso(d.desde), hasta: iso(d.hasta) })),
      })),
      empleado, pendientes: minutos(pendientes), programado: empleado && jd && !festivo ? minutos(j1 - j0) : 0,
      dentro: dentroMin, fuera: fueraMin, autorizado, trabajado: dentroMin + autorizado,
      retardo, salida_antes: salidaAntes, falta, justificada, sin_llegar: sinLlegar && !ausencia, en_curso: enCurso, incompletos,
      ajustes: { extra: ajusteExtra, falta: ajusteFalta },
      notas: [...notas],
    });
  }

  const suma = (k) => dias.reduce((s, d) => s + d[k], 0);
  const extra = suma('autorizado');
  const maximo = maximoSemanalHoras(lunes);
  const limites=limitesExtra(lunes);
  const totales = {
    programado: suma('programado'), dentro: suma('dentro'), fuera: suma('fuera'),
    autorizado: extra, trabajado: suma('trabajado'), pendientes: suma('pendientes'),
    extra_dobles: Math.min(extra, limites.dobles), extra_triples: Math.max(0, extra - limites.dobles),
    retardos: dias.filter((d) => d.retardo > 0).length, minutos_retardo: suma('retardo'),
    faltas: dias.filter((d) => d.falta && !d.justificada).length, justificadas: dias.filter((d) => d.justificada).length,
    incompletos: suma('incompletos'),
  };
  const avisos = [];
  if(dias.some(d=>d.notas.includes('asistencia_en_ausencia'))) avisos.push('asistencia_en_ausencia');
  if (totales.pendientes) avisos.push('pendiente_revision');
  if (!dias.some((d) => !d.sin_jornada) || (calendario.length&&dias.some(d=>d.empleado&&d.sin_jornada))) avisos.push('sin_jornada');
  if (dias.some((d) => d.autorizado > limitesExtra(d.fecha).dia)) avisos.push(lunes>='2026-05-01'?'extra_mas_de_4_h':'extra_mas_de_3_h');
  if (dias.filter((d) => d.autorizado > 0).length > limites.dias) avisos.push(limites.dias===4?'extra_mas_de_4_dias':'extra_mas_de_3_dias');
  if(lunes>='2026-05-01'&&extra>limites.dobles+240)avisos.push('extra_sobre_maximo');
  if(dias.some(d=>d.fecha>='2026-05-01'&&d.dentro+d.fuera>720))avisos.push('trabajo_mas_de_12_h');
  const domingo=sumarDias(lunes,6);
  if(maximo!==maximoSemanalHoras(domingo)||JSON.stringify(limites)!==JSON.stringify(limitesExtra(domingo)))avisos.push('semana_cambio_limites');
  if (totales.programado > maximo * 60) avisos.push('jornada_sobre_maximo');
  return { dias, totales, avisos, maximo_semanal_horas: maximo };
}

// ── Textos y CSV ────────────────────────────────────────────────────────────
export const TEXTOS_HORAS = {
  nota: {
    asistencia_en_ausencia: 'Registró asistencia durante una ausencia aprobada',
    pendiente_revision: 'Horas pendientes de revisar: todavía no se suman',
    incompleto: 'Turno incompleto: corrígelo para contar sus horas', sin_jornada: 'Sin jornada capturada',
    descanso_trabajado: 'Trabajó en su día de descanso', festivo_trabajado: 'Trabajó en día de descanso obligatorio',
    sin_descanso: 'Más de 6 h sin descanso',
  },
  aviso: {
    asistencia_en_ausencia: 'Hay asistencia durante una ausencia aprobada: revisa el periodo antes de cerrar la semana',
    pendiente_revision: 'Hay checadas para revisar. Sus horas no se suman hasta revisarlas o corregirlas.',
    sin_jornada: 'Sin jornada capturada: captúrala en Empleados para calcular sus horas',
    extra_mas_de_3_h: 'Un día pasa de 3 h de extra (LFT art. 66)',
    extra_mas_de_3_dias: 'Extra en más de 3 días de la semana (LFT art. 66)',
    extra_mas_de_4_h: 'Un día pasa de 4 h de extra (LFT art. 66)',
    extra_mas_de_4_dias: 'Extra en más de 4 días de la semana (LFT art. 66)',
    extra_sobre_maximo: 'Las extras superan el límite semanal más las 4 h adicionales del art. 68',
    trabajo_mas_de_12_h: 'Trabajo de más de 12 h en un día (LFT art. 68)',
    semana_cambio_limites: 'La semana cruza un cambio legal de límites: revisar su distribución e importes',
    jornada_sobre_maximo: 'La jornada de la semana pasa del máximo legal',
  },
};

/** 125 → '2:05' */
export const hm = (min) => `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')}`;

const DIA_LARGO = { 1: 'lunes', 2: 'martes', 3: 'miércoles', 4: 'jueves', 5: 'viernes', 6: 'sábado', 7: 'domingo' };
const fechaCorta = (f) => `${f.slice(8, 10)}/${f.slice(5, 7)}/${f.slice(0, 4)}`;
const horaCorta = (v) => (local(v)?.hora ?? '').slice(0, 5);

/** Lo que dice la columna «Observaciones» de un día. */
export function observacionesDelDia(d) {
  const o = [];
  if(d.calendario)o.push(d.calendario.accion==='descanso'?'Descanso del calendario':'Turno del calendario');
  if(d.ausencia) o.push(({permiso:'Permiso aprobado',vacaciones:'Vacaciones aprobadas',incapacidad:'Incapacidad aprobada'}[d.ausencia.categoria] || 'Ausencia aprobada')+': '+d.ausencia.motivo);
  if (d.en_curso) o.push('En turno');
  if (d.sin_llegar) o.push('Sin entrada todavía');
  if (d.salida_antes) o.push(`Salió ${d.salida_antes} min antes`);
  for (const n of d.notas) o.push(TEXTOS_HORAS.nota[n] || n);
  if (d.festivo && !d.notas.includes('festivo_trabajado')) o.push('Día de descanso obligatorio');
  if (d.autorizado && d.ajustes.extra?.motivo) o.push(`Extra: ${d.ajustes.extra.motivo}`);
  return o;
}

export const COLUMNAS_HORAS = [
  'Fecha', 'Día', 'Núm.', 'Empleado', 'Jornada', 'Entrada', 'Salida', 'Horas en jornada', 'Fuera de jornada',
  'Extra autorizada', 'Horas computables (descanso pagado)', 'Retardo (min)', 'Falta', 'Observaciones', 'Horas pendientes de revisión', 'Estado de la semana', 'Revisión del empleado', 'Comentario del empleado',
];

/**
 * El CSV de la semana: un renglón por empleado y día, y uno de total por
 * empleado. Con encabezado y CRLF (sin BOM: lo pone la ruta).
 *   reporte: { semana: { lunes, domingo }, empleados: [{ numero, nombre, dias, totales, avisos }] }
 */
export function csvHoras(reporte) {
  const estadoCierre=({cerrada:'Cerrada',abierta:'Abierta',requiere_revision:'Requiere revisión'}[reporte.cierre?.estado] || 'Sin cierre');
  const lineas = [COLUMNAS_HORAS.map((c) => celdaCsv(c)).join(',')];
  const renglon = (celdas, textos = []) => lineas.push(celdas.map((v, i) => celdaCsv(v, { texto: textos.includes(i) })).join(','));
  for (const e of reporte.empleados) {
    const aceptacion=({aceptada:'Aceptada por el empleado',en_desacuerdo:'Empleado pide corrección',requiere_nueva_aceptacion:'Requiere nueva aceptación'}[e.aceptacion?.estado] || 'Sin respuesta del empleado');
    const comentario=e.aceptacion?.comentario || '';
    for (const d of e.dias) {
      const jornada = d.jornada ? `${d.jornada.entrada}-${d.jornada.salida}` : d.sin_jornada ? 'Sin jornada' : 'Descanso';
      const falta = !d.falta ? '' : d.justificada ? `Justificada: ${d.ausencia?.motivo || d.ajustes.falta?.motivo || ''}` : 'Sí';
      renglon([
        fechaCorta(d.fecha), DIA_LARGO[d.dia], e.numero, e.nombre, jornada,
        d.turnos.map((t) => (t.entrada ? horaCorta(t.entrada) : '?')).join('; '),
        d.turnos.map((t) => (t.salida ? horaCorta(t.salida) : '?')).join('; '),
        d.turnos.length ? hm(d.dentro) : '', d.fuera ? hm(d.fuera) : '', d.autorizado ? hm(d.autorizado) : '',
        d.turnos.length ? hm(d.trabajado) : '', d.retardo || '', falta, observacionesDelDia(d).join('; '), d.pendientes ? hm(d.pendientes) : '', estadoCierre, aceptacion, comentario,
      ], [3, 12, 13, 17]);
    }
    const t = e.totales;
    renglon([
      `${fechaCorta(reporte.semana.lunes)} a ${fechaCorta(reporte.semana.domingo)}`, 'Total', e.numero, e.nombre,
      `${hm(t.programado)} programadas`, '', '', hm(t.dentro), hm(t.fuera), hm(t.autorizado), hm(t.trabajado),
      t.retardos ? `${t.retardos} (${t.minutos_retardo} min)` : '',
      t.faltas || t.justificadas ? `${t.faltas}${t.justificadas ? ` y ${t.justificadas} justificada(s)` : ''}` : '',
      [t.autorizado ? `Extra: ${hm(t.extra_dobles)} dobles, ${hm(t.extra_triples)} triples` : '',
        ...e.avisos.map((a) => TEXTOS_HORAS.aviso[a] || a)].filter(Boolean).join('; '), hm(t.pendientes || 0), estadoCierre, aceptacion, comentario,
    ], [3, 17]);
  }
  return lineas.join('\r\n') + '\r\n';
}
