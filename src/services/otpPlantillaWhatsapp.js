// ─── Plantilla del código de acceso por WhatsApp (una por negocio) ─────────
//
// Desde el 21-sep-2026 el código de la tienda no sale por SMS (Twilio
// rechaza el número: 21660). Mario aprobó el 4-dic mandarlo por WhatsApp,
// con el número del propio negocio. Meta solo entrega un código fuera de la
// ventana de 24 h si va en una plantilla de AUTENTICACIÓN aprobada, y cada
// negocio tiene su propia cuenta de WhatsApp Business (WABA): la plantilla
// hay que darla de alta en CADA una, con el mismo nombre.
//
// Este módulo hace dos cosas, las dos desde Superadmin › Negocio › WhatsApp:
//   · estadoPlantillaOtp: ¿existe, en qué idioma, aprobada o no?
//   · crearPlantillaOtp: la da de alta si no existe (nunca la duplica).
//
// El texto lo fija Meta y no se puede cambiar: «<código> es tu código de
// verificación», con la recomendación de no compartirlo, el aviso de que
// vence en 5 minutos y el botón «Copiar código».
//
// Variables (las mismas que usa el envío, otpProveedores.js):
//   OTP_WA_PLANTILLA  nombre de la plantilla (por omisión xabor_codigo_acceso)
//   OTP_WA_IDIOMA     idioma (por omisión es_MX)
import { pool, obtenerCredencialesWhatsappNegocio, registrarAuditoriaPlataforma } from './database.js';
import { versionGraph } from './metaVersionGraph.js';

export const PLANTILLA_OTP_OMISION = 'xabor_codigo_acceso';
export const IDIOMA_OTP_OMISION = 'es_MX';
export const VENCE_MINUTOS = 5;
const TIEMPO_MAXIMO_META_MS = 20000;

export const nombrePlantillaOtp = () => String(process.env.OTP_WA_PLANTILLA || '').trim() || PLANTILLA_OTP_OMISION;
export const idiomaPlantillaOtp = () => String(process.env.OTP_WA_IDIOMA || '').trim() || IDIOMA_OTP_OMISION;
const graph = () => `${process.env.META_GRAPH_BASE_URL || 'https://graph.facebook.com'}/${versionGraph()}`;

// El cuerpo del alta, tal como lo documenta Meta para «copy code»
// (category authentication; body con la recomendación de seguridad; footer
// con los minutos; un botón OTP de tipo copy_code). Exportado para que la
// suite lo compare campo por campo.
export function cuerpoAltaPlantillaOtp() {
  return {
    name: nombrePlantillaOtp(),
    language: idiomaPlantillaOtp(),
    category: 'authentication',
    components: [
      { type: 'body', add_security_recommendation: true },
      { type: 'footer', code_expiration_minutes: VENCE_MINUTOS },
      { type: 'buttons', buttons: [{ type: 'otp', otp_type: 'copy_code', text: 'Copiar código' }] },
    ],
  };
}

// La WABA del negocio (la misma consulta que usan las campañas).
async function cuentaWhatsapp(negocioId) {
  const { rows: [r] } = await pool.query(
    `SELECT waba_id FROM integraciones_canal
      WHERE negocio_id = $1 AND canal = 'whatsapp' AND proveedor = 'meta' AND estado = 'activo'
      ORDER BY updated_at DESC NULLS LAST LIMIT 1`, [negocioId]);
  return r?.waba_id || null;
}

async function pedirMeta(url, { credenciales, fetchImpl, metodo = 'GET', cuerpo }) {
  const resp = await fetchImpl(url, {
    method: metodo,
    signal: AbortSignal.timeout(TIEMPO_MAXIMO_META_MS),
    headers: { Authorization: `Bearer ${credenciales.accessToken}`, ...(cuerpo ? { 'Content-Type': 'application/json' } : {}) },
    body: cuerpo ? JSON.stringify(cuerpo) : undefined,
  });
  const datos = await resp.json().catch(() => ({}));
  return { ok: resp.ok, status: resp.status, datos };
}

