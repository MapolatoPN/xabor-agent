// ─── Proveedores de envío del código de acceso (OTP) ──────────────────────
//
// Una sola abstracción: `canalDisponible()` decide POR QUÉ vía sale el
// código y `enviarCodigo()` lo manda. El resto del sistema no sabe si fue
// SMS, WhatsApp o un log de desarrollo.
//
// REGLA DE SELECCIÓN (fail-closed a propósito):
//   · OTP_PROVEEDOR fija el canal: 'sms' | 'whatsapp' | 'dev'. Si el elegido
//     no tiene su configuración completa, NO hay OTP (y el login dice que no
//     está disponible), nunca se cae a otro canal en silencio.
//   · Sin OTP_PROVEEDOR: en producción NO hay OTP. Fuera de producción se
//     usa 'dev'. Así un despliegue nunca empieza a mandar mensajes (que
//     cuestan dinero) sin que alguien lo haya decidido con una variable.
//
// NINGÚN proveedor inventa credenciales: 'sms' usa la cuenta de Twilio que
// Xabor ya tiene configurada (TWILIO_*), 'whatsapp' usa las credenciales
// cifradas del propio negocio y una plantilla de AUTENTICACIÓN aprobada por
// Meta en la cuenta de ese negocio (OTP_WA_PLANTILLA, por omisión
// xabor_codigo_acceso). Si un negocio no la tiene aprobada, Meta rechaza el
// envío y su login dice «No pudimos enviarte el código»: nunca se cae a otro
// canal.
import { versionGraph } from './metaVersionGraph.js';
const META_GRAPH_BASE_URL = process.env.META_GRAPH_BASE_URL || 'https://graph.facebook.com';

const esProduccion = () => process.env.NODE_ENV === 'production';

const dev = {
  nombre: 'dev',
  disponible: () => !esProduccion(),
  async enviar({ negocioId, telefono, codigo, nombreNegocio }) {
    // Solo fuera de producción (disponible() lo impide allá). El código se
    // imprime para poder probar a mano; las suites lo leen por la API cuando
    // XABOR_OTP_DEV_EXPONER está puesta.
    console.log(`[OTP dev] ${nombreNegocio || negocioId} → ${telefono}: código ${codigo}`);
    return { canal: 'dev' };
  },
};

// El remitente del OTP. Precedencia:
//   1. OTP_SMS_MESSAGING_SERVICE  un Messaging Service de Twilio (lo que
//      Twilio recomienda para tráfico internacional);
//   2. OTP_SMS_DESDE              un número concreto de la cuenta;
//   3. TWILIO_PHONE_NUMBER        el número principal de la cuenta;
//   4. TWILIO_SMS_NUMBER          el del SMS de escalación, como último recurso.
// El orden 3 antes de 4 no es capricho: el 2026-09-17 se comprobó contra la
// cuenta real que TWILIO_SMS_NUMBER (+1…) NO es un número de la cuenta (Twilio
// 21659, también en cada SMS de escalación desde el 12-sep) y que el único
// número que posee, con SMS y voz, es TWILIO_PHONE_NUMBER (+52…): desde él
// un SMS al dueño llegó "delivered". Solo cuenta y token son obligatorios.
const remitenteSms = () => {
  if (process.env.OTP_SMS_MESSAGING_SERVICE) return { messagingServiceSid: process.env.OTP_SMS_MESSAGING_SERVICE };
  const from = process.env.OTP_SMS_DESDE || process.env.TWILIO_PHONE_NUMBER || process.env.TWILIO_SMS_NUMBER;
  return from ? { from } : null;
};
const sms = {
  nombre: 'sms',
  disponible: () => Boolean(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && remitenteSms()),
  async enviar({ telefono, codigo, nombreNegocio }) {
    const { default: twilio } = await import('twilio');
    const client = twilio(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN);
    // E.164 para un móvil mexicano: +52 + 10 dígitos.
    const to = `+${process.env.OTP_SMS_PREFIJO || '52'}${telefono}`;
    const r = await client.messages.create({
      ...remitenteSms(), to,
      body: `${nombreNegocio || 'Xabor'}: tu código de acceso es ${codigo}. Vence en 5 minutos. No lo compartas.`,
    });
    if (!r?.sid) throw new Error('Twilio no confirmó el envío');
    return { canal: 'sms' };
  },
};

