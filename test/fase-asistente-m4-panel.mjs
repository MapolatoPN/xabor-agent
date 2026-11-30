// ASISTENTE DEL RESTAURANTE, Mejora 4: «qué revisé» en un navegador real
// (puppeteer) contra el servidor de prueba.
//
// La lista se arma con las funciones del servidor (revisiones.armarRevisado y
// pantalla.tarjetaDe) y avisos INVENTADOS; el navegador la recibe en lugar de
// la respuesta de la ruta. Una sucursal de prueba da la sesión y la pestaña,
// y se borra al final.
// Cubre:
//   A. la huella ?v= de asistente-pantalla.js y que no arma HTML con texto;
//   C. el botón «Revisé 12 cosas · 3 avisos» y la nota del orden; la lista
//      nace cerrada;
//   D. se abre con clic y con teclado (Enter y espacio), y se cierra igual;
//      los cuatro grupos con su cuenta, el porqué y el pie de los lunes;
//      en la computadora, dos columnas (el grupo más largo a la derecha);
//   E. un texto con HTML se ve como texto;
//   F. en el celular (375 px): una columna en el orden de siempre, todo cabe,
//      la página no se desliza de lado y el botón mide 44 px;
//   G. sin la bandera, la línea de siempre; con ella y una corrida de antes,
//      la línea con la nota corregida; «y N más» y los grupos vacíos;
//   H. al ponerse al día la pestaña, la lista sigue abierta;
//   S. contra el servidor de verdad: sin la bandera, la línea de siempre; con
//      ella, el botón con lo que guardó la revisión.
import assert from 'assert';
import { readFileSync } from 'fs';
import { createHash } from 'crypto';
import { spawnSync } from 'child_process';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const raiz = (r) => join(__dirname, '..', r);

if (!process.env.DATABASE_URL) { console.error('Falta DATABASE_URL'); process.exit(2); }
if (/railway|rlwy/i.test(process.env.DATABASE_URL)) { console.error('Esta suite no corre contra Railway'); process.exit(2); }
{
  const url = new URL(process.env.DATABASE_URL);
  assert.ok(['127.0.0.1', 'localhost'].includes(url.hostname), 'solo base local');
  assert.match(url.pathname, /^\/test_botones_/, 'solo una base test_botones_*');
}

const { pool, actualizarConfiguracion } = await import('../src/services/database.js');
const { fechaOperativaDe } = await import('../src/services/cortesCaja.js');
const P = await import('../src/asistenteRestaurante/proceso.js');
const AV = await import('../src/asistenteRestaurante/avisos.js');
const PA = await import('../src/asistenteRestaurante/pantalla.js');
const RV = await import('../src/asistenteRestaurante/revisiones.js');

let pasadas = 0, fallidas = 0; const fallos = [];
async function t(nombre, fn) {
  if (process.env.CASOS && !new RegExp(process.env.CASOS).test(nombre)) return;
  try { await fn(); console.log(`  OK  ${nombre}`); pasadas++; }
  catch (e) { console.log(`FALLO ${nombre}: ${e.message}`); fallidas++; fallos.push(`${nombre}: ${e.message}`); }
}
const RUTA = '/api/admin/asistente-restaurante/pantalla';

// ═══ A. Los archivos ═══════════════════════════════════════════════════════
const HTML = readFileSync(raiz('panel/index.html'), 'utf8');
const JS = readFileSync(raiz('panel/asistente-pantalla.js'), 'utf8');
const huella = createHash('sha256').update(readFileSync(raiz('panel/asistente-pantalla.js'))).digest('hex').slice(0, 8);

await t('A1. la huella ?v= de asistente-pantalla.js; la lista no arma HTML con texto', () => {
  assert.ok(HTML.includes(`<script src="/asistente-pantalla.js?v=${huella}"></script>`), `la huella correcta es ${huella}`);
  assert.ok(!/innerHTML|insertAdjacentHTML|outerHTML|document\.write/.test(JS), 'asistente-pantalla.js arma HTML con texto');
  assert.match(JS, /function pintarRevisado\(R\)/);
  assert.match(JS, /revisadoAbierto: false/);
});

