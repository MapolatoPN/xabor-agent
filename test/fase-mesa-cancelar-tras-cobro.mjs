// Quitar un platillo nunca deja la cuenta con más cobrado que consumo.
//
// Reporte del 28-nov-2026: una mesa que no se podía cerrar ni cancelar. Se
// registró un abono por toda la cuenta y después se cancelaron sus platillos.
// Quedó con total $0 y $374 cobrados. Cerrar pedía saldo cero (o la pantalla
// solo ofrecía liberar) y liberar se negaba porque había cobros. El «Revertir»
// existía, pero solo dentro de Dividir cuenta. Un cobro por consumo ya ataba
// sus platillos (ITEM_TIENE_COBRO); un abono o una parte igual no.
//
// Ahora: cancelar, quitar o bajar la cantidad se rechaza con CUENTA_YA_COBRADA
// si lo que queda no alcanza para lo ya cobrado, y la cuenta que ya quedó así
// muestra el aviso con «Revertir cobro» directo.
//
// Uso: DATABASE_URL=... (y el resto de variables de las suites) node test/fase-mesa-cancelar-tras-cobro.mjs
// CASOS=1,2,... corre solo esos casos de API (las pantallas siempre corren).
import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import assert from 'assert';
import puppeteer from 'puppeteer';
import { arrancarServidor } from './lib-servidor.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PUERTO = process.env.TEST_PORT_CANCELAR_COBRO || '4964';
const { pool } = await import('../src/services/database.js');
const { crearTokenSesion } = await import('../src/services/session.js');
for (const m of ['101_restaurante_cancelaciones_autorizadas.sql', '102_restaurante_liberar_mesa.sql']) {
  await pool.query(readFileSync(join(__dirname, '..', 'migrations', m), 'utf8'));
}

const SOLO = process.env.CASOS ? new Set(process.env.CASOS.split(',').map(s => s.trim())) : null;
let pasadas = 0, fallidas = 0;
const fallos = [];
async function t(cat, nombre, fn) {
  const num = nombre.split('.')[0];
  if (SOLO && cat !== 'PANTALLA' && !SOLO.has(num)) return;
  try { await fn(); console.log(`  OK  [${cat}] ${nombre}`); pasadas++; }
  catch (e) { console.log(`FALLO [${cat}] ${nombre}: ${e.message}`); fallidas++; fallos.push(`[${cat}] ${nombre}: ${e.message}`); }
}

const SLUG = 'cancelar-tras-cobro-prueba';
async function limpiar() {
  const { rows } = await pool.query(`SELECT id FROM negocios WHERE slug = $1`, [SLUG]);
  if (!rows.length) return;
  const id = rows[0].id;
  const q = (sql) => pool.query(sql, [id]).catch(() => {});
  await q(`DELETE FROM restaurante_cuenta_bitacora WHERE negocio_id = $1`);
  await q(`DELETE FROM restaurante_item_eventos WHERE negocio_id = $1`);
  await q(`DELETE FROM restaurante_cuenta_porciones WHERE cuenta_id IN (SELECT id FROM restaurante_cuentas WHERE negocio_id = $1)`);
  await q(`DELETE FROM restaurante_cuenta_pagos WHERE cuenta_id IN (SELECT id FROM restaurante_cuentas WHERE negocio_id = $1)`);
  await q(`DELETE FROM restaurante_cuenta_items WHERE negocio_id = $1`);
  await q(`DELETE FROM restaurante_precuentas WHERE negocio_id = $1`);
  await q(`DELETE FROM restaurante_cuentas WHERE negocio_id = $1`);
  await q(`DELETE FROM pedidos_activos WHERE negocio_id = $1`);
  await q(`DELETE FROM pedido_emisiones WHERE negocio_id = $1`);
  await q(`DELETE FROM compras_reales WHERE negocio_id = $1`);
  await q(`DELETE FROM metodos_pago WHERE negocio_id = $1`);
  await q(`DELETE FROM negocio_modulos WHERE negocio_id = $1`);
  await q(`DELETE FROM usuario_negocios WHERE negocio_id = $1`);
  await q(`DELETE FROM usuarios WHERE negocio_id = $1`);
  await q(`DELETE FROM negocios WHERE id = $1`);
}
await limpiar();

