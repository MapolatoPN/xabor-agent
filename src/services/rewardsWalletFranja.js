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

// ── Modo visitas: el CUPÓN (183; rediseño del 4-dic) ────────────────────
// Mario (4-dic): «debe verse como un cupón de visitas». En visitas el pase
// es de estilo «coupon» (la orilla dentada) y la franja lleva los sellos
// grandes, en filas (10 = dos filas de 5), con una palomita en cada visita
// sumada y el monto del cupón en el último. Debajo, la regla en una línea.
// Con la meta cumplida la franja dice «¡CUPÓN LISTO!» con el monto, y el
// pase se pinta de verde. Más de 30 sellos no se distinguen: va una barra.
const ANCHO_SELLOS = 330;
export const VERDE_CUPON = 'rgb(21, 128, 61)';

export function medidasSellos(meta) {
  const m = Math.max(1, parseInt(meta, 10) || 1);
  if (m > 30) return { tipo: 'barra', ancho: 300, alto: 16 };
  const filas = m <= 5 ? 1 : m <= 16 ? 2 : 3;
  const porFila = Math.ceil(m / filas);
  const sep = filas === 3 ? 8 : 12;
  const altoDisponible = filas === 1 ? 64 : filas === 2 ? 98 : 102;
  const d = Math.min(56, (altoDisponible - (filas - 1) * sep) / filas, (ANCHO_SELLOS - (porFila - 1) * sep) / porFila);
  return { tipo: 'circulos', filas, porFila, sep, d };
}

const altoSellos = (md) => (md.tipo === 'barra' ? md.alto : md.filas * md.d + (md.filas - 1) * md.sep);

