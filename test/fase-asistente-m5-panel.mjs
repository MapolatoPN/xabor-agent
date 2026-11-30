// ASISTENTE DEL RESTAURANTE, Fase 5: «Pregúntale al asistente» en un
// navegador real (puppeteer) contra el servidor de prueba.
//
// Las respuestas se arman con las funciones del servidor (consultas.js) y
// ventas INVENTADAS; el navegador las recibe en lugar de las de la ruta. Una
// sucursal de prueba da la sesión y la pestaña, y se borra al final.
// Cubre:
//   A. la huella ?v= de asistente-pantalla.js y que no arma HTML con texto;
//   C. sin la bandera no hay caja (ni se piden las sugeridas); con ella, la
//      caja va debajo de las tarjetas y antes del pie, con sus sugeridas;
//      sin IA el campo está apagado y dice por qué;
//   D. una sugerida y una pregunta escrita (con Enter): lo que se manda, el
//      «Buscando…», la tarjeta de respuesta, «Ver los números», la gráfica de
//      horas, el foco y el consumo de la IA en el pie;
//   E. los errores (límite, sin red, sugerida vieja) y «no lo puedo contestar»;
//   X. un texto con HTML se ve como texto;
//   F. en el celular (375 px) todo cabe y los botones miden 44 px;
//   H. al ponerse al día la pestaña, lo que escribías sigue ahí, con el cursor;
//   S. contra el servidor de verdad: sin la bandera no hay caja; con ella, una
//      sugerida se contesta y queda anotada.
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
const P = await import('../src/asistenteRestaurante/proceso.js');
const AV = await import('../src/asistenteRestaurante/avisos.js');
const PA = await import('../src/asistenteRestaurante/pantalla.js');
const CO = await import('../src/asistenteRestaurante/consultas.js');
const PR = await import('../src/asistenteRestaurante/preguntas.js');

let pasadas = 0, fallidas = 0; const fallos = [];
async function t(nombre, fn) {
  if (process.env.CASOS && !new RegExp(process.env.CASOS).test(nombre)) return;
  try { await fn(); console.log(`  OK  ${nombre}`); pasadas++; }
  catch (e) { console.log(`FALLO ${nombre}: ${e.message}`); fallidas++; fallos.push(`${nombre}: ${e.message}`); }
}
const RUTA = '/api/admin/asistente-restaurante/pantalla';
const RUTA_PREG = '/api/admin/asistente-restaurante/preguntas';

// ═══ A. Los archivos ═══════════════════════════════════════════════════════
const HTML = readFileSync(raiz('panel/index.html'), 'utf8');
const JS = readFileSync(raiz('panel/asistente-pantalla.js'), 'utf8');
const huella = createHash('sha256').update(readFileSync(raiz('panel/asistente-pantalla.js'))).digest('hex').slice(0, 8);

await t('A1. la huella ?v= de asistente-pantalla.js; la caja no arma HTML con texto', () => {
  assert.ok(HTML.includes(`<script src="/asistente-pantalla.js?v=${huella}"></script>`), `la huella correcta es ${huella}`);
  assert.ok(!/innerHTML|insertAdjacentHTML|outerHTML|document\.write/.test(JS), 'asistente-pantalla.js arma HTML con texto');
  assert.match(JS, /function pintarPreguntas\(D\)/);
  assert.match(JS, /const RUTA_PREGUNTAS = '\/api\/admin\/asistente-restaurante\/preguntas';/);
  assert.match(JS, /const LARGO_PREGUNTA = 200;/);
  assert.strictEqual(PR.LARGO_PREGUNTA, 200, 'el tope del panel y el del servidor no coinciden');
});