// WhatsApp (4-dic-2026, Mario: el SMS no sale desde el 21-sep). Sale con el
// número de WhatsApp del PROPIO negocio y una plantilla de AUTENTICACIÓN que
// cada negocio tiene que tener aprobada en su cuenta de Meta (se da de alta
// desde Superadmin › Negocio › WhatsApp; ver otpPlantillaWhatsapp.js). El
// nombre tiene valor de fábrica, así que basta OTP_PROVEEDOR=whatsapp.
const whatsapp = {
  nombre: 'whatsapp',
  disponible: () => true,
  async enviar({ negocioId, telefono, codigo }) {
    const { obtenerCredencialesWhatsappNegocio } = await import('./database.js');
    const { nombrePlantillaOtp, idiomaPlantillaOtp } = await import('./otpPlantillaWhatsapp.js');
    const cred = await obtenerCredencialesWhatsappNegocio(negocioId);
    if (!cred?.phoneNumberId || !cred?.accessToken) throw new Error('El negocio no tiene WhatsApp conectado');
    // Plantilla de categoría AUTHENTICATION (Meta): el cuerpo lleva el código
    // y el botón "copiar código" también (Meta pide el código dos veces). Un
    // texto libre no serviría: fuera de la ventana de 24 h Meta no lo entrega.
    // El número, como en las campañas (52 + 10 dígitos), que ya entregan en
    // producción; OTP_WA_PREFIJO solo para un caso especial.
    const to = process.env.OTP_WA_PREFIJO ? `${process.env.OTP_WA_PREFIJO}${telefono}` : `52${telefono}`;
    const resp = await fetch(`${META_GRAPH_BASE_URL}/${versionGraph()}/${encodeURIComponent(cred.phoneNumberId)}/messages`, {
      method: 'POST',
      signal: AbortSignal.timeout(20000),
      headers: { Authorization: `Bearer ${cred.accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp', recipient_type: 'individual', to, type: 'template',
        template: {
          name: nombrePlantillaOtp(),
          language: { code: idiomaPlantillaOtp() },
          components: [
            { type: 'body', parameters: [{ type: 'text', text: codigo }] },
            { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: codigo }] },
          ],
        },
      }),
    });
    if (!resp.ok) {
      // Nunca se registra el cuerpo (trae el destinatario): solo el status y
      // el código numérico de Meta (132001 = la plantilla no existe en ese
      // idioma; 131026 = no se pudo entregar; 190 = token vencido).
      const datos = await resp.json().catch(() => ({}));
      const codigoMeta = Number.isSafeInteger(datos?.error?.code) ? datos.error.code : null;
      throw new Error(`Meta respondió ${resp.status}${codigoMeta ? ` (código ${codigoMeta})` : ''} al enviar la plantilla OTP`);
    }
    const j = await resp.json();
    if (!j?.messages?.[0]?.id) throw new Error('Meta no confirmó el envío del OTP');
    return { canal: 'whatsapp' };
  },
};

const PROVEEDORES = { dev, sms, whatsapp };

export function canalDisponible() {
  const pedido = String(process.env.OTP_PROVEEDOR || '').trim().toLowerCase();
  if (pedido) {
    const p = PROVEEDORES[pedido];
    return p && p.disponible() ? p.nombre : null;
  }
  if (esProduccion()) return null;
  return 'dev';
}

export async function enviarCodigo({ canal, negocioId, telefono, codigo, nombreNegocio }) {
  const p = PROVEEDORES[canal];
  if (!p || !p.disponible()) throw new Error(`Canal OTP no disponible: ${canal}`);
  return p.enviar({ negocioId, telefono, codigo, nombreNegocio });
}

// Para diagnóstico (nunca expone credenciales): qué canal saldría y por qué.
export function diagnosticoOtp() {
  return {
    proveedorPedido: process.env.OTP_PROVEEDOR || null,
    canal: canalDisponible(),
    sms: sms.disponible(), whatsapp: whatsapp.disponible(), dev: dev.disponible(),
  };
}
