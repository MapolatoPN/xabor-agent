// Reportes → Ventas en el navegador: la tarjeta, el desglose, la tabla y el
// CSV muestran la MISMA cuenta, y el panel pide días del negocio (no
// instantes de su reloj). Fase 2: ventas por día con la comparación, el
// promedio por día de la semana, el mapa de calor y la tabla por páginas.
// Sin Postgres: un servidor estático sirve panel/ y contesta
// /api/reportes/ventas con lo que arma armarReporteVentas (la función real
// del servidor), así el panel y el servidor no pueden divergir sin que esta
// suite lo note. Ver también fase-reportes-ventas y
// fase-reportes-ventas-analisis (servidor, con base).
//
// Los importes son inventados: el repo es público.
//
// Uso: node test/fase-reportes-ventas-panel.mjs
import http from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer';

const { armarReporteVentas, rangoDeReporte, paginaDeReporte } = await import('../src/services/reporteVentas.js');
const { aplicarDecision } = await import('../src/services/coloniasVariantes.js');

const __dirname = dirname(fileURLToPath(import.meta.url));
const PANEL_DIR = join(__dirname, '..', 'panel');
const PUERTO = Number(process.env.TEST_PORT_REPVENTAS_PANEL || 0);
const TZ = 'America/Matamoros';
const HOY_NEGOCIO = new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date());

const fila = (folio, estado, datos, creado_at) => ({ folio, estado, datos, creado_at });
// Octubre, en pequeño: Rappi sin forma de pago, mostrador, tienda con envío,
// mesa con descuento y propina, un cancelado y un por cobrar.
const OCT_CHICO = [
  fila('XAB-1371', 'entregado', { canal: 'rappi', pago: 'rappi_pay', subtotal: 136, descuento: 11.9, total: 136, modalidad: 'entrega a domicilio',
    cliente: { nombre: 'Cliente Rappi' }, items: [{ nombre: 'Chilaquiles', cantidad: 1, precio_unitario: 136 }] }, '2026-10-07T05:30:00.000Z'),
  fila('XAB-1372', 'entregado', { canal: 'pos', subtotal: 120.1, total: 120.1, forma_pago: 'efectivo', modalidad: 'recoger en tienda',
    cliente: { nombre: 'Rosa' }, items: [{ nombre: 'Licuado', cantidad: 2, precio_unitario: 60.05 }] }, '2026-10-07T17:10:00.000Z'),
  fila('XAB-1373', 'entregado', { canal: 'tienda_online', subtotal: 300, costo_envio: 50, descuento: 30, total: 320, forma_pago: 'enlace_pago',
    pago_confirmado: true, modalidad: 'entrega a domicilio', cliente: { nombre: 'Tere', telefono: '8781112233' }, items: [{ nombre: 'Pozole', cantidad: 1, precio_unitario: 300 }] }, '2026-10-07T17:20:00.000Z'),
  fila('RM-AB120001-0', 'entregado', { canal: 'restaurante_mesa', modalidad: 'mesa', subtotal: 500, descuento: 50.2, total: 449.8, propinas: 45,
    forma_pago: 'terminal', cliente: { nombre: 'Mesa 4' }, items: [{ nombre: 'Comida corrida', cantidad: 4, precio_unitario: 125 }] }, '2026-10-07T17:30:00.000Z'),
  fila('XAB-1375', 'cancelado', { canal: 'pos', subtotal: 200, total: 200, forma_pago: 'efectivo', items: [] }, '2026-10-07T17:40:00.000Z'),
  fila('XAB-1376', 'entregado', { canal: 'presencial', subtotal: 150, total: 150, forma_pago: 'por_cobrar', pago_confirmado: false, items: [] }, '2026-10-07T17:50:00.000Z'),
];
const efectivo = (folio, total, creado_at, nombre = 'Café') => fila(folio, 'entregado', { canal: 'pos', subtotal: total, total, forma_pago: 'efectivo',
  modalidad: 'recoger en tienda', cliente: { nombre: `Cliente ${folio}` }, items: [{ nombre, cantidad: 1, precio_unitario: total }] }, creado_at);
const PREVIOS = {
  chico: [efectivo('XAB-1300', 500, '2026-09-10T17:00:00.000Z')],
  mayor: [efectivo('XAB-1301', 2051.8, '2026-09-10T17:00:00.000Z')],
  vacio: [],
  get colonias() { return SEP_COLONIAS; },
};
// Octubre completo: de lunes a domingo 2, 3, 3, 4, 5, 6 y 6 tickets por día
// (131 en total: 3 páginas), el ticket i a las 8 + i locales (CDT: +5 = UTC).
const POR_DIA = [6, 2, 3, 3, 4, 5, 6]; // domingo..sábado
const OCT_GRANDE = [];
for (let d = 1; d <= 31; d++) {
  const dow = new Date(Date.UTC(2026, 9, d)).getUTCDay();
  for (let i = 0; i < POR_DIA[dow]; i++) {
    OCT_GRANDE.push(efectivo(`XAB-${2000 + d * 10 + i}`, 100 + 10 * i + d, new Date(Date.UTC(2026, 9, d, 8 + i + 5, 15)).toISOString(),
      ['Café', 'Pan', 'Jugo'][i % 3]));
  }
}
OCT_GRANDE.sort((a, b) => b.creado_at.localeCompare(a.creado_at)); // como la base: lo más reciente primero
const SEP_GRANDE = Array.from({ length: 30 }, (_, i) => efectivo(`XAB-${1500 + i}`, 100, new Date(Date.UTC(2026, 8, 1 + i, 15)).toISOString()));
const HOY_FILAS = [fila('XAB-2001', 'entregado', { canal: 'pos', subtotal: 99, total: 99, forma_pago: 'efectivo', modalidad: 'recoger en tienda', items: [] }, new Date().toISOString())];
// Canales y colonias: 12 envíos con colonia en 12 colonias (para «Ver las 12
// colonias»), dos de WhatsApp cuya colonia se lee del texto (uno la NOMBRA y
// otro es «calle, colonia, zona» de una colonia ya vista), uno sin colonia, uno
// para recoger, y una «colonia» con HTML que tiene que salir como texto.
const COLONIAS_ENVIO = ['Centro', 'Las Fuentes', 'Villa Real', 'Los Pinos', 'Del Valle', 'Roma', 'Obrera', 'Jardines', 'Lomas', 'Hacienda',
  'Mirador', '<img src=x onerror="window.__xss=1">'];
const envio = (folio, canal, total, cliente, dia) => fila(folio, 'entregado', { canal, subtotal: total, total, forma_pago: 'efectivo',
  modalidad: 'entrega a domicilio', cliente: { nombre: `Cliente ${folio}`, ...cliente }, items: [] }, `2026-10-${String(dia).padStart(2, '0')}T17:00:00.000Z`);
const COLONIAS = [
  ...COLONIAS_ENVIO.map((colonia, i) => envio(`XAB-${3000 + i}`, i % 2 ? 'tienda_online' : 'pos', 100 + i, { colonia }, 1 + i)),
  envio('XAB-3050', 'whatsapp', 150, { direccion: 'Hidalgo 405, centro, Zona Norte' }, 20),
  envio('XAB-3051', 'whatsapp', 90, { direccion: 'Frente a la plaza' }, 21),
  envio('XAB-3052', 'whatsapp', 120, { direccion: 'Cedro 8 col. Las Fuentes' }, 22),
  fila('XAB-3053', 'entregado', { canal: 'presencial', subtotal: 60, total: 60, forma_pago: 'efectivo', modalidad: 'recoger en tienda', items: [] }, '2026-10-23T17:00:00.000Z'),
  // La tienda guardó la zona elegida también como colonia: no es colonia, es zona.
  fila('XAB-3054', 'entregado', { canal: 'tienda_online', subtotal: 10, costo_envio: 40, total: 50, forma_pago: 'enlace_pago', pago_confirmado: true,
    modalidad: 'entrega a domicilio', tienda: { zona: 'Zona Norte' }, cliente: { nombre: 'Cliente XAB-3054', calle: 'Pino 4', colonia: 'Zona Norte' }, items: [] },
    '2026-10-24T17:00:00.000Z'),
].sort((a, b) => b.creado_at.localeCompare(a.creado_at));
const ZONAS = [{ nombre: 'Zona Norte', costo: 40 }];
// Septiembre, para «vs. ant.»: Centro 3 (en octubre 2: ▼ 1), Roma 1 (=), la zona 1.
const SEP_COLONIAS = [
  ...['Centro', 'CENTRO', 'col. centro', 'Roma'].map((colonia, i) => fila(`XAB-2900${i}`, 'entregado', { canal: 'pos', subtotal: 100, total: 100,
    forma_pago: 'efectivo', modalidad: 'entrega a domicilio', cliente: { colonia }, items: [] }, `2026-09-1${i}T17:00:00.000Z`)),
  fila('XAB-29010', 'entregado', { canal: 'tienda_online', subtotal: 100, costo_envio: 40, total: 140, forma_pago: 'enlace_pago', pago_confirmado: true,
    modalidad: 'entrega a domicilio', tienda: { zona: 'Zona Norte' }, cliente: { colonia: 'Zona Norte' }, items: [] }, '2026-09-20T17:00:00.000Z'),
];

