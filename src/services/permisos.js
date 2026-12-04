// Permisos por persona (Fase 1, migración 176).
//
// Hasta aquí el panel tenía dos niveles: el administrador (todo) y el
// operador (rol 'staff': pedidos, POS y mesas). Ahora cada persona con rol
// 'staff' tiene un PERFIL (una plantilla) y, encima, casillas que le agregan o
// le quitan permisos sueltos. El administrador sigue con todo y no se edita
// (así nadie se deja fuera de su propio negocio); el mesero sigue entrando
// solo a Mesas con su PIN.
//
// Lo que un permiso abre lo decide el SERVIDOR, no la pantalla:
// resolverNegocioSeguro('admin') (requireAdminSeguro) deja pasar a un staff
// solo si la ruta exacta (método + patrón de Express) está en RUTAS_POR_PERMISO
// y su persona tiene ese permiso. Una ruta que no está aquí sigue siendo solo
// de administrador: el mapa es una lista cerrada, como ABIERTAS_AL_OPERADOR
// (test/fase-permisos-operador.mjs). Lo vigila test/fase-permisos-por-persona.mjs.
//
// Sin perfil (todas las cuentas de staff anteriores a la 176) = «cajera» sin
// casillas = exactamente el operador de antes: no cambia nada hasta que el
// administrador lo decide en Configuración › Usuarios.

export const PERMISOS = Object.freeze({
  chats: Object.freeze({
    texto: 'Chats', tipo: 'pantalla',
    ayuda: 'Leer y contestar las conversaciones de WhatsApp, y pausar o reactivar el bot con un cliente. La configuración del bot sigue siendo del administrador.',
  }),
  caja: Object.freeze({
    texto: 'Caja y corte', tipo: 'pantalla',
    ayuda: 'Corte del día con sus totales, fondo, entradas y salidas de efectivo, y cerrar el corte.',
  }),
  clientes: Object.freeze({
    texto: 'Clientes', tipo: 'pantalla',
    ayuda: 'Consultar la lista de clientes y la ficha de cada uno. Cambiar datos sigue siendo del administrador.',
  }),
  reportes: Object.freeze({
    texto: 'Reportes', tipo: 'pantalla',
    ayuda: 'Ventas, productos y transacciones. El asistente y las correcciones de venta siguen siendo del administrador.',
  }),
  historial: Object.freeze({
    texto: 'Historial de pedidos', tipo: 'pantalla',
    ayuda: 'Pedidos de días anteriores, con sus importes.',
  }),
  bitacora_cuentas: Object.freeze({
    texto: 'Bitácora de cuentas', tipo: 'pantalla',
    ayuda: 'Dentro de Caja: los platillos quitados de las mesas y lo que cambió en una cuenta después de imprimir la precuenta, con quién lo hizo. Va junto con «Caja y corte».',
  }),
  corregir_pago: Object.freeze({
    texto: 'Corregir forma de pago', tipo: 'accion',
    ayuda: 'Cambiar la forma de pago de un pedido ya cobrado (botón ✏️).',
  }),
  reimprimir_comanda: Object.freeze({
    texto: 'Reimprimir comanda', tipo: 'accion',
    ayuda: 'Mandar otra vez a cocina la comanda de un pedido.',
  }),
  devoluciones: Object.freeze({
    texto: 'Registrar devoluciones', tipo: 'accion',
    ayuda: 'Devolver dinero de un pedido cobrado; resta del corte.',
  }),
  // Personal sin dinero (1-dic-2026, decisión del dueño): la encargada de
  // sucursal da de alta empleados, horarios y descansos sin ser administradora.
  personal: Object.freeze({
    texto: 'Personal', tipo: 'pantalla',
    ayuda: 'Empleados, horarios y días de descanso, asistencia y lo que hay por resolver, permisos, vacaciones e incapacidades. Sueldos, prenómina, el cierre de la semana y las tablets siguen siendo del administrador.',
  }),
});