const { rows: [neg] } = await pool.query(`INSERT INTO negocios (nombre, slug) VALUES ('Cancelar Tras Cobro', $1) RETURNING id`, [SLUG]);
const N = neg.id;
for (const m of ['restaurante', 'pos', 'caja', 'usuarios']) {
  await pool.query(`INSERT INTO negocio_modulos (negocio_id, modulo, estado) VALUES ($1,$2,'activo')`, [N, m]);
}
await pool.query(`INSERT INTO metodos_pago (negocio_id, tipo, habilitado, orden) VALUES ($1,'efectivo',TRUE,0), ($1,'terminal',TRUE,1)`, [N]);
await pool.query(`INSERT INTO configuracion (negocio_id, clave, valor) VALUES ($1,'restaurante_num_mesas','30')
                  ON CONFLICT DO NOTHING`, [N]).catch(() => {});
const persona = async (nombre, rol) => {
  const { rows: [u] } = await pool.query(
    `INSERT INTO usuarios (negocio_id, nombre, email, password_hash) VALUES ($1,$2,$3,'x') RETURNING id`,
    [N, nombre, `cobro-${rol}-${Math.random().toString(36).slice(2)}@test.local`]);
  await pool.query(`INSERT INTO usuario_negocios (usuario_id, negocio_id, rol) VALUES ($1,$2,$3)`, [u.id, N, rol]);
  return u.id;
};
const ADMIN = await persona('Ana Admin', 'admin');
const STAFF = await persona('Sara Staff', 'staff');

const srv = await arrancarServidor({ PORT: PUERTO }, { timeoutMs: 30000 });
const galleta = (id, rol) => `xabor_sesion=${encodeURIComponent(crearTokenSesion({ usuarioId: id, negocioId: N, rol }))}`;
async function api(path, { cookie = galleta(ADMIN, 'admin'), method = 'GET', body } = {}) {
  const r = await fetch(srv.base + path, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: body !== undefined ? JSON.stringify(body) : undefined });
  let json = null; try { json = await r.json(); } catch {}
  return { status: r.status, body: json };
}
// Un 500 trae la cola del servidor: el JSON solo dice «Error interno».
const ok = (r, status = 200) => {
  assert.strictEqual(r.status, status, JSON.stringify(r.body) + (r.status >= 500 ? `\n${srv.obtenerSalida().slice(-1200)}` : ''));
  return r.body;
};
async function abrir(mesa) {
  const r = ok(await api('/api/restaurante/mesas/abrir', { method: 'POST', body: { mesa, personas: 2 } }), 201);
  return r.id || r.cuenta?.id;
}
const agregar = (c, items) => api(`/api/restaurante/cuentas/${c}/items`, { method: 'POST', body: { items } }).then(r => ok(r));
const enviar = (c) => api(`/api/restaurante/cuentas/${c}/comanda`, { method: 'POST' }).then(r => ok(r));
const pagar = (c, monto) => api(`/api/restaurante/cuentas/${c}/pagos`, { method: 'POST', body: { metodo: 'efectivo', monto } }).then(r => ok(r));
const cancelar = (c, itemId, extra = {}) => api(`/api/restaurante/cuentas/${c}/items/${itemId}/cancelar`, { method: 'POST', body: { motivo_codigo: 'error_captura', ...extra } });
const cuenta = async (c) => ok(await api(`/api/restaurante/cuentas/${c}`));
const renglon = async (c, producto) => (await cuenta(c)).items.find(i => i.producto === producto && i.estado !== 'cancelado');
const vivos = async (c) => (await pool.query(
  `SELECT producto, cantidad FROM restaurante_cuenta_items WHERE cuenta_id = $1 AND estado <> 'cancelado' ORDER BY producto`, [c])).rows;