// Lo que Meta dice de un error, sin nada del token ni de personas: el código
// y, si viene, el texto para el usuario (en la creación de plantillas trae
// cosas como «El idioma no es válido»). Recortado.
function errorMeta(r) {
  const e = r?.datos?.error || {};
  const codigo = Number.isSafeInteger(e.code) ? e.code : null;
  const texto = String(e.error_user_msg || e.message || '').replace(/\s+/g, ' ').trim().slice(0, 300) || null;
  return { codigo, texto, status: r?.status ?? null };
}

const textoEstado = {
  APPROVED: 'Aprobada: el código ya puede salir por WhatsApp.',
  PENDING: 'En revisión de Meta. Suele tardar poco; vuelve a revisar en unos minutos.',
  REJECTED: 'Meta la rechazó.',
  PAUSED: 'Meta la pausó.',
  DISABLED: 'Meta la desactivó.',
};

/**
 * ¿Está lista la plantilla del código en la cuenta de WhatsApp del negocio?
 * Nunca lanza por Meta: lo que falte lo dice `motivo` (para Superadmin).
 */
export async function estadoPlantillaOtp(negocioId, { fetchImpl = fetch } = {}) {
  const nombre = nombrePlantillaOtp();
  const idioma = idiomaPlantillaOtp();
  const base = { nombre, idioma, listo: false };
  const credenciales = await obtenerCredencialesWhatsappNegocio(negocioId);
  if (!credenciales?.accessToken) return { ...base, motivo: 'sin_whatsapp', texto: 'Este negocio no tiene su WhatsApp conectado.' };
  const waba = await cuentaWhatsapp(negocioId);
  if (!waba) {
    return { ...base, motivo: 'sin_waba',
      texto: 'No encontramos la cuenta de WhatsApp Business de este número. Reconéctalo con Meta.' };
  }
  let r;
  try {
    const campos = 'id,name,status,category,language,rejected_reason';
    r = await pedirMeta(`${graph()}/${encodeURIComponent(waba)}/message_templates?name=${encodeURIComponent(nombre)}&fields=${campos}&limit=50`,
      { credenciales, fetchImpl });
  } catch {
    return { ...base, motivo: 'meta_no_responde', texto: 'Meta no respondió. Intenta de nuevo en un momento.' };
  }
  if (!r.ok) {
    const e = errorMeta(r);
    return { ...base, motivo: 'meta_error', codigoMeta: e.codigo, texto: `Meta no dejó leer las plantillas${e.codigo ? ` (código ${e.codigo})` : ''}.` };
  }
  // Meta busca por nombre «parecido»: aquí solo cuenta el nombre exacto.
  const mismas = (Array.isArray(r.datos?.data) ? r.datos.data : []).filter((p) => p?.name === nombre);
  const p = mismas.find((x) => x.language === idioma);
  if (!p) {
    return { ...base, estado: 'NO_EXISTE', otrosIdiomas: mismas.map((x) => String(x.language || '')).filter(Boolean),
      texto: 'La plantilla del código todavía no existe en este WhatsApp.' };
  }
  const estado = String(p.status || '').toUpperCase() || 'DESCONOCIDO';
  const categoria = String(p.category || '').toUpperCase();
  const listo = estado === 'APPROVED' && categoria === 'AUTHENTICATION';
  const motivoRechazo = p.rejected_reason && p.rejected_reason !== 'NONE' ? String(p.rejected_reason).slice(0, 100) : null;
  let texto = textoEstado[estado] || `Estado en Meta: ${estado}.`;
  if (estado === 'APPROVED' && categoria !== 'AUTHENTICATION') texto = `Existe, pero Meta la tiene como ${categoria || 'otra categoría'}, no como autenticación.`;
  if (motivoRechazo) texto += ` Motivo: ${motivoRechazo}.`;
  return { ...base, listo, estado, categoria, idPlantilla: p.id ? String(p.id) : null, motivoRechazo, texto };
}

export class PlantillaOtpError extends Error {
  constructor(mensaje, codigo, status = 400, extra = {}) {
    super(mensaje); this.codigo = codigo; this.status = status; Object.assign(this, extra);
  }
}

/**
 * Da de alta la plantilla del código en la WABA del negocio. Si ya existe en
 * ese idioma (aprobada, en revisión o rechazada) no hace nada y lo dice:
 * nunca se duplica ni se reemplaza una plantilla en Meta desde aquí.
 */
