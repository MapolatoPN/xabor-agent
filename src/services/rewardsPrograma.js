// ─── Unir y separar sucursales en un programa de Rewards (migración 186) ──
//
// Mario (4-dic): «que la misma tarjeta de visitas sea válida en Obispado y en
// Acuña». Aprobado el 5-dic («Sí, ármalo así»).
//
// Archivo nuevo a propósito (CLAUDE.md). Solo Superadmin une o separa: unir
// deja que una sucursal vea y mueva las cuentas de la otra, así que no lo
// decide el administrador de un negocio.
//
// QUÉ PASA AL UNIR una sucursal al programa de la dueña (todo en una
// transacción, con su auditoría):
//
//   · Cada persona inscrita en la sucursal queda inscrita en el programa (si
//     ya lo estaba, no cambia). Sus visitas y sus puntos pasan a su cuenta del
//     programa, con un movimiento de ida y otro de vuelta que dicen de dónde
//     vienen: nada se pierde ni se duplica.
//   · Las tarjetas QR que la sucursal había dado se dan de baja: desde ahora
//     la tarjeta es la del programa (se vuelve a pedir en «Mi cuenta» o en
//     caja). Sus pases de Wallet se ven anulados.
//   · La configuración propia de la sucursal queda guardada, sin usarse.
//
// La VISTA PREVIA corre exactamente lo mismo y deshace todo al final
// (ROLLBACK): lo que enseña es lo que pasaría, no una estimación aparte.
//
// QUÉ PASA AL SEPARAR: la sucursal vuelve a su programa propio (su
// configuración guardada y sus cuentas, que quedaron en cero al unirse). Lo
// que se juntó en el programa compartido se queda ahí, con la dueña; las
// tarjetas que se dieron estando unidas siguen siendo de la dueña.
import { pool, registrarAuditoriaPlataforma } from './database.js';
import { infoProgramaRewards } from './rewardsProgramaDe.js';

export class ProgramaError extends Error {
  constructor(mensaje, codigo, status = 400) {
    super(mensaje); this.codigo = codigo; this.status = status;
  }
}

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CANDADO = "SELECT pg_advisory_xact_lock(hashtextextended('rewards-programa-union', 0))";

async function nombresDe(ejecutor, ids) {
  const { rows } = await ejecutor.query(
    'SELECT id::text AS id, nombre FROM negocios WHERE id = ANY($1::uuid[])', [ids]);
  return new Map(rows.map((r) => [r.id, r.nombre]));
}

/**
 * Lo que ve Superadmin de un negocio: su programa y a qué programas podría
 * unirse. Solo se puede unir un negocio que no está unido ni es dueño de
 * nadie, y solo a un programa que existe (tiene configuración) y cuya dueña
 * no está unida a otra.
 */
export async function estadoProgramaNegocio(negocioId) {
  if (!UUID.test(String(negocioId))) throw new ProgramaError('Negocio inválido', 'NEGOCIO_INVALIDO');
  const nombres = await nombresDe(pool, [negocioId]);
  if (!nombres.has(negocioId)) throw new ProgramaError('No existe ese negocio', 'NO_EXISTE', 404);
  const info = await infoProgramaRewards(negocioId);
  let candidatas = [];
  if (!info.compartido) {
    ({ rows: candidatas } = await pool.query(
      `SELECT n.id::text AS id, n.nombre, c.modo, c.nombre_programa, c.activo
         FROM rewards_config c JOIN negocios n ON n.id::text = c.tenant_id
        WHERE n.id::text <> $1
          AND NOT EXISTS (SELECT 1 FROM rewards_programa_sucursales ps WHERE ps.negocio_id = n.id)
        ORDER BY n.nombre`, [negocioId]));
  }
  const { rows: [propio] } = await pool.query(
    'SELECT modo, nombre_programa, activo FROM rewards_config WHERE tenant_id = $1', [negocioId]);
  return {
    negocio: { id: negocioId, nombre: nombres.get(negocioId) },
    programaPropio: propio || null,
    ...info,
    unida: info.compartido && !info.esDuena,
    candidatas: candidatas.map((c) => ({
      id: c.id, nombre: c.nombre, programa: c.nombre_programa || 'Rewards',
      modo: c.modo === 'visitas' ? 'visitas' : 'puntos', activo: c.activo === true,
    })),
  };
}

