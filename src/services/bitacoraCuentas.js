// ─── Bitácora de cambios a la cuenta tras la precuenta (migración 175) ──────
//
// Pedido del dueño (30-nov-2026): «quiero saber si se hacen modificaciones a
// las cuentas después de imprimir la precuenta, qué tipo y quién las hace», y
// verlo en el momento, no hasta el corte.
//
// Dos piezas:
//
//   · Quién hace el cambio (bandera 'restaurante_identificar_cambios' por
//     negocio, apagada si no hay fila). Una caja suele quedarse con una sola
//     sesión abierta, así que la sesión no basta para saber quién fue. Con la bandera, lo que
//     BAJA una cuenta después de imprimir su precuenta (quitar, rebajar o
//     cancelar un platillo que salió en ella, descontar, revertir un cobro,
//     liberar la mesa) pide el nombre y el PIN de quien lo hace. No frena a
//     nadie: cualquiera con PIN puede, pero queda a su nombre, y la sesión
//     del aparato queda en la bitácora ('cambio_identificado'). Subir la
//     cuenta (agregar platillos) nunca lo pide.
//
//   · El reporte: por cuenta, lo que decía cada precuenta, todo lo que cambió
//     después de la primera, quién lo hizo, con qué sesión y quién autorizó, y
//     si se cerró por menos de lo que el cliente vio en papel. Se arma con lo
//     que ya guardan las tablas de cada acción (platillos 101, cobros 083,
//     precuentas y bitácora 140), así que también cubre lo que pasó antes de
//     la 175. Lo nuevo de la 175 (descuentos, ventas revertidas, reaperturas,
//     quién se identificó) se suma donde existe.
import { pool } from './database.js';
import {
  ultimaPrecuenta, registrarBitacora, verificarPersonaCobro, folioPrecuenta, banderasMesas,
  BANDERA_IDENTIFICAR_CAMBIOS,
} from './candadoPrecuenta.js';

export const BANDERA_IDENTIFICAR = BANDERA_IDENTIFICAR_CAMBIOS;

function errorCodigo(mensaje, code, detalle = null) {
  return Object.assign(new Error(mensaje), { code }, detalle ? { detalle } : {});
}

export async function identificarCambiosActivo(negocioId, cliente = pool) {
  return (await banderasMesas(negocioId, cliente)).identificarCambios;
}

const TEXTO_ACCION = {
  cancelar_platillo: 'quitar un platillo',
  reducir_cantidad: 'rebajar la cantidad',
  quitar_platillo: 'quitar un platillo',
  descuento: 'aplicar un descuento',
  revertir_cobro: 'revertir un cobro',
  liberar: 'liberar la mesa',
};

/**
 * Persona que dio su PIN (`quien` = { usuario_id, pin } del cuerpo), ya
 * verificada, o null si no vino. La verifica la ruta ANTES de abrir la
 * transacción: el scrypt no se hace con la cuenta bloqueada. Los fallos
 * cuentan aparte de los del cobro, por sesión y aparato.
 */
export async function verificarQuienCambia(negocioId, quien, claveIntentos) {
  if (quien === undefined || quien === null || quien === '') return null;
  try {
    return await verificarPersonaCobro(negocioId, quien?.usuario_id, quien?.pin, claveIntentos);
  } catch (e) {
    if (e.code === 'COBRA_PIN_INCORRECTO') throw errorCodigo('PIN incorrecto', 'QUIEN_PIN_INCORRECTO');
    if (e.code === 'COBRA_REQUERIDO') throw errorCodigo('Elige quién hace el cambio y escribe su PIN', 'QUIEN_REQUERIDO');
    throw e;
  }
}

/**
 * Dentro de la transacción y con la cuenta bloqueada: ¿esta acción tiene que
 * decir quién la hace? Devuelve { id, nombre } de quien se identificó (si se
 * identificó, se registra aunque no hiciera falta), null si no hace falta, o
 * lanza IDENTIFICACION_REQUERIDA (la pantalla pide nombre y PIN y reintenta).
 *
 *   afecta(precuenta) → ¿la acción toca algo que salió en esa precuenta?
 */
