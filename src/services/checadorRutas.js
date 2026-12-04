import { registrarOperacionPersonal } from './personalOperacionRutas.js';
import { semanaParaEmpleado, responderSemana } from './semanaEmpleado.js';
// XECADOR · Checador — rutas (Parte B1).
//
// Dos superficies:
//
//   /api/personal/checador/*  del administrador del negocio. Las mismas tres
//                             puertas que el directorio (requireAdminModerno,
//                             soloAdminDelNegocio, requireModulo('personal')):
//                             tablets, configuración, checadas del día, fotos
//                             y avisos.
//
//   /checador y /api/checador/*  la tablet de la sucursal. No usan la sesión
//                             del panel: cada llamada lleva el token de la
//                             tablet (Authorization: Bearer). El negocio y la
//                             sucursal salen de ese token; después pasa por
//                             requireModulo('personal') como cualquier ruta.
//                             La única ruta sin token es la que canjea el
//                             código de un solo uso, con su propio límite.
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import * as C from './checadorService.js';
import { corregir } from './correccionesService.js';
import { exportarCsv, exportarPdf } from './exportacionService.js';
import { horasDeSemana, exportarHorasCsv, guardarAjusteDia } from './horasService.js';
import * as I from './incidenciasService.js';
import * as SE from './semanaEnlace.js';
import { PersonalError } from './personalService.js';

const PAGINA = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'panel', 'checador.html');
const PAGINA_SEMANA = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'panel', 'semana.html');
const sinCache = (res) => res.set('Cache-Control', 'no-store');
// Huella de la página de la tablet (30-nov-2026): la tablet se recarga sola
// cuando cambia, en vez de seguir con la versión vieja hasta que alguien la
// recargue. Sin la página (no debería pasar), sin huella: la tablet no recarga.
let HUELLA_PAGINA = null;
try { HUELLA_PAGINA = createHash('sha256').update(readFileSync(PAGINA)).digest('hex').slice(0, 16); } catch { HUELLA_PAGINA = null; }

// Canjear códigos: 10 códigos EQUIVOCADOS por IP cada 10 minutos (el código es
// de 8 caracteres y vence en 30 minutos; esto frena a quien prueba a ciegas).
// Los que sí sirven no cuentan: vincular varias tablets desde la misma red del
// restaurante no debe bloquear a nadie.
export const VINCULAR_FALLOS = 10;
const VINCULAR_VENTANA_MS = 10 * 60 * 1000;
const fallosVincular = new Map();
function limiteVincular(req, res, next) {
  const ip = req.ip || 'sin-ip';
  const ahora = Date.now();
  const lista = (fallosVincular.get(ip) || []).filter((t) => ahora - t < VINCULAR_VENTANA_MS);
  fallosVincular.set(ip, lista);
  if (lista.length >= VINCULAR_FALLOS) {
    return res.status(429).json({ error: 'Demasiados códigos equivocados. Espera unos minutos y vuelve a intentarlo.', codigo: 'DEMASIADOS_INTENTOS' });
  }
  res.on('finish', () => {
    if (res.statusCode >= 400 && res.statusCode < 500) {
      lista.push(Date.now());
      if (fallosVincular.size > 5000) fallosVincular.clear();   // no crece sin límite
    }
  });
  next();
}

