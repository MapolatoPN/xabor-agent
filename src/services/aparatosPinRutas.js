// ─── Rutas de la Fase 2 de usuarios: entrar con PIN en aparatos dados de alta ─
//
//   GET    /api/auth/aparato                      «¿Quién eres?» (pública, con la cookie del aparato)
//   POST   /api/auth/aparato/entrar               nombre + PIN → sesión del panel atada al aparato
//   GET    /api/admin/aparatos                    aparatos del negocio (administrador)
//   POST   /api/admin/aparatos                    dar de alta ESTE navegador (administrador)
//   DELETE /api/admin/aparatos/:aparatoId         dar de baja (administrador)
//   PUT    /api/admin/usuarios/:usuarioId/acceso-panel   «Mesero o cajera» ↔ personal del panel
//   PUT    /api/admin/usuarios/:usuarioId/pin             cambiar el PIN de entrada
//
// Las de administrador no están en RUTAS_POR_PERMISO (permisos.js): ningún
// staff las abre, tenga el perfil que tenga. Ver aparatosPin.js para el
// modelo de seguridad y docs/entrar-con-pin.md para la operación.
import { pool, registrarAuditoriaPlataforma } from './database.js';
import { crearTokenSesion } from './session.js';
import { cerrarSesion } from './sesionesRevocadas.js';
import { tomarLugares } from './limitesPersistentes.js';
import { rateLimitMiddleware } from './rateLimit.js';
import { hashPin, pinValido, verifyPinAsync } from './password.js';
import {
  aparatoDeLaPeticion, personasConPin, personaParaEntrar, marcarUsoAparato,
  registrarAparato, listarAparatos, revocarAparato, ponerCookieAparato, borrarCookieAparato,
} from './aparatosPin.js';

const MSJ_DEMASIADOS = { error: 'Demasiados intentos. Espera 15 minutos e inténtalo de nuevo.', code: 'DEMASIADOS_INTENTOS' };
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function errorCodigo(mensaje, code) { return Object.assign(new Error(mensaje), { code }); }

async function auditar(req, accion, { usuarioId = null, antes = null, despues = null } = {}) {
  const actor = req.esSoporte ? { superadminId: req.usuarioId } : { actorUsuarioId: req.usuarioId };
  await registrarAuditoriaPlataforma({
    ...actor, accion, negocioId: req.negocioId, usuarioId, estadoAnterior: antes, estadoNuevo: despues,
  }).catch((e) => console.error(`[Aparatos] auditoría ${accion}:`, e.message));
}

// «Mesero o cajera» (solo PIN) ↔ personal del panel (staff). Solo sobre una
// membresía activa de ESTE negocio, con PIN; el administrador no se toca. De
// vuelta a mesero solo quien no tiene correo: una cuenta con correo es una
// cuenta del panel y se desactiva, no se degrada.
async function cambiarAccesoPanel(usuarioId, negocioId, acceso) {
  if (!UUID_RE.test(String(usuarioId))) throw errorCodigo('Usuario no encontrado en tu negocio', 'NO_ENCONTRADO');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: [m] } = await client.query(
      `SELECT un.id, un.rol, u.email, (u.pin_hash IS NOT NULL) AS tiene_pin
         FROM usuario_negocios un JOIN usuarios u ON u.id = un.usuario_id
        WHERE un.usuario_id = $1 AND un.negocio_id = $2 AND un.activo = TRUE AND u.activo = TRUE
        FOR UPDATE OF un`,
      [usuarioId, negocioId]);
    if (!m) throw errorCodigo('Usuario no encontrado en tu negocio', 'NO_ENCONTRADO');
    const destino = acceso ? 'staff' : 'mesero';
    if (m.rol === destino) { await client.query('ROLLBACK'); return { sinCambio: true, rol: m.rol }; }
    if (acceso && m.rol !== 'mesero') throw errorCodigo('Solo a un «Mesero o cajera» se le da acceso al panel', 'NO_APLICA');
    if (!acceso && (m.rol !== 'staff' || m.email)) {
      throw errorCodigo('Solo se quita el acceso al panel a quien entra con PIN (sin correo). Una cuenta con correo se desactiva.', 'NO_APLICA');
    }
    if (!m.tiene_pin) throw errorCodigo('Primero ponle un PIN', 'SIN_PIN');
    await client.query('UPDATE usuario_negocios SET rol = $2, updated_at = NOW() WHERE id = $1', [m.id, destino]);
    await client.query('COMMIT');
    return { antes: { rol: m.rol }, despues: { rol: destino } };
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

