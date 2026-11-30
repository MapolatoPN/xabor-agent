// ─── Módulo de restaurante: mesas, meseros, comandas y pagos divididos ──────
// (Frente C del MVP de escala). Sin mapa visual ni reservaciones: lista de
// mesas numeradas, apertura atómica, comandas incrementales (solo lo nuevo
// va a cocina), UNA cuenta por mesa con divisiones/pagos/saldo, y cierre
// que exige saldo cero.
//
// Toda operación exige negocio_id y lo verifica contra la fila (una cuenta
// de otro negocio se comporta idéntica a inexistente). La concurrencia se
// resuelve en la base de datos, nunca en memoria:
//   - apertura/movimiento de mesa: índice único parcial (una cuenta
//     'abierta' por mesa y negocio) -- dos dispositivos: exactamente uno gana.
//   - comandas/pagos/cierre: SELECT ... FOR UPDATE sobre la cuenta --
//     dobles clics y cajas simultáneas se serializan.
// Los pagos NUNCA llaman a un proveedor: registran cobros ya realizados por
// los métodos habilitados del negocio (metodos_pago, migración 025).
import { randomUUID } from 'node:crypto';
import { pool } from './database.js';
import { validarPersonasDeItems } from './ordenesPorPersona.js';
import { construirDesgloseDescuentos } from './descuentos.js';
import {
  UNO, CERO, fraccion, sumar, restar, comparar, esCero, textoFraccion, aCentavos, aPesos,
  netosDeRenglones, importeDePorcion, partesIgualesCentavos,
} from './divisionConsumo.js';
import { configDolares, pagoDeMesaEnDolares, etiquetaPagoMesaEnDolares, FORMA_DOLARES } from './dolares.js';
// Candado de precuenta y cobro identificado (140): las reglas viven allá; aquí
// se piden DENTRO de cada transacción, con la cuenta ya bloqueada.
import { exigirSupervisor, exigirPrecuentaVigente, itemEnPrecuenta, registrarBitacora, firmaDeLaCuenta, solicitudRemota, ultimaPrecuenta } from './candadoPrecuenta.js';
// Bitácora de cambios tras la precuenta (175): quién hace lo que baja la
// cuenta (bandera 'restaurante_identificar_cambios') y el rastro de los
// descuentos, ventas revertidas y reaperturas.
import { exigirQuienCambia, anotarCambioIdentificado } from './bitacoraCuentas.js';

function errorCodigo(mensaje, code) {
  return Object.assign(new Error(mensaje), { code });
}

function validarNegocioId(negocioId) {
  if (typeof negocioId !== 'string' || !negocioId.trim()) {
    throw errorCodigo('negocioId requerido', 'TENANT_CONTEXT_REQUIRED');
  }
  return negocioId.trim();
}

// Totales de una cuenta a partir de sus filas -- items cancelados nunca
// suman; subtotal = consumo; total = subtotal - descuento de la cuenta
// (migración 082); el saldo es total - pagos (la propina va aparte, no
// reduce saldo). Fragmento de COLUMNAS (se interpola dentro de un SELECT
// existente que alias la cuenta como "c") -- nunca lleva su propio SELECT.
const SQL_SUBTOTAL = `COALESCE((SELECT SUM(i.cantidad * i.precio_unitario) FROM restaurante_cuenta_items i
              WHERE i.cuenta_id = c.id AND i.estado != 'cancelado'), 0)`;
const SQL_TOTALES = `
    ${SQL_SUBTOTAL} AS subtotal,
    c.descuento_monto AS descuento,
    ${SQL_SUBTOTAL} - c.descuento_monto AS total,
    COALESCE((SELECT SUM(p.monto) FROM restaurante_cuenta_pagos p WHERE p.cuenta_id = c.id AND p.revertido_at IS NULL), 0) AS pagado,
    COALESCE((SELECT SUM(p.propina) FROM restaurante_cuenta_pagos p WHERE p.cuenta_id = c.id AND p.revertido_at IS NULL), 0) AS propinas
`;
const redondear = (n) => Math.round((Number(n) || 0) * 100) / 100;

// ─── Mesas ──────────────────────────────────────────────────────────────────
// El número de mesas del negocio vive en configuracion
// ('restaurante_num_mesas', default 12) -- sin tabla de mesas: una mesa sin
// cuenta abierta ES una mesa disponible, no una fila.
async function numeroDeMesas(nid, q = pool) {
  const { rows } = await q.query(`SELECT valor FROM configuracion WHERE negocio_id = $1 AND clave = 'restaurante_num_mesas'`, [nid]);
  return Math.min(Math.max(parseInt(rows[0]?.valor, 10) || 12, 1), 500);
}

export async function listarMesas(negocioId) {
  const nid = validarNegocioId(negocioId);
  const [numMesas, abiertas] = await Promise.all([
    numeroDeMesas(nid),
    pool.query(`
      SELECT c.id, c.mesa_numero, c.personas, c.abierta_at, u.nombre AS mesero_nombre, c.mesero_usuario_id,
             (SELECT COUNT(*) FROM restaurante_cuenta_items i
              WHERE i.cuenta_id = c.id AND i.estado = 'pendiente') AS pendientes,
             (SELECT MAX(p.numero) FROM restaurante_precuentas p WHERE p.cuenta_id = c.id) AS precuentas,
             ${SQL_TOTALES}
      FROM restaurante_cuentas c
      JOIN usuarios u ON u.id = c.mesero_usuario_id
      WHERE c.negocio_id = $1 AND c.estado = 'abierta'
      ORDER BY c.mesa_numero
    `, [nid]),
  ]);
  const ocupada = (c) => ({
    mesa: c.mesa_numero, ocupada: true, cuentaId: c.id, personas: c.personas,
    // meseroUsuarioId: para que el tablero pueda separar "mis mesas" de
    // "todas" sin pedir la cuenta de cada mesa. pendientes: cuántos items
    // todavía no salieron a cocina -- lo que hace visible de un vistazo la
    // mesa que tiene comanda por enviar.
    mesero: c.mesero_nombre, meseroUsuarioId: c.mesero_usuario_id, abiertaAt: c.abierta_at,
    pendientes: Number(c.pendientes) || 0,
    // Cuántas precuentas se han impreso (140): el tablero marca la mesa que
    // ya tiene su cuenta en la mano del cliente.
    precuentas: Number(c.precuentas) || 0,
    total: Number(c.total), pagado: Number(c.pagado), saldo: Number(c.total) - Number(c.pagado),
  });
  const porMesa = new Map(abiertas.rows.map(r => [r.mesa_numero, r]));
  const mesas = [];
  for (let n = 1; n <= numMesas; n++) {
    const c = porMesa.get(n);
    mesas.push(c ? ocupada(c) : { mesa: n, ocupada: false });
  }
  // Cuentas abiertas en un número que el tablero no dibuja (140): se
  // devuelven aparte para que la pantalla las muestre y se puedan cobrar o
  // regresar a una mesa del tablero.
  const fueraDeTablero = abiertas.rows.filter(r => r.mesa_numero > numMesas).map(ocupada);
  return { numMesas, mesas, fueraDeTablero };
}

// ─── Apertura atómica (C3) ──────────────────────────────────────────────────
export async function abrirMesa(negocioId, { mesaNumero, personas, meseroUsuarioId, abiertaPor }) {
  const nid = validarNegocioId(negocioId);
  const mesa = parseInt(mesaNumero, 10);
  const pers = parseInt(personas, 10) || 1;
  if (!Number.isInteger(mesa) || mesa < 1 || mesa > 500) throw errorCodigo('Número de mesa inválido', 'MESA_INVALIDA');
  // El mesero debe ser un usuario ACTIVO de este negocio -- nunca de otro.
  const mesero = await pool.query(
    `SELECT u.id, u.nombre FROM usuarios u JOIN usuario_negocios un ON un.usuario_id = u.id
     WHERE u.id = $1 AND un.negocio_id = $2 AND un.activo = true`,
    [meseroUsuarioId, nid]
  );
  if (!mesero.rows.length) throw errorCodigo('El mesero no pertenece a este negocio', 'MESERO_INVALIDO');
  try {
    const { rows } = await pool.query(
      `INSERT INTO restaurante_cuentas (negocio_id, mesa_numero, personas, mesero_usuario_id, abierta_por)
       VALUES ($1,$2,$3,$4,$5)
       RETURNING id, mesa_numero, personas, abierta_at`,
      [nid, mesa, pers, meseroUsuarioId, abiertaPor]
    );
    return { ...rows[0], mesero_nombre: mesero.rows[0].nombre };
  } catch (e) {
    // 23505 = el índice único parcial detectó otra cuenta abierta en esta
    // mesa: exactamente un dispositivo gana la carrera, este pierde.
    if (e.code === '23505') throw errorCodigo(`La mesa ${mesa} ya tiene una cuenta abierta`, 'MESA_OCUPADA');
    throw e;
  }
}

export async function obtenerCuenta(cuentaId, negocioId) {
  const nid = validarNegocioId(negocioId);
  const { rows } = await pool.query(`
    SELECT c.*, u.nombre AS mesero_nombre, ud.nombre AS descuento_por_nombre, ${SQL_TOTALES}
    FROM restaurante_cuentas c JOIN usuarios u ON u.id = c.mesero_usuario_id
    LEFT JOIN usuarios ud ON ud.id = c.descuento_por
    WHERE c.id = $1 AND c.negocio_id = $2
  `, [cuentaId, nid]);
  if (!rows.length) return null;
  const cuenta = rows[0];
  const [items, pagos] = await Promise.all([
    pool.query(`
      SELECT i.id, i.producto, i.cantidad, i.precio_unitario, i.modificadores, i.notas, i.estado, i.persona,
             i.comanda_num, i.motivo_cancelacion, i.motivo_codigo, i.cancelado_at, i.reemplaza_item_id, i.created_at,
             ua.nombre AS agregado_por_nombre, uc.nombre AS cancelado_por_nombre, uz.nombre AS autorizado_por_nombre
      FROM restaurante_cuenta_items i
      JOIN usuarios ua ON ua.id = i.agregado_por
      LEFT JOIN usuarios uc ON uc.id = i.cancelado_por
      LEFT JOIN usuarios uz ON uz.id = i.autorizado_por
      WHERE i.cuenta_id = $1 ORDER BY i.created_at, i.estado
    `, [cuentaId]),
    pool.query(`
      SELECT p.id, p.metodo, p.monto, p.propina, p.cubre, p.referencia, p.recibido, p.cambio, p.created_at,
             p.usd, p.tipo_cambio, p.pesos_mxn,
             p.cobro_id, p.tipo_cobro, p.revertido_at, p.motivo_reverso,
             u.nombre AS registrado_por_nombre, ur.nombre AS revertido_por_nombre
      FROM restaurante_cuenta_pagos p JOIN usuarios u ON u.id = p.registrado_por
      LEFT JOIN usuarios ur ON ur.id = p.revertido_por
      WHERE p.cuenta_id = $1 ORDER BY p.created_at
    `, [cuentaId]),
  ]);
  const subtotal = Number(cuenta.subtotal), total = Number(cuenta.total), pagado = Number(cuenta.pagado);
  // `pagos` son los VIGENTES (lo que cuenta para saldo, ticket y venta); los
  // revertidos (083) van aparte, con quién, cuándo y por qué.
  const pagosVigentes = pagos.rows.filter(p => !p.revertido_at);
  const pagosRevertidos = pagos.rows.filter(p => p.revertido_at);
  return {
    id: cuenta.id, mesa: cuenta.mesa_numero, personas: cuenta.personas, estado: cuenta.estado,
    mesero: { id: cuenta.mesero_usuario_id, nombre: cuenta.mesero_nombre },
    abiertaAt: cuenta.abierta_at, cerradaAt: cuenta.cerrada_at, comandasEmitidas: cuenta.comandas_emitidas,
    notas: cuenta.notas, subtotal, total, pagado, propinas: Number(cuenta.propinas), saldo: redondear(total - pagado),
    // Descuento de la cuenta (migración 082): monto ya calculado en pesos,
    // cómo se capturó (porcentaje o importe), motivo y quién/cuándo. null
    // cuando no hay descuento.
    descuento: Number(cuenta.descuento_monto) > 0 ? {
      tipo: cuenta.descuento_tipo, valor: Number(cuenta.descuento_valor), monto: Number(cuenta.descuento_monto),
      motivo: cuenta.descuento_motivo, por: cuenta.descuento_por, porNombre: cuenta.descuento_por_nombre || null,
      at: cuenta.descuento_at,
    } : null,
    ticketImpresiones: Number(cuenta.ticket_impresiones) || 0,
    // División del remanente en partes iguales (083): una vez formalizada,
    // la selección por producto queda cerrada.
    divisionRemanente: cuenta.division_remanente || null,
    // Contabilización (migración 040): folio de la venta consolidada en
    // reportes y su timestamp -- null mientras la cuenta no cierre.
    ventaFolio: cuenta.venta_folio || null, contabilizadaAt: cuenta.contabilizada_at || null,
    items: items.rows, pagos: pagosVigentes, pagosRevertidos,
  };
}

// ─── Referencia al catálogo en los renglones de mesa (Fase 2, migración 161) ─
// `producto_id` y `modificadores_det` (los modificadores como registros:
// grupo_id, grupo, opcion_id, opcion, precio_extra) se guardan SOLO si la 161
// ya creó las columnas: así este código corre igual antes y después de la
// migración. La respuesta se recuerda un minuto (también la negativa, para
// notar la migración sin reiniciar).
let columnasCatalogoMesa = { valor: null, hasta: 0 };
async function hayColumnasCatalogoMesa(client) {
  const ahora = Date.now();
  if (columnasCatalogoMesa.valor !== null && ahora < columnasCatalogoMesa.hasta) return columnasCatalogoMesa.valor;
  let valor = false;
  try {
    const { rows } = await client.query(
      `SELECT count(*)::int AS n FROM pg_attribute
        WHERE attrelid = to_regclass('restaurante_cuenta_items')
          AND attname IN ('producto_id', 'modificadores_det') AND NOT attisdropped`);
    valor = rows[0]?.n === 2;
  } catch { valor = false; }
  columnasCatalogoMesa = { valor, hasta: ahora + 60_000 };
  return valor;
}

const MAX_MODIFICADORES_DET = 50;
function idPositivo(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
}
// Solo lo que resolvió el servidor: un id de producto válido y, con él, los
// modificadores con su forma. Un renglón libre (sin producto del menú) no
// guarda nada de esto.
function referenciaCatalogo(it) {
  const productoId = idPositivo(it?.producto_id);
  if (productoId === null) return { productoId: null, det: null };
  const det = (Array.isArray(it.modificadores_det) ? it.modificadores_det : [])
    .slice(0, MAX_MODIFICADORES_DET)
    .filter((m) => m && typeof m === 'object')
    .map((m) => ({
      grupo_id: idPositivo(m.grupo_id),
      grupo: String(m.grupo ?? '').slice(0, 120),
      opcion_id: idPositivo(m.opcion_id),
      opcion: String(m.opcion ?? '').slice(0, 120),
      precio_extra: Number.isFinite(Number(m.precio_extra)) ? Number(m.precio_extra) : 0,
    }));
  return { productoId, det };
}

