// ASISTENTE DEL RESTAURANTE, Mejora 3: el encabezado a cualquier hora en un
// navegador real (puppeteer) contra el servidor de prueba.
//
// Las cifras de cada momento se arman con las funciones del servidor
// (pantalla.armarComoVa + encabezado.armarEncabezado) y ventas INVENTADAS; el
// navegador las recibe en lugar de la respuesta de la ruta, así se ven los
// cuatro momentos sin esperar a la hora. Una sucursal real de prueba da la
// sesión y la pestaña, y se borra al final.
// Cubre:
//   A. la huella ?v= de asistente-pantalla.js y que no arma HTML con texto;
//   B. antes de abrir: el cierre de ayer y lo esperado, sin «$0» como cifra
//      principal; sin días suficientes, el aviso; el último día con ventas;
//   C. con ventas en curso: el encabezado de siempre, idéntico;
//   D. después del cierre: el resumen del día; un día que no abre;
//   E. un texto con HTML se ve como texto;
//   F. en el celular (375 px) todo cabe y la página no se desliza de lado;
//   G. contra el servidor de verdad: sin la bandera, el de siempre; con ella,
//      el momento que toque.
import assert from 'assert';
import { readFileSync } from 'fs';
import { createHash } from 'crypto';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const raiz = (r) => join(__dirname, '..', r);

if (!process.env.DATABASE_URL) { console.error('Falta DATABASE_URL'); process.exit(2); }
if (/railway|rlwy/i.test(process.env.DATABASE_URL)) { console.error('Esta suite no corre contra Railway'); process.exit(2); }

const { pool, actualizarConfiguracion } = await import('../src/services/database.js');
const R = await import('../src/asistenteRestaurante/reglas.js');
const P = await import('../src/asistenteRestaurante/proceso.js');
const AV = await import('../src/asistenteRestaurante/avisos.js');
const PA = await import('../src/asistenteRestaurante/pantalla.js');
const EN = await import('../src/asistenteRestaurante/encabezado.js');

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

await t('A1. la huella ?v= de asistente-pantalla.js; los momentos nuevos no arman HTML con texto', () => {
  assert.ok(HTML.includes(`<script src="/asistente-pantalla.js?v=${huella}"></script>`), `la huella correcta es ${huella}`);
  assert.ok(!/innerHTML|insertAdjacentHTML|outerHTML|document\.write/.test(JS), 'asistente-pantalla.js arma HTML con texto');
  assert.match(JS, /function pintarMomento\(c\)/);
  assert.match(JS, /c\.version === 2/);
});