export async function crearPlantillaOtp(negocioId, { fetchImpl = fetch } = {}) {
  const antes = await estadoPlantillaOtp(negocioId, { fetchImpl });
  if (antes.motivo) throw new PlantillaOtpError(antes.texto, antes.motivo.toUpperCase(), antes.motivo === 'sin_whatsapp' || antes.motivo === 'sin_waba' ? 409 : 502);
  if (antes.estado !== 'NO_EXISTE') return { creada: false, ...antes };
  const credenciales = await obtenerCredencialesWhatsappNegocio(negocioId);
  const waba = await cuentaWhatsapp(negocioId);
  let r;
  try {
    r = await pedirMeta(`${graph()}/${encodeURIComponent(waba)}/message_templates`,
      { credenciales, fetchImpl, metodo: 'POST', cuerpo: cuerpoAltaPlantillaOtp() });
  } catch {
    throw new PlantillaOtpError('Meta no respondió al crear la plantilla. Revisa su estado antes de reintentar.', 'META_NO_RESPONDE', 502);
  }
  if (!r.ok) {
    const e = errorMeta(r);
    throw new PlantillaOtpError(`Meta no creó la plantilla${e.codigo ? ` (código ${e.codigo})` : ''}${e.texto ? `: ${e.texto}` : '.'}`,
      'META_RECHAZO', 502, { codigoMeta: e.codigo });
  }
  const estado = String(r.datos?.status || 'PENDING').toUpperCase();
  return {
    creada: true, nombre: nombrePlantillaOtp(), idioma: idiomaPlantillaOtp(), estado,
    listo: estado === 'APPROVED', idPlantilla: r.datos?.id ? String(r.datos.id) : null,
    texto: textoEstado[estado] || `Estado en Meta: ${estado}.`,
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Rutas de Superadmin. `canalActual` dice por dónde sale HOY el código
 * (OTP_PROVEEDOR), para que se vea si la plantilla ya se está usando.
 */
export function registrarRutasPlantillaOtp(app, { requireSuperadmin, canalActual }) {
  const ruta = '/api/superadmin/negocios/:negocioId/integraciones/whatsapp/plantilla-codigo';
  app.get(ruta, requireSuperadmin, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!UUID.test(req.params.negocioId)) return res.status(400).json({ error: 'Negocio inválido' });
    try {
      res.json({ ...(await estadoPlantillaOtp(req.params.negocioId)), canalActual: canalActual() });
    } catch (e) {
      console.error('[OTP WhatsApp] estado de la plantilla:', e?.message || e);
      res.status(500).json({ error: 'No se pudo revisar la plantilla' });
    }
  });
  app.post(ruta, requireSuperadmin, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!UUID.test(req.params.negocioId)) return res.status(400).json({ error: 'Negocio inválido' });
    try {
      const r = await crearPlantillaOtp(req.params.negocioId);
      console.log(`[OTP WhatsApp] plantilla ${r.creada ? 'creada' : 'ya existía'} (${r.nombre}, ${r.idioma}): ${r.estado}`);
      if (r.creada) {
        // Crear una plantilla en la cuenta de Meta de un negocio queda a nombre
        // de quien lo hizo. Si la bitácora fallara, la plantilla ya existe en
        // Meta: se responde igual y se anota el fallo.
        await registrarAuditoriaPlataforma({
          superadminId: req.usuarioId, accion: 'otp_whatsapp_plantilla_creada', negocioId: req.params.negocioId,
          contexto: { nombre: r.nombre, idioma: r.idioma, estado: r.estado, idPlantilla: r.idPlantilla },
        }).catch((e) => console.error('[OTP WhatsApp] auditoría del alta:', e?.message || e));
      }
      res.json({ ok: true, ...r, canalActual: canalActual() });
    } catch (e) {
      if (e instanceof PlantillaOtpError) return res.status(e.status).json({ error: e.message, codigo: e.codigo });
      console.error('[OTP WhatsApp] alta de la plantilla:', e?.message || e);
      res.status(500).json({ error: 'No se pudo crear la plantilla' });
    }
  });
}