// ═══ Una revisión inventada (como la de un martes) ═════════════════════════
const DIA = '2026-11-24';
const NEG = { id: '00000000-0000-4000-8000-0000000000ab', nombre: 'Prueba', tz: 'America/Matamoros' };
const fila = (id, tipo, encabezado, motivo = 'elegido') => ({
  id, tipo, impacto: 1000 - id, motivo, titulo: `${encabezado}.`, opinion: null, encabezado,
  contenido: { sugerencia: 'Revisa el detalle con el equipo.', detalle: {}, revisar: null, pantalla: { encabezado } },
});
const MOSTRADOS = [fila(11, 'categoria_baja', 'La categoría Uno vende menos'), fila(12, 'producto_baja', '«Platillo A» vende menos'),
  fila(13, 'producto_baja', '«Platillo B» vende menos')];
const OCULTOS = [
  fila(21, 'ventas_fuera_horario', '3 ventas fuera del horario', 'no cupo (máximo 3 al día)'),
  fila(22, 'canal_sube', 'WhatsApp vende más que antes', 'no cupo (máximo 3 al día)'),
  fila(23, 'canal_sube', 'Tienda en línea vende más que antes', 'no cupo (máximo 3 al día)'),
  fila(24, 'producto_sube', '«Platillo C» vende más', 'no cupo (máximo 3 al día)'),
  fila(25, 'producto_sube', '«Platillo D» vende más', 'no cupo (máximo 3 al día)'),
  fila(26, 'categoria_sube', 'La categoría Dos vende más', 'no cupo (máximo 3 al día)'),
  fila(27, 'categoria_sube', 'La categoría Tres vende más', 'no cupo (máximo 3 al día)'),
  fila(28, 'cortesias_altas', 'Cortesías arriba de lo normal', 'ya se mostró hace 2 días y no empeoró'),
  fila(29, 'canal_sube', 'Rappi vende más que antes', 'ya se mostró hace 2 días y no empeoró'),
  fila(30, 'clientes_dejaron', '10 clientes frecuentes no han vuelto', 'ya se mostró hace 1 días y no empeoró'),
  fila(31, 'categoria_sube', 'La categoría Cuatro vende más', 'ya se mostró hace 1 días y no empeoró'),
];
const ESTADOS = {
  descuentos: { estado: 'sin_novedad', ventas: 280 }, cancelaciones: { estado: 'sin_novedad', ventas: 280 },
  cortesias: { estado: 'aviso', avisos: 1 }, sin_forma_pago: { estado: 'sin_novedad', ventas: 280 },
  fuera_horario: { estado: 'aviso', avisos: 1 }, incompletas: { estado: 'sin_novedad', ventas: 280 },
  productos: { estado: 'aviso', avisos: 4 }, categorias: { estado: 'aviso', avisos: 5 }, canales: { estado: 'aviso', avisos: 4 },
  dias: { estado: 'sin_novedad', comparados: 7, total: 7 }, franjas: { estado: 'sin_novedad', comparados: 4, total: 4 },
  clientes_dejaron: { estado: 'aviso', avisos: 1 },
};
const REVISIONES = RV.REVISIONES.map((r) => (r.lunes ? { clave: r.clave, estado: 'no_toca' } : { clave: r.clave, ...ESTADOS[r.clave] }));
const TARJETAS = MOSTRADOS.map((f) => PA.tarjetaDe(f));
const REVISADO = RV.armarRevisado({ revisiones: REVISIONES, hallazgos: [...MOSTRADOS, ...OCULTOS], tarjetas: TARJETAS, v2: true });
const NOTA = RV.notaDeOrden({ tarjetas: TARJETAS, v2: true });
assert.strictEqual(REVISADO.titulo, 'Revisé 12 cosas · 3 avisos');
assert.strictEqual(NOTA, 'de más a menos pesos en juego');
const COMO_VA = PA.armarComoVa({ negocio: NEG, ventas: [], hoy: DIA, horaCorte: '10:20', umbralGrande: 900 });

