// ─── Código del alta por WhatsApp, desde el número de Xabor ──────────────
//
// En el alta todavía no hay negocio, así que el código no puede salir con el
// WhatsApp de un negocio (como el de la tienda): sale con un número propio de
// Xabor y una plantilla de categoría AUTENTICACIÓN aprobada por Meta (cuerpo
// con el código y botón «Copiar código»). Un texto libre no serviría: fuera
// de la ventana de 24 h Meta no lo entrega.
//
// Configuración (Railway). Sin las tres primeras el canal no existe y el alta
// queda cerrada; nunca se cae a otro canal en silencio:
//   XABOR_ALTA_WA_PHONE_ID   phone_number_id del número de Xabor
//   XABOR_ALTA_WA_TOKEN      token de un usuario del sistema de Meta con
//                            permiso whatsapp_business_messaging
//   XABOR_ALTA_WA_PLANTILLA  nombre de la plantilla aprobada
//   XABOR_ALTA_WA_IDIOMA     idioma de la plantilla (es_MX si falta)
//
// Ese número NO se da de alta como canal de ningún negocio: el webhook
// descarta lo que llegue a un phone_number_id sin negocio, así que si alguien
// le contesta no despierta a ningún bot.
import { versionGraph } from './metaVersionGraph.js';
import { telefonoParaMeta } from './campanasWaPlantillas.js';

const PHONE_ID = /^\d{5,25}$/;
const PLANTILLA = /^[a-z0-9_]{1,512}$/;
const IDIOMA = /^[a-z]{2,3}(_[A-Z]{2})?$/;

function configuracion(env = process.env) {
  const phoneId = String(env.XABOR_ALTA_WA_PHONE_ID || '').trim();
  const token = String(env.XABOR_ALTA_WA_TOKEN || '').trim();
  const plantilla = String(env.XABOR_ALTA_WA_PLANTILLA || '').trim();
  const idioma = String(env.XABOR_ALTA_WA_IDIOMA || '').trim() || 'es_MX';
  if (!PHONE_ID.test(phoneId) || !token || !PLANTILLA.test(plantilla) || !IDIOMA.test(idioma)) return null;
  return { phoneId, token, plantilla, idioma };
}

export const whatsappAltaDisponible = (env = process.env) => configuracion(env) !== null;

/**
 * Manda el código al celular (10 dígitos) con la plantilla de autenticación.
 * Lanza si Meta no confirma el envío. El error lleva el estado HTTP y el código
 * de Meta, nunca el cuerpo: puede traer el número del destinatario.
 */
export async function enviarCodigoAltaWhatsapp({ telefono, codigo }) {
  const cfg = configuracion();
  if (!cfg) throw new Error('El WhatsApp de Xabor para el alta no está configurado');
  const to = telefonoParaMeta(telefono);
  if (!to || !/^\d{6}$/.test(String(codigo))) throw new Error('Destino o código inválido');
  const base = process.env.META_GRAPH_BASE_URL || 'https://graph.facebook.com';
  const resp = await fetch(`${base}/${versionGraph()}/${encodeURIComponent(cfg.phoneId)}/messages`, {
    method: 'POST',
    signal: AbortSignal.timeout(20000),
    headers: { Authorization: `Bearer ${cfg.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      messaging_product: 'whatsapp', recipient_type: 'individual', to, type: 'template',
      template: {
        name: cfg.plantilla,
        language: { code: cfg.idioma },
        components: [
          { type: 'body', parameters: [{ type: 'text', text: String(codigo) }] },
          // El botón «Copiar código» de una plantilla de autenticación se
          // llena como un botón de liga, con el mismo código.
          { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: String(codigo) }] },
        ],
      },
    }),
  });
  const datos = await resp.json().catch(() => null);
  const wamid = datos?.messages?.[0]?.id;
  if (!resp.ok || typeof wamid !== 'string') {
    const codigoMeta = Number.isSafeInteger(datos?.error?.code) ? ` (${datos.error.code})` : '';
    throw new Error(`Meta respondió ${resp.status}${codigoMeta}${resp.ok ? ' sin confirmar el envío' : ''}`);
  }
  return { canal: 'whatsapp', wamid: wamid.slice(0, 200) };
}