// PIN de entrada (usuarios.pin_hash: el de la estación de meseros, la
// bitácora y, ahora, el panel en un aparato). Solo staff o mesero activos de
// ESTE negocio. Cambiarlo cierra las sesiones abiertas de esa persona: quien
// conocía el PIN viejo no sigue dentro.
async function cambiarPinEntrada(usuarioId, negocioId, pin) {
  if (!pinValido(pin)) throw errorCodigo('El PIN debe tener entre 4 y 6 dígitos', 'PIN_INVALIDO');
  if (!UUID_RE.test(String(usuarioId))) throw errorCodigo('Usuario no encontrado en tu negocio', 'NO_ENCONTRADO');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: [m] } = await client.query(
      `SELECT un.rol FROM usuario_negocios un JOIN usuarios u ON u.id = un.usuario_id
        WHERE un.usuario_id = $1 AND un.negocio_id = $2 AND un.activo = TRUE AND u.activo = TRUE
        FOR UPDATE OF u`,
      [usuarioId, negocioId]);
    if (!m) throw errorCodigo('Usuario no encontrado en tu negocio', 'NO_ENCONTRADO');
    if (m.rol !== 'staff' && m.rol !== 'mesero') throw errorCodigo('El administrador no entra con PIN', 'NO_APLICA');
    await client.query(
      'UPDATE usuarios SET pin_hash = $2, sesiones_invalidas_antes = NOW(), updated_at = NOW() WHERE id = $1',
      [usuarioId, hashPin(pin)]);
    await client.query('COMMIT');
    return { rol: m.rol };
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

const ESTADO_POR_CODIGO = { NO_ENCONTRADO: 404, NO_APLICA: 409, SIN_PIN: 409, PIN_INVALIDO: 400, NOMBRE_INVALIDO: 400, DEMASIADOS_APARATOS: 409 };
function responderError(res, e, ruta) {
  const status = ESTADO_POR_CODIGO[e.code];
  if (status) return res.status(status).json({ error: e.message, code: e.code });
  console.error(`[${ruta}] Error:`, e.message);
  return res.status(500).json({ error: 'No se pudo completar' });
}

