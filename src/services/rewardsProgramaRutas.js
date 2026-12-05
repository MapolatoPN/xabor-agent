// ─── Rutas del programa de Rewards compartido (migración 186) ────────────
//
// Se montan desde server.js con una línea.
//
//   SUPERADMIN (/api/superadmin/negocios/:negocioId/rewards/programa…):
//     GET     el programa del negocio y a cuáles podría unirse.
//     POST …/vista-previa   lo que pasaría al unirlo (se hace y se deshace).
//     POST …/unir           lo une. Pide `confirmar: true`.
//     POST …/separar        lo separa. Pide `confirmar: true`.
//   Las dos últimas quedan en auditoria_plataforma.
//
//   PANEL (GET /api/rewards/programa): solo administrador, con el módulo
//   Rewards. Dice si el programa es compartido y con quién, para el aviso de
//   Rewards › Config («lo que cambies aquí aplica en todas»). Solo lectura.
import { estadoProgramaNegocio, unirSucursal, separarSucursal, ProgramaError, UUID } from './rewardsPrograma.js';
import { infoProgramaRewards } from './rewardsProgramaDe.js';

function responder(res, e, contexto) {
  if (e instanceof ProgramaError) return res.status(e.status).json({ error: e.message, codigo: e.codigo });
  console.error(`[RewardsPrograma] ${contexto}:`, e?.message || e);
  return res.status(500).json({ error: 'No se pudo completar la operación' });
}

export function registrarRutasProgramaRewards(app, { requireSuperadmin, requireAdminSeguro, requireModulo }) {
  const base = '/api/superadmin/negocios/:negocioId/rewards/programa';
  const valido = (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (UUID.test(req.params.negocioId)) return true;
    res.status(400).json({ error: 'Negocio inválido', codigo: 'NEGOCIO_INVALIDO' });
    return false;
  };

  app.get(base, requireSuperadmin, async (req, res) => {
    if (!valido(req, res)) return;
    try { res.json(await estadoProgramaNegocio(req.params.negocioId)); }
    catch (e) { responder(res, e, 'GET programa'); }
  });

  app.post(`${base}/vista-previa`, requireSuperadmin, async (req, res) => {
    if (!valido(req, res)) return;
    try {
      res.json(await unirSucursal({
        negocioId: req.params.negocioId, programaNegocioId: req.body?.programaNegocioId, aplicar: false,
      }));
    } catch (e) { responder(res, e, 'vista previa'); }
  });

  app.post(`${base}/unir`, requireSuperadmin, async (req, res) => {
    if (!valido(req, res)) return;
    if (req.body?.confirmar !== true) {
      return res.status(400).json({ error: 'Falta confirmar la unión', codigo: 'SIN_CONFIRMAR' });
    }
    try {
      res.json({ ok: true, ...(await unirSucursal({
        negocioId: req.params.negocioId, programaNegocioId: req.body?.programaNegocioId,
        superadminId: req.usuarioId, aplicar: true,
      })) });
    } catch (e) { responder(res, e, 'unir'); }
  });

  app.post(`${base}/separar`, requireSuperadmin, async (req, res) => {
    if (!valido(req, res)) return;
    if (req.body?.confirmar !== true) {
      return res.status(400).json({ error: 'Falta confirmar la separación', codigo: 'SIN_CONFIRMAR' });
    }
    try {
      res.json({ ok: true, ...(await separarSucursal({ negocioId: req.params.negocioId, superadminId: req.usuarioId })) });
    } catch (e) { responder(res, e, 'separar'); }
  });

  app.get('/api/rewards/programa', requireAdminSeguro, requireModulo('rewards'), async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try { res.json(await infoProgramaRewards(String(req.negocioId))); }
    catch (e) { responder(res, e, 'GET /api/rewards/programa'); }
  });
}
