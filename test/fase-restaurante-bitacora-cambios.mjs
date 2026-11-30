// ─── Bitácora de cambios después de la precuenta (migración 175) ───────────
//
// Pedido del dueño (30-nov-2026): saber si las cuentas de mesa se modifican
// después de imprimir la precuenta, qué tipo de cambio y QUIÉN lo hace, y
// verlo en vivo, no hasta el corte. Lo que esta suite garantiza, contra el
// servidor y Postgres reales:
//   · con 'restaurante_identificar_cambios' y una precuenta impresa, lo que
//     BAJA la cuenta (rebajar, quitar, cancelar, descontar, revertir un cobro,
//     liberar la mesa) pide el nombre y el PIN de quien lo hace
//     (IDENTIFICACION_REQUERIDA), y queda a su nombre aunque la sesión sea de
//     otra persona; la sesión queda anotada aparte ('cambio_identificado');
//   · sin bandera, sin precuenta, o sobre algo que no salió en la precuenta,
//     no se pide nada (todo como antes);
//   · el PIN se verifica en el servidor: equivocado, incompleto o de otro
//     negocio no pasa, y un `identificado` metido en el cuerpo no vale;
//   · cada descuento deja su fila con el anterior, quitarlo también, y
//     revertir la venta o reabrir la cuenta quedan en la bitácora;
//   · el reporte (/api/restaurante/bitacora-precuenta, solo administrador)
//     dice qué cambió, quién, con la sesión de quién, las cuentas cerradas por
//     menos que su precuenta y las que siguen sin cerrar;
//   · el panel carga el dibujo con su huella y /bitacora-cuentas sirve la vista
//     en vivo.
// Negocios propios (slug bitacora-cambios-*), se reconstruyen en cada corrida.
//
// Uso: DATABASE_URL=... (y el resto de variables de las suites) node test/fase-restaurante-bitacora-cambios.mjs
import assert from 'assert';
import { readFileSync } from 'fs';
import { createHash, randomUUID } from 'crypto';
import { arrancarServidor } from './lib-servidor.mjs';

const PUERTO = process.env.TEST_PORT_BITACORA || '4994';

const { pool } = await import('../src/services/database.js');
const { abrirMesa, agregarItems, enviarComanda, registrarPago } = await import('../src/services/restauranteService.js');
const { reporteBitacoraPrecuenta } = await import('../src/services/bitacoraCuentas.js');
const { crearTokenSesion } = await import('../src/services/session.js');
const { hashPin } = await import('../src/services/password.js');

let pasadas = 0, fallidas = 0;
const fallos = [];
async function t(cat, nombre, fn) {
  try { await fn(); console.log(`  OK  [${cat}] ${nombre}`); pasadas++; }
  catch (e) { console.log(`FALLO [${cat}] ${nombre}: ${e.message}`); fallidas++; fallos.push(`[${cat}] ${nombre}: ${e.message}`); }
}

// ── Negocios de prueba ──────────────────────────────────────────────────────
const SLUGS = ['bitacora-cambios-a', 'bitacora-cambios-b'];
async function limpiar() {
  const { rows } = await pool.query(`SELECT id FROM negocios WHERE slug = ANY($1)`, [SLUGS]);
  const ids = rows.map(r => r.id);
  if (!ids.length) return;
  const q = (sql) => pool.query(sql, [ids]).catch(() => {});
  await q(`DELETE FROM impresion_trabajos WHERE negocio_id = ANY($1)`);
  await q(`DELETE FROM restaurante_autorizaciones_remotas WHERE negocio_id = ANY($1)`);
  await q(`DELETE FROM restaurante_cuenta_bitacora WHERE negocio_id = ANY($1)`);
  await q(`DELETE FROM restaurante_precuentas WHERE negocio_id = ANY($1)`);
  await q(`DELETE FROM restaurante_item_eventos WHERE negocio_id = ANY($1)`);
  await q(`DELETE FROM restaurante_cuenta_porciones WHERE cuenta_id IN (SELECT id FROM restaurante_cuentas WHERE negocio_id = ANY($1))`);
  await q(`DELETE FROM restaurante_cuenta_pagos WHERE cuenta_id IN (SELECT id FROM restaurante_cuentas WHERE negocio_id = ANY($1))`);
  await q(`DELETE FROM restaurante_cuenta_items WHERE cuenta_id IN (SELECT id FROM restaurante_cuentas WHERE negocio_id = ANY($1))`);
  await q(`DELETE FROM restaurante_cuentas WHERE negocio_id = ANY($1)`);
  await q(`DELETE FROM pedidos_activos WHERE negocio_id = ANY($1)`);
  await q(`DELETE FROM pedido_emisiones WHERE negocio_id = ANY($1)`);
  await q(`DELETE FROM folios_pedido_usados WHERE negocio_id = ANY($1)`);
  await q(`DELETE FROM metodos_pago WHERE negocio_id = ANY($1)`);
  await q(`DELETE FROM negocio_modulos WHERE negocio_id = ANY($1)`);
  await q(`DELETE FROM configuracion WHERE negocio_id = ANY($1)`);
  await q(`DELETE FROM sucursales WHERE negocio_id = ANY($1)`);
  await q(`DELETE FROM usuario_negocios WHERE negocio_id = ANY($1)`);
  await q(`DELETE FROM usuarios WHERE negocio_id = ANY($1)`);
  await q(`DELETE FROM negocios WHERE id = ANY($1)`);
}
await limpiar();

