// SOLO LECTURA -- ninguna sentencia de escritura en este script.
//
// Fase 2 del rediseño de Personal (30-nov-2026): cuánto se junta «Para
// resolver» al agrupar por persona y día. La agrupación se calcula al vuelo:
// no hay nada que mover ni que reescribir en la base. Esto solo CUENTA, por
// negocio, lo que enseñaba la pantalla de antes y lo que queda ahora:
//
//   antes   filas de «Para revisar» (checadas + turnos que no cuadran) y
//           avisos pendientes (lo único que contaba la pestaña)
//   ahora   tarjetas: días (persona y fecha), semanas sin foto y avisos que
//           no son de nadie; cuántos días traen un arreglo sugerido
//
// Cada conexión abre con default_transaction_read_only = on y el script se
// detiene antes de consultar nada si la base no lo confirma. No imprime
// nombres de empleados: solo el negocio y los números.
//
// Uso: DATABASE_URL=... node scripts/reporte-incidencias-personal.mjs [--negocio=<uuid>] [--dias=31]
// Antes de abrir la primera conexión: pg toma PGOPTIONS al conectar cada cliente.
process.env.PGOPTIONS = `${process.env.PGOPTIONS || ''} -c default_transaction_read_only=on`.trim();
const { pool } = await import('../src/services/database.js');

const arg = (nombre) => process.argv.slice(2).find((a) => a.startsWith(`--${nombre}=`))?.split('=').slice(1).join('=');
const soloNegocio = arg('negocio') || null;
const dias = arg('dias') === undefined ? 31 : Number(arg('dias'));

let salida = 0;
try {
  const { rows: [{ ro }] } = await pool.query(`SELECT current_setting('default_transaction_read_only') AS ro`);
  if (ro !== 'on') throw new Error(`la conexión no quedó en solo lectura (${ro}); no se consulta nada`);

  const C = await import('../src/services/checadorService.js');
  const { agruparIncidencias } = await import('../src/services/incidenciasPersonal.js');
  const { fechaLocal } = await import('../src/services/incidenciasService.js');

  const { rows: negocios } = await pool.query(
    `SELECT n.id, n.nombre FROM negocios n
      WHERE EXISTS (SELECT 1 FROM xecador_checadas c WHERE c.negocio_id = n.id AND c.hora_oficial > NOW() - make_interval(days => $1))
        AND ($2::uuid IS NULL OR n.id = $2::uuid)
      ORDER BY n.nombre`, [dias, soloNegocio]);
  if (!negocios.length) console.log('No hay negocios con checadas en el periodo.');
  for (const n of negocios) {
    const [checadas, secuencia, avisos] = await Promise.all([
      C.listarParaRevisar(n.id, { dias }), C.listarAlertasSecuencia(n.id, { dias }), C.listarAvisos(n.id, { pendientes: true })]);
    const r = agruparIncidencias({ checadas, secuencia, avisos }, { fechaLocal });
    const topes = [checadas.length >= 200 && 'checadas', secuencia.length >= 200 && 'turnos', avisos.length >= 100 && 'avisos'].filter(Boolean);
    console.log(`\n${n.nombre} (${n.id})`);
    console.log(`  antes: ${checadas.length + secuencia.length} filas en «Para revisar» (${checadas.length} checadas, ${secuencia.length} turnos que no cuadran)`
      + ` y ${avisos.length} avisos; la pestaña decía ${avisos.length}`);
    console.log(`  ahora: ${r.total} por resolver = ${r.dias.length} días (persona y fecha), ${r.sin_foto.length} semanas sin foto`
      + ` (${r.sin_foto.reduce((s, x) => s + x.total, 0)} checadas), ${r.generales.length} avisos generales`);
    console.log(`  con arreglo sugerido: ${r.dias.filter((d) => d.sugerencia).length} días`
      + ` (${r.dias.filter((d) => d.sugerencia?.tipo === 'descanso_era_salida').length} «descanso → SALIDA»,`
      + ` ${r.dias.filter((d) => d.sugerencia?.tipo === 'repetida').length} repetidas)`);
    if (topes.length) console.log(`  OJO: se llegó al tope de la lista en ${topes.join(', ')}: los números son «al menos».`);
  }
  console.log('\nEste script NO modifica nada.');
} catch (e) {
  console.error(`FALLO: ${e.message}`);
  salida = 1;
} finally {
  await pool.end();
}
process.exit(salida);