function sellosSvg(W, H, { llenos, meta, marcas = null }, top, s, tinta, fondo, premio, ajustar = false) {
  const md = medidasSellos(meta);
  const m = Math.max(1, parseInt(meta, 10) || 1);
  const n = Math.max(0, Math.min(m, parseInt(llenos, 10) || 0));
  // 188: el premio de cada escalón, en su sello (posición = visitas - 1).
  const premioEn = new Map((Array.isArray(marcas) ? marcas : [])
    .map((x) => [(parseInt(x?.en, 10) || 0) - 1, String(x?.premio || '')]));
  const figuras = [];
  if (md.tipo === 'barra') {
    const w = md.ancho * s, h = md.alto * s, x = (W - w) / 2;
    figuras.push(`<rect x="${x.toFixed(1)}" y="${top.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" rx="${(h / 2).toFixed(1)}" fill="none" stroke="${tinta}" stroke-opacity="0.6" stroke-width="${(1.5 * s).toFixed(1)}"/>`);
    if (n) figuras.push(`<rect x="${x.toFixed(1)}" y="${top.toFixed(1)}" width="${(w * n / m).toFixed(1)}" height="${h.toFixed(1)}" rx="${(h / 2).toFixed(1)}" fill="${tinta}"/>`);
  } else {
    const d = md.d * s, sep = md.sep * s, borde = Math.max(1, 2 * s);
    for (let i = 0; i < m; i++) {
      const fila = Math.floor(i / md.porFila);
      const enFila = fila < md.filas - 1 ? md.porFila : m - md.porFila * (md.filas - 1);
      const col = i % md.porFila;
      const anchoFila = enFila * d + (enFila - 1) * sep;
      const cx = (W - anchoFila) / 2 + col * (d + sep) + d / 2;
      const cy = top + fila * (d + sep) + d / 2;
      if (i < n) {
        // Sello puesto: círculo lleno con palomita del color del fondo.
        const p = (dx, dy) => `${(cx + dx * d).toFixed(1)} ${(cy + dy * d).toFixed(1)}`;
        figuras.push(`<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${(d / 2).toFixed(1)}" fill="${tinta}"/>`);
        figuras.push(`<path d="M${p(-0.21, 0.01)} L${p(-0.06, 0.16)} L${p(0.23, -0.15)}" fill="none" stroke="${fondo}" stroke-width="${(d * 0.11).toFixed(1)}" stroke-linecap="round" stroke-linejoin="round"/>`);
      } else {
        figuras.push(`<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${((d - borde) / 2).toFixed(1)}" fill="none" stroke="${tinta}" stroke-opacity="0.55" stroke-width="${borde.toFixed(1)}" stroke-dasharray="${(d * 0.12).toFixed(1)} ${(d * 0.07).toFixed(1)}"/>`);
        // El último sello vacío dice cuánto vale el cupón.
        if (i === m - 1 && premio && premio.length <= 6 && md.d >= 30) {
          // 187: el de un cupón a la medida («GRATIS») se achica para caber
          // en el círculo; el de pesos de siempre queda igual.
          const tam = ajustar ? Math.min(d * 0.27, (d * 0.74) / (premio.length * 0.68)) : d * 0.27;
          figuras.push(`<text x="${cx.toFixed(1)}" y="${(cy + tam * 0.36).toFixed(1)}" text-anchor="middle" font-family="${FUENTE}" font-weight="700" font-size="${tam.toFixed(1)}" fill="${tinta}" fill-opacity="0.85">${xml(premio)}</text>`);
        } else if (premioEn.has(i) && md.d >= 30) {
          // 188: el sello de un escalón dice su premio («PREMIO» si no cabe).
          const p = premioEn.get(i);
          const texto = p && p.length <= 6 ? p : 'PREMIO';
          const tam = Math.min(d * 0.27, (d * 0.74) / (texto.length * 0.68));
          figuras.push(`<text x="${cx.toFixed(1)}" y="${(cy + tam * 0.36).toFixed(1)}" text-anchor="middle" font-family="${FUENTE}" font-weight="700" font-size="${tam.toFixed(1)}" fill="${tinta}" fill-opacity="0.85">${xml(texto)}</text>`);
        }
      }
    }
  }
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${figuras.join('')}</svg>`);
}

async function dibujar(silueta, diseno, s) {
  if (diseno.sellos) return dibujarVisitas(silueta, diseno, s);
  const { fondo, tinta, etiqueta, nombre } = diseno;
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

// 187: el nombre de un cupón a la medida puede ser largo («Hamburguesa
// clásica gratis»). Si no cabe a su tamaño, se achica lo justo. Un cálculo
// aproximado (0.62 em por letra en mayúsculas más la separación) basta: el
// del cupón de pesos de siempre nunca llega al límite y queda igual.
function tamQueCabe(texto, tam, sepEm, anchoMax) {
  const ancho = String(texto).length * (0.62 + sepEm) * tam;
  return ancho > anchoMax ? anchoMax / (String(texto).length * (0.62 + sepEm)) : tam;
}

async function dibujarVisitas(silueta, { fondo, tinta, sellos, cupon = {} }, s) {
  const W = FRANJA.ancho * s;
  const H = FRANJA.alto * s;
  const meta = parseInt(sellos.meta, 10) || 1;
  const listo = (parseInt(sellos.llenos, 10) || 0) >= meta;
  const premio = String(cupon.premio || '');
  // Con nombre (187), la frase del cupón es su nombre; sin él, la de siempre.
  const nombre = cupon.nombre ? String(cupon.nombre).toUpperCase() : null;
  if (listo) {
    // ¡CUPÓN LISTO! · $100 DE DESCUENTO · PÍDELO EN CAJA
    const t1 = 34 * s, t3 = 12 * s, e1 = 12 * s, e2 = 10 * s;
    const linea2 = nombre || (premio ? `${premio} DE DESCUENTO` : 'DE DESCUENTO');
    const t2 = nombre ? tamQueCabe(linea2, 20 * s, 0.08, W * 0.9) : 20 * s;
    const alto = t1 * 0.72 + e1 + t2 * 0.72 + e2 + t3 * 0.72;
    const arriba = (H - alto) / 2;
    const lineas = [
      { texto: '¡CUPÓN LISTO!', tam: t1, base: arriba + t1 * 0.72, separacion: t1 * 0.04, color: tinta },
      { texto: linea2, tam: t2, base: arriba + t1 * 0.72 + e1 + t2 * 0.72, separacion: t2 * 0.08, color: tinta },
      { texto: 'PÍDELO EN CAJA', tam: t3, base: arriba + alto, separacion: t3 * 0.3, opacidad: 0.9, color: tinta },
    ];
    return sharp({ create: { width: W, height: H, channels: 3, background: rgb(fondo) } })
      .composite([{ input: textoSvg(W, H, lineas), left: 0, top: 0 }]).png().toBuffer();
  }
  // 188: con escalera, en qué visitas hay premio («PREMIOS EN 5 Y 10 VISITAS»).
  const enEscalones = Array.isArray(sellos.marcas) && sellos.marcas.length
    ? [...sellos.marcas.map((x) => parseInt(x?.en, 10) || 0).filter((x) => x > 0), meta] : null;
  const regla = enEscalones
    ? `PREMIOS EN ${enEscalones.slice(0, -1).join(', ')} Y ${meta} VISITAS`
    : nombre ? `${meta} VISITAS = ${nombre}` : premio ? `${meta} VISITAS = ${premio} DE DESCUENTO` : `${meta} VISITAS`;
  const tamRegla = nombre || enEscalones ? tamQueCabe(regla, 11 * s, 0.25, W * 0.92) : 11 * s;
  const altoRegla = tamRegla * 0.72;
  const sepRegla = 10 * s;
  const altoBloque = altoSellos(medidasSellos(meta)) * s;
  const arriba = Math.round((H - (altoBloque + sepRegla + altoRegla)) / 2);
  return sharp({ create: { width: W, height: H, channels: 3, background: rgb(fondo) } })
    .composite([
      { input: sellosSvg(W, H, sellos, arriba, s, tinta, fondo, premio, nombre != null), left: 0, top: 0 },
      { input: textoSvg(W, H, [{ texto: regla, tam: tamRegla, base: arriba + altoBloque + sepRegla + altoRegla, separacion: tamRegla * 0.25, opacidad: 0.92, color: tinta }]), left: 0, top: 0 },
    ]).png().toBuffer();
}

/**
 * strip.png, strip@2x.png y strip@3x.png. `silueta` puede ser null (va el
 * nombre en letras). `diseno` = { fondo, tinta, etiqueta, nombre }, con los
 * colores como los lleva el pass.json («rgb(r, g, b)»). En modo visitas trae
 * además `sellos: { llenos, meta }` y `cupon: { premio }`, y la franja es la
 * del cupón (los sellos, o «¡CUPÓN LISTO!»); ahí el logo no se usa: va en el
 * encabezado del pase.
 */
export async function franjaPng(silueta, diseno) {
  const out = {};
  for (const [archivo, s] of ARCHIVOS_FRANJA) out[archivo] = await dibujar(silueta, diseno, s);
  return out;
}
