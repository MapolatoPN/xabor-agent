/**
 * almacenamiento.js — Capa de almacenamiento de archivos privados
 * (documentos PDF de chat, PDFs de cotizaciones, e imágenes de chat),
 * con dos drivers:
 *
 *   STORAGE_DRIVER=local (default) — filesystem local bajo storage/,
 *   mismo patrón que storage/cfdi/ (satSync.js). Pensado para
 *   desarrollo y para las suites de prueba (no requiere credenciales).
 *
 *   STORAGE_DRIVER=s3 — cualquier backend S3-compatible (AWS S3,
 *   Cloudflare R2, MinIO) vía S3_ENDPOINT/S3_BUCKET/S3_REGION/
 *   S3_ACCESS_KEY_ID/S3_SECRET_ACCESS_KEY/S3_FORCE_PATH_STYLE.
 *
 * Nunca se expone una URL pública permanente: el driver local no
 * genera URL alguna (el endpoint sirve el archivo directamente,
 * re-validando permisos en cada request); el driver s3 solo genera
 * URLs prefirmadas de corta duración, y únicamente después de que el
 * llamador ya validó que el actor tiene permiso sobre ese archivo.
 */
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LOCAL_STORAGE_DIR = path.join(__dirname, '../../storage/documentos');

function driverActivo() {
  return (process.env.STORAGE_DRIVER || 'local').trim().toLowerCase();
}

function asegurarDirectorio(dirPath) {
  if (!fs.existsSync(dirPath)) fs.mkdirSync(dirPath, { recursive: true });
}

// Sanea un segmento de ruta (telefono, negocioId) para que nunca pueda
// escapar el prefijo esperado ni inyectar '..'/'/' -- defensa en
// profundidad además de que ambos valores ya vienen validados por sus
// respectivos callers.
function sanearSegmentoRuta(valor) {
  return String(valor || '').replace(/[^a-zA-Z0-9_-]/g, '') || 'na';
}

// storage_key para el driver local es una ruta relativa dentro de
// storage/documentos/; para s3 es la key del objeto en el bucket.
// En ambos casos usa un UUID (nunca el nombre de archivo original) para
// que la ruta no sea adivinable ni filtre el nombre real.
//
// Documentos PDF (legado): {negocioId}/{uuid}.{ext} -- sin cambios, para
// no invalidar storage_keys ya persistidos en producción.
//
// Imágenes de chat (nuevo): {STORAGE_ENV_PREFIX}/negocios/{negocioId}/
// chats/{conversacionId}/{uuid}.{ext} -- ruta lógica pedida explícitamente
// (conversacionId = teléfono saneado, ya que este esquema no tiene una
// tabla `conversaciones` separada -- la conversación real ES el par
// negocio_id+telefono en todo el resto del código).
function generarStorageKey(negocioId, extension, { categoria = 'documento', conversacionId = null } = {}) {
  const ext = (extension || 'pdf').replace(/[^a-z0-9]/gi, '') || 'pdf';
  const archivoId = crypto.randomUUID();
  if (categoria === 'menu') {
    // Menú automático: uno por negocio, pero con UUID nuevo en cada
    // reemplazo -- así una imagen vieja nunca queda accesible por adivinar
    // la ruta, y el reemplazo no depende de sobrescribir un objeto en R2.
    const ambiente = (process.env.STORAGE_ENV_PREFIX || 'development').trim().toLowerCase();
    return `${sanearSegmentoRuta(ambiente)}/negocios/${sanearSegmentoRuta(negocioId)}/menu/${archivoId}.${ext}`;
  }
  if (categoria === 'producto') {
    // Foto de platillo: UUID nuevo en cada reemplazo (nunca se sobrescribe
    // el objeto anterior), igual que el menú. Así la URL cambia al cambiar
    // la foto y ningún caché puede seguir sirviendo la vieja.
    const ambiente = (process.env.STORAGE_ENV_PREFIX || 'development').trim().toLowerCase();
    return `${sanearSegmentoRuta(ambiente)}/negocios/${sanearSegmentoRuta(negocioId)}/productos/${archivoId}.${ext}`;
  }
  if (categoria === 'tienda') {
    // Fotos del banner de la tienda en línea: mismo criterio que producto
    // (UUID nuevo por subida, nunca se sobrescribe un objeto).
    const ambiente = (process.env.STORAGE_ENV_PREFIX || 'development').trim().toLowerCase();
    return `${sanearSegmentoRuta(ambiente)}/negocios/${sanearSegmentoRuta(negocioId)}/tienda/${archivoId}.${ext}`;
  }
  if (categoria === 'campana') {
    // Imagen del encabezado de una campaña de WhatsApp (campanasWaImagenes.js):
    // UUID nuevo por subida, igual que tienda y producto.
    const ambiente = (process.env.STORAGE_ENV_PREFIX || 'development').trim().toLowerCase();
    return `${sanearSegmentoRuta(ambiente)}/negocios/${sanearSegmentoRuta(negocioId)}/campanas/${archivoId}.${ext}`;
  }
  if (categoria === 'imagen') {
    const ambiente = (process.env.STORAGE_ENV_PREFIX || 'development').trim().toLowerCase();
    return `${sanearSegmentoRuta(ambiente)}/negocios/${sanearSegmentoRuta(negocioId)}/chats/${sanearSegmentoRuta(conversacionId)}/${archivoId}.${ext}`;
  }
  return `${negocioId}/${archivoId}.${ext}`;
}

