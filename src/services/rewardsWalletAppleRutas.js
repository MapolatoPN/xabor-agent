// ─── Rutas de Apple Wallet (Fase 3 de la tarjeta digital) ─────────────────
//
// Se montan desde registrarRutasTarjetaRewards. Dos superficies, ninguna con
// sesión del panel:
//
//   DESCARGA (GET /api/tarjeta/:codigo/apple-wallet): el botón «Agregar a
//   Apple Wallet» de la página de la tarjeta. El código ES la llave, igual
//   que en la página; con el límite por IP de la tarjeta y el de las
//   carteras. Cualquier código que no abra responde el mismo 404.
//
//   SERVICIO WEB (/api/wallet-apple/v1/…): lo llama el iPhone que guardó el
//   pase, como lo define Apple. Cada llamada sobre un pase lleva su llave
//   («Authorization: ApplePass <token>»); sin ella, 401. La lista de «qué
//   cambió» solo devuelve números de serie, nunca datos.
import { rateLimitMiddleware } from './rateLimit.js';
import {
  RUTA_SERVICIO_APPLE, WalletAppleError, paseAppleDeTarjeta, llaveDeCabecera,
  registrarDispositivo, borrarRegistro, seriesActualizadas, paseParaDispositivo,
} from './rewardsWalletApple.js';

const TIPO_PKPASS = 'application/vnd.apple.pkpass';

function paginaError(res, status, titulo, texto) {
  res.status(status).type('html').send(
    '<!doctype html><html lang="es"><head><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width,initial-scale=1"><title>' + titulo + '</title>'
    + '<style>body{font-family:-apple-system,system-ui,sans-serif;margin:0;padding:48px 20px;text-align:center;color:#111827;background:#f9fafb}'
    + 'h1{font-size:20px;margin:0 0 8px}p{font-size:15px;color:#4b5563;max-width:360px;margin:0 auto}</style></head>'
    + '<body><h1>' + titulo + '</h1><p>' + texto + '</p></body></html>');
}

function sinCache(res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('Referrer-Policy', 'no-referrer');
}

// Lo que Apple manda a /log es texto libre del iPhone: se anota corto, en
// una línea y sin nada que parezca una llave.
export function lineaDeLog(logs) {
  const lista = Array.isArray(logs) ? logs.slice(0, 5) : [];
  return lista
    .map((l) => String(l ?? '').replace(/ApplePass\s+\S+/gi, 'ApplePass ***').replace(/[\u0000-\u001f\u007f]+/g, ' ').slice(0, 300))
    .filter(Boolean)
    .join(' | ');
}

export function registrarRutasAppleWallet(app, { limitePublico, limiteWallet, tope }) {
  // «Agregar a Apple Wallet». GET porque Safari tiene que NAVEGAR al archivo
  // para ofrecer guardarlo; lo único que hace además es crear la fila del
  // pase la primera vez (idempotente).
  app.get('/api/tarjeta/:codigo/apple-wallet', limitePublico, limiteWallet, async (req, res) => {
    sinCache(res);
    try {
      const archivo = await paseAppleDeTarjeta(req.params.codigo);
      res.setHeader('Content-Type', TIPO_PKPASS);
      res.setHeader('Content-Disposition', 'attachment; filename="tarjeta.pkpass"');
      res.setHeader('Content-Length', String(archivo.length));
      res.end(archivo);
    } catch (e) {
      if (e instanceof WalletAppleError && e.status === 404) {
        return paginaError(res, 404, 'Tarjeta no disponible',
          'Esta tarjeta no existe, ya no es válida o el negocio no ofrece Apple Wallet. Pide una nueva en el negocio o en «Mi cuenta» de la tienda.');
      }
      console.error('[RewardsWallet] GET apple-wallet:', e instanceof WalletAppleError ? e.codigo : (e?.message || e));
      return paginaError(res, 502, 'No pudimos preparar tu pase', 'Intenta de nuevo en un momento.');
    }
  });

  // El servicio web. Un iPhone hace pocas llamadas (al guardar, al recibir un
  // aviso, al borrar); el tope por IP es holgado para quien comparte la IP
  // de su compañía de celular.
  const limiteServicio = rateLimitMiddleware((req) => `rewards-wallet-apple:${req.ip}`,
    tope('XABOR_AWALLET_LIMITE', 120), 60 * 1000);
  const base = `${RUTA_SERVICIO_APPLE}/v1`;
  const llave = (req) => llaveDeCabecera(req.headers.authorization);
  const fallo = (res, contexto) => (e) => {
    console.error(`[RewardsWallet] Apple ${contexto}:`, e?.message || e);
    if (!res.headersSent) res.sendStatus(500);
  };

  app.post(`${base}/devices/:dispositivo/registrations/:tipo/:serial`, limiteServicio, (req, res) => {
    sinCache(res);
    registrarDispositivo({
      dispositivo: req.params.dispositivo, tipo: req.params.tipo, serial: req.params.serial,
      llave: llave(req), pushToken: req.body?.pushToken,
    }).then((s) => res.sendStatus(s)).catch(fallo(res, 'registrar'));
  });

  app.delete(`${base}/devices/:dispositivo/registrations/:tipo/:serial`, limiteServicio, (req, res) => {
    sinCache(res);
    borrarRegistro({
      dispositivo: req.params.dispositivo, tipo: req.params.tipo, serial: req.params.serial, llave: llave(req),
    }).then((s) => res.sendStatus(s)).catch(fallo(res, 'baja'));
  });

  app.get(`${base}/devices/:dispositivo/registrations/:tipo`, limiteServicio, (req, res) => {
    sinCache(res);
    seriesActualizadas({
      dispositivo: req.params.dispositivo, tipo: req.params.tipo, desde: req.query.passesUpdatedSince,
    }).then((r) => (r.status === 200 ? res.status(200).json(r.cuerpo) : res.sendStatus(r.status)))
      .catch(fallo(res, 'cambios'));
  });

  app.get(`${base}/passes/:tipo/:serial`, limiteServicio, (req, res) => {
    sinCache(res);
    paseParaDispositivo({
      tipo: req.params.tipo, serial: req.params.serial, llave: llave(req),
      siModificadoDesde: req.headers['if-modified-since'],
    }).then((r) => {
      if (r.modificado) res.setHeader('Last-Modified', r.modificado.toUTCString());
      if (r.status !== 200) return res.sendStatus(r.status);
      res.setHeader('Content-Type', TIPO_PKPASS);
      res.setHeader('Content-Length', String(r.archivo.length));
      res.end(r.archivo);
    }).catch(fallo(res, 'pase'));
  });

  app.post(`${base}/log`, limiteServicio, (req, res) => {
    const linea = lineaDeLog(req.body?.logs);
    if (linea) console.log(`[RewardsWallet] Apple dice: ${linea}`);
    res.sendStatus(200);
  });
}
