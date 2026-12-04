// ─── La franja del pase de Apple Wallet (diseño 2, 4-dic-2026) ──────────
//
// Archivo nuevo a propósito (CLAUDE.md: módulos nuevos en archivos nuevos).
// La franja (strip.png) es la imagen ancha que una storeCard pone debajo del
// encabezado: 375×144 puntos. El diseño que aprobó Mario: el logo de la
// tienda grande y centrado, de un solo color (el del texto del pase) y sin su
// fondo, con el nombre del programa debajo («REWARDS»).
//
// El logo puede traer fondo transparente o un fondo liso (el de Mapolato es
// un JPEG rojo sobre blanco): en los dos casos se recorta la figura. Si no se
// deja recortar (una foto, un degradado, un sello que llena su recuadro) o no
// hay logo, la franja lleva el nombre del negocio en letras grandes. Nunca una
// mancha que no se entienda.
//
// No toca la base ni la red: recibe bytes y devuelve PNG.
import { createHash } from 'crypto';
import sharp from 'sharp';

export const VERSION_DISENO = 2;
export const FRANJA = { ancho: 375, alto: 144 };
export const ARCHIVOS_FRANJA = [['strip.png', 1], ['strip@2x.png', 2], ['strip@3x.png', 3]];
const LOGO_MAX = { ancho: 300, alto: 72 };
const TAM_ETIQUETA = 15;
const ESPACIO = 12;
const ANCHO_TEXTO = 320;
const FUENTE = "'Liberation Sans', Arial, Helvetica, sans-serif";
const OP = { limitInputPixels: 40_000_000 };
const LADO_ANALISIS = 1200;

const corto = (s, n) => String(s || '').trim().replace(/\s+/g, ' ').slice(0, n);
const sinAcentos = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/**
 * «Mapolato Obispado» + «Mapolato Rewards» → { nombre: 'Mapolato',
 * etiqueta: 'REWARDS' }. Las primeras palabras que comparten el negocio y el
 * programa son el nombre corto; lo que sigue del programa es la etiqueta. Sin
 * palabras en común, el nombre es el del negocio y la etiqueta el programa.
 */
export function nombresDelPase(nombreNegocio, programa) {
  const n = String(nombreNegocio || '').trim().split(/\s+/).filter(Boolean);
  const p = String(programa || '').trim().split(/\s+/).filter(Boolean);
  let k = 0;
  while (k < n.length && k < p.length && sinAcentos(n[k]) === sinAcentos(p[k])) k++;
  const nombre = corto(k ? p.slice(0, k).join(' ') : n.join(' '), 24) || 'Xabor';
  const etiqueta = corto(p.slice(k).join(' '), 24).toUpperCase() || 'REWARDS';
  return { nombre, etiqueta };
}

const rgb = (s) => {
  const m = /^rgb\((\d{1,3}), ?(\d{1,3}), ?(\d{1,3})\)$/.exec(String(s || ''));
  return m ? { r: +m[1], g: +m[2], b: +m[3] } : { r: 17, g: 24, b: 39 };
};
const xml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));

/**
 * La figura del logo, sin su fondo: { ancho, alto, alfa (un byte por pixel),
 * huella }. null si el logo no se deja recortar con confianza.
 */
export async function siluetaDe(fuente) {
  const { data, info } = await sharp(fuente, OP).rotate()
    .resize(LADO_ANALISIS, LADO_ANALISIS, { fit: 'inside', withoutEnlargement: true })
    .ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width: w, height: h } = info;
  if (w < 8 || h < 8) return null;
  const n = w * h;
  const borde = [];
  for (let x = 0; x < w; x++) borde.push(x, (h - 1) * w + x);
  for (let y = 1; y < h - 1; y++) borde.push(y * w, y * w + w - 1);
  const transparente = (i) => data[i * 4 + 3] < 32;
  const enBordeTransparentes = borde.filter(transparente).length;

  const alfa = Buffer.alloc(n);
  if (enBordeTransparentes >= borde.length * 0.9) {
    // Fondo transparente: la figura es lo que no lo es.
    for (let i = 0; i < n; i++) alfa[i] = data[i * 4 + 3];
  } else {
    // Fondo liso: el color de casi todo el borde.
    const mediana = (c) => {
      const v = borde.filter((i) => !transparente(i)).map((i) => data[i * 4 + c]).sort((a, b) => a - b);
      return v[v.length >> 1];
    };
    const fondo = [mediana(0), mediana(1), mediana(2)];
    const distancia = (i) => Math.hypot(data[i * 4] - fondo[0], data[i * 4 + 1] - fondo[1], data[i * 4 + 2] - fondo[2]);
    const lisos = borde.filter((i) => transparente(i) || distancia(i) <= 40).length;
    if (lisos < borde.length * 0.9) return null;
    const d = new Float32Array(n);
    const lejos = [];
    for (let i = 0; i < n; i++) {
      d[i] = transparente(i) ? 0 : distancia(i);
      if (d[i] > 60) lejos.push(d[i]);
    }
    if (!lejos.length) return null;
    lejos.sort((a, b) => a - b);
    // Las orillas suavizadas quedan a medias, como en el original.
    const piso = 28;
    const tope = Math.max(80, lejos[Math.floor(lejos.length * 0.9)] * 0.85);
    for (let i = 0; i < n; i++) {
      const t = Math.min(1, Math.max(0, (d[i] - piso) / (tope - piso)));
      alfa[i] = Math.round(t * data[i * 4 + 3]);
    }
  }

  let x0 = w, y0 = h, x1 = -1, y1 = -1, llenos = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (alfa[y * w + x] >= 128) {
        llenos++;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < 0 || llenos < n * 0.002) return null;
  // Un sello o un recuadro lleno saldría como una mancha de un color.
  if (llenos > (x1 - x0 + 1) * (y1 - y0 + 1) * 0.7) return null;
  x0 = Math.max(0, x0 - 2); y0 = Math.max(0, y0 - 2);
  x1 = Math.min(w - 1, x1 + 2); y1 = Math.min(h - 1, y1 + 2);
  const ancho = x1 - x0 + 1;
  const alto = y1 - y0 + 1;
  const recorte = Buffer.alloc(ancho * alto);
  for (let y = 0; y < alto; y++) alfa.copy(recorte, y * ancho, (y + y0) * w + x0, (y + y0) * w + x0 + ancho);
  return {
    ancho, alto, alfa: recorte,
    huella: createHash('sha256').update(`${ancho}x${alto}`).update(recorte).digest('hex').slice(0, 32),
  };
}