// ─── Comanda (C4) ───────────────────────────────────────────────────────────
export async function agregarItems(cuentaId, negocioId, items, usuarioId) {
  const nid = validarNegocioId(negocioId);
  if (!Array.isArray(items) || !items.length) throw errorCodigo('Sin items que agregar', 'SIN_ITEMS');
  const client = await pool.connect();
  try {
    const conCatalogo = await hayColumnasCatalogoMesa(client);
    await client.query('BEGIN');
    const { rows } = await client.query(
      `SELECT id, estado FROM restaurante_cuentas WHERE id = $1 AND negocio_id = $2 FOR UPDATE`,
      [cuentaId, nid]
    );
    if (!rows.length) { throw errorCodigo('Cuenta no encontrada', 'CUENTA_NO_ENCONTRADA'); }
    if (rows[0].estado !== 'abierta') throw errorCodigo('La cuenta no está abierta', 'CUENTA_NO_ABIERTA');
    const personas = await validarPersonasDeItems(items, nid, client);
    const agregados = [];
    for (const [indice, it] of items.entries()) {
      const cantidad = parseInt(it.cantidad, 10) || 1;
      const precio = Number(it.precio_unitario);
      if (!it.producto || typeof it.producto !== 'string') throw errorCodigo('Item sin producto', 'ITEM_INVALIDO');
      if (!Number.isFinite(precio) || precio < 0) throw errorCodigo('Precio inválido', 'ITEM_INVALIDO');
      // Un cambio de platillo liga el nuevo renglón con el que se canceló
      // (misma cuenta y ya cancelado): la ronda le dice a la cocina qué
      // reemplaza y el reporte puede mostrar «chica → grande».
      let reemplaza = null;
      if (it.reemplaza_item_id) {
        const { rows: ok } = await client.query(
          `SELECT id FROM restaurante_cuenta_items WHERE id = $1 AND cuenta_id = $2 AND estado = 'cancelado'`,
          [it.reemplaza_item_id, cuentaId]);
        if (!ok.length) throw errorCodigo('El platillo que se reemplaza no está cancelado en esta cuenta', 'REEMPLAZO_INVALIDO');
        reemplaza = ok[0].id;
      }
      const valores = [cuentaId, nid, it.producto.trim(), cantidad, precio, JSON.stringify(it.modificadores || []), it.notas || null, usuarioId, reemplaza, personas[indice] ? JSON.stringify(personas[indice]) : null];
      let columnasExtra = '';
      let marcasExtra = '';
      if (conCatalogo) {
        const ref = referenciaCatalogo(it);
        if (ref.productoId !== null) {
          columnasExtra = ', producto_id, modificadores_det';
          marcasExtra = ',$11,$12';
          valores.push(ref.productoId, JSON.stringify(ref.det));
        }
      }
      const { rows: [fila] } = await client.query(
        `INSERT INTO restaurante_cuenta_items (cuenta_id, negocio_id, producto, cantidad, precio_unitario, modificadores, notas, agregado_por, reemplaza_item_id, persona${columnasExtra})
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10${marcasExtra}) RETURNING id, producto, cantidad, precio_unitario, estado, persona`,
        valores
      );
      agregados.push(fila);
    }
    await client.query('UPDATE restaurante_cuentas SET updated_at = NOW() WHERE id = $1', [cuentaId]);
    await client.query('COMMIT');
    return agregados;
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

// Envía a cocina SOLO los items pendientes, numerándolos con la comanda
// recién emitida. Doble clic / doble envío: el segundo llamador serializa
// tras el FOR UPDATE, ya no encuentra pendientes y recibe
// SIN_ITEMS_PENDIENTES -- nunca una segunda comanda con los mismos
// productos, nunca reimpresión de lo anterior.
export async function enviarComanda(cuentaId, negocioId, usuarioId) {
  const nid = validarNegocioId(negocioId);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `SELECT id, estado, comandas_emitidas, mesa_numero, personas, mesero_usuario_id
       FROM restaurante_cuentas WHERE id = $1 AND negocio_id = $2 FOR UPDATE`,
      [cuentaId, nid]
    );
    if (!rows.length) throw errorCodigo('Cuenta no encontrada', 'CUENTA_NO_ENCONTRADA');
    if (rows[0].estado !== 'abierta') throw errorCodigo('La cuenta no está abierta', 'CUENTA_NO_ABIERTA');
    const numComanda = rows[0].comandas_emitidas + 1;
    const { rows: enviados } = await client.query(
      `UPDATE restaurante_cuenta_items SET estado = 'enviado', comanda_num = $2
       WHERE cuenta_id = $1 AND estado = 'pendiente'
       RETURNING id, producto, cantidad, precio_unitario, modificadores, notas, reemplaza_item_id, persona`,
      [cuentaId, numComanda]
    );
    if (!enviados.length) throw errorCodigo('No hay items pendientes por enviar', 'SIN_ITEMS_PENDIENTES');
    // Un cambio de platillo sale en la ronda diciendo qué reemplaza: la cocina
    // ya recibió el aviso de cancelación, y esto le cierra el círculo.
    const idsReemplazo = enviados.map(i => i.reemplaza_item_id).filter(Boolean);
    if (idsReemplazo.length) {
      const { rows: previos } = await client.query(
        `SELECT id, producto, cantidad, modificadores FROM restaurante_cuenta_items WHERE id = ANY($1::uuid[])`, [idsReemplazo]);
      const porId = new Map(previos.map(p => [p.id, p]));
      for (const i of enviados) {
        const p = porId.get(i.reemplaza_item_id);
        if (!p) continue;
        const mods = Array.isArray(p.modificadores) && p.modificadores.length
          ? ` (${p.modificadores.map(m => String(m).replace(/^[^:]*:\s*/, '')).join(', ')})` : '';
        i.en_lugar_de = `${p.cantidad} ${p.producto}${mods}`;
      }
    }
    await client.query(
      `UPDATE restaurante_cuentas SET comandas_emitidas = $2, updated_at = NOW() WHERE id = $1`,
      [cuentaId, numComanda]
    );
    const { rows: [mesero] } = await client.query('SELECT nombre FROM usuarios WHERE id = $1', [rows[0].mesero_usuario_id]);
    await client.query('COMMIT');
    return {
      comanda: numComanda,
      tipo: numComanda === 1 ? 'inicial' : 'adicional',
      mesa: rows[0].mesa_numero,
      personas: rows[0].personas,
      mesero: mesero?.nombre || null,
      items: enviados, // SOLO los de esta comanda -- contrato de impresión C8
    };
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

// Bajar el consumo de una cuenta (cancelar, quitar o reducir la cantidad de
// un platillo) nunca la deja con más dinero cobrado que consumo. Un cobro por
// consumo ya ata sus platillos (ITEM_TIENE_COBRO); un abono o una parte igual
// no, y sin esta revisión se cancelaba lo que ya estaba pagado: la cuenta
// quedaba con saldo negativo, sin poder cerrarse (saldo pendiente) ni
// liberarse (tiene cobros). Si el dinero recibido ya no cabe en lo que queda,
// primero se revierte el cobro, igual que con un descuento
// (DESCUENTO_INCOMPATIBLE). Va antes de exigir la clave de un supervisor
// (candado 140): no se pide autorizar algo que de todos modos se rechaza.
// Corre con la cuenta bloqueada (FOR UPDATE), así que ningún pago entra a la
// mitad. Un renglón con porción cobrada no pasa por aquí: su rechazo propio
// (ITEM_TIENE_COBRO) es más preciso y lo da quien llama.
async function exigirConsumoQueCubraLoCobrado(client, cuentaId, itemId, importeQuitado) {
  const { rows: atado } = await client.query(
    `SELECT 1 FROM restaurante_cuenta_porciones WHERE item_id = $1 AND revertido_at IS NULL LIMIT 1`, [itemId]);
  if (atado.length) return;
  const { rows: [t] } = await client.query(`SELECT ${SQL_TOTALES} FROM restaurante_cuentas c WHERE c.id = $1`, [cuentaId]);
  const pagado = aCentavos(t.pagado);
  if (!(pagado > 0)) return;
  const queda = aCentavos(t.total) - aCentavos(importeQuitado);
  if (queda < pagado) {
    throw errorCodigo(
      `La cuenta ya tiene $${aPesos(pagado).toFixed(2)} cobrados y quedaría en $${aPesos(Math.max(queda, 0)).toFixed(2)}: `
        + 'un administrador revierte el cobro (Dividir cuenta › Cobros registrados) antes de quitar el platillo',
      'CUENTA_YA_COBRADA');
  }
}

/**
 * Cancela un renglón (o parte de él) que ya está en la cuenta.
 *
 * Quién puede pedirlo y quién lo autoriza lo decide la ruta
 * (cancelacionesRestaurante.js); aquí se registra: `cancelado_por` es quien
 * lo pidió desde su sesión, `autorizado_por` quien dio su PIN, y el motivo
 * va por código y en texto. Con `cantidad` menor a la del renglón, el
 * renglón se parte: queda vivo lo que sigue en la mesa y nace un renglón
 * cancelado con lo que se quitó, en la misma ronda.
 *
 * Un renglón con cualquier porción cobrada es inmutable (083): primero se
 * revierte el cobro. Y lo que queda en la cuenta tiene que alcanzar para lo
 * ya cobrado (exigirConsumoQueCubraLoCobrado).
 */
export async function cancelarItem(itemId, cuentaId, negocioId, usuarioId, motivo, opciones = {}) {
  const nid = validarNegocioId(negocioId);
  const texto = String(motivo ?? '').trim();
  if (!texto) throw errorCodigo('El motivo de cancelación es obligatorio', 'MOTIVO_REQUERIDO');
  // `supervisor`: quien autorizó, si es administrador con clave (140). Con el
  // candado encendido y el platillo en una precuenta impresa, la clave de
  // staff ya no basta.
  // `identificado`: quien dio su nombre y PIN (175). Si la bandera lo pide y
  // el platillo salió en una precuenta impresa, sin él no se quita.
  const { motivoCodigo = null, autorizadoPor = null, cantidad = null, supervisor = null, sesion = { usuarioId }, identificado = null } = opciones;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: [cta] } = await client.query(
      `SELECT c.id, c.estado, c.mesa_numero, u.nombre AS mesero
         FROM restaurante_cuentas c LEFT JOIN usuarios u ON u.id = c.mesero_usuario_id
        WHERE c.id = $1 AND c.negocio_id = $2 FOR UPDATE OF c`,
      [cuentaId, nid]);
    if (!cta || cta.estado !== 'abierta') throw errorCodigo('Item no encontrado o no cancelable', 'ITEM_NO_CANCELABLE');
    const { rows: [item] } = await client.query(
      `SELECT i.* FROM restaurante_cuenta_items i
        WHERE i.id = $1 AND i.cuenta_id = $2 AND i.estado != 'cancelado' FOR UPDATE`,
      [itemId, cuentaId]);
    if (!item) throw errorCodigo('Item no encontrado o no cancelable', 'ITEM_NO_CANCELABLE');
    const { rows: cobros } = await client.query(
      `SELECT 1 FROM restaurante_cuenta_porciones WHERE item_id = $1 AND revertido_at IS NULL LIMIT 1`, [itemId]);
    if (cobros.length) throw errorCodigo('Ese producto ya tiene un cobro: revierte el cobro antes de cancelarlo', 'ITEM_TIENE_COBRO');

    const quitar = cantidad == null ? item.cantidad : parseInt(cantidad, 10);
    if (!Number.isInteger(quitar) || quitar < 1 || quitar > item.cantidad) {
      throw errorCodigo(`La cantidad a quitar debe estar entre 1 y ${item.cantidad}`, 'CANTIDAD_INVALIDA');
    }
    await exigirConsumoQueCubraLoCobrado(client, cuentaId, itemId, quitar * Number(item.precio_unitario));
    const quien = await exigirQuienCambia(client, {
      negocioId: nid, cuentaId, accion: 'cancelar_platillo', identificado,
      afecta: (p) => itemEnPrecuenta(client, itemId, p.id),
    });
    await exigirSupervisor(client, {
      negocioId: nid, cuentaId, accion: 'cancelar_platillo', supervisor, sesion, vinculo: itemId,
      detalle: { producto: item.producto, cantidad: quitar, importe: redondear(quitar * Number(item.precio_unitario)), motivo: texto },
      afecta: (p) => itemEnPrecuenta(client, itemId, p.id),
    });
    // Lo pidió quien dio su PIN; si nadie, la sesión (como siempre).
    const pide = quien?.id || usuarioId;
    let cancelado;
    if (quitar === item.cantidad) {
      ({ rows: [cancelado] } = await client.query(
        `UPDATE restaurante_cuenta_items
            SET estado = 'cancelado', cancelado_por = $2, autorizado_por = $3, motivo_codigo = $4,
                motivo_cancelacion = $5, cancelado_at = NOW()
          WHERE id = $1
          RETURNING id, producto, cantidad, modificadores, comanda_num, persona`,
        [itemId, pide, autorizadoPor, motivoCodigo, texto]));
    } else {
      await client.query(`UPDATE restaurante_cuenta_items SET cantidad = cantidad - $2 WHERE id = $1`, [itemId, quitar]);
      ({ rows: [cancelado] } = await client.query(
        `INSERT INTO restaurante_cuenta_items
           (cuenta_id, negocio_id, producto, cantidad, precio_unitario, modificadores, notas, estado, comanda_num,
            agregado_por, cancelado_por, autorizado_por, motivo_codigo, motivo_cancelacion, cancelado_at, created_at, persona)
         VALUES ($1,$2,$3,$4,$5,$6,$7,'cancelado',$8,$9,$10,$11,$12,$13,NOW(),$14,$15)
         RETURNING id, producto, cantidad, modificadores, comanda_num, persona`,
        [cuentaId, nid, item.producto, quitar, item.precio_unitario, JSON.stringify(item.modificadores || []), item.notas,
         item.comanda_num, item.agregado_por, pide, autorizadoPor, motivoCodigo, texto, item.created_at, item.persona ? JSON.stringify(item.persona) : null]));
    }
    const { rows: [evento] } = await client.query(
      `INSERT INTO restaurante_item_eventos
         (negocio_id, cuenta_id, item_id, tipo, producto, modificadores, cantidad, precio_unitario, comanda_num,
          motivo_codigo, motivo, solicitado_por, autorizado_por)
       VALUES ($1,$2,$3,'cancelado',$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
      [nid, cuentaId, cancelado.id, item.producto, JSON.stringify(item.modificadores || []), quitar, item.precio_unitario,
       item.comanda_num, motivoCodigo, texto, pide, autorizadoPor]);
    await anotarCambioIdentificado(client, {
      negocioId: nid, cuentaId, quien, sesionUsuarioId: usuarioId, accion: 'cancelar_platillo', ref: evento.id,
      detalle: { producto: item.producto, cantidad: quitar, importe: redondear(quitar * Number(item.precio_unitario)) },
    });
    await client.query('UPDATE restaurante_cuentas SET updated_at = NOW() WHERE id = $1', [cuentaId]);
    await client.query('COMMIT');
    return {
      id: cancelado.id, producto: cancelado.producto, cantidad: cancelado.cantidad,
      modificadores: cancelado.modificadores, comanda_num: cancelado.comanda_num,
      persona: cancelado.persona,
      ya_enviado: cancelado.comanda_num != null, // => el llamador imprime el aviso de cancelación
      mesa: cta.mesa_numero, mesero: cta.mesero, eventoId: evento.id, parcial: quitar !== item.cantidad,
    };
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

async function itemTieneCobro(itemId, cuentaId) {
  const { rows } = await pool.query(
    `SELECT 1 FROM restaurante_cuenta_porciones WHERE item_id = $1 AND cuenta_id = $2 AND revertido_at IS NULL LIMIT 1`, [itemId, cuentaId]);
  return rows.length > 0;
}

// Comentario del mesero sobre un platillo, para la cocina.
//
// Solo sobre lo que AÚN NO salió: `comanda_num IS NULL`. Cambiar la nota de
// algo que la cocina ya tiene impreso sería mentirle al ticket — el papel diría
// una cosa y la pantalla otra, y nadie se enteraría. Para eso está cancelar.
//
// La cuenta tiene que estar abierta y el item vivo; el tope de 300 es el mismo
// que aplica `agregarItems` al crearlo, para que una nota no cambie de largo
// según por dónde entró.
export async function actualizarNotasItem(itemId, cuentaId, negocioId, notas, usuarioId) {
  const nid = validarNegocioId(negocioId);
  const texto = String(notas ?? '').trim().slice(0, 300);
  const { rows } = await pool.query(
    `UPDATE restaurante_cuenta_items i SET notas = $4
     FROM restaurante_cuentas c
     WHERE i.id = $1 AND i.cuenta_id = $2 AND c.id = i.cuenta_id AND c.negocio_id = $3
       AND c.estado = 'abierta' AND i.estado = 'pendiente' AND i.comanda_num IS NULL
     RETURNING i.id, i.producto, i.notas`,
    [itemId, cuentaId, nid, texto || null]
  );
  if (!rows.length) {
    throw errorCodigo('El platillo ya salió a cocina o no admite comentario', 'ITEM_NO_COMENTABLE');
  }
  return rows[0];
}

// ─── La ronda pendiente se comporta como un carrito ─────────────────────────
//
// Hasta aquí, tocar el producto equivocado dejaba al mesero atrapado: quitarlo
// exigía `cancelarItem`, que es de ADMIN y pide motivo. En hora pico eso
// significa llamar a alguien para deshacer un toque.
//
// Son dos cosas distintas y conviene no mezclarlas:
//   quitar    lo que NUNCA salió a cocina. No dejó rastro en ningún lado, así
//             que se borra y ya; lo puede hacer quien atiende la mesa.
//   cancelar  lo que la cocina YA tiene impreso. Eso sí es admin, pide motivo
//             y emite comanda de cancelación, porque hay comida en juego.
//
// Las dos funciones de abajo solo tocan lo pendiente (`comanda_num IS NULL`),
// igual que el comentario del mesero.

// Lo pendiente se corrige sin pedir permiso a nadie, pero ya no sin rastro:
// bajar la cantidad o quitar el renglón deja un evento en la bitácora con
// quién lo hizo (auditoría del 28-sep: antes el renglón se borraba y no
// quedaba ni una línea).
//
// Con el candado de precuenta (140), rebajar o quitar lo que ya salió en una
// precuenta impresa pide la clave de un supervisor: por eso las dos corren en
// una transacción con la cuenta bloqueada (la precuenta no puede imprimirse a
// la mitad). Subir una cantidad nunca la pide.
async function enCuentaBloqueada(cuentaId, nid, fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: [cta] } = await client.query(
      `SELECT id, estado FROM restaurante_cuentas WHERE id = $1 AND negocio_id = $2 FOR UPDATE`, [cuentaId, nid]);
    const r = await fn(client, cta || null);
    await client.query('COMMIT');
    return r;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

async function pendienteEditable(client, itemId, cuentaId) {
  const { rows: [i] } = await client.query(
    `SELECT id, producto, cantidad, precio_unitario FROM restaurante_cuenta_items
      WHERE id = $1 AND cuenta_id = $2 AND estado = 'pendiente' AND comanda_num IS NULL FOR UPDATE`, [itemId, cuentaId]);
  return i || null;
}

export async function cambiarCantidadItem(itemId, cuentaId, negocioId, cantidad, usuarioId = null, { supervisor = null, sesion = { usuarioId }, identificado = null } = {}) {
  const nid = validarNegocioId(negocioId);
  const n = parseInt(cantidad, 10);
  if (!Number.isFinite(n) || n < 1 || n > 99) {
    throw errorCodigo('La cantidad debe estar entre 1 y 99', 'CANTIDAD_INVALIDA');
  }
  const rows = await enCuentaBloqueada(cuentaId, nid, async (client, cta) => {
    let autoriza = null;
    let quien = null;
    const item = cta?.estado === 'abierta' ? await pendienteEditable(client, itemId, cuentaId) : null;
    if (item && n < item.cantidad) {
      await exigirConsumoQueCubraLoCobrado(client, cuentaId, itemId, (item.cantidad - n) * Number(item.precio_unitario));
      quien = await exigirQuienCambia(client, {
        negocioId: nid, cuentaId, accion: 'reducir_cantidad', identificado,
        afecta: (p) => itemEnPrecuenta(client, itemId, p.id),
      });
      autoriza = await exigirSupervisor(client, {
        negocioId: nid, cuentaId, accion: 'reducir_cantidad', supervisor, sesion, vinculo: itemId,
        detalle: { producto: item.producto, antes: item.cantidad, despues: n, importe: redondear((item.cantidad - n) * Number(item.precio_unitario)) },
        afecta: (p) => itemEnPrecuenta(client, itemId, p.id),
      });
    }
    const { rows: r } = await client.query(
    `WITH previo AS (
       SELECT i.id, i.cantidad AS antes
         FROM restaurante_cuenta_items i JOIN restaurante_cuentas c ON c.id = i.cuenta_id
        WHERE i.id = $1 AND i.cuenta_id = $2 AND c.negocio_id = $3
     ), cambio AS (
       UPDATE restaurante_cuenta_items i SET cantidad = $4
       FROM restaurante_cuentas c
       WHERE i.id = $1 AND i.cuenta_id = $2 AND c.id = i.cuenta_id AND c.negocio_id = $3
         AND c.estado = 'abierta' AND i.estado = 'pendiente' AND i.comanda_num IS NULL
         AND NOT EXISTS (SELECT 1 FROM restaurante_cuenta_porciones po WHERE po.item_id = i.id AND po.revertido_at IS NULL)
       RETURNING i.id, i.producto, i.cantidad, i.modificadores, i.precio_unitario
     ), evento AS (
       INSERT INTO restaurante_item_eventos (negocio_id, cuenta_id, item_id, tipo, producto, modificadores, cantidad, precio_unitario, solicitado_por, autorizado_por)
       SELECT $3, $2, x.id, 'cantidad_reducida', x.producto, x.modificadores, p.antes - x.cantidad, x.precio_unitario, $5, $6::uuid
         FROM cambio x JOIN previo p ON p.id = x.id
        WHERE p.antes > x.cantidad
       RETURNING id
     )
     SELECT id, producto, cantidad, (SELECT id FROM evento) AS evento_id FROM cambio`,
      [itemId, cuentaId, nid, n, quien?.id || usuarioId, autoriza?.id || null]
    );
    if (r[0]?.evento_id) {
      await anotarCambioIdentificado(client, {
        negocioId: nid, cuentaId, quien, sesionUsuarioId: usuarioId, accion: 'reducir_cantidad', ref: r[0].evento_id,
        detalle: { producto: item.producto, antes: item.cantidad, despues: n },
      });
    }
    return r.map(({ evento_id, ...fila }) => fila);
  });
  if (!rows.length) {
    if (await itemTieneCobro(itemId, cuentaId)) throw errorCodigo('Ese producto ya tiene un cobro: revierte el cobro antes de cambiarlo', 'ITEM_TIENE_COBRO');
    throw errorCodigo('El platillo ya salió a cocina o no admite cambios', 'ITEM_NO_EDITABLE');
  }
  return rows[0];
}

export async function quitarItemPendiente(itemId, cuentaId, negocioId, usuarioId = null, { supervisor = null, sesion = { usuarioId }, identificado = null } = {}) {
  const nid = validarNegocioId(negocioId);
  const rows = await enCuentaBloqueada(cuentaId, nid, async (client, cta) => {
    let autoriza = null;
    let quien = null;
    const item = cta?.estado === 'abierta' ? await pendienteEditable(client, itemId, cuentaId) : null;
    if (item) {
      await exigirConsumoQueCubraLoCobrado(client, cuentaId, itemId, item.cantidad * Number(item.precio_unitario));
      quien = await exigirQuienCambia(client, {
        negocioId: nid, cuentaId, accion: 'quitar_platillo', identificado,
        afecta: (p) => itemEnPrecuenta(client, itemId, p.id),
      });
      autoriza = await exigirSupervisor(client, {
        negocioId: nid, cuentaId, accion: 'quitar_platillo', supervisor, sesion, vinculo: itemId,
        detalle: { producto: item.producto, cantidad: item.cantidad, importe: redondear(item.cantidad * Number(item.precio_unitario)) },
        afecta: (p) => itemEnPrecuenta(client, itemId, p.id),
      });
    }
    const { rows: r } = await client.query(
    `WITH borrado AS (
       DELETE FROM restaurante_cuenta_items i
       USING restaurante_cuentas c
       WHERE i.id = $1 AND i.cuenta_id = $2 AND c.id = i.cuenta_id AND c.negocio_id = $3
         AND c.estado = 'abierta' AND i.estado = 'pendiente' AND i.comanda_num IS NULL
         AND NOT EXISTS (SELECT 1 FROM restaurante_cuenta_porciones po WHERE po.item_id = i.id AND po.revertido_at IS NULL)
       RETURNING i.id, i.producto, i.cantidad, i.modificadores, i.precio_unitario
     ), evento AS (
       INSERT INTO restaurante_item_eventos (negocio_id, cuenta_id, item_id, tipo, producto, modificadores, cantidad, precio_unitario, solicitado_por, autorizado_por)
       SELECT $3, $2, id, 'quitado_antes_de_enviar', producto, modificadores, cantidad, precio_unitario, $4, $5::uuid FROM borrado
       RETURNING id
     )
     SELECT id, producto, (SELECT id FROM evento) AS evento_id FROM borrado`,
      [itemId, cuentaId, nid, quien?.id || usuarioId, autoriza?.id || null]
    );
    if (r[0]?.evento_id) {
      await anotarCambioIdentificado(client, {
        negocioId: nid, cuentaId, quien, sesionUsuarioId: usuarioId, accion: 'quitar_platillo', ref: r[0].evento_id,
        detalle: { producto: item.producto, cantidad: item.cantidad },
      });
    }
    return r.map(({ evento_id, ...fila }) => fila);
  });
  if (!rows.length) {
    if (await itemTieneCobro(itemId, cuentaId)) throw errorCodigo('Ese producto ya tiene un cobro: revierte el cobro antes de quitarlo', 'ITEM_TIENE_COBRO');
    throw errorCodigo('El platillo ya salió a cocina: usa cancelar', 'ITEM_NO_EDITABLE');
  }
  return rows[0];
}

// ─── Pagos y división (C5/C6) ───────────────────────────────────────────────
//
// Tres cantidades distintas, y solo una es venta:
//   monto     lo que se ABONA a la cuenta (la venta; nunca rebasa el saldo);
//   recibido  el efectivo que entregó el cliente (informativo);
//   cambio    recibido - monto - propina, lo que se le devuelve.
// La propina va aparte: no reduce el saldo ni entra a la venta, y con
// efectivo sale del billete recibido (por eso el recibido debe cubrirla).
// Un pago parcial es un abono menor al saldo; cada uno lleva su propio
// recibido y su propio cambio.
// En dólares (126): el abono y la propina siguen en pesos; el cliente los
// cubre con `usd` (billetes enteros) y, si completa, `pesos`, al tipo de
// cambio del negocio (dolares.js). `recibido` no aplica: es efectivo en pesos.
// Cobro identificado (140): `cobradoPor` es la persona que dio su PIN al
// cobrar; el pago queda a su nombre y la sesión de la caja, en la bitácora.
async function anotarCobro(client, { nid, cuentaId, cobradoPor, usuarioId, detalle }) {
  if (!cobradoPor) return;
  await registrarBitacora(client, {
    negocioId: nid, cuentaId, tipo: 'cobro_identificado', detalle,
    solicitadoPor: cobradoPor.id, sesionUsuarioId: usuarioId || null,
  });
}

export async function registrarPago(cuentaId, negocioId, {
  metodo, monto, propina = 0, cubre = null, referencia = null, recibido = null,
  usd = null, pesos = null, tipo_cambio_visto = null,
}, usuarioSesion, { cobradoPor = null } = {}) {
  const nid = validarNegocioId(negocioId);
  const usuarioId = cobradoPor?.id || usuarioSesion;
  const montoNum = redondear(Number(monto));
  const propinaEntrada = propina === '' || propina === null ? 0 : Number(propina);
  if (!Number.isFinite(propinaEntrada) || propinaEntrada < 0) throw errorCodigo('La propina debe ser un importe válido mayor o igual a cero', 'MONTO_INVALIDO');
  const propinaNum = redondear(propinaEntrada);
  if (!Number.isFinite(montoNum) || montoNum <= 0) throw errorCodigo('El monto debe ser mayor a cero', 'MONTO_INVALIDO');
  let recibidoNum = null, cambioNum = null;
  if (recibido !== null && recibido !== undefined && recibido !== '') {
    recibidoNum = redondear(Number(recibido));
    if (!Number.isFinite(recibidoNum) || recibidoNum < 0) throw errorCodigo('El efectivo recibido no es válido', 'MONTO_INVALIDO');
    if (metodo !== 'efectivo') throw errorCodigo('El efectivo recibido solo aplica a pagos en efectivo', 'MONTO_INVALIDO');
    if (recibidoNum + 0.005 < montoNum + propinaNum) {
      throw errorCodigo(
        `El efectivo recibido ($${recibidoNum.toFixed(2)}) no cubre el abono ($${montoNum.toFixed(2)})${propinaNum > 0 ? ` más la propina ($${propinaNum.toFixed(2)})` : ''}`,
        'EFECTIVO_INSUFICIENTE');
    }
    cambioNum = redondear(recibidoNum - montoNum - propinaNum);
  }
  let enDolares = null;
  if (metodo === FORMA_DOLARES) {
    // Dólares no es un renglón de metodos_pago: lo habilita la configuración
    // de dólares del negocio, con el tipo de cambio del servidor.
    enDolares = pagoDeMesaEnDolares({ monto: montoNum, propina: propinaNum, usd, pesos, tipoCambioVisto: tipo_cambio_visto },
      await configDolares(nid));
    cambioNum = enDolares.cambio;
  } else {
    // Solo métodos HABILITADOS por el negocio (metodos_pago, migración 025).
    const met = await pool.query(
      `SELECT 1 FROM metodos_pago WHERE negocio_id = $1 AND tipo = $2 AND habilitado = true`,
      [nid, metodo]
    );
    if (!met.rows.length) throw errorCodigo(`Método de pago no habilitado: ${metodo}`, 'METODO_NO_HABILITADO');
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // FOR UPDATE: dos cajas cobrando a la vez se serializan. El saldo se
    // calcula en una consulta SEPARADA DESPUÉS de obtener el lock -- si
    // estuviera como subquery del propio SELECT FOR UPDATE, la transacción
    // que esperó el lock lo evaluaría con su snapshot viejo (EvalPlanQual
    // solo re-verifica la fila bloqueada, no las subqueries a otras tablas)
    // y un pago repetido concurrente podría colarse. Con la consulta
    // posterior (snapshot nuevo por statement en READ COMMITTED), la
    // segunda caja ve el saldo ya reducido y el pago que rebasa pierde.
    const { rows } = await client.query(
      `SELECT c.id, c.estado FROM restaurante_cuentas c WHERE c.id = $1 AND c.negocio_id = $2 FOR UPDATE`,
      [cuentaId, nid]
    );
    if (!rows.length) throw errorCodigo('Cuenta no encontrada', 'CUENTA_NO_ENCONTRADA');
    if (rows[0].estado !== 'abierta') throw errorCodigo('La cuenta no está abierta', 'CUENTA_NO_ABIERTA');
    const { rows: [tot] } = await client.query(
      `SELECT ${SQL_TOTALES} FROM restaurante_cuentas c WHERE c.id = $1`, [cuentaId]
    );
    const saldo = Number(tot.total) - Number(tot.pagado);
    // Regla explícita: nunca se registra un pago mayor al saldo. El cambio
    // de efectivo se maneja fuera del registro (el pago registrado es lo
    // que la cuenta consume, no el billete recibido).
    if (montoNum > saldo + 0.005) {
      throw errorCodigo(`El pago ($${montoNum}) excede el saldo pendiente ($${saldo.toFixed(2)})`, 'PAGO_EXCEDE_SALDO');
    }
    // Un abono suelto es su propio cobro (083): se agrupa con cobro_id para
    // poder revertirlo con auditoría, y es una asignación GENÉRICA: desde que
    // existe, lo que queda se cobra como remanente, no por producto.
    const { rows: [pago] } = await client.query(
      `INSERT INTO restaurante_cuenta_pagos (cuenta_id, negocio_id, metodo, monto, propina, cubre, referencia, registrado_por, recibido, cambio, cobro_id, tipo_cobro,
                                             usd, tipo_cambio, pesos_mxn)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'abono',$12,$13,$14)
       RETURNING id, metodo, monto, propina, recibido, cambio, cobro_id, created_at, usd, tipo_cambio, pesos_mxn`,
      [cuentaId, nid, metodo, montoNum, propinaNum, cubre, referencia, usuarioId, recibidoNum, cambioNum, randomUUID(),
       enDolares?.usd ?? null, enDolares?.tipo_cambio ?? null, enDolares?.pesos_mxn ?? null]
    );
    await anotarCobro(client, { nid, cuentaId, cobradoPor, usuarioId: usuarioSesion,
      detalle: { accion: 'pago', cobro_id: pago.cobro_id, metodo, monto: montoNum, propina: propinaNum } });
    await client.query('UPDATE restaurante_cuentas SET updated_at = NOW() WHERE id = $1', [cuentaId]);
    await client.query('COMMIT');
    return { pago, saldoRestante: redondear(saldo - montoNum), cambio: cambioNum, recibido: recibidoNum };
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

// División en partes iguales: helper de SOLO cálculo (el cobro real sigue
// siendo registrarPago por cada parte). Reparte los centavos sobrantes en
// las primeras partes para que la suma cierre exacta.
export function dividirEnPartesIguales(saldo, partes) {
  const n = parseInt(partes, 10);
  if (!Number.isInteger(n) || n < 1 || n > 100) throw errorCodigo('Número de partes inválido', 'PARTES_INVALIDAS');
  const centavos = Math.round(Number(saldo) * 100);
  const basePorParte = Math.floor(centavos / n);
  const sobrantes = centavos - basePorParte * n;
  return Array.from({ length: n }, (_, i) => (basePorParte + (i < sobrantes ? 1 : 0)) / 100);
}

// ─── Descuento de la cuenta (migración 082) ─────────────────────────────────
//
// Un solo descuento por cuenta, sobre el consumo completo, con motivo
// obligatorio y auditoría (quién, cuándo, cuánto y cómo se capturó). La
// autorización es la MISMA del POS (services/descuentos.js): staff hasta el
// 10 % del subtotal, admin sin límite. Se aplica bajo FOR UPDATE, así que
// dos cajas no lo pisan a la vez y el saldo que ve el pago siguiente ya lo
// incluye. Nunca deja el total por debajo de lo ya cobrado: con pagos
// registrados, el descuento que los rebasaría se rechaza.
//
// Clave de supervisor (140): con `supervisor` (un administrador que dio su
// clave) el descuento se autoriza como de administrador -- sin el tope del
// 10 % -- y queda a su nombre. Así la caja trabaja con una sesión de staff y
// el administrador autoriza solo con su clave. Con el candado encendido y
// una precuenta impresa, cualquier descuento pide esa clave.
// Bitácora (175): cada descuento deja su fila 'descuento_aplicado' con el que
// había antes (cambiarlo ya no borra el anterior sin rastro), y con la
// bandera 'restaurante_identificar_cambios' y una precuenta impresa, quien lo
// aplica da su nombre y PIN (`identificado`).
function descuentoDeFila(c) {
  return Number(c?.descuento_monto) > 0 ? {
    tipo: c.descuento_tipo, valor: Number(c.descuento_valor), monto: Number(c.descuento_monto),
    motivo: c.descuento_motivo || null, por: c.descuento_por || null,
  } : null;
}

export async function aplicarDescuentoCuenta(cuentaId, negocioId, { tipo, valor, motivo }, { usuarioId, rol, supervisor = null, identificado = null }) {
  const nid = validarNegocioId(negocioId);
  const t = String(tipo || '').trim();
  if (!['porcentaje', 'importe'].includes(t)) throw errorCodigo('El descuento es por porcentaje o por importe', 'DESCUENTO_INVALIDO');
  const v = redondear(Number(valor));
  if (!Number.isFinite(v) || v <= 0) throw errorCodigo('El descuento debe ser mayor a cero', 'DESCUENTO_INVALIDO');
  if (t === 'porcentaje' && v > 100) throw errorCodigo('El porcentaje no puede pasar de 100', 'DESCUENTO_INVALIDO');
  const { autorizarDescuento, calcularMontoDescuento } = await import('./descuentos.js');

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `SELECT c.id, c.estado, c.descuento_tipo, c.descuento_valor, c.descuento_monto, c.descuento_motivo, c.descuento_por
         FROM restaurante_cuentas c WHERE c.id = $1 AND c.negocio_id = $2 FOR UPDATE`, [cuentaId, nid]);
    if (!rows.length) throw errorCodigo('Cuenta no encontrada', 'CUENTA_NO_ENCONTRADA');
    if (rows[0].estado !== 'abierta') throw errorCodigo('La cuenta no está abierta', 'CUENTA_NO_ABIERTA');
    const antes = descuentoDeFila(rows[0]);
    const { rows: [tot] } = await client.query(`SELECT ${SQL_TOTALES} FROM restaurante_cuentas c WHERE c.id = $1`, [cuentaId]);
    const subtotal = Number(tot.subtotal), pagado = Number(tot.pagado);
    // Descuento CONGELADO (083): con cualquier pago vigente ya no se agrega,
    // cambia ni quita. Lo cobrado se calculó con el descuento que había; para
    // cambiarlo se revierten primero los cobros.
    if (pagado > 0.005) {
      throw errorCodigo(`La cuenta ya tiene pagos por $${pagado.toFixed(2)}: el descuento está congelado. Revierte los cobros para cambiarlo.`, 'DESCUENTO_CONGELADO');
    }
    if (subtotal <= 0) throw errorCodigo('La cuenta no tiene consumo que descontar', 'DESCUENTO_INVALIDO');
    const monto = calcularMontoDescuento({ tipo: t, valor: v, subtotal });
    if (monto <= 0) throw errorCodigo('El descuento debe ser mayor a cero', 'DESCUENTO_INVALIDO');
    const sesion = { usuarioId, rol };
    const detalle = { tipo: t, valor: v, monto, subtotal };
    const quien = await exigirQuienCambia(client, { negocioId: nid, cuentaId, accion: 'descuento', identificado });
    // Una autorización a distancia del descuento vale para ESTE consumo y
    // este motivo: si la cuenta o el motivo cambian, hay que pedirla otra vez.
    const vinculo = `${await firmaDeLaCuenta(client, cuentaId)}|${String(motivo ?? '').trim()}`;
    let autoriza = await exigirSupervisor(client, { negocioId: nid, cuentaId, accion: 'descuento', supervisor, sesion, detalle, vinculo });
    if (!autoriza && supervisor) {
      await registrarBitacora(client, {
        negocioId: nid, cuentaId, tipo: 'autorizacion_supervisor',
        detalle: { accion: 'descuento', ...(supervisor.remota ? { remota: supervisor.remota } : {}), ...detalle },
        solicitadoPor: usuarioId, autorizadoPor: supervisor.id, sesionUsuarioId: usuarioId,
      });
      autoriza = supervisor;
    }
    const autorizacion = autorizarDescuento({ rol: autoriza ? 'admin' : rol, subtotal, descuento: monto, motivo });
    if (!autorizacion.ok) {
      const e = errorCodigo(autorizacion.mensaje, autorizacion.codigo);
      // La pantalla ofrece pedir la clave de un supervisor en vez de rendirse,
      // aquí o a distancia.
      if (autorizacion.codigo === 'DESCUENTO_NO_AUTORIZADO') {
        e.detalle = { requiereSupervisor: true };
        e.solicitud = solicitudRemota(cuentaId, 'descuento', detalle, vinculo, { motivo: autorizacion.motivo || String(motivo ?? '').trim() });
      }
      throw e;
    }
    const total = redondear(subtotal - monto);
    if (total + 0.005 < pagado) {
      throw errorCodigo(
        `Ya hay pagos por $${pagado.toFixed(2)}: con este descuento el total quedaría en $${total.toFixed(2)}, por debajo de lo cobrado`,
        'DESCUENTO_INCOMPATIBLE');
    }
    // `descuento_por` sigue siendo quien lo autorizó; sin supervisor, quien
    // dio su PIN, y si nadie, la sesión (como siempre).
    const por = autoriza?.id || quien?.id || usuarioId;
    await client.query(
      `UPDATE restaurante_cuentas
          SET descuento_tipo = $2, descuento_valor = $3, descuento_monto = $4, descuento_motivo = $5,
              descuento_por = $6, descuento_at = NOW(), updated_at = NOW()
        WHERE id = $1`,
      [cuentaId, t, v, monto, autorizacion.motivo, por]);
    const precuenta = await ultimaPrecuenta(client, cuentaId);
    await registrarBitacora(client, {
      negocioId: nid, cuentaId, tipo: 'descuento_aplicado',
      detalle: { tipo: t, valor: v, monto, subtotal, motivo: autorizacion.motivo,
        ...(antes ? { antes } : {}), ...(precuenta ? { precuenta: precuenta.folio } : {}), identificado: Boolean(quien) },
      solicitadoPor: quien?.id || usuarioId, autorizadoPor: autoriza?.id || null, sesionUsuarioId: usuarioId,
    });
    await client.query('COMMIT');
    return {
      descuento: { tipo: t, valor: v, monto, motivo: autorizacion.motivo, por,
        ...(autoriza?.nombre ? { autorizoNombre: autoriza.nombre } : {}) },
      subtotal, total, pagado, saldo: redondear(total - pagado),
    };
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

// Quitar el descuento deja la cuenta como estaba: el total vuelve al
// consumo completo. Solo sobre cuentas abiertas; con pagos registrados el
// saldo simplemente sube, nunca queda negativo. Si había descuento, deja en
// la bitácora cuál era y quién lo quitó (175). Quitarlo SUBE la cuenta: no
// pide a nadie que se identifique.
export async function quitarDescuentoCuenta(cuentaId, negocioId, { usuarioId = null } = {}) {
  const nid = validarNegocioId(negocioId);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: [cta] } = await client.query(
      `SELECT c.id, c.estado, c.descuento_tipo, c.descuento_valor, c.descuento_monto, c.descuento_motivo, c.descuento_por
         FROM restaurante_cuentas c WHERE c.id = $1 AND c.negocio_id = $2 FOR UPDATE`, [cuentaId, nid]);
    if (!cta || cta.estado !== 'abierta') throw errorCodigo('Cuenta no encontrada o no abierta', 'CUENTA_NO_ABIERTA');
    const { rows: pagos } = await client.query(
      `SELECT 1 FROM restaurante_cuenta_pagos p WHERE p.cuenta_id = $1 AND p.revertido_at IS NULL LIMIT 1`, [cuentaId]);
    if (pagos.length) throw errorCodigo('La cuenta ya tiene pagos: el descuento está congelado. Revierte los cobros para cambiarlo.', 'DESCUENTO_CONGELADO');
    const antes = descuentoDeFila(cta);
    await client.query(
      `UPDATE restaurante_cuentas
          SET descuento_tipo = NULL, descuento_valor = NULL, descuento_monto = 0, descuento_motivo = NULL,
              descuento_por = NULL, descuento_at = NULL, updated_at = NOW()
        WHERE id = $1`, [cuentaId]);
    if (antes) {
      const precuenta = await ultimaPrecuenta(client, cuentaId);
      await registrarBitacora(client, {
        negocioId: nid, cuentaId, tipo: 'descuento_quitado',
        detalle: { antes, ...(precuenta ? { precuenta: precuenta.folio } : {}) },
        solicitadoPor: usuarioId, sesionUsuarioId: usuarioId,
      });
    }
    await client.query('COMMIT');
    return { ok: true };
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

// ─── Ticket de cuenta pagada ────────────────────────────────────────────────
//
// El snapshot que se imprime al cerrar y en cada reimpresión: dice PAGADO,
// folio de la venta, productos, subtotal, descuento (con motivo), propina,
// total, pagos por método, efectivo recibido y cambio. Es una función pura
// sobre la cuenta ya leída: quien la imprime (Edge o navegador) recibe
// exactamente lo mismo.
export function construirTicketCuenta(cuenta, {
  negocio = null,
  reimpresion = false,
  numero = null,
  autofacturaUrl = null,
  autofacturaQr = null,
} = {}) {
  // Un pago en dólares (126) sale con su detalle en el renglón del método
  // («Dólares USD 5 + $100.00 a $17.00»), que es lo que el Edge instalado ya
  // imprime. Para que también imprima el cambio, lo que entregó el cliente
  // cuenta como recibido a su equivalente en pesos.
  const pagos = (cuenta.pagos || []).map(p => {
    const usd = p.metodo === FORMA_DOLARES && p.usd != null ? pagoEnDolaresDeFila(p) : null;
    return {
      metodo: usd ? etiquetaPagoMesaEnDolares(usd) : p.metodo,
      monto: Number(p.monto) || 0,
      propina: Number(p.propina) || 0,
      recibido: usd ? redondear(usd.usd * usd.tipo_cambio + (usd.pesos_mxn || 0))
        : (p.recibido == null ? null : Number(p.recibido)),
      cambio: p.cambio == null ? null : Number(p.cambio),
      ...(usd ? { dolares: usd } : {}),
    };
  });
  const efectivoRecibido = redondear(pagos.reduce((s, p) => s + (p.recibido || 0), 0));
  const cambio = redondear(pagos.reduce((s, p) => s + (p.cambio || 0), 0));
  const descuento = cuenta.descuento && Number(cuenta.descuento.monto) > 0 ? cuenta.descuento : null;
  return {
    ticketPagado: true,
    leyenda: 'PAGADO',
    negocio: negocio || null,
    mesa: cuenta.mesa,
    personas: cuenta.personas,
    mesero: cuenta.mesero?.nombre || null,
    folio: cuenta.ventaFolio || null,
    fecha: cuenta.cerradaAt || null,
    items: (cuenta.items || []).filter(i => i.estado !== 'cancelado').map(i => ({
      producto: i.producto,
      cantidad: i.cantidad,
      precioUnitario: Number(i.precio_unitario),
      modificadores: Array.isArray(i.modificadores) ? i.modificadores : [],
      notas: i.notas || null,
    })),
    subtotal: redondear(cuenta.subtotal),
    descuento: descuento ? descuento.monto : 0,
    descuentoMotivo: descuento ? descuento.motivo : null,
    descuentoTipo: descuento ? descuento.tipo : null,
    descuentoValor: descuento ? descuento.valor : null,
    // `promocion` es el rótulo que el renderer del Edge ya sabía imprimir
    // junto al descuento; llevar ahí el motivo hace que un Edge anterior a
    // esta versión también lo muestre.
    promocion: descuento ? descuento.motivo : null,
    propina: redondear(cuenta.propinas),
    total: redondear(cuenta.total),
    pagado: redondear(cuenta.pagado),
    pagos,
    efectivoRecibido: efectivoRecibido > 0 ? efectivoRecibido : null,
    cambio: cambio > 0 ? cambio : null,
    // La matriz ya calculada viaja en el snapshot para que tanto Edge como
    // el fallback del navegador impriman el mismo QR sin consultar la red.
    autofacturaUrl: autofacturaUrl || null,
    autofacturaQr: autofacturaQr || null,
    reimpresion: reimpresion === true,
    reimpresionNumero: numero,
  };
}

// Reimprimir el ticket es una intención nueva cada vez: se numera para que
// cada reimpresión tenga su propia clave de idempotencia en Edge y quede
// contada. Solo cuentas cerradas con venta contabilizada; nunca vuelve a
// cerrar, cobrar ni registrar nada más.
export async function registrarImpresionTicket(cuentaId, negocioId) {
  const nid = validarNegocioId(negocioId);
  const { rows } = await pool.query(
    `UPDATE restaurante_cuentas SET ticket_impresiones = ticket_impresiones + 1
      WHERE id = $1 AND negocio_id = $2 AND estado = 'cerrada' AND venta_folio IS NOT NULL
      RETURNING ticket_impresiones, venta_folio`, [cuentaId, nid]);
  if (!rows.length) throw errorCodigo('La cuenta no tiene un ticket pagado que reimprimir', 'TICKET_NO_DISPONIBLE');
  return { numero: Number(rows[0].ticket_impresiones), ventaFolio: rows[0].venta_folio };
}

// ─── División por consumo real (migración 083) ──────────────────────────────
//
// La cuenta sigue siendo UNA cuenta con UNA venta al cierre. Lo que cambia es
// cómo se cobra por partes: cada cobro (una persona) puede cubrir renglones
// reales de la cuenta -- completos, por unidades o por fracción de un
// renglón compartido -- y eso queda en restaurante_cuenta_porciones, nunca
// en texto. Reglas:
//   · el importe de la selección lo calcula el servidor en centavos con el
//     descuento prorrateado (divisionConsumo.js); los pagos que la cubren
//     deben sumar exactamente eso (MONTO_NO_COINCIDE): jamás se acepta un
//     total del navegador;
//   · bajo FOR UPDATE de la cuenta se releen las porciones vigentes: si otra
//     caja ya cobró lo que se pide, CONSUMO_YA_PAGADO con el detalle para
//     refrescar la pantalla. Un doble clic es el mismo caso;
//   · un pago suelto (abono) o una parte igual son asignaciones GENÉRICAS:
//     desde que existe una, la selección por producto queda cerrada
//     (REMANENTE_DIVIDIDO). Al revés sí: cobrar productos y luego dividir el
//     remanente en partes iguales;
//   · con cualquier pago vigente el descuento queda congelado y un renglón
//     con porción cobrada es inmutable; para cambiarlos se revierte el cobro
//     (revertirCobro: nunca borra, deja quién, cuándo y por qué).
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function metodosHabilitados(nid) {
  const { rows } = await pool.query(`SELECT tipo FROM metodos_pago WHERE negocio_id = $1 AND habilitado = true`, [nid]);
  return new Set(rows.map(r => r.tipo));
}

// Normaliza y valida las líneas de pago de un cobro con las MISMAS reglas de
// registrarPago (abono > 0, propina ≥ 0, efectivo recibido solo con efectivo
// y cubriendo abono más propina). Todo en centavos enteros. Una línea en
// dólares (126) se valida con `dolares` (configDolares), no con metodos_pago.
function normalizarPagos(lineas, metodos, dolares = null) {
  const lista = Array.isArray(lineas) ? lineas : [];
  if (!lista.length) throw errorCodigo('Indica al menos un pago', 'MONTO_INVALIDO');
  return lista.map(p => {
    const metodo = String(p?.metodo || '');
    if (metodo !== FORMA_DOLARES && !metodos.has(metodo)) throw errorCodigo(`Método de pago no habilitado: ${metodo || '(vacío)'}`, 'METODO_NO_HABILITADO');
    const monto = aCentavos(p?.monto);
    const propina = p?.propina === undefined || p?.propina === null || p?.propina === '' ? 0 : aCentavos(p.propina);
    if (!Number.isFinite(monto) || monto <= 0) throw errorCodigo('El monto debe ser mayor a cero', 'MONTO_INVALIDO');
    if (!Number.isFinite(propina) || propina < 0) throw errorCodigo('La propina no puede ser negativa', 'MONTO_INVALIDO');
    let recibido = null, cambio = null;
    if (p?.recibido !== null && p?.recibido !== undefined && p?.recibido !== '') {
      recibido = aCentavos(p.recibido);
      if (!Number.isFinite(recibido) || recibido < 0) throw errorCodigo('El efectivo recibido no es válido', 'MONTO_INVALIDO');
      if (metodo !== 'efectivo') throw errorCodigo('El efectivo recibido solo aplica a pagos en efectivo', 'MONTO_INVALIDO');
      if (recibido < monto + propina) {
        throw errorCodigo(
          `El efectivo recibido ($${aPesos(recibido).toFixed(2)}) no cubre el abono ($${aPesos(monto).toFixed(2)})${propina > 0 ? ` más la propina ($${aPesos(propina).toFixed(2)})` : ''}`,
          'EFECTIVO_INSUFICIENTE');
      }
      cambio = recibido - monto - propina;
    }
    let enDolares = null;
    if (metodo === FORMA_DOLARES) {
      enDolares = pagoDeMesaEnDolares({
        monto: aPesos(monto), propina: aPesos(propina), usd: p?.usd, pesos: p?.pesos, tipoCambioVisto: p?.tipo_cambio_visto,
      }, dolares);
      cambio = aCentavos(enDolares.cambio);
    }
    return {
      metodo, monto, propina, recibido, cambio,
      ...(enDolares ? { usd: enDolares.usd, tipo_cambio: enDolares.tipo_cambio, pesos_mxn: enDolares.pesos_mxn } : {}),
      cubre: p?.cubre ? String(p.cubre).slice(0, 200) : null,
      referencia: p?.referencia ? String(p.referencia).slice(0, 200) : null,
    };
  });
}

// Los métodos con que se puede cobrar una mesa: los de metodos_pago y, si el
// negocio los acepta, dólares (con su configuración para validarlos).
async function metodosDeCobro(nid) {
  const [metodos, dolares] = await Promise.all([metodosHabilitados(nid), configDolares(nid)]);
  return { metodos, dolares };
}

async function insertarPagosDeCobro(client, { cuentaId, nid, cobroId, tipo, pagos, usuarioId, cubreDefault = null }) {
  const filas = [];
  for (const p of pagos) {
    const { rows: [fila] } = await client.query(
      `INSERT INTO restaurante_cuenta_pagos (cuenta_id, negocio_id, metodo, monto, propina, cubre, referencia, registrado_por, recibido, cambio, cobro_id, tipo_cobro,
                                             usd, tipo_cambio, pesos_mxn)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
       RETURNING id, metodo, monto, propina, recibido, cambio, cubre, cobro_id, tipo_cobro, created_at, usd, tipo_cambio, pesos_mxn`,
      [cuentaId, nid, p.metodo, aPesos(p.monto), aPesos(p.propina), p.cubre || cubreDefault, p.referencia, usuarioId,
       p.recibido == null ? null : aPesos(p.recibido), p.cambio == null ? null : aPesos(p.cambio), cobroId, tipo,
       p.usd ?? null, p.tipo_cambio ?? null, p.pesos_mxn ?? null]);
    filas.push({ ...fila, monto: Number(fila.monto), propina: Number(fila.propina), recibido: fila.recibido == null ? null : Number(fila.recibido), cambio: fila.cambio == null ? null : Number(fila.cambio),
      ...pagoEnDolaresDeFila(fila) });
  }
  return filas;
}

// Los campos de dólares de un renglón leído de la base (126), como números,
// solo si el pago fue en dólares.
function pagoEnDolaresDeFila(p) {
  if (p?.metodo !== FORMA_DOLARES || p.usd == null) return {};
  return {
    usd: Number(p.usd), tipo_cambio: Number(p.tipo_cambio),
    pesos_mxn: p.pesos_mxn == null ? null : Number(p.pesos_mxn),
  };
}

// Lee (con el pool o dentro de la transacción) todo lo que la división
// necesita: renglones vivos con su neto prorrateado y sus porciones
// vigentes, pagos vigentes y el modo de la cuenta.
async function leerDivision(q, cuentaId, cta) {
  const { rows: items } = await q.query(
    `SELECT id, producto, cantidad, precio_unitario, modificadores, notas, estado, comanda_num, created_at, persona
       FROM restaurante_cuenta_items WHERE cuenta_id = $1 AND estado != 'cancelado' ORDER BY created_at, id`, [cuentaId]);
  const { rows: porciones } = await q.query(
    `SELECT id, item_id, cobro_id, numerador, denominador, importe_centavos, registrado_por, created_at
       FROM restaurante_cuenta_porciones WHERE cuenta_id = $1 AND revertido_at IS NULL ORDER BY created_at, id`, [cuentaId]);
  const { rows: pagos } = await q.query(
    `SELECT p.id, p.metodo, p.monto, p.propina, p.recibido, p.cambio, p.cubre, p.cobro_id, p.tipo_cobro, p.registrado_por, p.created_at,
            p.usd, p.tipo_cambio, p.pesos_mxn,
            u.nombre AS registrado_por_nombre
       FROM restaurante_cuenta_pagos p JOIN usuarios u ON u.id = p.registrado_por
      WHERE p.cuenta_id = $1 AND p.revertido_at IS NULL ORDER BY p.created_at, p.id`, [cuentaId]);
  const descuentoCentavos = aCentavos(cta.descuento_monto || 0) || 0;
  const netos = netosDeRenglones(
    items.map(i => ({ id: i.id, brutoCentavos: aCentavos(Number(i.cantidad) * Number(i.precio_unitario)) })), descuentoCentavos);
  const netoPorId = new Map(netos.map(n => [n.id, n]));
  const porItem = new Map();
  for (const p of porciones) { if (!porItem.has(p.item_id)) porItem.set(p.item_id, []); porItem.get(p.item_id).push(p); }
  const renglones = items.map(i => {
    const n = netoPorId.get(i.id);
    const propias = porItem.get(i.id) || [];
    let cobrada = CERO, cobradoCentavos = 0;
    for (const p of propias) { cobrada = sumar(cobrada, fraccion(p.numerador, p.denominador)); cobradoCentavos += p.importe_centavos; }
    if (comparar(cobrada, UNO) > 0) cobrada = UNO;   // defensa: nunca más de un renglón
    const pendiente = restar(UNO, cobrada);
    return {
      id: i.id, producto: i.producto, cantidad: i.cantidad, precioUnitario: Number(i.precio_unitario),
      modificadores: Array.isArray(i.modificadores) ? i.modificadores : [], notas: i.notas, estadoItem: i.estado, comandaNum: i.comanda_num,
      persona: i.persona || null,
      brutoCentavos: n.brutoCentavos, descuentoCentavos: n.descuentoCentavos, netoCentavos: n.netoCentavos,
      cobradoCentavos, pendienteCentavos: Math.max(0, n.netoCentavos - cobradoCentavos),
      fraccionCobrada: cobrada, fraccionPendiente: pendiente,
      estado: esCero(cobrada) ? 'pendiente' : (esCero(pendiente) ? 'pagado' : 'parcial'),
      porciones: propias.map(p => ({ cobroId: p.cobro_id, numerador: p.numerador, denominador: p.denominador, importeCentavos: p.importe_centavos })),
    };
  });
  const genericos = pagos.filter(p => p.tipo_cobro !== 'consumo');
  const remanente = cta.division_remanente || null;
  const consumoBloqueado = Boolean(remanente) || genericos.length > 0;
  const motivoBloqueo = !consumoBloqueado ? null
    : (remanente ? `El remanente ya se dividió en ${remanente.partes} partes iguales: ya no se eligen productos`
      : 'Ya hay un pago suelto sobre la cuenta: lo que queda se cobra como remanente, no por producto');
  return { renglones, porciones, pagos, genericos, remanente, consumoBloqueado, motivoBloqueo, descuentoCentavos };
}

function resumenCobros(div) {
  const porCobro = new Map();
  for (const p of div.pagos) {
    const k = p.cobro_id || `pago:${p.id}`;
    if (!porCobro.has(k)) {
      porCobro.set(k, { cobroId: p.cobro_id, tipo: p.tipo_cobro, pagos: [], porciones: [], total: 0, propina: 0, at: p.created_at, registradoPor: p.registrado_por_nombre });
    }
    const c = porCobro.get(k);
    c.pagos.push({
      id: p.id, metodo: p.metodo, monto: Number(p.monto), propina: Number(p.propina) || 0,
      recibido: p.recibido == null ? null : Number(p.recibido), cambio: p.cambio == null ? null : Number(p.cambio), cubre: p.cubre,
      ...pagoEnDolaresDeFila(p),
    });
    c.total = redondear(c.total + Number(p.monto));
    c.propina = redondear(c.propina + (Number(p.propina) || 0));
  }
  const nombre = new Map(div.renglones.map(r => [r.id, r.producto]));
  for (const p of div.porciones) {
    const c = porCobro.get(p.cobro_id);
    if (c) c.porciones.push({ itemId: p.item_id, producto: nombre.get(p.item_id) || null, fraccion: textoFraccion(fraccion(p.numerador, p.denominador)), importe: aPesos(p.importe_centavos) });
  }
  return [...porCobro.values()];
}

// Estado completo de la división para la pantalla: renglones con lo cobrado
// y lo pendiente (fracción y centavos), cobros vigentes, si la selección por
// producto está abierta o bloqueada, y las partes iguales del remanente.
export async function estadoDivision(cuentaId, negocioId, { partes = null } = {}) {
  const nid = validarNegocioId(negocioId);
  const cuenta = await obtenerCuenta(cuentaId, nid);
  if (!cuenta) throw errorCodigo('Cuenta no encontrada', 'CUENTA_NO_ENCONTRADA');
  const { rows: [cta] } = await pool.query(`SELECT descuento_monto, division_remanente FROM restaurante_cuentas WHERE id = $1`, [cuentaId]);
  const div = await leerDivision(pool, cuentaId, cta);
  const saldoCentavos = Math.max(0, aCentavos(cuenta.total) - aCentavos(cuenta.pagado));
  const N = div.remanente ? Number(div.remanente.partes) : (parseInt(partes, 10) || cuenta.personas || 1);
  const pagadas = new Set(div.pagos.filter(p => p.tipo_cobro === 'parte').map(p => p.cobro_id)).size;
  const restantes = Math.max(0, N - pagadas);
  const montos = (restantes > 0 && saldoCentavos > 0) ? partesIgualesCentavos(saldoCentavos, restantes).map(aPesos) : [];
  return {
    cuentaId, estado: cuenta.estado, subtotal: cuenta.subtotal, descuento: cuenta.descuento, total: cuenta.total,
    pagado: cuenta.pagado, propinas: cuenta.propinas, saldo: aPesos(saldoCentavos),
    modo: div.consumoBloqueado ? 'generico' : 'consumo',
    consumoBloqueado: div.consumoBloqueado, motivoBloqueo: div.motivoBloqueo, remanente: div.remanente,
    renglones: div.renglones.map(r => ({
      id: r.id, producto: r.producto, cantidad: r.cantidad, precioUnitario: r.precioUnitario, modificadores: r.modificadores, notas: r.notas,
      estadoItem: r.estadoItem, comandaNum: r.comandaNum, persona: r.persona,
      bruto: aPesos(r.brutoCentavos), descuento: aPesos(r.descuentoCentavos), neto: aPesos(r.netoCentavos),
      cobrado: aPesos(r.cobradoCentavos), pendiente: aPesos(r.pendienteCentavos),
      brutoCentavos: r.brutoCentavos, netoCentavos: r.netoCentavos, cobradoCentavos: r.cobradoCentavos, pendienteCentavos: r.pendienteCentavos,
      fraccionCobrada: textoFraccion(r.fraccionCobrada), fraccionPendiente: textoFraccion(r.fraccionPendiente),
      pendienteNum: r.fraccionPendiente.num, pendienteDen: r.fraccionPendiente.den,
      estado: r.estado, porciones: r.porciones,
    })),
    cobros: resumenCobros(div),
    partesIguales: { partes: N, pagadas, restantes, montos, fijas: Boolean(div.remanente) },
  };
}

// Cobrar una selección de consumo (o 'resto': todo lo pendiente) para UNA
// persona, con uno o varios pagos que suman exactamente el importe que el
// servidor calcula. `cobroId` opcional (uuid del cliente) hace el reintento
// idempotente: el mismo cobro no se registra dos veces.
export async function cobrarConsumo(cuentaId, negocioId, { seleccion, pagos, cobroId = null, nota = null } = {}, usuarioSesion, { cobradoPor = null } = {}) {
  const nid = validarNegocioId(negocioId);
  const usuarioId = cobradoPor?.id || usuarioSesion;
  if (cobroId !== null && cobroId !== undefined && !UUID_RE.test(String(cobroId))) throw errorCodigo('cobroId inválido', 'COBRO_INVALIDO');
  const cobro = cobroId ? String(cobroId).toLowerCase() : randomUUID();
  const { metodos, dolares } = await metodosDeCobro(nid);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `SELECT id, estado, descuento_monto, division_remanente FROM restaurante_cuentas WHERE id = $1 AND negocio_id = $2 FOR UPDATE`, [cuentaId, nid]);
    if (!rows.length) throw errorCodigo('Cuenta no encontrada', 'CUENTA_NO_ENCONTRADA');
    const cta = rows[0];
    if (cta.estado !== 'abierta') throw errorCodigo('La cuenta no está abierta', 'CUENTA_NO_ABIERTA');
    const { rows: previos } = await client.query(`SELECT 1 FROM restaurante_cuenta_pagos WHERE cuenta_id = $1 AND cobro_id = $2 LIMIT 1`, [cuentaId, cobro]);
    if (previos.length) {
      const div = await leerDivision(client, cuentaId, cta);
      await client.query('COMMIT');
      const existente = resumenCobros(div).find(c => c.cobroId === cobro) || null;
      return { cobroId: cobro, repetido: true, importe: existente?.total ?? null, pagos: existente?.pagos || [], porciones: existente?.porciones || [], cambio: null, saldoRestante: null };
    }
    const div = await leerDivision(client, cuentaId, cta);
    if (div.consumoBloqueado) throw errorCodigo(div.motivoBloqueo, 'REMANENTE_DIVIDIDO');
    const porId = new Map(div.renglones.map(r => [r.id, r]));

    // La selección: 'resto' = todo lo pendiente; o {itemId, numerador, denominador} | {itemId, cantidad}.
    const pedidas = new Map();
    if (seleccion === 'resto') {
      for (const r of div.renglones) if (!esCero(r.fraccionPendiente)) pedidas.set(r.id, r.fraccionPendiente);
    } else {
      for (const s of (Array.isArray(seleccion) ? seleccion : [])) {
        const r = porId.get(String(s?.itemId || ''));
        if (!r) throw errorCodigo('Un producto de la selección no está en la cuenta', 'ITEM_INVALIDO');
        let f;
        if (s.cantidad !== undefined && s.cantidad !== null) {
          const n = Number(s.cantidad);
          if (!Number.isInteger(n) || n < 1 || n > r.cantidad) throw errorCodigo(`Cantidad inválida para ${r.producto}`, 'FRACCION_INVALIDA');
          f = fraccion(n, r.cantidad);
        } else {
          f = fraccion(s.numerador, s.denominador);
        }
        if (esCero(f)) continue;
        pedidas.set(r.id, pedidas.has(r.id) ? sumar(pedidas.get(r.id), f) : f);
      }
    }
    if (!pedidas.size) throw errorCodigo('La selección está vacía', 'SELECCION_VACIA');

    // Disponibilidad e importes, releídos bajo el lock: lo que otra caja ya
    // cobró no se vuelve a cobrar.
    const elegidas = [];
    let importe = 0;
    for (const [id, f] of pedidas) {
      const r = porId.get(id);
      if (comparar(f, r.fraccionPendiente) > 0) {
        const e = errorCodigo(
          `${r.producto}: ya se cobró ${textoFraccion(r.fraccionCobrada)} y solo queda ${textoFraccion(r.fraccionPendiente)}`, 'CONSUMO_YA_PAGADO');
        e.detalle = { itemId: r.id, producto: r.producto, solicitado: textoFraccion(f), pendiente: textoFraccion(r.fraccionPendiente), pendienteCentavos: r.pendienteCentavos };
        throw e;
      }
      const centavos = importeDePorcion({ netoCentavos: r.netoCentavos, cobradoCentavos: r.cobradoCentavos, pendiente: r.fraccionPendiente, fraccion: f });
      elegidas.push({ renglon: r, fraccion: f, centavos });
      importe += centavos;
    }
    if (importe <= 0) throw errorCodigo('La selección no tiene importe que cobrar', 'SELECCION_VACIA');

    // Los pagos cubren EXACTAMENTE la selección: el total lo dice el servidor.
    const lineas = normalizarPagos(pagos, metodos, dolares);
    const suma = lineas.reduce((s, p) => s + p.monto, 0);
    if (suma !== importe) {
      const e = errorCodigo(`Los pagos suman $${aPesos(suma).toFixed(2)} y la selección vale $${aPesos(importe).toFixed(2)}`, 'MONTO_NO_COINCIDE');
      e.detalle = { importeEsperado: aPesos(importe), pagos: aPesos(suma) };
      throw e;
    }

    for (const el of elegidas) {
      await client.query(
        `INSERT INTO restaurante_cuenta_porciones (cuenta_id, negocio_id, item_id, cobro_id, numerador, denominador, importe_centavos, registrado_por)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [cuentaId, nid, el.renglon.id, cobro, el.fraccion.num, el.fraccion.den, el.centavos, usuarioId]);
    }
    const filas = await insertarPagosDeCobro(client, {
      cuentaId, nid, cobroId: cobro, tipo: 'consumo', pagos: lineas, usuarioId,
      cubreDefault: nota ? String(nota).slice(0, 200) : elegidas.map(el => `${textoFraccion(el.fraccion)} ${el.renglon.producto}`).join(', ').slice(0, 200),
    });
    await anotarCobro(client, { nid, cuentaId, cobradoPor, usuarioId: usuarioSesion,
      detalle: { accion: 'cobro_consumo', cobro_id: cobro, importe: aPesos(importe), metodos: lineas.map(l => l.metodo) } });
    await client.query('UPDATE restaurante_cuentas SET updated_at = NOW() WHERE id = $1', [cuentaId]);
    const { rows: [tot] } = await client.query(`SELECT ${SQL_TOTALES} FROM restaurante_cuentas c WHERE c.id = $1`, [cuentaId]);
    await client.query('COMMIT');
    const conCambio = lineas.some(p => p.cambio != null);
    return {
      cobroId: cobro, repetido: false, importe: aPesos(importe),
      porciones: elegidas.map(el => ({ itemId: el.renglon.id, producto: el.renglon.producto, fraccion: textoFraccion(el.fraccion), importe: aPesos(el.centavos) })),
      pagos: filas,
      cambio: conCambio ? aPesos(lineas.reduce((s, p) => s + (p.cambio || 0), 0)) : null,
      saldoRestante: redondear(Number(tot.total) - Number(tot.pagado)),
    };
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