await t('A2. ninguna función repetida en asistente-pantalla.js (la última pisaría a la otra sin avisar)', () => {
  // La gráfica de la respuesta se llamó pintarHoras y borraba la de «Cómo va el día».
  const nombres = [...JS.matchAll(/^\s*(?:async\s+)?function\s+(\w+)\s*\(/gm)].map((m) => m[1]);
  const repetidos = [...new Set(nombres.filter((n, i) => nombres.indexOf(n) !== i))];
  assert.deepStrictEqual(repetidos, [], `funciones con el mismo nombre en asistente-pantalla.js: ${repetidos.join(', ')}`);
});

// ═══ Lo inventado ══════════════════════════════════════════════════════════
const HOY = '2026-11-30';
const NEG = { id: '00000000-0000-4000-8000-0000000000ac', nombre: 'Prueba', tz: 'America/Matamoros' };
const SUC = 'Sucursal de prueba';
const fila = (id, tipo, encabezado) => ({
  id, tipo, impacto: 1000 - id, motivo: 'elegido', titulo: `${encabezado}.`, opinion: null, encabezado,
  contenido: { sugerencia: 'Revisa el detalle con el equipo.', detalle: {}, revisar: null, pantalla: { encabezado } },
});
const TARJETAS = [PA.tarjetaDe(fila(11, 'categoria_baja', 'La categoría Uno vende menos'))];
const COMO_VA = PA.armarComoVa({ negocio: NEG, ventas: [], hoy: HOY, horaCorte: '10:20', umbralGrande: 900 });
const pantallaCon = ({ preguntas = true, ia = { encendida: true, topeUsd: 5, gastoMesUsd: 0.4, alTope: false } } = {}) => JSON.stringify({
  activo: true, sucursal: SUC, comoVa: COMO_VA,
  revision: { fecha: HOY, esHoy: true, hora: '07:05', candidatos: 9, elegidos: 1 }, orden: 'control',
  ...(preguntas ? { preguntas: true } : {}), tarjetas: TARJETAS, ia,
});
const SUGERIDAS = [
  { id: 'bajo:2026-11-24', texto: '¿Por qué bajó la venta el martes?' }, { id: 'menos_vendidos', texto: '¿Qué platillos se venden menos?' },
  { id: 'horas', texto: '¿Qué horas necesitan más personal?' }, { id: 'dia_semana', texto: '¿Qué día de la semana vendo más?' },
];
const IA_LIBRE = { encendida: true, topeUsd: 5, gastoMesUsd: 0.4, alTope: false };
const vista = ({ libre = true, ia = IA_LIBRE, sugeridas = SUGERIDAS } = {}) => ({ activo: true, sugeridas, ia, libre, limite: 30 });

const v = (fecha, hora, neta, extra = {}) => ({ clase: 'venta', fecha, hora, neta, canal_etiqueta: 'Mostrador', ...extra });
const W = { canal_etiqueta: 'WhatsApp' };
const R24 = CO.resolverPeriodo({ periodo: 'fecha', fecha: '2026-11-24' }, { hoy: HOY, hora: '13:30' });
const COMPARAR = CO.compararDia([
  v('2026-11-24', '13:10', 300, W), v('2026-11-24', '13:40', 200, W), v('2026-11-24', '19:00', 500),
  v('2026-11-17', '13:10', 600, W), v('2026-11-17', '14:20', 600, W), v('2026-11-17', '19:00', 500),
], R24);
const R28 = CO.resolverPeriodo({ periodo: 'ultimos_28' }, { hoy: HOY, hora: '13:30' });
const HORAS = CO.porHora([v('2026-11-10', '13:05', 100), v('2026-11-10', '13:50', 100), v('2026-11-10', '14:10', 200), v('2026-11-10', '19:00', 100),
  v('2026-11-11', '13:20', 150), v('2026-11-11', '13:25', 150), v('2026-11-11', '19:30', 100)], R28);
const contestada = (a, pregunta, { ia = { ...IA_LIBRE, gastoMesUsd: 0.42 }, libre = true, ...extra } = {}) => ({
  respuesta: {
    pregunta, resultado: a.sinDatos ? 'sin_datos' : 'ok', consulta: a.consulta, principal: a.principal, cifra: a.cifra,
    frase: a.frase, numeros: a.numeros, nota: a.nota || null, grafica: a.grafica || null,
    calcule: `Calculé: ${a.calcule} Solo ${SUC}.`, conIA: false, ...extra,
  },
  ia, libre, limite: 30,
});

// ═══ En un navegador real ══════════════════════════════════════════════════
const ZONAS = ['Pacific/Honolulu', 'America/Los_Angeles', 'America/Matamoros', 'America/Sao_Paulo', 'Atlantic/Azores', 'Europe/Madrid',
  'Europe/Moscow', 'Asia/Dubai', 'Asia/Kolkata', 'Asia/Bangkok', 'Asia/Tokyo', 'Australia/Sydney', 'Pacific/Auckland'];
const TZ = ZONAS.find((z) => [0, 20, 40].every((m) => { const h = P.horaLocal(new Date(Date.now() + m * 60000), z); return h < 5 || (h >= 14 && h <= 21); }));
if (!TZ) { console.error('ninguna zona fuera de las 5 a las 13'); process.exit(2); }

const TAG = 'AV' + (Date.now() % 1e8).toString(36).toUpperCase();
const q = (sql, params) => pool.query(sql, params);
const uno = async (sql, params) => (await q(sql, params)).rows[0];
async function limpiar() {
  const { rows } = await q(`SELECT id FROM negocios WHERE slug LIKE '%-asis-m5p-_'`);
  for (const { id } of rows) {
    const del = (sql) => q(sql, [id]).catch(() => {});
    await del('DELETE FROM asistente_restaurante_preguntas WHERE negocio_id = $1');
    await del('DELETE FROM asistente_restaurante_gasto_ia WHERE negocio_id = $1');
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
  // La 172 (la plantilla de pruebas no la trae).
  {
    const r = spawnSync(process.execPath, ['scripts/predeploy-172-asistente-preguntas.mjs'], { cwd: raiz('.'), env: process.env, encoding: 'utf8' });
    assert.strictEqual(r.status, 0, `${r.stdout}${r.stderr}`);
  }
  await limpiar();
  const NOMBRE = `${TAG} Sucursal`;
  const A = (await uno('INSERT INTO negocios (nombre, slug, bot_whatsapp_activo) VALUES ($1, $2, true) RETURNING id', [NOMBRE, `${TAG.toLowerCase()}-asis-m5p-a`])).id;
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
    srv = await arrancarServidor({ PORT: process.env.TEST_PORT_ASISTENTE_M5_PANEL || '4775' }, { timeoutMs: 40000, omitir: ['XABOR_ASISTENTE_RESUMEN_WA'] });
    const BASE = srv.base;
    navegador = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox', '--disable-dev-shm-usage'] });

    // `falso`: { pantalla, vista, post(cuerpo, n) → { status, body, demora, abortar } }. null: el servidor de verdad.
    async function abrirPanel({ ancho = 1280, alto = 900, falso = null } = {}) {
      const ctxN = await navegador.createBrowserContext();
      await ctxN.setCookie({ name: 'xabor_sesion', value: SES, url: BASE, httpOnly: true, sameSite: 'Lax' });
      const page = await ctxN.newPage();
      await page.setViewport({ width: ancho, height: alto });
      const p = { page, errores: [], enviados: [], vistas: 0, cerrar: () => ctxN.close() };
      page.on('pageerror', (e) => p.errores.push(e.message));
      page.on('dialog', (d) => d.dismiss().catch(() => {}));
      if (falso) {
        await page.setRequestInterception(true);
        page.on('request', (req) => {
          const url = new URL(req.url());
          const json = (status, body, demora = 0) => setTimeout(() => req.respond({ status, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => {}), demora);
          if (url.pathname === RUTA && !url.search && req.method() === 'GET') return void req.respond({ status: 200, contentType: 'application/json', body: falso.pantalla });
          if (url.pathname === RUTA_PREG && req.method() === 'GET') { p.vistas++; return void json(200, typeof falso.vista === 'function' ? falso.vista(p.vistas) : falso.vista); }
          if (url.pathname === RUTA_PREG && req.method() === 'POST') {
            const cuerpo = JSON.parse(req.postData() || 'null');
            p.enviados.push(cuerpo);
            const r = falso.post ? falso.post(cuerpo, p.enviados.length) : { status: 500, body: {} };
            if (r.abortar) return void req.abort('failed');
            return void json(r.status || 200, r.body, r.demora || 0);
          }
          req.continue();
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
      const raizN = cont.querySelector('.asp');
      const caja = cont.querySelector('.asp-preg');
      const campo = document.getElementById('asp-preg-campo');
      const env = caja?.querySelector('.asp-preguntar');
      const resp = document.getElementById('asp-respuesta');
      const hijos = raizN ? [...raizN.children] : [];
      const idx = (e) => (e ? hijos.indexOf(e) : -1);
      const ver = resp?.querySelector('.asp-ver');
      const cajaR = caja?.getBoundingClientRect();
      return {
        hay: !!caja,
        titulo: caja?.querySelector('h2')?.textContent ?? null,
        nota: caja?.querySelector('.asp-preg-cab .asp-nota')?.textContent ?? null,
        campo: campo ? { apagado: campo.disabled, valor: campo.value, max: campo.maxLength, placeholder: campo.placeholder,
          etiqueta: document.querySelector('label[for="asp-preg-campo"]')?.textContent ?? null, alto: campo.getBoundingClientRect().height } : null,
        boton: env ? { texto: env.textContent, apagado: env.disabled, alto: env.getBoundingClientRect().height } : null,
        sugeridas: caja ? [...caja.querySelectorAll('.asp-sug button')].map((b) => ({ texto: b.textContent, id: b.dataset.sugerida, alto: b.getBoundingClientRect().height, apagado: b.disabled })) : [],
        tope: caja?.querySelector('.asp-tope')?.textContent ?? null,
        error: caja?.querySelector('.asp-error')?.textContent ?? null,
        errorRol: caja?.querySelector('.asp-error')?.getAttribute('role') ?? null,
        pensando: cont.querySelector('.asp-pensando')?.textContent ?? null,
        respuesta: resp ? {
          pregunto: resp.querySelector('.asp-pregunto')?.textContent ?? null,
          etiqueta: resp.querySelector('.asp-etiqueta')?.textContent ?? null,
          principal: resp.querySelector('h3')?.textContent ?? null,
          cifra: resp.querySelector('.asp-cifra b')?.textContent ?? null,
          tono: resp.querySelector('.asp-cifra b')?.className ?? null,
          cifraNota: resp.querySelector('.asp-cifra span')?.textContent ?? null,
          frase: resp.querySelector('.asp-frase')?.textContent ?? null,
          notas: [...resp.querySelectorAll(':scope > .asp-nota')].map((e) => e.textContent),
          calcule: resp.querySelector('.asp-calcule')?.textContent ?? null,
          ver: ver ? { texto: ver.textContent, expandido: ver.getAttribute('aria-expanded'), controla: ver.getAttribute('aria-controls') } : null,
          numeros: [...resp.querySelectorAll('.asp-numeros > div')].map((d) => [...d.children].map((c) => c.textContent)),
          grupo: [...resp.classList].find((c) => c.startsWith('asp-g-')) || null,
          barras: [...resp.querySelectorAll('.asp-hgraf > div')].map((d) => ({ hora: d.querySelector('span').textContent, top: d.querySelector('i').classList.contains('top'), alto: Math.round(d.querySelector('i').getBoundingClientRect().height) })),
          grafica: resp.querySelector('.asp-hgraf')?.getAttribute('aria-label') ?? null,
          iaNota: [...resp.querySelectorAll('.asp-detalle .asp-nota')].map((e) => e.textContent),
        } : null,
        orden: {
          caja: idx(caja), respuesta: idx(resp), pensando: idx(cont.querySelector('.asp-pensando')), pie: idx(raizN?.querySelector(':scope > .asp-pie')),
          ultimaTarjeta: Math.max(-1, ...[...(raizN?.querySelectorAll(':scope > .asp-tarjeta:not(.asp-respuesta)') || [])].map(idx)),
        },
        pie: raizN?.querySelector(':scope > .asp-pie')?.textContent ?? null,
        foco: document.activeElement?.id || null,
        ancho: document.documentElement.scrollWidth, ventana: window.innerWidth,
        fuera: caja ? [...caja.querySelectorAll('*')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && (r.left < cajaR.left - 1 || r.right > cajaR.right + 1); })
          .map((e) => `${e.tagName}:${e.textContent.slice(0, 30)}`) : [],
        imgs: cont.querySelectorAll('img').length,
      };
    });
    async function ver(falso, opciones = {}) {
      const p = await abrirPanel({ ...opciones, falso });
      try {
        if (opciones.esperarCaja !== false) await p.page.waitForSelector('#reportes-asistente .asp-preg', { timeout: 10000 });
        if (opciones.esperarSugeridas) await p.page.waitForSelector('#reportes-asistente .asp-sug button', { timeout: 10000 });
        const r = { antes: await leer(p) };
        if (opciones.revisar) await opciones.revisar(p, r);
        r.errores = p.errores; r.enviados = p.enviados; r.vistas = p.vistas;
        return r;
      } finally { await p.cerrar(); }
    }
    const foto = async (p, nombre) => {
      if (!process.env.CAPTURA_M5) return;
      await p.page.$eval('#reportes-asistente .asp-preg', (e) => e.scrollIntoView());
      await p.page.screenshot({ path: `${process.env.CAPTURA_M5}-${nombre}.png`, fullPage: false }).catch(() => {});
    };
    const sugerida = (p, id) => p.page.$eval(`#reportes-asistente .asp-sug button[data-sugerida="${id}"]`, (e) => e.click());
    const esperarRespuesta = (p) => p.page.waitForSelector('#asp-respuesta', { timeout: 10000 });

    // ═══ C. La caja ════════════════════════════════════════════════════════
    await t('C1. sin la bandera no hay caja y no se piden las sugeridas', async () => {
      const r = await ver({ pantalla: pantallaCon({ preguntas: false }), vista: vista() }, {
        esperarCaja: false,
        revisar: async (p, x) => { await new Promise((res) => setTimeout(res, 800)); x.despues = await leer(p); },
      });
      assert.strictEqual(r.despues.hay, false);
      assert.strictEqual(r.vistas, 0, 'pidió las sugeridas sin la bandera');
      assert.deepStrictEqual(r.errores, []);
    });

    await t('C2. con la bandera: debajo de las tarjetas y antes del pie, con sus 4 sugeridas; sin IA el campo está apagado y dice por qué', async () => {
      const r = await ver({ pantalla: pantallaCon({ ia: { encendida: false, topeUsd: 10, gastoMesUsd: 0, alTope: false } }),
        vista: vista({ libre: false, ia: { encendida: false, topeUsd: 10, gastoMesUsd: 0, alTope: false } }) }, { esperarSugeridas: true });
      const c = r.antes;
      assert.strictEqual(c.titulo, 'Pregúntale al asistente');
      assert.strictEqual(c.nota, 'Contesto con las ventas de esta sucursal; hasta 30 preguntas al día.');
      assert.ok(c.orden.caja > c.orden.ultimaTarjeta && c.orden.ultimaTarjeta >= 0, `la caja no va debajo de las tarjetas: ${JSON.stringify(c.orden)}`);
      assert.ok(c.orden.caja < c.orden.pie, 'la caja va después del pie');
      assert.deepStrictEqual(c.sugeridas.map((s) => s.texto), SUGERIDAS.map((s) => s.texto));
      assert.deepStrictEqual(c.sugeridas.map((s) => s.id), SUGERIDAS.map((s) => s.id));
      assert.deepStrictEqual([c.campo.apagado, c.boton.apagado], [true, true]);
      assert.strictEqual(c.campo.etiqueta, 'Tu pregunta');
      assert.strictEqual(c.campo.max, 200);
      assert.strictEqual(c.campo.placeholder, 'Usa una de las preguntas sugeridas');
      assert.match(c.tope, /necesita «Redactar con IA» \(Configuración › Asistente\)\. Las sugeridas funcionan sin ella, sin costo\.$/);
      assert.ok(c.sugeridas.every((s) => !s.apagado), 'las sugeridas se apagaron sin IA');
      assert.deepStrictEqual(r.errores, []);
    });

    await t('C3. con la IA en su tope: el campo apagado y lo dice; las sugeridas siguen', async () => {
      const ia = { encendida: true, topeUsd: 5, gastoMesUsd: 4.99, alTope: false };
      const r = await ver({ pantalla: pantallaCon({ ia }), vista: vista({ libre: false, ia }) }, { esperarSugeridas: true });
      assert.strictEqual(r.antes.campo.apagado, true);
      assert.match(r.antes.tope, /ya no alcanza el tope de este mes \(US\$5\)\. Las sugeridas siguen funcionando, con el texto de Xabor y sin costo\.$/);
      assert.ok(r.antes.sugeridas.every((s) => !s.apagado));
    });

    // ═══ D. Preguntar ══════════════════════════════════════════════════════
    await t('D1. una sugerida: manda solo su id; la respuesta con su dato, cifra, frase y nota; «Ver los números»; el foco y el consumo', async () => {
      const r = await ver({ pantalla: pantallaCon(), vista: vista(), post: () => ({ body: contestada(COMPARAR, SUGERIDAS[0].texto) }) }, {
        esperarSugeridas: true,
        revisar: async (p, x) => {
          await sugerida(p, 'bajo:2026-11-24'); await esperarRespuesta(p);
          x.cerrada = await leer(p);
          await p.page.$eval('#asp-respuesta .asp-ver', (e) => e.click());
          x.abierta = await leer(p);
          await foto(p, 'escritorio');
          await p.page.$eval('#asp-respuesta .asp-ver', (e) => e.click());
          x.otraVez = await leer(p);
        },
      });
      assert.deepStrictEqual(r.enviados, [{ sugerida: 'bajo:2026-11-24' }]);
      const R = r.cerrada.respuesta;
      assert.strictEqual(R.pregunto, 'Preguntaste: «¿Por qué bajó la venta el martes?»');
      assert.strictEqual(R.etiqueta, 'Respuesta');
      assert.strictEqual(R.principal, 'El martes 24 vendiste $1,000: $700 menos que el martes 17');
      assert.deepStrictEqual([R.cifra, R.tono, R.cifraNota], ['−41.2 %', 'baja', 'contra el martes 17']);
      assert.strictEqual(R.frase, COMPARAR.frase);
      assert.deepStrictEqual(R.notas, ['Digo dónde estuvo la diferencia, no por qué: eso no viene en las ventas.']);
      assert.strictEqual(R.calcule, `Calculé: ${COMPARAR.calcule} Solo ${SUC}.`);
      assert.deepStrictEqual(R.ver, { texto: 'Ver los números', expandido: 'false', controla: 'asp-resp-det' });
      assert.deepStrictEqual(R.numeros, [], 'los números nacen abiertos');
      assert.strictEqual(R.grupo, 'asp-g-ventas');
      assert.strictEqual(r.cerrada.foco, 'asp-resp-tit', 'el foco no pasó a la respuesta');
      assert.ok(r.cerrada.orden.respuesta === r.cerrada.orden.caja + 1, 'la respuesta no va debajo de la caja');
      assert.match(r.cerrada.pie, /IA este mes: US\$0\.42 de US\$5\./, 'el consumo no se puso al día');
      const N = r.abierta.respuesta;
      assert.strictEqual(N.ver.expandido, 'true');
      assert.deepStrictEqual(N.numeros.slice(0, 3), [['Venta del martes 24', '$1,000'], ['Venta del martes 17', '$1,700'], ['Tickets', '3', 'antes 3']]);
      assert.strictEqual(N.numeros.length, COMPARAR.numeros.length);
      assert.deepStrictEqual(N.iaNota, [], 'dice «redactó la IA» sin IA');
      assert.deepStrictEqual([r.otraVez.respuesta.ver.expandido, r.otraVez.respuesta.numeros], ['false', []]);
      assert.deepStrictEqual(r.errores, []);
    });

    await t('D2. una pregunta escrita con Enter: manda el texto, «Pensando…» mientras tanto, y el campo queda vacío', async () => {
      const texto = '¿Cuánto vendí ayer?';
      const r = await ver({ pantalla: pantallaCon(), vista: vista(),
        post: () => ({ body: contestada(COMPARAR, texto, { conIA: true }), demora: 1200 }) }, {
        esperarSugeridas: true,
        revisar: async (p, x) => {
          await p.page.focus('#asp-preg-campo');
          await p.page.keyboard.type(`  ${texto}  `);
          await p.page.keyboard.press('Enter');
          await p.page.waitForSelector('#reportes-asistente .asp-pensando', { timeout: 5000 });
          x.pensando = await leer(p);
          await esperarRespuesta(p);
          await p.page.$eval('#asp-respuesta .asp-ver', (e) => e.click());
          x.lista = await leer(p);
        },
      });
      assert.deepStrictEqual(r.enviados, [{ pregunta: texto }]);
      const w = r.pensando;
      assert.strictEqual(w.pensando, `Buscando en las ventas: «${texto}»…`);
      assert.deepStrictEqual([w.boton.texto, w.boton.apagado, w.campo.apagado], ['Pensando…', true, true]);
      assert.ok(w.sugeridas.every((s) => s.apagado), 'las sugeridas siguen activas mientras piensa');
      assert.strictEqual(w.respuesta, null);
      assert.strictEqual(r.lista.campo.valor, '', 'el campo no se vació');
      assert.strictEqual(r.lista.campo.apagado, false);
      assert.deepStrictEqual(r.lista.respuesta.iaNota, ['El texto lo redactó la IA; los números son los de Xabor.']);
      assert.deepStrictEqual(r.errores, []);
    });

    await t('D3. vacío no se manda; «¿Qué horas…?» con su gráfica: las 3 más altas en color y la etiqueta para lectores', async () => {
      const r = await ver({ pantalla: pantallaCon(), vista: vista(), post: () => ({ body: contestada(HORAS, SUGERIDAS[2].texto) }) }, {
        esperarSugeridas: true,
        revisar: async (p, x) => {
          await p.page.$eval('#reportes-asistente .asp-preguntar', (e) => e.click());
          x.vacio = await leer(p);
          await sugerida(p, 'horas'); await esperarRespuesta(p);
          x.horas = await leer(p);
        },
      });
      assert.strictEqual(r.vacio.error, 'Escribe tu pregunta primero.');
      assert.deepStrictEqual(r.enviados, [{ sugerida: 'horas' }], 'mandó una pregunta vacía');
      const H = r.horas.respuesta;
      assert.deepStrictEqual(H.barras.map((b) => `${b.hora}${b.top ? '*' : ''}`), ['13*', '14*', '15', '16', '17', '18', '19*']);
      const alto = Object.fromEntries(H.barras.map((b) => [b.hora, b.alto]));
      assert.ok(alto['13'] > alto['19'] && alto['19'] > alto['14'] && alto['14'] > alto['15'], JSON.stringify(alto));
      assert.strictEqual(H.grafica, 'Pedidos por hora, promedio por día: 13:00, 2; 14:00, 0.5; 15:00, 0; 16:00, 0; 17:00, 0; 18:00, 0; 19:00, 1');
      assert.deepStrictEqual(H.notas, ['Cuento pedidos, no turnos: no cruzo con los horarios del personal.']);
      assert.strictEqual(r.horas.error, null, 'el aviso de «vacío» siguió después de preguntar');
      assert.deepStrictEqual(r.errores, []);
    });

    // ═══ E. Errores ════════════════════════════════════════════════════════
    await t('E1. el límite del día, sin red y una sugerida vieja: lo dice en la caja; la vieja vuelve a pedir las sugeridas', async () => {
      const LIMITE = { error: 'Ya van 30 preguntas hoy en esta sucursal. Mañana puedes seguir preguntando.', codigo: 'LIMITE' };
      const r = await ver({
        pantalla: pantallaCon(), vista: vista(),
        post: (c, n) => (n === 1 ? { status: 429, body: LIMITE } : n === 2 ? { abortar: true }
          : { status: 400, body: { error: 'Esa sugerida ya no está; vuelve a abrir la pestaña.', codigo: 'SUGERIDA_INVALIDA' } }),
      }, {
        esperarSugeridas: true,
        revisar: async (p, x) => {
          const esperarError = (t0) => p.page.waitForFunction((anterior) => {
            const e = document.querySelector('#reportes-asistente .asp-error');
            return e && e.textContent !== anterior && !document.querySelector('.asp-pensando');
          }, { timeout: 8000 }, t0);
          await sugerida(p, 'horas'); await esperarError(null); x.limite = await leer(p);
          await sugerida(p, 'horas'); await esperarError(x.limite.error); x.sinRed = await leer(p);
          await sugerida(p, 'bajo:2026-11-24'); await esperarError(x.sinRed.error);
          await new Promise((res) => setTimeout(res, 500));
          x.vieja = await leer(p);
        },
      });
      assert.deepStrictEqual([r.limite.error, r.limite.errorRol], [LIMITE.error, 'alert']);
      assert.strictEqual(r.sinRed.error, 'Sin conexión con el servidor. Intenta de nuevo.');
      assert.strictEqual(r.vieja.error, 'Esa sugerida ya no está; vuelve a abrir la pestaña.');
      assert.strictEqual(r.vistas, 2, 'la sugerida vieja no volvió a pedir las sugeridas');
      assert.strictEqual(r.vieja.respuesta, null);
      assert.ok(r.vieja.sugeridas.every((s) => !s.apagado), 'quedó «pensando»');
      assert.deepStrictEqual(r.errores, []);
    });

    await t('E2. «no lo puedo contestar»: sin cifra ni números, en el color de control', async () => {
      const no = PR.respuestaNoSePuede('otro_tema', { sucursal: SUC });
      const r = await ver({ pantalla: pantallaCon(), vista: vista(),
        post: () => ({ body: { respuesta: { pregunta: '¿Cuánto gasté en gas?', resultado: 'no_se_puede', conIA: false, ...no }, ia: IA_LIBRE, libre: true, limite: 30 } }) }, {
        esperarSugeridas: true,
        revisar: async (p, x) => {
          await p.page.focus('#asp-preg-campo'); await p.page.keyboard.type('¿Cuánto gasté en gas?'); await p.page.keyboard.press('Enter');
          await esperarRespuesta(p); x.no = await leer(p);
        },
      });
      const R = r.no.respuesta;
      assert.deepStrictEqual([R.etiqueta, R.principal, R.cifra, R.ver, R.grupo], ['No lo puedo contestar', 'Eso no está en las ventas de Xabor', null, null, 'asp-g-control']);
      assert.strictEqual(R.frase, no.frase);
      assert.deepStrictEqual(r.errores, []);
    });

    // ═══ X. Texto, nunca HTML ══════════════════════════════════════════════
    await t('X1. un texto con HTML en las sugeridas o en la respuesta se ve como texto', async () => {
      const malo = '<img src=x onerror="window.__xss=1">';
      const a = { ...COMPARAR, principal: malo, frase: malo, nota: malo, cifra: { valor: malo, nota: malo, tono: '"><img src=x>' },
        numeros: [{ e: malo, v: malo, a: malo }], calcule: malo };
      const r = await ver({ pantalla: pantallaCon(), vista: vista({ sugeridas: [{ id: '"><img src=x>', texto: malo }] }),
        post: () => ({ body: contestada(a, malo) }) }, {
        esperarSugeridas: true,
        revisar: async (p, x) => {
          await p.page.$eval('#reportes-asistente .asp-sug button', (e) => e.click());
          await esperarRespuesta(p);
          await p.page.$eval('#asp-respuesta .asp-ver', (e) => e.click());
          x.r = await leer(p);
          x.xss = await p.page.evaluate(() => window.__xss);
        },
      });
      assert.strictEqual(r.xss, undefined);
      assert.strictEqual(r.r.imgs, 0, 'se creó un <img>');
      assert.strictEqual(r.r.sugeridas[0].texto, malo);
      assert.deepStrictEqual(r.enviados, [{ sugerida: '"><img src=x>' }]);
      const R = r.r.respuesta;
      assert.deepStrictEqual([R.principal, R.frase, R.cifra, R.tono, R.pregunto], [malo, malo, malo, '', `Preguntaste: «${malo}»`]);
      assert.deepStrictEqual(R.numeros, [[malo, malo, malo]]);
      assert.deepStrictEqual(r.errores, []);
    });

    // ═══ F. En el celular ══════════════════════════════════════════════════
    await t('F1. en el celular (375 px): todo cabe, la página no se desliza de lado y los botones miden 44 px', async () => {
      const r = await ver({ pantalla: pantallaCon(), vista: vista(), post: () => ({ body: contestada(HORAS, SUGERIDAS[2].texto) }) }, {
        ancho: 375, alto: 812, esperarSugeridas: true,
        revisar: async (p, x) => { await sugerida(p, 'horas'); await esperarRespuesta(p); await p.page.$eval('#asp-respuesta .asp-ver', (e) => e.click()); x.r = await leer(p); await foto(p, 'celular'); },
      });
      const c = r.antes;
      assert.ok(c.campo.alto >= 44 && c.boton.alto >= 44, `campo ${c.campo.alto}px, botón ${c.boton.alto}px`);
      assert.ok(c.sugeridas.every((s) => s.alto >= 44), c.sugeridas.map((s) => s.alto).join(','));
      assert.deepStrictEqual(c.fuera, [], 'algo se sale de la caja');
      assert.ok(c.ancho <= c.ventana, `la página se desliza de lado (${c.ancho} > ${c.ventana})`);
      assert.ok(r.r.ancho <= r.r.ventana, `con la respuesta, la página se desliza de lado (${r.r.ancho} > ${r.r.ventana})`);
      assert.deepStrictEqual(r.errores, []);
    });

    // ═══ H. Al ponerse al día ══════════════════════════════════════════════
    await t('H1. al ponerse al día la pestaña (cada 5 minutos), lo que escribías sigue ahí y con el cursor', async () => {
      const r = await ver({ pantalla: pantallaCon(), vista: vista() }, {
        esperarSugeridas: true,
        revisar: async (p, x) => {
          await p.page.focus('#asp-preg-campo');
          await p.page.keyboard.type('¿Qué vendí más el');
          await p.page.evaluate(() => {
            document.querySelector('#reportes-asistente .asp-preg').dataset.viejo = '1';
            window.XaborAsistentePantalla.abrir(document.getElementById('reportes-asistente'));
          });
          await p.page.waitForFunction(() => {
            const c = document.querySelector('#reportes-asistente .asp-preg');
            return !!c && c.dataset.viejo !== '1';
          }, { timeout: 10000 });
          x.despues = await leer(p);
          await p.page.keyboard.type(' sábado?');
          x.siguio = await leer(p);
        },
      });
      assert.strictEqual(r.despues.campo.valor, '¿Qué vendí más el');
      assert.strictEqual(r.despues.foco, 'asp-preg-campo', 'el cursor se perdió al repintar');
      assert.strictEqual(r.siguio.campo.valor, '¿Qué vendí más el sábado?');
      assert.strictEqual(r.vistas, 1, 'las sugeridas se pidieron otra vez a los 5 minutos');
      assert.deepStrictEqual(r.errores, []);
    });

    // ═══ S. Contra el servidor de verdad ═══════════════════════════════════
    await t('S1. sin la bandera, el servidor no manda la caja', async () => {
      await cfg(PR.BANDERA_PREGUNTAS, undefined);
      const p = await abrirPanel();
      try {
        await new Promise((res) => setTimeout(res, 800));
        assert.strictEqual((await leer(p)).hay, false);
        assert.deepStrictEqual(p.errores, []);
      } finally { await p.cerrar(); }
    });

    await t('S2. con la bandera: las sugeridas de verdad; una se contesta (sin ventas, lo dice) y queda anotada', async () => {
      await cfg(PR.BANDERA_PREGUNTAS, 'true');
      const p = await abrirPanel();
      try {
        await p.page.waitForSelector('#reportes-asistente .asp-sug button', { timeout: 15000 });
        const a = await leer(p);
        assert.deepStrictEqual(a.sugeridas.map((s) => s.id), ['semana_pasada', 'menos_vendidos', 'horas', 'dia_semana']);
        assert.strictEqual(a.campo.apagado, true, 'sin IA el campo está encendido');
        await sugerida(p, 'horas'); await esperarRespuesta(p);
        const R = (await leer(p)).respuesta;
        assert.deepStrictEqual([R.etiqueta, R.principal], ['Sin ventas', 'No hubo ventas las últimas 4 semanas']);
        assert.match(R.calcule, new RegExp(`Solo ${NOMBRE}\\.$`));
        const filas = (await q('SELECT origen, consulta, resultado FROM asistente_restaurante_preguntas WHERE negocio_id = $1', [A])).rows;
        assert.deepStrictEqual(filas, [{ origen: 'sugerida', consulta: 'por_hora', resultado: 'sin_datos' }]);
        assert.deepStrictEqual(p.errores, []);
      } finally { await p.cerrar(); await cfg(PR.BANDERA_PREGUNTAS, undefined); }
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
