// ─── Campañas de WhatsApp: la imagen del encabezado, subida desde el panel ───
//
// Pedido de Mario (2-dic-2026, «sí, continúa con eso»). Una plantilla con
// encabezado de imagen (promocion_con_imagen) pide en cada campaña la liga
// https de la imagen; Meta la descarga al mandar cada mensaje. Antes había que
// tener la imagen ya en internet y pegar su liga. Ahora el panel la sube aquí,
// y Xabor la sirve en una liga pública que no se puede adivinar:
//
//   /img/campana/<negocioId>/<32 hex>.jpg
//
// Vive en `configuracion` (clave `campanas_wa_imagenes`), igual que las fotos
// del banner de la tienda (tiendaBanner.js): sin migración.
//
//   valor = { fotos: { <id>: { storage_key, bytes, subida_at } } }
//
// Reglas:
//   · Siempre sale JPG de hasta 5 MB: es lo que WhatsApp acepta en un
//     encabezado de imagen. PNG con transparencia se aplana sobre blanco y
//     WEBP se convierte; se redimensiona a 2048 px como mucho y se re-codifica,
//     así no sobrevive el EXIF (ubicación) de una foto del celular.
//   · `configuracion` también se escribe con PUT /api/config (clave libre), así
//     que el `storage_key` guardado NO se cree: solo se sirve o se borra un
//     archivo que esté en la carpeta de campañas de ESE negocio.
//   · Una imagen que usa una campaña que se está mandando no se borra nunca. Las
//     demás se quedan hasta que el negocio pasa de MAX_IMAGENES, y aun así solo
//     se borran las de más de 30 días.
//   · La lectura pública NUNCA lanza: cualquier cosa rara es «no existe» (404).
import { randomBytes } from 'crypto';
import sharp from 'sharp';
import { pool } from './database.js';
import { validarImagenReal } from './imagenes.js';
import { guardarArchivo, leerArchivo, eliminarArchivo } from './almacenamiento.js';
import { ErrorCampana } from './campanasWaPlantillas.js';

export const CLAVE_IMAGENES = 'campanas_wa_imagenes';
// Lo que WhatsApp acepta en un encabezado de imagen.
export const MAX_BYTES_WHATSAPP = 5 * 1024 * 1024;
export const MAX_IMAGENES = 200;
const EDAD_MINIMA_PARA_BORRAR_MS = 30 * 24 * 60 * 60 * 1000;
const ID = /^[a-f0-9]{32}$/;
const ARCHIVO = /^([a-f0-9]{32})\.jpg$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// De la más grande a la más chica: la primera que quepa en 5 MB.
const PASOS_JPEG = [[2048, 82], [1600, 75], [1200, 70]];

// El tope antes de comprimir es el de validarImagenReal (MEDIA_MAX_IMAGE_MB, 8 por omisión).
export const maxMbAntesDeComprimir = () => Number(process.env.MEDIA_MAX_IMAGE_MB) || 8;
const MOTIVOS = {
  archivo_vacio: 'No recibimos ninguna imagen',
  get tamano_excedido() { return `La imagen pesa demasiado (más de ${maxMbAntesDeComprimir()} MB)`; },
  mime_invalido: 'Sube una imagen JPG, PNG o WEBP',
  imagen_corrupta: 'Esa imagen está dañada o incompleta',
};

/** Dónde se sirve una imagen: la ruta (mismo sitio) y la liga completa para Meta. */
export function baseUrlPublica() {
  return String(process.env.PUBLIC_URL || 'https://xabor.mx').replace(/\/+$/, '');
}
export const rutaImagenCampana = (negocioId, id) => `/img/campana/${encodeURIComponent(negocioId)}/${id}.jpg`;

/** ¿Es este storage_key una imagen de campaña de ESTE negocio? */
export function claveDeCampanaDelNegocio(negocioId, clave) {
  const partes = String(clave || '').split('/');
  const negocio = String(negocioId || '').replace(/[^a-zA-Z0-9_-]/g, '');
  return partes.length === 5
    && /^[a-z0-9_-]+$/.test(partes[0])
    && partes[1] === 'negocios'
    && !!negocio && partes[2] === negocio
    && partes[3] === 'campanas'
    && /^[0-9a-f-]{36}\.jpg$/.test(partes[4]);
}

function normalizar(crudo) {
  let v = crudo;
  if (typeof v === 'string') { try { v = JSON.parse(v); } catch { v = null; } }
  const fotos = {};
  const entrada = v && typeof v === 'object' && v.fotos && typeof v.fotos === 'object' && !Array.isArray(v.fotos) ? v.fotos : {};
  for (const [id, f] of Object.entries(entrada)) {
    if (!ID.test(id) || !f || typeof f.storage_key !== 'string') continue;
    fotos[id] = { storage_key: f.storage_key, bytes: Number(f.bytes) || 0, subida_at: String(f.subida_at || '') };
  }
  return { fotos };
}

/**
 * Qué imágenes se quedan. Hasta MAX_IMAGENES (las más nuevas) se quedan
 * todas; de ahí en adelante se borran las de más de 30 días que ninguna
 * campaña en curso usa. `enUso`: Set de ids.
 */