export const CLAVES_PERMISOS = Object.freeze(Object.keys(PERMISOS));

// Plantillas. 'cajera' sin permisos extra es el operador de siempre.
export const PERFILES = Object.freeze({
  cajera: Object.freeze({
    texto: 'Cajera',
    ayuda: 'Toma pedidos, cobra y atiende mesas. Lo demás, solo si le marcas la casilla.',
    permisos: Object.freeze([]),
  }),
  encargado: Object.freeze({
    texto: 'Encargado',
    ayuda: 'Lo de la cajera más chats, caja, clientes, reportes, historial y Personal (sin sueldos ni prenómina). No ve menú, configuración ni usuarios.',
    permisos: Object.freeze([...CLAVES_PERMISOS]),
  }),
});

export const PERFIL_POR_OMISION = 'cajera';

function lista(valor) {
  if (Array.isArray(valor)) return valor;
  if (typeof valor === 'string') { try { const v = JSON.parse(valor); return Array.isArray(v) ? v : []; } catch { return []; } }
  return [];
}

/** Perfil vigente de un staff: el guardado si existe, si no el de omisión. */
export function perfilDe(membresia) {
  const p = membresia?.perfil;
  return typeof p === 'string' && PERFILES[p] ? p : PERFIL_POR_OMISION;
}

/**
 * Permisos de una membresía ({ rol, perfil, permisos_agregados, permisos_quitados }).
 * Administrador: todos. Staff: los del perfil + agregados − quitados.
 * Cualquier otro rol (mesero, desconocido): ninguno. Claves que no están en
 * el catálogo se ignoran (fallo cerrado).
 */
export function permisosEfectivos(membresia) {
  const rol = membresia?.rol;
  if (rol === 'admin') return new Set(CLAVES_PERMISOS);
  if (rol !== 'staff') return new Set();
  const s = new Set(PERFILES[perfilDe(membresia)].permisos);
  for (const p of lista(membresia.permisos_agregados)) if (PERMISOS[p]) s.add(p);
  for (const p of lista(membresia.permisos_quitados)) s.delete(p);
  return s;
}

/**
 * Valida lo que manda la pantalla de Usuarios y lo reduce a la forma que se
 * guarda: solo lo que difiere del perfil (agregados = marcados que el perfil
 * no trae; quitados = desmarcados que el perfil sí trae). Lanza
 * PERMISOS_INVALIDOS con un texto para mostrar.
 */
export function normalizarCambioPermisos(cuerpo) {
  const perfil = cuerpo?.perfil;
  if (typeof perfil !== 'string' || !PERFILES[perfil]) {
    throw Object.assign(new Error('Elige un perfil válido'), { code: 'PERMISOS_INVALIDOS' });
  }
  const marcados = cuerpo?.permisos;
  if (!Array.isArray(marcados) || marcados.length > CLAVES_PERMISOS.length * 2) {
    throw Object.assign(new Error('Lista de permisos inválida'), { code: 'PERMISOS_INVALIDOS' });
  }
  const desconocidos = marcados.filter(p => typeof p !== 'string' || !PERMISOS[p]);
  if (desconocidos.length) {
    throw Object.assign(new Error('Hay permisos que no existen'), { code: 'PERMISOS_INVALIDOS' });
  }
  const quiere = new Set(marcados);
  const base = new Set(PERFILES[perfil].permisos);
  return {
    perfil,
    agregados: CLAVES_PERMISOS.filter(p => quiere.has(p) && !base.has(p)),
    quitados: CLAVES_PERMISOS.filter(p => !quiere.has(p) && base.has(p)),
  };
}

