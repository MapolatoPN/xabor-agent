/**
 * rewardsService.js — Módulo de Lealtad Xabor Rewards
 *
 * Completamente aislado de los flujos críticos de WhatsApp, comandas e impresión.
 * Cualquier fallo en este módulo NO afecta la operación del restaurante.
 *
 * DEUDA TÉCNICA:
 *   - clientes.telefono es actualmente la identidad del cliente (PK VARCHAR).
 *   - rewards_accounts.telefono es FK a esa columna.
 *   - Cuando se migre a UUID, reemplazar todas las referencias a `telefono` en este
 *     archivo por `cliente_id`, sin necesidad de cambiar la lógica de negocio.
 *   - La función `obtenerOCrearCuenta` es el único punto de contacto con la tabla
 *     clientes, lo que facilita esa futura migración.
 *
 * FUTURO CRM (no implementado aún, estructura compatible):
 *   - rewards_levels: niveles de membresía (Bronze/Silver/Gold)
 *     Se agrega como tabla independiente con FK a rewards_accounts.
 *   - Cupones, referidos, cumpleaños: nuevas tablas sin alterar rewards_movements.
 *   - Campañas: usar movimientos tipo 'ajuste_positivo' con motivo = 'campaña'.
 *   - Expiración: job nocturno que crea movimientos tipo 'expiracion'.
 */

import { pool, obtenerEstadoModulo } from './database.js';
import { construirDesgloseDescuentos } from './descuentos.js';
import { programaRewards, sqlNegociosDelPrograma, infoProgramaRewards } from './rewardsProgramaDe.js';

// Programa compartido entre sucursales (migración 186). Las funciones de este
// archivo reciben el NEGOCIO donde pasa algo (`tenantId`, el nombre de
// siempre) y resuelven aquí dentro su PROGRAMA: las tablas rewards_* van con
// el programa; los pedidos, la Lista de Clientes, el WhatsApp que avisa y el
// módulo contratado, con el negocio. Ver rewardsProgramaDe.js.
export { programaRewards, infoProgramaRewards };

const DEFAULT_TENANT = 'xabor-principal';

// Mismo criterio de disponibilidad que requireModulo/moduloHabilitado en
// server.js/database.js -- 'activo' o 'configurado' cuentan como
// disponible. Rewards solo siembra 'activo' hoy, pero se comparte el
// mismo criterio por si en el futuro se usa 'configurado' para él.
const REWARDS_ESTADOS_DISPONIBLES = ['activo', 'configurado'];

// ─── Niveles de membresía ─────────────────────────────────────────────────────
// Se calcula desde puntos_acumulados_total (histórico, nunca baja).
// Bronze: 0–499 | Silver: 500–1499 | Gold: 1500+
// Sin tabla nueva — calculado en tiempo real.
export function calcularNivel(puntosAcumuladosTotal) {
  const pts = parseInt(puntosAcumuladosTotal) || 0;
  if (pts >= 1500) return { nombre: 'Gold',   emoji: '🥇', color: '#f59e0b', siguiente: null,     falta: 0 };
  if (pts >= 500)  return { nombre: 'Silver', emoji: '🥈', color: '#6b7280', siguiente: 'Gold',   falta: 1500 - pts };
  return               { nombre: 'Bronze', emoji: '🥉', color: '#b45309', siguiente: 'Silver', falta: 500  - pts };
}

// ─── Mapa canal de pedido → interruptor de rewards_config ────────────────────
// FUENTE ÚNICA. Vivía suelto dentro de acumularPuntos y el canje de la tienda
// necesita exactamente el mismo criterio: dos copias se desincronizan y el
// resultado es "gané puntos pero no puedo usarlos" (o al revés).
//
// La clave es el `canal` con el que registrarPedido dio de alta el pedido, no
// una etiqueta de UI. 'tienda_online' es el valor literal que estampa
// tiendaCheckout.js -- por eso faltaba: el mapa no lo tenía y `undefined` es
// falsy, así que TODA venta de la tienda salía por "canal no habilitado" sin
// que nadie lo notara. Un canal que no esté aquí NO acumula (fallo cerrado);
// es deliberado: agregar un canal debe ser una decisión, no un accidente.
//
// 'pos' (POS de envíos: el personal captura el pedido con el teléfono del
// cliente) usa el mismo interruptor que el mostrador (decisión de Mario del
// 23-nov). 'restaurante_mesa' NO está: una mesa cierra sin cliente y sin
// pasar por aquí, y meterla exigiría tocar el cobro de mesas.
export function MAPA_CANAL_CONFIG(config) {
  return {
    presencial:    config?.canal_mostrador,
    pos:           config?.canal_mostrador,
    whatsapp:      config?.canal_whatsapp,
    voz:           config?.canal_telefono,
    rappi:         config?.canal_rappi,
    tienda_online: config?.canal_tienda,
  };
}

// ─── Modo del programa: puntos o visitas (migración 183) ─────────────────────
// Mario (4-dic): «yo esperaba que, más que rewards o puntos, fuera por
// visita». En modo 'visitas' cada compra de al menos `visitas_compra_minima`
// suma UNA visita (máximo una por día y por persona) y `visitas_meta` visitas
// dan un premio de `visitas_premio` pesos, que se cobra en caja. El modo es
// por negocio y nace en 'puntos'.
//
// Puntos y visitas van SEPARADOS (Mario, 4-dic: «debemos separar puntos y
// visitas»). En modo visitas no se ganan ni se canjean puntos, ni se ven en
// ningún lado. Los saldos de puntos no se borran ni vencen: quedan guardados y
// reaparecen tal cual si el negocio regresa a puntos. La columna
// `puntos_canje_hasta` (183) quedó sin uso.
export const MODOS_REWARDS = ['puntos', 'visitas'];
export const ZONA_REWARDS = 'America/Matamoros';

export function esModoVisitas(config) {
  return config?.modo === 'visitas';
}

// La fila de configuración con el modo ya en su forma: sin la 183 (una base
// vieja) el modo es 'puntos', como siempre.
function normalizarFilaConfig(fila) {
  if (!fila) return fila;
  return { ...fila, modo: MODOS_REWARDS.includes(fila.modo) ? fila.modo : 'puntos' };
}

/** ¿Este negocio canjea puntos? Solo en modo puntos: en visitas, nunca. */
export function puntosCanjeables(config) {
  return !esModoVisitas(config);
}

const redondear2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

/**
 * La tarjeta de sellos de una persona: cuántas visitas tiene, de cuántas, si
 * ya tiene premio y cuántas le faltan. `sellos` es lo que se pinta (nunca más
 * que la meta: con 12 visitas la tarjeta está llena y tiene un premio).
 */
//
// 188 (escalera): `filas` son los cupones de escalón guardados y vigentes de
// la persona (rewards_cupones). El premio final se sigue sacando del saldo:
// uno por vuelta completa. Sin escalones y sin cupones guardados, todo sale
// como antes de la 188 (mismos campos y valores); lo nuevo va en `escalera`,
// `escalones`, `siguiente` y `cupones`.
//   · Sin escalones: la tarjeta de siempre (llena mientras el premio espera).
//   · Con escalones: `sellos` es la posición en la vuelta (saldo % meta): la
//     tarjeta vuelve a 0 aunque el premio final siga en la lista de cupones.
export function estadoVisitas(visitasBalance, config, filas = []) {
  const meta = Math.max(1, parseInt(config?.visitas_meta, 10) || 10);
  const visitas = Math.max(0, parseInt(visitasBalance, 10) || 0);
  const finales = Math.floor(visitas / meta);
  const info = premioVisitas(config);
  const intermedios = escalonesDe(config, meta);
  const guardados = (Array.isArray(filas) ? filas : []).map(cuponDeFila);
  const escalera = intermedios.length > 0;
  let sellos = Math.min(visitas, meta);
  let faltan = finales > 0 ? 0 : meta - visitas;
  let siguiente = null;
  if (escalera) {
    const posicion = visitas % meta;
    const prox = intermedios.find((s) => s.visitas > posicion) || { visitas: meta, premio: info, final: true };
    sellos = posicion;
    faltan = prox.visitas - posicion;
    siguiente = { visitas: prox.visitas, faltan, premio: prox.premio, final: !!prox.final };
  }
  return {
    visitas,
    meta,
    premios: finales + guardados.length,
    sellos,
    faltan,
    // El monto en pesos del cupón de tipo 'pesos' (183). Con otro tipo (187)
    // no hay un monto fijo: lo dice `premioInfo` y se calcula en la venta.
    premio: info.tipo === 'pesos' ? info.monto : 0,
    premioInfo: info,
    compraMinima: redondear2(config?.visitas_compra_minima),
    escalera,
    escalones: [
      ...intermedios.map((s) => ({ escalon: s.escalon, visitas: s.visitas, premio: s.premio })),
      { escalon: 'final', visitas: meta, premio: info, final: true },
    ],
    siguiente,
    // Primero los finales (el que se cobra si nadie elige), luego los de
    // escalón, del más viejo al más nuevo.
    cupones: [
      ...Array.from({ length: finales }, () => ({ id: 'final', visitas: meta, premio: info, final: true })),
      ...guardados,
    ],
  };
}

// ─── Escalera de premios (migración 188) ─────────────────────────────────────
// Hasta 3 escalones ANTES del premio final. Cada uno: { visitas, tipo, monto,
// porcentaje, tope, productos, nombre }. El final sigue en las columnas de
// siempre (183/187). Ver docs/rewards-escalera-premios.md.
export const ESCALONES_MAX = 3;
export const PRODUCTOS_POR_CUPON_MAX = 5;

/**
 * ¿La tarjeta se muestra con escalera? Con escalones, o con un cupón de
 * escalón guardado aunque el negocio ya los haya quitado. Sin eso, la tarjeta
 * (y los pases) de siempre. `v` = estadoVisitas.
 */
export function conEscalera(v) {
  return !!v && (!!v.escalera || (Array.isArray(v.cupones) && v.cupones.some((c) => !c.final)));
}

/** El siguiente premio { nombre, faltan, condicion }, o null con la tarjeta llena. */
export function siguientePremioDe(v) {
  if (v?.siguiente) return { nombre: v.siguiente.premio.nombre, faltan: v.siguiente.faltan, condicion: v.siguiente.premio.condicion || null };
  if (v?.faltan > 0) return { nombre: v.premioInfo?.nombre || '', faltan: v.faltan, condicion: v.premioInfo?.condicion || null };
  return null;
}

/** Los escalones válidos de la configuración, ordenados por visitas. */
export function escalonesDe(config, meta = Math.max(1, parseInt(config?.visitas_meta, 10) || 10)) {
  const crudos = Array.isArray(config?.visitas_escalones) ? config.visitas_escalones : [];
  return crudos
    .map((s) => ({ visitas: parseInt(s?.visitas, 10), crudo: s }))
    .filter((s) => Number.isInteger(s.visitas) && s.visitas >= 1 && s.visitas < meta)
    .sort((a, b) => a.visitas - b.visitas)
    .slice(0, ESCALONES_MAX)
    .map((s, i) => ({ escalon: i + 1, visitas: s.visitas, premio: armarPremio(s.crudo), crudo: s.crudo }));
}

/** Un cupón de escalón guardado, con su premio armado desde su foto. */
function cuponDeFila(f) {
  return {
    id: Number(f.id),
    escalon: Number(f.escalon),
    visitas: Number(f.visitas),
    premio: armarPremio(f.premio || {}),
    ganado_at: f.ganado_at || null,
    final: false,
  };
}

/** Los cupones de escalón vigentes (ni cobrados ni revocados) de una cuenta. */
export async function cuponesVigentes(ejecutor, accountId) {
  if (!accountId) return [];
  const { rows } = await (ejecutor || pool).query(
    `SELECT id, escalon, visitas, premio, ganado_at FROM rewards_cupones
      WHERE account_id = $1 AND canjeado_at IS NULL AND revocado_at IS NULL
      ORDER BY ganado_at, id`, [accountId]);
  return rows;
}

/** estadoVisitas de una cuenta, con sus cupones de escalón guardados. */
export async function estadoVisitasDeCuenta(cuenta, config, ejecutor = pool) {
  const filas = cuenta?.id ? await cuponesVigentes(ejecutor, cuenta.id) : [];
  return estadoVisitas(cuenta?.visitas_balance, config, filas);
}

/**
 * Da los cupones de los escalones que cruza el saldo al pasar de `anterior`
 * a `posterior` (una visita o un ajuste a mano). Cada cupón guarda la foto de
 * su premio. Devuelve los cupones creados (armados).
 */
async function darCuponesDeEscalon(client, { config, cuenta, programa, anterior, posterior, folio = null, movimientoId = null, sucursal = null }) {
  if (!config || !esModoVisitas(config)) return [];
  const meta = Math.max(1, parseInt(config?.visitas_meta, 10) || 10);
  const intermedios = escalonesDe(config, meta);
  if (!intermedios.length || !(posterior > anterior)) return [];
  const creados = [];
  for (let v = anterior + 1; v <= posterior; v++) {
    const posicion = v % meta;
    for (const s of intermedios) {
      if (s.visitas !== posicion) continue;
      const foto = fotoDeEscalon(s.crudo);
      const { rows: [fila] } = await client.query(
        `INSERT INTO rewards_cupones
           (tenant_id, account_id, escalon, visitas, premio, ganado_folio, ganado_movimiento_id, ganado_sucursal)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING id, escalon, visitas, premio, ganado_at`,
        [String(programa), cuenta.id, s.escalon, s.visitas, JSON.stringify(foto), folio, movimientoId, sucursal ? String(sucursal) : null]);
      creados.push(cuponDeFila(fila));
    }
  }
  return creados;
}

/** Solo lo que el tipo usa: es la foto que conserva el cupón. */
function fotoDeEscalon(s) {
  const tipo = TIPOS_PREMIO.includes(s?.tipo) ? s.tipo : 'pesos';
  const foto = { visitas: parseInt(s?.visitas, 10), tipo };
  if (tipo === 'pesos') foto.monto = redondear2(s?.monto);
  if (tipo === 'porcentaje') { foto.porcentaje = redondear2(s?.porcentaje); foto.tope = redondear2(s?.tope); }
  if (tipo === 'producto') foto.productos = (Array.isArray(s?.productos) ? s.productos : []).map((x) => String(x || '').trim()).filter(Boolean);
  const nombre = String(s?.nombre || '').trim();
  if (nombre) foto.nombre = nombre;
  return foto;
}

// ─── El premio de la tarjeta, a la medida (migración 187) ────────────────────
// Mario (4-dic): «deberíamos de ser capaces de editar los premios como
// queramos». Además del descuento en pesos (183): un porcentaje con tope o un
// producto del menú gratis, y un nombre propio para el cupón.
//
// Regla de oro: con 'pesos' y sin nombre propio (`clasico`), todo texto sale
// IGUAL que antes de la 187: la tarjeta, los pases (ninguna huella cambia),
// los WhatsApp y la caja. Solo cambia lo que el administrador cambie.
export const TIPOS_PREMIO = ['pesos', 'porcentaje', 'producto'];
export const PREMIO_NOMBRE_MAX = 40;

const dineroPremio = (n) => {
  const v = redondear2(n);
  return `$${Number.isInteger(v) ? v : v.toFixed(2)}`;
};
const porcentajeTexto = (n) => `${redondear2(n)}%`;