// Formas de escribir una colonia (20-nov-2026): tres de Vista Serena que se
// unen solas, y tres pares que solo se parecen (uno con apóstrofo).
const VARIANTES = [
  ...[['Vista Serena', 3], ['Bista Serena', 1], ['Vistaserena', 1], ['Las Fuentes', 3], ['Las Puentes', 2], ['Hidalgo', 2], ['Fidalgo', 1],
    ["Jardín de O'Neill", 2], ["Jardin de O'Neil", 1], ['Roma', 1]]
    .flatMap(([colonia, veces], j) => Array.from({ length: veces }, (_, i) => envio(`XAB-${4000 + j * 10 + i}`, 'pos', 100, { colonia }, 1 + j))),
].sort((a, b) => b.creado_at.localeCompare(a.creado_at));
let DECISIONES = [];
let fallarDecision = false;

const PETICIONES = [];
let zonaRespuesta = TZ;
let retrasoHoyMs = 0;
let conjunto = 'chico';
let previo = 'chico';
// Lo que contesta el servidor, con sus mismas funciones.
function reporte(query) {
  const p = new URLSearchParams(query);
  const q = (k) => (p.has(k) ? p.get(k) : undefined);
  const rango = rangoDeReporte({ periodo: q('periodo'), desde: q('desde'), hasta: q('hasta') }, HOY_NEGOCIO);
  if (rango.error) return [400, { error: rango.error }];
  const pag = paginaDeReporte({ pagina: q('pagina'), todas: q('todas') });
  if (pag.error) return [400, { error: pag.error }];
  const esHoy = q('periodo') === 'hoy';
  const filas = esHoy ? HOY_FILAS : conjunto === 'grande' ? OCT_GRANDE : conjunto === 'colonias' ? COLONIAS
    : conjunto === 'variantes' ? VARIANTES : OCT_CHICO;
  const filasAnteriores = esHoy ? [] : conjunto === 'grande' ? SEP_GRANDE : PREVIOS[previo];
  const zonas = !esHoy && conjunto === 'colonias' ? ZONAS : [];
  const decisionesColonias = !esHoy && conjunto === 'variantes' ? DECISIONES : [];
  return [200, armarReporteVentas({ filas, filasAnteriores, ...rango, tz: zonaRespuesta, hoy: HOY_NEGOCIO, ...pag, zonas, decisionesColonias })];
}
// Lo que contesta la ruta de decisiones, con la misma función del servidor.
function decision(cuerpo) {
  if (fallarDecision) return [500, { error: 'No se pudo guardar la decisión' }];
  const r = aplicarDecision(DECISIONES, cuerpo);
  if (r.error) return [r.code === 'DEMASIADAS_DECISIONES' ? 409 : 400, { error: r.error, code: r.code }];
  DECISIONES = r.decisiones;
  return [200, { ok: true, decisiones: DECISIONES }];
}
const esperado = (query) => reporte(query)[1];
const API = {
  '/api/auth/me': { rol: 'admin', negocioId: 'neg-prueba', modulos: ['pos', 'caja', 'menu'], whatsappConfigurado: false },
  '/api/config/operativa': { nombre: 'Restaurante Prueba', nombre_corto: 'XABOR' },
  '/api/pedidos-programados': [],
  '/api/admin/checklist-activacion-bot': { automaticos: {}, manuales: {}, listoParaActivar: false },
};
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json' };
const server = http.createServer((req, res) => {
  const [url, query = ''] = req.url.split('?');
  if (url === '/api/reportes/colonias/decisiones' && req.method === 'POST') {
    let texto = '';
    req.on('data', d => { texto += d; });
    req.on('end', () => {
      let cuerpo = null; try { cuerpo = JSON.parse(texto); } catch {}
      PETICIONES.push({ url, query, cuerpo });
      const [status, respuesta] = decision(cuerpo);
      res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(respuesta));
    });
    return;
  }
  if (url.startsWith('/api/') || url.startsWith('/pedidos/')) {
    PETICIONES.push({ url, query });
    const [status, cuerpo] = url === '/api/reportes/ventas' ? reporte(query) : [200, API[url] ?? {}];
    const retraso = url === '/api/reportes/ventas' && /periodo=hoy/.test(query) ? retrasoHoyMs : 0;
    setTimeout(() => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(cuerpo)); }, retraso);
    return;
  }
  const archivo = (url === '/' || url === '/app') ? join(PANEL_DIR, 'index.html') : join(PANEL_DIR, url.replace(/^\//, ''));
  if (archivo.startsWith(PANEL_DIR) && existsSync(archivo) && extname(archivo)) {
    res.writeHead(200, { 'content-type': MIME[extname(archivo)] || 'application/octet-stream' });
    return res.end(readFileSync(archivo));
  }
  res.writeHead(404); res.end('no');
});
await new Promise(r => server.listen(PUERTO, r));
const puerto = server.address().port;

let pasadas = 0, fallidas = 0;
const fallos = [];
async function t(nombre, fn) {
  try { await fn(); console.log(`  OK  ${nombre}`); pasadas++; }
  catch (e) { console.log(`FALLO ${nombre}: ${e.message}`); fallidas++; fallos.push(nombre); }
}
const assert = (cond, msg) => { if (!cond) throw new Error(msg); };
const esperar = (ms) => new Promise(r => setTimeout(r, ms));
const centavos = (texto) => Math.round(Number(String(texto).replace(/[^0-9.\-]/g, '')) * 100);
const c = (n) => Math.round(Number(n) * 100);
const consultas = () => PETICIONES.filter(p => p.url === '/api/reportes/ventas').map(p => p.query);
const OCT = 'desde=2026-10-01&hasta=2026-10-31';

const navegador = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox', '--disable-dev-shm-usage'] });
const page = await navegador.newPage();
await page.setViewport({ width: 1400, height: 900 });
// El navegador de la prueba vive en Tokio: si el panel cortara días o
// pintara horas con SU reloj, se notaría.
await page.emulateTimezone('Asia/Tokyo');
page.on('dialog', d => d.accept().catch(() => {}));
const dialogos = [];
page.on('dialog', d => dialogos.push(d.message()));
const erroresPagina = [];
page.on('pageerror', e => erroresPagina.push(e.message));

const leer = (pg = page) => pg.evaluate(() => ({
  total: document.getElementById('pos-total-val').textContent,
  ingreso: document.getElementById('pos-ingreso')?.textContent ?? null,
  pedidos: document.getElementById('pos-pedidos').textContent,
  filas: [...document.querySelectorAll('#ventas-body tr')].map(tr => [...tr.children].map(td => td.innerText.trim())),
  desglose: [...document.querySelectorAll('#ventas-desglose .vd-linea')].map(l => [...l.children].map(s => s.textContent.trim())),
  titulo: document.querySelector('#ventas-desglose .vd-titulo')?.textContent.replace(/\s+/g, ' ').trim() || '',
  notas: document.querySelector('#ventas-desglose .vd-notas')?.innerText || '',
  paginas: document.getElementById('ventas-paginas')?.innerText.replace(/\s+/g, ' ').trim() || '',
  analisis: document.getElementById('ventas-analisis')?.innerHTML.trim() || '',
  top: document.getElementById('top-productos')?.innerText || '',
}));
async function cargarRango(desde, hasta, filas, pg = page) {
  await pg.evaluate((d, h) => { document.getElementById('fecha-desde').value = d; document.getElementById('fecha-hasta').value = h; setPeriodoCustom(); }, desde, hasta);
  await pg.waitForFunction((n) => document.querySelectorAll('#ventas-body tr').length === n && !/Cargando/.test(document.getElementById('ventas-body').innerText), {}, filas);
  await esperar(50);
}
const cargarOctubre = () => { conjunto = 'chico'; return cargarRango('2026-10-01', '2026-10-31', 4); };
const cargarGrande = (pg = page) => { conjunto = 'grande'; return cargarRango('2026-10-01', '2026-10-31', 50, pg); };
// La ayuda flotante: primero a la vista (el scroll la cierra) y luego el mouse.
async function ayudaDe(el, pg = page) {
  await el.evaluate(e => e.scrollIntoView({ block: 'center' }));
  await esperar(150);
  await el.hover();
  await esperar(60);
  return pg.evaluate(() => { const t = document.getElementById('va-tip'); return t && !t.hidden ? t.innerText : null; });
}