// Lo que recibe el navegador. Sin `notaOrden`: la respuesta de siempre.
const respuesta = ({ revisado, notaOrden, conLista = true, tarjetas = TARJETAS } = {}) => JSON.stringify({
  activo: true, sucursal: 'Sucursal de prueba', comoVa: COMO_VA,
  revision: { fecha: DIA, esHoy: true, hora: '07:05', candidatos: 14, elegidos: 3 }, orden: 'decision',
  ...(conLista ? { notaOrden: notaOrden === undefined ? NOTA : notaOrden, revisado: revisado === undefined ? REVISADO : revisado } : {}),
  tarjetas, ia: { encendida: false, topeUsd: 5, gastoMesUsd: null, alTope: false },
});

// ═══ C–S. En un navegador real ═════════════════════════════════════════════
const ZONAS = ['Pacific/Honolulu', 'America/Los_Angeles', 'America/Matamoros', 'America/Sao_Paulo', 'Atlantic/Azores', 'Europe/Madrid',
  'Europe/Moscow', 'Asia/Dubai', 'Asia/Kolkata', 'Asia/Bangkok', 'Asia/Tokyo', 'Australia/Sydney', 'Pacific/Auckland'];
const TZ = ZONAS.find((z) => [0, 20, 40].every((m) => { const h = P.horaLocal(new Date(Date.now() + m * 60000), z); return h < 5 || (h >= 14 && h <= 21); }));
if (!TZ) { console.error('ninguna zona fuera de las 5 a las 13'); process.exit(2); }

const TAG = 'AQ' + (Date.now() % 1e8).toString(36).toUpperCase();
const q = (sql, params) => pool.query(sql, params);
const uno = async (sql, params) => (await q(sql, params)).rows[0];
async function limpiar() {
  const { rows } = await q(`SELECT id FROM negocios WHERE slug LIKE '%-asis-m4p-_'`);
  for (const { id } of rows) {
    const del = (sql) => q(sql, [id]).catch(() => {});
    await del('DELETE FROM avisos_panel WHERE negocio_id = $1');
    await del('DELETE FROM asistente_restaurante_hallazgos WHERE negocio_id = $1');
    await del('DELETE FROM asistente_restaurante_corridas WHERE negocio_id = $1');
    await del('DELETE FROM configuracion WHERE negocio_id = $1');
    await del('DELETE FROM negocio_modulos WHERE negocio_id = $1');
    await del('DELETE FROM usuario_negocios WHERE negocio_id = $1');
  }
  for (const { id } of rows) {
    await q('DELETE FROM usuarios WHERE negocio_id = $1', [id]).catch(() => {});
    await q('DELETE FROM negocios WHERE id = $1', [id]).catch(() => {});
  }
}