export function repartirImagenes(fotos, enUso = new Set(), ahora = Date.now()) {
  const orden = Object.entries(fotos).sort(([, a], [, b]) => String(b.subida_at).localeCompare(String(a.subida_at)));
  const quedan = {}; const borrar = [];
  orden.forEach(([id, f], i) => {
    const edad = ahora - (Date.parse(f.subida_at) || 0);
    if (i < MAX_IMAGENES || enUso.has(id) || edad < EDAD_MINIMA_PARA_BORRAR_MS) quedan[id] = f;
    else borrar.push(f);
  });
  return { quedan, borrar };
}

/** JPG de hasta 5 MB, sin EXIF, con la orientación ya aplicada. */
export async function jpegParaWhatsapp(buffer) {
  for (const [lado, calidad] of PASOS_JPEG) {
    const salida = await sharp(buffer).rotate()
      .resize({ width: lado, height: lado, fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: calidad, mozjpeg: true })
      .toBuffer();
    if (salida.length <= MAX_BYTES_WHATSAPP) return salida;
  }
  throw new ErrorCampana('La imagen sigue pesando más de 5 MB aun comprimida. Prueba con otra más chica.', 'IMAGEN_INVALIDA');
}

function borrarArchivo(negocioId, foto) {
  if (!claveDeCampanaDelNegocio(negocioId, foto?.storage_key)) return;
  eliminarArchivo(foto.storage_key).catch((e) =>
    console.warn('[CAMPANAS-WA] no se pudo borrar una imagen:', e.message));
}

/**
 * Sube una imagen para el encabezado de una campaña. Devuelve
 * { id, ruta, url, bytes }: `url` es la liga https que se manda a Meta y
 * `ruta` la misma imagen en este sitio (para la miniatura del panel).
 */
export async function subirImagenCampana(negocioId, buffer) {
  if (!UUID.test(String(negocioId || ''))) throw new ErrorCampana('No sabemos de qué negocio es esta imagen', 'IMAGEN_INVALIDA');
  const validacion = await validarImagenReal(buffer);
  if (!validacion.valido) throw new ErrorCampana(MOTIVOS[validacion.motivo] || MOTIVOS.mime_invalido, 'IMAGEN_INVALIDA');
  let jpeg;
  try {
    jpeg = await jpegParaWhatsapp(buffer);
  } catch (e) {
    if (e instanceof ErrorCampana) throw e;
    throw new ErrorCampana(MOTIVOS.imagen_corrupta, 'IMAGEN_INVALIDA');
  }
  const storageKey = await guardarArchivo(jpeg, { negocioId, extension: 'jpg', mimeType: 'image/jpeg', categoria: 'campana' });
  const id = randomBytes(16).toString('hex');
  const foto = { storage_key: storageKey, bytes: jpeg.length, subida_at: new Date().toISOString() };
  let paraBorrar = [];
  const cliente = await pool.connect();
  try {
    await cliente.query('BEGIN');
    await cliente.query(
      `INSERT INTO configuracion (negocio_id, clave, valor) VALUES ($1, $2, '{}')
       ON CONFLICT (negocio_id, clave) DO NOTHING`, [negocioId, CLAVE_IMAGENES]);
    const { rows } = await cliente.query(
      'SELECT valor FROM configuracion WHERE negocio_id = $1 AND clave = $2 FOR UPDATE', [negocioId, CLAVE_IMAGENES]);
    const actual = normalizar(rows[0]?.valor);
    // Las que usa una campaña que se está mandando no se tocan.
    const enCurso = await cliente.query(
      `SELECT plantilla::text AS t FROM campanas WHERE negocio_id = $1 AND tipo = 'plantilla' AND estado = 'enviando'`, [negocioId]);
    const textos = enCurso.rows.map((r) => r.t || '').join('\n');
    const enUso = new Set(Object.keys(actual.fotos).filter((x) => textos.includes(x)));
    const { quedan, borrar } = repartirImagenes({ ...actual.fotos, [id]: foto }, enUso);
    await cliente.query('UPDATE configuracion SET valor = $3 WHERE negocio_id = $1 AND clave = $2',
      [negocioId, CLAVE_IMAGENES, JSON.stringify({ fotos: quedan })]);
    await cliente.query('COMMIT');
    paraBorrar = borrar;
  } catch (e) {
    await cliente.query('ROLLBACK').catch(() => {});
    borrarArchivo(negocioId, foto);
    throw e;
  } finally {
    cliente.release();
  }
  // Después del commit: al revés, un fallo dejaría una liga a un archivo que ya no existe.
  for (const f of paraBorrar) borrarArchivo(negocioId, f);
  const ruta = rutaImagenCampana(negocioId, id);
  return { id, ruta, url: baseUrlPublica() + ruta, bytes: jpeg.length };
}

/** Los bytes de una imagen de campaña, o null. Nunca lanza. */
export async function leerImagenCampana(negocioId, archivo) {
  try {
    const m = ARCHIVO.exec(String(archivo || ''));
    if (!m || !UUID.test(String(negocioId || ''))) return null;
    const { rows } = await pool.query(
      'SELECT valor FROM configuracion WHERE negocio_id = $1 AND clave = $2 LIMIT 1', [negocioId, CLAVE_IMAGENES]);
    const foto = normalizar(rows[0]?.valor).fotos[m[1]];
    if (!foto || !claveDeCampanaDelNegocio(negocioId, foto.storage_key)) return null;
    return await leerArchivo(foto.storage_key);
  } catch (e) {
    console.warn('[CAMPANAS-WA] imagen no disponible:', e.message);
    return null;
  }
}