export async function exigirQuienCambia(client, { negocioId, cuentaId, accion, identificado = null, afecta = () => true }) {
  if (identificado?.id) return identificado;
  if (!(await identificarCambiosActivo(negocioId, client))) return null;
  const precuenta = await ultimaPrecuenta(client, cuentaId);
  if (!precuenta || !(await afecta(precuenta))) return null;
  throw errorCodigo(
    `La precuenta ${precuenta.folio} ya se imprimió: para ${TEXTO_ACCION[accion] || 'cambiar la cuenta'}, di quién lo hace y escribe su PIN.`,
    'IDENTIFICACION_REQUERIDA', { folio: precuenta.folio, accion });
}

/** Deja en la bitácora con qué sesión se hizo lo que alguien firmó con su PIN. */
export async function anotarCambioIdentificado(client, { negocioId, cuentaId, quien, sesionUsuarioId = null, accion, ref, detalle = {} }) {
  if (!quien?.id) return;
  await registrarBitacora(client, {
    negocioId, cuentaId, tipo: 'cambio_identificado',
    detalle: { accion, ref: String(ref), ...detalle },
    solicitadoPor: quien.id, sesionUsuarioId,
  });
}

// ─── Reporte ────────────────────────────────────────────────────────────────

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const iso = (d) => (d instanceof Date ? d.toISOString() : d || null);

// Tipos de cambio y hacia dónde mueven la cuenta.
export const TIPOS_CAMBIO = Object.freeze({
  platillo_agregado: { texto: 'Platillo agregado', efecto: 'sube' },
  platillo_cancelado: { texto: 'Platillo cancelado', efecto: 'baja' },
  cantidad_reducida: { texto: 'Cantidad rebajada', efecto: 'baja' },
  platillo_quitado: { texto: 'Platillo quitado (antes de cocina)', efecto: 'baja' },
  descuento_aplicado: { texto: 'Descuento', efecto: 'baja' },
  descuento_quitado: { texto: 'Descuento quitado', efecto: 'sube' },
  cobro_revertido: { texto: 'Cobro revertido', efecto: 'baja' },
  mesa_liberada: { texto: 'Mesa liberada sin cobrar', efecto: 'baja' },
  venta_revertida: { texto: 'Venta revertida', efecto: 'baja' },
  cuenta_reabierta: { texto: 'Cuenta reabierta', efecto: 'otro' },
  mesa_movida: { texto: 'Mesa movida', efecto: 'otro' },
});

const TIPO_EVENTO_PLATILLO = { cancelado: 'platillo_cancelado', cantidad_reducida: 'cantidad_reducida', quitado_antes_de_enviar: 'platillo_quitado' };

