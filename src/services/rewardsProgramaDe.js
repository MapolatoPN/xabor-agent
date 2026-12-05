// ─── ¿De quién es el programa de Rewards de este negocio? (migración 186) ──
//
// Mario (4-dic): «que la misma tarjeta de visitas sea válida en Obispado y en
// Acuña». Una sucursal puede USAR el programa de otra (la dueña): mientras
// esté unida, su configuración, sus cuentas, sus visitas, sus premios, su
// tarjeta, sus pases y sus mensajes son los de la dueña. Se une y se separa
// solo desde Superadmin (rewardsPrograma.js).
//
// Este archivo no importa nada de Rewards a propósito: lo leen
// rewardsService, la tarjeta y los pases, y así no hay importaciones en
// círculo.
//
// Vocabulario que usa todo Rewards desde la 186:
//   · negocio / sucursal: donde pasa algo (la venta, la caja, la tienda, el
//     WhatsApp que avisa). Sus pedidos, su Lista de Clientes, sus teléfonos y
//     su módulo contratado siguen siendo suyos.
//   · programa: el `tenant_id` de las tablas rewards_*. Es el negocio mismo
//     si no está unido a nadie, o la dueña si lo está.
import { pool } from './database.js';

/**
 * El `tenant_id` del programa que usa este negocio: el de la dueña si está
 * unido, o el suyo. Sin la tabla (una base sin la 186) es el suyo. Cualquier
 * otro error se propaga: sumar una visita en el programa equivocado es peor
 * que no sumarla.
 */
export async function programaRewards(negocioId, ejecutor = pool) {
  const nid = String(negocioId == null ? '' : negocioId).trim();
  if (!nid) return nid;
  try {
    const { rows: [r] } = await ejecutor.query(
      'SELECT programa_negocio_id::text AS programa FROM rewards_programa_sucursales WHERE negocio_id::text = $1',
      [nid]);
    return r?.programa || nid;
  } catch (e) {
    if (e.code === '42P01') return nid;
    throw e;
  }
}

/**
 * SQL: los negocios que comparten el programa `expr` (un texto): la dueña y
 * sus sucursales unidas. Para «¿es un teléfono del negocio?» o «¿es un
 * cliente interno?»: el teléfono de cualquier sucursal del grupo no acumula.
 */
export function sqlNegociosDelPrograma(expr) {
  return `(SELECT ${expr} UNION ALL SELECT ps.negocio_id::text FROM rewards_programa_sucursales ps WHERE ps.programa_negocio_id::text = ${expr})`;
}

/** SQL: el programa del negocio `expr` (un texto), igual que programaRewards. */
export function sqlProgramaDe(expr) {
  return `COALESCE((SELECT ps.programa_negocio_id::text FROM rewards_programa_sucursales ps WHERE ps.negocio_id::text = ${expr}), ${expr})`;
}

/**
 * Lo que el panel enseña del programa: si es compartido, quién es la dueña y
 * qué sucursales lo usan. `compartido` es false para un negocio solo.
 */
export async function infoProgramaRewards(negocioId, ejecutor = pool) {
  const nid = String(negocioId == null ? '' : negocioId).trim();
  const programa = await programaRewards(nid, ejecutor);
  let filas = [];
  try {
    ({ rows: filas } = await ejecutor.query(
      `SELECT n.id::text AS id, n.nombre, (n.id::text = $1) AS duena
         FROM negocios n
        WHERE n.id::text = $1
           OR n.id IN (SELECT ps.negocio_id FROM rewards_programa_sucursales ps WHERE ps.programa_negocio_id::text = $1)
        ORDER BY (n.id::text = $1) DESC, n.nombre`, [programa]));
  } catch (e) {
    if (e.code !== '42P01' && e.code !== '22P02') throw e;
  }
  const compartido = filas.length > 1;
  const duena = filas.find((f) => f.duena) || null;
  return {
    compartido,
    programaId: programa,
    esDuena: compartido && programa === nid,
    duena: compartido && duena ? { id: duena.id, nombre: duena.nombre } : null,
    sucursales: compartido ? filas.map((f) => ({ id: f.id, nombre: f.nombre, duena: f.duena })) : [],
  };
}
