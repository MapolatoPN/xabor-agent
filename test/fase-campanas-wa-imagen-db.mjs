// ─── CAMPAÑAS DE WHATSAPP: LA IMAGEN DEL ENCABEZADO, SUBIDA DESDE EL PANEL ──
//
// Pedido de Mario (2-dic-2026, «sí, continúa con eso»). Antes, una campaña con
// encabezado de imagen pedía pegar la liga de una imagen que ya estuviera en
// internet. Ahora el panel la sube (POST /api/admin/campanas-wa/imagen) y
// Xabor la sirve en /img/campana/<negocio>/<id>.jpg, que es lo que Meta
// descarga al mandar cada mensaje. src/services/campanasWaImagenes.js contra
// una base local test_botones_* y el almacenamiento local en una carpeta propia.
//
//   I. el servicio: siempre JPG ≤ 5 MB y sin EXIF; lo que no es imagen se
//      rechaza; solo se lee una imagen de campaña de ESE negocio, aunque la
//      fila de configuración se escriba a mano; lo que se borra y lo que no.
//   R. las rutas: subir solo administradores con el módulo; el negocio de la
//      sesión; la imagen pública solo lee y responde 404 a todo lo demás.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { rmSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import sharp from 'sharp';

{
  const url = new URL(process.env.DATABASE_URL);
  assert(['127.0.0.1', 'localhost'].includes(url.hostname), 'solo base local');
  assert.match(url.pathname, /^\/test_botones_/, 'solo una base test_botones_*');
  assert.match(process.env.NODE_OPTIONS || '', /red-solo-local/, 'corre con NODE_OPTIONS=--import=./test/red-solo-local.mjs');
}
// Antes de importar: almacenamiento local en una carpeta solo de esta suite.
const PREFIJO = `pruebas-cwa-img-${process.pid}`;
process.env.STORAGE_DRIVER = 'local';
process.env.STORAGE_ENV_PREFIX = PREFIJO;
process.env.PUBLIC_URL = 'https://xabor.test/';
const CARPETA = join(dirname(fileURLToPath(import.meta.url)), '..', 'storage', 'documentos', PREFIJO);

const { pool } = await import('../src/services/database.js');
const img = await import('../src/services/campanasWaImagenes.js');
const { guardarArchivo } = await import('../src/services/almacenamiento.js');
const { ErrorCampana } = await import('../src/services/campanasWaPlantillas.js');
const { registrarRutasCampanasWa } = await import('../src/services/campanasWaRutas.js');

let n = 0; let fallidas = 0;
const SOLO = (process.env.CASOS || '').split(',').map((s) => s.trim()).filter(Boolean);
async function caso(nombre, fn) {
  if (SOLO.length && !SOLO.includes(nombre.split(' ')[0])) return;
  try { await fn(); console.log(`OK campanas-wa-imagen ${++n}: ${nombre}`); }
  catch (e) {
    fallidas++;
    console.log(`FALLA ${nombre.split(' ')[0]} campanas-wa-imagen: ${nombre}\n  ${String(e?.message || e).split('\n')[0]}`);
  }
}
async function rechaza(promesa, re) {
  let e = null;
  try { await promesa; } catch (x) { e = x; }
  assert.ok(e instanceof ErrorCampana, `se esperaba ErrorCampana y fue ${e?.message || 'nada'}`);
  assert.equal(e.codigo, 'IMAGEN_INVALIDA');
  if (re) assert.match(e.message, re);
}

// Imágenes inventadas.
const jpegGrande = await sharp({ create: { width: 3000, height: 2000, channels: 3, background: '#c0392b' } })
  .withExif({ IFD0: { Copyright: 'Ubicacion secreta' } }).jpeg().toBuffer();
