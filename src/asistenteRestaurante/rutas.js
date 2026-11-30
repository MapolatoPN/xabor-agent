// Asistente del restaurante, Fase 1: las rutas que lee la campanita.
//
// Solo administrador de la sucursal, con POS. Además (avisos.js → puedeVer):
// la bandera encendida, el modo 'visible' y el usuario en la lista de
// destinatarios. Si no, la lista responde { activo: false } SIN tocar las
// tablas del asistente, y las acciones responden 403. Una sesión de soporte
// (superadmin) no es usuario del negocio: tampoco lo ve.
//
// Fase 2: la configuración de la sucursal (configuracion.js). La lee y la
// cambia solo quien RECIBE los avisos (puedeEditar), en ensayo o visible. A
// los demás la lectura les responde { disponible: false } —sin 403, para que
// el panel no muestre avisos de error— y los cambios, 403.
//
// Fase 4: la pestaña Asistente de Reportes (pantalla.js). La ve quien veía
// los avisos (puedeVer: bandera, modo 'visible' —«Mostrar en Reportes»— y
// la lista). A los demás, { activo: false } sin tocar las tablas, y el panel
// no enseña la pestaña. La lista de la campanita responde siempre «apagado»;
// sus acciones se quedan por si un panel viejo sigue abierto.
//
// Fase 5: «Pregúntale al asistente» (preguntas.js), para quien ve la pestaña
// y solo con la bandera asistente_restaurante_preguntas_v1 de la sucursal.
import { pool, registrarAuditoriaSecundaria } from '../services/database.js';
import {
  configuracionAsistente, puedeVer, marcarVistosAsistente, opinarAviso, OPINIONES,
} from './avisos.js';
import {
  leerConfiguracion, puedeEditar, vistaConfiguracion, validarCambio, guardarConfiguracion, volverAAvisar,
} from './configuracion.js';
import { enviarPrueba, negocioDe, resumenPermitido, MENSAJE_RETIRADO } from './envioResumen.js';
import { leerPantalla } from './pantalla.js';
import { registrarAccion } from './acciones.js';
import { preguntasEncendidas, vistaPreguntas, contestarPregunta } from './preguntas.js';

const ID = /^\d{1,18}$/;
const APAGADO = Object.freeze({ activo: false, sinVer: 0, avisos: [] });
const NO_DISPONIBLE = Object.freeze({ disponible: false });

