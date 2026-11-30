// 175: bitácora de cambios a la cuenta de mesa después de la precuenta. Amplía
// la lista de tipos de restaurante_cuenta_bitacora (140). Va ANTES del binario
// nuevo: aplicar o quitar un descuento escribe 'descuento_aplicado' /
// 'descuento_quitado' en la misma transacción, y con la regla vieja ese
// descuento fallaría.
//
// Aditiva y fail-closed, con el mismo contrato que el predeploy-169:
//   - Necesita la 140 (la bitácora): si falta, se detiene.
//   - "Ya aplicada" solo si la regla de tipos existe, está VALIDADA y admite
//     los ocho tipos.
//   - Si falta, la aplica en una transacción; si después sigue faltando, se
//     revierte.
//   - Aborta si cambia el número o el contenido de la bitácora, de las cuentas,
//     de los pagos o de las ventas de mesa: la 175 no toca nada de eso.
import pg from 'pg';
import { readFile } from 'node:fs/promises';

if (!process.env.DATABASE_URL) throw Error('DATABASE_URL requerida');
const host = new URL(process.env.DATABASE_URL).hostname;
const db = new pg.Client({ connectionString: process.env.DATABASE_URL,
  ssl: ['localhost', '127.0.0.1', '::1'].includes(host) ? false : { rejectUnauthorized: false } });

const B = 'restaurante_cuenta_bitacora';
const TIPOS = ['mesa_movida', 'autorizacion_supervisor', 'cobro_identificado',
  'cambio_identificado', 'descuento_aplicado', 'descuento_quitado', 'venta_revertida', 'cuenta_reabierta'];

async function estado() {
  const { rows: [r] } = await db.query(
    `SELECT c.contype, c.convalidated, pg_get_constraintdef(c.oid) AS def
       FROM pg_constraint c JOIN pg_class cl ON cl.oid = c.conrelid JOIN pg_namespace n ON n.oid = cl.relnamespace
      WHERE n.nspname = 'public' AND cl.relname = $1 AND c.conname = $2`, [B, `${B}_tipo_check`]);
  if (!r || r.contype !== 'c' || !r.convalidated) return ['regla de tipos'];
  const faltan = TIPOS.filter((t) => !r.def.includes(`'${t}'`));
  return faltan.length ? [`tipos ${faltan.join(', ')}`] : [];
}

const HUELLA = `SELECT (SELECT COUNT(*) FROM ${B})::int AS bitacora,
                       (SELECT COALESCE(md5(string_agg(concat_ws('|', id, cuenta_id, tipo, detalle::text, solicitado_por, autorizado_por), ',' ORDER BY id)), '')
                          FROM ${B}) AS bitacora_md5,
                       (SELECT COUNT(*) FROM restaurante_cuentas)::int AS cuentas,
                       (SELECT COALESCE(md5(string_agg(concat_ws('|', id, estado, mesa_numero, venta_folio, descuento_monto), ',' ORDER BY id)), '')
                          FROM restaurante_cuentas) AS cuentas_md5,
                       (SELECT COUNT(*) FROM restaurante_cuenta_pagos)::int AS pagos,
                       (SELECT COALESCE(SUM(monto), 0)::text FROM restaurante_cuenta_pagos) AS pagos_importe,
                       (SELECT COUNT(*) FROM pedidos_activos WHERE folio LIKE 'RM-%')::int AS ventas_mesa`;

try {
  await db.connect();
  await db.query('BEGIN');
  await db.query("SET LOCAL lock_timeout='3s'");
  await db.query("SELECT pg_advisory_xact_lock(hashtextextended('migracion-175-restaurante-bitacora-cambios',0))");
  const { rows: [base] } = await db.query(`SELECT to_regclass('public.${B}') IS NOT NULL AS bitacora`);
  if (!base.bitacora) throw Error(`La 175 necesita la 140 (${B}). El runner la aplica antes; revisa por qué no está.`);
  const antes = await estado();
  if (!antes.length) {
    await db.query('COMMIT');
    console.log('[predeploy-175] Ya aplicada -- no se ejecuta nada.');
  } else {
    console.log(`[predeploy-175] Aplicando migrations/175_restaurante_bitacora_cambios.sql (faltaba: ${antes.join('; ')})...`);
    const { rows: [huellaAntes] } = await db.query(HUELLA);
    await db.query(await readFile(new URL('../migrations/175_restaurante_bitacora_cambios.sql', import.meta.url), 'utf8'));
    const despues = await estado();
    if (despues.length) {
      throw Error(`Tras aplicar la 175 sigue faltando: ${despues.join('; ')}. Requiere revisión manual. Se revierte.`);
    }
    const { rows: [huellaDespues] } = await db.query(HUELLA);
    if (JSON.stringify(huellaAntes) !== JSON.stringify(huellaDespues)) {
      throw Error(`La 175 cambió la bitácora, cuentas, pagos o ventas existentes (${JSON.stringify(huellaAntes)} → ${JSON.stringify(huellaDespues)}): se revierte`);
    }
    await db.query('COMMIT');
    console.log(`[predeploy-175] Aplicada: ${huellaDespues.bitacora} fila(s) de bitácora y ${huellaDespues.cuentas} cuenta(s) sin cambios.`);
  }
} catch (e) { await db.query('ROLLBACK').catch(() => {}); console.error(`[predeploy-175] FALLO: ${e.message}`); process.exitCode = 1; }
finally { await db.end().catch(() => {}); }