const pngTransparente = await sharp({ create: { width: 400, height: 300, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer();
const webp = await sharp({ create: { width: 300, height: 300, channels: 3, background: '#2e86de' } }).webp().toBuffer();
const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');

const ID = /^[a-f0-9]{32}$/;
const negocios = [];
async function negocioNuevo() {
  const tag = randomUUID().slice(0, 8);
  const { rows } = await pool.query('INSERT INTO negocios (nombre, slug) VALUES ($1, $2) RETURNING id', [`CWA img ${tag}`, `cwa-img-${tag}`]);
  negocios.push(rows[0].id);
  return rows[0].id;
}
const fotosDe = async (nid) => {
  const { rows } = await pool.query('SELECT valor FROM configuracion WHERE negocio_id=$1 AND clave=$2', [nid, img.CLAVE_IMAGENES]);
  try { return rows[0] ? JSON.parse(rows[0].valor).fotos || {} : {}; } catch { return {}; }
};
const ponerFotos = (nid, fotos) => pool.query(
  `INSERT INTO configuracion (negocio_id, clave, valor) VALUES ($1, $2, $3)
   ON CONFLICT (negocio_id, clave) DO UPDATE SET valor = EXCLUDED.valor`, [nid, img.CLAVE_IMAGENES, JSON.stringify({ fotos })]);

try {
  const A = await negocioNuevo();
  const B = await negocioNuevo();
  let subidaA = null;

  // ── I. El servicio ──────────────────────────────────────────────────────────
  await caso('I1 una foto grande del celular sale JPG de 2048 px, sin EXIF, con liga https pública y nombre al azar', async () => {
    subidaA = await img.subirImagenCampana(A, jpegGrande);
    assert.match(subidaA.id, ID);
    assert.equal(subidaA.ruta, `/img/campana/${A}/${subidaA.id}.jpg`);
    assert.equal(subidaA.url, `https://xabor.test${subidaA.ruta}`);
    const bytes = await img.leerImagenCampana(A, `${subidaA.id}.jpg`);
    const meta = await sharp(bytes).metadata();
    assert.deepEqual([meta.format, meta.width, meta.height, meta.exif], ['jpeg', 2048, 1365, undefined]);
    assert.ok(bytes.length <= img.MAX_BYTES_WHATSAPP && bytes.length === subidaA.bytes);
    const fotos = await fotosDe(A);
    assert.deepEqual(Object.keys(fotos), [subidaA.id]);
    assert.ok(img.claveDeCampanaDelNegocio(A, fotos[subidaA.id].storage_key));
    assert.ok(existsSync(join(CARPETA, 'negocios', A, 'campanas')));
  });

  await caso('I2 PNG con transparencia y WEBP también salen JPG (WhatsApp no acepta otro); lo transparente queda blanco', async () => {
    for (const [buf, ancho] of [[pngTransparente, 400], [webp, 300]]) {
      const s = await img.subirImagenCampana(A, buf);
      const bytes = await img.leerImagenCampana(A, `${s.id}.jpg`);
      const meta = await sharp(bytes).metadata();
      assert.deepEqual([meta.format, meta.width], ['jpeg', ancho]);
      if (buf === pngTransparente) {
        const { data } = await sharp(bytes).raw().toBuffer({ resolveWithObject: true });
        assert.ok(data[0] > 245 && data[1] > 245 && data[2] > 245, `esquina ${[...data.slice(0, 3)]}`);
      }
    }
    assert.equal(Object.keys(await fotosDe(A)).length, 3);
  });

  await caso('I3 texto, SVG, vacío o una imagen rota se rechazan con su razón y no se guarda nada', async () => {
    await rechaza(img.subirImagenCampana(A, Buffer.from('hola, no soy una imagen')), /JPG, PNG o WEBP/);
    await rechaza(img.subirImagenCampana(A, svg), /JPG, PNG o WEBP/);
    await rechaza(img.subirImagenCampana(A, Buffer.alloc(0)), /No recibimos/);
    await rechaza(img.subirImagenCampana(A, jpegGrande.subarray(0, 400)), /dañada|JPG/);
    await rechaza(img.subirImagenCampana('no-es-un-negocio', jpegGrande), /negocio/);
    assert.equal(Object.keys(await fotosDe(A)).length, 3);
  });

  await caso('I4 solo se lee con el negocio y el nombre exactos; todo lo demás es «no existe»', async () => {
    assert.ok(await img.leerImagenCampana(A, `${subidaA.id}.jpg`));
    for (const [nid, archivo] of [[B, `${subidaA.id}.jpg`], [A, subidaA.id], [A, `${subidaA.id}.png`],
      [A, `${subidaA.id.toUpperCase()}.jpg`], [A, `../${subidaA.id}.jpg`], [A, `${'0'.repeat(32)}.jpg`],
      ['no-uuid', `${subidaA.id}.jpg`], [null, null]]) {
      assert.equal(await img.leerImagenCampana(nid, archivo), null, `${nid} ${archivo}`);
    }
  });

  await caso('I5 una fila escrita a mano (PUT /api/config) no sirve archivos de otro negocio ni de otra carpeta', async () => {
    const claveDeA = (await fotosDe(A))[subidaA.id].storage_key;
    const id1 = 'a'.repeat(32); const id2 = 'b'.repeat(32); const id3 = 'c'.repeat(32);
    await ponerFotos(B, {
      [id1]: { storage_key: claveDeA, bytes: 1, subida_at: new Date().toISOString() },
      [id2]: { storage_key: claveDeA.replace('/campanas/', '/tienda/').replace(A, B), bytes: 1, subida_at: new Date().toISOString() },
      [id3]: { storage_key: `${PREFIJO}/negocios/${B}/campanas/../../${A}/campanas/x.jpg`, bytes: 1, subida_at: new Date().toISOString() },
    });
    for (const id of [id1, id2, id3]) assert.equal(await img.leerImagenCampana(B, `${id}.jpg`), null, id);
    await pool.query('UPDATE configuracion SET valor = $3 WHERE negocio_id=$1 AND clave=$2', [B, img.CLAVE_IMAGENES, 'esto no es json']);
    assert.equal(await img.leerImagenCampana(B, `${id1}.jpg`), null);
  });

  await caso('I6 qué se borra: hasta 200 se quedan todas; después solo salen las de más de 30 días que ninguna campaña en curso usa', () => {
    const ahora = Date.parse('2026-12-02T12:00:00Z');
    const fotos = {};
    for (let i = 0; i < img.MAX_IMAGENES + 4; i++) {
      // i = 0 es la más nueva; las 4 más viejas tienen 40 días, la 2.ª más vieja la usa una campaña.
      const dias = i >= img.MAX_IMAGENES ? 40 : i / 100;
      fotos[i.toString(16).padStart(32, '0')] = { storage_key: `k${i}`, subida_at: new Date(ahora - dias * 86400000).toISOString() };
    }
    const enUso = new Set([(img.MAX_IMAGENES + 1).toString(16).padStart(32, '0')]);
    const { quedan, borrar } = img.repartirImagenes(fotos, enUso, ahora);
    assert.equal(Object.keys(quedan).length, img.MAX_IMAGENES + 1);
    assert.deepEqual(borrar.map((f) => f.storage_key).sort(), [`k${img.MAX_IMAGENES}`, `k${img.MAX_IMAGENES + 2}`, `k${img.MAX_IMAGENES + 3}`].sort());
    // Recién subidas de más (menos de 30 días): se quedan aunque pasen del tope.
    const nuevas = Object.fromEntries(Object.entries(fotos).map(([k, f]) => [k, { ...f, subida_at: new Date(ahora).toISOString() }]));
    assert.equal(img.repartirImagenes(nuevas, new Set(), ahora).borrar.length, 0);
  });

  await caso('I7 al subir, sale del disco la vieja que nadie usa y se queda la de una campaña que se está mandando', async () => {
    const C = await negocioNuevo();
    const viejo = new Date(Date.now() - 40 * 86400000).toISOString();
    const reciente = new Date(Date.now() - 86400000).toISOString();
    const archivoViejo = await guardarArchivo(Buffer.from('x'), { negocioId: C, extension: 'jpg', mimeType: 'image/jpeg', categoria: 'campana' });
    const archivoEnUso = await guardarArchivo(Buffer.from('y'), { negocioId: C, extension: 'jpg', mimeType: 'image/jpeg', categoria: 'campana' });
    const idViejo = '1'.repeat(32); const idEnUso = '2'.repeat(32);
    const fotos = { [idViejo]: { storage_key: archivoViejo, subida_at: viejo }, [idEnUso]: { storage_key: archivoEnUso, subida_at: viejo } };
    for (let i = 0; i < img.MAX_IMAGENES; i++) {
      fotos[(i + 0x1000).toString(16).padStart(32, '0')] = { storage_key: `${PREFIJO}/negocios/${C}/campanas/${randomUUID()}.jpg`, subida_at: reciente };
    }
    await ponerFotos(C, fotos);
    await pool.query(`INSERT INTO campanas (negocio_id, nombre, segmento, mensaje, tipo, estado, plantilla)
      VALUES ($1, 'en curso', 'todos', '', 'plantilla', 'enviando', $2::jsonb)`,
    [C, JSON.stringify({ variables: { 'encabezado:imagen': { fuente: 'fijo', texto: `https://xabor.test/img/campana/${C}/${idEnUso}.jpg` } } })]);
    const s = await img.subirImagenCampana(C, webp);
    await new Promise((ok) => setTimeout(ok, 200)); // el borrado del archivo va después del commit
    const quedan = await fotosDe(C);
    assert.ok(quedan[s.id] && quedan[idEnUso] && !quedan[idViejo]);
    assert.equal(Object.keys(quedan).length, img.MAX_IMAGENES + 2);
    assert.ok(!existsSync(join(CARPETA, '..', archivoViejo)), 'el archivo viejo sigue en disco');
    assert.ok(existsSync(join(CARPETA, '..', archivoEnUso)), 'se borró el de la campaña en curso');
    await pool.query('DELETE FROM campanas WHERE negocio_id=$1', [C]);
  });

  // ── R. Las rutas ────────────────────────────────────────────────────────────
  const app = express();
  app.use(express.json({ limit: '20mb' }));
  const requireAdminSeguro = (req, res, next) => {
    if (req.get('x-rol') !== 'admin') return res.status(403).json({ error: 'Permiso insuficiente' });
    req.negocioId = req.get('x-negocio') || A; req.usuarioId = 'u-sesion'; next();
  };
  const requireModulo = () => (req, res, next) => (req.get('x-modulo') === 'no' ? res.status(403).json({ error: 'modulo_no_contratado' }) : next());
  registrarRutasCampanasWa(app, { requireAdminSeguro, requireModulo });
  const servidor = await new Promise((ok) => { const s = app.listen(0, '127.0.0.1', () => ok(s)); });
  const base = `http://127.0.0.1:${servidor.address().port}`;
  const subir = (cuerpo, { rol = 'admin', modulo, negocio } = {}) => fetch(`${base}/api/admin/campanas-wa/imagen`, {
    method: 'POST', body: JSON.stringify(cuerpo),
    headers: { 'content-type': 'application/json', ...(rol ? { 'x-rol': rol } : {}), ...(modulo ? { 'x-modulo': modulo } : {}), ...(negocio ? { 'x-negocio': negocio } : {}) },
  });
  try {
    await caso('R1 subir: el operador, sin sesión o sin el módulo de WhatsApp reciben 403 y no se guarda nada', async () => {
      const antes = Object.keys(await fotosDe(A)).length;
      const cuerpo = { base64: webp.toString('base64') };
      assert.equal((await subir(cuerpo, { rol: 'staff' })).status, 403);
      assert.equal((await subir(cuerpo, { rol: null })).status, 403);
      assert.equal((await subir(cuerpo, { modulo: 'no' })).status, 403);
      assert.equal(Object.keys(await fotosDe(A)).length, antes);
    });

    await caso('R2 subir: el administrador recibe la liga; va al negocio de la sesión aunque el cuerpo diga otro', async () => {
      const r = await subir({ base64: jpegGrande.toString('base64'), negocioId: B, negocio_id: B });
      assert.equal(r.status, 200);
      const d = await r.json();
      assert.deepEqual(Object.keys(d).sort(), ['bytes', 'id', 'ok', 'ruta', 'url']);
      assert.equal(d.url, `https://xabor.test/img/campana/${A}/${d.id}.jpg`);
      assert.ok((await fotosDe(A))[d.id]);
      assert.ok(!(await fotosDe(B))[d.id]);
    });

    await caso('R3 subir: sin imagen o con algo que no es imagen, 400 con la razón; un error interno no se filtra', async () => {
      const r1 = await subir({});
      assert.equal(r1.status, 400);
      assert.equal((await r1.json()).error, 'No recibimos ninguna imagen');
      const r2 = await subir({ base64: svg.toString('base64') });
      assert.equal(r2.status, 400);
      assert.deepEqual(await r2.json(), { error: 'Sube una imagen JPG, PNG o WEBP', codigo: 'IMAGEN_INVALIDA' });
      const app2 = express(); app2.use(express.json());
      registrarRutasCampanasWa(app2, { requireAdminSeguro, requireModulo, servicio: {
        subirImagen: async () => { throw new Error('relation "configuracion" password=secreto'); } } });
      const s2 = await new Promise((ok) => { const s = app2.listen(0, '127.0.0.1', () => ok(s)); });
      const orig = console.error; console.error = () => {};
      try {
        const r3 = await fetch(`http://127.0.0.1:${s2.address().port}/api/admin/campanas-wa/imagen`, {
          method: 'POST', headers: { 'content-type': 'application/json', 'x-rol': 'admin', 'x-negocio': randomUUID() }, body: '{"base64":"eA=="}' });
        assert.equal(r3.status, 500);
        assert.ok(!/secreto|relation/.test(await r3.text()));
      } finally { console.error = orig; await new Promise((ok) => s2.close(ok)); }
    });

    await caso('R4 subir: más de 20 por minuto en el mismo negocio reciben 429', async () => {
      const app3 = express(); app3.use(express.json());
      let llamadas = 0;
      registrarRutasCampanasWa(app3, { requireAdminSeguro, requireModulo, servicio: { subirImagen: async () => { llamadas++; return { id: 'x' }; } } });
      const s3 = await new Promise((ok) => { const s = app3.listen(0, '127.0.0.1', () => ok(s)); });
      const negocio = randomUUID();
      try {
        const estados = [];
        for (let i = 0; i < 22; i++) {
          estados.push((await fetch(`http://127.0.0.1:${s3.address().port}/api/admin/campanas-wa/imagen`, {
            method: 'POST', headers: { 'content-type': 'application/json', 'x-rol': 'admin', 'x-negocio': negocio }, body: '{"base64":"eA=="}' })).status);
        }
        assert.deepEqual([estados.filter((x) => x === 200).length, estados.slice(-2)], [20, [429, 429]]);
        assert.equal(llamadas, 20);
      } finally { await new Promise((ok) => s3.close(ok)); }
    });

    await caso('R5 la imagen pública: sin sesión, JPG con nosniff y caché largo; lo que no es exacto da 404', async () => {
      const r = await fetch(`${base}${subidaA.ruta}`);
      assert.equal(r.status, 200);
      assert.deepEqual([r.headers.get('content-type'), r.headers.get('x-content-type-options'), r.headers.get('cache-control')],
        ['image/jpeg', 'nosniff', 'public, max-age=604800, immutable']);
      assert.ok(Buffer.from(await r.arrayBuffer()).equals(await img.leerImagenCampana(A, `${subidaA.id}.jpg`)));
      for (const mala of [`/img/campana/${B}/${subidaA.id}.jpg`, `/img/campana/${A}/${subidaA.id}`, `/img/campana/${A}/${'0'.repeat(32)}.jpg`,
        `/img/campana/x/${subidaA.id}.jpg`, `/img/campana/${A}/..%2F${subidaA.id}.jpg`]) {
        assert.equal((await fetch(base + mala)).status, 404, mala);
      }
    });
  } finally {
    await new Promise((ok) => servidor.close(ok));
  }

  console.log(`Campañas WA, imagen del encabezado: ${n} pasadas, ${fallidas} fallidas. Base local; almacenamiento en storage/documentos/${PREFIJO}.`);
  if (fallidas) process.exitCode = 1;
} finally {
  await pool.query('DELETE FROM campanas WHERE negocio_id = ANY($1::uuid[])', [negocios]).catch(() => {});
  await pool.query('DELETE FROM configuracion WHERE negocio_id = ANY($1::uuid[])', [negocios]).catch(() => {});
  await pool.query('DELETE FROM negocios WHERE id = ANY($1::uuid[])', [negocios]).catch((e) => console.warn('limpieza negocios:', e.message));
  await pool.end();
  rmSync(CARPETA, { recursive: true, force: true });
}
