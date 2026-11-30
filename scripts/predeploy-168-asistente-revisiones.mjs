// 168: asistente del restaurante, Mejora 4 (ver qué revisó). Una columna NULL
// en las corridas con la lista de revisiones de cada mañana. Va ANTES del
// binario nuevo: la corrida guarda ahí su lista (si la columna faltara, la
// corrida igual termina: la lista se guarda aparte y su falla solo se anota).
//
// Aditiva y fail-closed, con el mismo contrato que el predeploy-166:
//   - Necesita la 164 (las corridas del asistente): si falta, se detiene.
//   - "Ya aplicada" solo si están la columna (jsonb, acepta NULL) y su regla.
//   - Si falta algo, dice qué y aplica el SQL en una transacción; lo que no se
//     pueda reconstruir hace fallar la verificación posterior y se revierte.
//   - Aborta si cambia cualquier negocio, configuración, corrida o hallazgo,
//     o si la primera vez alguna corrida queda con lista.
import pg from 'pg';
import { readFile } from 'node:fs/promises';

if (!process.env.DATABASE_URL) throw Error('DATABASE_URL requerida');
const host = new URL(process.env.DATABASE_URL).hostname;
const db = new pg.Client({ connectionString: process.env.DATABASE_URL,
  ssl: ['localhost', '127.0.0.1', '::1'].includes(host) ? false : { rejectUnauthorized: false } });

const C = 'asistente_restaurante_corridas';
const H = 'asistente_restaurante_hallazgos';
const REGLA = [`${C}_revisiones`, ['jsonb_typeof(revisiones)', "'array'", 'jsonb_array_length(revisiones) <= 40']];

async function estado() {
  const faltan = [];
  const { rows: [c] } = await db.query(
    `SELECT data_type, is_nullable FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = $1 AND column_name = 'revisiones'`, [C]);
  if (!c) faltan.push('columna revisiones');
  else if (c.data_type !== 'jsonb' || c.is_nullable !== 'YES') faltan.push('columna revisiones con otro tipo');
  const [nombre, fragmentos] = REGLA;
  const { rows: [r] } = await db.query(
    `SELECT c.contype, c.convalidated, pg_get_constraintdef(c.oid) AS def
       FROM pg_constraint c JOIN pg_class cl ON cl.oid = c.conrelid JOIN pg_namespace n ON n.oid = cl.relnamespace
      WHERE n.nspname = 'public' AND cl.relname = $1 AND c.conname = $2`, [C, nombre]);
  if (!r || r.contype !== 'c' || !r.convalidated || !fragmentos.every((f) => r.def.includes(f))) faltan.push(`regla ${nombre}`);
  return faltan;
}

// La huella de lo que ya había: la 168 solo agrega; si algo de esto cambia,
// tocó lo que no debía.
const HUELLA = `SELECT (SELECT COUNT(*) FROM negocios)::int AS negocios,
                       (SELECT COUNT(*) FROM configuracion)::int AS configuracion,
                       (SELECT COUNT(*) FROM ${C})::int AS corridas,
                       (SELECT COUNT(*) FROM ${H})::int AS hallazgos,
                       (SELECT COALESCE(md5(string_agg(concat_ws('|', id, slug, activo), ',' ORDER BY id)), '')
                          FROM negocios) AS negocios_md5,
                       (SELECT COALESCE(md5(string_agg(concat_ws('|', negocio_id, clave, valor), ',' ORDER BY negocio_id, clave)), '')
                          FROM configuracion) AS configuracion_md5,
                       (SELECT COALESCE(md5(string_agg(concat_ws('|', id, negocio_id, fecha, estado, candidatos, elegidos, ia), ',' ORDER BY id)), '')
                          FROM ${C}) AS corridas_md5,
                       (SELECT COALESCE(md5(string_agg(concat_ws('|', id, negocio_id, tipo, elegido, mostrado, motivo), ',' ORDER BY id)), '')
                          FROM ${H}) AS hallazgos_md5`;

try {
  await db.connect();
  await db.query('BEGIN');
  await db.query("SET LOCAL lock_timeout='3s'");
  await db.query("SELECT pg_advisory_xact_lock(hashtextextended('migracion-168-asistente-revisiones',0))");
  const { rows: [base] } = await db.query(
    `SELECT to_regclass('public.negocios') IS NOT NULL AS negocios,
            to_regclass('public.${C}') IS NOT NULL AS corridas,
            to_regclass('public.${H}') IS NOT NULL AS hallazgos`);
  if (!base.negocios || !base.corridas || !base.hallazgos) {
    throw Error(`La 168 necesita la 164 (${C} y ${H}). Revisa por qué no están.`);
  }
  const antes = await estado();
  if (!antes.length) {
    await db.query('COMMIT');
    console.log('[predeploy-168] Ya aplicada -- no se ejecuta nada.');
  } else {
    console.log(`[predeploy-168] Aplicando migrations/168_asistente_revisiones.sql (faltaba: ${antes.join('; ')})...`);
    const nueva = antes.includes('columna revisiones');
    const { rows: [huellaAntes] } = await db.query(HUELLA);
    await db.query(await readFile(new URL('../migrations/168_asistente_revisiones.sql', import.meta.url), 'utf8'));
    const despues = await estado();
    if (despues.length) {
      throw Error(`Tras aplicar la 168 sigue faltando: ${despues.join('; ')}. Requiere revisión manual. Se revierte.`);
    }
    const { rows: [huellaDespues] } = await db.query(HUELLA);
    if (JSON.stringify(huellaAntes) !== JSON.stringify(huellaDespues)) {
      throw Error(`La 168 cambió negocios, configuración, corridas o hallazgos existentes (${JSON.stringify(huellaAntes)} → ${JSON.stringify(huellaDespues)}): se revierte`);
    }
    if (nueva) {
      const { rows: [r] } = await db.query(`SELECT COUNT(*)::int AS n FROM ${C} WHERE revisiones IS NOT NULL`);
      if (r.n) throw Error(`La 168 dejó ${r.n} corrida(s) con lista, y deben nacer sin ella. Se revierte.`);
    }
    await db.query('COMMIT');
    console.log(nueva
      ? `[predeploy-168] Aplicada: la lista de revisiones en las corridas, vacía; ${huellaDespues.corridas} corrida(s) y sus hallazgos sin cambios.`
      : `[predeploy-168] Reparada (faltaba: ${antes.join('; ')}).`);
  }
} catch (e) { await db.query('ROLLBACK').catch(() => {}); console.error(`[predeploy-168] FALLO: ${e.message}`); process.exitCode = 1; }
finally { await db.end().catch(() => {}); }