async function negocio(nombre, slug) {
  const { rows: [n] } = await pool.query(`INSERT INTO negocios (nombre, slug) VALUES ($1, $2) RETURNING id`, [nombre, slug]);
  for (const m of ['restaurante', 'pos', 'usuarios', 'caja']) {
    await pool.query(`INSERT INTO negocio_modulos (negocio_id, modulo, estado) VALUES ($1,$2,'activo')
      ON CONFLICT (negocio_id, modulo) DO UPDATE SET estado = 'activo'`, [n.id, m]);
  }
  for (const [tipo, orden] of [['efectivo', 0], ['terminal', 1]]) {
    await pool.query(`INSERT INTO metodos_pago (negocio_id, tipo, habilitado, orden) VALUES ($1,$2,TRUE,$3)
      ON CONFLICT (negocio_id, tipo) DO UPDATE SET habilitado = TRUE`, [n.id, tipo, orden]);
  }
  await pool.query(`INSERT INTO sucursales (negocio_id, nombre) VALUES ($1,'Principal')`, [n.id]);
  await pool.query(`INSERT INTO configuracion (negocio_id, clave, valor) VALUES ($1,'restaurante_num_mesas','40')`, [n.id]);
  return n.id;
}
async function usuario(negocioId, nombre, rol, { pin = null, clave = null } = {}) {
  const { rows: [u] } = await pool.query(
    `INSERT INTO usuarios (negocio_id, nombre, email, password_hash, pin_hash, pin_autorizacion_hash) VALUES ($1,$2,$3,'x',$4,$5) RETURNING id`,
    [negocioId, nombre, `bitacora-${rol}-${Math.random().toString(36).slice(2)}@test.local`,
     pin ? hashPin(pin) : null, clave ? hashPin(clave) : null]);
  await pool.query(`INSERT INTO usuario_negocios (usuario_id, negocio_id, rol) VALUES ($1,$2,$3)`, [u.id, negocioId, rol]);
  return u.id;
}
async function bandera(negocioId, clave, valor) {
  await pool.query(`DELETE FROM configuracion WHERE negocio_id = $1 AND clave = $2`, [negocioId, clave]);
  if (valor !== null) await pool.query(`INSERT INTO configuracion (negocio_id, clave, valor) VALUES ($1,$2,$3)`, [negocioId, clave, valor]);
}
const IDENT = 'restaurante_identificar_cambios';

const A = await negocio('Bitácora A', SLUGS[0]);
const B = await negocio('Bitácora B', SLUGS[1]);
// Claves y PIN inventados para la suite. El dueño autoriza (clave), la caja
// tiene la sesión abierta y las cajeras son usuarios «Mesero o cajera» (PIN).
const DUENO = await usuario(A, 'Dueño Bitácora', 'admin', { clave: '7311' });
const CAJA = await usuario(A, 'Caja Bitácora', 'staff', { pin: '1357' });
const CAJERA1 = await usuario(A, 'Cajera Uno', 'mesero', { pin: '2580' });
const CAJERA2 = await usuario(A, 'Cajera Dos', 'mesero', { pin: '3691' });
const AJENO = await usuario(B, 'Admin ajeno', 'admin', { pin: '4826' });

