// Fase 5 del rediseño de Personal (30-nov-2026): la tarifa por hora se calcula
// sola a partir del sueldo y del horario base, como pidió el dueño:
//
//   sueldo semanal ÷ días laborables ÷ horas de la jornada diaria
//
// Si los días no duran lo mismo, las «horas de la jornada diaria» son el
// promedio de la semana, así que la cuenta equivale a sueldo ÷ horas de la
// semana. Todo va en centavos (MXN) y se redondea al centavo, la mitad hacia
// arriba. Una tarifa acordada a mano («Usar otra tarifa») siempre gana.
//
// FUENTE ÚNICA: este archivo lo usan la ficha del empleado (panel) y la
// prenómina (src/services/prenominaPersonal.js). No dupliques la cuenta.

const minutosDe = (hhmm) => {
  const m = /^(\d{2}):(\d{2})$/.exec(String(hhmm || ''));
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

/** Minutos de un día del horario. Si la salida es igual o anterior a la entrada, el turno termina al día siguiente (igual que el reporte de horas). */
export function minutosDelDia(dia) {
  const e = minutosDe(dia?.entrada), s = minutosDe(dia?.salida);
  if (e === null || s === null) return 0;
  return s > e ? s - e : s + 1440 - e;
}

/** Días y minutos de un horario base: { dias, minutos } (0 y 0 si no hay horario). */
export function medidaDelHorario(jornada) {
  const dias = (jornada?.dias || []).filter((d) => minutosDelDia(d) > 0);
  return { dias: dias.length, minutos: dias.reduce((n, d) => n + minutosDelDia(d), 0) };
}

/**
 * La tarifa automática en centavos por hora, o null si no se puede calcular
 * (sin sueldo o sin horario base). También regresa con qué se calculó, para
 * explicarlo en pantalla: «$2,500.00 ÷ 6 días ÷ 8 h».
 */
export function tarifaAutomatica(semanalCentavos, jornada) {
  const semanal = Number(semanalCentavos);
  const { dias, minutos } = medidaDelHorario(jornada);
  if (!Number.isSafeInteger(semanal) || semanal <= 0 || !dias || !minutos) return null;
  // semanal ÷ (minutos ÷ 60), en enteros: (semanal × 60 × 2 + minutos) ÷ (2 × minutos).
  const centavos = Number((BigInt(semanal) * 120n + BigInt(minutos)) / (2n * BigInt(minutos)));
  return { centavos, dias, minutos, horas_por_dia: minutos / dias / 60 };
}

/**
 * La versión del horario base que vale para la semana que empieza en `lunes`:
 * la que regía ese lunes; si todavía no había ninguna (alta a media semana),
 * la primera que empieza en esa semana. `versiones` en orden de vigencia.
 */
export function horarioDeLaSemana(versiones, lunes) {
  const lista = (versiones || []).slice().sort((a, b) => a.vigente_desde.localeCompare(b.vigente_desde) || Number(a.id) - Number(b.id));
  let rige = null;
  for (const v of lista) if (v.vigente_desde <= lunes) rige = v;
  if (rige) return rige;
  const fin = new Date(`${lunes}T12:00:00Z`);
  fin.setUTCDate(fin.getUTCDate() + 6);
  const domingo = fin.toISOString().slice(0, 10);
  return lista.find((v) => v.vigente_desde > lunes && v.vigente_desde <= domingo) || null;
}