// Las cuentas del rango: las que imprimieron su PRIMERA precuenta en él, y si
// el rango llega a «ahora», también las abiertas con precuenta de antes.
const SQL_CUENTAS = `
  WITH candidatas AS (
    SELECT DISTINCT p.cuenta_id FROM restaurante_precuentas p
     WHERE p.negocio_id = $1 AND p.created_at >= $2::timestamptz - interval '2 days' AND p.created_at < $3
    UNION
    SELECT c.id FROM restaurante_cuentas c
     WHERE $4::boolean AND c.negocio_id = $1 AND c.estado = 'abierta'
       AND EXISTS (SELECT 1 FROM restaurante_precuentas p WHERE p.cuenta_id = c.id)
  ), pc AS (
    SELECT p.cuenta_id, min(p.created_at) AS primera_at, max(p.created_at) AS ultima_at, count(*)::int AS num,
           max(p.total) FILTER (WHERE p.tipo = 'completa') AS max_completa,
           (array_agg(p.total ORDER BY p.numero DESC) FILTER (WHERE p.tipo = 'completa'))[1] AS ultima_completa,
           jsonb_agg(jsonb_build_object('numero', p.numero, 'tipo', p.tipo, 'total', p.total, 'at', p.created_at,
                                        'por', u.nombre) ORDER BY p.numero) AS lista
      FROM restaurante_precuentas p
      JOIN candidatas k ON k.cuenta_id = p.cuenta_id
      LEFT JOIN usuarios u ON u.id = p.solicitada_por
     GROUP BY p.cuenta_id
  )
  SELECT c.id, c.mesa_numero, c.estado, c.abierta_at, c.cerrada_at, c.venta_folio, c.liberada_motivo,
         uc.nombre AS cerro_nombre, um.nombre AS mesero_nombre,
         (pa.datos->>'total')::numeric AS total_cerrado,
         (SELECT us.nombre FROM restaurante_cuenta_bitacora b LEFT JOIN usuarios us ON us.id = b.sesion_usuario_id
           WHERE b.cuenta_id = c.id AND b.tipo = 'cobro_identificado' AND b.detalle->>'accion' = 'cerrar'
           ORDER BY b.created_at DESC LIMIT 1) AS cerro_sesion_nombre,
         pc.primera_at, pc.ultima_at, pc.num, pc.max_completa, pc.ultima_completa, pc.lista
    FROM pc
    JOIN restaurante_cuentas c ON c.id = pc.cuenta_id AND c.negocio_id = $1
    LEFT JOIN usuarios uc ON uc.id = c.cerrada_por
    LEFT JOIN usuarios um ON um.id = c.mesero_usuario_id
    LEFT JOIN pedidos_activos pa ON pa.folio = c.venta_folio AND pa.negocio_id = c.negocio_id
   WHERE (pc.primera_at >= $2 AND pc.primera_at < $3) OR ($4::boolean AND c.estado = 'abierta')
   ORDER BY pc.primera_at`;

