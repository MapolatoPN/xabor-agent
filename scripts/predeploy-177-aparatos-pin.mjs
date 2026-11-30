// 177: aparatos dados de alta para entrar al panel con PIN (tabla
// aparatos_pin). Va ANTES del binario nuevo: las rutas /api/auth/aparato y
// /api/admin/aparatos leen y escriben esta tabla, y una sesión abierta con PIN
// se valida contra ella en cada petición.
//
// Aditiva y fail-closed, con el mismo contrato que el predeploy-176:
//   - Necesita negocios y usuarios: si faltan, se detiene.
//   - "Ya aplicada" solo si existe la tabla con sus columnas y tipos, su
//     llave única de token_hash, sus dos reglas VALIDADAS y el índice de
//     vigentes.
//   - Si falta, la aplica en una transacción; si después sigue faltando, se
//     revierte.
//   - Aborta si cambia el número o el contenido de las membresías o de los
//     usuarios: la 177 no toca nada de eso, y deja la tabla vacía.
import pg from 'pg';
import { readFile } from 'node:fs/promises';

if (!process.env.DATABASE_URL) throw Error('DATABASE_URL requerida');
const host = new URL(process.env.DATABASE_URL).hostname;
const db = new pg.Client({ connectionString: process.env.DATABASE_URL,
  ssl: ['localhost', '127.0.0.1', '::1'].includes(host) ? false : { rejectUnauthorized: false } });

const T = 'aparatos_pin';
const COLUMNAS = {
  id: ['uuid', 'NO'], negocio_id: ['uuid', 'NO'], nombre: ['text', 'NO'], token_hash: ['text', 'NO'],
  creado_por: ['uuid', 'YES'], creado_at: ['timestamp with time zone', 'NO'],
  ultimo_uso_at: ['timestamp with time zone', 'YES'], revocado_at: ['timestamp with time zone', 'YES'],
  revocado_por: ['uuid', 'YES'],
};
const REGLAS = { [`${T}_nombre_check`]: 'c', [`${T}_token_hash_check`]: 'c', [`${T}_token_hash_key`]: 'u', [`${T}_pkey`]: 'p' };

async function estado() {
  const faltan = [];
  const { rows } = await db.query(
    `SELECT column_name, data_type, is_nullable FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = $1`, [T]);
  const porNombre = new Map(rows.map(r => [r.column_name, r]));
  for (const [c, [tipo, nulo]] of Object.entries(COLUMNAS)) {
    const r = porNombre.get(c);
    if (!r || r.data_type !== tipo) faltan.push(`columna ${c}`);
    else if (r.is_nullable !== nulo) faltan.push(`columna ${c} ${nulo === 'NO' ? 'NOT NULL' : 'admite NULL'}`);
  }
  const { rows: reglas } = await db.query(
    `SELECT c.conname, c.contype, c.convalidated
       FROM pg_constraint c JOIN pg_class cl ON cl.oid = c.conrelid JOIN pg_namespace n ON n.oid = cl.relnamespace
      WHERE n.nspname = 'public' AND cl.relname = $1`, [T]);
  const reglaPor = new Map(reglas.map(r => [r.conname, r]));
  for (const [nombre, tipo] of Object.entries(REGLAS)) {
    const r = reglaPor.get(nombre);
    if (!r || r.contype !== tipo || !r.convalidated) faltan.push(`regla ${nombre}`);
  }
  const { rows: [idx] } = await db.query(
    `SELECT pg_get_indexdef(i.indexrelid) AS def FROM pg_index i
       JOIN pg_class c ON c.oid = i.indexrelid JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relname = $1`, [`${T}_negocio_vigentes_idx`]);
  if (!idx || !/WHERE \(revocado_at IS NULL\)/.test(idx.def)) faltan.push('índice de vigentes');
  return faltan;
}

const HUELLA = `SELECT (SELECT COUNT(*) FROM usuario_negocios)::int AS membresias,
                       (SELECT COALESCE(md5(string_agg(concat_ws('|', id, usuario_id, negocio_id, rol, activo), ',' ORDER BY id)), '')
                          FROM usuario_negocios) AS membresias_md5,
                       (SELECT COUNT(*) FROM usuarios)::int AS usuarios,
                       (SELECT COALESCE(md5(string_agg(concat_ws('|', id, activo, password_hash IS NULL, pin_hash IS NULL), ',' ORDER BY id)), '')
                          FROM usuarios) AS usuarios_md5`;

try {
  await db.connect();
  await db.query('BEGIN');
  await db.query("SET LOCAL lock_timeout='3s'");
  await db.query("SELECT pg_advisory_xact_lock(hashtextextended('migracion-177-aparatos-pin',0))");
  const { rows: [base] } = await db.query(
    `SELECT to_regclass('public.negocios') IS NOT NULL AND to_regclass('public.usuarios') IS NOT NULL
            AND to_regclass('public.usuario_negocios') IS NOT NULL AS hay`);
  if (!base.hay) throw Error('La 177 necesita negocios, usuarios y usuario_negocios. Revisa por qué no están.');
  const antes = await estado();
  if (!antes.length) {
    await db.query('COMMIT');
    console.log('[predeploy-177] Ya aplicada -- no se ejecuta nada.');
  } else {
    console.log(`[predeploy-177] Aplicando migrations/177_aparatos_pin.sql (faltaba: ${antes.join('; ')})...`);
    const { rows: [huellaAntes] } = await db.query(HUELLA);
    await db.query(await readFile(new URL('../migrations/177_aparatos_pin.sql', import.meta.url), 'utf8'));
    const despues = await estado();
    if (despues.length) {
      throw Error(`Tras aplicar la 177 sigue faltando: ${despues.join('; ')}. Requiere revisión manual. Se revierte.`);
    }
    const { rows: [huellaDespues] } = await db.query(HUELLA);
    if (JSON.stringify(huellaAntes) !== JSON.stringify(huellaDespues)) {
      throw Error(`La 177 cambió membresías o usuarios existentes (${JSON.stringify(huellaAntes)} → ${JSON.stringify(huellaDespues)}): se revierte`);
    }
    await db.query('COMMIT');
    console.log(`[predeploy-177] Aplicada: ${huellaDespues.membresias} membresía(s) y ${huellaDespues.usuarios} usuario(s) sin cambios; ningún aparato dado de alta todavía.`);
  }
} catch (e) { await db.query('ROLLBACK').catch(() => {}); console.error(`[predeploy-177] FALLO: ${e.message}`); process.exitCode = 1; }
finally { await db.end().catch(() => {}); }