// ─── Qué ruta abre cada permiso ─────────────────────────────────────────────
// Método + patrón EXACTO de Express (req.route.path). Solo rutas que hoy
// tienen requireAdminSeguro: lo que ya era del operador no se toca, y lo que
// usa otra puerta de administrador (requireAdminNegocio, requireSuperadmin,
// soloAdmin dentro de la ruta, app.use de un prefijo) sigue siendo solo del
// administrador aunque esté aquí -- la suite rechaza esas entradas.
export const RUTAS_POR_PERMISO = Object.freeze({
  chats: Object.freeze([
    'GET /api/conversaciones',
    'GET /api/conversaciones/revision-en-lote',
    'POST /api/conversaciones/revision-en-lote',
    'GET /api/conversacion/:telefono',
    'POST /api/conversacion/:telefono/pausar',
    'POST /api/conversacion/:telefono/reactivar',
    'GET /api/conversacion/:telefono/estado-bot',
    'POST /api/send-message',
    'POST /api/imagenes/enviar',
    'GET /api/imagenes/:id',
    'GET /api/imagenes/:id/archivo',
    'POST /api/documentos/enviar',
    'GET /api/documentos/:id',
    'GET /api/documentos/:id/archivo',
    'GET /api/bot-whatsapp',
  ]),
  caja: Object.freeze([
    'GET /api/corte-caja',
    'GET /api/corte-caja/historial',
    'POST /api/corte-caja/movimientos',
    'PATCH /api/corte-caja/movimientos/:id',
    'POST /api/corte-caja/movimientos/:id/anular',
    'POST /api/corte-caja/cerrar',
    'GET /api/corte-caja/:fecha/ticket',
    'POST /api/corte-caja/:fecha/imprimir',
    'GET /api/caja/fondo',
    'POST /api/caja/fondo',
  ]),
  clientes: Object.freeze([
    'GET /api/admin/clientes',
    'GET /api/admin/clientes/segmentos',
    'GET /api/admin/clientes/oportunidades',
    'GET /api/admin/clientes/conversion',
    'GET /api/admin/clientes/v2',
    'GET /api/admin/clientes/v2/resumen',
    'GET /api/admin/clientes/v2/:id',
    'GET /api/rewards/cliente/:telefono/movimientos',
  ]),
  reportes: Object.freeze([
    'GET /api/reportes/ventas',
    'GET /api/ventas',
    'GET /api/ventas/resumen',
    'GET /api/reportes/productos',
    'GET /api/reportes/productos/estado',
    'GET /api/reportes/ventas/detalle',
  ]),
  historial: Object.freeze([
    'GET /api/historial',
  ]),
  // Los dos bloques de control del Corte de caja (platillos quitados de
  // mesas y cambios después de la precuenta) y la vista en vivo.
  bitacora_cuentas: Object.freeze([
    'GET /api/restaurante/cancelaciones',
    'GET /api/restaurante/bitacora-precuenta',
  ]),
  corregir_pago: Object.freeze([
    'PATCH /api/admin/pedido/:folio/pago',
  ]),
  reimprimir_comanda: Object.freeze([
    'POST /api/pedidos/:folio/reenviar-cocina',
  ]),
  devoluciones: Object.freeze([
    'POST /api/admin/pedido/:folio/devolucion',
  ]),
  // Personal (personalRutas.js, checadorRutas.js, personalOperacionRutas.js).
  // Fuera a propósito, solo del administrador: sueldos y prenómina (dinero),
  // el cierre de la semana (lo que firma las horas para pagar) y las tablets
  // con su configuración (foto al checar). La suite
  // test/fase-personal-permiso-encargado.mjs exige que CADA ruta de Personal
  // esté aquí o en su lista de «solo administrador»: una ruta nueva obliga a
  // decidir.
  personal: Object.freeze([
    // Equipo: alta, datos, baja, PIN y horario base
    'GET /api/personal/empleados',
    'POST /api/personal/empleados',
    'PATCH /api/personal/empleados/:id',
    'POST /api/personal/empleados/:id/baja',
    'POST /api/personal/empleados/:id/reactivar',
    'GET /api/personal/empleados/:id/historial',
    'GET /api/personal/sucursales',
    'GET /api/personal/empleados/:id/jornada',
    'PUT /api/personal/empleados/:id/jornada',
    'POST /api/personal/empleados/:id/pin',
    // Asistencia y «Para resolver»
    'GET /api/personal/checador/checadas',
    'GET /api/personal/checador/checadas/:id/foto',
    'POST /api/personal/checador/correcciones',
    'GET /api/personal/checador/revisar',
    'POST /api/personal/checador/revisiones',
    'POST /api/personal/checador/revisiones-secuencia',
    'GET /api/personal/checador/exportar.csv',
    'GET /api/personal/checador/exportar.pdf',
    'GET /api/personal/checador/horas',
    'GET /api/personal/checador/horas.csv',
    'POST /api/personal/checador/semana-enlace',
    'POST /api/personal/checador/ajustes-dia',
    'GET /api/personal/checador/incidencias',
    'POST /api/personal/checador/incidencias/arreglar',
    'POST /api/personal/checador/incidencias/listo',
    'POST /api/personal/checador/incidencias/sin-foto/listo',
    'GET /api/personal/checador/avisos',
    'POST /api/personal/checador/avisos/:id/atender',
    // Horarios de la semana
    'GET /api/personal/calendario',
    'POST /api/personal/calendario',
    'POST /api/personal/calendario/copiar',
    'GET /api/personal/calendario/historial',
    'GET /api/personal/calendario/diagnostico',
    'POST /api/personal/calendario/restaurar',
    'GET /api/personal/calendario.csv',
    // Permisos, vacaciones e incapacidades
    'GET /api/personal/ausencias',
    'POST /api/personal/ausencias',
    'GET /api/personal/ausencias/:id',
    'POST /api/personal/ausencias/:id/resolver',
    'GET /api/personal/vacaciones/saldo',
    'POST /api/personal/vacaciones/movimientos',
    'GET /api/personal/vacaciones/automaticas/:empleadoId',
    'POST /api/personal/vacaciones/automaticas',
    'POST /api/personal/vacaciones/automaticas/:empleadoId/actualizar',
  ]),
});