// Cobrar UNA parte igual del remanente. La primera parte formaliza la
// división (division_remanente): desde entonces N queda fijo y la selección
// por producto se cierra. Las partes que faltan se recalculan sobre el saldo
// pendiente; los pagos deben sumar exactamente una de ellas.
export async function cobrarParteIgual(cuentaId, negocioId, { partes, pagos, cobroId = null } = {}, usuarioSesion, { cobradoPor = null } = {}) {
  const nid = validarNegocioId(negocioId);
  const usuarioId = cobradoPor?.id || usuarioSesion;
  if (cobroId !== null && cobroId !== undefined && !UUID_RE.test(String(cobroId))) throw errorCodigo('cobroId inválido', 'COBRO_INVALIDO');
  const cobro = cobroId ? String(cobroId).toLowerCase() : randomUUID();
  const { metodos, dolares } = await metodosDeCobro(nid);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `SELECT id, estado, descuento_monto, division_remanente FROM restaurante_cuentas WHERE id = $1 AND negocio_id = $2 FOR UPDATE`, [cuentaId, nid]);
    if (!rows.length) throw errorCodigo('Cuenta no encontrada', 'CUENTA_NO_ENCONTRADA');
    const cta = rows[0];
    if (cta.estado !== 'abierta') throw errorCodigo('La cuenta no está abierta', 'CUENTA_NO_ABIERTA');
    const { rows: previos } = await client.query(`SELECT 1 FROM restaurante_cuenta_pagos WHERE cuenta_id = $1 AND cobro_id = $2 LIMIT 1`, [cuentaId, cobro]);
    if (previos.length) {
      const div = await leerDivision(client, cuentaId, cta);
      await client.query('COMMIT');
      const existente = resumenCobros(div).find(c => c.cobroId === cobro) || null;
      return { cobroId: cobro, repetido: true, monto: existente?.total ?? null, pagos: existente?.pagos || [], cambio: null, saldoRestante: null };
    }
    const div = await leerDivision(client, cuentaId, cta);
    let N;
    if (div.remanente) {
      N = Number(div.remanente.partes);
      if (partes !== undefined && partes !== null && parseInt(partes, 10) !== N) {
        throw errorCodigo(`El remanente ya se dividió en ${N} partes: no se cambia a medias`, 'PARTES_YA_FIJADAS');
      }
    } else {
      N = parseInt(partes, 10);
      if (!Number.isInteger(N) || N < 1 || N > 100) throw errorCodigo('Número de partes inválido', 'PARTES_INVALIDAS');
    }
    const { rows: [tot] } = await client.query(`SELECT ${SQL_TOTALES} FROM restaurante_cuentas c WHERE c.id = $1`, [cuentaId]);
    const saldoCentavos = aCentavos(tot.total) - aCentavos(tot.pagado);
    if (saldoCentavos <= 0) throw errorCodigo('La cuenta no tiene saldo pendiente', 'NADA_QUE_COBRAR');
    const pagadas = new Set(div.pagos.filter(p => p.tipo_cobro === 'parte').map(p => p.cobro_id)).size;
    const restantes = N - pagadas;
    if (restantes <= 0) throw errorCodigo(`Las ${N} partes ya están cobradas`, 'PARTES_AGOTADAS');
    const montos = partesIgualesCentavos(saldoCentavos, restantes);
    const lineas = normalizarPagos(pagos, metodos, dolares);
    const suma = lineas.reduce((s, p) => s + p.monto, 0);
    if (!montos.includes(suma)) {
      const e = errorCodigo(`La parte vale $${aPesos(montos[0]).toFixed(2)} y los pagos suman $${aPesos(suma).toFixed(2)}`, 'MONTO_NO_COINCIDE');
      e.detalle = { partes: montos.map(aPesos), pagos: aPesos(suma) };
      throw e;
    }
    if (!div.remanente) {
      await client.query(`UPDATE restaurante_cuentas SET division_remanente = $2::jsonb WHERE id = $1`,
        [cuentaId, JSON.stringify({ partes: N, iniciado_at: new Date().toISOString(), iniciado_por: usuarioId, saldo_centavos: saldoCentavos })]);
    }
    const filas = await insertarPagosDeCobro(client, {
      cuentaId, nid, cobroId: cobro, tipo: 'parte', pagos: lineas, usuarioId, cubreDefault: `Parte ${pagadas + 1} de ${N}`,
    });
    await anotarCobro(client, { nid, cuentaId, cobradoPor, usuarioId: usuarioSesion,
      detalle: { accion: 'cobro_parte', cobro_id: cobro, parte: pagadas + 1, partes: N, importe: aPesos(suma), metodos: lineas.map(l => l.metodo) } });
    await client.query('UPDATE restaurante_cuentas SET updated_at = NOW() WHERE id = $1', [cuentaId]);
    const { rows: [tot2] } = await client.query(`SELECT ${SQL_TOTALES} FROM restaurante_cuentas c WHERE c.id = $1`, [cuentaId]);
    await client.query('COMMIT');
    const conCambio = lineas.some(p => p.cambio != null);
    return {
      cobroId: cobro, repetido: false, partes: N, parte: pagadas + 1, restantes: restantes - 1, monto: aPesos(suma), pagos: filas,
      cambio: conCambio ? aPesos(lineas.reduce((s, p) => s + (p.cambio || 0), 0)) : null,
      saldoRestante: redondear(Number(tot2.total) - Number(tot2.pagado)),
    };
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