let srv = null, navegador = null;
try {
  // La 169 (la plantilla de pruebas no la trae).
  {
    const r = spawnSync(process.execPath, ['scripts/predeploy-169-asistente-revisiones.mjs'], { cwd: raiz('.'), env: process.env, encoding: 'utf8' });
    assert.strictEqual(r.status, 0, `${r.stdout}${r.stderr}`);
  }
  await limpiar();
  const NOMBRE = `${TAG} Sucursal`;
  const A = (await uno('INSERT INTO negocios (nombre, slug, bot_whatsapp_activo) VALUES ($1, $2, true) RETURNING id', [NOMBRE, `${TAG.toLowerCase()}-asis-m4p-a`])).id;
  for (const m of ['pos', 'caja']) await q(`INSERT INTO negocio_modulos (negocio_id, modulo, estado) VALUES ($1,$2,'activo')`, [A, m]);
  await actualizarConfiguracion({ timezone: TZ }, A);
  const u = await uno(`INSERT INTO usuarios (negocio_id, nombre, email, password_hash, activo) VALUES ($1,$2,$3,'x',true) RETURNING id`,
    [A, `${TAG} Dueño`, `${TAG.toLowerCase()}-dueno@test.local`]);
  await q('INSERT INTO usuario_negocios (usuario_id, negocio_id, rol, activo) VALUES ($1,$2,$3,true)', [u.id, A, 'admin']);
  const ADMIN = u.id;
  async function cfg(clave, valor) {
    await q('DELETE FROM configuracion WHERE negocio_id = $1 AND clave = $2', [A, clave]);
    if (valor !== undefined) await q('INSERT INTO configuracion (negocio_id, clave, valor) VALUES ($1,$2,$3)', [A, clave, valor]);
  }
  await cfg(AV.BANDERA, 'true');
  await cfg(AV.CLAVE_MODO, 'visible');
  await cfg(AV.CLAVE_DESTINATARIOS, JSON.stringify([ADMIN]));

  const { crearTokenSesion } = await import('../src/services/session.js');
  const { arrancarServidor } = await import('./lib-servidor.mjs');
  const SES = encodeURIComponent(crearTokenSesion({ usuarioId: ADMIN, negocioId: A, rol: 'admin' }));

  let puppeteer = null;
  try { puppeteer = (await import('puppeteer')).default; } catch { /* sin navegador */ }
  if (!puppeteer) {
    await t('C. navegador real (puppeteer)', () => { throw new Error('puppeteer no está instalado: no se probó en navegador'); });
  } else {
    srv = await arrancarServidor({ PORT: process.env.TEST_PORT_ASISTENTE_M4_PANEL || '4774' }, { timeoutMs: 40000, omitir: ['XABOR_ASISTENTE_RESUMEN_WA'] });
    const BASE = srv.base;
    navegador = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox', '--disable-dev-shm-usage'] });

    // `cuerpo`: lo que recibe el navegador en lugar de la respuesta de la ruta (null: la de verdad).
    async function abrirPanel({ ancho = 1280, alto = 900, cuerpo = null } = {}) {
      const ctxN = await navegador.createBrowserContext();
      await ctxN.setCookie({ name: 'xabor_sesion', value: SES, url: BASE, httpOnly: true, sameSite: 'Lax' });
      const page = await ctxN.newPage();
      await page.setViewport({ width: ancho, height: alto });
      const p = { page, errores: [], cerrar: () => ctxN.close() };
      page.on('pageerror', (e) => p.errores.push(e.message));
      page.on('dialog', (d) => d.dismiss().catch(() => {}));
      if (cuerpo) {
        await page.setRequestInterception(true);
        page.on('request', (req) => {
          const url = new URL(req.url());
          if (url.pathname === RUTA && !url.search && req.method() === 'GET') req.respond({ status: 200, contentType: 'application/json', body: cuerpo });
          else req.continue();
        });
      }
      await page.goto(`${BASE}/app`, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => typeof ROL !== 'undefined' && ROL === 'admin' && Array.isArray(MODULOS), { timeout: 25000 });
      await page.evaluate(() => mostrarTab('ventas'));
      await page.waitForFunction(() => document.getElementById('pest-asistente').style.display !== 'none', { timeout: 15000 });
      await page.$eval('#pest-asistente', (e) => e.click());
      await page.waitForFunction(() => document.getElementById('vista-asistente')?.style.display === 'block', { timeout: 10000 });
      await page.waitForSelector('#reportes-asistente .asp-titulo', { timeout: 15000 });
      return p;
    }
    const leer = (p) => p.page.evaluate(() => {
      const cont = document.getElementById('reportes-asistente');
      const tit = cont.querySelector('.asp-titulo');
      const b = tit.querySelector('.asp-revise');
      const s = document.getElementById('asp-revisado');
      const visible = (e) => !!e && e.getClientRects().length > 0 && getComputedStyle(e).display !== 'none';
      const caja = s ? s.getBoundingClientRect() : null;
      return {
        titulo: tit.textContent,
        boton: b ? b.textContent.trim() : null,
        expandido: b ? b.getAttribute('aria-expanded') : null,
        controla: b ? b.getAttribute('aria-controls') : null,
        altoBoton: b ? b.getBoundingClientRect().height : 0,
        notas: [...tit.querySelectorAll('.asp-nota')].map((e) => e.textContent),
        hay: !!s, abierta: visible(s), etiqueta: s ? s.getAttribute('aria-label') : null,
        grupos: s ? [...s.querySelectorAll('.asp-rv-grupo')].map((g) => {
          const r = g.getBoundingClientRect();
          return {
            nombre: g.querySelector('h3').firstChild.textContent, cuenta: g.querySelector('.asp-cuenta').textContent,
            items: [...g.querySelectorAll('li')].map((li) => li.textContent.trim()), nada: [...g.querySelectorAll('.asp-nada')].map((e) => e.textContent),
            x: Math.round(r.left), y: Math.round(r.top),
          };
        }) : [],
        pie: s?.querySelector('.asp-pie-lista')?.textContent ?? null,
        fuera: s && visible(s) ? [...s.querySelectorAll('h3, li, p, span')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && (r.left < caja.left - 1 || r.right > caja.right + 1); })
          .map((e) => e.textContent.slice(0, 40)) : [],
        ancho: document.documentElement.scrollWidth, ventana: window.innerWidth,
        imgs: cont.querySelectorAll('img').length,
        tarjetas: cont.querySelectorAll('.asp-tarjeta').length,
      };
    });
    async function ver(cuerpo, opciones = {}) {
      const p = await abrirPanel({ ...opciones, cuerpo });
      try {
        const r = { cerrada: await leer(p) };
        if (opciones.revisar) await opciones.revisar(p, r);
        r.errores = p.errores;
        return r;
      } finally { await p.cerrar(); }
    }
    const foto = async (p, nombre) => {
      if (!process.env.CAPTURA_M4) return;
      await p.page.$eval('#reportes-asistente .asp-titulo', (e) => e.scrollIntoView());
      await p.page.screenshot({ path: `${process.env.CAPTURA_M4}-${nombre}.png`, fullPage: false }).catch(() => {});
    };
    const clic = (p) => p.page.$eval('#reportes-asistente .asp-revise', (e) => e.click());

    // ═══ C. El botón ═════════════════════════════════════════════════════
    await t('C1. el botón dice cuánto revisó y cuántos avisos; la nota del orden al lado; la lista nace cerrada', async () => {
      const r = await ver(respuesta());
      const c = r.cerrada;
      assert.strictEqual(c.boton, 'Revisé 12 cosas · 3 avisos');
      assert.strictEqual(c.expandido, 'false');
      assert.strictEqual(c.controla, 'asp-revisado');
      assert.deepStrictEqual(c.notas, ['de más a menos pesos en juego']);
      assert.ok(!/cosas revisadas/.test(c.titulo), 'salió también la línea de siempre');
      assert.strictEqual(c.hay, true);
      assert.strictEqual(c.abierta, false, 'la lista nace abierta');
      assert.strictEqual(c.etiqueta, 'Qué revisé');
      assert.strictEqual(c.tarjetas, 3, 'las tarjetas siguen abajo');
      assert.deepStrictEqual(r.errores, []);
    });

    // ═══ D. Abrir y cerrar ═══════════════════════════════════════════════
    await t('D1. con clic se abre: los cuatro grupos con su cuenta, el porqué y el pie; dos columnas; con otro clic se cierra', async () => {
      const r = await ver(respuesta(), {
        revisar: async (p, x) => {
          await clic(p); x.abierta = await leer(p); await foto(p, 'escritorio');
          await clic(p); x.otraVez = await leer(p);
        },
      });
      const a = r.abierta;
      assert.strictEqual(a.expandido, 'true');
      assert.strictEqual(a.abierta, true);
      const g = Object.fromEntries(a.grupos.map((x) => [x.nombre, x]));
      assert.deepStrictEqual(Object.fromEntries(a.grupos.map((x) => [x.nombre, x.cuenta])),
        { 'Te muestro abajo': '3', 'Encontré y no te muestro': '11', 'Sin novedad': '6', 'No pude revisar': '0' });
      assert.deepStrictEqual(g['Te muestro abajo'].items, ['La categoría Uno vende menos', '«Platillo A» vende menos', '«Platillo B» vende menos']);
      // Primero lo que pide una decisión (Mejora 2), de más a menos pesos.
      assert.deepStrictEqual(g['Encontré y no te muestro'].items.slice(0, 3), ['3 ventas fuera del horario · no cupo (máximo 3 al día)',
        'Cortesías arriba de lo normal · te lo mostré hace 2 días y no empeoró', '10 clientes frecuentes no han vuelto · te lo mostré ayer y no empeoró']);
      assert.strictEqual(g['Encontré y no te muestro'].items.length, 11);
      assert.deepStrictEqual(g['Sin novedad'].items, ['Descuentos', 'Cancelaciones', 'Ventas sin forma de pago', 'Ventas con datos incompletos',
        'Días de la semana (comparé los 7 días)', 'Horas del día (comparé las 4 franjas)']);
      assert.deepStrictEqual(g['No pude revisar'].nada, ['Nada: hubo datos para todo.']);
      assert.strictEqual(a.pie, 'Los lunes reviso además 5 cosas: clientes nuevos que regresan, pedidos grandes, platillos que se piden juntos, productos con poca venta y clientes que cambiaron su forma de pedir.');
      // Dos columnas: «no te muestro» (el más largo) solo a la derecha.
      assert.ok(g['Encontré y no te muestro'].x > g['Te muestro abajo'].x + 100, 'no quedó en la columna derecha');
      assert.strictEqual(g['Sin novedad'].x, g['Te muestro abajo'].x);
      assert.strictEqual(g['No pude revisar'].x, g['Te muestro abajo'].x);
      assert.ok(g['Sin novedad'].y > g['Te muestro abajo'].y && g['No pude revisar'].y > g['Sin novedad'].y);
      assert.deepStrictEqual(a.fuera, [], 'algo se sale de la caja');
      assert.strictEqual(r.otraVez.expandido, 'false');
      assert.strictEqual(r.otraVez.abierta, false);
      assert.deepStrictEqual(r.errores, []);
    });

    await t('D2. con el teclado: Enter abre y espacio cierra', async () => {
      const r = await ver(respuesta(), {
        revisar: async (p, x) => {
          await p.page.focus('#reportes-asistente .asp-revise');
          await p.page.keyboard.press('Enter'); x.enter = await leer(p);
          await p.page.keyboard.press('Space'); x.espacio = await leer(p);
          x.foco = await p.page.evaluate(() => document.activeElement?.className);
        },
      });
      assert.deepStrictEqual([r.enter.expandido, r.enter.abierta], ['true', true]);
      assert.deepStrictEqual([r.espacio.expandido, r.espacio.abierta], ['false', false]);
      assert.strictEqual(r.foco, 'asp-revise', 'el foco se perdió al abrir');
      assert.deepStrictEqual(r.errores, []);
    });

    // ═══ E. Texto, nunca HTML ═══════════════════════════════════════════
    await t('E1. un texto con HTML en la lista se ve como texto (no se crea ningún elemento)', async () => {
      const malo = '<img src=x onerror="window.__xss=1">';
      const R = JSON.parse(JSON.stringify(REVISADO));
      R.titulo = malo; R.muestro[0].texto = malo; R.noMuestro[0].porque = malo; R.sinNovedad[0].detalle = malo; R.lunes = malo;
      const r = await ver(respuesta({ revisado: R, notaOrden: malo }), {
        revisar: async (p, x) => { await clic(p); x.abierta = await leer(p); x.xss = await p.page.evaluate(() => window.__xss); },
      });
      assert.strictEqual(r.xss, undefined);
      assert.strictEqual(r.abierta.imgs, 0, 'se creó un <img>');
      assert.strictEqual(r.abierta.boton, malo);
      assert.deepStrictEqual(r.abierta.notas, [malo]);
      assert.strictEqual(r.abierta.pie, malo);
      assert.deepStrictEqual(r.errores, []);
    });

    // ═══ F. En el celular ═════════════════════════════════════════════════
    await t('F1. en el celular (375 px): una columna en el orden de siempre, todo cabe y el botón mide 44 px', async () => {
      const r = await ver(respuesta(), {
        ancho: 375, alto: 812,
        revisar: async (p, x) => { await clic(p); x.abierta = await leer(p); await foto(p, 'celular'); },
      });
      const a = r.abierta;
      assert.ok(r.cerrada.altoBoton >= 44, `el botón mide ${r.cerrada.altoBoton}px`);
      // De arriba abajo, como se ve en la pantalla.
      const deArriba = [...a.grupos].sort((m, n) => m.y - n.y);
      assert.deepStrictEqual(deArriba.map((x) => x.nombre), ['Te muestro abajo', 'Encontré y no te muestro', 'Sin novedad', 'No pude revisar']);
      assert.ok(a.grupos.every((x) => x.x === a.grupos[0].x), 'no quedó en una columna');
      assert.strictEqual(new Set(a.grupos.map((x) => x.y)).size, 4, 'dos grupos encimados');
      assert.deepStrictEqual(a.fuera, [], 'algo se sale de la caja');
      assert.ok(a.ancho <= a.ventana, `la página se desliza de lado (${a.ancho} > ${a.ventana})`);
      assert.deepStrictEqual(r.errores, []);
    });

    // ═══ G. Sin la bandera y corridas de antes ══════════════════════════
    await t('G1. sin la bandera: la línea de siempre, sin botón ni lista', async () => {
      const r = await ver(respuesta({ conLista: false }));
      assert.match(r.cerrada.titulo, /3 de 14 cosas revisadas · primero lo que pide una decisión$/);
      assert.deepStrictEqual([r.cerrada.boton, r.cerrada.hay], [null, false]);
      assert.deepStrictEqual(r.errores, []);
    });

    await t('G2. con la bandera y una corrida de antes (sin lista): la línea con la nota corregida; con una tarjeta, sin nota', async () => {
      const r = await ver(respuesta({ revisado: null }));
      assert.match(r.cerrada.titulo, /3 de 14 cosas revisadas · de más a menos pesos en juego$/);
      assert.deepStrictEqual([r.cerrada.boton, r.cerrada.hay], [null, false]);
      const una = await ver(respuesta({ revisado: null, notaOrden: null, tarjetas: TARJETAS.slice(0, 1) }));
      assert.match(una.cerrada.titulo, /1 de 14 cosas revisadas$/);
      assert.deepStrictEqual([r.errores, una.errores], [[], []]);
    });

    await t('G3. «y N más» cuando no caben, y los grupos vacíos dicen «Nada»', async () => {
      const R = { ...REVISADO, noMuestro: REVISADO.noMuestro.slice(0, 2), noMuestroMas: 7, sinNovedad: [], muestro: [] };
      const r = await ver(respuesta({ revisado: R, tarjetas: [] }), {
        revisar: async (p, x) => { await clic(p); x.abierta = await leer(p); },
      });
      const g = Object.fromEntries(r.abierta.grupos.map((x) => [x.nombre, x]));
      assert.strictEqual(g['Encontré y no te muestro'].cuenta, '9');
      assert.deepStrictEqual(g['Encontré y no te muestro'].nada, ['y 7 más']);
      assert.deepStrictEqual(g['Te muestro abajo'].nada, ['Nada esta vez.']);
      assert.deepStrictEqual(g['Sin novedad'].nada, ['Nada.']);
      assert.deepStrictEqual(r.errores, []);
    });

    // ═══ H. Al ponerse al día ══════════════════════════════════════════
    await t('H1. al ponerse al día la pestaña (cada 5 minutos), la lista sigue como la dejaste', async () => {
      const r = await ver(respuesta(), {
        revisar: async (p, x) => {
          await clic(p);
          // Se marca el botón de antes: el repintado lo reemplaza, y solo un
          // botón SIN la marca prueba que la lista ya se volvió a pintar (si no,
          // se leería la pantalla vieja y la prueba pasaría por suerte).
          await p.page.evaluate(() => {
            document.querySelector('#reportes-asistente .asp-revise').dataset.viejo = '1';
            window.XaborAsistentePantalla.abrir(document.getElementById('reportes-asistente'));
          });
          await p.page.waitForFunction(() => {
            const b = document.querySelector('#reportes-asistente .asp-revise');
            return !!b && b.dataset.viejo !== '1';
          }, { timeout: 10000 });
          x.despues = await leer(p);
        },
      });
      assert.deepStrictEqual([r.despues.expandido, r.despues.abierta], ['true', true]);
      assert.deepStrictEqual(r.errores, []);
    });

    // ═══ S. Contra el servidor de verdad ═══════════════════════════════
    const HOY = fechaOperativaDe(new Date(), TZ);
    const ES_LUNES = new Date(`${HOY}T12:00:00Z`).getUTCDay() === 1;
    const cuantas = ES_LUNES ? 17 : 12;
    await P.correrSucursal({ negocio: { id: A, nombre: NOMBRE, tz: TZ }, modo: 'visible', hoy: HOY, ahora: new Date() });

    await t('S1. sin la bandera, el servidor manda lo de siempre y el panel pinta la línea de siempre', async () => {
      await cfg(RV.BANDERA_REVISADO, undefined);
      const r = await ver(null);
      assert.match(r.cerrada.titulo, /0 de 0 cosas revisadas · las de control van primero$/);
      assert.deepStrictEqual([r.cerrada.boton, r.cerrada.hay], [null, false]);
      assert.deepStrictEqual(r.errores, []);
    });

    await t('S2. con la bandera, el botón con lo que guardó la revisión (sin ventas: nada se pudo revisar, y dice por qué)', async () => {
      await cfg(RV.BANDERA_REVISADO, 'true');
      const r = await ver(null, { revisar: async (p, x) => { await clic(p); x.abierta = await leer(p); } });
      assert.strictEqual(r.cerrada.boton, `Revisé 0 de ${cuantas} cosas · sin avisos`);
      const g = Object.fromEntries(r.abierta.grupos.map((x) => [x.nombre, x]));
      assert.strictEqual(g['No pude revisar'].cuenta, String(cuantas));
      assert.ok(g['No pude revisar'].items.includes('Descuentos · no hubo ventas en la semana'), g['No pude revisar'].items.join(' | '));
      assert.ok(g['No pude revisar'].items.some((x) => /^Ventas fuera del horario · (no hubo ventas en la semana|la sucursal no tiene horario capturado)$/.test(x)));
      assert.strictEqual(r.abierta.pie === null, ES_LUNES);
      assert.deepStrictEqual(r.errores, []);
      await cfg(RV.BANDERA_REVISADO, undefined);
    });
  }
} finally {
  try { await navegador?.close(); } catch { /* ya cerrado */ }
  try { srv?.detener(); } catch { /* ya terminó */ }
  await limpiar().catch((e) => console.error('limpieza:', e.message));
}

console.log(`\n${pasadas} pasadas, ${fallidas} fallidas`);
if (fallidas) console.log(fallos.map((f) => ` - ${f}`).join('\n'));
await pool.end().catch(() => {});
process.exit(fallidas ? 1 : 0);