// Todo lo que le pasó a esas cuentas, de cada tabla que ya lo guarda. Las
// columnas son las mismas en cada rama: tipo, cuándo, qué, cantidad,
// importe (positivo; el efecto lo da el tipo), motivo, quién, quién
// autorizó, sesión e identificado (si dio su PIN).
const SQL_EVENTOS = `
  WITH ident AS (
    SELECT b.cuenta_id, b.detalle->>'accion' AS accion, b.detalle->>'ref' AS ref, us.nombre AS sesion
      FROM restaurante_cuenta_bitacora b LEFT JOIN usuarios us ON us.id = b.sesion_usuario_id
     WHERE b.cuenta_id = ANY($1::uuid[]) AND b.tipo = 'cambio_identificado'
  )
  -- Platillos agregados. Cancelar una parte de un renglón lo parte en dos con
  -- la misma hora de alta: se agrupan para contarlo una vez.
  SELECT 'platillo_agregado' AS tipo, i.cuenta_id, i.created_at AS at, i.producto AS que,
         SUM(i.cantidad)::int AS cantidad, SUM(i.cantidad * i.precio_unitario) AS importe, NULL::text AS motivo,
         ua.nombre AS quien, NULL::text AS autorizo, NULL::text AS sesion, false AS identificado
    FROM restaurante_cuenta_items i LEFT JOIN usuarios ua ON ua.id = i.agregado_por
   WHERE i.cuenta_id = ANY($1::uuid[])
   GROUP BY i.cuenta_id, i.created_at, i.producto, ua.nombre
  UNION ALL
  SELECT CASE e.tipo WHEN 'cancelado' THEN 'platillo_cancelado' WHEN 'cantidad_reducida' THEN 'cantidad_reducida'
                     ELSE 'platillo_quitado' END,
         e.cuenta_id, e.created_at, e.producto, e.cantidad, e.cantidad * e.precio_unitario,
         COALESCE(e.motivo, e.motivo_codigo), us.nombre, uz.nombre, ide.sesion, ide.ref IS NOT NULL
    FROM restaurante_item_eventos e
    LEFT JOIN usuarios us ON us.id = e.solicitado_por
    LEFT JOIN usuarios uz ON uz.id = e.autorizado_por
    LEFT JOIN ident ide ON ide.cuenta_id = e.cuenta_id AND ide.ref = e.id::text
   WHERE e.cuenta_id = ANY($1::uuid[])
  UNION ALL
  -- Descuentos con bitácora (175): cada aplicación y cada retiro.
  SELECT b.tipo, b.cuenta_id, b.created_at,
         COALESCE(b.detalle->>'motivo', b.detalle->'antes'->>'motivo'),
         NULL, COALESCE((b.detalle->>'monto')::numeric, (b.detalle->'antes'->>'monto')::numeric),
         CASE WHEN b.detalle ? 'antes' AND b.tipo = 'descuento_aplicado'
              THEN 'Reemplaza ' || COALESCE(b.detalle->'antes'->>'monto', '') || ' (' || COALESCE(b.detalle->'antes'->>'motivo', '') || ')' END,
         us.nombre, uz.nombre, sx.nombre, COALESCE((b.detalle->>'identificado')::boolean, false)
    FROM restaurante_cuenta_bitacora b
    LEFT JOIN usuarios us ON us.id = b.solicitado_por
    LEFT JOIN usuarios uz ON uz.id = b.autorizado_por
    LEFT JOIN usuarios sx ON sx.id = b.sesion_usuario_id
   WHERE b.cuenta_id = ANY($1::uuid[]) AND b.tipo IN ('descuento_aplicado', 'descuento_quitado')
  UNION ALL
  -- Descuentos de antes de la 175: solo el que quedó en la cuenta.
  SELECT 'descuento_aplicado', c.id, c.descuento_at, c.descuento_motivo, NULL, c.descuento_monto, NULL,
         ud.nombre, NULL, NULL, false
    FROM restaurante_cuentas c LEFT JOIN usuarios ud ON ud.id = c.descuento_por
   WHERE c.id = ANY($1::uuid[]) AND c.descuento_at IS NOT NULL AND c.descuento_monto > 0
     AND NOT EXISTS (SELECT 1 FROM restaurante_cuenta_bitacora b
                      WHERE b.cuenta_id = c.id AND b.tipo IN ('descuento_aplicado', 'descuento_quitado'))
  UNION ALL
  SELECT 'cobro_revertido', g.cuenta_id, max(g.revertido_at), string_agg(DISTINCT g.metodo, ' + '), NULL, SUM(g.monto),
         max(g.motivo_reverso), ur.nombre, NULL, max(ide.sesion), bool_or(ide.ref IS NOT NULL)
    FROM restaurante_cuenta_pagos g
    LEFT JOIN usuarios ur ON ur.id = g.revertido_por
    LEFT JOIN ident ide ON ide.cuenta_id = g.cuenta_id AND ide.ref = g.cobro_id::text
   WHERE g.cuenta_id = ANY($1::uuid[]) AND g.revertido_at IS NOT NULL
   GROUP BY g.cuenta_id, COALESCE(g.cobro_id::text, g.id::text), ur.nombre
  UNION ALL
  SELECT 'mesa_liberada', c.id, c.cerrada_at, NULL, NULL, NULL, c.liberada_motivo, ul.nombre, NULL, ide.sesion, ide.ref IS NOT NULL
    FROM restaurante_cuentas c
    LEFT JOIN usuarios ul ON ul.id = c.cerrada_por
    LEFT JOIN ident ide ON ide.cuenta_id = c.id AND ide.accion = 'liberar'
   WHERE c.id = ANY($1::uuid[]) AND c.estado = 'cancelada'
  UNION ALL
  SELECT b.tipo, b.cuenta_id, b.created_at,
         CASE b.tipo WHEN 'mesa_movida' THEN 'Mesa ' || COALESCE(b.detalle->>'de', '?') || ' → ' || COALESCE(b.detalle->>'a', '?')
                     ELSE b.detalle->>'venta_folio' END,
         NULL, (b.detalle->>'total')::numeric, b.detalle->>'motivo', us.nombre, NULL, sx.nombre,
         COALESCE((b.detalle->>'identificado')::boolean, false)
    FROM restaurante_cuenta_bitacora b
    LEFT JOIN usuarios us ON us.id = b.solicitado_por
    LEFT JOIN usuarios sx ON sx.id = b.sesion_usuario_id
   WHERE b.cuenta_id = ANY($1::uuid[]) AND b.tipo IN ('mesa_movida', 'venta_revertida', 'cuenta_reabierta')
  UNION ALL
  -- Ventas revertidas de antes de la 175: el rastro quedó dentro de la venta.
  SELECT 'venta_revertida', c.id, (pa.datos->'cancelacion'->>'at')::timestamptz, pa.folio, NULL,
         (pa.datos->>'total')::numeric, pa.datos->'cancelacion'->>'motivo', uv.nombre, NULL, NULL, false
    FROM restaurante_cuentas c
    JOIN pedidos_activos pa ON pa.negocio_id = c.negocio_id AND pa.estado = 'cancelado'
     AND pa.folio LIKE 'RM-' || upper(left(replace(c.id::text, '-', ''), 8)) || '-%'
    LEFT JOIN usuarios uv ON uv.id::text = pa.datos->'cancelacion'->>'por'
   WHERE c.id = ANY($1::uuid[]) AND pa.datos->'cancelacion'->>'at' IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM restaurante_cuenta_bitacora b WHERE b.cuenta_id = c.id AND b.tipo = 'venta_revertida')`;