const eventos = async (c) => (await pool.query(`SELECT count(*)::int AS n FROM restaurante_item_eventos WHERE cuenta_id = $1`, [c])).rows[0].n;
const yaCobrada = (r, cobrado, queda) => {
  assert.strictEqual(r.status, 409, JSON.stringify(r.body));
  assert.strictEqual(r.body.code, 'CUENTA_YA_COBRADA');
  assert.ok(r.body.error.includes(`$${cobrado} cobrados`) && r.body.error.includes(`quedaría en $${queda}`), r.body.error);
  assert.ok(/revierte el cobro/.test(r.body.error), 'dice qué hacer');
};

// ═══════════ Servidor ═══════════
await t('CANCELAR', '1. con la cuenta pagada por abono, cancelar lo que ya se cobró se rechaza y no toca nada', async () => {
  const c = await abrir(1);
  await agregar(c, [{ producto: 'Hotcakes', cantidad: 1, precio_unitario: 179 }, { producto: 'Chilaquiles', cantidad: 1, precio_unitario: 195 }]);
  await enviar(c);
  await pagar(c, 374);
  const antes = await eventos(c);
  yaCobrada(await cancelar(c, (await renglon(c, 'Hotcakes')).id), '374.00', '195.00');
  assert.deepStrictEqual((await vivos(c)).map(i => i.producto), ['Chilaquiles', 'Hotcakes'], 'los dos siguen en la cuenta');
  assert.strictEqual(await eventos(c), antes, 'no se registró ninguna cancelación');
  const cta = await cuenta(c);
  assert.deepStrictEqual([cta.total, cta.pagado, cta.saldo], [374, 374, 0]);
});
await t('CANCELAR', '2. revertir el cobro destraba: se cancela, se libera la mesa y no nace venta', async () => {
  const { rows: [c] } = await pool.query(`SELECT id FROM restaurante_cuentas WHERE negocio_id = $1 AND mesa_numero = 1 AND estado = 'abierta'`, [N]);
  const cobroId = (await cuenta(c.id)).pagos[0].cobro_id;
  ok(await api(`/api/restaurante/cuentas/${c.id}/cobros/${cobroId}/revertir`, { method: 'POST', body: { motivo: 'se cancela la orden' } }));
  for (const p of ['Hotcakes', 'Chilaquiles']) ok(await cancelar(c.id, (await renglon(c.id, p)).id));
  ok(await api(`/api/restaurante/cuentas/${c.id}/liberar`, { method: 'POST', body: { motivo_codigo: 'todo_cancelado' } }));
  const { rows: [fila] } = await pool.query(`SELECT estado, venta_folio FROM restaurante_cuentas WHERE id = $1`, [c.id]);
  assert.deepStrictEqual([fila.estado, fila.venta_folio], ['cancelada', null]);
});
await t('CANCELAR', '3. un abono parcial deja cancelar lo que sí cabe: el borde (queda justo lo cobrado) pasa', async () => {
  const c = await abrir(3);
  await agregar(c, [{ producto: 'Café', cantidad: 2, precio_unitario: 35 }]);
  await enviar(c);
  await pagar(c, 35);
  const cafe = await renglon(c, 'Café');
  ok(await cancelar(c, cafe.id, { cantidad: 1 }));   // queda $35 = lo cobrado
  assert.deepStrictEqual(await vivos(c), [{ producto: 'Café', cantidad: 1 }]);
  yaCobrada(await cancelar(c, (await renglon(c, 'Café')).id), '35.00', '0.00');
  assert.deepStrictEqual(await vivos(c), [{ producto: 'Café', cantidad: 1 }], 'el último café sigue');
});
await t('CANCELAR', '4. con abono parcial decide lo que queda, no el platillo: Torta no, Jugo sí', async () => {
  const c = await abrir(4);
  await agregar(c, [{ producto: 'Jugo', cantidad: 1, precio_unitario: 40 }, { producto: 'Torta', cantidad: 1, precio_unitario: 80 }]);
  await enviar(c);
  await pagar(c, 50);
  yaCobrada(await cancelar(c, (await renglon(c, 'Torta')).id), '50.00', '40.00');
  ok(await cancelar(c, (await renglon(c, 'Jugo')).id));
  assert.deepStrictEqual((await vivos(c)).map(i => i.producto), ['Torta']);
});
await t('QUITAR', '5. quitar un platillo que aún no sale a cocina tampoco deja la cuenta con más cobrado', async () => {
  const c = await abrir(5);
  await agregar(c, [{ producto: 'Molletes', cantidad: 1, precio_unitario: 120 }]);
  await pagar(c, 120);
  const it = await renglon(c, 'Molletes');
  assert.strictEqual(it.comanda_num, null, 'sigue pendiente');
  yaCobrada(await api(`/api/restaurante/cuentas/${c}/items/${it.id}`, { method: 'DELETE' }), '120.00', '0.00');
  assert.deepStrictEqual(await vivos(c), [{ producto: 'Molletes', cantidad: 1 }], 'no se borró');
});
await t('CANTIDAD', '6. bajar la cantidad de un pendiente solo hasta donde alcanza lo cobrado; subirla, siempre', async () => {
  const c = await abrir(6);
  await agregar(c, [{ producto: 'Taco', cantidad: 4, precio_unitario: 25 }]);
  await pagar(c, 50);
  const it = await renglon(c, 'Taco');
  const cambiar = (cantidad) => api(`/api/restaurante/cuentas/${c}/items/${it.id}/cantidad`, { method: 'PATCH', body: { cantidad } });
  yaCobrada(await cambiar(1), '50.00', '25.00');
  ok(await cambiar(2));                                // queda $50 = lo cobrado
  ok(await cambiar(5));
  assert.deepStrictEqual(await vivos(c), [{ producto: 'Taco', cantidad: 5 }]);
});
await t('DESCUENTO', '7. cuenta con descuento: lo que queda se mide ya con el descuento', async () => {
  const c = await abrir(7);
  await agregar(c, [{ producto: 'Enchiladas', cantidad: 1, precio_unitario: 60 }, { producto: 'Agua', cantidad: 1, precio_unitario: 40 }]);
  await enviar(c);
  ok(await api(`/api/restaurante/cuentas/${c}/descuento`, { method: 'POST', body: { tipo: 'importe', valor: 10, motivo: 'Cliente frecuente' } }));
  await pagar(c, 55);
  // Subtotal sin el agua: $60 (alcanzaría); con el descuento quedan $50 (no).
  yaCobrada(await cancelar(c, (await renglon(c, 'Agua')).id), '55.00', '50.00');
});
await t('PARTES', '8. una parte igual ya cobrada cuenta igual que un abono', async () => {
  const c = await abrir(8);
  await agregar(c, [{ producto: 'Pizza', cantidad: 1, precio_unitario: 60 }, { producto: 'Refresco', cantidad: 1, precio_unitario: 40 }]);
  await enviar(c);
  ok(await api(`/api/restaurante/cuentas/${c}/cobros-partes`, { method: 'POST', body: { partes: 2, pagos: [{ metodo: 'efectivo', monto: 50 }] } }), 201);
  yaCobrada(await cancelar(c, (await renglon(c, 'Pizza')).id), '50.00', '40.00');
  ok(await cancelar(c, (await renglon(c, 'Refresco')).id));
});
await t('CONSUMO', '9. con cobro por consumo, lo que no se cobró se sigue cancelando (sin falsos rechazos)', async () => {
  const c = await abrir(9);
  await agregar(c, [{ producto: 'Sopa', cantidad: 1, precio_unitario: 70 }, { producto: 'Postre', cantidad: 1, precio_unitario: 50 }]);
  await enviar(c);
  const sopa = await renglon(c, 'Sopa');
  ok(await api(`/api/restaurante/cuentas/${c}/cobros-consumo`, { method: 'POST',
    body: { seleccion: [{ itemId: sopa.id, numerador: 1, denominador: 1 }], pagos: [{ metodo: 'terminal', monto: 70 }] } }), 201);
  ok(await cancelar(c, (await renglon(c, 'Postre')).id));
  const r = await cancelar(c, sopa.id);
  assert.strictEqual(r.status, 409, JSON.stringify(r.body));
  assert.strictEqual(r.body.code, 'ITEM_TIENE_COBRO', 'lo cobrado por consumo sigue atado a su cobro');
});
await t('CANCELAR', '10. sin cobros se cancela como siempre', async () => {
  const c = await abrir(10);
  await agregar(c, [{ producto: 'Café', cantidad: 1, precio_unitario: 35 }]);
  await enviar(c);
  ok(await cancelar(c, (await renglon(c, 'Café')).id));
  assert.deepStrictEqual(await vivos(c), []);
});