const srv = await arrancarServidor({ PORT: PUERTO }, { timeoutMs: 40000 });
const base = srv.base;
const sesion = (usuarioId, negocioId, rol) => `xabor_sesion=${encodeURIComponent(crearTokenSesion({ usuarioId, negocioId, rol }))}`;
const cookieDueno = sesion(DUENO, A, 'admin');
const cookieCaja = sesion(CAJA, A, 'staff');
const cookieAjeno = sesion(AJENO, B, 'admin');
async function api(path, { cookie = cookieCaja, method = 'GET', body } = {}) {
  const r = await fetch(base + path, {
    method, redirect: 'manual',
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  let json = null; try { json = await r.json(); } catch { /* sin cuerpo */ }
  return { status: r.status, body: json };
}
const cta = (id) => `/api/restaurante/cuentas/${id}`;
const precuenta = async (id) => {
  const r = await api(`${cta(id)}/precuenta`, { method: 'POST', body: { solicitudId: randomUUID() } });
  assert.strictEqual(r.status, 200, 'precuenta: ' + JSON.stringify(r.body));
  return r.body.registro.folio;
};
const K = { usuario_id: CAJERA1, pin: '2580' };
const L = { usuario_id: CAJERA2, pin: '3691' };

let mesa = 1;
const it = (producto, cantidad, precio) => ({ producto, cantidad, precio_unitario: precio });
async function nuevaCuenta(items = [it('Enchiladas', 2, 120), it('Agua', 1, 35)], { enviar = true } = {}) {
  const c = await abrirMesa(A, { mesaNumero: mesa++, personas: 2, meseroUsuarioId: CAJA, abiertaPor: CAJA });
  if (items.length) await agregarItems(c.id, A, items, CAJA);
  if (enviar && items.length) await enviarComanda(c.id, A, CAJA);
  return c.id;
}
const itemDe = async (cuentaId, producto) => (await pool.query(
  `SELECT * FROM restaurante_cuenta_items WHERE cuenta_id = $1 AND producto = $2 AND estado <> 'cancelado' ORDER BY created_at LIMIT 1`,
  [cuentaId, producto])).rows[0];
const bitacora = async (cuentaId, tipo) => (await pool.query(
  `SELECT * FROM restaurante_cuenta_bitacora WHERE cuenta_id = $1 AND tipo = $2 ORDER BY created_at, id`, [cuentaId, tipo])).rows;
const eventos = async (cuentaId) => (await pool.query(
  `SELECT * FROM restaurante_item_eventos WHERE cuenta_id = $1 ORDER BY created_at`, [cuentaId])).rows;
const pagarTodo = async (cuentaId) => {
  const { rows: [r] } = await pool.query(
    `SELECT (SELECT COALESCE(SUM(cantidad*precio_unitario),0) FROM restaurante_cuenta_items WHERE cuenta_id = c.id AND estado <> 'cancelado') - c.descuento_monto
            - (SELECT COALESCE(SUM(monto),0) FROM restaurante_cuenta_pagos WHERE cuenta_id = c.id AND revertido_at IS NULL) AS saldo
       FROM restaurante_cuentas c WHERE c.id = $1`, [cuentaId]);
  if (Number(r.saldo) > 0) await registrarPago(cuentaId, A, { metodo: 'efectivo', monto: Number(r.saldo) }, CAJA);
};
const requiere = (r, accion) => {
  assert.deepStrictEqual([r.status, r.body?.code], [409, 'IDENTIFICACION_REQUERIDA'], JSON.stringify(r.body));
  if (accion) assert.strictEqual(r.body?.detalle?.accion, accion, 'la respuesta no dice qué acción pide el PIN');
};
const reporte = async (cookie = cookieDueno) => {
  const r = await api('/api/restaurante/bitacora-precuenta', { cookie });
  assert.strictEqual(r.status, 200, JSON.stringify(r.body));
  return r.body;
};
const sha8 = (ruta) => createHash('sha256').update(readFileSync(new URL(ruta, import.meta.url))).digest('hex').slice(0, 8);

try {
  // ═══════════ A. Sin bandera: todo como antes ═══════════
  await t('SIN BANDERA', '1. con precuenta y sin la bandera, rebajar no pide PIN ni deja fila de identificación', async () => {
    await bandera(A, IDENT, null);
    const c = await nuevaCuenta([it('Tacos', 3, 30)], { enviar: false });
    await precuenta(c);
    const tacos = await itemDe(c, 'Tacos');
    const r = await api(`${cta(c)}/items/${tacos.id}/cantidad`, { method: 'PATCH', body: { cantidad: 1 } });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.strictEqual((await bitacora(c, 'cambio_identificado')).length, 0);
    const [ev] = await eventos(c);
    assert.strictEqual(ev.solicitado_por, CAJA, 'sin PIN, el cambio queda a nombre de la sesión');
    const est = await api(cta(c));
    assert.strictEqual(est.body?.candado?.identificarCambios, false, 'la pantalla no sabe que la bandera está apagada');
  });

  await bandera(A, IDENT, 'true');

  // ═══════════ B. Quién hace el cambio ═══════════
  await t('QUIEN', '2. sin precuenta impresa, rebajar sigue sin pedir PIN', async () => {
    const c = await nuevaCuenta([it('Tacos', 3, 30)], { enviar: false });
    const tacos = await itemDe(c, 'Tacos');
    const r = await api(`${cta(c)}/items/${tacos.id}/cantidad`, { method: 'PATCH', body: { cantidad: 2 } });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
  });

  let cuentaRebaja;
  await t('QUIEN', '3. tras la precuenta, rebajar pide quién lo hace (con el folio) y no cambia nada', async () => {
    const c = cuentaRebaja = await nuevaCuenta([it('Tacos', 3, 30), it('Refresco', 1, 25)], { enviar: false });
    const folio = await precuenta(c);
    const est = await api(cta(c));
    assert.strictEqual(est.body?.candado?.identificarCambios, true, 'la pantalla no sabe que la bandera está encendida');
    const tacos = await itemDe(c, 'Tacos');
    const r = await api(`${cta(c)}/items/${tacos.id}/cantidad`, { method: 'PATCH', body: { cantidad: 1 } });
    requiere(r, 'reducir_cantidad');
    assert.strictEqual(r.body.detalle.folio, folio);
    assert.strictEqual((await itemDe(c, 'Tacos')).cantidad, 3, 'el cambio se aplicó sin PIN');
    assert.strictEqual((await eventos(c)).length, 0);
  });

  await t('QUIEN', '4. con nombre y PIN queda a nombre de la cajera, con la sesión de la caja anotada aparte', async () => {
    const c = cuentaRebaja;
    const tacos = await itemDe(c, 'Tacos');
    const r = await api(`${cta(c)}/items/${tacos.id}/cantidad`, { method: 'PATCH', body: { cantidad: 1, quien: K } });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.ok(!JSON.stringify(r.body).includes('evento_id'), 'la respuesta filtra el id interno del evento');
    assert.strictEqual((await itemDe(c, 'Tacos')).cantidad, 1);
    const [ev] = await eventos(c);
    assert.strictEqual(ev.solicitado_por, CAJERA1, 'el evento no quedó a nombre de quien dio su PIN');
    const [b] = await bitacora(c, 'cambio_identificado');
    assert.ok(b, 'no quedó la fila cambio_identificado');
    assert.deepStrictEqual([b.solicitado_por, b.sesion_usuario_id, b.detalle.accion, b.detalle.ref],
      [CAJERA1, CAJA, 'reducir_cantidad', ev.id]);
  });

  await t('QUIEN', '5. PIN equivocado, incompleto o de otro negocio no pasa', async () => {
    const c = cuentaRebaja;
    const ref = await itemDe(c, 'Refresco');
    const mal = await api(`${cta(c)}/items/${ref.id}`, { method: 'DELETE', body: { quien: { usuario_id: CAJERA1, pin: '0000' } } });
    assert.deepStrictEqual([mal.status, mal.body?.code], [401, 'QUIEN_PIN_INCORRECTO'], JSON.stringify(mal.body));
    const sinPin = await api(`${cta(c)}/items/${ref.id}`, { method: 'DELETE', body: { quien: { usuario_id: CAJERA1 } } });
    assert.deepStrictEqual([sinPin.status, sinPin.body?.code], [400, 'QUIEN_REQUERIDO'], JSON.stringify(sinPin.body));
    const ajeno = await api(`${cta(c)}/items/${ref.id}`, { method: 'DELETE', body: { quien: { usuario_id: AJENO, pin: '4826' } } });
    assert.deepStrictEqual([ajeno.status, ajeno.body?.code], [401, 'QUIEN_PIN_INCORRECTO'], JSON.stringify(ajeno.body));
    assert.ok(await itemDe(c, 'Refresco'), 'se quitó con un PIN que no vale');
    // Y con el bueno sí (además limpia los fallos del contador).
    const ok = await api(`${cta(c)}/items/${ref.id}`, { method: 'DELETE', body: { quien: L } });
    assert.strictEqual(ok.status, 200, JSON.stringify(ok.body));
    const filas = await bitacora(c, 'cambio_identificado');
    assert.deepStrictEqual(filas.map(f => [f.solicitado_por, f.detalle.accion]), [[CAJERA1, 'reducir_cantidad'], [CAJERA2, 'quitar_platillo']]);
  });

  await t('QUIEN', '6. lo agregado DESPUÉS de la precuenta se quita sin PIN; lo que salió en ella, no', async () => {
    const c = await nuevaCuenta([it('Tacos', 2, 30)], { enviar: false });
    await precuenta(c);
    await agregarItems(c, A, [it('Postre', 1, 60)], CAJA);
    const postre = await itemDe(c, 'Postre');
    const libre = await api(`${cta(c)}/items/${postre.id}`, { method: 'DELETE', body: {} });
    assert.strictEqual(libre.status, 200, JSON.stringify(libre.body));
    const tacos = await itemDe(c, 'Tacos');
    requiere(await api(`${cta(c)}/items/${tacos.id}`, { method: 'DELETE', body: {} }), 'quitar_platillo');
  });

  await t('QUIEN', '7. cancelar un platillo ya enviado pide quién y además la clave de quien autoriza', async () => {
    const c = await nuevaCuenta();
    await precuenta(c);
    const ench = await itemDe(c, 'Enchiladas');
    const cuerpo = { motivo_codigo: 'error_captura', pin: '7311', cantidad: 1 };
    requiere(await api(`${cta(c)}/items/${ench.id}/cancelar`, { method: 'POST', body: cuerpo }), 'cancelar_platillo');
    const ok = await api(`${cta(c)}/items/${ench.id}/cancelar`, { method: 'POST', body: { ...cuerpo, quien: L } });
    assert.strictEqual(ok.status, 200, JSON.stringify(ok.body));
    const { rows: [cancelado] } = await pool.query(
      `SELECT cancelado_por, autorizado_por FROM restaurante_cuenta_items WHERE cuenta_id = $1 AND estado = 'cancelado'`, [c]);
    assert.deepStrictEqual([cancelado.cancelado_por, cancelado.autorizado_por], [CAJERA2, DUENO]);
    const [ev] = await eventos(c);
    assert.deepStrictEqual([ev.tipo, ev.solicitado_por, ev.autorizado_por], ['cancelado', CAJERA2, DUENO]);
    const [b] = await bitacora(c, 'cambio_identificado');
    assert.deepStrictEqual([b.detalle.accion, b.detalle.ref, b.sesion_usuario_id], ['cancelar_platillo', ev.id, CAJA]);
  });

  await t('DESCUENTO', '8. descontar tras la precuenta pide quién; cada descuento deja su fila con el anterior', async () => {
    const c = await nuevaCuenta();
    const folio = await precuenta(c);
    const d = { tipo: 'porcentaje', valor: 5, motivo: 'Cliente frecuente' };
    requiere(await api(`${cta(c)}/descuento`, { method: 'POST', body: d }), 'descuento');
    const uno = await api(`${cta(c)}/descuento`, { method: 'POST', body: { ...d, quien: K } });
    assert.strictEqual(uno.status, 200, JSON.stringify(uno.body));
    const { rows: [fila] } = await pool.query(`SELECT descuento_por FROM restaurante_cuentas WHERE id = $1`, [c]);
    assert.strictEqual(fila.descuento_por, CAJERA1, 'el descuento no quedó a nombre de quien dio su PIN');
    const dos = await api(`${cta(c)}/descuento`, { method: 'POST', body: { tipo: 'porcentaje', valor: 10, motivo: 'Cumpleaños', quien: L } });
    assert.strictEqual(dos.status, 200, JSON.stringify(dos.body));
    const aplicados = await bitacora(c, 'descuento_aplicado');
    assert.strictEqual(aplicados.length, 2);
    assert.deepStrictEqual([aplicados[0].solicitado_por, aplicados[0].sesion_usuario_id, aplicados[0].detalle.identificado, aplicados[0].detalle.precuenta],
      [CAJERA1, CAJA, true, folio]);
    assert.ok(!aplicados[0].detalle.antes, 'el primero no reemplazó nada');
    assert.deepStrictEqual([aplicados[1].solicitado_por, aplicados[1].detalle.antes?.valor, aplicados[1].detalle.antes?.por],
      [CAJERA2, 5, CAJERA1], 'cambiar el descuento borró el anterior sin rastro');
    // Quitarlo sube la cuenta: no pide PIN, pero queda con lo que había.
    const quitar = await api(`${cta(c)}/descuento`, { method: 'DELETE' });
    assert.strictEqual(quitar.status, 200, JSON.stringify(quitar.body));
    const [q] = await bitacora(c, 'descuento_quitado');
    assert.deepStrictEqual([q?.solicitado_por, q?.detalle?.antes?.valor, q?.detalle?.precuenta], [CAJA, 10, folio]);
    // Quitar sin descuento no inventa filas.
    await api(`${cta(c)}/descuento`, { method: 'DELETE' });
    assert.strictEqual((await bitacora(c, 'descuento_quitado')).length, 1);
  });

  await t('COBRO', '9. revertir un cobro tras la precuenta pide quién; el reverso queda a su nombre', async () => {
    const c = await nuevaCuenta();
    await precuenta(c);
    await registrarPago(c, A, { metodo: 'efectivo', monto: 100 }, CAJA);
    const { rows: [p] } = await pool.query(`SELECT cobro_id FROM restaurante_cuenta_pagos WHERE cuenta_id = $1`, [c]);
    const ruta = `${cta(c)}/cobros/${p.cobro_id}/revertir`;
    requiere(await api(ruta, { cookie: cookieDueno, method: 'POST', body: { motivo: 'Cobro duplicado' } }), 'revertir_cobro');
    const ok = await api(ruta, { cookie: cookieDueno, method: 'POST', body: { motivo: 'Cobro duplicado', quien: K } });
    assert.strictEqual(ok.status, 200, JSON.stringify(ok.body));
    const { rows: [g] } = await pool.query(`SELECT revertido_por FROM restaurante_cuenta_pagos WHERE cuenta_id = $1`, [c]);
    assert.strictEqual(g.revertido_por, CAJERA1);
    const [b] = await bitacora(c, 'cambio_identificado');
    assert.deepStrictEqual([b.detalle.accion, b.detalle.ref, b.detalle.monto, b.sesion_usuario_id],
      ['revertir_cobro', String(p.cobro_id).toLowerCase(), 100, DUENO]);
  });

  let cuentaLiberada;
  await t('LIBERAR', '10. liberar tras la precuenta pide quién; un `identificado` metido en el cuerpo no vale', async () => {
    const c = cuentaLiberada = await nuevaCuenta([it('Agua', 1, 35)], { enviar: false });
    await precuenta(c);
    const agua = await itemDe(c, 'Agua');
    const quitar = await api(`${cta(c)}/items/${agua.id}`, { method: 'DELETE', body: { quien: K } });
    assert.strictEqual(quitar.status, 200, JSON.stringify(quitar.body));
    const falso = await api(`${cta(c)}/liberar`, { method: 'POST',
      body: { motivo_codigo: 'se_fueron', identificado: { id: CAJERA2, nombre: 'Cajera Dos' } } });
    requiere(falso, 'liberar');
    const ok = await api(`${cta(c)}/liberar`, { method: 'POST', body: { motivo_codigo: 'se_fueron', quien: L } });
    assert.strictEqual(ok.status, 200, JSON.stringify(ok.body));
    const { rows: [cc] } = await pool.query(`SELECT estado, cerrada_por FROM restaurante_cuentas WHERE id = $1`, [c]);
    assert.deepStrictEqual([cc.estado, cc.cerrada_por], ['cancelada', CAJERA2]);
    const filas = await bitacora(c, 'cambio_identificado');
    assert.deepStrictEqual(filas.map(f => f.detalle.accion), ['quitar_platillo', 'liberar']);
  });

  await t('BITACORA', '11. revertir la venta y reabrir la cuenta quedan en la bitácora, con quién y cuánto', async () => {
    const c = await nuevaCuenta();
    await precuenta(c);
    await pagarTodo(c);
    const cierre = await api(`${cta(c)}/cerrar`, { method: 'POST' });
    assert.strictEqual(cierre.status, 200, JSON.stringify(cierre.body));
    const rv = await api(`${cta(c)}/revertir-venta`, { cookie: cookieDueno, method: 'POST', body: { motivo: 'Se cobró en otra mesa' } });
    assert.strictEqual(rv.status, 200, JSON.stringify(rv.body));
    const [b] = await bitacora(c, 'venta_revertida');
    assert.deepStrictEqual([b?.solicitado_por, b?.detalle?.venta_folio, b?.detalle?.total, b?.detalle?.motivo],
      [DUENO, cierre.body.ventaFolio, 275, 'Se cobró en otra mesa']);
    // Una cuenta cerrada sin venta contabilizada (las de antes) se reabre directo.
    const c2 = await nuevaCuenta();
    await pool.query(`UPDATE restaurante_cuentas SET estado = 'cerrada', cerrada_at = NOW() WHERE id = $1`, [c2]);
    const ra = await api(`${cta(c2)}/reabrir`, { cookie: cookieDueno, method: 'POST' });
    assert.strictEqual(ra.status, 200, JSON.stringify(ra.body));
    const [r] = await bitacora(c2, 'cuenta_reabierta');
    assert.strictEqual(r?.solicitado_por, DUENO, 'reabrir no dejó rastro');
  });

  // ═══════════ C. El reporte ═══════════
  let cuentaPorMenos;
  await t('REPORTE', '12. dice qué bajó, quién, con la sesión de quién, y la cuenta cerrada por menos que su precuenta', async () => {
    const c = cuentaPorMenos = await nuevaCuenta();
    await precuenta(c);
    const agua = await itemDe(c, 'Agua');
    const cancel = await api(`${cta(c)}/items/${agua.id}/cancelar`, { method: 'POST',
      body: { motivo_codigo: 'error_captura', pin: '7311', cantidad: 1, quien: K } });
    assert.strictEqual(cancel.status, 200, JSON.stringify(cancel.body));
    await pagarTodo(c);
    const cierre = await api(`${cta(c)}/cerrar`, { method: 'POST' });
    assert.strictEqual(cierre.status, 200, JSON.stringify(cierre.body));
    const d = await reporte();
    assert.strictEqual(d.identificarActivo, true);
    const cu = d.cuentas.find(x => x.cuentaId === c);
    assert.ok(cu, 'la cuenta no salió en el reporte');
    assert.deepStrictEqual([cu.maxPrecuenta, cu.totalCerrado, cu.alertas.cerradaPorMenos], [275, 240, -35]);
    const x = cu.cambios.find(y => y.tipo === 'platillo_cancelado');
    assert.ok(x, 'el platillo cancelado no salió como cambio');
    assert.deepStrictEqual([x.efecto, x.importe, x.quien, x.sesion, x.autorizo, x.identificado, x.que],
      ['baja', 35, 'Cajera Uno', 'Caja Bitácora', 'Dueño Bitácora', true, 'Agua']);
    assert.ok(d.resumen.cerradasPorMenos.num >= 1);
    const persona = d.resumen.porPersona.find(p => p.clave === 'Cajera Uno (sesión de Caja Bitácora)');
    assert.ok(persona && persona.importe > 0, 'el resumen por persona no la junta: ' + JSON.stringify(d.resumen.porPersona));
    // Lo del caso 4: rebajado con PIN, a nombre de la cajera.
    const rebaja = d.cuentas.find(y => y.cuentaId === cuentaRebaja)?.cambios.find(y => y.tipo === 'cantidad_reducida');
    assert.deepStrictEqual([rebaja?.quien, rebaja?.identificado, rebaja?.importe], ['Cajera Uno', true, 60]);
    // Y la liberada del caso 10.
    const lib = d.cuentas.find(y => y.cuentaId === cuentaLiberada);
    assert.strictEqual(lib?.alertas.liberada, true);
    const ml = lib.cambios.find(y => y.tipo === 'mesa_liberada');
    assert.deepStrictEqual([ml?.quien, ml?.identificado, ml?.sesion], ['Cajera Dos', true, 'Caja Bitácora']);
  });

  await t('REPORTE', '13. una cuenta recién impresa no sale como «sin cerrar» antes del umbral; pasado el umbral, sí', async () => {
    const c = await nuevaCuenta();
    await precuenta(c);
    const ini = new Date(Date.now() - 3600e3).toISOString();
    const fin = new Date(Date.now() + 3600e3).toISOString();
    const normal = await reporteBitacoraPrecuenta(A, ini, fin, { incluirAbiertas: true });
    const cu = normal.cuentas.find(x => x.cuentaId === c);
    assert.ok(cu, 'la cuenta abierta no salió');
    assert.strictEqual(cu.alertas.sinCerrarMin, null, 'recién impresa ya sale como «sin cerrar»');
    const ya = await reporteBitacoraPrecuenta(A, ini, fin, { incluirAbiertas: true, minutosSinCerrar: 0 });
    assert.strictEqual(ya.cuentas.find(x => x.cuentaId === c).alertas.sinCerrarMin, 0);
    assert.ok(ya.resumen.sinCerrar >= 1);
  });

  await t('REPORTE', '14. un descuento de antes de la 175 (sin bitácora) también sale, con quien lo puso', async () => {
    const c = await nuevaCuenta();
    await precuenta(c);
    await pool.query(
      `UPDATE restaurante_cuentas SET descuento_tipo = 'importe', descuento_valor = 50, descuento_monto = 50,
              descuento_motivo = 'Viejo', descuento_por = $2, descuento_at = NOW() + interval '1 second' WHERE id = $1`, [c, CAJA]);
    const d = await reporte();
    const x = d.cuentas.find(y => y.cuentaId === c)?.cambios.find(y => y.tipo === 'descuento_aplicado');
    assert.deepStrictEqual([x?.importe, x?.quien, x?.identificado], [50, 'Caja Bitácora', false]);
  });

  await t('REPORTE', '15. solo el administrador lo ve, y solo de su negocio', async () => {
    const staff = await api('/api/restaurante/bitacora-precuenta', { cookie: cookieCaja });
    assert.strictEqual(staff.status, 403, JSON.stringify(staff.body));
    const otro = await reporte(cookieAjeno);
    assert.strictEqual(otro.cuentas.length, 0, 'un administrador de otro negocio ve estas cuentas');
    const sin = await api('/api/restaurante/bitacora-precuenta', { cookie: null });
    assert.strictEqual(sin.status, 401);
  });

  // ═══════════ D. Contrato de las pantallas ═══════════
  await t('CONTRATO', '16. el Corte carga el dibujo con su huella y la vista en vivo se sirve en /bitacora-cuentas', async () => {
    const idx = readFileSync(new URL('../panel/index.html', import.meta.url), 'utf8');
    const huella = sha8('../panel/bitacora-cuentas.js');
    assert.ok(idx.includes(`<script src="/bitacora-cuentas.js?v=${huella}"></script>`),
      `index.html debe cargar /bitacora-cuentas.js?v=${huella}`);
    assert.ok(idx.includes('id="corte-bitacora-precuenta"'), 'falta el contenedor en el Corte');
    assert.ok(idx.includes('window.cargarBitacoraCorte?.(CORTE_FECHA, data.timezone);'), 'el Corte no llama a la bitácora');
    assert.ok(idx.includes('Mesero o cajera (solo nombre y PIN)'), 'Usuarios no ofrece «Mesero o cajera»');
    const r = await fetch(base + '/bitacora-cuentas');
    const pagina = await r.text();
    assert.strictEqual(r.status, 200);
    assert.ok(pagina.includes(`/bitacora-cuentas.js?v=${huella}`), 'la vista en vivo carga otra versión del dibujo');
    assert.ok(pagina.includes('/api/restaurante/bitacora-precuenta'));
    assert.ok(!pagina.includes('/ws/panel') && !pagina.includes('window.print'), 'la vista en vivo no abre comandas ni imprime');
    const js = readFileSync(new URL('../panel/bitacora-cuentas.js', import.meta.url), 'utf8');
    assert.ok(js.includes('const esc ='), 'el dibujo no escapa lo que viene de la base');
  });

  await t('CONTRATO', '17. la caja sabe pedir quién y reintentar; el predeploy aplica la 175', async () => {
    const html = readFileSync(new URL('../panel/mesas.html', import.meta.url), 'utf8');
    for (const f of ["'IDENTIFICACION_REQUERIDA'", 'async function conQuien(', 'async function pedirQuien(', "'QUIEN_PIN_INCORRECTO'"]) {
      assert.ok(html.includes(f), `mesas.html no tiene ${f}`);
    }
    const runner = readFileSync(new URL('../scripts/predeploy-run-032-033.mjs', import.meta.url), 'utf8');
    assert.ok(runner.includes("'175-restaurante-bitacora-cambios'"), 'el runner del predeploy no aplica la 175');
    const { rows: [chk] } = await pool.query(
      `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'restaurante_cuenta_bitacora_tipo_check'`);
    for (const tipo of ['cambio_identificado', 'descuento_aplicado', 'descuento_quitado', 'venta_revertida', 'cuenta_reabierta']) {
      assert.ok(chk?.def.includes(tipo), `el CHECK de la bitácora no acepta ${tipo}`);
    }
  });
} finally {
  console.log(`\n${'='.repeat(60)}\nRESULTADO: ${pasadas} pasadas, ${fallidas} fallidas de ${pasadas + fallidas}\n${'='.repeat(60)}`);
  if (fallos.length) { console.log('\nFallos:'); fallos.forEach(f => console.log(' - ' + f)); }
  srv.detener();
  await limpiar().catch(() => {});
  await pool.end();
  process.exitCode = fallidas > 0 ? 1 : 0;
}