/**
 * Bitácora de un rango (un día de operación, en UTC). `incluirAbiertas`:
 * el rango llega a «ahora», así que también van las cuentas abiertas con una
 * precuenta de antes (son las que siguen sin cerrarse).
 */
export async function reporteBitacoraPrecuenta(negocioId, inicio, fin, {
  incluirAbiertas = false, minutosSinCerrar = 20, minutosCierreTardio = 30,
} = {}) {
  const { rows: cuentasRaw } = await pool.query(SQL_CUENTAS, [negocioId, inicio, fin, incluirAbiertas]);
  const ids = cuentasRaw.map(c => c.id);
  const { rows: eventos } = ids.length ? await pool.query(SQL_EVENTOS, [ids]) : { rows: [] };
  const ahora = Date.now();
  const porCuenta = new Map(ids.map(id => [id, []]));
  for (const e of eventos) porCuenta.get(e.cuenta_id)?.push(e);

  const cuentas = cuentasRaw.map((c) => {
    const primera = new Date(c.primera_at).getTime();
    const cambios = (porCuenta.get(c.id) || [])
      .filter(e => e.at && new Date(e.at).getTime() > primera)
      .sort((a, b) => new Date(a.at) - new Date(b.at))
      .map((e) => {
        const def = TIPOS_CAMBIO[e.tipo] || { texto: e.tipo, efecto: 'otro' };
        return {
          tipo: e.tipo, texto: def.texto, efecto: def.efecto, at: iso(e.at),
          minutosTrasPrecuenta: Math.max(0, Math.round((new Date(e.at).getTime() - primera) / 60000)),
          que: e.que || null, cantidad: e.cantidad == null ? null : Number(e.cantidad),
          importe: e.importe == null ? null : r2(e.importe), motivo: e.motivo || null,
          quien: e.quien || null, autorizo: e.autorizo || null,
          // La sesión solo se dice si es otra persona: «la cajera, en la sesión del administrador».
          sesion: e.sesion && e.sesion !== e.quien ? e.sesion : null,
          identificado: e.identificado === true,
        };
      });
    const precuentas = (c.lista || []).map(p => ({
      numero: p.numero, folio: folioPrecuenta(c.id, p.numero), tipo: p.tipo, total: r2(p.total), at: p.at, por: p.por || null,
    }));
    const totalCerrado = c.total_cerrado == null ? null : r2(c.total_cerrado);
    const maxCompleta = c.max_completa == null ? null : r2(c.max_completa);
    const diferencia = c.estado === 'cerrada' && totalCerrado != null && maxCompleta != null ? r2(totalCerrado - maxCompleta) : null;
    const ultima = new Date(c.ultima_at).getTime();
    // Ojo: no llamarla como el umbral (minutosSinCerrar) o lo tapa.
    const minutosAbierta = c.estado === 'abierta' ? Math.round((ahora - ultima) / 60000) : null;
    const minutosAlCierre = c.estado === 'cerrada' && c.cerrada_at ? Math.round((new Date(c.cerrada_at).getTime() - ultima) / 60000) : null;
    const bajas = cambios.filter(x => x.efecto === 'baja');
    return {
      cuentaId: c.id, mesa: c.mesa_numero, estado: c.estado, mesero: c.mesero_nombre || null,
      abiertaAt: iso(c.abierta_at), cerradaAt: iso(c.cerrada_at), ventaFolio: c.venta_folio || null,
      cerro: c.cerro_nombre || null, cerroSesion: c.cerro_sesion_nombre && c.cerro_sesion_nombre !== c.cerro_nombre ? c.cerro_sesion_nombre : null,
      totalCerrado, precuentas, primeraPrecuentaAt: iso(c.primera_at), ultimaPrecuentaAt: iso(c.ultima_at),
      maxPrecuenta: maxCompleta, ultimaPrecuenta: c.ultima_completa == null ? null : r2(c.ultima_completa),
      cambios,
      alertas: {
        cerradaPorMenos: diferencia != null && diferencia < -0.005 ? diferencia : null,
        liberada: c.estado === 'cancelada',
        sinCerrarMin: minutosAbierta != null && minutosAbierta >= minutosSinCerrar ? minutosAbierta : null,
        cierreTardioMin: minutosAlCierre != null && minutosAlCierre >= minutosCierreTardio ? minutosAlCierre : null,
        bajas: bajas.length,
      },
    };
  });

  // Resumen: lo que más importa arriba.
  const todasLasBajas = cuentas.flatMap(c => c.cambios.filter(x => x.efecto === 'baja').map(x => ({ ...x, mesa: c.mesa })));
  const agrupar = (lista, clave) => {
    const m = new Map();
    for (const x of lista) {
      const k = clave(x);
      const a = m.get(k) || { clave: k, num: 0, importe: 0 };
      a.num += 1; a.importe = r2(a.importe + (x.importe || 0));
      m.set(k, a);
    }
    return [...m.values()].sort((a, b) => b.num - a.num || b.importe - a.importe);
  };
  const porMenos = cuentas.filter(c => c.alertas.cerradaPorMenos != null);
  const abiertas = cuentas.filter(c => c.estado === 'abierta');
  return {
    identificarActivo: await identificarCambiosActivo(negocioId),
    resumen: {
      cuentasConPrecuenta: cuentas.length,
      cuentasConBajas: cuentas.filter(c => c.alertas.bajas > 0).length,
      bajas: { num: todasLasBajas.length, importe: r2(todasLasBajas.reduce((s, x) => s + (x.importe || 0), 0)) },
      cerradasPorMenos: { num: porMenos.length, importe: r2(porMenos.reduce((s, c) => s + c.alertas.cerradaPorMenos, 0)) },
      liberadas: cuentas.filter(c => c.alertas.liberada).length,
      abiertasConPrecuenta: abiertas.length,
      sinCerrar: cuentas.filter(c => c.alertas.sinCerrarMin != null).length,
      cierresTardios: cuentas.filter(c => c.alertas.cierreTardioMin != null).length,
      identificados: todasLasBajas.filter(x => x.identificado).length,
      porPersona: agrupar(todasLasBajas, x => x.sesion ? `${x.quien || '—'} (sesión de ${x.sesion})` : (x.quien || 'Sin registro')),
      porTipo: agrupar(todasLasBajas, x => x.texto),
    },
    umbrales: { minutosSinCerrar, minutosCierreTardio },
    cuentas,
  };
}