// Reverso de un cobro (admin, motivo obligatorio): marca sus pagos y sus
// porciones como revertidos con quién, cuándo y por qué. Nunca borra. Las
// porciones vuelven a estar disponibles para cobrarse; si ya no queda ninguna
// parte igual vigente, la división del remanente se libera. Una cuenta con
// venta contabilizada exige antes el reverso de la venta.
// Con la bandera de la 175 y una precuenta impresa, quien revierte da su
// nombre y PIN (`identificado`) y el reverso queda a su nombre.
export async function revertirCobro(cuentaId, negocioId, cobroId, { usuarioId, motivo, identificado = null } = {}) {
  const nid = validarNegocioId(negocioId);
  if (!UUID_RE.test(String(cobroId || ''))) throw errorCodigo('cobroId inválido', 'COBRO_INVALIDO');
  const texto = String(motivo || '').trim();
  if (!texto) throw errorCodigo('El motivo del reverso es obligatorio', 'MOTIVO_REQUERIDO');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `SELECT id, estado, venta_folio FROM restaurante_cuentas WHERE id = $1 AND negocio_id = $2 FOR UPDATE`, [cuentaId, nid]);
    if (!rows.length) throw errorCodigo('Cuenta no encontrada', 'CUENTA_NO_ENCONTRADA');
    if (rows[0].estado !== 'abierta') {
      if (rows[0].venta_folio) throw errorCodigo('La cuenta tiene una venta contabilizada: revierte la venta antes que el cobro', 'VENTA_CONTABILIZADA');
      throw errorCodigo('La cuenta no está abierta', 'CUENTA_NO_ABIERTA');
    }
    const { rows: existe } = await client.query(
      `SELECT 1 FROM restaurante_cuenta_pagos WHERE cuenta_id = $1 AND cobro_id = $2 AND revertido_at IS NULL LIMIT 1`, [cuentaId, cobroId]);
    if (!existe.length) throw errorCodigo('Cobro no encontrado o ya revertido', 'COBRO_NO_ENCONTRADO');
    const quien = await exigirQuienCambia(client, { negocioId: nid, cuentaId, accion: 'revertir_cobro', identificado });
    const revierte = quien?.id || usuarioId;
    const { rows: pagos } = await client.query(
      `UPDATE restaurante_cuenta_pagos SET revertido_at = NOW(), revertido_por = $3, motivo_reverso = $4
        WHERE cuenta_id = $1 AND cobro_id = $2 AND revertido_at IS NULL RETURNING id, monto, tipo_cobro`,
      [cuentaId, cobroId, revierte, texto]);
    if (!pagos.length) throw errorCodigo('Cobro no encontrado o ya revertido', 'COBRO_NO_ENCONTRADO');
    const { rows: porciones } = await client.query(
      `UPDATE restaurante_cuenta_porciones SET revertido_at = NOW(), revertido_por = $3, motivo_reverso = $4
        WHERE cuenta_id = $1 AND cobro_id = $2 AND revertido_at IS NULL RETURNING id, item_id`,
      [cuentaId, cobroId, revierte, texto]);
    await anotarCambioIdentificado(client, {
      negocioId: nid, cuentaId, quien, sesionUsuarioId: usuarioId, accion: 'revertir_cobro', ref: String(cobroId).toLowerCase(),
      detalle: { monto: redondear(pagos.reduce((s, p) => s + Number(p.monto), 0)), motivo: texto },
    });
    const { rows: [quedan] } = await client.query(
      `SELECT count(*)::int AS n FROM restaurante_cuenta_pagos WHERE cuenta_id = $1 AND tipo_cobro = 'parte' AND revertido_at IS NULL`, [cuentaId]);
    if (quedan.n === 0) await client.query(`UPDATE restaurante_cuentas SET division_remanente = NULL WHERE id = $1`, [cuentaId]);
    await client.query('UPDATE restaurante_cuentas SET updated_at = NOW() WHERE id = $1', [cuentaId]);
    await client.query('COMMIT');
    return {
      ok: true, cobroId: String(cobroId).toLowerCase(), pagosRevertidos: pagos.length, porcionesLiberadas: porciones.length,
      montoRevertido: redondear(pagos.reduce((s, p) => s + Number(p.monto), 0)),
    };
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

