// ─── Rutas de la tarjeta de Rewards con QR ────────────────────────────────
//
// Se montan desde server.js con una línea. Dos superficies:
//
//   PÚBLICA (/tarjeta/:codigo y /api/tarjeta/:codigo): sin sesión, con límite
//   por IP y sin caché. El código ES la llave: 50 bits al azar, imposible de
//   adivinar con el límite puesto. Cualquier código que no abra (no existe,
//   dado de baja, negocio la apagó) responde el mismo 404.
//
//   GOOGLE WALLET (POST /api/tarjeta/:codigo/google-wallet, Fase 2): también
//   sin sesión, con su propio tope por IP. Devuelve el enlace de Google para
//   guardar el pase; cualquier código que no abra responde el mismo 404.
//
//   APPLE WALLET (GET /api/tarjeta/:codigo/apple-wallet y el servicio web
//   /api/wallet-apple/v1/…, Fase 3): ver rewardsWalletAppleRutas.js.
//
//   PANEL (/api/rewards/cliente/:telefono/tarjeta): solo administrador, con el
//   módulo Rewards. El negocio sale de la sesión, nunca del navegador.
//
//   MENSAJES (/api/rewards/mensajes, migración 185): solo administrador, con
//   el módulo Rewards. Apagados (rewards_mensajes_v1) el GET dice
//   { encendido: false } y el POST responde 403. Ver rewardsMensajes.js.
//
// La caja NO tiene ruta propia: escanear un código entra por la búsqueda de
// clientes que ya usa (server.js → clientesPorTarjeta), así el cajero no
// gana ningún permiso nuevo.
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { rateLimitMiddleware } from './rateLimit.js';
import { tarjetaPublica, emitirTarjeta, estadoTarjetaDe, TarjetaError } from './rewardsTarjeta.js';
import { enlaceGoogleWallet, googleWalletDisponible, WalletError } from './rewardsWalletGoogle.js';
import { appleWalletDisponible } from './rewardsWalletApple.js';
import { registrarRutasAppleWallet } from './rewardsWalletAppleRutas.js';
import { estadoMensajes, enviarMensaje, MensajeError } from './rewardsMensajes.js';

// Qué carteras ofrece el negocio en la página de la tarjeta (Fases 2 y 3).
const walletDe = async (negocioId) => ({
  google: await googleWalletDisponible(negocioId),
  apple: await appleWalletDisponible(negocioId),
});

const __dirname = dirname(fileURLToPath(import.meta.url));
const PANEL_DIR = join(__dirname, '../../panel');

function sinCache(res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  // La URL lleva el código: que no viaje como Referer al cargar el logo.
  res.setHeader('Referrer-Policy', 'no-referrer');
}

function responderError(res, e, contexto) {
  if (e instanceof TarjetaError) return res.status(e.status || 400).json({ error: e.message, codigo: e.codigo });
  console.error(`[RewardsTarjeta] ${contexto}:`, e?.message || e);
  return res.status(500).json({ error: 'No se pudo completar la operación' });
}

export function registrarRutasTarjetaRewards(app, { requireAdminSeguro, requireModulo }) {
  const tope = (env, omision) => {
    const n = parseInt(process.env[env], 10);
    return Number.isFinite(n) && n > 0 ? n : omision;
  };
  const limitePublico = rateLimitMiddleware(req => `rewards-tarjeta:${req.ip}`,
    tope('XABOR_TARJETA_LIMITE_LECTURA', 60), 60 * 1000);
  // «Agregar a Google Wallet» llama a Google y «Agregar a Apple Wallet» firma
  // un archivo: tope aparte y más bajo, compartido por las dos.
  const limiteWallet = rateLimitMiddleware(req => `rewards-wallet:${req.ip}`,
    tope('XABOR_TARJETA_LIMITE_WALLET', 10), 60 * 1000);

  // Una sola plantilla para todos los negocios: el código no entra al HTML,
  // la página lo lee de su propia URL y pide los datos por API.
  app.get('/tarjeta/:codigo', limitePublico, (req, res) => {
    sinCache(res);
    res.sendFile(join(PANEL_DIR, 'tarjeta.html'));
  });

  app.get('/api/tarjeta/:codigo', limitePublico, async (req, res) => {
    sinCache(res);
    try {
      const t = await tarjetaPublica(req.params.codigo, { walletDe });
      if (!t) return res.status(404).json({ error: 'Esta tarjeta no existe o ya no es válida', codigo: 'NO_EXISTE' });
      res.json(t);
    } catch (e) { responderError(res, e, 'GET /api/tarjeta'); }
  });

  // POST y no GET: que ninguna vista previa ni buscador lo dispare solo.
  app.post('/api/tarjeta/:codigo/google-wallet', limitePublico, limiteWallet, async (req, res) => {
    sinCache(res);
    try {
      res.json(await enlaceGoogleWallet(req.params.codigo));
    } catch (e) {
      if (e instanceof WalletError && e.status === 404) {
        return res.status(404).json({ error: 'Esta tarjeta no existe o ya no es válida', codigo: 'NO_EXISTE' });
      }
      if (e instanceof WalletError) {
        console.error(`[RewardsWallet] ${e.codigo}: ${e.message}`);
        return res.status(502).json({ error: 'No pudimos conectar con Google Wallet. Intenta de nuevo en un momento.', codigo: 'GOOGLE_NO_RESPONDE' });
      }
      console.error('[RewardsWallet] POST google-wallet:', e?.message || e);
      return res.status(502).json({ error: 'No pudimos conectar con Google Wallet. Intenta de nuevo en un momento.', codigo: 'GOOGLE_NO_RESPONDE' });
    }
  });

  registrarRutasAppleWallet(app, { limitePublico, limiteWallet, tope });

  app.get('/api/rewards/cliente/:telefono/tarjeta', requireAdminSeguro, requireModulo('rewards'), async (req, res) => {
    res.json(await estadoTarjetaDe(String(req.negocioId), req.params.telefono));
  });

  app.post('/api/rewards/cliente/:telefono/tarjeta', requireAdminSeguro, requireModulo('rewards'), async (req, res) => {
    try {
      const r = await emitirTarjeta({
        negocioId: String(req.negocioId), telefono: req.params.telefono, origen: 'panel',
        usuario: String(req.user || 'admin').slice(0, 100), reemitir: req.body?.reemitir === true,
      });
      res.json({ ok: true, ...r });
    } catch (e) { responderError(res, e, 'POST tarjeta (panel)'); }
  });

  app.get('/api/rewards/mensajes', requireAdminSeguro, requireModulo('rewards'), async (req, res) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      res.json(await estadoMensajes(String(req.negocioId)));
    } catch (e) { responderError(res, e, 'GET mensajes'); }
  });

  app.post('/api/rewards/mensajes', requireAdminSeguro, requireModulo('rewards'), async (req, res) => {
    try {
      const r = await enviarMensaje({
        negocioId: String(req.negocioId), texto: req.body?.texto,
        usuario: String(req.user || 'admin').slice(0, 100),
      });
      res.json({ ok: true, ...r });
    } catch (e) {
      if (e instanceof MensajeError) return res.status(e.status).json({ error: e.message, codigo: e.codigo });
      responderError(res, e, 'POST mensajes');
    }
  });
}