export function registrarRutasAsistenteRestaurante(app, { requireAdminSeguro, requireModulo, db = pool, registrarAuditoria = registrarAuditoriaSecundaria }) {
  const base = '/api/admin/asistente-restaurante/avisos';
  const guardias = [requireAdminSeguro, requireModulo('pos')];
  const quien = (req) => ({ usuarioId: req.usuarioId || null, esSoporte: req.esSoporte === true });
  const permitido = async (req) => puedeVer(await configuracionAsistente(db, req.negocioId), quien(req));

  // Fase 4 (27-nov-2026, decisión del dueño): la campanita es para atender
  // clientes. Esta lista responde siempre «apagado», también a un panel viejo
  // que siga abierto; los avisos se ven en Reportes › Asistente.
  app.get(base, ...guardias, (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json(APAGADO);
  });

  app.post(`${base}/visto-todos`, ...guardias, async (req, res) => {
    try {
      if (!(await permitido(req))) return res.status(403).json({ error: 'Sin acceso a los avisos del asistente.' });
      res.json(await marcarVistosAsistente(db, req.negocioId, { usuarioId: req.usuarioId }));
    } catch (e) {
      console.error('[Asistente] marcar todos:', e.message);
      res.status(500).json({ error: 'No se pudieron marcar los avisos.' });
    }
  });

  app.post(`${base}/:id/visto`, ...guardias, async (req, res) => {
    if (!ID.test(req.params.id)) return res.status(400).json({ error: 'Aviso inválido.' });
    try {
      if (!(await permitido(req))) return res.status(403).json({ error: 'Sin acceso a los avisos del asistente.' });
      res.json(await marcarVistosAsistente(db, req.negocioId, { id: req.params.id, usuarioId: req.usuarioId }));
    } catch (e) {
      console.error('[Asistente] marcar:', e.message);
      res.status(500).json({ error: 'No se pudo marcar el aviso.' });
    }
  });

  app.post(`${base}/:id/opinion`, ...guardias, async (req, res) => {
    const opinion = req.body?.opinion;
    if (!ID.test(req.params.id) || !OPINIONES.includes(opinion)) return res.status(400).json({ error: 'Opinión inválida.' });
    try {
      if (!(await permitido(req))) return res.status(403).json({ error: 'Sin acceso a los avisos del asistente.' });
      const r = await opinarAviso(db, req.negocioId, { id: req.params.id, usuarioId: req.usuarioId, opinion });
      if (!r) return res.status(404).json({ error: 'Aviso no encontrado.' });
      res.json({ ok: true, ...r });
    } catch (e) {
      console.error('[Asistente] opinión:', e.message);
      res.status(500).json({ error: 'No se pudo guardar la opinión.' });
    }
  });

  // ─── Fase 2: la configuración de la sucursal ───────────────────────────
  const baseCfg = '/api/admin/asistente-restaurante/configuracion';
  const SIN_ACCESO = 'Sin acceso a la configuración del asistente.';
  const editable = async (req) => {
    const cfg = await leerConfiguracion(db, req.negocioId);
    return puedeEditar(cfg, quien(req)) ? cfg : null;
  };
  const vista = async (req) => vistaConfiguracion(db, req.negocioId, await leerConfiguracion(db, req.negocioId), req.usuarioId);

  app.get(baseCfg, ...guardias, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      const cfg = await editable(req);
      if (!cfg) return res.json(NO_DISPONIBLE);
      res.json(await vistaConfiguracion(db, req.negocioId, cfg, req.usuarioId));
    } catch (e) {
      console.error('[Asistente] leer configuración:', e.message);
      res.status(503).json({ error: 'No se pudo leer la configuración del asistente.' });
    }
  });

  app.put(baseCfg, ...guardias, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      if (!(await editable(req))) return res.status(403).json({ error: SIN_ACCESO });
      const cambio = validarCambio(req.body, { usuarioId: req.usuarioId });
      await guardarConfiguracion(db, req.negocioId, { usuarioId: req.usuarioId, cambio, registrarAuditoria });
      res.json(await vista(req));
    } catch (e) {
      if (e.code === 'CONFIGURACION_INVALIDA') return res.status(400).json({ error: e.message });
      if (e.code === 'SIN_ACCESO') return res.status(403).json({ error: SIN_ACCESO });
      console.error('[Asistente] guardar configuración:', e.message);
      res.status(500).json({ error: 'No se pudo guardar la configuración del asistente.' });
    }
  });

  app.post(`${baseCfg}/volver-a-avisar`, ...guardias, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const firma = req.body?.firma;
    if (typeof firma !== 'string' || !firma || firma.length > 300) return res.status(400).json({ error: 'Aviso inválido.' });
    try {
      if (!(await editable(req))) return res.status(403).json({ error: SIN_ACCESO });
      const r = await volverAAvisar(db, req.negocioId, { usuarioId: req.usuarioId, firma, registrarAuditoria });
      if (!r.quitado) return res.status(404).json({ error: 'Ese aviso ya no está en la lista.' });
      res.json(await vista(req));
    } catch (e) {
      console.error('[Asistente] volver a avisar:', e.message);
      res.status(500).json({ error: 'No se pudo volver a encender el aviso.' });
    }
  });

  // ─── Fase 3: «Enviar prueba» del resumen por WhatsApp ───────────────────
  // Solo quien puede cambiar la configuración, al número YA guardado (nunca
  // a uno que venga en el cuerpo). Máximo 5 por hora y sucursal.
  // Fase 4: retirado (410) salvo con XABOR_ASISTENTE_RESUMEN_WA=permitir.
  app.post(`${baseCfg}/enviar-prueba`, ...guardias, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!resumenPermitido()) return res.status(410).json({ error: MENSAJE_RETIRADO });
    try {
      const cfg = await editable(req);
      if (!cfg) return res.status(403).json({ error: SIN_ACCESO });
      const negocio = await negocioDe(db, req.negocioId);
      if (!negocio) return res.status(404).json({ error: 'Sucursal no encontrada.' });
      const r = await enviarPrueba({ db, negocio, cfg });
      res.json(r);
    } catch (e) {
      console.error('[Asistente] enviar prueba:', e.message);
      res.status(500).json({ error: 'No se pudo enviar la prueba.' });
    }
  });

  // ─── Fase 4: la pestaña Asistente de Reportes ──────────────────────────
  const basePantalla = '/api/admin/asistente-restaurante/pantalla';
  app.get(basePantalla, ...guardias, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      if (!(await permitido(req))) return res.json({ activo: false });
      // ?solo=estado: ¿se enseña la pestaña? Sin leer ventas.
      if (req.query?.solo === 'estado') return res.json({ activo: true });
      const r = await leerPantalla(db, { negocioId: req.negocioId, usuarioId: req.usuarioId });
      if (!r) return res.json({ activo: false });
      res.json(r);
    } catch (e) {
      console.error('[Asistente] pestaña:', e.message);
      res.status(503).json({ error: 'No se pudo leer el asistente.' });
    }
  });

  // Útil / No útil / No avisar de esto, desde la pestaña: vale para lo que
  // eligió la revisión aunque haya corrido en ensayo (antes de mostrarse).
  app.post(`${basePantalla}/avisos/:id/opinion`, ...guardias, async (req, res) => {
    const opinion = req.body?.opinion;
    if (!ID.test(req.params.id) || !OPINIONES.includes(opinion)) return res.status(400).json({ error: 'Opinión inválida.' });
    try {
      if (!(await permitido(req))) return res.status(403).json({ error: 'Sin acceso al asistente.' });
      const r = await opinarAviso(db, req.negocioId, { id: req.params.id, usuarioId: req.usuarioId, opinion, desdePantalla: true });
      if (!r) return res.status(404).json({ error: 'Aviso no encontrado.' });
      res.json({ ok: true, ...r });
    } catch (e) {
      console.error('[Asistente] opinión desde la pestaña:', e.message);
      res.status(500).json({ error: 'No se pudo guardar la opinión.' });
    }
  });

  // Mejora 1: anotar que se pulsó el botón de una tarjeta. Solo anota: la
  // pantalla la abre el panel, y ahí la persona decide y confirma. El panel
  // la abre aunque esto falle.
  const CODIGOS_ACCION = Object.freeze({ SIN_AVISO: 404, ACCION_INVALIDA: 400, APAGADO: 409 });
  app.post(`${basePantalla}/avisos/:id/accion`, ...guardias, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const clave = req.body?.accion;
    if (!ID.test(req.params.id) || typeof clave !== 'string' || clave.length > 40) return res.status(400).json({ error: 'Acción inválida.' });
    try {
      if (!(await permitido(req))) return res.status(403).json({ error: 'Sin acceso al asistente.' });
      res.json(await registrarAccion(db, req.negocioId, { hallazgoId: req.params.id, usuarioId: req.usuarioId, clave }));
    } catch (e) {
      const status = CODIGOS_ACCION[e.code];
      if (status) return res.status(status).json({ error: e.message });
      console.error('[Asistente] botón de la tarjeta:', e.message);
      res.status(500).json({ error: 'No se pudo anotar el botón.' });
    }
  });

  // ─── Fase 5: «Pregúntale al asistente» ─────────────────────────────────
  // Quien ve la pestaña y solo con la bandera de la sucursal. La sucursal es
  // SIEMPRE la de la sesión: ni el cuerpo ni la pregunta la pueden cambiar.
  const basePreguntas = '/api/admin/asistente-restaurante/preguntas';
  const conPreguntas = async (req) => (await permitido(req)) && preguntasEncendidas(db, req.negocioId);
  const CODIGOS_PREGUNTA = Object.freeze({ ENTRADA_INVALIDA: 400, SUGERIDA_INVALIDA: 400, SIN_IA: 409, OCUPADO: 409, LIMITE: 429 });

  app.get(basePreguntas, ...guardias, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      if (!(await conPreguntas(req))) return res.json({ activo: false });
      const v = await vistaPreguntas(db, { negocioId: req.negocioId });
      res.json(v ? { activo: true, ...v } : { activo: false });
    } catch (e) {
      console.error('[Asistente] sugeridas:', e.message);
      res.status(503).json({ error: 'No se pudieron leer las preguntas sugeridas.' });
    }
  });

  app.post(basePreguntas, ...guardias, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const { pregunta, sugerida } = req.body || {};
    const hayPregunta = pregunta !== undefined && pregunta !== null;
    const haySugerida = sugerida !== undefined && sugerida !== null;
    if (hayPregunta === haySugerida || (hayPregunta && typeof pregunta !== 'string') || (haySugerida && typeof sugerida !== 'string')) {
      return res.status(400).json({ error: 'Pregunta inválida.' });
    }
    try {
      if (!(await conPreguntas(req))) return res.status(403).json({ error: 'Sin acceso a las preguntas del asistente.' });
      res.json(await contestarPregunta(db, {
        negocioId: req.negocioId, usuarioId: req.usuarioId || null,
        ...(hayPregunta ? { pregunta } : { sugerida }),
      }));
    } catch (e) {
      const status = CODIGOS_PREGUNTA[e.code];
      if (status) return res.status(status).json({ error: e.message, codigo: e.code });
      console.error('[Asistente] pregunta:', e.message);
      res.status(500).json({ error: 'No se pudo contestar la pregunta. Inténtalo de nuevo en un momento.' });
    }
  });
}
