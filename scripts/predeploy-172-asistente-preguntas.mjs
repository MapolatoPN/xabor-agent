// 172: asistente del restaurante, Fase 5 («Pregúntale al asistente»). El gasto
// de la IA acepta el propósito 'pregunta' y nace la tabla de preguntas. Va
// ANTES del binario nuevo: cada pregunta se anota ahí y su gasto se registra
// con ese propósito (sin la 172, la ruta nueva responde con error y nada más).
//
// Aditiva y fail-closed, con el mismo contrato que el predeploy-169:
//   - Necesita la 165 (el gasto de la IA) y la 164 (el asistente): si faltan,
//     se detiene.
//   - "Ya aplicada" solo si están la regla del propósito con 'pregunta'
//     (validada), la tabla con sus columnas, sus reglas y su índice.
//   - Si falta algo, dice qué y aplica el SQL en una transacción; lo que no se
//     pueda reconstruir hace fallar la verificación posterior y se revierte.
//   - Aborta si cambia cualquier negocio, configuración, gasto de la IA,
//     corrida o hallazgo, o si la tabla nueva no nace vacía.
import pg from 'pg';
import { readFile } from 'node:fs/promises';

if (!process.env.DATABASE_URL) throw Error('DATABASE_URL requerida');
const host = new URL(process.env.DATABASE_URL).hostname;
const db = new pg.Client({ connectionString: process.env.DATABASE_URL,
  ssl: ['localhost', '127.0.0.1', '::1'].includes(host) ? false : { rejectUnauthorized: false } });

const G = 'asistente_restaurante_gasto_ia';
const P = 'asistente_restaurante_preguntas';
const C = 'asistente_restaurante_corridas';
const H = 'asistente_restaurante_hallazgos';
const COLUMNAS = {
  id: 'bigint', negocio_id: 'uuid', usuario_id: 'uuid', pregunta: 'text', origen: 'text', consulta: 'text',
  parametros: 'jsonb', resultado: 'text', con_ia: 'boolean', costo_usd: 'numeric', creada_en: 'timestamp with time zone',
};
const REGLAS = [
  [G, `${G}_proposito`, ["'pregunta'", "'avisos'", "'resumen_diario'", "'resumen_semanal'"]],
  [P, `${P}_texto`, ['char_length(pregunta)', '200']],
  [P, `${P}_origen`, ["'sugerida'", "'escrita'"]],
  [P, `${P}_consulta`, ['consulta']],
  [P, `${P}_parametros`, ['jsonb_typeof(parametros)', 'pg_column_size(parametros) <= 2000']],
  [P, `${P}_resultado`, ["'ok'", "'sin_datos'", "'no_se_puede'", "'tope'", "'error'"]],
  [P, `${P}_costo`, ['costo_usd >= ']],
];

async function estado() {
  const faltan = [];
  const { rows: cols } = await db.query(
    `SELECT column_name, data_type FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = $1`, [P]);
  if (!cols.length) faltan.push(`tabla ${P}`);
  else {
    const tipos = new Map(cols.map((c) => [c.column_name, c.data_type]));
    for (const [col, tipo] of Object.entries(COLUMNAS)) {
      if (tipos.get(col) !== tipo) faltan.push(`columna ${col}`);
    }
  }
  for (const [tabla, nombre, fragmentos] of REGLAS) {
    const { rows: [r] } = await db.query(
      `SELECT c.contype, c.convalidated, pg_get_constraintdef(c.oid) AS def
         FROM pg_constraint c JOIN pg_class cl ON cl.oid = c.conrelid JOIN pg_namespace n ON n.oid = cl.relnamespace
        WHERE n.nspname = 'public' AND cl.relname = $1 AND c.conname = $2`, [tabla, nombre]);
    if (!r || r.contype !== 'c' || !r.convalidated || !fragmentos.every((f) => r.def.includes(f))) faltan.push(`regla ${nombre}`);
  }
  const { rows: [i] } = await db.query(`SELECT to_regclass('public.${P}_dia') IS NOT NULL AS hay`);
  if (!i.hay) faltan.push(`índice ${P}_dia`);
  return faltan;
}