try {
  await page.goto(`http://localhost:${puerto}/app#ventas`, { waitUntil: 'networkidle2' });
  await page.waitForFunction(() => typeof cargarVentas === 'function');
  await page.evaluate(() => mostrarTab('ventas'));
  await page.waitForFunction(() => document.querySelectorAll('#ventas-body tr').length >= 1 && !/Cargando/.test(document.getElementById('ventas-body').innerText));

  await t('P1. abrir Ventas pide «hoy» al servidor; los botones mandan periodo; el rango manda días', async () => {
    assert(consultas().includes('periodo=hoy'), `consultas: ${consultas()}`);
    await page.evaluate(() => setPeriodo('mes'));
    await esperar(150);
    assert(consultas().includes('periodo=mes'), `consultas: ${consultas()}`);
    await page.evaluate(() => setPeriodo('semana'));
    await esperar(150);
    assert(consultas().includes('periodo=semana'), `consultas: ${consultas()}`);
    const semana = await page.evaluate(() => ({ rango: ventasReporte.rango, activo: document.getElementById('btn-semana').classList.contains('activo') }));
    assert(semana.activo, 'el botón de semana no quedó seleccionado');
    assert(semana.rango.hasta === HOY_NEGOCIO, 'la semana debe terminar hoy en la zona del negocio');
    assert(new Date(`${semana.rango.desde}T00:00:00Z`).getUTCDay() === 1, 'la semana debe empezar en lunes');
    const diasSemana = (Date.parse(semana.rango.hasta) - Date.parse(semana.rango.desde)) / 86400000;
    assert(diasSemana >= 0 && diasSemana < 7, 'debe seleccionar la semana actual');
    await cargarOctubre();
    assert(consultas().includes(OCT), `el rango no salió como días: ${consultas()}`);
    assert(!consultas().some(q => /T\d\d:|Z/.test(q)), `se mandó un instante del navegador: ${consultas()}`);
  });

  await t('P2. tarjeta = Σ columna Total = venta neta del desglose; en la tabla solo hay ventas', async () => {
    const v = await leer();
    const suma = v.filas.reduce((s, f) => s + centavos(f[6]), 0);
    assert(centavos(v.total) === suma, `tarjeta ${v.total} ≠ Σ tabla ${suma / 100}`);
    assert(centavos(v.total) === c(esperado(OCT).resumen.total_ventas), `tarjeta ${v.total}`);
    const neta = v.desglose.find(l => /Venta neta/.test(l[0]));
    assert(neta && centavos(neta[1]) === suma, `venta neta ${neta}`);
    assert(v.pedidos === '4', `pedidos: ${v.pedidos}`);
    assert(!v.filas.some(f => /#1375|#1376/.test(f.join(' '))), 'se coló un cancelado o un por cobrar');
    assert(v.filas.some(f => /rappi/i.test(f[4])), 'Rappi no dice su forma de pago');
  });

  await t('P3. el desglose trae bruta, descuentos, envíos, neta y cancelados, y cuadra', async () => {
    const v = await leer();
    const et = v.desglose.map(l => l[0]);
    const ETIQUETAS = ['Venta bruta', '− Descuentos', '= Ingreso real del negocio', '+ Envíos cobrados (del repartidor)', '= Venta neta', 'Cancelados excluidos (1)'];
    assert(JSON.stringify(et) === JSON.stringify(ETIQUETAS), `renglones u orden: ${et}`);
    const m = Object.fromEntries(v.desglose.map(l => [l[0], centavos(l[1])]));
    const envios = m['+ Envíos cobrados (del repartidor)'];
    assert(m['Venta bruta'] - Math.abs(m['− Descuentos']) + envios === m['= Venta neta'], `no cuadra: ${JSON.stringify(m)}`);
    // Ingreso real: bruta − descuentos, sin los $50 de envío de la tienda.
    assert(m['Venta bruta'] - Math.abs(m['− Descuentos']) === m['= Ingreso real del negocio'], `ingreso ≠ bruta − descuentos: ${JSON.stringify(m)}`);
    assert(m['= Ingreso real del negocio'] + envios === m['= Venta neta'], `ingreso + envíos ≠ venta neta: ${JSON.stringify(m)}`);
    assert(m['= Ingreso real del negocio'] === 97590 && envios === 5000, `ingreso: ${JSON.stringify(m)}`);
    assert(v.ingreso === '$975.90', `la tarjeta grande no dice el ingreso real: ${v.ingreso}`);
    assert(m['Cancelados excluidos (1)'] === 20000, `cancelados: ${m['Cancelados excluidos (1)']}`);
    assert(/\$1,056\.10/.test(v.desglose.find(l => l[0] === 'Venta bruta')[1]), `formato con miles: ${v.desglose[0]}`);
    assert(/01\/10\/2026 al 31\/10\/2026/.test(v.titulo), `rango: ${v.titulo}`);
    assert(/Por cobrar.*1 pedido.*\$150\.00/.test(v.notas), `por cobrar: ${v.notas}`);
    assert(/Propinas: \$45\.00/.test(v.notas), `propinas: ${v.notas}`);
    assert(/Rappi informó \$11\.90/.test(v.notas), `Rappi: ${v.notas}`);
  });

  await t('P4. la hora se pinta en la zona del negocio, no en la del navegador (Tokio)', async () => {
    const v = await leer();
    const rappi = v.filas.find(f => /rappi/i.test(f[4]));
    // 05:30Z del 7-oct = 00:30 del 7 en Matamoros (CDT). En Tokio serían las 14:30.
    assert(/07\/10/.test(rappi[0]) && /12:30/.test(rappi[0]), `hora: ${rappi[0]}`);
    zonaRespuesta = 'America/Hermosillo';
    try {
      await cargarOctubre();
      const h = (await leer()).filas.find(f => /rappi/i.test(f[4]));
      assert(/06\/10/.test(h[0]) && /10:30/.test(h[0]), `en Hermosillo: ${h[0]}`);
      // Y la barra de ese pedido se mueve al 6 con la zona del negocio.
      const barras = await page.$$eval('#va-por-dia .va-barra', bs => bs.map(b => b.classList.contains('con-venta')));
      assert(barras[5] && barras[6], `en Hermosillo el pedido de las 00:30 de Matamoros es del 6: ${barras.slice(4, 8)}`);
    } finally {
      zonaRespuesta = TZ;
    }
    await cargarOctubre();
  });

  await t('P5. el CSV pide TODAS al servidor, trae los mismos renglones y su Total suma la tarjeta', async () => {
    const r = await page.evaluate(async () => {
      const BlobReal = window.Blob;
      let csv = '', nombre = '';
      window.Blob = function (partes, opts) { csv = partes.join(''); return new BlobReal(partes, opts); };
      const clicReal = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function () { nombre = this.download; };
      try { await exportarCSV(); } finally { window.Blob = BlobReal; HTMLAnchorElement.prototype.click = clicReal; }
      return { csv, nombre, total: document.getElementById('pos-total-val').textContent };
    });
    assert(consultas().includes(`${OCT}&todas=1`), `el CSV no pidió todas: ${consultas().slice(-3)}`);
    const lineas = r.csv.replace(/^﻿/, '').trim().split('\n');
    const cab = lineas[0].split(',').map(x => x.replace(/"/g, ''));
    // Colonia va al final: las columnas de antes no se movieron.
    assert(cab.join('|') === 'Fecha y hora|Folio|Cliente|Telefono|Canal|Modalidad|Pago|Items|Venta bruta|Descuento|Envio|Total|Colonia', `cabecera: ${cab}`);
    assert(lineas.length - 1 === 4, `renglones: ${lineas.length - 1}`);
    const celdas = lineas.slice(1).map(l => l.match(/"((?:[^"]|"")*)"/g).map(x => x.slice(1, -1)));
    const suma = celdas.reduce((s, x) => s + centavos(x[11]), 0);
    assert(suma === centavos(r.total), `Σ CSV ${suma / 100} ≠ tarjeta ${r.total}`);
    for (const x of celdas) assert(centavos(x[8]) - centavos(x[9]) + centavos(x[10]) === centavos(x[11]), `renglón no cuadra: ${x}`);
    assert(r.nombre === 'ventas-xabor-2026-10-01_a_2026-10-31.csv', `nombre: ${r.nombre}`);
  });

  await t('P6. un error del servidor se muestra y no deja números viejos (ni gráficas ni páginas)', async () => {
    await page.evaluate(() => cargarVentas({ desde: '2026-13-01' }));
    await page.waitForFunction(() => /Fechas inválidas/.test(document.getElementById('ventas-body').innerText));
    const v = await leer();
    assert(v.total === '$0.00' && v.ingreso === '$0.00' && v.pedidos === '0' && v.desglose.length === 0, `quedó: ${JSON.stringify(v).slice(0, 200)}`);
    assert(v.analisis === '' && v.paginas === '', `quedaron gráficas o páginas: ${v.analisis.slice(0, 80)} | ${v.paginas}`);
  });

  await t('P7. dos clics seguidos: gana el último, aunque el primero conteste después', async () => {
    retrasoHoyMs = 600;
    await page.evaluate(() => { setPeriodo('hoy'); setPeriodo('mes'); });
    await esperar(1000);
    retrasoHoyMs = 0;
    const v = await leer();
    assert(v.pedidos === '4', `se pintó la respuesta vieja: pedidos ${v.pedidos}`);
  });

  await t('P8. Inicio usa la misma definición y el «hoy» del negocio', async () => {
    await page.evaluate(() => cargarInicio());
    await page.waitForFunction(() => /\$99/.test(document.getElementById('inicio-ventas').textContent));
    const sub = await page.evaluate(() => document.getElementById('inicio-ventas-sub').textContent);
    assert(/1 pedido cobrado/.test(sub), `Inicio: ${sub}`);
  });

  // ─── Fase 2 ───────────────────────────────────────────────────────────────
  await t('P9. ventas por día: una barra por día del filtro; la ayuda dice fecha, día, venta y tickets', async () => {
    await cargarOctubre();
    const barras = await page.$$('#va-por-dia .va-barra');
    assert(barras.length === 31, `barras: ${barras.length}`);
    const estilo = await page.$$eval('#va-por-dia .va-barra', bs => bs.map(b => [b.classList.contains('con-venta'), b.style.getPropertyValue('--h')]));
    assert(estilo[6][0] && estilo[6][1] === '100.0%', `el 7 es el único con venta y el más alto: ${estilo[6]}`);
    assert(estilo.filter(e => e[0]).length === 1 && estilo.every((e, i) => i === 6 || e[1] === '0.0%'), `hay barras con venta de más: ${estilo}`);
    const ayuda = await ayudaDe(barras[6]);
    assert(ayuda === 'Miércoles 7 de octubre de 2026\n$1,025.90 · 4 tickets', `ayuda: ${JSON.stringify(ayuda)}`);
    const sinVenta = await ayudaDe(barras[0]);
    assert(sinVenta === 'Jueves 1 de octubre de 2026\n$0.00 · 0 tickets', `día sin venta: ${JSON.stringify(sinVenta)}`);
    const etiqueta = await barras[6].evaluate(b => b.getAttribute('aria-label'));
    assert(/Miércoles 7 de octubre de 2026: \$1,025\.90/.test(etiqueta), `sin etiqueta para lector de pantalla: ${etiqueta}`);
    // Respeta el filtro: una semana son 7 barras.
    await cargarRango('2026-10-05', '2026-10-11', 4);
    assert((await page.$$('#va-por-dia .va-barra')).length === 7, 'la gráfica no siguió el filtro de fechas');
    await cargarOctubre();
  });

  await t('P10. la comparación contra el periodo anterior: sube, baja y sin ventas antes', async () => {
    const texto = () => page.$eval('#va-comparacion', e => [e.innerText.replace(/\s+/g, ' ').trim(), e.className]);
    const [sube, claseSube] = await texto();
    assert(sube === 'vs. septiembre: +105.2% (septiembre: $500.00)', `sube: ${sube}`);
    assert(esperado(OCT).comparacion.cambio_pct === 105.2 && /va-sube/.test(claseSube), `el número no es del servidor: ${claseSube}`);
    previo = 'mayor';
    await cargarOctubre();
    const [baja, claseBaja] = await texto();
    assert(baja === 'vs. septiembre: −50% (septiembre: $2,051.80)' && /va-baja/.test(claseBaja), `baja: ${baja}`);
    previo = 'vacio';
    await cargarOctubre();
    const [nada] = await texto();
    assert(nada === 'vs. septiembre: sin ventas registradas', `sin ventas antes: ${nada}`);
    previo = 'chico';
    await cargarRango('2026-10-05', '2026-10-11', 4);
    const [semana] = await texto();
    assert(/^vs\. 28\/09 al 04\/10: /.test(semana), `una semana se compara con la anterior: ${semana}`);
    await cargarOctubre();
  });

  await t('P11. promedio por día de la semana: lunes a domingo, días del tipo, promedios del servidor y marcas', async () => {
    await cargarGrande();
    const srv = esperado(OCT).analisis;
    const filas = await page.$$eval('#va-semana tbody tr', trs => trs.map(tr => ({
      dia: Number(tr.dataset.dia), clase: tr.className, celdas: [...tr.children].map(td => td.innerText.trim()),
    })));
    assert(filas.map(f => f.dia).join() === '1,2,3,4,5,6,0', `orden: ${filas.map(f => f.dia)}`);
    assert(filas.map(f => f.celdas[1]).join() === '4,4,4,5,5,5,4', `días por tipo: ${filas.map(f => f.celdas[1])}`);
    for (const f of filas) {
      const s = srv.por_dia_semana.find(x => x.dia_semana === f.dia);
      assert(centavos(f.celdas[2]) === c(s.venta_promedio), `${s.nombre}: venta prom. ${f.celdas[2]} ≠ ${s.venta_promedio}`);
      assert(Number(f.celdas[4]) === Math.round(s.tickets_promedio * 10) / 10, `${s.nombre}: tickets ${f.celdas[4]} ≠ ${s.tickets_promedio}`);
      assert(centavos(f.celdas[5]) === c(s.ticket_promedio), `${s.nombre}: ticket ${f.celdas[5]} ≠ ${s.ticket_promedio}`);
    }
    const bajo = filas.filter(f => /va-bajo/.test(f.clase)), alto = filas.filter(f => /va-alto/.test(f.clase));
    assert(bajo.length === 1 && bajo[0].dia === srv.mas_bajo && srv.mas_bajo === 1, `más bajo: ${bajo.map(f => f.dia)} (servidor ${srv.mas_bajo})`);
    assert(alto.length === 1 && alto[0].dia === srv.mas_alto && srv.mas_alto === 6, `más alto: ${alto.map(f => f.dia)} (servidor ${srv.mas_alto})`);
    assert(/▼/.test(bajo[0].celdas[0]) && /más bajo/.test(bajo[0].celdas[0]), `marca del bajo: ${bajo[0].celdas[0]}`);
    assert(/▲/.test(alto[0].celdas[0]) && /más alto/.test(alto[0].celdas[0]), `marca del alto: ${alto[0].celdas[0]}`);
    // Gráfica: la barra del más alto es la más larga.
    const anchos = await page.$$eval('#va-semana td.va-grafica > div', ds => ds.map(d => d.style.getPropertyValue('--w')));
    assert(anchos.length === 7 && anchos[5] === '100.0%', `barras de la semana: ${anchos}`);
  });

  await t('P12. mapa de calor: lunes a domingo × horas del servidor; la ayuda da venta y tickets promedio', async () => {
    const srv = esperado(OCT).analisis.mapa_calor;
    assert(srv.horas.join() === '8,9,10,11,12,13', `horas del servidor: ${srv.horas}`);
    const horas = await page.$$eval('#va-mapa .va-mapa > .va-eje:not(.fila)', es => es.slice(1).map(e => e.innerText.trim()));
    assert(horas.join('|') === '8 am|9 am|10 am|11 am|12 pm|1 pm', `encabezado: ${horas}`);
    const dias = await page.$$eval('#va-mapa .va-eje.fila', es => es.map(e => e.innerText.trim()));
    assert(dias.join() === 'Lun,Mar,Mié,Jue,Vie,Sáb,Dom', `filas: ${dias}`);
    const celdas = await page.$$('#va-mapa .va-celda');
    assert(celdas.length === 7 * srv.horas.length, `celdas: ${celdas.length}`);
    // Lunes a las 9: el segundo ticket de cada lunes.
    const lun9 = srv.filas[0].celdas[1];
    const ayuda = await ayudaDe(celdas[1]);
    assert(ayuda === `Lunes, 09:00 a 09:59\n$${(lun9.venta_promedio).toLocaleString('en-US', { minimumFractionDigits: 2 })} de venta promedio\n1 ticket en promedio`,
      `ayuda: ${JSON.stringify(ayuda)} (servidor ${JSON.stringify(lun9)})`);
    const vacia = await ayudaDe(celdas[2]);
    assert(vacia === 'Lunes, 10:00 a 10:59\n$0.00 de venta promedio\n0 tickets en promedio', `celda en cero: ${JSON.stringify(vacia)}`);
    // Color según la intensidad: la celda del máximo es la más intensa.
    const alfas = await page.$$eval('#va-mapa .va-celda', cs => cs.map(x => Number(x.style.getPropertyValue('--a'))));
    const iMax = alfas.indexOf(Math.max(...alfas));
    const fMax = srv.filas[Math.floor(iMax / srv.horas.length)].celdas[iMax % srv.horas.length];
    assert(alfas[iMax] === 1 && fMax.venta_promedio === srv.maximo, `la más intensa no es el máximo: ${alfas[iMax]} ${JSON.stringify(fMax)}`);
    assert(alfas.every(a => a >= 0.08 && a <= 1), 'intensidades fuera de escala');
  });

  await t('P13. la tabla va de 50 en 50; la tarjeta y los más vendidos son del periodo entero; el CSV trae todo', async () => {
    const srv1 = esperado(OCT);
    let v = await leer();
    assert(v.filas.length === 50, `página 1: ${v.filas.length} renglones`);
    assert(/^1–50 de 131/.test(v.paginas) && /Página 1 de 3/.test(v.paginas), `pie: ${v.paginas}`);
    assert(await page.$eval('#ventas-pag-ant', b => b.disabled), '«Anterior» activo en la página 1');
    assert(centavos(v.total) === c(srv1.resumen.total_ventas) && v.pedidos === '131', `tarjeta: ${v.total} / ${v.pedidos}`);
    const top1 = v.top;
    let suma = v.filas.reduce((s, f) => s + centavos(f[6]), 0);
    const vistos = new Set(v.filas.map(f => f[2]));
    for (const [n, renglones, pie] of [[2, 50, /^51–100 de 131/], [3, 31, /^101–131 de 131/]]) {
      await page.click('#ventas-pag-sig');
      await page.waitForFunction((r) => document.querySelectorAll('#ventas-body tr').length === r && !/Cargando/.test(document.getElementById('ventas-body').innerText), {}, renglones);
      await esperar(50);
      assert(consultas().at(-1) === `${OCT}&pagina=${n}`, `página ${n}: pidió ${consultas().at(-1)}`);
      v = await leer();
      assert(pie.test(v.paginas), `pie de la página ${n}: ${v.paginas}`);
      const srvN = esperado(`${OCT}&pagina=${n}`);
      assert(v.filas[0][2] === `Cliente ${srvN.ventas[0].folio}`, `página ${n} no empieza donde dice el servidor: ${v.filas[0][2]}`);
      assert(centavos(v.total) === c(srv1.resumen.total_ventas) && v.top === top1, `la tarjeta o los más vendidos cambiaron en la página ${n}`);
      for (const f of v.filas) { assert(!vistos.has(f[2]), `${f[2]} repetido`); vistos.add(f[2]); }
      suma += v.filas.reduce((s, f) => s + centavos(f[6]), 0);
    }
    assert(vistos.size === 131 && suma === centavos(v.total), `Σ de las 3 páginas ${suma / 100} ≠ tarjeta ${v.total}`);
    assert(await page.$eval('#ventas-pag-sig', b => b.disabled), '«Siguiente» activo en la última');
    const csv = await page.evaluate(async () => {
      const BlobReal = window.Blob; let txt = '';
      window.Blob = function (p, o) { txt = p.join(''); return new BlobReal(p, o); };
      const clicReal = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () {};
      try { await exportarCSV(); } finally { window.Blob = BlobReal; HTMLAnchorElement.prototype.click = clicReal; }
      return txt;
    });
    const lineas = csv.replace(/^﻿/, '').trim().split('\n').slice(1);
    // Total es la columna 12 (índice 11); después viene Colonia.
    const sumaCSV = lineas.reduce((s, l) => s + centavos(l.match(/"((?:[^"]|"")*)"/g)[11].slice(1, -1)), 0);
    assert(lineas.length === 131 && sumaCSV === centavos(v.total), `CSV: ${lineas.length} renglones, Σ ${sumaCSV / 100}`);
    // Volver a filtrar regresa a la página 1.
    await cargarGrande();
    assert(consultas().at(-1) === OCT, `filtrar de nuevo pidió ${consultas().at(-1)}`);
    assert(/^1–50 de 131/.test((await leer()).paginas), 'filtrar de nuevo no regresó a la página 1');
  });

  await t('P14. hoy (en curso): la barra de hoy va rayada y los promedios esperan a días cerrados', async () => {
    await page.evaluate(() => setPeriodo('hoy'));
    await page.waitForFunction(() => document.querySelectorAll('#va-por-dia .va-barra').length === 1);
    const r = await page.evaluate(() => ({
      barra: document.querySelector('#va-por-dia .va-barra').className,
      comp: document.getElementById('va-comparacion')?.innerText || '',
      nota: document.querySelector('#va-por-dia .va-nota')?.innerText || '',
      semana: document.querySelector('#va-semana')?.innerText || '',
      tablaSemana: !!document.querySelector('#va-semana table'),
      mapa: document.querySelector('#va-mapa')?.innerText || '',
      celdas: document.querySelectorAll('#va-mapa .va-celda').length,
    }));
    assert(/en-curso/.test(r.barra) && /con-venta/.test(r.barra), `barra de hoy: ${r.barra}`);
    assert(/sin ventas registradas/.test(r.comp), `comparación: ${r.comp}`);
    assert(/Hoy va en curso/.test(r.nota), `nota: ${r.nota}`);
    assert(!r.tablaSemana && /todavía no tiene ninguno/.test(r.semana), `semana: ${r.semana}`);
    assert(r.celdas === 0 && /todavía no tiene ninguno/.test(r.mapa), `mapa: ${r.mapa}`);
  });

  await t('P15. en celular (375 px): sin desbordar la página, todo cabe y la ayuda sale con un toque', async () => {
    const cel = await navegador.newPage();
    try {
      cel.on('pageerror', e => erroresPagina.push(`celular: ${e.message}`));
      await cel.setViewport({ width: 375, height: 812, isMobile: true, hasTouch: true });
      await cel.emulateTimezone('Asia/Tokyo');
      await cel.goto(`http://localhost:${puerto}/app#ventas`, { waitUntil: 'networkidle2' });
      await cel.waitForFunction(() => typeof cargarVentas === 'function');
      await cel.evaluate(() => mostrarTab('ventas'));
      await cel.waitForFunction(() => !/Cargando/.test(document.getElementById('ventas-body').innerText));
      await cargarGrande(cel);
      const m = await cel.evaluate(() => ({
        pagina: document.documentElement.scrollWidth, vista: innerWidth,
        scrolls: [...document.querySelectorAll('#ventas-analisis .va-scroll')].map(e => e.scrollWidth <= e.clientWidth + 1),
        grafica: getComputedStyle(document.querySelector('#va-semana td.va-grafica')).display,
        mini: getComputedStyle(document.querySelector('#va-semana .va-mini')).display,
        tarjetas: [...document.querySelectorAll('#ventas-analisis .va-card')].map(e => e.getBoundingClientRect().right <= innerWidth + 0.5),
      }));
      assert(m.pagina <= m.vista, `la página desborda: ${m.pagina} > ${m.vista}`);
      // Por día, semana, mapa y canales; colonias no trae tabla (octubre grande no tiene envíos).
      assert(m.scrolls.length === 4 && m.scrolls.every(Boolean), `alguna gráfica no cabe: ${m.scrolls}`);
      assert(m.tarjetas.every(Boolean), `alguna tarjeta se sale: ${m.tarjetas}`);
      assert(m.grafica === 'none' && m.mini !== 'none', `semana en celular: gráfica ${m.grafica}, mini ${m.mini}`);
      const barra = (await cel.$$('#va-por-dia .va-barra'))[19];
      await barra.evaluate(e => e.scrollIntoView({ block: 'center' }));
      await esperar(150);
      await barra.tap();
      await esperar(80);
      const tip = await cel.evaluate(() => {
        const t = document.getElementById('va-tip'); const r = t.getBoundingClientRect();
        return { visible: !t.hidden, texto: t.innerText, dentro: r.left >= 0 && r.right <= innerWidth };
      });
      assert(tip.visible && /^Martes 20 de octubre de 2026\n/.test(tip.texto), `toque: ${JSON.stringify(tip)}`);
      assert(tip.dentro, 'la ayuda se sale de la pantalla');
      // Hay navegadores táctiles que no simulan «pasar el mouse»: un clic solo también la abre.
      const otra = (await cel.$$('#va-por-dia .va-barra'))[4];
      await cel.evaluate(() => vaOcultarTip());
      await otra.evaluate(b => b.dispatchEvent(new MouseEvent('click', { bubbles: true })));
      const porClic = await cel.evaluate(() => { const t = document.getElementById('va-tip'); return t.hidden ? null : t.innerText; });
      assert(porClic && /^Lunes 5 de octubre de 2026\n/.test(porClic), `un clic sin mouse no abre la ayuda: ${JSON.stringify(porClic)}`);
      await cel.tap('#tabla-ventas');
      await esperar(80);
      assert(await cel.evaluate(() => document.getElementById('va-tip').hidden), 'la ayuda no se cierra al tocar fuera');
    } finally {
      await cel.close().catch(() => {});
    }
  });

  // ─── Por canal y por colonia ──────────────────────────────────────────────
  const cargarColonias = (pg = page) => { conjunto = 'colonias'; previo = 'colonias'; return cargarRango('2026-10-01', '2026-10-31', 17, pg); };
  const leerTabla = (sel, pg = page) => pg.$$eval(`${sel} tbody tr`, trs => trs.map(tr => ({
    canal: tr.dataset.canal || '', clase: tr.className, visible: getComputedStyle(tr).display !== 'none',
    celdas: [...tr.children].map(td => td.innerText.trim()),
  })));
  const pct = (texto) => Math.round(Number(String(texto).replace('%', '')) * 10);

  await t('P17. ventas por canal: lo que dice el servidor, Σ venta = tarjeta y los % suman 100', async () => {
    await cargarColonias();
    const srv = esperado(OCT).por_canal;
    const filas = await leerTabla('#va-canales');
    assert(filas.length === srv.length && srv.length === 3, `renglones: ${filas.length} (servidor ${srv.length})`);
    // De mayor a menor venta: el mostrador junta «pos» y «presencial».
    assert(filas.map(f => f.celdas[0]).join() === 'Mostrador,Tienda en línea,WhatsApp', `orden: ${filas.map(f => f.celdas[0])}`);
    filas.forEach((f, i) => {
      const s = srv[i];
      assert(f.canal === s.canal && f.celdas[0] === s.etiqueta, `renglón ${i}: ${f.celdas[0]} ≠ ${s.etiqueta}`);
      assert(Number(f.celdas[1]) === s.pedidos, `${s.etiqueta}: pedidos ${f.celdas[1]} ≠ ${s.pedidos}`);
      assert(pct(f.celdas[2]) === Math.round(s.pct_pedidos * 10), `${s.etiqueta}: % pedidos ${f.celdas[2]} ≠ ${s.pct_pedidos}`);
      assert(centavos(f.celdas[3]) === c(s.venta), `${s.etiqueta}: venta ${f.celdas[3]} ≠ ${s.venta}`);
      assert(pct(f.celdas[5]) === Math.round(s.pct_venta * 10), `${s.etiqueta}: % venta ${f.celdas[5]} ≠ ${s.pct_venta}`);
      assert(centavos(f.celdas[6]) === c(s.ticket_promedio), `${s.etiqueta}: ticket ${f.celdas[6]} ≠ ${s.ticket_promedio}`);
    });
    const v = await leer();
    assert(filas.reduce((s, f) => s + centavos(f.celdas[3]), 0) === centavos(v.total), `Σ venta por canal ≠ tarjeta ${v.total}`);
    assert(filas.reduce((s, f) => s + Number(f.celdas[1]), 0) === Number(v.pedidos), 'Σ pedidos por canal ≠ tarjeta Pedidos');
    assert(filas.reduce((s, f) => s + pct(f.celdas[5]), 0) === 1000, `% venta: ${filas.map(f => f.celdas[5])}`);
    assert(filas.reduce((s, f) => s + pct(f.celdas[2]), 0) === 1000, `% pedidos: ${filas.map(f => f.celdas[2])}`);
  });

  await t('P18. colonias: 10 a la vista, «Ver las 12», % sobre las que tienen colonia, vs. ant. y «sin colonia» aparte con su motivo', async () => {
    const srv = esperado(OCT).por_colonia;
    let filas = await leerTabla('#va-colonias');
    assert(filas.length === 12 && srv.colonias.length === 12, `renglones: ${filas.length} (servidor ${srv.colonias.length})`);
    assert(filas.filter(f => f.visible).length === 10, `a la vista: ${filas.filter(f => f.visible).length}`);
    assert(filas[0].celdas.slice(0, 3).join('|') === '1|Centro|2', `primero: ${filas[0].celdas}`);
    assert(filas[1].celdas.slice(0, 3).join('|') === '2|Las Fuentes|2', `segundo: ${filas[1].celdas}`);
    assert(!filas.some(f => /zona norte/i.test(f.celdas[1])), 'la zona que copió la tienda salió como colonia');
    srv.colonias.forEach((s, i) => {
      assert(filas[i].celdas[1] === s.colonia && Number(filas[i].celdas[2]) === s.pedidos, `renglón ${i}: ${filas[i].celdas} ≠ ${JSON.stringify(s)}`);
      assert(pct(filas[i].celdas[4]) === Math.round(s.pct_con_colonia * 10) && centavos(filas[i].celdas[5]) === c(s.venta), `renglón ${i}: ${filas[i].celdas}`);
    });
    // Los % son sobre los envíos con colonia: las colonias solas suman 100.
    assert(filas.reduce((s, f) => s + pct(f.celdas[4]), 0) === 1000, `% envíos: ${filas.map(f => f.celdas[4])}`);
    // Contra septiembre: Centro 3 → 2, Las Fuentes 0 → 2, Roma 1 → 1.
    const vs = (nombre) => filas.find(f => f.celdas[1] === nombre).celdas[6];
    assert(vs('Centro') === '▼ 1' && vs('Las Fuentes') === '▲ 2' && vs('Roma') === '=', `vs. ant.: ${vs('Centro')} | ${vs('Las Fuentes')} | ${vs('Roma')}`);
    const tip = await page.$eval('#va-colonias tbody tr:first-child .va-cambio [data-tip]', e => e.getAttribute('data-tip'));
    assert(tip === 'En septiembre: 3 envíos', `ayuda de vs. ant.: ${tip}`);
    assert(await page.$eval('#va-colonias tbody tr:first-child .va-cambio', e => e.classList.contains('va-baja')), 'una baja no se pinta como baja');
    // «Sin colonia» fuera de la tabla, con el motivo y el canal de cada uno.
    const sin = await page.$eval('#va-sin-colonia', e => ({ titulo: e.querySelector('b').innerText, items: [...e.querySelectorAll('li')].map(li => [li.dataset.motivo, li.innerText]) }));
    assert(sin.titulo === 'Sin colonia: 2 envíos (12.5% de todos los envíos)', `sin colonia: ${sin.titulo}`);
    assert(JSON.stringify(sin.items) === JSON.stringify([
      ['solo_zona', 'Solo eligió la zona de envío: 1 (Tienda en línea 1)'],
      ['sin_colonia', 'La dirección no dice la colonia: 1 (WhatsApp 1)'],
    ]), `motivos: ${JSON.stringify(sin.items)}`);
    const dom = await page.$eval('#pos-domicilios', e => Number(e.textContent));
    assert(filas.reduce((s, f) => s + Number(f.celdas[2]), 0) + srv.sin_colonia.pedidos === dom && dom === 16, `Σ envíos + sin colonia ≠ Domicilios (${dom})`);
    const boton = await page.$('#va-colonias .va-ver-todas');
    assert(boton && (await boton.evaluate(b => b.textContent)) === 'Ver las 12 colonias', 'sin botón para ver todas');
    await boton.click();
    filas = await leerTabla('#va-colonias');
    assert(filas.every(f => f.visible), 'al ver todas sigue habiendo colonias ocultas');
    assert(await boton.evaluate(b => b.textContent === 'Ver menos' && b.getAttribute('aria-expanded') === 'true'), 'el botón no cambió');
    await boton.click();
    assert((await leerTabla('#va-colonias')).filter(f => f.visible).length === 10, '«Ver menos» no volvió a 10');
    const nota = await page.$eval('#va-colonias .va-nota', e => e.innerText);
    assert(/^14 de 16 envíos con colonia; el % es sobre esos 14\./.test(nota), `nota: ${nota}`);
    assert(/2 se leyeron de la dirección escrita/.test(nota), `leídas del texto: ${nota}`);
    assert(/vs\. ant\.: envíos de más o de menos que en septiembre\./.test(nota), `qué compara: ${nota}`);
    assert(/«Solo eligió la zona»: .*«Envíos por zona»/.test(nota), `por qué faltan las de la tienda: ${nota}`);
  });

  await t('P19. una colonia con HTML se pinta como texto (la escribe el cliente)', async () => {
    const r = await page.evaluate(() => ({
      xss: window.__xss, img: document.querySelectorAll('#ventas-analisis img').length,
      texto: [...document.querySelectorAll('#va-colonias tbody tr')].map(tr => tr.children[1].textContent),
    }));
    assert(r.xss === undefined && r.img === 0, `se ejecutó o se insertó HTML: ${JSON.stringify(r)}`);
    // Escrita toda en minúsculas, se muestra con mayúscula inicial como cualquier colonia.
    assert(r.texto.some(x => x.toLowerCase() === '<img src=x onerror="window.__xss=1">'), `no aparece como texto: ${r.texto}`);
  });

  await t('P20. el CSV trae la colonia al final, la misma de la tarjeta; vacía si no es envío', async () => {
    const csv = await page.evaluate(async () => {
      const BlobReal = window.Blob; let txt = '';
      window.Blob = function (p, o) { txt = p.join(''); return new BlobReal(p, o); };
      const clicReal = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () {};
      try { await exportarCSV(); } finally { window.Blob = BlobReal; HTMLAnchorElement.prototype.click = clicReal; }
      return txt;
    });
    const lineas = csv.replace(/^﻿/, '').trim().split('\n').map(l => l.match(/"((?:[^"]|"")*)"/g).map(x => x.slice(1, -1).replace(/""/g, '"')));
    assert(lineas[0].at(-1) === 'Colonia' && lineas[0][11] === 'Total', `cabecera: ${lineas[0]}`);
    const de = (folio) => lineas.find(l => l[1] === folio);
    assert(de('XAB-3050')[12] === 'Centro', `WhatsApp del formulario: ${de('XAB-3050')}`);
    assert(de('XAB-3052')[12] === 'Las Fuentes', `WhatsApp que la nombra: ${de('XAB-3052')}`);
    assert(de('XAB-3051')[12] === '' && de('XAB-3053')[12] === '', 'sin colonia o para recoger no van vacíos');
    assert(de('XAB-3054')[12] === '', `la zona copiada salió como colonia en el CSV: ${de('XAB-3054')}`);
    const v = await leer();
    assert(lineas.slice(1).reduce((s, l) => s + centavos(l[11]), 0) === centavos(v.total), 'Σ Total del CSV ≠ tarjeta');
  });

  await t('P21. en celular (375 px) las tarjetas de canal, colonias y zonas caben sin desbordar la página', async () => {
    const cel = await navegador.newPage();
    try {
      cel.on('pageerror', e => erroresPagina.push(`celular: ${e.message}`));
      await cel.setViewport({ width: 375, height: 812, isMobile: true, hasTouch: true });
      await cel.goto(`http://localhost:${puerto}/app#ventas`, { waitUntil: 'networkidle2' });
      await cel.waitForFunction(() => typeof cargarVentas === 'function');
      await cel.evaluate(() => mostrarTab('ventas'));
      await cel.waitForFunction(() => !/Cargando/.test(document.getElementById('ventas-body').innerText));
      await cargarColonias(cel);
      await cel.evaluate(() => document.querySelector('#va-colonias .va-ver-todas').click());
      const m = await cel.evaluate(() => ({
        pagina: document.documentElement.scrollWidth, vista: innerWidth,
        scrolls: ['#va-canales', '#va-colonias', '#va-zonas'].map(s => { const e = document.querySelector(`${s} .va-scroll`); return [e.scrollWidth, e.clientWidth]; }),
        tarjetas: ['#va-canales', '#va-colonias', '#va-zonas'].map(s => document.querySelector(s).getBoundingClientRect().right <= innerWidth + 0.5),
        ticket: getComputedStyle(document.querySelector('#va-canales td.va-ancho')).display,
        mini: getComputedStyle(document.querySelector('#va-colonias .va-mini')).display,
      }));
      assert(m.pagina <= m.vista, `la página desborda: ${m.pagina} > ${m.vista}`);
      assert(m.scrolls.every(([s, w]) => s <= w + 1), `alguna tabla no cabe: ${JSON.stringify(m.scrolls)}`);
      assert(m.tarjetas.every(Boolean), `alguna tarjeta se sale: ${m.tarjetas}`);
      assert(m.ticket === 'none' && m.mini !== 'none', `celular: ticket ${m.ticket}, mini ${m.mini}`);
    } finally {
      await cel.close().catch(() => {});
    }
  });

  await t('P22. envíos por zona: la zona que la tienda copió en la colonia aparece aquí; Σ = Domicilios y los % suman 100', async () => {
    await cargarColonias();
    const srv = esperado(OCT).por_zona;
    const filas = await leerTabla('#va-zonas');
    assert(filas.length === 2 && srv.zonas.length === 1, `renglones: ${filas.length}`);
    assert(filas[0].celdas[0] === 'Zona Norte' && Number(filas[0].celdas[1]) === 2, `zona: ${filas[0].celdas}`);
    assert(centavos(filas[0].celdas[4]) === 4000 && filas[0].celdas[5] === '▲ 1', `envío cobrado y vs. ant.: ${filas[0].celdas}`);
    const sinZona = filas[1];
    assert(/va-sin-fila/.test(sinZona.clase) && sinZona.celdas[0] === 'Sin zona' && Number(sinZona.celdas[1]) === srv.sin_zona.pedidos, `sin zona: ${sinZona.celdas}`);
    assert(sinZona.celdas[5] === '▲ 10', `sin zona vs. ant.: ${sinZona.celdas}`);
    const dom = await page.$eval('#pos-domicilios', e => Number(e.textContent));
    assert(filas.reduce((s, f) => s + Number(f.celdas[1]), 0) === dom, `Σ envíos por zona ≠ Domicilios (${dom})`);
    assert(filas.reduce((s, f) => s + pct(f.celdas[3]), 0) === 1000, `% envíos: ${filas.map(f => f.celdas[3])}`);
    assert(/La zona fija la tarifa/.test(await page.$eval('#va-zonas .va-nota', e => e.innerText)), 'sin nota de qué es la zona');
    // Un negocio sin zonas no ve la tarjeta.
    previo = 'chico';
    await cargarOctubre();
    assert(!(await page.$('#va-zonas')), 'sin zonas salió la tarjeta de zonas');
  });

  // ─── Formas de escribir una colonia y las que se parecen ──────────────────
  const cargarVariantes = (pg = page) => { conjunto = 'variantes'; previo = 'vacio'; return cargarRango('2026-10-01', '2026-10-31', 17, pg); };
  const decisionesEnviadas = () => PETICIONES.filter(p => p.url === '/api/reportes/colonias/decisiones');
  const leerColonias = (pg = page) => pg.$$eval('#va-colonias tbody tr', trs => trs.map(tr => ({
    clave: tr.dataset.clave,
    nombre: tr.children[1].firstChild.textContent.trim(),
    envios: Number(tr.children[2].innerText.trim()),
    variantes: tr.querySelector('.va-variantes')?.innerText.replace(/\s+/g, ' ').trim() || '',
    separar: [...tr.querySelectorAll('.va-separar')].map(b => b.dataset.de),
  })));
  const sugerencias = (pg = page) => pg.$$eval('#va-posibles-duplicados li', lis => lis.map(li => li.querySelector('span').innerText.trim()));
  // Un clic que guarda una decisión: espera el POST y el reporte nuevo.
  async function decidir(selector, pg = page) {
    const antes = consultas().length, posts = decisionesEnviadas().length;
    await pg.$eval(selector, b => b.click());
    for (let i = 0; i < 100 && (decisionesEnviadas().length === posts || consultas().length === antes); i++) await esperar(30);
    await pg.waitForFunction(() => !/Cargando/.test(document.getElementById('ventas-body').innerText));
    await esperar(60);
    return decisionesEnviadas().at(-1)?.cuerpo;
  }

  await t('P23. las formas de escribir una colonia van en un renglón que dice cómo más se escribió; la × la separa', async () => {
    DECISIONES = [];
    await cargarVariantes();
    const srv = esperado(OCT).por_colonia;
    let filas = await leerColonias();
    assert(filas.length === srv.colonias.length && filas.length === 8, `renglones: ${filas.length}`);
    assert(filas[0].nombre === 'Vista Serena' && filas[0].envios === 5, `primero: ${JSON.stringify(filas[0])}`);
    assert(filas[0].variantes === 'También escrita: Bista Serena (1)×, Vistaserena (1)×', `variantes: ${filas[0].variantes}`);
    assert(filas.slice(1).every(f => !f.variantes), 'otra colonia trae variantes');
    const dom = await page.$eval('#pos-domicilios', e => Number(e.textContent));
    assert(filas.reduce((s, f) => s + f.envios, 0) === dom && dom === 17, `Σ envíos ≠ Domicilios (${dom})`);
    const tip = await ayudaDe(await page.$('#va-colonias .va-separar[data-de="bista serena"]'));
    assert(tip === 'No es la misma: contar «Bista Serena» aparte', `ayuda de la ×: ${tip}`);
    const cuerpo = await decidir('#va-colonias .va-separar[data-de="bista serena"]');
    assert(JSON.stringify(cuerpo) === JSON.stringify({ accion: 'distintas', de: 'bista serena', a: 'vista serena', de_nombre: 'Bista Serena', a_nombre: 'Vista Serena' }),
      `lo que mandó: ${JSON.stringify(cuerpo)}`);
    filas = await leerColonias();
    const vs = filas.find(f => f.clave === 'vista serena'), bs = filas.find(f => f.clave === 'bista serena');
    assert(vs.envios === 4 && vs.variantes === 'También escrita: Vistaserena (1)×', `Vista Serena: ${JSON.stringify(vs)}`);
    assert(bs && bs.envios === 1, `Bista Serena no quedó aparte: ${JSON.stringify(filas)}`);
    const guardadas = await page.$$eval('#va-decisiones li', lis => lis.map(li => li.firstChild.textContent.trim()));
    assert(JSON.stringify(guardadas) === JSON.stringify(['«Bista Serena» y «Vista Serena» son distintas']), `guardadas: ${guardadas}`);
    assert((await page.$eval('#va-colonias .va-nota', e => e.innerText)).includes('Los pedidos no se cambian.'), 'la nota no dice que los pedidos no cambian');
  });

  await t('P24. «¿Son la misma colonia?»: Unir, Son distintas y Deshacer; lo abierto sigue abierto', async () => {
    DECISIONES = [];
    await cargarVariantes();
    let s = await sugerencias();
    assert(s.length === 3 && s[0] === '«Las Puentes» (2 envíos) y «Las Fuentes» (3 envíos)', `sugerencias: ${JSON.stringify(s)}`);
    assert(s.includes('«Fidalgo» (1 envío) y «Hidalgo» (2 envíos)'), `sin Hidalgo/Fidalgo: ${JSON.stringify(s)}`);
    const unir = '#va-posibles-duplicados li[data-de="las puentes"] .va-unir';
    assert(await page.$eval(unir, b => b.textContent) === 'Unir en «Las Fuentes»', 'el botón no dice en cuál se une');
    let cuerpo = await decidir(unir);
    assert(cuerpo.accion === 'unir' && cuerpo.de === 'las puentes' && cuerpo.a === 'las fuentes', `unir: ${JSON.stringify(cuerpo)}`);
    let filas = await leerColonias();
    const lf = filas.find(f => f.clave === 'las fuentes');
    assert(lf.envios === 5 && lf.variantes === 'También escrita: Las Puentes (2, unida a mano)' && !lf.separar.length, `Las Fuentes: ${JSON.stringify(lf)}`);
    assert(!filas.some(f => f.clave === 'las puentes'), 'Las Puentes sigue aparte');
    s = await sugerencias();
    assert(s.length === 2 && !s.some(x => /Puentes/.test(x)), `la sugerencia unida sigue: ${JSON.stringify(s)}`);
    // Abre «Decisiones guardadas» y decide otra: tiene que seguir abierto.
    await page.$eval('#va-decisiones', d => { d.open = true; });
    cuerpo = await decidir('#va-posibles-duplicados li[data-de="fidalgo"] .va-distintas');
    assert(cuerpo.accion === 'distintas' && cuerpo.de === 'fidalgo' && cuerpo.a === 'hidalgo', `distintas: ${JSON.stringify(cuerpo)}`);
    assert(await page.$eval('#va-decisiones', d => d.open), '«Decisiones guardadas» se cerró al recargar');
    s = await sugerencias();
    assert(s.length === 1 && /O'Neil/.test(s[0]), `quedan: ${JSON.stringify(s)}`);
    filas = await leerColonias();
    assert(filas.some(f => f.clave === 'fidalgo') && filas.some(f => f.clave === 'hidalgo'), '«Son distintas» unió algo');
    const guardadas = await page.$$eval('#va-decisiones li', lis => lis.map(li => li.firstChild.textContent.trim()));
    assert(JSON.stringify(guardadas) === JSON.stringify(['«Fidalgo» y «Hidalgo» son distintas', '«Las Puentes» se cuenta como «Las Fuentes»']),
      `guardadas: ${JSON.stringify(guardadas)}`);
    cuerpo = await decidir('#va-decisiones li:nth-child(2) button');
    assert(cuerpo.accion === 'deshacer' && cuerpo.de === 'las puentes' && cuerpo.a === 'las fuentes', `deshacer: ${JSON.stringify(cuerpo)}`);
    filas = await leerColonias();
    assert(filas.find(f => f.clave === 'las puentes')?.envios === 2 && filas.find(f => f.clave === 'las fuentes').envios === 3, 'deshacer no separó');
    assert((await sugerencias()).some(x => /Puentes/.test(x)), 'deshecha la unión, la sugerencia no volvió');
  });

  await t('P25. «Unir otras dos colonias» junta las que elijas; la misma dos veces no se manda', async () => {
    DECISIONES = [];
    await cargarVariantes();
    await page.$eval('#va-unir-mano', d => { d.open = true; });
    const opciones = await page.$$eval('#va-unir-de option', os => os.map(o => o.textContent));
    assert(opciones.length === 9 && opciones[0] === 'Elige…' && opciones[1] === 'Fidalgo (1)', `opciones: ${JSON.stringify(opciones)}`);
    const valores = await page.$$eval('#va-unir-de, #va-unir-a', ss => ss.map(s => s.value));
    assert(JSON.stringify(valores) === '["",""]', `las listas no empiezan vacías: ${JSON.stringify(valores)}`);
    const posts = decisionesEnviadas().length;
    let antes = dialogos.length;
    await page.$eval('#va-unir-mano button', b => b.click());
    await esperar(150);
    assert(decisionesEnviadas().length === posts && dialogos.slice(antes).includes('Elige las dos colonias.'), 'mandó sin elegir');
    await page.select('#va-unir-de', 'roma');
    antes = dialogos.length;
    await page.$eval('#va-unir-mano button', b => b.click());
    await esperar(150);
    assert(decisionesEnviadas().length === posts && dialogos.slice(antes).includes('Elige las dos colonias.'), 'mandó con una sola colonia');
    await page.select('#va-unir-a', 'roma');
    const antesDialogos = dialogos.length;
    await page.$eval('#va-unir-mano button', b => b.click());
    await esperar(150);
    assert(decisionesEnviadas().length === posts && dialogos.slice(antesDialogos).includes('Elige dos colonias distintas.'), 'mandó la misma colonia dos veces');
    await page.select('#va-unir-a', 'hidalgo');
    const cuerpo = await decidir('#va-unir-mano button');
    assert(JSON.stringify(cuerpo) === JSON.stringify({ accion: 'unir', de: 'roma', a: 'hidalgo', de_nombre: 'Roma', a_nombre: 'Hidalgo' }), `unir: ${JSON.stringify(cuerpo)}`);
    const hid = (await leerColonias()).find(f => f.clave === 'hidalgo');
    assert(hid.envios === 3 && hid.variantes === 'También escrita: Roma (1, unida a mano)', `Hidalgo: ${JSON.stringify(hid)}`);
    assert(await page.$eval('#va-unir-mano', d => d.open), '«Unir otras dos colonias» se cerró al recargar');
  });

  await t('P26. nombres con apóstrofo o con HTML viajan y se pintan como texto', async () => {
    DECISIONES = [];
    await cargarVariantes();
    const sel = `#va-posibles-duplicados li[data-de="jardin de o neil"]`;
    const datos = await page.$eval(`${sel} .va-unir`, b => [b.dataset.deNombre, b.dataset.aNombre]);
    assert(JSON.stringify(datos) === JSON.stringify(["Jardin de O'Neil", "Jardín de O'Neill"]), `datos: ${JSON.stringify(datos)}`);
    const cuerpo = await decidir(`${sel} .va-unir`);
    assert(cuerpo.de_nombre === "Jardin de O'Neil" && cuerpo.a_nombre === "Jardín de O'Neill", `nombres: ${JSON.stringify(cuerpo)}`);
    // Una decisión guardada con HTML en el nombre (lo escribió un cliente).
    DECISIONES = [{ tipo: 'distintas', de: 'zzz', a: 'yyy', de_nombre: '<img src=x onerror="window.__xss2=1">', a_nombre: 'Otra"><b>x</b>', en: null }, ...DECISIONES];
    await cargarVariantes();
    const r = await page.evaluate(() => ({
      xss: window.__xss2, img: document.querySelectorAll('#ventas-analisis img').length, negritas: document.querySelectorAll('#va-decisiones li b').length,
      texto: document.querySelector('#va-decisiones li').firstChild.textContent.trim(),
      boton: document.querySelector('#va-decisiones li button').dataset.deNombre,
    }));
    assert(r.xss === undefined && r.img === 0 && r.negritas === 0, `se insertó HTML: ${JSON.stringify(r)}`);
    assert(r.texto === '«<img src=x onerror="window.__xss2=1">» y «Otra"><b>x</b>» son distintas', `texto: ${r.texto}`);
    assert(r.boton === '<img src=x onerror="window.__xss2=1">', `data-de-nombre: ${r.boton}`);
  });

  await t('P27. si el servidor no guarda, se avisa y los botones vuelven a servir', async () => {
    DECISIONES = [];
    await cargarVariantes();
    fallarDecision = true;
    const antes = dialogos.length, consultasAntes = consultas().length;
    try {
      await page.$eval('#va-posibles-duplicados li[data-de="fidalgo"] .va-distintas', b => b.click());
      for (let i = 0; i < 60 && dialogos.length === antes; i++) await esperar(30);
    } finally { fallarDecision = false; }
    assert(dialogos.slice(antes).includes('No se pudo guardar la decisión'), `aviso: ${JSON.stringify(dialogos.slice(antes))}`);
    await esperar(50);
    assert(consultas().length === consultasAntes, 'recargó el reporte aunque no se guardó');
    const deshabilitados = await page.$$eval('#va-colonias button', bs => bs.filter(b => b.disabled).length);
    assert(deshabilitados === 0, `${deshabilitados} botones quedaron deshabilitados`);
    assert((await sugerencias()).length === 3, 'la sugerencia desapareció sin guardarse');
  });

  await t('P28. en celular (375 px) variantes, sugerencias y decisiones caben sin desbordar la página', async () => {
    const cel = await navegador.newPage();
    try {
      cel.on('pageerror', e => erroresPagina.push(`celular: ${e.message}`));
      await cel.setViewport({ width: 375, height: 812, isMobile: true, hasTouch: true });
      await cel.goto(`http://localhost:${puerto}/app#ventas`, { waitUntil: 'networkidle2' });
      await cel.waitForFunction(() => typeof cargarVentas === 'function');
      await cel.evaluate(() => mostrarTab('ventas'));
      await cel.waitForFunction(() => !/Cargando/.test(document.getElementById('ventas-body').innerText));
      DECISIONES = [{ tipo: 'unir', de: 'las puentes', a: 'las fuentes', de_nombre: 'Las Puentes', a_nombre: 'Las Fuentes', en: null }];
      await cargarVariantes(cel);
      await cel.evaluate(() => document.querySelectorAll('#va-colonias details').forEach(d => { d.open = true; }));
      const m = await cel.evaluate(() => ({
        pagina: document.documentElement.scrollWidth, vista: innerWidth,
        bloques: ['#va-posibles-duplicados', '#va-unir-mano', '#va-decisiones', '#va-colonias'].map(s => document.querySelector(s)?.getBoundingClientRect().right ?? -1),
        tabla: (() => { const e = document.querySelector('#va-colonias .va-scroll'); return [e.scrollWidth, e.clientWidth]; })(),
      }));
      assert(m.pagina <= m.vista, `la página desborda: ${m.pagina} > ${m.vista}`);
      assert(m.bloques.every(x => x > 0 && x <= m.vista + 0.5), `algún bloque se sale o falta: ${JSON.stringify(m.bloques)}`);
      assert(m.tabla[0] <= m.tabla[1] + 1, `la tabla de colonias no cabe: ${m.tabla}`);
    } finally {
      DECISIONES = [];
      await cel.close().catch(() => {});
    }
  });

  await t('P16. sin errores de JavaScript en toda la corrida', async () => {
    assert(!erroresPagina.length, erroresPagina.join(' | '));
  });
} finally {
  await navegador.close().catch(() => {});
  server.close();
}

console.log(`\nRESULTADO: ${pasadas} pasadas, ${fallidas} fallidas de ${pasadas + fallidas}`);
if (fallidas) { console.log('Fallos:\n  · ' + fallos.join('\n  · ')); process.exit(1); }
process.exit(0);