let clienteS3 = null;
async function obtenerClienteS3() {
  if (clienteS3) return clienteS3;
  const { S3Client } = await import('@aws-sdk/client-s3');
  clienteS3 = new S3Client({
    region: process.env.S3_REGION || 'auto',
    endpoint: process.env.S3_ENDPOINT || undefined,
    forcePathStyle: process.env.S3_FORCE_PATH_STYLE === 'true',
    credentials: {
      accessKeyId: process.env.S3_ACCESS_KEY_ID,
      secretAccessKey: process.env.S3_SECRET_ACCESS_KEY,
    },
  });
  return clienteS3;
}

/**
 * Guarda un buffer y devuelve el storage_key para persistir en DB.
 * `categoria`/`conversacionId` solo afectan la ruta lógica (ver
 * generarStorageKey) -- documentos PDF existentes no pasan estos
 * parámetros y conservan su ruta legado sin cambios.
 */
export async function guardarArchivo(buffer, { negocioId, extension, mimeType, categoria = 'documento', conversacionId = null } = {}) {
  if (!negocioId) throw new Error('almacenamiento.guardarArchivo: negocioId requerido');
  const storageKey = generarStorageKey(negocioId, extension, { categoria, conversacionId });

  if (driverActivo() === 's3') {
    const { PutObjectCommand } = await import('@aws-sdk/client-s3');
    const cliente = await obtenerClienteS3();
    await cliente.send(new PutObjectCommand({
      Bucket: process.env.S3_BUCKET,
      Key: storageKey,
      Body: buffer,
      ContentType: mimeType || 'application/pdf',
    }));
    return storageKey;
  }

  const rutaAbsoluta = path.join(LOCAL_STORAGE_DIR, storageKey);
  asegurarDirectorio(path.dirname(rutaAbsoluta));
  fs.writeFileSync(rutaAbsoluta, buffer);
  return storageKey;
}

/**
 * Lee un archivo y devuelve su buffer, en cualquiera de los dos drivers.
 *
 * El driver s3 se agregó para el menú automático: la imagen viaja del storage
 * privado directo a Meta (subirMediaAMeta), igual que los documentos PDF y las
 * imágenes de chat. La alternativa -- darle a Meta una URL prefirmada para que
 * la descargue -- funcionaría, pero convierte un objeto privado en algo que un
 * tercero descarga desde fuera, y ata el envío a que la URL siga viva. Traer
 * los bytes nosotros es el mismo patrón que ya usa el resto del media privado.
 */
export async function leerArchivo(storageKey) {
  if (driverActivo() === 's3') {
    const { GetObjectCommand } = await import('@aws-sdk/client-s3');
    const cliente = await obtenerClienteS3();
    const salida = await cliente.send(new GetObjectCommand({
      Bucket: process.env.S3_BUCKET, Key: storageKey }));
    const partes = [];
    for await (const parte of salida.Body) partes.push(parte);
    return Buffer.concat(partes);
  }
  const rutaAbsoluta = path.join(LOCAL_STORAGE_DIR, storageKey);
  return fs.readFileSync(rutaAbsoluta);
}

/**
 * driver local: siempre null (el endpoint llamador debe hacer streaming
 * directo vía leerArchivo, tras validar permisos).
 * driver s3: URL prefirmada de corta duración. Se debe llamar SOLO
 * después de validar que el actor tiene permiso sobre el archivo --
 * esta función no vuelve a validar nada.
 */
export async function obtenerUrlDescarga(storageKey, { ttlSegundos = 300 } = {}) {
  if (driverActivo() !== 's3') return null;
  const { GetObjectCommand } = await import('@aws-sdk/client-s3');
  const { getSignedUrl } = await import('@aws-sdk/s3-request-presigner');
  const cliente = await obtenerClienteS3();
  const comando = new GetObjectCommand({ Bucket: process.env.S3_BUCKET, Key: storageKey });
  return getSignedUrl(cliente, comando, { expiresIn: ttlSegundos });
}

export async function eliminarArchivo(storageKey) {
  if (driverActivo() === 's3') {
    const { DeleteObjectCommand } = await import('@aws-sdk/client-s3');
    const cliente = await obtenerClienteS3();
    await cliente.send(new DeleteObjectCommand({ Bucket: process.env.S3_BUCKET, Key: storageKey }));
    return;
  }
  const rutaAbsoluta = path.join(LOCAL_STORAGE_DIR, storageKey);
  if (fs.existsSync(rutaAbsoluta)) fs.unlinkSync(rutaAbsoluta);
}

export function driverEsLocal() {
  return driverActivo() !== 's3';
}