// Una cuenta «como la del reporte»: abono por todo y los platillos cancelados
// ANTES del candado (se fuerza en la base, porque la API ya no lo permite).
async function cuentaSobrecobrada(mesa) {
  const c = await abrir(mesa);
  await agregar(c, [{ producto: 'Hotcakes de Sartén', cantidad: 1, precio_unitario: 179 }, { producto: 'Chilaquiles Sencillos', cantidad: 1, precio_unitario: 195 }]);
  await enviar(c);
  await pagar(c, 374);
  await pool.query(`UPDATE restaurante_cuenta_items SET estado = 'cancelado', cancelado_at = NOW(), motivo_cancelacion = 'prueba'
                     WHERE cuenta_id = $1`, [c]);
  return c;
}
await t('LEGADO', '11. la cuenta que ya quedó con más cobrado que consumo no se cierra ni se libera hasta revertir', async () => {
  const c = await cuentaSobrecobrada(11);
  const cerrar = await api(`/api/restaurante/cuentas/${c}/cerrar`, { method: 'POST' });
  assert.strictEqual(cerrar.status, 409, JSON.stringify(cerrar.body));
  const liberar = await api(`/api/restaurante/cuentas/${c}/liberar`, { method: 'POST', body: { motivo_codigo: 'todo_cancelado' } });
  assert.strictEqual(liberar.status, 409, JSON.stringify(liberar.body));
  assert.strictEqual(liberar.body.code, 'CUENTA_CON_PAGOS');
});