/** Mayúsculas, acentos y espacios fuera: «Café  Americano» = «cafe americano». */
export function claveProducto(nombre) {
  return String(nombre || '').normalize('NFD').replace(/\p{M}/gu, '')
    .toLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * El premio de la tarjeta de visitas tal como lo configuró el negocio:
 *   tipo       'pesos' | 'porcentaje' | 'producto'
 *   nombre     lo que ve el cliente («$100 de descuento», «15% de descuento»,
 *              «Café americano gratis», o el nombre propio del cupón)
 *   corto      lo que cabe en el último sello («$100», «15%», «GRATIS»)
 *   clasico    'pesos' sin nombre propio: los textos de siempre
 *   condicion  la letra chica: el tope del porcentaje o el producto
 */
export function premioVisitas(config) {
  return armarPremio({
    tipo: config?.visitas_premio_tipo,
    monto: config?.visitas_premio,
    porcentaje: config?.visitas_premio_porcentaje,
    tope: config?.visitas_premio_tope,
    // 188: el premio final puede valer por varios platillos.
    productos: productosDelPremio(config?.visitas_premio_productos, config?.visitas_premio_producto),
    nombre: config?.visitas_premio_nombre,
  });
}

/** Los platillos de un premio: la lista (188) si trae 2 o más, si no el de la 187. */
function productosDelPremio(lista, uno) {
  const limpios = (Array.isArray(lista) ? lista : []).map((x) => String(x || '').trim()).filter(Boolean);
  if (limpios.length >= 2) return limpios;
  const u = String(uno || limpios[0] || '').trim();
  return u ? [u] : [];
}

/** «A», «A o B», «A, B o C». */
function listaO(nombres) {
  if (nombres.length <= 1) return nombres[0] || '';
  return `${nombres.slice(0, -1).join(', ')} o ${nombres[nombres.length - 1]}`;
}

/**
 * Un premio (el final o el de un escalón) a partir de sus datos crudos:
 * { tipo, monto, porcentaje, tope, productos, nombre }. Con un solo platillo
 * sale exactamente como el premio de la 187; con varios, `producto` es la
 * lista legible («Chilaquiles Sencillos o Chilaquiles Mixtos») y `productos`
 * el arreglo para emparejar con la venta.
 */
export function armarPremio(datos) {
  const tipo = TIPOS_PREMIO.includes(datos?.tipo) ? datos.tipo : 'pesos';
  const monto = redondear2(datos?.monto);
  const porcentaje = redondear2(datos?.porcentaje);
  const tope = redondear2(datos?.tope);
  const lista = (Array.isArray(datos?.productos) ? datos.productos : []).map((x) => String(x || '').trim()).filter(Boolean);
  const producto = listaO(lista);
  const propio = String(datos?.nombre || '').trim().slice(0, PREMIO_NOMBRE_MAX);
  let auto, corto, condicion = null;
  if (tipo === 'porcentaje') {
    auto = `${porcentajeTexto(porcentaje)} de descuento`;
    corto = porcentajeTexto(porcentaje);
    if (tope > 0) condicion = `Hasta ${dineroPremio(tope)} de descuento.`;
  } else if (tipo === 'producto') {
    auto = `${producto} gratis`;
    corto = 'GRATIS';
    condicion = `Pide ${producto} en caja y no se cobra.`;
  } else {
    auto = `${dineroPremio(monto)} de descuento`;
    corto = dineroPremio(monto);
  }
  return {
    tipo,
    nombre: propio || auto,
    corto,
    clasico: tipo === 'pesos' && !propio,
    condicion,
    monto: tipo === 'pesos' ? monto : null,
    porcentaje: tipo === 'porcentaje' ? porcentaje : null,
    tope: tipo === 'porcentaje' ? tope : null,
    producto: tipo === 'producto' ? producto : null,
    // 188: solo con varios platillos (con uno, el objeto es el de la 187).
    ...(tipo === 'producto' && lista.length > 1 ? { productos: lista } : {}),
  };
}

/** Los platillos con los que se empareja un cupón de producto. */
export function productosDeCupon(p) {
  if (Array.isArray(p?.productos) && p.productos.length) return p.productos;
  return p?.producto ? [p.producto] : [];
}

/** «cupón de $100» (el de siempre) o «cupón «Café americano gratis»». */
export function cuponDe(p) {
  return p?.clasico ? `cupón de ${p.corto}` : `cupón «${p?.nombre || ''}»`;
}

/** «un cupón de $100 de descuento» (el de siempre) o «el cupón «…»». */
export function unCuponDe(p) {
  return p?.clasico ? `un cupón de ${p.corto} de descuento` : `el cupón «${p?.nombre || ''}»`;
}

/**
 * Cuánto descuenta el premio en ESTA venta. `venta` = { total, items }, con
 * los renglones como los guarda el servidor (nombre, cantidad,
 * precio_unitario, precio_base). Devuelve { monto, cabe, motivo }.
 *   pesos       el monto completo, o no se cobra (como desde la 183).
 *   porcentaje  el % de la suma de los productos, sin pasar del tope ni de
 *               la venta.
 *   producto    el precio de menú de UNA pieza de ese producto (los extras
 *               se cobran); si no está en la venta, no se cobra.
 */
export function montoPremioEnVenta(p, venta) {
  const total = Math.max(0, Number(venta?.total) || 0);
  const items = Array.isArray(venta?.items) ? venta.items : [];
  if (p.tipo === 'porcentaje') {
    const suma = items.reduce((s, it) =>
      s + (Number(it?.precio_unitario) || 0) * Math.max(1, parseInt(it?.cantidad, 10) || 1), 0);
    const base = items.length ? suma : total;
    const monto = redondear2(Math.min(base * (Number(p.porcentaje) || 0) / 100, p.tope > 0 ? p.tope : Infinity, total));
    return monto > 0 ? { monto, cabe: true } : { monto: 0, cabe: false, motivo: 'La venta está en $0' };
  }
  if (p.tipo === 'producto') {
    // Por platillo, el precio de una pieza (el mayor de sus renglones, como
    // desde la 187). Con varios platillos en la venta (188), el más barato.
    const claves = new Set(productosDeCupon(p).map(claveProducto).filter(Boolean));
    const porPlatillo = new Map();
    for (const it of items) {
      const clave = claveProducto(it?.nombre);
      if (!clave || !claves.has(clave)) continue;
      const base = Number(it?.precio_base);
      const unitario = Number(it?.precio_unitario);
      const v = Number.isFinite(base) && base > 0 ? base : (Number.isFinite(unitario) ? unitario : 0);
      if (v > (porPlatillo.get(clave) || 0)) porPlatillo.set(clave, v);
    }
    const validos = [...porPlatillo.values()].filter((v) => v > 0);
    const precio = validos.length ? Math.min(...validos) : 0;
    if (!(precio > 0)) return { monto: 0, cabe: false, motivo: `Agrega ${p.producto} a la venta para usar el cupón` };
    const monto = redondear2(Math.min(precio, total));
    return monto > 0 ? { monto, cabe: true } : { monto: 0, cabe: false, motivo: 'La venta está en $0' };
  }
  const monto = redondear2(p.monto);
  return total + 0.009 >= monto
    ? { monto, cabe: true }
    : { monto, cabe: false, motivo: `El cupón es de ${dineroPremio(monto)}: la compra debe ser de al menos esa cantidad` };
}

/** El precio de menú de un producto en una sucursal, por nombre (o null). */
/** Los precios de menú de una sucursal, por clave de producto (una lectura). */
async function preciosMenuPorClave(negocioId) {
  const { rows } = await pool.query(
    `SELECT nombre, precio, disponible FROM menu_productos WHERE negocio_id = $1`, [negocioId]);
  const mejores = new Map();
  for (const r of rows) {
    const clave = claveProducto(r.nombre);
    if (!clave) continue;
    const precio = Number(r.precio);
    if (!Number.isFinite(precio) || precio <= 0) continue;
    // Un producto disponible gana sobre uno apagado con el mismo nombre.
    const mejor = mejores.get(clave);
    if (!mejor || (r.disponible !== false && mejor.disponible === false)) mejores.set(clave, { precio, disponible: r.disponible });
  }
  return new Map([...mejores].map(([k, v]) => [k, redondear2(v.precio)]));
}

/**
 * Cuánto descuenta un cupón en la caja, ANTES de que exista la venta: con los
 * nombres del carrito y el precio de menú de la sucursal (nunca el de la
 * pantalla). Con varios platillos del cupón en el carrito, el más barato.
 */
async function calculoCuponEnCaja(p, total, productosCarrito, precios) {
  if (p.tipo !== 'producto') return montoPremioEnVenta(p, { total, items: [] });
  const enCarrito = new Set((Array.isArray(productosCarrito) ? productosCarrito : []).map(claveProducto));
  const presentes = productosDeCupon(p).filter((n) => enCarrito.has(claveProducto(n)));
  if (!presentes.length) return { monto: 0, cabe: false, motivo: `Agrega ${p.producto} a la venta para usar el cupón` };
  const items = presentes
    .map((n) => ({ nombre: n, precio_base: precios.get(claveProducto(n)), cantidad: 1 }))
    .filter((it) => it.precio_base != null);
  if (!items.length) return { monto: 0, cabe: false, motivo: `${listaO(presentes)} no está en el menú de esta sucursal` };
  return montoPremioEnVenta(p, { total, items });
}

// ─── Identidad: inscrito e identificado (saneamiento, fase 3) ────────────────
// Decisión de Mario (21-nov): «Rewards NO se da a todos: solo acumula un
// cliente inscrito e identificado». Y del prompt: «Comprar no inscribe» y
// «que lo decida el servidor, no la pantalla». Todo eso vive aquí.
export class RewardsError extends Error {
  constructor(mensaje, codigo, status = 400) {
    super(mensaje); this.codigo = codigo; this.status = status;
  }
}

/**
 * El teléfono de Rewards: los últimos 10 dígitos, con la misma regla que la
 * Lista (clientesNegocio.normalizarTelefonoCliente): de 10 a 13 dígitos. Y
 * además sin letras: el registro técnico del mostrador (`pos-` + 12
 * hexadecimales) o el de Rappi (`rappi-…`) no son un cliente aunque por
 * casualidad tuvieran diez cifras. null si no identifica a nadie.
 */
export function telefonoRewards(valor) {
  const s = String(valor == null ? '' : valor).trim();
  if (!s || /[^\d\s+().-]/.test(s)) return null;
  const d = s.replace(/\D/g, '');
  if (d.length < 10 || d.length > 13) return null;
  return d.slice(-10);
}

// Una cuenta guardada identifica a una persona si su teléfono son solo
// dígitos (10, o 52/521 + 10). El genérico `pos-…` nunca cumple.
const SQL_CUENTA_IDENTIFICABLE = (a) => `${a}.telefono ~ '^[0-9]{10,13}$'`;
const SQL_TEL10 = (a) => `right(${a}.telefono, 10)`;

/**
 * La condición ÚNICA de «cuenta que cuenta» (punto 16): activa, de una
 * persona identificable, que no es un teléfono del negocio ni un cliente
 * marcado como interno. Rewards (resumen, lista) y la Lista de Clientes la
 * usan las dos, así que no pueden dar cifras distintas.
 */
// Con un programa compartido (186), el teléfono o el cliente interno de
// CUALQUIER sucursal del grupo queda fuera: no solo los de la dueña.
export function sqlCuentaVigente(a = 'a') {
  return `${a}.activo AND ${SQL_CUENTA_IDENTIFICABLE(a)}
    AND NOT EXISTS (SELECT 1 FROM negocio_telefonos_propios tp
                     WHERE tp.negocio_id::text IN ${sqlNegociosDelPrograma(`${a}.tenant_id`)}
                       AND tp.activo AND tp.telefono = ${SQL_TEL10(a)})
    AND NOT EXISTS (SELECT 1 FROM clientes_negocio cn
                     WHERE cn.negocio_id::text IN ${sqlNegociosDelPrograma(`${a}.tenant_id`)}
                       AND cn.es_interno AND cn.telefono = ${SQL_TEL10(a)})`;
}

/**
 * Una fila por PERSONA de Rewards del negocio (param = tenant_id como texto):
 * dos cuentas del mismo número en formatos distintos son una persona. Es
 * inscrita si cualquiera de sus cuentas lo está.
 */
export function sqlPersonasRewards(param = '$1') {
  return `SELECT ${SQL_TEL10('a')} AS tel10,
                 bool_or(a.inscrito_at IS NOT NULL) AS inscrito,
                 min(a.inscrito_at) AS inscrito_at,
                 COALESCE(sum(a.puntos_balance), 0)::int AS saldo,
                 COALESCE(sum(a.puntos_acumulados_total), 0)::int AS acumulado,
                 COALESCE(sum(a.visitas_balance), 0)::int AS visitas,
                 count(*)::int AS cuentas,
                 min(a.created_at) AS alta
            FROM rewards_accounts a
           WHERE a.tenant_id = ${param} AND ${sqlCuentaVigente('a')}
           GROUP BY ${SQL_TEL10('a')}`;
}

// Por qué no puede acumular (ni inscribirse) un número: null si puede.
// `programa` es el tenant del programa: revisa todas sus sucursales.
async function motivoNoElegible(ejecutor, programa, tel10) {
  const { rows: [r] } = await ejecutor.query(
    `SELECT EXISTS (SELECT 1 FROM negocio_telefonos_propios
                     WHERE negocio_id::text IN ${sqlNegociosDelPrograma('$1::text')} AND telefono = $2 AND activo) AS propio,
            EXISTS (SELECT 1 FROM clientes_negocio
                     WHERE negocio_id::text IN ${sqlNegociosDelPrograma('$1::text')} AND telefono = $2 AND es_interno) AS interno`,
    [String(programa), tel10]);
  if (r?.propio) return 'TELEFONO_DEL_NEGOCIO';
  if (r?.interno) return 'CLIENTE_INTERNO';
  return null;
}

/**
 * La cuenta ACTIVA de una persona en este negocio, sin importar el formato en
 * que quedó guardado su teléfono (10 dígitos o 521…). Si hay dos (el mismo
 * número en dos formatos, hasta que el script de saneamiento las fusione),
 * gana la inscrita, luego la de 10 dígitos, luego la más vieja.
 */
async function resolverCuenta(ejecutor, tenantId, tel10, { bloquear = false } = {}) {
  const { rows } = await ejecutor.query(
    `SELECT * FROM rewards_accounts a
      WHERE a.tenant_id = $1 AND a.activo AND ${SQL_CUENTA_IDENTIFICABLE('a')} AND ${SQL_TEL10('a')} = $2
      ORDER BY (a.inscrito_at IS NOT NULL) DESC, (a.telefono = $2) DESC, a.created_at, a.id
      LIMIT 1 ${bloquear ? 'FOR UPDATE' : ''}`,
    [String(tenantId), tel10]);
  return rows[0] || null;
}

async function anotarBitacora(ejecutor, { tenantId, accountId, accion, antes = null, despues = null, motivo = null, usuario = null, lote = null }) {
  const { rows: [b] } = await ejecutor.query(
    `INSERT INTO rewards_bitacora (tenant_id, account_id, accion, lote, antes, despues, motivo, usuario)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
    [String(tenantId), accountId, accion, lote, antes && JSON.stringify(antes), despues && JSON.stringify(despues), motivo, usuario]);
  return b.id;
}

export const ORIGENES_INSCRIPCION = ['caja', 'tienda', 'whatsapp', 'admin'];

/**
 * Inscripción EXPLÍCITA (punto 11): nombre y teléfono, desde caja, tienda o
 * WhatsApp. Es la única forma de que una persona empiece a acumular.
 *
 *   · Si ya tenía una cuenta «sin inscribir» (nació al comprar antes de esta
 *     fase), se inscribe ESA cuenta y conserva sus puntos.
 *   · Un teléfono del negocio o un cliente interno no se inscribe (409).
 *   · Asegura la fila del cliente en la Lista (clientes_negocio), para que
 *     Rewards y la Lista cuenten a las mismas personas.
 *   · Todo en una transacción, con su renglón en la bitácora.
 *
 * Devuelve { cuenta, nueva, yaInscrito }.
 */
export async function inscribirCliente({ negocioId, telefono, nombre, origen, usuario = null }) {
  // `negocio` es la sucursal donde se inscribe (su Lista de Clientes);
  // `tenantId` es el programa (186): ahí vive la cuenta.
  const negocio = typeof negocioId === 'string' ? negocioId.trim() : '';
  if (!negocio) throw new RewardsError('Sin negocio', 'SIN_NEGOCIO', 401);
  if (!ORIGENES_INSCRIPCION.includes(origen)) throw new RewardsError('Origen de inscripción inválido', 'ORIGEN_INVALIDO');
  const tel10 = telefonoRewards(telefono);
  if (!tel10) throw new RewardsError('El teléfono debe tener 10 dígitos', 'TELEFONO_INVALIDO');
  const nom = String(nombre == null ? '' : nombre).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100);
  if (nom.length < 2) throw new RewardsError('Escribe el nombre del cliente', 'NOMBRE_REQUERIDO');
  const tenantId = await programaRewards(negocio);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const motivo = await motivoNoElegible(client, tenantId, tel10);
    if (motivo === 'TELEFONO_DEL_NEGOCIO') {
      throw new RewardsError('Ese número es del negocio: no se inscribe en Rewards', motivo, 409);
    }
    if (motivo === 'CLIENTE_INTERNO') {
      throw new RewardsError('Ese cliente está marcado como interno: no se inscribe en Rewards', motivo, 409);
    }

    // La Lista: una persona por (negocio, teléfono). Importación dinámica a
    // propósito: clientesNegocio ya importa este archivo. Si la persona ya
    // estaba en la Lista con nombre, ese nombre se respeta: lo que se teclea
    // en caja no pisa lo que el cliente escribió en la tienda.
    const { obtenerOCrearCliente } = await import('./clientesNegocio.js');
    const { rows: [enLista] } = await client.query(
      'SELECT nombre FROM clientes_negocio WHERE negocio_id::text = $1 AND telefono = $2', [negocio, tel10]);
    const filaLista = await obtenerOCrearCliente({
      negocioId: negocio, telefono: tel10, nombre: enLista?.nombre ? null : nom, origen: 'rewards',
    }, client);

    let cuenta = await resolverCuenta(client, tenantId, tel10, { bloquear: true });
    let nueva = false;
    if (!cuenta) {
      // La FK rewards_accounts.telefono -> clientes(telefono) exige la fila
      // en la tabla vieja de clientes (DO NOTHING: nunca mueve ni renombra).
      await asegurarClienteParaRewards(client, tel10, nom, negocio);
      const { rows: [creada] } = await client.query(
        `INSERT INTO rewards_accounts (telefono, tenant_id, nombre, cliente_id, inscrito_at, inscripcion_origen, inscrito_por)
         VALUES ($1, $2, $3, $4, NOW(), $5, $6)
         ON CONFLICT (telefono, tenant_id) DO NOTHING
         RETURNING *`,
        [tel10, tenantId, nom, filaLista?.id || null, origen, usuario]);
      if (creada) {
        cuenta = creada; nueva = true;
        await anotarBitacora(client, {
          tenantId, accountId: creada.id, accion: 'inscripcion', usuario,
          despues: { telefono: tel10, nombre: nom, origen, nueva: true, ...(negocio !== tenantId ? { sucursal: negocio } : {}) },
        });
      } else {
        // O alguien la inscribió en este mismo instante (y ya se ve), o el
        // número tiene una cuenta dada de baja que no se revive desde aquí.
        cuenta = await resolverCuenta(client, tenantId, tel10, { bloquear: true });
        if (!cuenta) {
          throw new RewardsError('Esa cuenta de Rewards está dada de baja: revísala con el administrador', 'CUENTA_INACTIVA', 409);
        }
      }
    }

    let yaInscrito = false;
    if (!nueva) {
      if (cuenta.inscrito_at) {
        yaInscrito = true;
        if (cuenta.nombre !== nom) {
          const { rows: [c] } = await client.query(
            'UPDATE rewards_accounts SET nombre = $2, updated_at = NOW() WHERE id = $1 RETURNING *', [cuenta.id, nom]);
          cuenta = c;
        }
      } else {
        const antes = { nombre: cuenta.nombre, inscrito_at: null, puntos_balance: cuenta.puntos_balance };
        const { rows: [c] } = await client.query(
          `UPDATE rewards_accounts
              SET inscrito_at = NOW(), inscripcion_origen = $2, inscrito_por = $3, nombre = $4, updated_at = NOW()
            WHERE id = $1 RETURNING *`,
          [cuenta.id, origen, usuario, nom]);
        cuenta = c;
        await anotarBitacora(client, {
          tenantId, accountId: c.id, accion: 'inscripcion', usuario, antes,
          despues: { nombre: nom, origen, puntos_balance: c.puntos_balance, nueva: false, ...(negocio !== tenantId ? { sucursal: negocio } : {}) },
        });
      }
    }
    await client.query('COMMIT');
    if (!yaInscrito) console.log(`[Rewards] Inscripción (${origen}) cuenta ${cuenta.id} — negocio ${negocio}${negocio !== tenantId ? ` (programa ${tenantId})` : ''}`);
    return { cuenta, nueva, yaInscrito };
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

// ─── Cálculo central de puntos ────────────────────────────────────────────────
// ÚNICA fuente de verdad para el cálculo de puntos.
// El frontend solo muestra estimaciones; el backend valida y persiste.
//
// Fórmula: floor(totalElegible / config.monto_por_punto)
// Ejemplo con monto_por_punto=10:
//   $189 → floor(189/10) = 18 puntos
//   $486 → floor(486/10) = 48 puntos
//   $99  → floor(99/10)  =  9 puntos
export function calcularPuntos(totalElegible, config) {
  if (!config || !config.activo) return 0;
  if (!totalElegible || totalElegible <= 0) return 0;
  const monto = parseFloat(config.monto_por_punto);
  if (!monto || monto <= 0) return 0;
  return Math.floor(totalElegible / monto);
}

// ─── Configuración ────────────────────────────────────────────────────────────
// La configuración del PROGRAMA del negocio (186): una sucursal unida lee la
// de la dueña, y la suya queda guardada sin usarse.
export async function obtenerConfig(tenantId = DEFAULT_TENANT) {
  const { rows } = await pool.query(
    'SELECT * FROM rewards_config WHERE tenant_id = $1',
    [await programaRewards(tenantId)]
  );
  return normalizarFilaConfig(rows[0]) || null;
}

const CAMPOS_VISITAS = ['modo', 'visitas_meta', 'visitas_premio', 'visitas_compra_minima',
  // 187: el premio a la medida.
  'visitas_premio_tipo', 'visitas_premio_porcentaje', 'visitas_premio_tope',
  'visitas_premio_producto', 'visitas_premio_nombre',
  // 188: la escalera y los varios platillos del premio final.
  'visitas_escalones', 'visitas_premio_productos'];

const CAMPOS_CONFIG_PERMITIDOS = [
  'nombre_programa','activo','monto_por_punto','puntos_por_peso',
  'canje_minimo','canal_mostrador','canal_whatsapp','canal_telefono',
  'canal_rappi','canal_tienda','vigencia_dias', ...CAMPOS_VISITAS,
];

/**
 * Los campos del modo visitas que vienen en `datos`, ya validados. Un valor
 * fuera de rango se rechaza con su motivo (no se recorta a escondidas): un
 * error de captura no puede regalar premios ni dejarlos inalcanzables.
 */
export function normalizarConfigVisitas(datos) {
  const r = {};
  const d = datos || {};
  if ('modo' in d) {
    if (!MODOS_REWARDS.includes(d.modo)) throw new RewardsError('El programa es por «puntos» o por «visitas»', 'MODO_INVALIDO');
    r.modo = d.modo;
  }
  if ('visitas_meta' in d) {
    const n = Number(d.visitas_meta);
    if (!Number.isInteger(n) || n < 2 || n > 50) throw new RewardsError('Las visitas para el premio van de 2 a 50', 'VISITAS_META_INVALIDA');
    r.visitas_meta = n;
  }
  if ('visitas_premio' in d) {
    const n = redondear2(d.visitas_premio);
    if (!(n > 0) || n > 100000) throw new RewardsError('El premio debe ser de más de $0', 'VISITAS_PREMIO_INVALIDO');
    r.visitas_premio = n;
  }
  if ('visitas_compra_minima' in d) {
    const n = Number(d.visitas_compra_minima);
    if (!Number.isFinite(n) || n < 0 || n > 100000) throw new RewardsError('La compra mínima para contar una visita no es válida', 'VISITAS_MINIMA_INVALIDA');
    r.visitas_compra_minima = redondear2(n);
  }
  // 187: el tipo de premio. Lo que el tipo necesita viene en el MISMO
  // guardado (el panel manda todo junto); la CHECK de la base lo respalda.
  // Lo que un tipo no usa se guarda tal cual: regresar a ese tipo lo recupera.
  const vacio = (v) => v === null || v === undefined || String(v).trim() === '';
  if ('visitas_premio_porcentaje' in d) {
    if (vacio(d.visitas_premio_porcentaje)) r.visitas_premio_porcentaje = null;
    else {
      const n = redondear2(d.visitas_premio_porcentaje);
      if (!(n >= 1 && n <= 100)) throw new RewardsError('El porcentaje del cupón va de 1 a 100', 'PREMIO_PORCENTAJE_INVALIDO');
      r.visitas_premio_porcentaje = n;
    }
  }
  if ('visitas_premio_tope' in d) {
    if (vacio(d.visitas_premio_tope)) r.visitas_premio_tope = null;
    else {
      const n = redondear2(d.visitas_premio_tope);
      if (!(n > 0) || n > 100000) throw new RewardsError('El tope del cupón debe ser de más de $0', 'PREMIO_TOPE_INVALIDO');
      r.visitas_premio_tope = n;
    }
  }
  if ('visitas_premio_producto' in d) {
    const t = vacio(d.visitas_premio_producto) ? null : String(d.visitas_premio_producto).trim().replace(/\s+/g, ' ');
    if (t && t.length > 150) throw new RewardsError('El nombre del producto es demasiado largo', 'PREMIO_PRODUCTO_INVALIDO');
    r.visitas_premio_producto = t;
  }
  if ('visitas_premio_nombre' in d) {
    const t = vacio(d.visitas_premio_nombre) ? null : String(d.visitas_premio_nombre).trim().replace(/\s+/g, ' ');
    if (t && t.length > PREMIO_NOMBRE_MAX) throw new RewardsError(`El nombre del cupón es de máximo ${PREMIO_NOMBRE_MAX} letras`, 'PREMIO_NOMBRE_INVALIDO');
    r.visitas_premio_nombre = t;
  }
  // 188: varios platillos en el premio final. Con uno solo se guarda como
  // siempre (visitas_premio_producto) y la lista queda vacía: así un negocio
  // con un platillo sigue idéntico. Con 2 a 5, la lista, y el primero también
  // en visitas_premio_producto (lo pide la CHECK de la 187).
  if ('visitas_premio_productos' in d) {
    const lista = normalizarListaProductos(d.visitas_premio_productos, 'PREMIO_PRODUCTOS_INVALIDOS');
    if (lista.length >= 2) {
      r.visitas_premio_productos = lista;
      r.visitas_premio_producto = lista[0];
    } else {
      r.visitas_premio_productos = null;
      if (lista.length === 1) r.visitas_premio_producto = lista[0];
    }
  }
  if ('visitas_escalones' in d) r.visitas_escalones = normalizarEscalones(d.visitas_escalones);
  if ('visitas_premio_tipo' in d) {
    if (!TIPOS_PREMIO.includes(d.visitas_premio_tipo)) throw new RewardsError('El cupón es en pesos, en porcentaje o un producto gratis', 'PREMIO_TIPO_INVALIDO');
    r.visitas_premio_tipo = d.visitas_premio_tipo;
    if (d.visitas_premio_tipo === 'porcentaje' && (r.visitas_premio_porcentaje == null || r.visitas_premio_tope == null)) {
      throw new RewardsError('Un cupón de porcentaje necesita el porcentaje y el tope en pesos', 'PREMIO_PORCENTAJE_INCOMPLETO');
    }
    if (d.visitas_premio_tipo === 'producto' && !r.visitas_premio_producto) {
      throw new RewardsError('Elige el producto que sale gratis', 'PREMIO_PRODUCTO_FALTA');
    }
  }
  return r;
}

/** De 0 a 5 platillos, sin repetir (sin acentos ni mayúsculas). */
function normalizarListaProductos(valor, codigo) {
  if (valor === null || valor === undefined || valor === '') return [];
  if (!Array.isArray(valor)) throw new RewardsError('Los platillos del cupón van en una lista', codigo);
  const lista = [];
  const vistos = new Set();
  for (const x of valor) {
    const t = String(x ?? '').trim().replace(/\s+/g, ' ');
    if (!t) continue;
    if (t.length > 150) throw new RewardsError('El nombre del platillo es demasiado largo', codigo);
    const clave = claveProducto(t);
    if (vistos.has(clave)) continue;
    vistos.add(clave);
    lista.push(t);
  }
  if (lista.length > PRODUCTOS_POR_CUPON_MAX) {
    throw new RewardsError(`Un cupón vale por máximo ${PRODUCTOS_POR_CUPON_MAX} platillos`, codigo);
  }
  return lista;
}

/**
 * Los escalones antes del premio final (188), ya validados: de 0 a 3, con
 * visitas distintas y en orden. Que queden ANTES de la meta lo revisa
 * actualizarConfig, que conoce la meta guardada. Devuelve null sin escalones.
 */
export function normalizarEscalones(valor) {
  if (valor === null || valor === undefined || valor === '') return null;
  if (!Array.isArray(valor)) throw new RewardsError('Los escalones van en una lista', 'ESCALONES_INVALIDOS');
  if (valor.length > ESCALONES_MAX) {
    throw new RewardsError(`Puedes poner hasta ${ESCALONES_MAX} premios antes del final`, 'ESCALONES_INVALIDOS');
  }
  const vacio = (v) => v === null || v === undefined || String(v).trim() === '';
  const salida = valor.map((s, i) => {
    const n = i + 1;
    const visitas = Number(s?.visitas);
    if (!Number.isInteger(visitas) || visitas < 1 || visitas > 49) {
      throw new RewardsError(`Premio ${n}: las visitas van de 1 a 49`, 'ESCALON_VISITAS_INVALIDAS');
    }
    if (!TIPOS_PREMIO.includes(s?.tipo)) {
      throw new RewardsError(`Premio ${n}: es en pesos, en porcentaje o un platillo gratis`, 'ESCALON_TIPO_INVALIDO');
    }
    const e = { visitas, tipo: s.tipo };
    if (s.tipo === 'pesos') {
      const m = redondear2(s.monto);
      if (!(m > 0) || m > 100000) throw new RewardsError(`Premio ${n}: el descuento debe ser de más de $0`, 'ESCALON_MONTO_INVALIDO');
      e.monto = m;
    } else if (s.tipo === 'porcentaje') {
      const p = redondear2(s.porcentaje);
      if (!(p >= 1 && p <= 100)) throw new RewardsError(`Premio ${n}: el porcentaje va de 1 a 100`, 'ESCALON_PORCENTAJE_INVALIDO');
      const t = redondear2(s.tope);
      if (vacio(s.tope) || !(t > 0) || t > 100000) throw new RewardsError(`Premio ${n}: el porcentaje necesita su tope en pesos`, 'ESCALON_TOPE_INVALIDO');
      e.porcentaje = p;
      e.tope = t;
    } else {
      const lista = normalizarListaProductos(s.productos, 'ESCALON_PRODUCTO_INVALIDO');
      if (!lista.length) throw new RewardsError(`Premio ${n}: elige el platillo que sale gratis`, 'ESCALON_PRODUCTO_FALTA');
      e.productos = lista;
    }
    if (!vacio(s.nombre)) {
      const t = String(s.nombre).trim().replace(/\s+/g, ' ');
      if (t.length > PREMIO_NOMBRE_MAX) throw new RewardsError(`Premio ${n}: el nombre es de máximo ${PREMIO_NOMBRE_MAX} letras`, 'ESCALON_NOMBRE_INVALIDO');
      e.nombre = t;
    }
    return e;
  });
  salida.sort((a, b) => a.visitas - b.visitas);
  for (let i = 1; i < salida.length; i++) {
    if (salida[i].visitas === salida[i - 1].visitas) {
      throw new RewardsError('Dos premios no pueden caer en la misma visita', 'ESCALON_VISITAS_REPETIDAS');
    }
  }
  return salida.length ? salida : null;
}

/**
 * Guarda la configuración de Rewards de un negocio. UPSERT, no UPDATE.
 *
 * EL FALLO QUE ESTO ARREGLA (confirmado en producción): esto era un
 * `UPDATE ... WHERE tenant_id = $1` a secas. El único INSERT de
 * `rewards_config` en todo el código vive en `initDB` con el slug
 * 'nonna-maye' escrito a mano, así que CUALQUIER otro negocio nunca tenía
 * fila. El UPDATE afectaba 0 renglones, nadie miraba `rowCount`, la ruta
 * respondía `{ok:true}` y el panel pintaba «✓ Guardado». El operador
 * configuraba su programa, leía que se había guardado, y no se guardaba
 * nada — ni forma de enterarse. Rewards quedaba inalcanzable para todo
 * negocio nuevo (Mapolato Obispado, entre otros).
 *
 * Por qué `ON CONFLICT (tenant_id)` y no un SELECT previo: dos guardados
 * simultáneos del mismo negocio (doble clic, dos pestañas) pasarían los dos
 * el "¿existe?" y los dos intentarían INSERT; el segundo reventaría contra
 * la UNIQUE. Con el upsert la base resuelve la carrera y quedan una fila y
 * un solo resultado. La identidad es `tenant_id` -- la UNIQUE real, la misma
 * en producción y en local -- y no se inventa otra: `negocio_id` existe como
 * columna nullable pero no es única y nadie la lee.
 *
 * Columnas OMITIDAS en un alta toman los DEFAULT de la tabla, que son los de
 * fábrica del programa. En particular `canal_tienda` nace en FALSE: guardar
 * la configuración nunca puede encender Rewards en la tienda por accidente.
 *
 * Crear la fila NO otorga nada comercialmente: el entitlement vive en
 * `negocio_modulos` y lo sigue exigiendo `requireModulo('rewards')` en la
 * ruta y `obtenerEstadoModulo` en acumulación y canje. Configuración y
 * contratación siguen separadas.
 *
 * Devuelve la fila REALMENTE persistida (RETURNING), o null si no había ni
 * un campo válido que guardar. El llamador no debe dar por bueno un guardado
 * sin mirar este valor.
 */
//
// Vencimiento (punto 15): `vigencia_dias` NULL = apagado (así nace). El panel
// lo pide en meses y manda días (meses × 30). Fuera de 30 a 3,650 días se
// rechaza: un error de captura no puede vencer los puntos de todos mañana.
// `vigencia_desde` es desde cuándo cuenta el plazo: el día en que se
// encendió, o el día en que el programa volvió a encenderse. Así ni encender
// el vencimiento ni reanudar un programa en pausa vencen a nadie de golpe.
export const VIGENCIA_DIAS_MIN = 30;
export const VIGENCIA_DIAS_MAX = 3650;

export function normalizarVigenciaDias(valor) {
  if (valor === null || valor === undefined || valor === '' || valor === false || Number(valor) === 0) return null;
  const n = Number(valor);
  if (!Number.isInteger(n) || n < VIGENCIA_DIAS_MIN || n > VIGENCIA_DIAS_MAX) {
    throw new RewardsError(`El vencimiento debe ser de ${VIGENCIA_DIAS_MIN / 30} a ${VIGENCIA_DIAS_MAX / 30} meses, o apagado`, 'VIGENCIA_INVALIDA');
  }
  return n;
}

// Con un programa compartido (186), guardar desde cualquier sucursal cambia la
// configuración de todas: es una sola. El panel lo avisa en Rewards › Config.
export async function actualizarConfig(negocioId = DEFAULT_TENANT, datos) {
  const campos = Object.keys(datos || {}).filter(c => CAMPOS_CONFIG_PERMITIDOS.includes(c));
  // Sin ningún campo reconocible no se crea nada: un cuerpo vacío o con
  // basura no puede dar de alta una configuración por la puerta de atrás.
  if (!campos.length) return null;
  const tenantId = await programaRewards(negocioId);

  const limpio = { ...datos };
  if (campos.includes('vigencia_dias')) limpio.vigencia_dias = normalizarVigenciaDias(datos.vigencia_dias);
  Object.assign(limpio, normalizarConfigVisitas(
    Object.fromEntries(campos.filter((c) => CAMPOS_VISITAS.includes(c)).map((c) => [c, datos[c]]))));

  // jsonb (188): pg mandaría un arreglo de JS como arreglo de Postgres.
  for (const c of ['visitas_escalones', 'visitas_premio_productos']) {
    if (campos.includes(c)) limpio[c] = limpio[c] == null ? null : JSON.stringify(limpio[c]);
  }
  // Lo que normalizarConfigVisitas derivó (el primer platillo de la lista)
  // también se guarda aunque no viniera en `datos`.
  if (campos.includes('visitas_premio_productos') && !campos.includes('visitas_premio_producto')
      && limpio.visitas_premio_producto !== undefined) {
    campos.push('visitas_premio_producto');
  }

  const valores = campos.map(c => limpio[c]);
  const columnas = ['tenant_id', ...campos].join(', ');
  const marcadores = ['$1', ...campos.map((_, i) => `$${i + 2}`)].join(', ');
  const set = campos.map((c, i) => `${c} = $${i + 2}`).join(', ');

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: [previa] } = await client.query(
      'SELECT activo, vigencia_dias, vigencia_desde, visitas_meta, visitas_escalones FROM rewards_config WHERE tenant_id = $1 FOR UPDATE', [tenantId]);
    // 188: cada escalón va ANTES del premio final. Se revisa con la meta y
    // los escalones que quedarían guardados (los nuevos o los de antes).
    if (campos.includes('visitas_escalones') || campos.includes('visitas_meta')) {
      const meta = campos.includes('visitas_meta') ? limpio.visitas_meta : (parseInt(previa?.visitas_meta, 10) || 10);
      const escalones = campos.includes('visitas_escalones')
        ? (limpio.visitas_escalones == null ? [] : JSON.parse(limpio.visitas_escalones))
        : (Array.isArray(previa?.visitas_escalones) ? previa.visitas_escalones : []);
      const fuera = escalones.find((s) => !(parseInt(s?.visitas, 10) < meta));
      if (fuera) {
        throw new RewardsError(`El premio de la visita ${fuera.visitas} debe ir antes del premio final (visita ${meta})`, 'ESCALON_FUERA_DE_META');
      }
    }
    const { rows: [guardada] } = await client.query(
      `INSERT INTO rewards_config (${columnas})
       VALUES (${marcadores})
       ON CONFLICT (tenant_id) DO UPDATE SET ${set}, updated_at = NOW()
       RETURNING *`,
      [tenantId, ...valores]
    );
    let config = guardada;
    if (config) {
      const encendida = (Number(config.vigencia_dias) || 0) > 0;
      const estabaEncendida = (Number(previa?.vigencia_dias) || 0) > 0 && previa?.vigencia_desde != null;
      const reanudado = config.activo === true && previa != null && previa.activo !== true;
      const desde = !encendida ? null
        : (!estabaEncendida || reanudado) ? 'ahora' : 'igual';
      if (desde !== 'igual' && (desde !== null || config.vigencia_desde !== null)) {
        ({ rows: [config] } = await client.query(
          `UPDATE rewards_config SET vigencia_desde = ${desde === 'ahora' ? 'NOW()' : 'NULL'}
            WHERE tenant_id = $1 RETURNING *`, [tenantId]));
      }
    }
    await client.query('COMMIT');
    return normalizarFilaConfig(config) || null;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

// ─── Cuentas de cliente ───────────────────────────────────────────────────────
// rewards_accounts (UNIQUE telefono+tenant_id) es la identidad propia de
// Rewards por negocio -- nombre incluido (columna propia, migración 015).
// `clientes` solo se consulta para confirmar que la fila exista (lo exige
// la FK rewards_accounts.telefono -> clientes.telefono); nunca se lee su
// `nombre` para mostrarlo, y nunca se asume que el negocio_id de esa fila
// coincide con el tenant que está inscribiendo -- el mismo teléfono puede
// ser cliente "dueño" de otro negocio en `clientes` y aun así tener aquí
// una cuenta de Rewards totalmente independiente para este tenant.
/**
 * Asegura que exista la fila de `clientes` a la que apunta la FK
 * `rewards_accounts.telefono -> clientes(telefono)`.
 *
 * Por qué hace falta: un cliente de WhatsApp siempre tiene fila (la crea la
 * conversación), pero uno que compra por POS, tienda web o Rappi puede no
 * tenerla nunca. La acumulación entonces reventaba con
 * `violates foreign key constraint rewards_accounts_telefono_fkey` y el
 * cliente se quedaba sin sus puntos aunque el pedido y el cobro hubieran
 * salido perfectos (incidente XAB-0180).
 *
 * Es DO NOTHING a propósito, no DO UPDATE: `clientes.telefono` es una PK
 * GLOBAL con una columna negocio_id. Si ese teléfono ya existe porque compró
 * en otro negocio, tocar la fila lo movería de negocio o le borraría el
 * nombre. Aquí solo hace falta que la fila EXISTA para que la FK se cumpla;
 * la identidad de Rewards es propia y vive en (telefono, tenant_id).
 *
 * Recibe el `client` de la transacción para que crear el cliente y acreditar
 * los puntos sean el mismo acto: o pasan los dos, o no pasa ninguno.
 */
async function asegurarClienteParaRewards(ejecutor, telefono, nombre, tenantId) {
  await ejecutor.query(
    `INSERT INTO clientes (telefono, nombre, ultima_visita, negocio_id)
     VALUES ($1, $2, NOW(), $3)
     ON CONFLICT (telefono) DO NOTHING`,
    [telefono, nombre || null, tenantId || null]);
}

// El alta con nombre y teléfono. Desde la fase 3 ES la inscripción explícita
// (antes solo creaba la cuenta; comprar también la creaba). Se conserva el
// nombre y la forma de la respuesta para quien ya la llamaba.
export async function obtenerOCrearCuenta(telefono, nombre, tenantId = DEFAULT_TENANT, origen = 'caja', usuario = null) {
  const { cuenta } = await inscribirCliente({ negocioId: tenantId, telefono, nombre, origen, usuario });
  return cuenta;
}

// La cuenta activa de ese número en este negocio, en cualquier formato en que
// esté guardada (10 dígitos o 521…). null si el número no identifica a nadie.
// Puede venir «sin inscribir»: quien la use para acumular o canjear lo revisa.
export async function obtenerCuentaPorTelefono(telefono, tenantId = DEFAULT_TENANT) {
  const tel10 = telefonoRewards(telefono);
  if (!tel10) return null;
  return resolverCuenta(pool, await programaRewards(tenantId), tel10);
}

// ─── Acumulación automática ───────────────────────────────────────────────────
// Llamada desde orderManager.js cuando estado = 'entregado'.
// Se ejecuta en background (fire-and-forget con try/catch en orderManager).
// Si falla aquí, la venta ya quedó archivada — nunca bloquea el flujo crítico.
//
// Programa compartido (186): `tenantId` es la sucursal de la venta. El módulo
// contratado y el WhatsApp que avisa son los suyos; la cuenta y el movimiento
// van al programa, con `sucursal_id` = la sucursal. Como la cuenta es una
// sola, «una visita por día» vale en todo el grupo.
export async function acumularPuntos(folio, pedido, tenantId = DEFAULT_TENANT) {
  const sucursal = String(tenantId);
  // 0. Módulo Rewards contratado y disponible para este negocio -- defensa
  // en profundidad independiente de rewards_config.activo (que es un flag
  // heredado, previo a negocio_modulos, y puede quedar desincronizado). Se
  // consulta negocio_modulos directamente vía obtenerEstadoModulo, nunca se
  // asume. Sin punto de entrada gateado aquí, un negocio sin Rewards
  // contratado podría acumular puntos igualmente porque esta función se
  // invoca desde el flujo de pedidos (fuera de las 11 rutas de
  // requireModulo('rewards')). Fallo seguro: sin más, no acumula.
  const estadoModulo = await obtenerEstadoModulo(tenantId, 'rewards');
  if (!REWARDS_ESTADOS_DISPONIBLES.includes(estadoModulo)) {
    console.log(`[Rewards] Módulo no disponible (estado=${estadoModulo || 'sin contratar'}) — sin puntos para ${folio}`);
    return null;
  }

  // 1. Configuración (la del programa)
  const programa = await programaRewards(sucursal);
  const config = await obtenerConfig(sucursal);
  if (!config || !config.activo) {
    console.log(`[Rewards] Desactivado — sin puntos para ${folio}`);
    return null;
  }

  // 2. Canal habilitado
  const canal = pedido.canal || 'presencial';
  const mapaCanal = MAPA_CANAL_CONFIG(config);
  if (!mapaCanal[canal]) {
    console.log(`[Rewards] Canal '${canal}' no habilitado — sin puntos para ${folio}`);
    return null;
  }

  // 3. Cliente identificado (punto 10). Nunca el registro técnico del
  // mostrador (`pos-…`), ni el de Rappi, ni '—': telefonoRewards los rechaza.
  // Y nunca un teléfono del negocio ni un cliente marcado como interno.
  const telefono = pedido.cliente?.telefono;
  const tel10 = telefonoRewards(telefono);
  if (!tel10) {
    console.log(`[Rewards] Sin cliente identificado — sin puntos para ${folio}`);
    return null;
  }
  const noElegible = await motivoNoElegible(pool, programa, tel10);
  if (noElegible) {
    console.log(`[Rewards] ${noElegible === 'TELEFONO_DEL_NEGOCIO' ? 'Teléfono del negocio' : 'Cliente interno'} — sin puntos para ${folio}`);
    return null;
  }

  // 4. Total elegible: la parte de la venta que el cliente pagó con DINERO.
  // Fuera la propina (no es venta) y fuera lo que se pagó con puntos (no se
  // dan puntos sobre puntos).
  //
  // El detalle que hacía falta acertar: `pedido.total` NO siempre significa
  // lo mismo, según por dónde entró la venta.
  //
  //   · POS clásico (crear = cobrar): el total se fija ANTES de registrar el
  //     canje, así que es BRUTO -- todavía incluye lo que se pagará con
  //     puntos. Aquí sí hay que restarlo.
  //   · POS por_cobrar y tienda en línea: el cobro (o el checkout) fija el
  //     total YA rebajado por el canje y deja constancia en
  //     `datos.rewards_canje`. Restarlo otra vez lo descontaba DOS veces:
  //     una venta de $200 pagada con $100 de puntos daba 0 puntos en vez de
  //     los 10 que corresponden a los $100 en efectivo.
  //
  // `rewards_canje` es la señal, y es fiable porque lo escribe exactamente
  // el mismo acto que rebaja el total (cobrarPedidoActivo y
  // aplicarRewardsAlPedido); nunca aparece sin que el total ya esté neto.
  // El premio de visitas (migración 183) también es dinero que el cliente no
  // pagó: se resta igual que un canje de puntos.
  let montoCanjeado = 0;
  try {
    // Programa o sucursal: un canje hecho justo antes de unirse quedó en el
    // programa propio de la sucursal.
    const { rows: canjesPrev } = await pool.query(
      `SELECT metadata FROM rewards_movements
       WHERE folio_venta = $1 AND tipo IN ('canje', 'premio') AND tenant_id = ANY($2::text[])`,
      [folio, [...new Set([programa, sucursal])]]
    );
    for (const canjePrev of canjesPrev) {
      if (!canjePrev?.metadata) continue;
      const meta = typeof canjePrev.metadata === 'string'
        ? JSON.parse(canjePrev.metadata) : canjePrev.metadata;
      montoCanjeado += parseFloat(meta.monto_descuento || 0);
    }
  } catch (_) { /* sin canje previo — continuar */ }

  const totalYaNeto = pedido.rewards_canje != null;
  const totalElegible = Math.max(0,
    parseFloat(pedido.total || 0)
      - parseFloat(pedido.propina || 0)
      - (totalYaNeto ? 0 : montoCanjeado)
  );

  // Modo visitas: la compra suma una visita en vez de puntos. Mismos candados
  // de arriba (módulo, programa, canal, cliente identificado y elegible).
  if (esModoVisitas(config)) {
    return acumularVisita({ folio, pedido, tenantId: programa, sucursal, config, tel10, telefono, canal, totalElegible });
  }

  const puntos = calcularPuntos(totalElegible, config);
  if (puntos <= 0) {
    console.log(`[Rewards] $${totalElegible.toFixed(2)} elegible = 0 puntos — ${folio}`);
    return null;
  }

  // 5. Transacción con lock: cuenta INSCRITA → movimiento → balance.
  //
  // «Comprar no inscribe» (punto 11). Antes, aquí se CREABA la cuenta si no
  // existía: así nacieron las 113 cuentas automáticas de Obispado, la del
  // registro genérico del mostrador incluida (5,846 pts). Ahora la cuenta
  // tiene que existir, estar activa e inscrita; si no, la venta no da puntos
  // y no se crea nada. Como la cuenta ya existe, la fila de `clientes` que
  // exige su FK también existe: aquí ya no hay nada que asegurar.
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Lock de fila para evitar race conditions en lecturas concurrentes
    const cuenta = await resolverCuenta(client, programa, tel10, { bloquear: true });
    if (!cuenta || !cuenta.inscrito_at) {
      await client.query('ROLLBACK');
      console.log(`[Rewards] ${cuenta ? 'Cuenta sin inscribir' : 'Cliente no inscrito'} — comprar no inscribe: sin puntos para ${folio}`);
      return null;
    }

    const balanceAnterior  = cuenta.puntos_balance;
    const balancePosterior = balanceAnterior + puntos;

    // Registrar movimiento. El índice único parcial
    // (tenant_id, folio_venta, tipo) WHERE tipo IN ('acumulacion','canje')
    // es la garantía real de "una compra = una acumulación": un webhook
    // repetido, el reconciliador o un reintento no pueden acreditar dos
    // veces. Se declara ON CONFLICT DO NOTHING para que ese caso sea un
    // camino NORMAL y silencioso, en vez de una excepción que aborta la
    // transacción y se pierde en un catch.
    const movimiento = await client.query(
      `INSERT INTO rewards_movements
         (account_id, tenant_id, tipo, puntos, balance_anterior, balance_posterior,
          folio_venta, usuario, motivo, metadata, sucursal_id)
       VALUES ($1, $2, 'acumulacion', $3, $4, $5, $6, 'sistema',
               'Acumulación automática por venta', $7, $8)
       ON CONFLICT (tenant_id, folio_venta, tipo)
         WHERE tipo IN ('acumulacion','canje') DO NOTHING`,
      [
        cuenta.id, programa, puntos,
        balanceAnterior, balancePosterior,
        folio,
        JSON.stringify({ total_venta: pedido.total, canal, cliente: cuenta.telefono }),
        sucursal,
      ]
    );

    if (movimiento.rowCount === 0) {
      // Ya se había acreditado esta venta. Se confirma sin tocar el balance:
      // el saldo del cliente no puede moverse dos veces por la misma compra.
      await client.query('COMMIT');
      console.log(`[Rewards] ${folio} ya tenía acumulación — no se acredita de nuevo`);
      return { puntos: 0, balancePosterior: balanceAnterior, telefono, yaAcreditado: true };
    }

    // Actualizar balance del cliente
    await client.query(
      `UPDATE rewards_accounts
       SET puntos_balance = $1,
           puntos_acumulados_total = puntos_acumulados_total + $2,
           updated_at = NOW()
       WHERE id = $3`,
      [balancePosterior, puntos, cuenta.id]
    );

    await client.query('COMMIT');
    console.log(`[Rewards] ✅ ${folio} — ${telefono} +${puntos} pts → balance: ${balancePosterior}`);

    // Notificar al cliente por WhatsApp (fire-and-forget, nunca bloquea la
    // acumulación de puntos, que ya quedó confirmada arriba). Fix de
    // seguridad: antes llamaba a enviarMensaje() sin credenciales, lo que
    // usaba el caché global del motor del bot (mismo mecanismo que causó
    // el incidente de aislamiento de WhatsApp) -- CUALQUIER negocio con
    // Rewards activo habría notificado por el número de Nonna Maye. Ahora
    // se resuelven credenciales propias del negocio vía
    // obtenerCredencialesWhatsappNegocio (el mismo resolvedor ya validado
    // para el envío manual del panel, reutilizado tal cual, sin
    // modificarlo). Sin integración propia verificada, la notificación
    // simplemente se omite -- nunca cae a Nonna Maye ni a ningún caché
    // global, y la acumulación de puntos ya sucedió de todos modos.
    const nivelActual = calcularNivel((cuenta.puntos_acumulados_total || 0) + puntos);
    (async () => {
      const { obtenerCredencialesWhatsappNegocio } = await import('./database.js');
      // El WhatsApp de la sucursal donde compró, no el de la dueña (186).
      const credenciales = await obtenerCredencialesWhatsappNegocio(sucursal);
      if (!credenciales) {
        console.log(`[Rewards] Notificación de puntos omitida — sin integración de WhatsApp propia para este negocio (folio ${folio})`);
        return;
      }
      const { enviarMensaje } = await import('../channels/whatsapp-meta.js');
      const msgNivel = nivelActual.siguiente
        ? `Faltan ${nivelActual.falta} pts para llegar a ${nivelActual.siguiente} ${nivelActual.nombre === 'Bronze' ? '🥈' : '🥇'}`
        : '¡Eres miembro Gold! 🏆';
      const msg = `🎉 ¡Ganaste *${puntos} puntos* de ${config.nombre_programa || 'Rewards'}!\n\nTu saldo: *${balancePosterior} pts* ${nivelActual.emoji} ${nivelActual.nombre}\n${msgNivel}`;
      return enviarMensaje(telefono, msg, credenciales);
    })().catch(e => console.error(`[Rewards] Error enviando notificación de puntos (folio ${folio}):`, e.message));

    return { puntos, balancePosterior, telefono };

  } catch (e) {
    await client.query('ROLLBACK');
    // Violación de unique = ya se procesó antes. Silencioso e idempotente.
    if (e.code === '23505') {
      console.log(`[Rewards] Duplicado ignorado — ${folio} ya tenía acumulación`);
      return null;
    }
    // Cualquier otro error: línea estructurada y buscable. La acumulación es
    // idempotente, así que volver a dispararla para ese folio es seguro y es
    // la forma de recuperarla sin tocar la base a mano.
    console.error(`[Rewards] FALLO_ACUMULACION folio=${folio} negocio=${tenantId} cliente=${telefono} code=${e.code || 'sin_code'} constraint=${e.constraint || '-'} :: ${e.message}`);
    throw e;
  } finally {
    client.release();
  }
}

// ─── Visita (modo visitas, migración 183) ────────────────────────────────────
// Una compra de al menos `visitas_compra_minima` (lo que el cliente pagó con
// dinero, igual que los puntos) suma UNA visita, y solo una por día por
// persona: dos compras el mismo día son una visita. El día es el de la hora
// del negocio. Idempotente por folio (índice único de la 183): el
// reconciliador o un reintento no suman dos veces.
// `tenantId` es el programa y `sucursal` donde se compró (186).
async function acumularVisita({ folio, pedido, tenantId, sucursal = tenantId, config, tel10, telefono, canal, totalElegible }) {
  const minima = redondear2(config.visitas_compra_minima);
  if (totalElegible + 0.009 < minima) {
    console.log(`[Rewards] $${totalElegible.toFixed(2)} no llega a la compra mínima de $${minima.toFixed(2)} — sin visita para ${folio}`);
    return null;
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // El candado de la cuenta serializa dos compras del mismo cliente: la
    // segunda ve la visita de la primera y no suma otra ese día.
    const cuenta = await resolverCuenta(client, tenantId, tel10, { bloquear: true });
    if (!cuenta || !cuenta.inscrito_at) {
      await client.query('ROLLBACK');
      console.log(`[Rewards] ${cuenta ? 'Cuenta sin inscribir' : 'Cliente no inscrito'} — comprar no inscribe: sin visita para ${folio}`);
      return null;
    }
    if (await visitaDeHoy(client, cuenta.id)) {
      await client.query('ROLLBACK');
      console.log(`[Rewards] ${folio}: el cliente ya sumó su visita de hoy — no se suma otra`);
      return { visitas: 0, yaVisitoHoy: true, telefono };
    }

    const anterior = parseInt(cuenta.visitas_balance, 10) || 0;
    const posterior = anterior + 1;
    const mov = await client.query(
      `INSERT INTO rewards_movements
         (account_id, tenant_id, tipo, puntos, balance_anterior, balance_posterior,
          folio_venta, usuario, motivo, metadata, sucursal_id)
       VALUES ($1, $2, 'visita', 1, $3, $4, $5, 'sistema', 'Visita por compra', $6, $7)
       ON CONFLICT (tenant_id, folio_venta, tipo)
         WHERE tipo IN ('visita', 'premio') DO NOTHING
       RETURNING id`,
      [cuenta.id, tenantId, anterior, posterior, folio,
        JSON.stringify({ total_venta: pedido.total, canal, cliente: cuenta.telefono, unidad: 'visitas' }),
        String(sucursal)]);
    if (mov.rowCount === 0) {
      await client.query('COMMIT');
      console.log(`[Rewards] ${folio} ya tenía su visita — no se suma de nuevo`);
      return { visitas: 0, visitasBalance: anterior, telefono, yaAcreditado: true };
    }
    await client.query(
      `UPDATE rewards_accounts
          SET visitas_balance = $1, visitas_total = visitas_total + 1, updated_at = NOW()
        WHERE id = $2`,
      [posterior, cuenta.id]);
    // 188: si esta visita deja la tarjeta en un escalón, su cupón se guarda
    // en la misma transacción (si la visita no queda, el cupón tampoco).
    const ganados = await darCuponesDeEscalon(client, {
      config, cuenta, programa: tenantId, anterior, posterior,
      folio, movimientoId: mov.rows[0]?.id || null, sucursal,
    });
    const e = estadoVisitas(posterior, config, await cuponesVigentes(client, cuenta.id));
    await client.query('COMMIT');

    console.log(`[Rewards] ✅ ${folio} — ${telefono} +1 visita → ${e.sellos}/${e.meta}${e.premios ? ' (premio listo)' : ''}${ganados.length ? ` (cupón de escalón: ${ganados.map((g) => g.premio.nombre).join(', ')})` : ''}`);

    // Aviso por WhatsApp con las credenciales PROPIAS del negocio, igual que
    // el de puntos (nunca el caché global del bot). Si no hay, se omite.
    (async () => {
      const { obtenerCredencialesWhatsappNegocio } = await import('./database.js');
      const credenciales = await obtenerCredencialesWhatsappNegocio(sucursal);
      if (!credenciales) {
        console.log(`[Rewards] Aviso de visita omitido — sin integración de WhatsApp propia para este negocio (folio ${folio})`);
        return;
      }
      const { enviarMensaje } = await import('../channels/whatsapp-meta.js');
      return enviarMensaje(telefono, textoVisitaSumada(config, e, ganados), credenciales);
    })().catch(err => console.error(`[Rewards] Error enviando el aviso de visita (folio ${folio}):`, err.message));

    return { visitas: 1, visitasBalance: posterior, telefono, premioListo: e.premios > 0,
      ...(ganados.length ? { cuponesGanados: ganados.map((g) => ({ id: g.id, nombre: g.premio.nombre })) } : {}) };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    if (err.code === '23505') {
      console.log(`[Rewards] Duplicado ignorado — ${folio} ya tenía su visita`);
      return null;
    }
    console.error(`[Rewards] FALLO_VISITA folio=${folio} negocio=${sucursal} cliente=${telefono} code=${err.code || 'sin_code'} :: ${err.message}`);
    throw err;
  } finally {
    client.release();
  }
}

// ¿Esta cuenta ya sumó una visita hoy (hora del negocio)? Una visita cuyo
// reverso existe (venta cancelada) ya no cuenta: el día queda libre.
async function visitaDeHoy(ejecutor, accountId) {
  const { rows: [r] } = await ejecutor.query(
    `SELECT EXISTS (
       SELECT 1 FROM rewards_movements m
        WHERE m.account_id = $1 AND m.tipo = 'visita'
          AND (m.created_at AT TIME ZONE $2)::date = (NOW() AT TIME ZONE $2)::date
          AND NOT EXISTS (SELECT 1 FROM rewards_movements r
                           WHERE r.tenant_id = m.tenant_id AND r.tipo = 'visita_reverso'
                             AND r.metadata->>'movimiento_original_id' = m.id::text)) AS ya`,
    [accountId, ZONA_REWARDS]);
  return !!r?.ya;
}

/**
 * Lo que la caja puede ofrecerle a una cuenta INSCRITA en esta venta. En
 * modo puntos, los bloques de puntos. En modo visitas, SOLO la tarjeta de
 * sellos (ni un punto): si hay premio y si cabe en la venta, y si esta compra
 * sumaría una visita. Es solo para pintar: lo que se cobra lo vuelven a
 * decidir registrarCanje y acumularPuntos.
 */
// `opciones.productos` (187): los nombres de lo que lleva el carrito, para un
// cupón de producto gratis. Su precio sale del menú de la sucursal, nunca de
// la pantalla: es el mismo que la venta guardará como precio base.
export async function disponibleEnCaja(cuenta, totalVenta, config, tenantId = DEFAULT_TENANT, opciones = {}) {
  const total = Math.max(0, Number(totalVenta) || 0);
  if (!esModoVisitas(config)) {
    const saldo = parseInt(cuenta?.puntos_balance, 10) || 0;
    return { puntos_balance: saldo, ...calcularBloquesDisponibles(saldo, total, config) };
  }
  // 188: los cupones de escalón guardados de la persona.
  const filas = cuenta?.id ? await cuponesVigentes(pool, cuenta.id) : [];
  const e = estadoVisitas(cuenta?.visitas_balance, config, filas);
  const yaHoy = cuenta?.id ? await visitaDeHoy(pool, cuenta.id) : false;
  const sucursal = String(tenantId);
  let precios = null;
  const preciosDeSucursal = async () => (precios ||= await preciosMenuPorClave(sucursal));
  const calcular = async (p) => calculoCuponEnCaja(p, total, opciones?.productos,
    p.tipo === 'producto' && productosDeCupon(p).some((n) => (opciones?.productos || []).some((c) => claveProducto(c) === claveProducto(n)))
      ? await preciosDeSucursal() : new Map());
  // El cupón que se cobra si nadie elige: el final si hay, si no el de escalón
  // más viejo (el primero de la lista). Sin cupones, el final de siempre.
  const elegido = e.cupones[0] || null;
  const p = elegido ? elegido.premio : e.premioInfo;
  const disponible = e.premios > 0;
  let calculo = { monto: p.tipo === 'pesos' ? p.monto : 0, cabe: false };
  if (disponible) calculo = await calcular(p);
  const respuesta = {
    puntos_balance: 0, bloques: 0, puntos: 0, valor: 0,
    modo: 'visitas',
    visitas: e.visitas,
    meta: e.meta,
    sellos: e.sellos,
    faltan: e.faltan,
    premios: e.premios,
    premio: {
      monto: calculo.monto, disponible, cabe: disponible && !!calculo.cabe,
      ...(calculo.motivo ? { motivo: calculo.motivo } : {}),
      tipo: p.tipo, nombre: p.nombre, clasico: p.clasico, condicion: p.condicion,
    },
    compra_minima: e.compraMinima,
    ya_visito_hoy: yaHoy,
    suma_visita: !yaHoy && total + 0.009 >= e.compraMinima,
  };
  // 188: con escalera o con cupones de escalón guardados, la lista para que
  // la cajera elija cuál usar (uno por venta). Sin eso, la respuesta es la
  // de siempre, campo por campo.
  if (e.escalera || filas.length) {
    const finales = e.cupones.filter((c) => c.final).length;
    const unicos = [
      ...(finales ? [e.cupones.find((c) => c.final)] : []),
      ...e.cupones.filter((c) => !c.final),
    ];
    respuesta.premio.cupon = elegido ? String(elegido.id) : null;
    respuesta.cupones = [];
    for (const c of unicos) {
      const r = await calcular(c.premio);
      respuesta.cupones.push({
        id: String(c.id),
        final: !!c.final,
        escalon: c.final ? 'final' : c.escalon,
        visitas: c.visitas,
        ...(c.final ? { cantidad: finales } : {}),
        tipo: c.premio.tipo, nombre: c.premio.nombre, clasico: c.premio.clasico,
        condicion: c.premio.condicion,
        ...(c.premio.tipo === 'producto' ? { productos: productosDeCupon(c.premio) } : {}),
        monto: r.monto, cabe: !!r.cabe, ...(r.motivo ? { motivo: r.motivo } : {}),
      });
    }
    respuesta.escalera = e.escalera;
    respuesta.siguiente = e.siguiente
      ? { visitas: e.siguiente.visitas, faltan: e.siguiente.faltan, final: e.siguiente.final, nombre: e.siguiente.premio.nombre }
      : null;
  }
  return respuesta;
}

const pesos = (n) => {
  const v = redondear2(n);
  return `$${Number.isInteger(v) ? v : v.toFixed(2)}`;
};

/** El texto del aviso de WhatsApp al sumar una visita. */
export function textoVisitaSumada(config, e, ganados = []) {
  const programa = config?.nombre_programa || 'Rewards';
  const p = e.premioInfo || premioVisitas(config);
  // 188: con escalera, la tarjeta dice el escalón que se ganó o el que sigue.
  if (e.escalera) return textoVisitaEscalera(programa, e, ganados);
  if ((e.cupones ? e.cupones.some((c) => c.final) : e.premios > 0)) {
    return `🎉 ¡Completaste tu tarjeta de ${programa}! Llevas *${e.sellos} de ${e.meta} visitas*.\n\nTu ${cuponEnNegritas(p)} está listo: pídelo en caja en tu próxima visita.`;
  }
  return `🎉 ¡Sumaste una visita en ${programa}! Llevas *${e.sellos} de ${e.meta}*.\n\nTe ${e.faltan === 1 ? 'falta *1 visita*' : `faltan *${e.faltan} visitas*`} para tu ${cuponDe(p)}.`;
}

// «cupón de *$100*» (el de siempre) o «cupón *«Café americano gratis»*».
function cuponEnNegritas(p) {
  return p.clasico ? `cupón de *${p.corto}*` : `cupón *«${p.nombre}»*`;
}

const faltanVisitas = (n) => (n === 1 ? 'falta *1 visita*' : `faltan *${n} visitas*`);

// 188: el aviso de una visita con escalera. `ganados`: los cupones de escalón
// que dio esta visita. Si la visita cerró la vuelta, el premio final quedó
// listo y la tarjeta vuelve a empezar.
function textoVisitaEscalera(programa, e, ganados) {
  const sig = e.siguiente;
  const siguiente = sig ? `\n\nTe ${faltanVisitas(sig.faltan)} para tu ${cuponDe(sig.premio)}.` : '';
  if (ganados?.length) {
    const g = ganados[0].premio;
    return `🎉 ¡Ganaste tu ${cuponEnNegritas(g)} en ${programa}! Llevas *${e.sellos} de ${e.meta} visitas*.\n\nPídelo en caja en tu próxima visita.${siguiente}`;
  }
  if (e.visitas > 0 && e.visitas % e.meta === 0) {
    return `🎉 ¡Completaste tu tarjeta de ${programa}!\n\nTu ${cuponEnNegritas(e.premioInfo)} está listo: pídelo en caja en tu próxima visita. Tu tarjeta vuelve a empezar.`;
  }
  return `🎉 ¡Sumaste una visita en ${programa}! Llevas *${e.sellos} de ${e.meta}*.${siguiente}`;
}

// ─── Estadísticas generales (panel admin) ────────────────────────────────────
/**
 * LAS cifras de Rewards de un negocio (punto 16): la pestaña Rewards y la
 * Lista de Clientes leen esta misma función, así que no pueden diferir.
 *
 * Antes cada pantalla contaba a su manera: Rewards contaba CUENTAS (el mismo
 * número en dos formatos eran dos, y el registro genérico del mostrador era
 * una más) y la Lista contaba clientes ligados. En Obispado salía 113 contra
 * 110, y 10,315 pts contra 4,469: la diferencia exacta eran los 5,846 pts del
 * genérico.
 *
 *   · inscritos / saldoInscritos: personas inscritas (a partir de la fase 3,
 *     las únicas que acumulan) y su saldo.
 *   · sinInscribir / saldoSinInscribir: personas cuya cuenta nació al comprar
 *     antes de esta fase. Conservan su saldo; no acumulan.
 *   · fueraDelPrograma / saldoFuera: cuentas que no son de un cliente (el
 *     registro genérico del mostrador, un teléfono del negocio, un interno).
 *     Se muestran aparte para que no se pierdan, hasta que se anulen.
 *   · puntosEmitidos / puntosCanjeados: lo histórico, del libro de
 *     movimientos tal cual.
 */
export async function cifrasRewards(tenantId) {
  // Las del PROGRAMA (186): con un programa compartido, las de todo el grupo.
  const tid = await programaRewards(String(tenantId || ''));
  const { rows: [r] } = await pool.query(`
    WITH p AS (${sqlPersonasRewards('$1')})
    SELECT
      (SELECT count(*) FROM p WHERE inscrito)::int                                AS inscritos,
      (SELECT COALESCE(sum(saldo), 0) FROM p WHERE inscrito)::int                 AS saldo_inscritos,
      (SELECT count(*) FROM p WHERE NOT inscrito)::int                            AS sin_inscribir,
      (SELECT COALESCE(sum(saldo), 0) FROM p WHERE NOT inscrito)::int             AS saldo_sin_inscribir,
      (SELECT count(*) FROM rewards_accounts a
        WHERE a.tenant_id = $1 AND a.activo AND NOT (${sqlCuentaVigente('a')}))::int AS fuera,
      (SELECT COALESCE(sum(a.puntos_balance), 0) FROM rewards_accounts a
        WHERE a.tenant_id = $1 AND a.activo AND NOT (${sqlCuentaVigente('a')}))::int AS saldo_fuera,
      (SELECT COALESCE(sum(puntos) FILTER (WHERE tipo = 'acumulacion'), 0)
         FROM rewards_movements WHERE tenant_id = $1)::int                        AS emitidos,
      (SELECT COALESCE(sum(abs(puntos)) FILTER (WHERE tipo = 'canje'), 0)
         FROM rewards_movements WHERE tenant_id = $1)::int                        AS canjeados,
      (SELECT COALESCE(sum(visitas), 0) FROM p WHERE inscrito)::int               AS visitas_inscritos,
      (SELECT COALESCE(sum(a.visitas_total), 0) FROM rewards_accounts a
        WHERE a.tenant_id = $1 AND ${sqlCuentaVigente('a')})::int                 AS visitas_emitidas,
      (SELECT COALESCE(sum(a.premios_canjeados_total), 0) FROM rewards_accounts a
        WHERE a.tenant_id = $1 AND ${sqlCuentaVigente('a')})::int                 AS premios
  `, [tid]);
  return {
    inscritos: r.inscritos, saldoInscritos: r.saldo_inscritos,
    sinInscribir: r.sin_inscribir, saldoSinInscribir: r.saldo_sin_inscribir,
    fueraDelPrograma: r.fuera, saldoFuera: r.saldo_fuera,
    puntosEmitidos: r.emitidos, puntosCanjeados: r.canjeados,
    // Modo visitas (183): sellos de los inscritos hoy, visitas sumadas y
    // premios cobrados.
    visitasInscritos: r.visitas_inscritos, visitasEmitidas: r.visitas_emitidas, premiosCanjeados: r.premios,
  };
}

// La forma que el panel ya leía, construida de las cifras únicas.
// `clientes_inscritos` y `saldo_total` son ahora los de los INSCRITOS.
export async function obtenerResumenRewards(tenantId = DEFAULT_TENANT) {
  const [c, config, programa] = await Promise.all([
    cifrasRewards(tenantId), obtenerConfig(tenantId), infoProgramaRewards(tenantId)]);
  // Modo visitas: cuántos inscritos tienen YA su premio para cobrar (la
  // misma meta que la caja, de estadoVisitas).
  let premiosListos = 0;
  if (esModoVisitas(config)) {
    const { meta } = estadoVisitas(0, config);
    // 188: también quien tiene un cupón de escalón guardado.
    const { rows: [l] } = await pool.query(
      `WITH p AS (${sqlPersonasRewards('$1')})
       SELECT count(*) FILTER (WHERE inscrito AND (visitas >= $2 OR EXISTS (
                SELECT 1 FROM rewards_cupones c JOIN rewards_accounts a2 ON a2.id = c.account_id
                 WHERE a2.tenant_id = $1 AND ${SQL_TEL10('a2')} = p.tel10
                   AND c.canjeado_at IS NULL AND c.revocado_at IS NULL)))::int AS listos FROM p`,
      [programa.programaId, meta]);
    premiosListos = l?.listos || 0;
  }
  return {
    // Programa compartido (186): quién lo comparte y, por sucursal, cuántas
    // visitas se sumaron y cuántos premios se cobraron en cada una.
    programa: programa.compartido
      ? { ...programa, por_sucursal: await actividadPorSucursal(programa) }
      : { compartido: false },
    premios_listos:     premiosListos,
    modo:               config?.modo || 'puntos',
    clientes_inscritos: c.inscritos,
    puntos_emitidos:    c.puntosEmitidos,
    puntos_canjeados:   c.puntosCanjeados,
    saldo_total:        c.saldoInscritos,
    sin_inscribir:      c.sinInscribir,
    saldo_sin_inscribir: c.saldoSinInscribir,
    fuera_del_programa: c.fueraDelPrograma,
    saldo_fuera:        c.saldoFuera,
    visitas_actuales:   c.visitasInscritos,
    visitas_emitidas:   c.visitasEmitidas,
    premios_canjeados:  c.premiosCanjeados,
  };
}

/**
 * Programa compartido (186): lo que pasó en cada sucursal, del libro de
 * movimientos (sin lo cancelado). Un movimiento sin `sucursal_id` (de antes
 * de la 186) cuenta en la sucursal de su programa.
 */
export async function actividadPorSucursal(programa) {
  const { rows } = await pool.query(
    `SELECT COALESCE(m.sucursal_id, m.tenant_id) AS sucursal,
            count(*) FILTER (WHERE m.tipo = 'visita')::int AS visitas,
            count(*) FILTER (WHERE m.tipo = 'premio')::int AS premios,
            COALESCE(sum((m.metadata->>'monto_descuento')::numeric) FILTER (WHERE m.tipo IN ('premio', 'canje')), 0)::float AS descuento,
            COALESCE(sum(m.puntos) FILTER (WHERE m.tipo = 'acumulacion'), 0)::int AS puntos
       FROM rewards_movements m
      WHERE m.tenant_id = $1 AND m.tipo IN ('visita', 'premio', 'acumulacion', 'canje')
        AND NOT EXISTS (SELECT 1 FROM rewards_movements r
                         WHERE r.tenant_id = m.tenant_id AND r.tipo IN ('reverso', 'visita_reverso')
                           AND r.metadata->>'movimiento_original_id' = m.id::text)
      GROUP BY 1`, [String(programa.programaId)]);
  const por = new Map(rows.map((r) => [r.sucursal, r]));
  return (programa.sucursales || []).map((s) => {
    const r = por.get(s.id) || {};
    return {
      id: s.id, nombre: s.nombre, duena: s.duena,
      visitas: r.visitas || 0, premios: r.premios || 0,
      descuento: redondear2(r.descuento || 0), puntos: r.puntos || 0,
    };
  });
}

// ─── Búsqueda de clientes ─────────────────────────────────────────────────────
// Arranca desde `rewards_accounts` (ya aislada por tenant_id), nunca desde
// `clientes` sin filtrar -- así nunca puede devolver un cliente de otro
// negocio, ni con datos de Rewards ni sin ellos. `clientes` solo aporta
// `ultima_visita` real (uso general, no específico de Rewards) cuando esa
// fila SÍ pertenece a este mismo negocio; si pertenece a otro, se omite
// (nunca se muestra ese dato ajeno).
//
// Por omisión (la caja) solo devuelve cuentas INSCRITAS: asignar en el POS a
// alguien sin inscribir daría una venta que no acumula sin que nadie se
// entere. A esa persona la caja la encuentra por «alta» con su nombre y
// teléfono, que la inscribe conservando sus puntos. `todos` (la pestaña
// Rewards del administrador) incluye además a los «sin inscribir».
export async function buscarClientesRewards(q, tenantId = DEFAULT_TENANT, { todos = false } = {}) {
  const buscar = `%${(q || '').trim()}%`;
  // Cuentas del programa (186); la última visita, solo si es de este negocio.
  const { rows } = await pool.query(`
    SELECT
      a.telefono, a.nombre,
      CASE WHEN c.negocio_id::text = $3 THEN c.ultima_visita ELSE NULL END AS ultima_visita,
      a.id AS account_id, a.puntos_balance, a.puntos_acumulados_total,
      a.visitas_balance, a.visitas_total, a.premios_canjeados_total,
      a.activo AS rewards_activo, a.created_at AS rewards_desde,
      (a.inscrito_at IS NOT NULL) AS inscrito, a.inscrito_at, a.inscripcion_origen
    FROM rewards_accounts a
    LEFT JOIN clientes c ON c.telefono = a.telefono
    WHERE a.tenant_id = $1
      AND (a.nombre ILIKE $2 OR a.telefono ILIKE $2)
      AND ${sqlCuentaVigente('a')}
      ${todos ? '' : 'AND a.inscrito_at IS NOT NULL'}
    ORDER BY a.updated_at DESC NULLS LAST
    LIMIT 20
  `, [await programaRewards(tenantId), buscar, String(tenantId)]);
  return rows;
}

// ─── Lista de clientes de Rewards ─────────────────────────────────────────────
// Una fila por PERSONA, con la misma condición que las cifras: activa,
// identificable, ni del negocio ni interna. Primero los inscritos. El nombre
// es el de la cuenta, o el de la Lista si la cuenta no tiene (las cuentas
// automáticas nacieron sin nombre).
export async function listarClientesRewards(tenantId = DEFAULT_TENANT) {
  const { rows } = await pool.query(`
    WITH p AS (${sqlPersonasRewards('$1')}),
    principal AS (
      SELECT DISTINCT ON (${SQL_TEL10('a')}) ${SQL_TEL10('a')} AS tel10, a.id, a.telefono, a.nombre
        FROM rewards_accounts a
       WHERE a.tenant_id = $1 AND ${sqlCuentaVigente('a')}
       ORDER BY ${SQL_TEL10('a')}, (a.inscrito_at IS NOT NULL) DESC, (a.telefono = ${SQL_TEL10('a')}) DESC, a.created_at, a.id
    )
    SELECT pr.telefono, COALESCE(pr.nombre, cn.nombre) AS nombre,
           pr.id AS account_id, p.saldo AS puntos_balance, p.acumulado AS puntos_acumulados_total,
           p.visitas AS visitas_balance,
           TRUE AS rewards_activo, p.alta AS rewards_desde,
           p.inscrito, p.inscrito_at, p.cuentas
      FROM p
      JOIN principal pr ON pr.tel10 = p.tel10
      LEFT JOIN clientes_negocio cn ON cn.negocio_id::text = $2 AND cn.telefono = p.tel10
     ORDER BY p.inscrito DESC, p.saldo DESC, p.tel10
     LIMIT 300
  `, [await programaRewards(tenantId), String(tenantId)]);
  return rows;
}

// ─── Perfil de un cliente ─────────────────────────────────────────────────────
// Arranca desde rewards_accounts (aislada por tenant_id) -- si este
// negocio nunca inscribió ese teléfono, no existe perfil que mostrar,
// sin importar si el teléfono es cliente de otro negocio. "última
// actividad de Rewards" se deriva de la propia cuenta (updated_at),
// nunca de clientes.ultima_visita (ese campo es global entre negocios,
// no específico de Rewards -- ver decisión de producto).
//
// El teléfono exacto gana (la lista manda el de la cuenta); si no hay, la
// cuenta de ese número en otro formato. `inscrito` le dice a la caja si la
// venta va a acumular.
export async function obtenerPerfilRewards(telefono, tenantId = DEFAULT_TENANT) {
  const tel10 = telefonoRewards(telefono);
  const { rows: [perfil] } = await pool.query(`
    SELECT
      a.telefono, a.nombre, a.updated_at AS ultima_actividad_rewards,
      a.id AS account_id, a.puntos_balance, a.puntos_acumulados_total,
      a.puntos_canjeados_total, a.activo AS rewards_activo, a.created_at AS rewards_desde,
      a.visitas_balance, a.visitas_total, a.premios_canjeados_total,
      (a.inscrito_at IS NOT NULL) AS inscrito, a.inscrito_at, a.inscripcion_origen
    FROM rewards_accounts a
    WHERE a.tenant_id = $1
      AND (a.telefono = $2 OR ($3::text IS NOT NULL AND ${SQL_CUENTA_IDENTIFICABLE('a')} AND ${SQL_TEL10('a')} = $3))
    ORDER BY (a.telefono = $2) DESC, a.activo DESC, (a.inscrito_at IS NOT NULL) DESC, a.created_at
    LIMIT 1
  `, [await programaRewards(tenantId), String(telefono == null ? '' : telefono), tel10]);
  if (!perfil) return null;
  perfil.nivel = calcularNivel(perfil.puntos_acumulados_total);
  return perfil;
}

// ─── Movimientos de un cliente ────────────────────────────────────────────────
// tenantId es defensa en profundidad: el caller (server.js) ya resolvió
// account_id a través de una consulta filtrada por tenant_id, pero esta
// función vuelve a exigirlo explícitamente en su propio WHERE -- nunca
// confía únicamente en que el account_id que le llegó ya fue validado
// aguas arriba.
// `sucursal` (186): el nombre del negocio donde pasó, para el programa
// compartido; en uno solo es el propio negocio.
const SQL_SUCURSAL_MOVIMIENTO = `(SELECT ns.nombre FROM negocios ns WHERE ns.id::text = COALESCE(m.sucursal_id, m.tenant_id)) AS sucursal`;

export async function obtenerMovimientosCliente(accountId, tenantId = DEFAULT_TENANT, limit = 50, { soloVisitas = false } = {}) {
  const { rows } = await pool.query(`
    SELECT m.id, m.tipo, m.puntos, m.balance_anterior, m.balance_posterior,
           m.folio_venta, m.usuario, m.motivo, m.created_at, ${SQL_SUCURSAL_MOVIMIENTO}
    FROM rewards_movements m
    JOIN rewards_accounts a ON a.id = m.account_id
    WHERE m.account_id = $1 AND m.tenant_id = $2 AND a.tenant_id = $2
      AND ($4::text[] IS NULL OR m.tipo = ANY($4::text[]))
    ORDER BY m.created_at DESC
    LIMIT $3
  `, [accountId, await programaRewards(tenantId), limit, soloVisitas ? TIPOS_MOVIMIENTO_VISITA : null]);
  return rows;
}

// ─── Movimientos recientes (panel admin) ─────────────────────────────────────
// Los tipos del libro que cuentan VISITAS (183); los demás cuentan puntos.
export const TIPOS_MOVIMIENTO_VISITA = ['visita', 'premio', 'visita_ajuste', 'visita_reverso'];

// `soloVisitas` (modo visitas, 4-dic): el panel no muestra movimientos de
// puntos. En modo puntos la lista queda como siempre.
export async function obtenerMovimientosRecientes(tenantId = DEFAULT_TENANT, limit = 30, { soloVisitas = false } = {}) {
  const { rows } = await pool.query(`
    SELECT
      m.id, m.tipo, m.puntos, m.balance_posterior,
      m.folio_venta, m.created_at,
      a.nombre, a.telefono, ${SQL_SUCURSAL_MOVIMIENTO}
    FROM rewards_movements m
    JOIN rewards_accounts a ON a.id = m.account_id
    WHERE m.tenant_id = $1
      AND ($3::text[] IS NULL OR m.tipo = ANY($3::text[]))
    ORDER BY m.created_at DESC
    LIMIT $2
  `, [await programaRewards(tenantId), limit, soloVisitas ? TIPOS_MOVIMIENTO_VISITA : null]);
  return rows;
}

// ─── Cálculo de bloques disponibles para canje (usado en POS) ────────────────
// Retorna cuántos puntos puede canjear el cliente en bloques de config.canje_minimo
// sin exceder el total de la venta.
export function calcularBloquesDisponibles(puntosBalance, totalVenta, config) {
  if (!config || !config.activo) return { bloques: 0, puntos: 0, valor: 0 };
  // Modo visitas: no se canjean puntos (van separados).
  if (!puntosCanjeables(config)) return { bloques: 0, puntos: 0, valor: 0 };
  const min   = parseInt(config.canje_minimo) || 100;
  const valor = parseFloat(config.puntos_por_peso) || 0.5;
  const valorPorBloque = min * valor;
  if (valorPorBloque <= 0) return { bloques: 0, puntos: 0, valor: 0 };
  const bloquesPorBalance = Math.floor(puntosBalance / min);
  const bloquesPorTotal   = Math.floor(totalVenta / valorPorBloque);
  const bloques = Math.min(bloquesPorBalance, bloquesPorTotal);
  return { bloques, puntos: bloques * min, valor: bloques * valorPorBloque };
}

// ─── Registrar canje en POS ───────────────────────────────────────────────────
// Se llama SINCRÓNICAMENTE cuando el staff confirma un pedido con puntos aplicados.
// Retorna { puntos, monto, balancePosterior } o null si ya fue procesado.
// Lanza error si saldo insuficiente o puntos inválidos — el caller debe manejarlos.
//
// `opciones.tipo` (migración 183): 'premio' cobra el premio de visitas en vez
// de puntos. Sin él, manda la intención guardada en el pedido
// (`datos.rewards_pendiente.tipo`): así el cobro de un pedido por cobrar,
// que solo pasa telefono y puntos, cobra lo que la caja reservó. Un error al
// leerla se propaga: nunca se cobran puntos por un premio a ciegas.
export async function registrarCanje(folio, telefono, puntosACanjear, usuario, tenantId = DEFAULT_TENANT, opciones = {}) {
  // 0. Mismo gate de negocio_modulos que acumularPuntos -- el canje
  // también se dispara desde el flujo de pedidos (POS presencial), fuera
  // de las rutas gateadas por requireModulo('rewards').
  const estadoModulo = await obtenerEstadoModulo(tenantId, 'rewards');
  if (!REWARDS_ESTADOS_DISPONIBLES.includes(estadoModulo)) {
    throw new Error('Rewards no está contratado para este negocio');
  }

  const config = await obtenerConfig(tenantId);
  if (!config || !config.activo) throw new Error('Rewards desactivado');
  // 186: `tenantId` es la sucursal de la venta (su pedido); la cuenta y el
  // movimiento son del programa.
  const sucursal = String(tenantId);
  const programa = await programaRewards(sucursal);

  // 188: `opciones.cupon` (o el que la caja reservó) dice qué cupón se cobra:
  // 'final', el id de un cupón de escalón, o nada (el de siempre).
  const pendiente = opciones?.tipo != null ? null : await canjePendiente(folio, sucursal);
  const tipo = opciones?.tipo != null ? opciones.tipo : pendiente.tipo;
  const cupon = opciones?.cupon != null ? opciones.cupon : (pendiente?.cupon ?? null);
  if (tipo === 'premio') return registrarPremio(folio, telefono, usuario, sucursal, config, programa, cupon);
  if (tipo !== 'puntos') throw new Error('Tipo de canje inválido');

  // Modo visitas: no se canjean puntos (van separados; quedan guardados).
  if (!puntosCanjeables(config)) {
    throw new Error('Este programa es por visitas: no se canjean puntos');
  }

  const min = parseInt(config.canje_minimo) || 100;
  if (puntosACanjear % min !== 0)   throw new Error(`Los puntos deben ser múltiplo de ${min}`);
  if (puntosACanjear <= 0)           throw new Error('Puntos a canjear deben ser positivos');

  const montoCanje = puntosACanjear * parseFloat(config.puntos_por_peso);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // La cuenta de ese número en cualquier formato, y solo si está inscrita:
    // una cuenta «sin inscribir» conserva su saldo pero no lo gasta hasta que
    // la persona se inscriba (decisión de Mario del 23-nov).
    const tel10 = telefonoRewards(telefono);
    const cuenta = tel10 ? await resolverCuenta(client, programa, tel10, { bloquear: true }) : null;
    if (!cuenta)                          throw new Error('Cuenta Rewards no encontrada');
    if (!cuenta.inscrito_at)              throw new Error('El cliente no está inscrito en Rewards');
    if (cuenta.puntos_balance < puntosACanjear) throw new Error('Saldo insuficiente');

    const balanceAnterior  = cuenta.puntos_balance;
    const balancePosterior = balanceAnterior - puntosACanjear;

    await client.query(
      `INSERT INTO rewards_movements
         (account_id, tenant_id, tipo, puntos, balance_anterior, balance_posterior,
          folio_venta, usuario, motivo, metadata, sucursal_id)
       VALUES ($1, $2, 'canje', $3, $4, $5, $6, $7, 'Canje de puntos en venta', $8, $9)`,
      [
        cuenta.id, programa, -puntosACanjear,
        balanceAnterior, balancePosterior,
        folio, usuario || 'operador',
        JSON.stringify({ monto_descuento: montoCanje, puntos_canjeados: puntosACanjear }),
        sucursal,
      ]
    );

    await client.query(
      `UPDATE rewards_accounts
       SET puntos_balance = $1,
           puntos_canjeados_total = puntos_canjeados_total + $2,
           updated_at = NOW()
       WHERE id = $3`,
      [balancePosterior, puntosACanjear, cuenta.id]
    );

    // El ledger de Rewards es la evidencia del canje, pero el corte también
    // necesita que la venta durable conserve el importe neto y el snapshot
    // del canje. Esto cubre el POS presencial, cuyo pedido ya fue creado
    // antes de consumir puntos. La tienda volverá a estampar los mismos datos
    // de forma idempotente; si el folio ya no está activo (histórico), no se
    // inventa una fila ni se bloquea el canje.
    await estamparCanjeEnPedido(client, folio, sucursal, {
      monto: montoCanje, puntos: puntosACanjear, snapshot: { puntos: puntosACanjear, monto: montoCanje, usuario },
    });

    await client.query('COMMIT');
    console.log(`[Rewards] Canje: ${folio} — ${telefono} -${puntosACanjear} pts ($${montoCanje} desc)`);
    return { puntos: puntosACanjear, monto: montoCanje, balancePosterior };

  } catch (e) {
    await client.query('ROLLBACK');
    if (e.code === '23505') {
      console.log(`[Rewards] Canje duplicado ignorado — ${folio}`);
      return null;
    }
    throw e;
  } finally {
    client.release();
  }
}

// El neto y el snapshot del canje en la fila operativa de la venta (si existe).
// Lo comparten el canje de puntos y el premio de visitas. `pedidoActivo` se
// puede pasar ya leído con FOR UPDATE; si no, se lee aquí.
async function estamparCanjeEnPedido(client, folio, tenantId, { monto, puntos, snapshot, pedidoActivo }) {
  let fila = pedidoActivo;
  if (fila === undefined) {
    ({ rows: [fila] } = await client.query(
      `SELECT datos FROM pedidos_activos
        WHERE folio = $1 AND negocio_id = $2 FOR UPDATE`,
      [folio, tenantId]));
  }
  if (!fila) return;
  const datosPedido = fila.datos || {};
  const yaEstampado = datosPedido.rewards_canje != null;
  const totalOriginal = Number(datosPedido.total);
  const totalFinal = yaEstampado || !Number.isFinite(totalOriginal)
    ? totalOriginal
    : Math.max(0, Math.round((totalOriginal - monto) * 100) / 100);
  const descuentos = construirDesgloseDescuentos({
    manual: datosPedido.descuentos?.manual || null,
    promociones: datosPedido.descuentos?.promociones || [],
    rewards: { monto, puntos },
  });
  const parche = {
    ...(Number.isFinite(totalFinal) ? { total: totalFinal } : {}),
    rewards_canje: snapshot,
    descuentos,
  };
  await client.query(
    `UPDATE pedidos_activos
        SET datos = datos || $3::jsonb, updated_at = NOW()
      WHERE folio = $1 AND negocio_id = $2`,
    [folio, tenantId, JSON.stringify(parche)]);
}

// Lo que la caja reservó para un pedido por cobrar: 'premio' o 'puntos', y
// (188) qué cupón, si la cajera eligió uno.
async function canjePendiente(folio, tenantId) {
  const { rows: [p] } = await pool.query(
    `SELECT datos->'rewards_pendiente'->>'tipo' AS tipo,
            datos->'rewards_pendiente'->>'cupon' AS cupon
       FROM pedidos_activos
      WHERE folio = $1 AND negocio_id = $2`,
    [folio, tenantId]);
  return { tipo: p?.tipo === 'premio' ? 'premio' : 'puntos', cupon: p?.cupon || null };
}

/** 'final', el id de un cupón de escalón, o null (el de siempre). Lo demás es inválido. */
export function normalizarCuponCanje(valor) {
  if (valor == null || valor === '') return null;
  const s = String(valor).trim();
  if (s === 'final') return 'final';
  if (/^[1-9]\d{0,17}$/.test(s)) return s;
  throw new RewardsError('Cupón inválido', 'CUPON_INVALIDO');
}

// ─── Cobrar el premio de visitas (migración 183) ─────────────────────────────
// Descuenta `visitas_meta` visitas y aplica `visitas_premio` pesos a la venta.
// Mismas garantías que el canje de puntos: cuenta inscrita con candado, un
// premio por folio (índice único) y el neto estampado en la venta. El premio
// cabe completo o no se cobra: con una venta menor que el premio, la caja ni
// lo ofrece y aquí se rechaza. Un premio ganado se respeta aunque el negocio
// regrese al modo puntos. Devuelve null si el folio ya tenía su premio.
// 186: `tenantId` es la sucursal de la venta (su pedido) y `programa` el de
// la cuenta y el movimiento.
// 187: cuánto descuenta lo decide el tipo de premio contra la venta guardada
// (montoPremioEnVenta): el de pesos igual que siempre; el porcentaje y el
// producto, con los renglones que el servidor resolvió al crear la venta.
// 188: `cupon` = 'final' (el de siempre: descuenta `visitas_meta` visitas),
// el id de un cupón de escalón guardado (no descuenta visitas: el cupón se
// marca cobrado) o null: el final si hay, si no el de escalón más viejo.
async function registrarPremio(folio, telefono, usuario, tenantId, config, programa = String(tenantId), cupon = null) {
  const pedido = normalizarCuponCanje(cupon);
  const e0 = estadoVisitas(0, config);
  const meta = e0.meta;
  let info = e0.premioInfo;
  let monto = info.tipo === 'pesos' ? e0.premio : null;
  if (pedido !== null && pedido !== 'final') monto = null;
  else if (info.tipo === 'pesos' && !(monto > 0)) throw new Error('El premio de visitas no está configurado');

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const tel10 = telefonoRewards(telefono);
    const cuenta = tel10 ? await resolverCuenta(client, programa, tel10, { bloquear: true }) : null;
    if (!cuenta)             throw new Error('Cuenta Rewards no encontrada');
    if (!cuenta.inscrito_at) throw new Error('El cliente no está inscrito en Rewards');

    const { rows: [previo] } = await client.query(
      `SELECT 1 FROM rewards_movements WHERE tenant_id = $1 AND folio_venta = $2 AND tipo = 'premio'`,
      [programa, folio]);
    if (previo) {
      await client.query('ROLLBACK');
      console.log(`[Rewards] Premio duplicado ignorado — ${folio}`);
      return null;
    }

    const anterior = parseInt(cuenta.visitas_balance, 10) || 0;
    // 188: ¿cuál cupón? El de escalón se bloquea para que dos cajas no lo
    // cobren a la vez.
    let fila = null;
    if (pedido !== 'final' && !(pedido === null && anterior >= meta)) {
      const { rows: [f] } = await client.query(
        `SELECT id, escalon, visitas, premio FROM rewards_cupones
          WHERE account_id = $1 AND canjeado_at IS NULL AND revocado_at IS NULL
            ${pedido === null ? '' : 'AND id = $2'}
          ORDER BY ganado_at, id LIMIT 1 FOR UPDATE`,
        pedido === null ? [cuenta.id] : [cuenta.id, pedido]);
      if (!f && pedido !== null) throw new RewardsError('Ese cupón ya no está disponible', 'CUPON_NO_DISPONIBLE', 409);
      fila = f || null;
    }
    if (fila) {
      info = armarPremio(fila.premio || {});
      monto = info.tipo === 'pesos' ? info.monto : null;
      if (info.tipo === 'pesos' && !(monto > 0)) throw new Error('El cupón no tiene monto');
      return await cobrarCuponDeEscalon(client, { folio, telefono, usuario, tenantId, programa, cuenta, fila, info, monto, anterior });
    }
    if (anterior < meta) {
      throw new Error(`Le ${meta - anterior === 1 ? 'falta 1 visita' : `faltan ${meta - anterior} visitas`} para el premio`);
    }

    const { rows: [pedidoActivo] } = await client.query(
      `SELECT datos FROM pedidos_activos
        WHERE folio = $1 AND negocio_id = $2 FOR UPDATE`,
      [folio, tenantId]);
    const totalVenta = Number(pedidoActivo?.datos?.total);
    if (info.tipo === 'pesos') {
      if (pedidoActivo && pedidoActivo.datos?.rewards_canje == null && Number.isFinite(totalVenta) && totalVenta + 0.009 < monto) {
        throw new Error(`El premio es de ${pesos(monto)}: la compra debe ser de al menos esa cantidad`);
      }
    } else {
      // Sin la venta no hay con qué calcular un porcentaje ni un producto.
      if (!pedidoActivo) throw new Error('No se encontró la venta para calcular el cupón');
      const r = montoPremioEnVenta(info, { total: totalVenta, items: pedidoActivo.datos?.items });
      if (!r.cabe) throw new Error(r.motivo || 'El cupón no se puede usar en esta venta');
      monto = r.monto;
    }

    const posterior = anterior - meta;
    const mov = await client.query(
      `INSERT INTO rewards_movements
         (account_id, tenant_id, tipo, puntos, balance_anterior, balance_posterior,
          folio_venta, usuario, motivo, metadata, sucursal_id)
       VALUES ($1, $2, 'premio', $3, $4, $5, $6, $7, 'Premio por visitas', $8, $9)
       ON CONFLICT (tenant_id, folio_venta, tipo)
         WHERE tipo IN ('visita', 'premio') DO NOTHING`,
      [cuenta.id, programa, -meta, anterior, posterior, folio, usuario || 'operador',
        JSON.stringify({
          monto_descuento: monto, visitas: meta, unidad: 'visitas',
          // 187: qué cupón se cobró, para el historial y la caja (el de
          // pesos sin nombre propio queda como siempre).
          ...(info.clasico ? {} : {
            premio_tipo: info.tipo, premio: info.nombre,
            ...(info.tipo === 'porcentaje' ? { porcentaje: info.porcentaje, tope: info.tope } : {}),
            ...(info.tipo === 'producto' ? { producto: info.producto } : {}),
          }),
        }), String(tenantId)]);
    if (mov.rowCount === 0) {
      await client.query('ROLLBACK');
      console.log(`[Rewards] Premio duplicado ignorado — ${folio}`);
      return null;
    }
    await client.query(
      `UPDATE rewards_accounts
          SET visitas_balance = $1, premios_canjeados_total = premios_canjeados_total + 1, updated_at = NOW()
        WHERE id = $2`,
      [posterior, cuenta.id]);
    await estamparCanjeEnPedido(client, folio, tenantId, {
      monto, puntos: 0, pedidoActivo: pedidoActivo || null,
      snapshot: { tipo: 'premio', visitas: meta, puntos: 0, monto, usuario, ...(info.clasico ? {} : { premio: info.nombre }) },
    });
    await client.query('COMMIT');
    console.log(`[Rewards] Premio: ${folio} — ${telefono} -${meta} visitas (${pesos(monto)} desc)`);
    return { tipo: 'premio', puntos: 0, visitas: meta, monto, balancePosterior: posterior, ...(info.clasico ? {} : { premio: info.nombre }) };
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    if (e.code === '23505') {
      console.log(`[Rewards] Premio duplicado ignorado — ${folio}`);
      return null;
    }
    throw e;
  } finally {
    client.release();
  }
}

// 188: cobrar un cupón de escalón ya bloqueado (`fila`), dentro de la
// transacción de registrarPremio. No mueve visitas: el cupón queda cobrado
// con la venta y el movimiento que lo usaron. Mismas reglas de monto que el
// final, contra la venta guardada. El premio por folio sigue siendo uno solo
// (mismo índice único): una venta usa un cupón.
async function cobrarCuponDeEscalon(client, { folio, telefono, usuario, tenantId, programa, cuenta, fila, info, monto, anterior }) {
  const { rows: [pedidoActivo] } = await client.query(
    `SELECT datos FROM pedidos_activos
      WHERE folio = $1 AND negocio_id = $2 FOR UPDATE`,
    [folio, tenantId]);
  const totalVenta = Number(pedidoActivo?.datos?.total);
  if (info.tipo === 'pesos') {
    if (pedidoActivo && pedidoActivo.datos?.rewards_canje == null && Number.isFinite(totalVenta) && totalVenta + 0.009 < monto) {
      throw new Error(`El cupón es de ${pesos(monto)}: la compra debe ser de al menos esa cantidad`);
    }
  } else {
    if (!pedidoActivo) throw new Error('No se encontró la venta para calcular el cupón');
    const r = montoPremioEnVenta(info, { total: totalVenta, items: pedidoActivo.datos?.items });
    if (!r.cabe) throw new Error(r.motivo || 'El cupón no se puede usar en esta venta');
    monto = r.monto;
  }
  const cupon = { id: Number(fila.id), escalon: Number(fila.escalon) };
  const mov = await client.query(
    `INSERT INTO rewards_movements
       (account_id, tenant_id, tipo, puntos, balance_anterior, balance_posterior,
        folio_venta, usuario, motivo, metadata, sucursal_id)
     VALUES ($1, $2, 'premio', 0, $3, $3, $4, $5, 'Cupón de escalón', $6, $7)
     ON CONFLICT (tenant_id, folio_venta, tipo)
       WHERE tipo IN ('visita', 'premio') DO NOTHING
     RETURNING id`,
    [cuenta.id, programa, anterior, folio, usuario || 'operador',
      JSON.stringify({
        monto_descuento: monto, visitas: 0, unidad: 'visitas',
        cupon_id: String(cupon.id), escalon: cupon.escalon, escalon_visitas: Number(fila.visitas),
        premio_tipo: info.tipo, premio: info.nombre,
        ...(info.tipo === 'porcentaje' ? { porcentaje: info.porcentaje, tope: info.tope } : {}),
        ...(info.tipo === 'producto' ? { producto: info.producto } : {}),
      }), String(tenantId)]);
  if (mov.rowCount === 0) {
    await client.query('ROLLBACK');
    console.log(`[Rewards] Premio duplicado ignorado — ${folio}`);
    return null;
  }
  await client.query(
    `UPDATE rewards_cupones
        SET canjeado_at = NOW(), canjeado_folio = $2, canjeado_movimiento_id = $3, canjeado_sucursal = $4
      WHERE id = $1`,
    [cupon.id, folio, mov.rows[0].id, String(tenantId)]);
  await client.query(
    `UPDATE rewards_accounts
        SET premios_canjeados_total = premios_canjeados_total + 1, updated_at = NOW()
      WHERE id = $1`,
    [cuenta.id]);
  await estamparCanjeEnPedido(client, folio, tenantId, {
    monto, puntos: 0, pedidoActivo: pedidoActivo || null,
    snapshot: { tipo: 'premio', visitas: 0, puntos: 0, monto, usuario, premio: info.nombre, cupon },
  });
  await client.query('COMMIT');
  console.log(`[Rewards] Cupón de escalón: ${folio} — ${telefono} cupón ${cupon.id} «${info.nombre}» (${pesos(monto)} desc)`);
  return { tipo: 'premio', puntos: 0, visitas: 0, monto, balancePosterior: anterior, premio: info.nombre, cupon };
}

// ─── Consultar el canje ya registrado de un folio ────────────────────────────
// Para cobros reintentados (reingeniería UX): registrarCanje es idempotente
// por folio (idx_rewards_movements_no_dup) y devuelve null en el duplicado;
// esta lectura recupera puntos y monto del canje original sin volver a mover
// saldo. Devuelve null si el folio no tiene canje. Un premio de visitas sale
// con `tipo: 'premio'` y `puntos: 0` (lo que se descontó fueron visitas).
export async function obtenerCanjeDeFolio(folio, tenantId = DEFAULT_TENANT) {
  // En el programa (186) o, si se hizo antes de unirse, en el de la sucursal.
  const { rows } = await pool.query(
    `SELECT tipo, puntos, metadata, usuario FROM rewards_movements
     WHERE folio_venta = $1 AND tenant_id = ANY($2::text[]) AND tipo IN ('canje', 'premio')
     ORDER BY id
     LIMIT 1`,
    [folio, [...new Set([await programaRewards(tenantId), String(tenantId)])]]
  );
  if (!rows.length) return null;
  const meta = rows[0].metadata || {};
  if (rows[0].tipo === 'premio') {
    return {
      tipo: 'premio',
      puntos: 0,
      visitas: Math.abs(parseInt(rows[0].puntos, 10) || 0),
      monto: parseFloat(meta.monto_descuento) || 0,
      usuario: rows[0].usuario || null,
      ...(meta.premio ? { premio: String(meta.premio) } : {}),
      // 188: un cupón de escalón (no descontó visitas).
      ...(meta.cupon_id ? { cupon: { id: Number(meta.cupon_id), escalon: Number(meta.escalon) || null } } : {}),
    };
  }
  return {
    puntos: Math.abs(parseInt(rows[0].puntos, 10) || 0),
    monto: parseFloat(meta.monto_descuento) || 0,
    usuario: rows[0].usuario || null,
  };
}

// ─── Revertir movimientos de un folio (al cancelar una venta) ────────────────
// Crea un movimiento tipo 'reverso' por cada movimiento original del folio.
// Fire-and-forget desde el endpoint de cancelación — la cancelación siempre procede.
// El saldo nunca queda en negativo (se recorta a 0).
// 186: busca en el programa y en el de la sucursal (una venta de antes de
// unirse quedó en el suyo). Cada reverso va al programa de su movimiento
// original y a su sucursal.
export async function revertirMovimientosFolio(folio, tenantId = DEFAULT_TENANT) {
  const { rows: movimientos } = await pool.query(
    `SELECT m.*, a.telefono
     FROM rewards_movements m
     JOIN rewards_accounts a ON a.id = m.account_id
     WHERE m.folio_venta = $1 AND m.tenant_id = ANY($2::text[])
       AND m.tipo IN ('acumulacion','canje','visita','premio')`,
    [folio, [...new Set([await programaRewards(tenantId), String(tenantId)])]]
  );

  if (!movimientos.length) {
    console.log(`[Rewards] Sin movimientos que revertir para ${folio}`);
    return null;
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    for (const mov of movimientos) {
      // Visitas (migración 183): su reverso es 'visita_reverso' y mueve las
      // visitas, no los puntos.
      const esVisita = mov.tipo === 'visita' || mov.tipo === 'premio';
      // Evitar reverso duplicado por movimiento original
      const { rows: [existeReverso] } = await client.query(
        `SELECT id FROM rewards_movements
         WHERE tenant_id = $1 AND tipo = $3
           AND metadata->>'movimiento_original_id' = $2`,
        [mov.tenant_id, String(mov.id), esVisita ? 'visita_reverso' : 'reverso']
      );
      if (existeReverso) {
        console.log(`[Rewards] Reverso ya existe para mov ${mov.id} — skip`);
        continue;
      }

      const { rows: [cuenta] } = await client.query(
        'SELECT * FROM rewards_accounts WHERE id = $1 FOR UPDATE',
        [mov.account_id]
      );
      if (!cuenta) continue;

      if (esVisita) {
        // Una visita se quita (sin bajar de cero: si ya se gastó en un premio,
        // no se cobra de vuelta); un premio regresa sus visitas.
        const visAnterior = parseInt(cuenta.visitas_balance, 10) || 0;
        const visPosterior = Math.max(0, visAnterior - mov.puntos);
        await client.query(
          `INSERT INTO rewards_movements
             (account_id, tenant_id, tipo, puntos, balance_anterior, balance_posterior,
              folio_venta, usuario, motivo, metadata, sucursal_id)
           VALUES ($1, $2, 'visita_reverso', $3, $4, $5, $6, 'sistema', $7, $8, $9)`,
          [cuenta.id, mov.tenant_id, visPosterior - visAnterior, visAnterior, visPosterior, folio,
            `Reverso por cancelación de venta ${folio}`,
            JSON.stringify({ movimiento_original_id: String(mov.id), tipo_original: mov.tipo, unidad: 'visitas' }),
            mov.sucursal_id || String(tenantId)]);
        await client.query(
          `UPDATE rewards_accounts
              SET visitas_balance = $1,
                  visitas_total = GREATEST(0, visitas_total - $3),
                  premios_canjeados_total = GREATEST(0, premios_canjeados_total - $4),
                  updated_at = NOW()
            WHERE id = $2`,
          [visPosterior, cuenta.id, mov.tipo === 'visita' ? 1 : 0, mov.tipo === 'premio' ? 1 : 0]);
        await revertirCuponesDelMovimiento(client, mov, folio);
        continue;
      }

      // puntos del movimiento original pueden ser negativos (canje) o positivos (acumulacion)
      const puntosReverso   = -mov.puntos; // invertir el signo
      const balAnterior     = cuenta.puntos_balance;
      const balPosterior    = Math.max(0, balAnterior + puntosReverso);
      const puntosEfectivos = balPosterior - balAnterior;

      await client.query(
        `INSERT INTO rewards_movements
           (account_id, tenant_id, tipo, puntos, balance_anterior, balance_posterior,
            folio_venta, usuario, motivo, metadata, sucursal_id)
         VALUES ($1, $2, 'reverso', $3, $4, $5, $6, 'sistema', $7, $8, $9)`,
        [
          cuenta.id, mov.tenant_id, puntosEfectivos,
          balAnterior, balPosterior,
          folio,
          `Reverso por cancelación de venta ${folio}`,
          JSON.stringify({ movimiento_original_id: String(mov.id), tipo_original: mov.tipo }),
          mov.sucursal_id || String(tenantId),
        ]
      );

      await client.query(
        `UPDATE rewards_accounts SET puntos_balance = $1, updated_at = NOW() WHERE id = $2`,
        [balPosterior, cuenta.id]
      );

      // Ajustar acumulados históricos
      if (mov.tipo === 'acumulacion') {
        await client.query(
          `UPDATE rewards_accounts
           SET puntos_acumulados_total = GREATEST(0, puntos_acumulados_total + $1)
           WHERE id = $2`,
          [puntosEfectivos, cuenta.id]
        );
      } else if (mov.tipo === 'canje') {
        // revertir canje devuelve puntos → reduce canjeados_total
        await client.query(
          `UPDATE rewards_accounts
           SET puntos_canjeados_total = GREATEST(0, puntos_canjeados_total - $1)
           WHERE id = $2`,
          [mov.puntos * -1, cuenta.id] // mov.puntos era negativo, negarlo = positivo = lo que se canjeó
        );
      }
    }

    await client.query('COMMIT');
    console.log(`[Rewards] ✅ Reverso completado para ${folio}`);
    return true;

  } catch (e) {
    await client.query('ROLLBACK');
    console.error(`[Rewards] ❌ Error revertiendo ${folio}:`, e.message);
    throw e;
  } finally {
    client.release();
  }
}

// 188: lo que una venta cancelada les hace a los cupones de escalón.
//   · La visita que ganó un cupón que nadie usó: el cupón se revoca. Si ya se
//     usó en otra venta, se queda usado (igual que una visita gastada en un
//     premio no se cobra de vuelta).
//   · El premio que usó un cupón: el cupón regresa a la persona, salvo que la
//     visita que lo ganó también se haya cancelado (entonces queda revocado).
async function revertirCuponesDelMovimiento(client, mov, folio) {
  if (mov.tipo === 'visita') {
    await client.query(
      `UPDATE rewards_cupones
          SET revocado_at = NOW(), revocado_motivo = $2
        WHERE ganado_movimiento_id = $1 AND canjeado_at IS NULL AND revocado_at IS NULL`,
      [mov.id, `Venta cancelada (${folio})`]);
    return;
  }
  if (mov.tipo === 'premio') {
    await client.query(
      `UPDATE rewards_cupones c
          SET canjeado_at = NULL, canjeado_folio = NULL, canjeado_movimiento_id = NULL, canjeado_sucursal = NULL,
              revocado_at = CASE WHEN g.cancelada THEN NOW() END,
              revocado_motivo = CASE WHEN g.cancelada THEN $2 END
         FROM (SELECT c2.id, EXISTS (
                 SELECT 1 FROM rewards_movements r
                  WHERE r.tipo = 'visita_reverso'
                    AND r.metadata->>'movimiento_original_id' = c2.ganado_movimiento_id::text) AS cancelada
                 FROM rewards_cupones c2 WHERE c2.canjeado_movimiento_id = $1) g
        WHERE c.id = g.id`,
      [mov.id, `Se canceló la venta que lo ganó (cupón devuelto por ${folio})`]);
  }
}

// ─── Ajuste manual de puntos (solo admin) ────────────────────────────────────
// tipo: 'ajuste_positivo' | 'ajuste_negativo'
// motivo: obligatorio, se guarda en el movimiento
export async function ajustarPuntosManual(telefono, puntos, tipo, motivo, usuario, tenantId = DEFAULT_TENANT) {
  if (!['ajuste_positivo', 'ajuste_negativo'].includes(tipo)) {
    throw new Error('Tipo de ajuste inválido');
  }
  if (!motivo?.trim()) throw new Error('El motivo es obligatorio');
  puntos = parseInt(puntos);
  if (!puntos || puntos <= 0) throw new Error('Los puntos deben ser un entero positivo');
  // Puntos y visitas van separados (4-dic): en modo visitas los saldos de
  // puntos quedan congelados, tal cual, hasta que el negocio regrese a puntos.
  if (esModoVisitas(await obtenerConfig(tenantId))) {
    throw new Error('Este programa es por visitas: los puntos no se ajustan');
  }

  // 186: la cuenta es del programa; el movimiento guarda la sucursal desde
  // donde se ajustó.
  const programa = await programaRewards(tenantId);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Teléfono exacto (el de la cuenta que el administrador abrió). Una
    // cuenta dada de baja (anulada o fusionada) no se ajusta a mano: eso lo
    // revierte el script de saneamiento, con su bitácora.
    const { rows: [cuenta] } = await client.query(
      'SELECT * FROM rewards_accounts WHERE telefono = $1 AND tenant_id = $2 FOR UPDATE',
      [telefono, programa]
    );
    if (!cuenta) throw new Error('Cuenta Rewards no encontrada');
    if (!cuenta.activo) throw new Error('Esa cuenta de Rewards está dada de baja');

    const delta         = tipo === 'ajuste_positivo' ? puntos : -puntos;
    const balAnterior   = cuenta.puntos_balance;
    const balPosterior  = Math.max(0, balAnterior + delta);

    await client.query(
      `INSERT INTO rewards_movements
         (account_id, tenant_id, tipo, puntos, balance_anterior, balance_posterior,
          folio_venta, usuario, motivo, sucursal_id)
       VALUES ($1, $2, $3, $4, $5, $6, NULL, $7, $8, $9)`,
      [cuenta.id, programa, tipo, delta, balAnterior, balPosterior, usuario, motivo.trim(), String(tenantId)]
    );

    await client.query(
      `UPDATE rewards_accounts SET puntos_balance = $1, updated_at = NOW() WHERE id = $2`,
      [balPosterior, cuenta.id]
    );

    await client.query('COMMIT');
    console.log(`[Rewards] Ajuste manual: ${telefono} ${tipo} ${puntos} pts (${motivo}) por ${usuario}`);
    return { balanceAnterior: balAnterior, balancePosterior: balPosterior };

  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

// ─── Ajuste manual de visitas (solo admin, migración 183) ────────────────────
// Igual que el de puntos, sobre las visitas: un sello que la caja olvidó, o
// uno mal puesto. Queda como 'visita_ajuste' con su motivo y quién lo hizo.
// No cuenta en `visitas_total`, que es lo que de verdad compró la persona.
export async function ajustarVisitasManual(telefono, visitas, tipo, motivo, usuario, tenantId = DEFAULT_TENANT) {
  if (!['ajuste_positivo', 'ajuste_negativo'].includes(tipo)) throw new Error('Tipo de ajuste inválido');
  if (!motivo?.trim()) throw new Error('El motivo es obligatorio');
  const n = parseInt(visitas, 10);
  if (!n || n <= 0 || n > 100) throw new Error('Las visitas deben ser un entero de 1 a 100');

  const programa = await programaRewards(tenantId);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: [cuenta] } = await client.query(
      'SELECT * FROM rewards_accounts WHERE telefono = $1 AND tenant_id = $2 FOR UPDATE',
      [telefono, programa]);
    if (!cuenta) throw new Error('Cuenta Rewards no encontrada');
    if (!cuenta.activo) throw new Error('Esa cuenta de Rewards está dada de baja');

    const anterior = parseInt(cuenta.visitas_balance, 10) || 0;
    const posterior = Math.max(0, anterior + (tipo === 'ajuste_positivo' ? n : -n));
    const mov = await client.query(
      `INSERT INTO rewards_movements
         (account_id, tenant_id, tipo, puntos, balance_anterior, balance_posterior,
          folio_venta, usuario, motivo, metadata, sucursal_id)
       VALUES ($1, $2, 'visita_ajuste', $3, $4, $5, NULL, $6, $7, $8, $9)
       RETURNING id`,
      [cuenta.id, programa, posterior - anterior, anterior, posterior, usuario, motivo.trim(),
        JSON.stringify({ unidad: 'visitas', tipo_ajuste: tipo }), String(tenantId)]);
    await client.query(
      'UPDATE rewards_accounts SET visitas_balance = $1, updated_at = NOW() WHERE id = $2',
      [posterior, cuenta.id]);
    // 188: un sello que la caja olvidó también da el cupón del escalón que
    // cruza. Quitar sellos no quita cupones ya ganados (eso lo decide quien
    // ajusta, cobrándolo o no).
    const ganados = posterior > anterior
      ? await darCuponesDeEscalon(client, {
        config: await obtenerConfig(tenantId), cuenta, programa, anterior, posterior,
        movimientoId: mov.rows[0]?.id || null, sucursal: tenantId,
      })
      : [];
    await client.query('COMMIT');
    console.log(`[Rewards] Ajuste manual de visitas: ${telefono} ${tipo} ${n} (${motivo}) por ${usuario}${ganados.length ? ` — cupones de escalón: ${ganados.length}` : ''}`);
    return { balanceAnterior: anterior, balancePosterior: posterior, unidad: 'visitas',
      ...(ganados.length ? { cuponesGanados: ganados.map((g) => ({ id: g.id, nombre: g.premio.nombre })) } : {}) };
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

// ─── «¿Cuántos puntos tengo?» por WhatsApp ───────────────────────────────────
// La respuesta directa del bot (whatsapp-meta.js solo la manda). Antes decía
// «¡Tu próximo pedido los genera automáticamente!», y lo decía aunque el
// programa estuviera apagado o el negocio ni siquiera tuviera Rewards: desde
// la fase 3 comprar no inscribe, así que eso ya sería falso (decisión de
// Mario del 23-nov: corregir el texto, sin cambiar el flujo del bot).
//
// Siempre devuelve un texto fijo: ninguna de estas respuestas la improvisa
// el modelo.

/**
 * La liga a «Mi cuenta» de la tienda en línea del negocio, donde la persona
 * se inscribe con su teléfono verificado por código. null si el negocio no
 * tiene tienda publicada con cuentas de cliente, o si el servidor no conoce
 * su dirección pública.
 */
export async function ligaMiCuenta(negocioId) {
  const base = String(process.env.XABOR_URL_PUBLICA || process.env.BASE_URL || process.env.PUBLIC_URL || '')
    .trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(base)) return null;
  try {
    const { rows: [t] } = await pool.query(
      `SELECT COALESCE(t.slug_publico, n.slug) AS slug
         FROM tienda_config t JOIN negocios n ON n.id = t.negocio_id
        WHERE t.negocio_id::text = $1 AND t.estado = 'publicada' AND t.cuentas_clientes IS TRUE
          AND n.activo AND n.estado IS DISTINCT FROM 'suspendido'`, [String(negocioId)]);
    if (!t?.slug) return null;
    const estado = await obtenerEstadoModulo(negocioId, 'tienda_online');
    if (!['activo', 'contratado'].includes(estado)) return null;
    return `${base}/t/${encodeURIComponent(t.slug)}#mi-cuenta`;
  } catch (e) {
    console.error(`[Rewards] No se pudo armar la liga de Mi cuenta: ${e.message}`);
    return null;
  }
}

export async function textoPuntosWhatsApp(negocioId, telefono) {
  const estado = await obtenerEstadoModulo(negocioId, 'rewards');
  const config = REWARDS_ESTADOS_DISPONIBLES.includes(estado) ? await obtenerConfig(negocioId) : null;
  if (!config) return 'Por ahora no tenemos programa de puntos.';
  const programa = config.nombre_programa || 'nuestro programa de puntos';
  if (!config.activo) return `${programa} está en pausa por ahora. Te avisaremos cuando regrese.`;

  const liga = await ligaMiCuenta(negocioId);
  const donde = liga
    ? `en caja con tu nombre y teléfono, o aquí: ${liga}`
    : 'en caja con tu nombre y teléfono';

  const cuenta = await obtenerCuentaPorTelefono(telefono, negocioId);
  if (esModoVisitas(config)) {
    const filas = cuenta?.inscrito_at ? await cuponesVigentes(pool, cuenta.id) : [];
    return textoVisitasWhatsApp(config, programa, cuenta, donde, filas);
  }
  if (cuenta?.inscrito_at) {
    const nivel = calcularNivel(cuenta.puntos_acumulados_total);
    const msgNivel = nivel.siguiente
      ? `Faltan ${nivel.falta} pts para llegar a ${nivel.siguiente} ${nivel.nombre === 'Bronze' ? '🥈' : '🥇'}`
      : '¡Eres miembro Gold! 🏆';
    return `🏆 Tu saldo de ${programa}:\n\n*${cuenta.puntos_balance} puntos* ${nivel.emoji} ${nivel.nombre}\n${msgNivel}\n\nAcumulados en total: ${cuenta.puntos_acumulados_total} pts`;
  }
  if (cuenta && cuenta.puntos_balance > 0) {
    return `Tienes *${cuenta.puntos_balance} puntos* guardados en ${programa}, pero todavía no estás inscrito. Inscríbete gratis ${donde} para usarlos y seguir ganando.`;
  }
  return `Todavía no estás inscrito en ${programa}. Inscríbete gratis ${donde}: así cada compra te da puntos.`;
}

// «¿Cuántos puntos tengo?» en modo visitas: solo la tarjeta de sellos.
function textoVisitasWhatsApp(config, programa, cuenta, donde, filas = []) {
  if (!cuenta?.inscrito_at) {
    return `Todavía no estás inscrito en ${programa}. Inscríbete gratis ${donde}: así cada visita cuenta para tu cupón.`;
  }
  const e = estadoVisitas(cuenta.visitas_balance, config, filas);
  if (e.escalera) {
    // 188: los cupones guardados y lo que falta para el siguiente premio.
    const listos = e.cupones.length === 1
      ? `Tu ${cuponEnNegritas(e.cupones[0].premio)} está listo. Pídelo en caja.\n`
      : e.cupones.length > 1
        ? `Tienes ${e.cupones.length} cupones listos: ${e.cupones.map((c) => `*«${c.premio.nombre}»*`).join(', ')}. Pide uno en cada visita.\n`
        : '';
    return `🏆 Tu tarjeta de ${programa}:\n\n*${e.sellos} de ${e.meta} visitas*\n${listos}Te ${faltanVisitas(e.siguiente.faltan)} para tu ${cuponDe(e.siguiente.premio)}.`;
  }
  // Sin escalera, el texto de siempre. Un cupón de escalón que quedó
  // guardado de antes cuenta como listo (es el primero de la lista).
  const estado = e.premios > 0
    ? `¡Tu ${cuponEnNegritas(e.cupones[0]?.premio || e.premioInfo)} está listo! Pídelo en caja.`
    : `Te ${e.faltan === 1 ? 'falta *1 visita*' : `faltan *${e.faltan} visitas*`} para tu ${cuponDe(e.premioInfo)}.`;
  return `🏆 Tu tarjeta de ${programa}:\n\n*${e.sellos} de ${e.meta} visitas*\n${estado}`;
}