// ─── Cierre y movimiento ────────────────────────────────────────────────────
// Cierre CONTABLE (integración caja/reportes): en la MISMA transacción se
// cierra la cuenta Y se inserta exactamente UNA venta consolidada en
// pedidos_activos -- la fuente de verdad real de /api/ventas y el resumen.
// Garantías:
//   - Atómico: si falla el insert de la venta, la cuenta NO queda cerrada
//     (rollback de todo); si falla el UPDATE, la venta tampoco queda.
//   - Exactly-once: folio DETERMINISTA por cuenta+reversos ('RM-' + 8 hex
//     del id + '-' + reversos) con UNIQUE en la cuenta y ON CONFLICT
//     (folio) DO NOTHING en pedidos_activos -- un reintento tras timeout
//     re-produce el mismo folio y no duplica nada.
//   - Reintento tras respuesta perdida: si la cuenta YA está cerrada y
//     contabilizada, responde idempotente ({ok, yaCerrada:true,
//     ventaFolio}) en vez de error.
//   - La fila de venta nace estado='entregado' + entregado_at: el tablero
//     de comandas (obtenerPedidosActivos filtra != 'entregado') y el
//     arranque del OrderManager JAMÁS la cargan; la impresión de cocina no
//     se dispara (solo pasa vía emitirPedido); métricas D.1 y la red la
//     ignoran (modalidad 'mesa', canal 'restaurante_mesa'); el prefijo RM-
//     nunca toca el contador XAB-.
//   - Dinero: importes recalculados aquí (SUM en SQL sobre NUMERIC); jamás
//     se confía en totales del cliente. La propina viaja SEPARADA
//     (datos.propinas y datos.pagos[].propina) y NO se suma al total.
//
// `exigirConsumo` (la ruta de la pantalla lo pide): una cuenta sin un solo
// platillo vivo no se cierra, se LIBERA (liberarCuenta). Cerrarla registraba
// una venta de $0 (auditoría del 28-sep: 60 de 274 en Obispado). La
// cortesía sí se cierra: tiene platillos, solo que con 100 % de descuento.
// Candado (140): si la cuenta cambió desde su última precuenta, se cierra
// imprimiendo otra o con la clave de un supervisor (exigirPrecuentaVigente).
// Cobro identificado: `cobradoPor` queda como quien cerró.
export async function cerrarCuenta(cuentaId, negocioId, usuarioSesion, opciones = {}) {
  const nid = validarNegocioId(negocioId);
  const { supervisor = null, sesion = { usuarioId: usuarioSesion }, cobradoPor = null } = opciones;
  const usuarioId = cobradoPor?.id || usuarioSesion;
  const { construirDesgloseDescuentos } = await import('./descuentos.js');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `SELECT c.id, c.estado, c.mesa_numero, c.personas, c.mesero_usuario_id, c.abierta_at,
              c.venta_folio, c.reversos,
              c.descuento_tipo, c.descuento_valor, c.descuento_monto, c.descuento_motivo, c.descuento_por
       FROM restaurante_cuentas c WHERE c.id = $1 AND c.negocio_id = $2 FOR UPDATE`,
      [cuentaId, nid]
    );
    if (!rows.length) throw errorCodigo('Cuenta no encontrada', 'CUENTA_NO_ENCONTRADA');
    const cta = rows[0];
    if (cta.estado !== 'abierta') {
      if (cta.estado === 'cerrada' && cta.venta_folio) {
        await client.query('COMMIT');
        return { ok: true, yaCerrada: true, ventaFolio: cta.venta_folio };
      }
      throw errorCodigo('La cuenta no está abierta', 'CUENTA_NO_ABIERTA');
    }
    if (opciones.exigirConsumo) {
      const { rows: [vivos] } = await client.query(
        `SELECT COUNT(*)::int AS n FROM restaurante_cuenta_items WHERE cuenta_id = $1 AND estado <> 'cancelado'`, [cuentaId]);
      if (!vivos.n) {
        throw errorCodigo('La mesa no tiene consumo: libérala en vez de cerrarla (no se registra una venta de $0)', 'CUENTA_SIN_CONSUMO');
      }
    }
    const { rows: [tot] } = await client.query(
      `SELECT ${SQL_TOTALES} FROM restaurante_cuentas c WHERE c.id = $1`, [cuentaId]
    );
    const saldo = Number(tot.total) - Number(tot.pagado);
    if (Math.abs(saldo) > 0.005) {
      throw errorCodigo(`No se puede cerrar con saldo pendiente (${saldo.toFixed(2)})`, 'SALDO_PENDIENTE');
    }
    await exigirPrecuentaVigente(client, { negocioId: nid, cuentaId, supervisor, sesion, totalActual: Number(tot.total) });
    // Secuencial a propósito: un client de pg no admite queries en paralelo
    // dentro de la misma transacción.
    const itemsQ = await client.query(
      `SELECT producto AS nombre, cantidad, precio_unitario, modificadores, notas, persona
       FROM restaurante_cuenta_items WHERE cuenta_id = $1 AND estado != 'cancelado' ORDER BY created_at`,
      [cuentaId]
    );
    // Dólares (126): por método se suman también los dólares, lo que
    // equivalían a su tipo de cambio y los pesos con que se completaron.
    const pagosQ = await client.query(
      `SELECT metodo, SUM(monto)::numeric(12,2) AS monto, SUM(propina)::numeric(12,2) AS propina,
              SUM(recibido)::numeric(12,2) AS recibido, SUM(cambio)::numeric(12,2) AS cambio,
              SUM(usd)::int AS usd, SUM(ROUND(usd * tipo_cambio, 2))::numeric(12,2) AS equivalente_mxn,
              SUM(pesos_mxn)::numeric(12,2) AS pesos_mxn
       FROM restaurante_cuenta_pagos WHERE cuenta_id = $1 AND revertido_at IS NULL GROUP BY metodo ORDER BY metodo`,
      [cuentaId]
    );
    const meseroQ = await client.query('SELECT nombre FROM usuarios WHERE id = $1', [cta.mesero_usuario_id]);
    const items = itemsQ.rows, pagos = pagosQ.rows, mesero = meseroQ.rows[0];
    const metodos = pagos.map(pg => pg.metodo);
    const formaPago = metodos.length === 0 ? 'sin pago' : (metodos.length === 1 ? metodos[0] : 'mixto');
    const ventaFolio = `RM-${String(cta.id).replace(/-/g, '').slice(0, 8).toUpperCase()}-${cta.reversos}`;
    const descuentoMonto = Number(cta.descuento_monto) || 0;
    const efectivoRecibido = redondear(pagos.reduce((s, pg) => s + (Number(pg.recibido) || 0), 0));
    // El cambio del efectivo en pesos; el de los pagos en dólares va en su
    // propio renglón de `pagos` (126) y no se mezcla aquí.
    const cambio = redondear(pagos.filter(pg => pg.metodo !== FORMA_DOLARES).reduce((s, pg) => s + (Number(pg.cambio) || 0), 0));
    // `subtotal`, `descuento` y `motivo_descuento` llevan los MISMOS nombres
    // que una venta del POS: el historial, ventas y el corte los leen igual.
    // `total` es el neto (subtotal - descuento), que es lo que se cobró.
    const datosVenta = {
      id: ventaFolio,
      origen: 'restaurante',
      canal: 'restaurante_mesa',
      modalidad: 'mesa',
      mesa: cta.mesa_numero,
      personas: cta.personas,
      mesero: mesero ? mesero.nombre : null,
      cuenta_id: cta.id,
      abierta_at: cta.abierta_at,
      cliente: { nombre: `Mesa ${cta.mesa_numero}` },
      items: items.map(i => ({
        nombre: i.nombre, cantidad: i.cantidad, precio_unitario: Number(i.precio_unitario),
        ...(i.persona ? { persona: i.persona } : {}),
        notas: [i.notas, ...(Array.isArray(i.modificadores) ? i.modificadores : [])].filter(Boolean).join(', ') || undefined,
      })),
      subtotal: Number(tot.subtotal),
      descuento: descuentoMonto,
      motivo_descuento: descuentoMonto > 0 ? cta.descuento_motivo : null,
      ...(descuentoMonto > 0 ? {
        descuento_tipo: cta.descuento_tipo, descuento_valor: Number(cta.descuento_valor), descuento_por: cta.descuento_por,
      } : {}),
      // Fase 2 -- bloque normalizado DUAL-WRITE. Restaurante es el único
      // canal con `tipo` (porcentaje/importe) Y `autorizadoPor` reales de
      // verdad (aplicarDescuentoCuenta los exige y audita). Sin promociones
      // ni Rewards: ninguno de los dos existe todavía en el flujo de mesas.
      descuentos: construirDesgloseDescuentos({
        manual: descuentoMonto > 0
          ? { monto: descuentoMonto, tipo: cta.descuento_tipo, motivo: cta.descuento_motivo, autorizadoPor: cta.descuento_por }
          : null,
        promociones: [],
        rewards: null,
      }),
      total: Number(tot.total),
      propinas: Number(tot.propinas),
      costo_envio: 0,
      forma_pago: formaPago,
      pagos: pagos.map(pg => ({
        metodo: pg.metodo, monto: Number(pg.monto), propina: Number(pg.propina),
        ...(pg.recibido != null ? { recibido: Number(pg.recibido), cambio: Number(pg.cambio) || 0 } : {}),
        // Dólares: lo que la Caja necesita (dolaresDeVenta). Con varios pagos a
        // distintos tipos de cambio, el del renglón es el promedio efectivo.
        ...(pg.metodo === FORMA_DOLARES && Number(pg.usd) > 0 ? {
          usd: Number(pg.usd), equivalente_mxn: Number(pg.equivalente_mxn),
          tipo_cambio: redondear(Number(pg.equivalente_mxn) / Number(pg.usd)),
          pesos_mxn: Number(pg.pesos_mxn) || 0, cambio: Number(pg.cambio) || 0,
        } : {}),
      })),
      ...(efectivoRecibido > 0 ? { efectivo_recibido: efectivoRecibido, cambio } : {}),
      estado: 'entregado',
      descuentos: construirDesgloseDescuentos({
        manual: descuentoMonto > 0 ? {
          monto: descuentoMonto, tipo: cta.descuento_tipo,
          motivo: cta.descuento_motivo, autorizadoPor: cta.descuento_por,
        } : null,
        promociones: [],
        rewards: null,
      }),
    };
    await client.query(
      `INSERT INTO pedidos_activos (folio, estado, datos, negocio_id, entregado_at)
       VALUES ($1, 'entregado', $2, $3, NOW())
       ON CONFLICT (folio) DO NOTHING`,
      [ventaFolio, JSON.stringify(datosVenta), nid]
    );
    await client.query(
      `UPDATE restaurante_cuentas
       SET estado = 'cerrada', cerrada_por = $2, cerrada_at = NOW(),
           venta_folio = $3, contabilizada_at = NOW(), updated_at = NOW()
       WHERE id = $1`,
      [cuentaId, usuarioId, ventaFolio]
    );
    await anotarCobro(client, { nid, cuentaId, cobradoPor, usuarioId: usuarioSesion,
      detalle: { accion: 'cerrar', venta_folio: ventaFolio, total: Number(tot.total) } });
    await client.query('COMMIT');
    return {
      ok: true, total: Number(tot.total), subtotal: Number(tot.subtotal), descuento: descuentoMonto,
      propinas: Number(tot.propinas), ventaFolio, pagos: datosVenta.pagos,
      ...(efectivoRecibido > 0 ? { efectivoRecibido, cambio } : {}),
    };
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