export function registrarRutasAparatosPin(app, { requireAdminModerno, requireModulo, leerCookieSesion, setCookieSesion, revalidarSocketsNegocio, limites }) {
  const ventanaMs = limites.ventanaMs;
  // Quien perdió el acceso deja de recibir eventos en ese momento, no al
  // siguiente evento que le toque. Nunca tumba la respuesta.
  const revalidarEnVivo = (negocioId) => {
    try { revalidarSocketsNegocio?.(negocioId); }
    catch (e) { console.error('[Aparatos] No se pudieron revalidar los sockets:', e.message); }
  };

  // «¿Quién eres?». Sin la cookie de un aparato vigente no devuelve a nadie:
  // los nombres del personal solo se ven en la caja que el administrador dio
  // de alta, nunca desde internet.
  app.get('/api/auth/aparato', rateLimitMiddleware(req => `aparato-quien:${req.ip}`, 60, 60 * 1000), async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      const aparato = await aparatoDeLaPeticion(req);
      if (!aparato) return res.json({ aparato: null });
      res.json({
        aparato: { nombre: aparato.nombre },
        negocio: { id: aparato.negocio_id, nombre: aparato.negocio_nombre },
        personas: await personasConPin(aparato.negocio_id),
      });
    } catch (e) { responderError(res, e, 'GET /api/auth/aparato'); }
  });

  app.post('/api/auth/aparato/entrar',
    // Freno en memoria por conexión; los de abajo (por persona y por aparato)
    // se guardan en la base y sobreviven a un despliegue.
    rateLimitMiddleware(req => `aparato-pin:${req.ip}`, 20, 5 * 60 * 1000),
    async (req, res) => {
      const generico = { error: 'Nombre o PIN incorrecto', code: 'CREDENCIALES_INVALIDAS' };
      try {
        const aparato = await aparatoDeLaPeticion(req);
        if (!aparato) {
          return res.status(401).json({ error: 'Este aparato no está dado de alta para entrar con PIN', code: 'APARATO_NO_REGISTRADO' });
        }
        const usuarioId = typeof req.body?.usuarioId === 'string' ? req.body.usuarioId.trim() : '';
        const pin = typeof req.body?.pin === 'string' ? req.body.pin : '';
        if (!usuarioId || !pin) return res.status(401).json(generico);
        // El lugar se toma ANTES de mirar el PIN. La llave por persona es la
        // MISMA que la de la estación de meseros: el PIN es el mismo y los
        // intentos se suman vengan de donde vengan.
        const devolver = await tomarLugares([
          { clave: `mesero-pin:mesero:${aparato.negocio_id}:${usuarioId}`, limite: limites.porPersona, ventanaMs },
          { clave: `aparato-pin:aparato:${aparato.id}`, limite: limites.porAparato, ventanaMs },
        ]);
        if (!devolver) {
          console.warn(`[Aparatos] intentos agotados negocio=${aparato.negocio_id} aparato=${aparato.id}`);
          return res.status(429).json(MSJ_DEMASIADOS);
        }
        const persona = await personaParaEntrar(usuarioId, aparato.negocio_id);
        const ok = persona ? await verifyPinAsync(pin, persona.pin_hash) : false;
        if (!ok) {
          // Persona inexistente, de otro negocio, administrador, sin PIN o PIN
          // equivocado: el mismo 401. El log no lleva el PIN.
          console.warn(`[Aparatos] intento rechazado negocio=${aparato.negocio_id} aparato=${aparato.id}`);
          return res.status(401).json(generico);
        }
        await devolver();
        // «Cambiar de usuario»: la sesión de quien estaba sigue viva HASTA aquí
        // (el panel no deja de sonar ni de imprimir mientras se teclea el PIN).
        // Ya validada la nueva, la anterior se cierra.
        const anterior = leerCookieSesion(req);
        if (anterior) { await cerrarSesion(anterior); revalidarEnVivo(aparato.negocio_id); }
        const token = crearTokenSesion({ usuarioId: persona.id, negocioId: aparato.negocio_id, rol: 'staff', apa: aparato.id });
        setCookieSesion(res, token);
        await marcarUsoAparato(aparato.id);
        console.log(`[Aparatos] sesion_pin negocio=${aparato.negocio_id} aparato=${aparato.id} usuario=${persona.id}`);
        res.json({ ok: true, nombre: persona.nombre, negocioNombre: aparato.negocio_nombre });
      } catch (e) { responderError(res, e, 'POST /api/auth/aparato/entrar'); }
    });

  app.get('/api/admin/aparatos', requireAdminModerno, requireModulo('usuarios'), async (req, res) => {
    try {
      const [aparatos, actual, personas] = await Promise.all([
        listarAparatos(req.negocioId), aparatoDeLaPeticion(req), personasConPin(req.negocioId),
      ]);
      const esteAqui = actual && actual.negocio_id === req.negocioId ? actual.id : null;
      res.json({
        aparatos: aparatos.map(a => ({ ...a, esteAparato: a.id === esteAqui })),
        esteAparato: esteAqui ? { id: actual.id, nombre: actual.nombre } : null,
        // Dado de alta en OTRA sucursal: aquí no se puede registrar sin antes
        // darlo de baja allá. Solo se dice el nombre de la sucursal.
        otraSucursal: actual && !esteAqui ? actual.negocio_nombre : null,
        personas,
      });
    } catch (e) { responderError(res, e, 'GET /api/admin/aparatos'); }
  });

  app.post('/api/admin/aparatos', requireAdminModerno, requireModulo('usuarios'), async (req, res) => {
    try {
      if (req.esSoporte) {
        return res.status(403).json({ error: 'Una sesión de soporte no da de alta aparatos: lo hace el administrador del negocio en su caja', code: 'SOPORTE_NO_REGISTRA' });
      }
      const actual = await aparatoDeLaPeticion(req);
      if (actual && actual.negocio_id === req.negocioId) {
        return res.status(409).json({ error: `Este aparato ya está dado de alta como «${actual.nombre}»`, code: 'YA_REGISTRADO' });
      }
      if (actual) {
        return res.status(409).json({ error: `Este aparato está dado de alta en ${actual.negocio_nombre}. Dalo de baja allá primero.`, code: 'APARATO_DE_OTRA_SUCURSAL' });
      }
      const { aparato, llave } = await registrarAparato({ negocioId: req.negocioId, nombre: req.body?.nombre, creadoPor: req.usuarioId });
      ponerCookieAparato(res, llave);
      await auditar(req, 'aparato_pin_alta', { despues: { id: aparato.id, nombre: aparato.nombre } });
      console.log(`[Aparatos] alta negocio=${req.negocioId} aparato=${aparato.id} por=${req.usuarioId}`);
      res.status(201).json({ ok: true, aparato });
    } catch (e) { responderError(res, e, 'POST /api/admin/aparatos'); }
  });

  app.delete('/api/admin/aparatos/:aparatoId', requireAdminModerno, requireModulo('usuarios'), async (req, res) => {
    try {
      const baja = await revocarAparato(req.negocioId, req.params.aparatoId, req.usuarioId);
      if (!baja) return res.status(404).json({ error: 'Ese aparato no está dado de alta en tu negocio', code: 'NO_ENCONTRADO' });
      const actual = await aparatoDeLaPeticion(req).catch(() => null);
      // La llave ya no abre nada; si era ESTE navegador, además se borra.
      if (!actual) borrarCookieAparato(res);
      revalidarEnVivo(req.negocioId);
      await auditar(req, 'aparato_pin_baja', { antes: { id: baja.id, nombre: baja.nombre } });
      console.log(`[Aparatos] baja negocio=${req.negocioId} aparato=${baja.id} por=${req.usuarioId}`);
      res.json({ ok: true });
    } catch (e) { responderError(res, e, 'DELETE /api/admin/aparatos/:aparatoId'); }
  });

  app.put('/api/admin/usuarios/:usuarioId/acceso-panel', requireAdminModerno, requireModulo('usuarios'), async (req, res) => {
    if (typeof req.body?.acceso !== 'boolean') {
      return res.status(400).json({ error: 'Falta el campo "acceso" (boolean)', code: 'ACCESO_INVALIDO' });
    }
    try {
      const r = await cambiarAccesoPanel(req.params.usuarioId, req.negocioId, req.body.acceso);
      if (r.sinCambio) return res.json({ ok: true, rol: r.rol, sinCambio: true });
      revalidarEnVivo(req.negocioId);
      await auditar(req, 'usuario_acceso_panel', { usuarioId: req.params.usuarioId, antes: r.antes, despues: r.despues });
      console.log(`[Usuarios] acceso_panel negocio=${req.negocioId} por=${req.usuarioId} para=${req.params.usuarioId} rol=${r.despues.rol}`);
      res.json({ ok: true, rol: r.despues.rol });
    } catch (e) { responderError(res, e, 'PUT /api/admin/usuarios/:id/acceso-panel'); }
  });

  app.put('/api/admin/usuarios/:usuarioId/pin', requireAdminModerno, requireModulo('usuarios'), async (req, res) => {
    try {
      const r = await cambiarPinEntrada(req.params.usuarioId, req.negocioId, req.body?.pin);
      revalidarEnVivo(req.negocioId);
      // Sin el PIN ni su hash en la auditoría: solo que cambió.
      await auditar(req, 'usuario_pin_cambiado', { usuarioId: req.params.usuarioId, despues: { rol: r.rol } });
      console.log(`[Usuarios] pin_cambiado negocio=${req.negocioId} por=${req.usuarioId} para=${req.params.usuarioId}`);
      res.json({ ok: true });
    } catch (e) { responderError(res, e, 'PUT /api/admin/usuarios/:id/pin'); }
  });
}