// Aceptar la semana por enlace (migración 182): 30 respuestas de error por IP
// cada 10 minutos en las rutas del enlace (enlace inexistente, PIN equivocado…).
// Además, cada enlace se pausa solo tras 5 PIN equivocados (semanaEnlace.js).
export const ENLACE_IP_FALLOS = 30;
const fallosEnlaceIp = new Map();
function limiteEnlace(req, res, next) {
  const ip = req.ip || 'sin-ip';
  const ahora = Date.now();
  const lista = (fallosEnlaceIp.get(ip) || []).filter((t) => ahora - t < VINCULAR_VENTANA_MS);
  fallosEnlaceIp.set(ip, lista);
  if (lista.length >= ENLACE_IP_FALLOS) {
    return res.status(429).json({ error: 'Demasiados intentos. Espera unos minutos y vuelve a intentarlo.', codigo: 'DEMASIADOS_INTENTOS' });
  }
  res.on('finish', () => {
    if (res.statusCode >= 400 && res.statusCode < 500) {
      lista.push(Date.now());
      if (fallosEnlaceIp.size > 5000) fallosEnlaceIp.clear();
    }
  });
  next();
}
/** El enlace de req.body.token, o el error que verá el empleado. Pone req.negocioId para requireModulo. */
async function enlaceSemana(req, res, next) {
  try {
    req.enlace = await SE.abrirEnlace(req.body?.token);
  } catch (e) {
    if (e instanceof PersonalError) return res.status(e.http || 400).json({ error: e.message, codigo: e.codigo });
    console.error(`[Checador] no se pudo abrir un enlace de semana: ${e.message}`);
    return res.status(503).json({ error: 'No se pudo abrir el enlace. Inténtalo de nuevo.', codigo: 'enlace_no_verificable' });
  }
  req.negocioId = req.enlace.negocio_id;
  next();
}

/** La tablet de este token, o 401. Pone req.negocioId para requireModulo. */
async function tablet(req, res, next) {
  const m = /^Bearer\s+(\S+)$/.exec(req.get('authorization') || '');
  let d = null;
  try {
    d = m ? await C.autenticarDispositivo(m[1]) : null;
  } catch (e) {
    console.error(`[Checador] no se pudo verificar la tablet: ${e.message}`);
    return res.status(503).json({ error: 'No se pudo verificar la tablet. Inténtalo de nuevo.', codigo: 'tablet_no_verificable' });
  }
  if (!d) {
    return res.status(401).json({ error: 'Esta tablet no está autorizada para checar. Pide al administrador un código para vincularla.', codigo: 'tablet_no_autorizada' });
  }
  if (!d.sucursal_activa) {
    return res.status(403).json({ error: `La sucursal «${d.sucursal}» está desactivada: esta tablet no puede checar.`, codigo: 'sucursal_inactiva' });
  }
  req.dispositivo = d;
  req.negocioId = d.negocio_id;
  next();
}