function textoSvg(W, H, lineas) {
  const t = lineas.map(({ texto, tam, base, separacion = 0, peso = 700, opacidad = 1, color }) =>
    `<text x="${(W / 2 + separacion / 2).toFixed(1)}" y="${base.toFixed(1)}" text-anchor="middle" font-family="${FUENTE}" font-weight="${peso}" font-size="${tam.toFixed(1)}" letter-spacing="${separacion.toFixed(1)}" fill="${color}" fill-opacity="${opacidad}">${xml(texto)}</text>`).join('');
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${t}</svg>`);
}

async function dibujar(silueta, { fondo, tinta, etiqueta, nombre }, s) {
  const W = FRANJA.ancho * s;
  const H = FRANJA.alto * s;
  const tamEtiqueta = TAM_ETIQUETA * s;
  const altoEtiqueta = tamEtiqueta * 0.72;
  const espacio = ESPACIO * s;
  const linEtiqueta = (base) => ({ texto: etiqueta, tam: tamEtiqueta, base, separacion: tamEtiqueta * 0.35, opacidad: 0.92, color: tinta });
  const capas = [];
  if (silueta) {
    const c = rgb(tinta);
    const px = Buffer.alloc(silueta.ancho * silueta.alto * 4);
    for (let i = 0; i < silueta.alfa.length; i++) {
      px[i * 4] = c.r; px[i * 4 + 1] = c.g; px[i * 4 + 2] = c.b; px[i * 4 + 3] = silueta.alfa[i];
    }
    const logo = await sharp(px, { raw: { width: silueta.ancho, height: silueta.alto, channels: 4 } })
      .resize(LOGO_MAX.ancho * s, LOGO_MAX.alto * s, { fit: 'inside' })
      .png().toBuffer({ resolveWithObject: true });
    const arriba = Math.round((H - (logo.info.height + espacio + altoEtiqueta)) / 2);
    capas.push({ input: logo.data, left: Math.round((W - logo.info.width) / 2), top: arriba });
    capas.push({ input: textoSvg(W, H, [linEtiqueta(arriba + logo.info.height + espacio + altoEtiqueta)]), left: 0, top: 0 });
  } else {
    const tamNombre = Math.min(40, ANCHO_TEXTO / Math.max(1, nombre.length * 0.62)) * s;
    const altoNombre = tamNombre * 0.72;
    const arriba = (H - (altoNombre + espacio + altoEtiqueta)) / 2;
    capas.push({
      input: textoSvg(W, H, [
        { texto: nombre, tam: tamNombre, base: arriba + altoNombre, color: tinta },
        linEtiqueta(arriba + altoNombre + espacio + altoEtiqueta),
      ]),
      left: 0, top: 0,
    });
  }
  const f = rgb(fondo);
  return sharp({ create: { width: W, height: H, channels: 3, background: f } })
    .composite(capas).png().toBuffer();
}

/**
 * strip.png, strip@2x.png y strip@3x.png. `silueta` puede ser null (va el
 * nombre en letras). `diseno` = { fondo, tinta, etiqueta, nombre }, con los
 * colores como los lleva el pass.json («rgb(r, g, b)»).
 */
export async function franjaPng(silueta, diseno) {
  const out = {};
  for (const [archivo, s] of ARCHIVOS_FRANJA) out[archivo] = await dibujar(silueta, diseno, s);
  return out;
}
