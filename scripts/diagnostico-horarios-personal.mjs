// SOLO LECTURA -- ninguna sentencia de escritura en este script.
//
// Fase 3 del rediseño de Personal (30-nov-2026): ¿cuánto de lo que el reporte
// de horas llama «falta» o «descanso trabajado» sale de un cambio de
// calendario que contradice el horario base?
//
// «Asignar horario» de la semana aplicaba los mismos días a todas las personas
// seleccionadas (lunes a sábado por omisión) y marcaba el resto como descanso,
// sin mirar el día de descanso de cada quien. Si alguien descansa el martes,
// el martes quedaba como turno (falta si no vino) y el domingo como descanso
// (descanso trabajado si vino).
//
// Lo calcula diagnosticoHorarioBase (horarioBaseService.js), lo mismo que ve
// el panel en Horarios: por semana, las faltas, los descansos trabajados y los
// domingos trabajados tal como están y como quedarían al restaurar el horario
// base, y por empleado los días que lo contradicen, con quién hizo el cambio y
// su motivo. Restaurar es una operación aparte, que pide confirmación en el
// panel; este script no cambia nada.
//
// Cada conexión abre con default_transaction_read_only = on y el script se
// detiene si la base no lo confirma. Imprime nombres de empleados: el
// resultado es para el dueño y no se guarda en el repositorio.
//
// Uso: DATABASE_URL=... node scripts/diagnostico-horarios-personal.mjs --negocio=<uuid> [--semanas=2026-11-16,2026-11-23,2026-11-30]
// Antes de abrir la primera conexión: pg toma PGOPTIONS al conectar cada cliente.
process.env.PGOPTIONS = `${process.env.PGOPTIONS || ''} -c default_transaction_read_only=on`.trim();
const { pool } = await import('../src/services/database.js');

const arg = (nombre) => process.argv.slice(2).find((a) => a.startsWith(`--${nombre}=`))?.split('=').slice(1).join('=');
const negocio = arg('negocio');
const semanas = (arg('semanas') || '2026-11-16,2026-11-23,2026-11-30').split(',').map((s) => s.trim()).filter(Boolean);

let salida = 0;
try {
  if (!negocio) throw new Error('falta --negocio=<uuid>');
  const { rows: [{ ro }] } = await pool.query(`SELECT current_setting('default_transaction_read_only') AS ro`);
  if (ro !== 'on') throw new Error(`la conexión no quedó en solo lectura (${ro}); no se consulta nada`);

  const { diagnosticoHorarioBase } = await import('../src/services/horarioBaseService.js');
  const { diaIso } = await import('../src/services/horasChecador.js');
  const DIAS = ['', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb', 'dom'];
  const { rows: [n] } = await pool.query(`SELECT nombre FROM negocios WHERE id = $1`, [negocio]);
  if (!n) throw new Error('ese negocio no existe');
  console.log(`${n.nombre}: horario base contra los cambios por fecha (solo lectura)`);

  const cuentas = (c) => `${c.faltas} faltas, ${c.descansos_trabajados} descansos trabajados, ${c.domingos_trabajados} domingos trabajados`;
  const estado = (x) => (x.estado === 'turno' ? `turno ${x.entrada}–${x.salida}` : 'descanso');
  for (const lunes of semanas) {
    const r = await diagnosticoHorarioBase(negocio, { semana: lunes });
    console.log(`\nSemana del ${r.semana.lunes} al ${r.semana.domingo} (cierre: ${r.cierre.estado})`);
    console.log(`  días que contradicen el horario base: ${r.dias} (de ${r.empleados.length} personas); se pueden restaurar: ${r.restaurables}`);
    console.log(`  tal como está:            ${cuentas(r.totales.antes)}`);
    console.log(`  si se restaura la base:   ${cuentas(r.totales.despues)}`);
    for (const e of r.empleados) {
      console.log(`  #${e.numero} ${e.nombre}: faltas ${e.antes.faltas} → ${e.despues.faltas}, descansos trabajados `
        + `${e.antes.descansos_trabajados} → ${e.despues.descansos_trabajados}${e.aceptacion ? ` (aceptación: ${e.aceptacion})` : ''}`);
      for (const d of e.dias) {
        const efecto = d.antes.falta && !d.despues.falta ? 'se quita una falta'
          : !d.antes.falta && d.despues.falta ? 'QUEDARÍA UNA FALTA'
            : d.antes.descanso_trabajado && !d.despues.descanso_trabajado ? 'se quita un descanso trabajado'
              : !d.antes.descanso_trabajado && d.despues.descanso_trabajado ? 'quedaría un descanso trabajado' : 'sin efecto en las cuentas';
        console.log(`      ${DIAS[diaIso(d.fecha)]} ${d.fecha}: base ${estado(d.horario_base)}, cambio ${estado(d.cambio)}`
          + ` · ${d.antes.vino ? 'vino' : 'no vino'} → ${efecto}`
          + ` (de ${d.autor || 'autor no registrado'}${d.motivo ? `, «${d.motivo}»` : ''})${d.restaurable ? '' : ` [no se restaura: ${d.bloqueo}]`}`);
      }
    }
  }
  console.log('\nEste script NO modifica nada. Restaurar el horario base se decide aparte.');
} catch (e) {
  console.error(`FALLO: ${e.message}`);
  salida = 1;
} finally {
  await pool.end();
}
process.exit(salida);