// ═══ Las cifras de cada momento (ventas inventadas, día fijo) ══════════════
const DIA = '2026-11-28'; // sábado
const NEG = { id: '00000000-0000-4000-8000-0000000000aa', nombre: 'Prueba', tz: 'America/Matamoros' };
const UMBRAL = 900;
const v = (fecha, hora, neta) => ({ clase: 'venta', fecha, hora, neta, canal: 'mostrador' });
const SEMANA = (dom = true) => ({
  horarios: Object.fromEntries(['lunes', 'martes', 'miercoles', 'jueves', 'viernes'].map((d) => [d, { abierto: true, apertura: '07:30', cierre: '15:00' }])
    .concat([['sabado', { abierto: true, apertura: '07:30', cierre: '14:30' }], ['domingo', { abierto: dom, apertura: '07:30', cierre: '14:00' }]])),
  cierres_especiales: [],
});
const HISTORIA = [
  v('2026-11-21', '08:00', 100), v('2026-11-21', '10:10', 400), v('2026-11-21', '11:30', 500),
  v('2026-11-14', '10:00', 600), v('2026-11-14', '11:00', 600), v('2026-11-14', '13:59', 200),
  v('2026-11-07', '09:00', 200), v('2026-11-07', '10:30', 300), v('2026-11-07', '11:45', 300),
  v('2026-10-31', '10:05', 300), v('2026-10-31', '11:05', 300), v('2026-10-31', '12:00', 200),
  v('2026-11-27', '08:00', 200), v('2026-11-27', '09:30', 300), v('2026-11-27', '14:00', 1000),
  v('2026-11-20', '08:30', 400),
];
const HOY_VENTAS = [v(DIA, '10:00', 500), v(DIA, '11:00', 700), v(DIA, '14:20', 300)];
const ocho = (hoyVentas) => [...HISTORIA, ...hoyVentas].filter((x) => x.fecha >= R.sumarDias(DIA, -7) && x.fecha <= DIA);
function encabezado({ horaCorte, hoyVentas = [], reglas = SEMANA(), historia = HISTORIA }) {
  const ventas = ocho(hoyVentas);
  const base = PA.armarComoVa({ negocio: NEG, ventas, hoy: DIA, horaCorte, umbralGrande: UMBRAL });
  const completo = PA.armarComoVa({ negocio: NEG, ventas, hoy: DIA, horaCorte: '23:59', umbralGrande: UMBRAL });
  return EN.armarEncabezado({ base, completo, historia, reglas, umbralGrande: UMBRAL });
}
const ANTES = encabezado({ horaCorte: '06:45' });
const EN_CURSO = encabezado({ horaCorte: '10:20', hoyVentas: HOY_VENTAS });
const DE_SIEMPRE = PA.armarComoVa({ negocio: NEG, ventas: ocho(HOY_VENTAS), hoy: DIA, horaCorte: '10:20', umbralGrande: UMBRAL });
const CERRADO = encabezado({ horaCorte: '15:40', hoyVentas: HOY_VENTAS });
const NO_ABRE = encabezado({ horaCorte: '10:00', reglas: { ...SEMANA(), cierres_especiales: [{ fecha: DIA, motivo: 'Festivo' }] } });
const SIN_ESPERADO = encabezado({ horaCorte: '08:10', historia: HISTORIA.filter((x) => x.fecha === '2026-11-21' || x.fecha === '2026-11-20' || x.fecha === '2026-11-27')
  .filter((x) => x.fecha !== '2026-11-27') });
assert.deepStrictEqual([ANTES.momento, EN_CURSO.momento, CERRADO.momento, NO_ABRE.momento, SIN_ESPERADO.momento], ['antes', 'en_curso', 'cerrado', 'no_abre', 'antes']);
assert.deepStrictEqual([SIN_ESPERADO.esperado, SIN_ESPERADO.ayer.esAyer, SIN_ESPERADO.ayer.fecha], [null, false, '2026-11-21']);

// ═══ B–G. En un navegador real ═════════════════════════════════════════════
const ZONAS = ['Pacific/Honolulu', 'America/Los_Angeles', 'America/Matamoros', 'America/Sao_Paulo', 'Atlantic/Azores', 'Europe/Madrid',
  'Europe/Moscow', 'Asia/Dubai', 'Asia/Kolkata', 'Asia/Bangkok', 'Asia/Tokyo', 'Australia/Sydney', 'Pacific/Auckland'];
const TZ = ZONAS.find((z) => [0, 20, 40].every((m) => { const h = P.horaLocal(new Date(Date.now() + m * 60000), z); return h < 5 || (h >= 14 && h <= 21); }));
if (!TZ) { console.error('ninguna zona fuera de las 5 a las 13'); process.exit(2); }