/**
 * Une `negocioId` al programa de `programaNegocioId`. Con `aplicar: false` es
 * la vista previa: hace todo y lo deshace. Devuelve el resumen.
 */
export async function unirSucursal({ negocioId, programaNegocioId, superadminId = null, aplicar = false }) {
  const negocio = String(negocioId || '');
  const duena = String(programaNegocioId || '');
  if (!UUID.test(negocio) || !UUID.test(duena)) throw new ProgramaError('Negocio inválido', 'NEGOCIO_INVALIDO');
  if (negocio === duena) throw new ProgramaError('Una sucursal no se une a su propio programa', 'MISMO_NEGOCIO');
  if (aplicar && !superadminId) throw new ProgramaError('Falta quién lo hace', 'SIN_ACTOR', 401);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(CANDADO);
    const nombres = await nombresDe(client, [negocio, duena]);
    if (!nombres.has(negocio) || !nombres.has(duena)) throw new ProgramaError('No existe ese negocio', 'NO_EXISTE', 404);

    const { rows: [unida] } = await client.query(
      'SELECT programa_negocio_id::text AS p FROM rewards_programa_sucursales WHERE negocio_id = $1', [negocio]);
    if (unida) throw new ProgramaError('Esta sucursal ya usa el programa de otra: sepárala primero', 'YA_UNIDA', 409);
    const { rows: [esDuena] } = await client.query(
      'SELECT 1 FROM rewards_programa_sucursales WHERE programa_negocio_id = $1 LIMIT 1', [negocio]);
    if (esDuena) throw new ProgramaError('Esta sucursal es dueña de un programa compartido: no se une a otro', 'ES_DUENA', 409);
    const { rows: [duenaUnida] } = await client.query(
      'SELECT 1 FROM rewards_programa_sucursales WHERE negocio_id = $1', [duena]);
    if (duenaUnida) throw new ProgramaError('Ese programa es de una sucursal que ya usa el de otra: únela a la dueña', 'DUENA_UNIDA', 409);
    const { rows: [configDuena] } = await client.query(
      'SELECT nombre_programa, modo FROM rewards_config WHERE tenant_id = $1', [duena]);
    if (!configDuena) throw new ProgramaError('Esa sucursal no tiene programa de Rewards configurado', 'SIN_PROGRAMA', 409);

    const nomSucursal = nombres.get(negocio);
    const nomDuena = nombres.get(duena);
    const resumen = {
      personas: 0, nuevas: 0, inscritas: 0, yaEstaban: 0, sinNada: 0, noSeTrajeron: 0,
      visitas: 0, puntos: 0, tarjetasDadasDeBaja: 0,
    };

    const { rows: cuentas } = await client.query(
      `SELECT * FROM rewards_accounts
        WHERE tenant_id = $1 AND activo AND telefono ~ '^[0-9]{10,13}$'
        ORDER BY (inscrito_at IS NOT NULL) DESC, (telefono = right(telefono, 10)) DESC, created_at, id
        FOR UPDATE`, [negocio]);
    const personas = new Set();
    for (const acc of cuentas) {
      const tel10 = acc.telefono.slice(-10);
      personas.add(tel10);
      const visitas = parseInt(acc.visitas_balance, 10) || 0;
      const puntos = parseInt(acc.puntos_balance, 10) || 0;
      // 188: los cupones de escalón que la persona tiene guardados.
      const { rows: [{ n: cupones }] } = await client.query(
        `SELECT count(*)::int AS n FROM rewards_cupones
          WHERE account_id = $1 AND canjeado_at IS NULL AND revocado_at IS NULL`, [acc.id]);
      const { rows: [previa] } = await client.query(
        `SELECT * FROM rewards_accounts
          WHERE tenant_id = $1 AND activo AND telefono ~ '^[0-9]{10,13}$' AND right(telefono, 10) = $2
          ORDER BY (inscrito_at IS NOT NULL) DESC, (telefono = $2) DESC, created_at, id
          LIMIT 1 FOR UPDATE`, [duena, tel10]);
      let destino = previa || null;
      if (!destino) {
        if (!acc.inscrito_at && !visitas && !puntos && !cupones) { resumen.sinNada++; continue; }
        const { rows: [creada] } = await client.query(
          `INSERT INTO rewards_accounts (telefono, tenant_id, nombre, inscrito_at, inscripcion_origen, inscrito_por)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (telefono, tenant_id) DO NOTHING RETURNING *`,
          [acc.telefono, duena, acc.nombre, acc.inscrito_at, acc.inscripcion_origen, acc.inscrito_por]);
        if (!creada) {
          // El programa tiene esa misma cuenta dada de baja: no se revive
          // desde aquí. Sus visitas y puntos se quedan donde están.
          resumen.noSeTrajeron++;
          continue;
        }
        destino = creada;
        resumen.nuevas++;
      } else if (!destino.inscrito_at && acc.inscrito_at) {
        ({ rows: [destino] } = await client.query(
          `UPDATE rewards_accounts
              SET inscrito_at = $2, inscripcion_origen = $3, inscrito_por = $4,
                  nombre = COALESCE(nombre, $5), updated_at = NOW()
            WHERE id = $1 RETURNING *`,
          [destino.id, acc.inscrito_at, acc.inscripcion_origen, acc.inscrito_por, acc.nombre]));
        resumen.inscritas++;
      } else {
        resumen.yaEstaban++;
      }

      if (visitas > 0) {
        const antes = parseInt(destino.visitas_balance, 10) || 0;
        await moverSaldo(client, {
          tenantId: duena, accountId: destino.id, tipo: 'visita_ajuste', delta: visitas, anterior: antes, sucursal: negocio,
          motivo: `Visitas traídas de ${nomSucursal} al unir la tarjeta`, metadata: { unidad: 'visitas', union: { desde: negocio } },
        });
        await client.query('UPDATE rewards_accounts SET visitas_balance = visitas_balance + $2, updated_at = NOW() WHERE id = $1', [destino.id, visitas]);
        await moverSaldo(client, {
          tenantId: negocio, accountId: acc.id, tipo: 'visita_ajuste', delta: -visitas, anterior: visitas, sucursal: negocio,
          motivo: `Visitas llevadas a la tarjeta de ${nomDuena}`, metadata: { unidad: 'visitas', union: { hacia: duena } },
        });
        await client.query('UPDATE rewards_accounts SET visitas_balance = 0, updated_at = NOW() WHERE id = $1', [acc.id]);
        resumen.visitas += visitas;
      }
      if (puntos > 0) {
        const antes = parseInt(destino.puntos_balance, 10) || 0;
        await moverSaldo(client, {
          tenantId: duena, accountId: destino.id, tipo: 'ajuste_positivo', delta: puntos, anterior: antes, sucursal: negocio,
          motivo: `Puntos traídos de ${nomSucursal} al unir la tarjeta`, metadata: { union: { desde: negocio } },
        });
        // El nivel se calcula del acumulado: viaja con los puntos.
        await client.query(
          `UPDATE rewards_accounts SET puntos_balance = puntos_balance + $2,
                  puntos_acumulados_total = puntos_acumulados_total + $2, updated_at = NOW() WHERE id = $1`,
          [destino.id, puntos]);
        await moverSaldo(client, {
          tenantId: negocio, accountId: acc.id, tipo: 'ajuste_negativo', delta: -puntos, anterior: puntos, sucursal: negocio,
          motivo: `Puntos llevados a la tarjeta de ${nomDuena}`, metadata: { union: { hacia: duena } },
        });
        await client.query('UPDATE rewards_accounts SET puntos_balance = 0, updated_at = NOW() WHERE id = $1', [acc.id]);
        resumen.puntos += puntos;
      }
      if (cupones > 0) {
        // 188: el cupón viaja tal cual (su foto, cuándo y dónde se ganó). Al
        // separar se queda con la dueña, como las visitas.
        await client.query(
          `UPDATE rewards_cupones SET account_id = $2, tenant_id = $3
            WHERE account_id = $1 AND canjeado_at IS NULL AND revocado_at IS NULL`,
          [acc.id, destino.id, duena]);
        resumen.cupones = (resumen.cupones || 0) + cupones;
      }
    }
    resumen.personas = personas.size;

    const { rowCount: bajas } = await client.query(
      `UPDATE rewards_tarjetas SET revocada_at = NOW(), revocada_por = $2
        WHERE negocio_id = $1 AND revocada_at IS NULL`, [negocio, `union:${duena}`.slice(0, 100)]);
    resumen.tarjetasDadasDeBaja = bajas;

    await client.query(
      `INSERT INTO rewards_programa_sucursales (negocio_id, programa_negocio_id, unido_por, resumen_union)
       VALUES ($1, $2, $3, $4)`,
      [negocio, duena, superadminId ? String(superadminId) : null, JSON.stringify(resumen)]);

    if (aplicar) {
      await registrarAuditoriaPlataforma({
        superadminId, accion: 'rewards_programa_unido', negocioId: negocio,
        estadoNuevo: { programa: duena }, contexto: { duena: nomDuena, resumen },
      }, client);
      await client.query('COMMIT');
      console.log(`[Rewards] ${nomSucursal} se unió al programa de ${nomDuena}: ${resumen.personas} persona(s), ${resumen.visitas} visita(s), ${resumen.puntos} punto(s), ${resumen.tarjetasDadasDeBaja} tarjeta(s) de baja`);
    } else {
      await client.query('ROLLBACK');
    }
    return {
      aplicado: aplicar,
      sucursal: { id: negocio, nombre: nomSucursal },
      duena: { id: duena, nombre: nomDuena, programa: configDuena.nombre_programa || 'Rewards', modo: configDuena.modo === 'visitas' ? 'visitas' : 'puntos' },
      resumen,
    };
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    if (e.code === '23514') throw new ProgramaError('Esa unión haría una cadena de programas: une la sucursal a la dueña', 'CADENA', 409);
    throw e;
  } finally {
    client.release();
  }
}