const PERMISO_DE_RUTA = new Map();
for (const [permiso, rutas] of Object.entries(RUTAS_POR_PERMISO)) {
  if (!PERMISOS[permiso]) throw new Error(`permisos.js: RUTAS_POR_PERMISO usa un permiso que no existe: ${permiso}`);
  for (const r of rutas) {
    if (PERMISO_DE_RUTA.has(r)) throw new Error(`permisos.js: la ruta ${r} está en dos permisos`);
    PERMISO_DE_RUTA.set(r, permiso);
  }
}

/**
 * Permiso que abre esta ruta para un staff, o null (solo administrador).
 * `patron` es req.route.path: sin él (middleware de app.use) no se abre nada.
 */
export function permisoDeRuta(metodo, patron) {
  if (typeof patron !== 'string' || !patron) return null;
  const m = String(metodo || '').toUpperCase() === 'HEAD' ? 'GET' : String(metodo || '').toUpperCase();
  return PERMISO_DE_RUTA.get(`${m} ${patron}`) || null;
}

// Eventos del WebSocket del panel que solo recibe el administrador, salvo que
// la persona tenga el permiso de la pantalla que los muestra.
// (documento_actualizado: la tarjeta de un PDF recibido, dentro de Chats.)
export const PERMISO_EVENTO_WS = Object.freeze({
  nuevo_mensaje: 'chats',
  bot_pausado: 'chats',
  documento_actualizado: 'chats',
});

/** Catálogo para la pantalla de Usuarios (sin funciones). */
export function catalogoPermisos() {
  return {
    permisos: CLAVES_PERMISOS.map(clave => ({ clave, ...PERMISOS[clave] })),
    perfiles: Object.entries(PERFILES).map(([clave, p]) => ({ clave, texto: p.texto, ayuda: p.ayuda, permisos: [...p.permisos] })),
    perfilPorOmision: PERFIL_POR_OMISION,
  };
}
