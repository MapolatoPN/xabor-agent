// 176: permisos por persona (perfil + casillas en usuario_negocios). Va ANTES
// del binario nuevo: la pantalla de Usuarios y PUT
// /api/admin/usuarios/:id/permisos escriben estas columnas.
//
// Aditiva y fail-closed, con el mismo contrato que el predeploy-175:
//   - Necesita usuario_negocios (005): si falta, se detiene.
//   - "Ya aplicada" solo si existen las tres columnas con su tipo y la regla
//     de perfiles está VALIDADA y admite 'cajera' y 'encargado'.
//   - Si falta, la aplica en una transacción; si después sigue faltando, se
//     revierte.
//   - Aborta si cambia el número o el contenido de las membresías (rol,
//     activo) o de los usuarios: la 176 no toca nada de eso, y deja a todo el
//     staff sin perfil (= el operador de antes).
import pg from 'pg';
import { readFile } from 'node:fs/promises';

if (!process.env.DATABASE_URL) throw Error('DATABASE_URL requerida');
const host = new URL(process.env.DATABASE_URL).hostname;
const db = new pg.Client({ connectionString: process.env.DATABASE_URL,
  ssl: ['localhost', '127.0.0.1', '::1'].includes(host) ? false : { rejectUnauthorized: false } });

const T = 'usuario_negocios';
const COLUMNAS = { perfil: 'text', permisos_agregados: 'ARRAY', permisos_quitados: 'ARRAY' };

async function estado() {
  const faltan = [];
  const { rows } = await db.query(
    `SELECT column_name, data_type, is_nullable FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = $1 AND column_name = ANY($2::text[])`, [T, Object.keys(COLUMNAS)]);
  const porNombre = new Map(rows.map(r => [r.column_name, r]));
  for (const [c, tipo] of Object.entries(COLUMNAS)) {
    const r = porNombre.get(c);
    if (!r || r.data_type !== tipo) faltan.push(`columna ${c}`);
    else if (c !== 'perfil' && r.is_nullable !== 'NO') faltan.push(`columna ${c} NOT NULL`);
  }
  const { rows: [chk] } = await db.query(
    `SELECT c.contype, c.convalidated, pg_get_constraintdef(c.oid) AS def
       FROM pg_constraint c JOIN pg_class cl ON cl.oid = c.conrelid JOIN pg_namespace n ON n.oid = cl.relnamespace
      WHERE n.nspname = 'public' AND cl.relname = $1 AND c.conname = $2`, [T, `${T}_perfil_check`]);
  if (!chk || chk.contype !== 'c' || !chk.convalidated) faltan.push('regla de perfiles');
  else for (const p of ['cajera', 'encargado']) if (!chk.def.includes(`'${p}'`)) faltan.push(`perfil ${p}`);
  return faltan;
}

const HUELLA = `SELECT (SELECT COUNT(*) FROM ${T})::int AS membresias,
                       (SELECT COALESCE(md5(string_agg(concat_ws('|', id, usuario_id, negocio_id, rol, activo), ',' ORDER BY id)), '')
                          FROM ${T}) AS membresias_md5,
                       (SELECT COUNT(*) FROM usuarios)::int AS usuarios,
                       (SELECT COALESCE(md5(string_agg(concat_ws('|', id, activo, password_hash IS NULL, pin_hash IS NULL), ',' ORDER BY id)), '')
                          FROM usuarios) AS usuarios_md5`;

try {
  await db.connect();
  await db.query('BEGIN');
  await db.query("SET LOCAL lock_timeout='3s'");
  await db.query("SELECT pg_advisory_xact_lock(hashtextextended('migracion-176-permisos-por-persona',0))");
  const { rows: [base] } = await db.query(`SELECT to_regclass('public.${T}') IS NOT NULL AS hay`);
  if (!base.hay) throw Error(`La 176 necesita ${T} (005). Revisa por qué no está.`);
  const antes = await estado();
  if (!antes.length) {
    await db.query('COMMIT');
    console.log('[predeploy-176] Ya aplicada -- no se ejecuta nada.');
  } else {
    console.log(`[predeploy-176] Aplicando migrations/176_permisos_por_persona.sql (faltaba: ${antes.join('; ')})...`);
    const { rows: [huellaAntes] } = await db.query(HUELLA);
    await db.query(await readFile(new URL('../migrations/176_permisos_por_persona.sql', import.meta.url), 'utf8'));
    const despues = await estado();
    if (despues.length) {
      throw Error(`Tras aplicar la 176 sigue faltando: ${despues.join('; ')}. Requiere revisión manual. Se revierte.`);
    }
    const { rows: [huellaDespues] } = await db.query(HUELLA);
    if (JSON.stringify(huellaAntes) !== JSON.stringify(huellaDespues)) {
      throw Error(`La 176 cambió membresías o usuarios existentes (${JSON.stringify(huellaAntes)} → ${JSON.stringify(huellaDespues)}): se revierte`);
    }
    const { rows: [conPerfil] } = await db.query(
      `SELECT COUNT(*)::int AS n FROM ${T} WHERE perfil IS NOT NULL OR cardinality(permisos_agregados) > 0 OR cardinality(permisos_quitados) > 0`);
    if (conPerfil.n !== 0) throw Error(`La 176 dejó ${conPerfil.n} membresía(s) con perfil o casillas: debían nacer vacías. Se revierte.`);
    await db.query('COMMIT');
    console.log(`[predeploy-176] Aplicada: ${huellaDespues.membresias} membresía(s) y ${huellaDespues.usuarios} usuario(s) sin cambios; nadie con perfil todavía.`);
  }
} catch (e) { await db.query('ROLLBACK').catch(() => {}); console.error(`[predeploy-176] FALLO: ${e.message}`); process.exitCode = 1; }
finally { await db.end().catch(() => {}); }