async function moverSaldo(client, { tenantId, accountId, tipo, delta, anterior, sucursal, motivo, metadata }) {
  await client.query(
    `INSERT INTO rewards_movements
       (account_id, tenant_id, tipo, puntos, balance_anterior, balance_posterior,
        folio_venta, usuario, motivo, metadata, sucursal_id)
     VALUES ($1, $2, $3, $4, $5, $6, NULL, 'superadmin', $7, $8, $9)`,
    [accountId, tenantId, tipo, delta, anterior, anterior + delta, motivo, JSON.stringify(metadata), sucursal]);
}

/** Separa una sucursal: vuelve a su programa propio. */
export async function separarSucursal({ negocioId, superadminId }) {
  const negocio = String(negocioId || '');
  if (!UUID.test(negocio)) throw new ProgramaError('Negocio inválido', 'NEGOCIO_INVALIDO');
  if (!superadminId) throw new ProgramaError('Falta quién lo hace', 'SIN_ACTOR', 401);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(CANDADO);
    const { rows: [fila] } = await client.query(
      `DELETE FROM rewards_programa_sucursales WHERE negocio_id = $1
       RETURNING programa_negocio_id::text AS duena, unido_at`, [negocio]);
    if (!fila) throw new ProgramaError('Esta sucursal no está unida a otro programa', 'NO_UNIDA', 409);
    const nombres = await nombresDe(client, [negocio, fila.duena]);
    await registrarAuditoriaPlataforma({
      superadminId, accion: 'rewards_programa_separado', negocioId: negocio,
      estadoAnterior: { programa: fila.duena }, contexto: { duena: nombres.get(fila.duena), unidoAt: fila.unido_at },
    }, client);
    await client.query('COMMIT');
    console.log(`[Rewards] ${nombres.get(negocio)} se separó del programa de ${nombres.get(fila.duena)}`);
    return { separado: true, sucursal: { id: negocio, nombre: nombres.get(negocio) }, duena: { id: fila.duena, nombre: nombres.get(fila.duena) } };
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}