const TAG = 'AP' + (Date.now() % 1e8).toString(36).toUpperCase();
const q = (sql, params) => pool.query(sql, params);
const uno = async (sql, params) => (await q(sql, params)).rows[0];
async function limpiar() {
  const { rows } = await q(`SELECT id FROM negocios WHERE slug LIKE '%-asis-m3p-_'`);
  for (const { id } of rows) {
    const del = (sql) => q(sql, [id]).catch(() => {});
    await del('DELETE FROM avisos_panel WHERE negocio_id = $1');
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
  await limpiar();
  const A = (await uno('INSERT INTO negocios (nombre, slug, bot_whatsapp_activo) VALUES ($1, $2, true) RETURNING id', [`${TAG} Sucursal`, `${TAG.toLowerCase()}-asis-m3p-a`])).id;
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
  const respuesta = (comoVa) => JSON.stringify({ activo: true, sucursal: `${TAG} Sucursal`, comoVa, revision: null, orden: 'control', tarjetas: [],
    ia: { encendida: false, topeUsd: 5, gastoMesUsd: null, alTope: false } });

  let puppeteer = null;
  try { puppeteer = (await import('puppeteer')).default; } catch { /* sin navegador */ }
  if (!puppeteer) {
    await t('B. navegador real (puppeteer)', () => { throw new Error('puppeteer no está instalado: no se probó en navegador'); });
  } else {
    srv = await arrancarServidor({ PORT: process.env.TEST_PORT_ASISTENTE_M3_PANEL || '4772' }, { timeoutMs: 40000, omitir: ['XABOR_ASISTENTE_RESUMEN_WA'] });
    const BASE = srv.base;
    navegador = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox', '--disable-dev-shm-usage'] });

    // `comoVa`: lo que recibe el navegador en lugar de la respuesta de la ruta (null: la de verdad).
    async function abrirPanel({ ancho = 1280, alto = 800, comoVa = null } = {}) {
      const ctxN = await navegador.createBrowserContext();
      await ctxN.setCookie({ name: 'xabor_sesion', value: SES, url: BASE, httpOnly: true, sameSite: 'Lax' });
      const page = await ctxN.newPage();
      await page.setViewport({ width: ancho, height: alto });
      const p = { page, errores: [], cerrar: () => ctxN.close() };
      page.on('pageerror', (e) => p.errores.push(e.message));
      page.on('dialog', (d) => d.dismiss().catch(() => {}));
      if (comoVa) {
        await page.setRequestInterception(true);
        page.on('request', (req) => {
          const url = new URL(req.url());
          if (url.pathname === RUTA && !url.search && req.method() === 'GET') req.respond({ status: 200, contentType: 'application/json', body: respuesta(comoVa) });
          else req.continue();
        });
      }
      await page.goto(`${BASE}/app`, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => typeof ROL !== 'undefined' && ROL === 'admin' && Array.isArray(MODULOS), { timeout: 25000 });
      return p;
    }
    async function asistente(p) {
      await p.page.evaluate(() => mostrarTab('ventas'));
      await p.page.waitForFunction(() => document.getElementById('pest-asistente').style.display !== 'none', { timeout: 15000 });
      await p.page.$eval('#pest-asistente', (e) => e.click());
      await p.page.waitForFunction(() => document.getElementById('vista-asistente')?.style.display === 'block', { timeout: 10000 });
      await p.page.waitForSelector('#reportes-asistente section.asp-dia', { timeout: 15000 });
    }
    const leer = (p) => p.page.evaluate(() => {
      const s = document.querySelector('#reportes-asistente section.asp-dia');
      const textos = (sel) => [...s.querySelectorAll(sel)].map((e) => e.textContent.trim());
      return {
        momento: s.dataset.momento || null,
        aria: s.getAttribute('aria-label'),
        rotulos: textos('.asp-rotulo'),
        sub: textos('.asp-sub'),
        venta: textos('.asp-venta-num'),
        antes: textos('.asp-antes'),
        espera: textos('.asp-espera-num'),
        datos: textos('ul.asp-datos li'),
        notas: textos('.asp-nota'),
        vacio: textos('.asp-vacio'),
        leyenda: textos('.asp-leyenda span'),
        barras: [...s.querySelectorAll('.asp-par')].map((b) => b.title),
        html: s.innerHTML,
        texto: s.textContent,
        imgs: s.querySelectorAll('img').length,
      };
    });
    async function ver(comoVa, opciones = {}) {
      const p = await abrirPanel({ ...opciones, comoVa });
      try {
        await asistente(p);
        const r = await leer(p);
        r.errores = p.errores;
        if (opciones.revisar) await opciones.revisar(p, r);
        // Una foto para revisarla a ojo, solo si se pide (fuera del repositorio).
        if (process.env.CAPTURA_M3 && comoVa) {
          await p.page.$eval('#reportes-asistente section.asp-dia', (e) => e.scrollIntoView());
          const ruta = `${process.env.CAPTURA_M3}-${(opciones.ancho || 1280) < 768 ? 'celular' : 'escritorio'}-${comoVa.momento}${comoVa.esperado || comoVa.momento !== 'antes' ? '' : '-sin-esperado'}.png`;
          await p.page.screenshot({ path: ruta, fullPage: false }).catch(() => {});
        }
        return r;
      } finally { await p.cerrar(); }
    }

    // ═══ B. Antes de abrir ═════════════════════════════════════════════════
    await t('B1. antes de abrir: «Ayer cerró» con su cifra y «Hoy se espera» con promedio, rango, tickets y horas pico; ningún $0', async () => {
      const r = await ver(ANTES);
      assert.strictEqual(r.momento, 'antes');
      assert.deepStrictEqual(r.rotulos, ['Antes de abrir · abre a las 7:30', 'Hoy se espera · sábado']);
      assert.deepStrictEqual(r.sub, ['Ayer cerró · viernes']);
      assert.deepStrictEqual(r.venta, ['$500']);
      assert.deepStrictEqual(r.espera, ['$1,000']);
      assert.ok(r.antes.includes('El viernes anterior: $400'), r.antes.join(' | '));
      assert.ok(r.antes.includes('promedio de los últimos 4 sábados · de $800 a $1,400'), r.antes.join(' | '));
      assert.deepStrictEqual(r.datos, ['≈ 3 tickets', 'Más venta de 10 a 12']);
      assert.deepStrictEqual(r.notas, ['Aparte, 1 pedido grande por $1,000: no entra en la comparación.']);
      assert.deepStrictEqual(r.leyenda, ['Horas pico', 'Resto del día']);
      assert.deepStrictEqual(r.barras.filter((b) => b.endsWith('hora pico')), ['10:00 · se esperan $400 · hora pico', '11:00 · se esperan $425 · hora pico']);
      assert.strictEqual(r.barras.length, 6);
      assert.ok(!r.venta.concat(r.espera).includes('$0'), 'la cifra principal es $0');
      assert.ok(!/hasta las/.test(r.texto), 'salió el encabezado de siempre');
      assert.deepStrictEqual(r.errores, []);
    });

    await t('B2. sin días suficientes: el aviso en lugar de la estimación; si ayer no hubo ventas, el último día con ventas', async () => {
      const r = await ver(SIN_ESPERADO);
      assert.deepStrictEqual(r.rotulos, ['Abierto desde las 7:30 · todavía sin ventas', 'Hoy se espera · sábado']);
      assert.deepStrictEqual(r.sub, ['Último día con ventas · sábado 21 nov']);
      assert.deepStrictEqual(r.vacio, ['Todavía no hay suficientes sábados con ventas para estimar.']);
      assert.ok(r.antes.includes('El sábado anterior no hubo ventas para comparar.'), r.antes.join(' | '));
      assert.deepStrictEqual([r.espera, r.datos, r.barras], [[], [], []]);
      assert.deepStrictEqual(r.errores, []);
    });

    // ═══ C. Con ventas en curso ════════════════════════════════════════════
    await t('C1. con ventas en curso, el encabezado de siempre: el mismo HTML que sin la Mejora 3', async () => {
      const nuevo = await ver(EN_CURSO);
      const viejo = await ver(DE_SIEMPRE);
      assert.strictEqual(nuevo.momento, null);
      assert.strictEqual(nuevo.html, viejo.html);
      assert.deepStrictEqual(nuevo.rotulos, ['Cómo va el día · hasta las 10:20', 'Venta por hora']);
      assert.deepStrictEqual(nuevo.venta, ['$500']);
      assert.deepStrictEqual([nuevo.errores, viejo.errores], [[], []]);
    });

    // ═══ D. Después del cierre y un día que no abre ════════════════════════
    await t('D1. una hora después del cierre: «Resumen del día» contra el sábado pasado y contra lo esperado', async () => {
      const r = await ver(CERRADO);
      assert.strictEqual(r.momento, 'cerrado');
      assert.deepStrictEqual(r.rotulos, ['Resumen del día · cerró a las 14:30', 'Venta por hora']);
      assert.deepStrictEqual(r.venta, ['$1,500']);
      assert.ok(r.antes.includes('El sábado pasado: $1,000'), r.antes.join(' | '));
      assert.ok(r.antes.includes('Lo esperado: $1,000 · 50 % arriba'), r.antes.join(' | '));
      assert.ok(r.html.includes('aria-label="Sube 50 % contra el sábado pasado"'));
      assert.deepStrictEqual(r.errores, []);
    });

    await t('D2. un día que no abre: «Hoy no abre · mañana abre a las 7:30», el cierre de ayer y su venta por hora', async () => {
      const r = await ver(NO_ABRE);
      assert.strictEqual(r.momento, 'no_abre');
      assert.deepStrictEqual(r.rotulos, ['Hoy no abre · mañana abre a las 7:30', 'Venta por hora de ayer']);
      assert.deepStrictEqual([r.sub, r.venta], [['Ayer cerró · viernes'], ['$500']]);
      assert.deepStrictEqual(r.leyenda, ['Ayer', 'Viernes anterior']);
      assert.deepStrictEqual(r.barras, ['8:00 · ayer $200 · viernes anterior $400', '9:00 · ayer $300 · viernes anterior $0']);
      assert.deepStrictEqual(r.errores, []);
    });

    // ═══ E. Texto, nunca HTML ═════════════════════════════════════════════
    await t('E1. un texto con HTML en los datos se ve como texto (no se crea ningún elemento)', async () => {
      const malo = '<img src=x onerror="window.__xss=1">';
      const c = JSON.parse(JSON.stringify(ANTES));
      c.estado.abre = malo; c.ayer.dia = malo; c.dia = malo; c.esperado.plural = malo;
      const r = await ver(c, { revisar: async (p) => { assert.strictEqual(await p.page.evaluate(() => window.__xss), undefined); } });
      assert.strictEqual(r.imgs, 0, 'se creó un <img>');
      assert.ok(r.texto.includes(`abre a las ${malo}`));
      assert.deepStrictEqual(r.errores, []);
    });

    // ═══ F. En el celular ═════════════════════════════════════════════════
    await t('F1. en el celular (375 px) cada momento cabe en su caja y la página no se desliza de lado', async () => {
      for (const c of [ANTES, CERRADO, NO_ABRE, SIN_ESPERADO]) {
        const r = await ver(c, {
          ancho: 375, alto: 812,
          revisar: async (p, x) => {
            x.medidas = await p.page.evaluate(() => {
              const s = document.querySelector('#reportes-asistente section.asp-dia');
              const caja = s.getBoundingClientRect();
              const fuera = [...s.querySelectorAll('span, b, li, figure, .asp-graf-horas')]
                .filter((e) => { const b = e.getBoundingClientRect(); return b.width && (b.left < caja.left - 1 || b.right > caja.right + 1); })
                .map((e) => e.textContent.slice(0, 40));
              return { fuera, ancho: document.documentElement.scrollWidth, ventana: window.innerWidth };
            });
          },
        });
        assert.deepStrictEqual(r.medidas.fuera, [], `${c.momento}: algo se sale de la caja`);
        assert.ok(r.medidas.ancho <= r.medidas.ventana, `${c.momento}: la página se desliza de lado (${r.medidas.ancho} > ${r.medidas.ventana})`);
        assert.deepStrictEqual(r.errores, []);
      }
    });

    // ═══ G. Contra el servidor de verdad ═══════════════════════════════════
    await t('G1. sin la bandera, el servidor manda el de siempre y el panel lo pinta igual que antes', async () => {
      await cfg(EN.BANDERA_ENCABEZADO, undefined);
      const r = await ver(null);
      assert.strictEqual(r.momento, null);
      assert.match(r.rotulos[0], /^Cómo va el día · hasta las \d{2}:\d{2}$/);
      assert.deepStrictEqual(r.venta, ['$0']);
      assert.deepStrictEqual(r.errores, []);
    });

    await t('G2. con la bandera y sin ventas ni horario, el servidor manda «antes» y el panel no enseña $0', async () => {
      await cfg(EN.BANDERA_ENCABEZADO, 'true');
      EN.olvidarHistoria();
      const r = await ver(null);
      assert.strictEqual(r.momento, 'antes');
      assert.deepStrictEqual(r.rotulos[0], 'Todavía no hay ventas hoy');
      assert.deepStrictEqual(r.antes, ['No hubo ventas en los últimos 7 días.']);
      assert.match(r.vacio[0], /^Todavía no hay suficientes \S+ con ventas para estimar\.$/);
      assert.deepStrictEqual(r.venta, []);
      assert.deepStrictEqual(r.errores, []);
      await cfg(EN.BANDERA_ENCABEZADO, undefined);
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