// ─── Liberar una mesa sin consumo (auditoría del 28-sep) ────────────────────
// Una mesa que se abrió por error, cuyos clientes se fueron o a la que se le
// quitó todo, no es una venta: la cuenta queda 'cancelada' (estado que la 039
// ya admitía y que la Caja ya lee) con quién, cuándo y por qué. No nace fila
// en pedidos_activos. Con un platillo vivo no se libera (se cobra o se quita
// primero), y con dinero recibido tampoco: el cobro se revierte antes.
export const MOTIVOS_LIBERAR = Object.freeze([
  { codigo: 'abierta_por_error', texto: 'Mesa abierta por error' },
  { codigo: 'se_fueron', texto: 'Los clientes se fueron' },
  { codigo: 'todo_cancelado', texto: 'Se canceló todo' },
  { codigo: 'otro', texto: 'Otro' },
]);

// Liberar una mesa que ya tuvo precuenta impresa (se le quitó todo después),
// con la bandera de la 175, pide quién lo hace (`identificado`).
export async function liberarCuenta(cuentaId, negocioId, usuarioId, { motivo_codigo: codigo, motivo, identificado = null } = {}) {
  const nid = validarNegocioId(negocioId);
  const detalle = String(motivo ?? '').trim().slice(0, 200);
  if (!codigo) throw errorCodigo('Elige el motivo', 'MOTIVO_REQUERIDO');
  const def = MOTIVOS_LIBERAR.find(m => m.codigo === codigo);
  if (!def) throw errorCodigo('Motivo no válido', 'MOTIVO_INVALIDO');
  if (def.codigo === 'otro' && !detalle) throw errorCodigo('Escribe el motivo', 'MOTIVO_REQUERIDO');
  const texto = def.codigo === 'otro' ? detalle : (detalle ? `${def.texto}: ${detalle}` : def.texto);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: [cta] } = await client.query(
      `SELECT id, estado, mesa_numero FROM restaurante_cuentas WHERE id = $1 AND negocio_id = $2 FOR UPDATE`,
      [cuentaId, nid]);
    if (!cta) throw errorCodigo('Cuenta no encontrada', 'CUENTA_NO_ENCONTRADA');
    if (cta.estado !== 'abierta') throw errorCodigo('La cuenta no está abierta', 'CUENTA_NO_ABIERTA');
    const { rows: [c] } = await client.query(
      `SELECT (SELECT COUNT(*)::int FROM restaurante_cuenta_items WHERE cuenta_id = $1 AND estado <> 'cancelado') AS vivos,
              (SELECT COUNT(*)::int FROM restaurante_cuenta_pagos WHERE cuenta_id = $1 AND revertido_at IS NULL) AS pagos`,
      [cuentaId]);
    if (c.vivos) throw errorCodigo('La mesa tiene platillos: cóbralos o quítalos antes de liberarla', 'CUENTA_CON_CONSUMO');
    if (c.pagos) throw errorCodigo('La mesa tiene cobros registrados: reviértelos antes de liberarla', 'CUENTA_CON_PAGOS');
    const quien = await exigirQuienCambia(client, { negocioId: nid, cuentaId, accion: 'liberar', identificado });
    await client.query(
      `UPDATE restaurante_cuentas
          SET estado = 'cancelada', cerrada_por = $2, cerrada_at = NOW(),
              liberada_motivo_codigo = $3, liberada_motivo = $4, updated_at = NOW()
        WHERE id = $1`,
      [cuentaId, quien?.id || usuarioId || null, def.codigo, texto]);
    await anotarCambioIdentificado(client, {
      negocioId: nid, cuentaId, quien, sesionUsuarioId: usuarioId || null, accion: 'liberar', ref: cuentaId, detalle: { motivo: texto },
    });
    await client.query('COMMIT');
    return { ok: true, cuentaId: cta.id, mesa: cta.mesa_numero, motivo: texto };
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