// ═══════════ Pantallas reales (Puppeteer) ═══════════
const navegador = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox', '--disable-dev-shm-usage'] });
const ERRORES = [];
try {
  // Un contexto por persona: cada uno con su propia galleta de sesión.
  const abrirPagina = async () => {
    const ctx = await navegador.createBrowserContext();
    const page = await ctx.newPage();
    await page.setViewport({ width: 1200, height: 860 });
    page.on('dialog', d => d.accept().catch(() => {}));
    page.on('pageerror', e => ERRORES.push(String(e.message || e)));
    return page;
  };
  const conSesion = async (page, id, rol) => {
    const g = galleta(id, rol);
    await page.setCookie({ name: 'xabor_sesion', value: g.slice(g.indexOf('=') + 1), url: srv.base });
    await page.goto(srv.base + '/mesas.html', { waitUntil: 'networkidle2' });
    await page.waitForFunction(() => typeof abrirCuenta === 'function', { timeout: 10000 });
  };
  const abrirEnPantalla = async (page, cuentaId) => {
    await page.evaluate((id) => abrirCuenta(id), cuentaId);
    await page.waitForFunction(() => document.getElementById('cu-titulo').textContent.startsWith('Mesa'), { timeout: 8000 });
  };
  const texto = (page, sel) => page.$eval(sel, el => el.innerText.replace(/\s+/g, ' ').trim()).catch(() => null);

  const m20 = await cuentaSobrecobrada(20);
  const m21 = await cuentaSobrecobrada(21);
  const m22 = await abrir(22);
  await agregar(m22, [{ producto: 'Pan dulce', cantidad: 1, precio_unitario: 45 }]);
  await enviar(m22);
  await pagar(m22, 45);

  const adm = await abrirPagina();
  await conSesion(adm, ADMIN, 'admin');

  await t('PANTALLA', '12. la mesa con más cobrado que consumo dice qué falta y ofrece «Revertir cobro» al admin', async () => {
    await abrirEnPantalla(adm, m20);
    const aviso = await texto(adm, '#cu-sobrecobro');
    assert.ok(aviso, 'hay aviso');
    assert.ok(/Hay \$374\.00 cobrados y el consumo es de \$0\.00/.test(aviso) && /Para liberar la mesa, revierte el cobro/.test(aviso), aviso);
    const botones = await adm.$$eval('#cu-sobrecobro button', bs => bs.map(b => b.textContent.trim()));
    assert.deepStrictEqual(botones, ['Revertir cobro de $374.00']);
  });
  await t('PANTALLA', '13. revertir desde el aviso destraba la mesa y «Liberar mesa» la cierra sin venta', async () => {
    await adm.click('#cu-sobrecobro button');
    await adm.waitForFunction(() => document.getElementById('dlg-reverso').open, { timeout: 5000 });
    const detalle = await texto(adm, '#rv-detalle');
    assert.ok(/Cobro de \$374\.00\. Deja de contar como pagado/.test(detalle), `un abono no tiene productos que vuelvan a pendientes: ${detalle}`);
    await adm.type('#rv-motivo', 'se cobró una prueba');
    await adm.evaluate(() => confirmarReverso());
    await adm.waitForFunction(() => !document.getElementById('cu-sobrecobro') && !document.getElementById('dlg-reverso').open, { timeout: 8000 });
    const { rows: [p] } = await pool.query(`SELECT revertido_at, motivo_reverso FROM restaurante_cuenta_pagos WHERE cuenta_id = $1`, [m20]);
    assert.ok(p.revertido_at && p.motivo_reverso === 'se cobró una prueba', 'el reverso quedó con motivo');
    await adm.evaluate(() => [...document.querySelectorAll('#cu-secundarias button')].find(b => b.textContent.trim() === 'Liberar mesa').click());
    await adm.waitForFunction(() => document.getElementById('dlg-liberar').open, { timeout: 5000 });
    await adm.click('#lb-motivos .chip[data-motivo="todo_cancelado"]');
    await adm.click('#lb-confirmar');
    await adm.waitForFunction(() => !document.getElementById('dlg-liberar').open, { timeout: 8000 });
    const { rows: [c] } = await pool.query(`SELECT estado, venta_folio FROM restaurante_cuentas WHERE id = $1`, [m20]);
    assert.deepStrictEqual([c.estado, c.venta_folio], ['cancelada', null]);
  });
  await t('PANTALLA', '14. quitar un platillo ya pagado: el diálogo dice por qué y el platillo se queda', async () => {
    await abrirEnPantalla(adm, m22);
    assert.strictEqual(await texto(adm, '#cu-sobrecobro'), null, 'una cuenta cuadrada no lleva aviso');
    const it = await renglon(m22, 'Pan dulce');
    await adm.evaluate((id) => abrirCancelar(id), it.id);
    await adm.waitForFunction(() => document.getElementById('dlg-cancelar').open, { timeout: 5000 });
    await adm.click('#ca-motivos .chip[data-motivo="error_captura"]');
    await adm.click('#ca-confirmar');
    await adm.waitForFunction(() => /revierte el cobro/.test(document.getElementById('ca-aviso').textContent), { timeout: 8000 });
    assert.ok(await adm.$eval('#dlg-cancelar', d => d.open), 'el diálogo sigue abierto');
    assert.deepStrictEqual(await vivos(m22), [{ producto: 'Pan dulce', cantidad: 1 }]);
    await adm.evaluate(() => cerrarCancelar());
  });

  const staff = await abrirPagina();
  await conSesion(staff, STAFF, 'staff');

  await t('PANTALLA', '15. sin sesión de admin el aviso dice a quién acudir y no ofrece revertir', async () => {
    await abrirEnPantalla(staff, m21);
    const aviso = await texto(staff, '#cu-sobrecobro');
    assert.ok(aviso && /un administrador tiene que revertir el cobro/.test(aviso), `aviso: ${aviso}`);
    assert.strictEqual((await staff.$$('#cu-sobrecobro button')).length, 0, 'staff no revierte cobros');
  });
  await t('PANTALLA', '16. ninguna pantalla lanzó errores de JavaScript', async () => {
    assert.deepStrictEqual(ERRORES, []);
  });
} finally {
  await navegador.close().catch(() => {});
}

srv.detener();
await limpiar().catch(() => {});
await pool.end();
console.log(`\n${pasadas} pasadas, ${fallidas} fallidas`);
if (fallidas) { console.log('Fallos:\n  · ' + fallos.join('\n  · ')); process.exit(1); }
process.exit(0);