// La huella de lo que ya había: la 172 solo agrega; si algo de esto cambia,
// tocó lo que no debía.
const HUELLA = `SELECT (SELECT COUNT(*) FROM negocios)::int AS negocios,
                       (SELECT COUNT(*) FROM configuracion)::int AS configuracion,
                       (SELECT COUNT(*) FROM ${G})::int AS gasto,
                       (SELECT COUNT(*) FROM ${C})::int AS corridas,
                       (SELECT COUNT(*) FROM ${H})::int AS hallazgos,
                       (SELECT COALESCE(md5(string_agg(concat_ws('|', id, slug, activo), ',' ORDER BY id)), '')
                          FROM negocios) AS negocios_md5,
                       (SELECT COALESCE(md5(string_agg(concat_ws('|', negocio_id, clave, valor), ',' ORDER BY negocio_id, clave)), '')
                          FROM configuracion) AS configuracion_md5,
                       (SELECT COALESCE(md5(string_agg(concat_ws('|', id, negocio_id, proposito, costo_usd, resultado, creado_en), ',' ORDER BY id)), '')
                          FROM ${G}) AS gasto_md5,
                       (SELECT COALESCE(md5(string_agg(concat_ws('|', id, negocio_id, fecha, estado, candidatos, elegidos, ia), ',' ORDER BY id)), '')
                          FROM ${C}) AS corridas_md5,
                       (SELECT COALESCE(md5(string_agg(concat_ws('|', id, negocio_id, tipo, elegido, mostrado, motivo), ',' ORDER BY id)), '')
                          FROM ${H}) AS hallazgos_md5`;

try {
  await db.connect();
  await db.query('BEGIN');
  await db.query("SET LOCAL lock_timeout='3s'");
  await db.query("SELECT pg_advisory_xact_lock(hashtextextended('migracion-172-asistente-preguntas',0))");
  const { rows: [base] } = await db.query(
    `SELECT to_regclass('public.negocios') IS NOT NULL AS negocios,
            to_regclass('public.usuarios') IS NOT NULL AS usuarios,
            to_regclass('public.${G}') IS NOT NULL AS gasto,
            to_regclass('public.${C}') IS NOT NULL AS corridas,
            to_regclass('public.${H}') IS NOT NULL AS hallazgos`);
  if (!base.negocios || !base.usuarios || !base.gasto || !base.corridas || !base.hallazgos) {
    throw Error(`La 172 necesita la 164 y la 165 (${G}, ${C} y ${H}). Revisa por qué no están.`);
  }
  const antes = await estado();
  if (!antes.length) {
    await db.query('COMMIT');
    console.log('[predeploy-172] Ya aplicada -- no se ejecuta nada.');
  } else {
    console.log(`[predeploy-172] Aplicando migrations/172_asistente_preguntas.sql (faltaba: ${antes.join('; ')})...`);
    const nueva = antes.includes(`tabla ${P}`);
    const { rows: [huellaAntes] } = await db.query(HUELLA);
    await db.query(await readFile(new URL('../migrations/172_asistente_preguntas.sql', import.meta.url), 'utf8'));
    const despues = await estado();
    if (despues.length) {
      throw Error(`Tras aplicar la 172 sigue faltando: ${despues.join('; ')}. Requiere revisión manual. Se revierte.`);
    }
    const { rows: [huellaDespues] } = await db.query(HUELLA);
    if (JSON.stringify(huellaAntes) !== JSON.stringify(huellaDespues)) {
      throw Error(`La 172 cambió negocios, configuración, gasto de la IA, corridas o hallazgos existentes (${JSON.stringify(huellaAntes)} → ${JSON.stringify(huellaDespues)}): se revierte`);
    }
    if (nueva) {
      const { rows: [r] } = await db.query(`SELECT COUNT(*)::int AS n FROM ${P}`);
      if (r.n) throw Error(`La 172 dejó ${r.n} pregunta(s), y la tabla debe nacer vacía. Se revierte.`);
    }
    await db.query('COMMIT');
    console.log(nueva
      ? `[predeploy-172] Aplicada: la tabla de preguntas, vacía, y el gasto de la IA acepta 'pregunta'; ${huellaDespues.gasto} renglón(es) de gasto sin cambios.`
      : `[predeploy-172] Reparada (faltaba: ${antes.join('; ')}).`);
  }
} catch (e) { await db.query('ROLLBACK').catch(() => {}); console.error(`[predeploy-172] FALLO: ${e.message}`); process.exitCode = 1; }
finally { await db.end().catch(() => {}); }