// Reverso de la venta consolidada (SOLO admin, en la ruta): marca la fila
// de pedidos_activos como 'cancelado' con motivo (deja de contar en ventas,
// conserva historial), reabre la cuenta e incrementa `reversos` para que un
// nuevo cierre genere un folio NUEVO. Nunca borra pagos ni items.
export async function revertirVentaCuenta(cuentaId, negocioId, usuarioId, motivo) {
  const nid = validarNegocioId(negocioId);
  if (!motivo || !String(motivo).trim()) throw errorCodigo('El motivo del reverso es obligatorio', 'MOTIVO_REQUERIDO');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `SELECT id, estado, venta_folio, reversos FROM restaurante_cuentas
       WHERE id = $1 AND negocio_id = $2 FOR UPDATE`,
      [cuentaId, nid]
    );
    if (!rows.length) throw errorCodigo('Cuenta no encontrada', 'CUENTA_NO_ENCONTRADA');
    const cta = rows[0];
    if (cta.estado !== 'cerrada' || !cta.venta_folio) {
      throw errorCodigo('La cuenta no tiene una venta contabilizada que revertir', 'SIN_VENTA_QUE_REVERTIR');
    }
    const { rowCount } = await client.query(
      `UPDATE pedidos_activos
       SET estado = 'cancelado',
           datos = jsonb_set(jsonb_set(datos, '{estado}', '"cancelado"'),
                             '{cancelacion}', jsonb_build_object('motivo', $3::text, 'por', $4::text, 'at', NOW()::text)),
           updated_at = NOW()
       WHERE folio = $1 AND negocio_id = $2 AND estado != 'cancelado'`,
      [cta.venta_folio, nid, String(motivo).trim(), String(usuarioId)]
    );
    // La reapertura respeta el índice único de mesa abierta: si la mesa ya
    // fue tomada por otra cuenta, el reverso falla completo (rollback) con
    // MESA_OCUPADA -- mover la otra cuenta primero.
    const { rows: [venta] } = await client.query(
      `SELECT (datos->>'total')::numeric AS total FROM pedidos_activos WHERE folio = $1 AND negocio_id = $2`, [cta.venta_folio, nid]);
    await client.query(
      `UPDATE restaurante_cuentas
       SET estado = 'abierta', cerrada_por = NULL, cerrada_at = NULL,
           venta_folio = NULL, contabilizada_at = NULL, reversos = reversos + 1, updated_at = NOW()
       WHERE id = $1`,
      [cuentaId]
    );
    // Bitácora (175): quién la revirtió, con qué motivo y por cuánto era.
    await registrarBitacora(client, {
      negocioId: nid, cuentaId, tipo: 'venta_revertida',
      detalle: { venta_folio: cta.venta_folio, motivo: String(motivo).trim().slice(0, 300),
        ...(venta?.total != null ? { total: Number(venta.total) } : {}) },
      solicitadoPor: usuarioId || null, sesionUsuarioId: usuarioId || null,
    });
    await client.query('COMMIT');
    return { ok: true, ventaRevertida: cta.venta_folio, ventaCancelada: rowCount === 1 };
  } catch (e) {
    await client.query('ROLLBACK');
    if (e.code === '23505') throw errorCodigo('La mesa ya tiene otra cuenta abierta — mueve esa cuenta antes de revertir', 'MESA_OCUPADA');
    throw e;
  } finally {
    client.release();
  }
}