export function registrarRutasChecador(app, { puertas, requireModulo, manejar }) {
  if (!Array.isArray(puertas) || typeof requireModulo !== 'function' || typeof manejar !== 'function') {
    throw new Error('registrarRutasChecador necesita las puertas, requireModulo y manejar');
  }

  // ── Administrador ─────────────────────────────────────────────────────────
  app.get('/api/personal/checador/config', ...puertas, manejar(async (req, res) => {
    res.json(await C.obtenerConfig(req.negocioId));
  }));
  app.put('/api/personal/checador/config', ...puertas, manejar(async (req, res) => {
    res.json(await C.guardarConfig(req.negocioId, req.body, { actorId: req.usuarioId }));
  }));

  app.get('/api/personal/checador/dispositivos', ...puertas, manejar(async (req, res) => {
    res.json({ dispositivos: await C.listarDispositivos(req.negocioId) });
  }));
  // El código de un solo uso viaja SOLO en esta respuesta.
  app.post('/api/personal/checador/dispositivos', ...puertas, manejar(async (req, res) => {
    const r = await C.crearDispositivo(req.negocioId, req.body, { actorId: req.usuarioId });
    sinCache(res);
    res.status(201).json(r);
  }));
  app.post('/api/personal/checador/dispositivos/:id/revocar', ...puertas, manejar(async (req, res) => {
    res.json({ dispositivo: await C.revocarDispositivo(req.negocioId, req.params.id, { actorId: req.usuarioId }) });
  }));

  app.get('/api/personal/checador/checadas', ...puertas, manejar(async (req, res) => {
    const fecha = typeof req.query.fecha === 'string' ? req.query.fecha : undefined;
    res.json(await C.listarChecadas(req.negocioId, { fecha }));
  }));
  app.get('/api/personal/checador/checadas/:id/foto', ...puertas, manejar(async (req, res) => {
    const f = await C.obtenerFoto(req.negocioId, req.params.id);
    res.set('Cache-Control', 'private, no-store');
    res.type(f.mime).send(f.datos);
  }));

  // Corregir (Parte B2): agregar, modificar, anular o restaurar. Un evento
  // nuevo con motivo y autor; la checada original no se toca. `base` es la
  // última corrección que vio la pantalla: si otra persona corrigió después,
  // 409 CORRECCION_CAMBIO en vez de pisarla.
  app.post('/api/personal/checador/correcciones', ...puertas, manejar(async (req, res) => {
    const b = req.body && typeof req.body === 'object' ? req.body : {};
    const correccion = await corregir(req.negocioId, {
      accion: b.accion, checada_id: b.checada_id, correccion_id: b.correccion_id, empleado_id: b.empleado_id,
      tipo: b.tipo, hora: b.hora, motivo: b.motivo, categoria: b.categoria, base: b.base,
    }, { actorId: req.usuarioId });
    res.status(201).json({ correccion });
  }));

  // Parte B3: lo que hay que revisar (reloj desfasado, sin referencia, PIN no
  // válido, otra sucursal, empleado de baja, sin foto) y marcarlo. La red
  // distinta ya no trae checadas aquí: es solo informativa (10-nov-2026).
  // `secuencia`: turnos que no cuadran (sin salida, descanso sin cerrar,
  // repetidas, de más de 12 h, salió y volvió a entrar…).
  app.get('/api/personal/checador/revisar', ...puertas, manejar(async (req, res) => {
    const dias = req.query.dias === undefined ? 31 : Number(req.query.dias);
    const [checadas, secuencia] = await Promise.all([
      C.listarParaRevisar(req.negocioId, { dias }), C.listarAlertasSecuencia(req.negocioId, { dias })]);
    res.json({ checadas, secuencia });
  }));
  app.post('/api/personal/checador/revisiones', ...puertas, manejar(async (req, res) => {
    const b = req.body && typeof req.body === 'object' ? req.body : {};
    res.status(201).json({ revision: await C.marcarRevisada(req.negocioId, b.checada_id, { nota: b.nota, actorId: req.usuarioId }) });
  }));
  app.post('/api/personal/checador/revisiones-secuencia', ...puertas, manejar(async (req, res) => {
    const b = req.body && typeof req.body === 'object' ? req.body : {};
    res.status(201).json({ revision: await C.marcarSecuenciaRevisada(req.negocioId,
      { motivo: b.motivo, ancla: b.ancla, nota: b.nota }, { actorId: req.usuarioId }) });
  }));

  // Parte B6: el registro de jornada para descargar. CSV de un empleado o de
  // todos; PDF de uno. Fechas AAAA-MM-DD en la hora de los negocios, «hasta»
  // incluido. El nombre del archivo es solo ASCII (fechas y número). El CSV
  // con ?vista=resumen es el resumen por turno (para leerlo).
  const opcionesExportar = (req) => ({
    desde: typeof req.query.desde === 'string' ? req.query.desde : undefined,
    hasta: typeof req.query.hasta === 'string' ? req.query.hasta : undefined,
    empleadoId: typeof req.query.empleado_id === 'string' && req.query.empleado_id ? req.query.empleado_id : null,
    actorId: req.usuarioId,
  });
  const descargar = (res, { nombre, contenido }, tipo) => {
    res.set('Cache-Control', 'private, no-store');
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Content-Disposition', `attachment; filename="${nombre}"`);
    res.type(tipo).send(contenido);
  };
  app.get('/api/personal/checador/exportar.csv', ...puertas, manejar(async (req, res) => {
    // Un parámetro repetido llega como arreglo y lo rechaza el servicio.
    descargar(res, await exportarCsv(req.negocioId, { ...opcionesExportar(req), vista: req.query.vista }), 'text/csv; charset=utf-8');
  }));
  app.get('/api/personal/checador/exportar.pdf', ...puertas, manejar(async (req, res) => {
    descargar(res, await exportarPdf(req.negocioId, opcionesExportar(req)), 'application/pdf');
  }));

  // Parte B4: horas y faltas de una semana (lunes a domingo; ?semana= su
  // lunes), su CSV, y lo que decide el administrador sobre un día: extra
  // autorizada o falta justificada (con motivo; `base` = el último ajuste
  // que vio la pantalla, como en las correcciones).
  const semanaDe = (req) => (typeof req.query.semana === 'string' ? req.query.semana : undefined);
  app.get('/api/personal/checador/horas', ...puertas, manejar(async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    res.json(await horasDeSemana(req.negocioId, { semana: semanaDe(req) }));
  }));
  app.get('/api/personal/checador/horas.csv', ...puertas, manejar(async (req, res) => {
    descargar(res, await exportarHorasCsv(req.negocioId, { semana: semanaDe(req) }), 'text/csv; charset=utf-8');
  }));
  app.post('/api/personal/checador/ajustes-dia', ...puertas, manejar(async (req, res) => {
    const b = req.body && typeof req.body === 'object' ? req.body : {};
    const ajuste = await guardarAjusteDia(req.negocioId, {
      empleado_id: b.empleado_id, fecha: b.fecha, tipo: b.tipo, minutos: b.minutos, justificada: b.justificada, categoria: b.categoria,
      motivo: b.motivo, base: b.base,
    }, { actorId: req.usuarioId });
    res.status(201).json({ ajuste });
  }));

  // Fase 2 del rediseño (30-nov-2026): «Para resolver», una tarjeta por persona
  // y día (incidenciasService.js). «Sí, corregir» es una corrección normal y
  // «Listo» son las revisiones de siempre: nada se borra ni se cambia.
  app.get('/api/personal/checador/incidencias', ...puertas, manejar(async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    const dias = req.query.dias === undefined ? 31 : Number(req.query.dias);
    res.json(await I.listarIncidencias(req.negocioId, { dias }));
  }));
  app.post('/api/personal/checador/incidencias/arreglar', ...puertas, manejar(async (req, res) => {
    const b = req.body && typeof req.body === 'object' ? req.body : {};
    res.status(201).json(await I.arreglarDia(req.negocioId, { empleado_id: b.empleado_id, fecha: b.fecha, tipo: b.tipo }, { actorId: req.usuarioId }));
  }));
  app.post('/api/personal/checador/incidencias/listo', ...puertas, manejar(async (req, res) => {
    const b = req.body && typeof req.body === 'object' ? req.body : {};
    res.status(201).json(await I.marcarDiaListo(req.negocioId, { empleado_id: b.empleado_id, fecha: b.fecha, nota: b.nota }, { actorId: req.usuarioId }));
  }));
  app.post('/api/personal/checador/incidencias/sin-foto/listo', ...puertas, manejar(async (req, res) => {
    const b = req.body && typeof req.body === 'object' ? req.body : {};
    res.status(201).json(await I.marcarSinFotoListo(req.negocioId, { semana: b.semana, nota: b.nota }, { actorId: req.usuarioId }));
  }));

  // B5 por enlace (migración 182): el enlace para que UN empleado responda UNA
  // semana desde su teléfono. Solo viaja en esta respuesta; se guarda su hash.
  app.post('/api/personal/checador/semana-enlace', ...puertas, manejar(async (req, res) => {
    const b = req.body && typeof req.body === 'object' ? req.body : {};
    const r = await SE.crearEnlace(req.negocioId, { empleado_id: b.empleado_id, semana: b.semana }, { actorId: req.usuarioId });
    sinCache(res);
    res.status(201).json(r);
  }));

  app.get('/api/personal/checador/avisos', ...puertas, manejar(async (req, res) => {
    res.json({ avisos: await C.listarAvisos(req.negocioId, { pendientes: req.query.todos !== 'true' }) });
  }));
  app.post('/api/personal/checador/avisos/:id/atender', ...puertas, manejar(async (req, res) => {
    res.json(await C.atenderAviso(req.negocioId, req.params.id, { actorId: req.usuarioId }));
  }));

  // ── El enlace de la semana (teléfono del empleado) ───────────────────────
  // La página no trae datos. El token va en la ruta; la página lo manda en el
  // cuerpo y no se lo pasa a nadie más (Referrer-Policy).
  app.get('/semana/:token', (req, res) => {
    res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex' });
    res.sendFile(PAGINA_SEMANA);
  });
  const conEnlace = [limiteEnlace, enlaceSemana, requireModulo('personal')];
  app.post('/api/semana-enlace/abrir', ...conEnlace, manejar(async (req, res) => {
    sinCache(res); res.json(SE.presentar(req.enlace));
  }));
  app.post('/api/semana-enlace/ver', ...conEnlace, manejar(async (req, res) => {
    sinCache(res); res.json(await SE.verConPin(req.enlace, req.body?.pin));
  }));
  app.post('/api/semana-enlace/responder', ...conEnlace, manejar(async (req, res) => {
    sinCache(res); res.status(201).json(await SE.responderConPase(req.enlace, req.body));
  }));

  // ── Tablet ────────────────────────────────────────────────────────────────
  // La página no trae datos: todo sale de /api/checador/* con el token.
  app.get('/checador', (req, res) => { res.sendFile(PAGINA); });

  app.post('/api/checador/vincular', limiteVincular, manejar(async (req, res) => {
    const r = await C.vincularDispositivo(req.body?.codigo);
    sinCache(res);
    res.json(r);
  }));

  const conTablet = [tablet, requireModulo('personal')];
  registrarOperacionPersonal(app,{puertas,manejar,conTablet,descargar});
  app.get('/api/checador/estado', ...conTablet, manejar(async (req, res) => {
    const d = req.dispositivo;
    const config = await C.obtenerConfig(d.negocio_id);
    sinCache(res);
    // ref: la hora del servidor firmada para esta tablet (sin conexión cuenta
    // el tiempo desde ahí); llave: la pública con la que cifra el PIN.
    // cara_al_checar: sin conexión la tablet no sabe quién tiene su cara
    // registrada; si el negocio la pide, toma las fotos y el servidor las
    // compara al sincronizar.
    res.json({ ahora: new Date().toISOString(), dispositivo: { nombre: d.nombre, sucursal: d.sucursal, negocio: d.negocio },
      foto_al_checar: config.foto_al_checar, cara_al_checar: config.cara_al_checar,
      ref: C.firmarReferencia(d.id), llave: C.LLAVE_PUBLICA, pagina: HUELLA_PAGINA });
  }));
  app.post('/api/checador/identificar', ...conTablet, manejar(async (req, res) => {
    const r = await C.identificar(req.dispositivo, req.body);
    sinCache(res);
    res.json(r);
  }));
  app.post('/api/checador/semana', ...conTablet, manejar(async (req,res) => {
    sinCache(res); res.json(await semanaParaEmpleado(req.dispositivo,req.body));
  }));
  app.post('/api/checador/semana/responder', ...conTablet, manejar(async (req,res) => {
    sinCache(res); res.status(201).json(await responderSemana(req.dispositivo,req.body));
  }));
  app.post('/api/checador/checar', ...conTablet, manejar(async (req, res) => {
    const r = await C.checar(req.dispositivo, req.body, { ip: req.ip });
    sinCache(res);
    res.status(r.repetida ? 200 : 201).json(r);
  }));

  // Parte B3: lo que la tablet guardó sin conexión. Cada una contesta
  // «recibida», «repetida» o «invalida»; nunca si su PIN era válido.
  app.post('/api/checador/sincronizar', ...conTablet, manejar(async (req, res) => {
    const r = await C.sincronizar(req.dispositivo, req.body, { ip: req.ip });
    sinCache(res);
    res.json(r);
  }));
}