// Mover de mesa (140): solo a una mesa que el tablero dibuja
// (1..restaurante_num_mesas) y siempre con rastro en la bitácora: de qué mesa
// a cuál y quién.
export async function moverMesa(cuentaId, negocioId, nuevaMesa, { usuarioId = null } = {}) {
  const nid = validarNegocioId(negocioId);
  const mesa = parseInt(nuevaMesa, 10);
  if (!Number.isInteger(mesa) || mesa < 1 || mesa > 500) throw errorCodigo('Número de mesa inválido', 'MESA_INVALIDA');
  const numMesas = await numeroDeMesas(nid);
  if (mesa > numMesas) {
    throw errorCodigo(`El tablero tiene ${numMesas} mesas: elige una de la 1 a la ${numMesas}`, 'MESA_FUERA_DE_TABLERO');
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: [cta] } = await client.query(
      `SELECT id, mesa_numero FROM restaurante_cuentas WHERE id = $1 AND negocio_id = $2 AND estado = 'abierta' FOR UPDATE`,
      [cuentaId, nid]);
    if (!cta) throw errorCodigo('Cuenta no encontrada o no abierta', 'CUENTA_NO_ENCONTRADA');
    const { rows } = await client.query(
      `UPDATE restaurante_cuentas SET mesa_numero = $2, updated_at = NOW() WHERE id = $1 RETURNING id, mesa_numero`,
      [cuentaId, mesa]);
    if (cta.mesa_numero !== mesa) {
      await registrarBitacora(client, {
        negocioId: nid, cuentaId, tipo: 'mesa_movida', detalle: { de: cta.mesa_numero, a: mesa },
        solicitadoPor: usuarioId, sesionUsuarioId: usuarioId,
      });
    }
    await client.query('COMMIT');
    return rows[0];
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    if (e.code === '23505') throw errorCodigo(`La mesa ${mesa} ya está ocupada`, 'MESA_OCUPADA');
    throw e;
  } finally {
    client.release();
  }
}

// Reapertura (solo admin en la ruta): vuelve a 'abierta' -- el índice único
// parcial vuelve a aplicar, así que si la mesa ya fue ocupada por otra
// cuenta nueva, la reapertura pierde con MESA_OCUPADA.
// La reapertura deja en la bitácora quién la hizo (175).
export async function reabrirCuenta(cuentaId, negocioId, { usuarioId = null } = {}) {
  const nid = validarNegocioId(negocioId);
  try {
    // Una cuenta con venta CONTABILIZADA nunca se reabre en silencio: la
    // venta ya vive en reportes -- reabrirla sin reverso duplicaría el
    // ingreso al volver a cerrar. El camino correcto es el reverso
    // explícito de admin (revertirVentaCuenta).
    const { rows } = await pool.query(
      `WITH reabierta AS (
         UPDATE restaurante_cuentas SET estado = 'abierta', cerrada_por = NULL, cerrada_at = NULL, updated_at = NOW()
          WHERE id = $1 AND negocio_id = $2 AND estado = 'cerrada' AND venta_folio IS NULL
          RETURNING id, negocio_id, mesa_numero
       ), bitacora AS (
         INSERT INTO restaurante_cuenta_bitacora (negocio_id, cuenta_id, tipo, detalle, solicitado_por, sesion_usuario_id)
         SELECT negocio_id, id, 'cuenta_reabierta', '{}'::jsonb,
                (SELECT u.id FROM usuarios u WHERE u.id = $3::uuid), (SELECT u.id FROM usuarios u WHERE u.id = $3::uuid)
           FROM reabierta
       )
       SELECT id, mesa_numero FROM reabierta`,
      [cuentaId, nid, usuarioId]
    );
    if (!rows.length) {
      const { rows: chk } = await pool.query(
        `SELECT venta_folio FROM restaurante_cuentas WHERE id = $1 AND negocio_id = $2 AND estado = 'cerrada'`,
        [cuentaId, nid]
      );
      if (chk.length && chk[0].venta_folio) {
        throw errorCodigo('La cuenta tiene una venta contabilizada — usa el reverso de venta (admin) en vez de reabrir', 'VENTA_CONTABILIZADA');
      }
    }
    if (!rows.length) throw errorCodigo('Cuenta no encontrada o no cerrada', 'CUENTA_NO_ENCONTRADA');
    return rows[0];
  } catch (e) {
    if (e.code === '23505') throw errorCodigo('La mesa ya tiene otra cuenta abierta', 'MESA_OCUPADA');
    throw e;
  }
}

// ─── Indicadores para el onboarding (C10) ───────────────────────────────────
export async function indicadoresRestaurante(negocioId) {
  const nid = validarNegocioId(negocioId);
  const { rows: [r] } = await pool.query(`
    SELECT
      EXISTS (SELECT 1 FROM negocio_modulos nm WHERE nm.negocio_id = $1 AND nm.modulo = 'restaurante' AND nm.estado = 'activo') AS modulo_mesas_activo,
      EXISTS (SELECT 1 FROM configuracion c WHERE c.negocio_id = $1 AND c.clave = 'restaurante_num_mesas') AS mesas_configuradas,
      (SELECT count(*) FROM usuario_negocios un WHERE un.negocio_id = $1 AND un.activo = true) > 0 AS meseros_configurados,
      (SELECT count(*) FROM metodos_pago mp WHERE mp.negocio_id = $1 AND mp.habilitado = true) > 0 AS pagos_listos,
      EXISTS (SELECT 1 FROM restaurante_cuentas rc WHERE rc.negocio_id = $1 AND rc.estado = 'cerrada') AS prueba_mesa_completada
  `, [nid]);
  return { ...r, impresion_revisada: null }; // impresion_revisada: confirmación manual (checklist operativo), no derivable
}
