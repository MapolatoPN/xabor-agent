// XECADOR · Aceptar la semana por enlace (B5, migración 182).
//
// El administrador (o la encargada con el permiso «Personal») genera un enlace
// para UN empleado y UNA semana ya terminada; el empleado lo abre en su
// teléfono, escribe su PIN, revisa y acepta o pide una corrección.
//
//   A. (base) el enlace es de solo inserción, guarda solo el hash y sus reglas
//      (lunes, vencimiento, empleado del mismo negocio); cada respuesta trae
//      la tablet O el enlace; la reversa no borra enlaces ni respuestas.
//   B. (servidor) quién genera el enlace y para qué semana; abrir, PIN
//      equivocado (con pausa por enlace que NO toca la tablet), pase, huella,
//      pendientes, enlace vencido, empleado de baja, módulo apagado, límite
//      por conexión y la página sin datos ni caché.
//   C. (pantalla, Chrome) el administrador copia el enlace en Asistencia y el
//      empleado acepta desde un teléfono.
//
// Base LOCAL exclusiva test_*. SIN_NAVEGADOR=1 se salta la parte C.
import assert from 'node:assert/strict';
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pool, actualizarModulosNegocioSuperadmin } from '../src/services/database.js';
import * as P from '../src/services/personalService.js';
import * as C from '../src/services/checadorService.js';
import { crearTokenSesion } from '../src/services/session.js';
import { sumarDias } from '../src/services/horasChecador.js';
import { ENLACE_DIAS, ENLACE_FALLOS, ENLACE_FALLOS_TOTAL, ENLACE_PAUSA_MS, verConPin, presentar } from '../src/services/semanaEnlace.js';
import { arrancarServidor } from './lib-servidor.mjs';

const db = new URL(process.env.DATABASE_URL || 'postgresql://x@nadie/no');
if (!['localhost', '127.0.0.1', '::1'].includes(db.hostname) || !db.pathname.startsWith('/test_')) throw Error('Requiere una base local test_*');
pool.options.connectionTimeoutMillis = 5000;
const uno = async (sql, p) => (await pool.query(sql, p)).rows[0];
let pasadas = 0, fallidas = 0;
const t = async (nombre, fn) => {
  try { await fn(); pasadas++; console.log('OK ' + nombre); } catch (e) { fallidas++; console.error('FALLO ' + nombre + ' ' + (e.stack || e)); }
};
const pgFalla = async (codigo, fn, regla) => {
  try { await fn(); } catch (e) {
    assert.strictEqual(e.code, codigo, `se esperaba ${codigo} y llegó ${e.code}: ${e.message}`);
    if (regla) assert.strictEqual(e.constraint, regla, `lo frenó ${e.constraint}, no ${regla}`);
    return e;
  }
  throw new Error(`se esperaba el error ${codigo} y la base lo aceptó`);
};
const sha256 = (s) => createHash('sha256').update(String(s)).digest('hex');
const W = '2026-11-02';   // un lunes que ya pasó
const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Matamoros' }).format(new Date());
const lunesActual = sumarDias(hoy, 1 - (new Date(hoy + 'T12:00:00Z').getUTCDay() || 7));

// ── Negocio A (el de las pruebas) y negocio B (ajeno) ───────────────────────
console.log('Preparando base local del enlace de la semana');
const nid = randomUUID(), nidB = randomUUID(), suc = randomUUID(), sucB = randomUUID();
const ADMIN = randomUUID(), ENCARGADA = randomUUID(), CAJERA = randomUUID(), ADMIN_B = randomUUID(), SUP = randomUUID();
const slug = 'semana-enlace-' + randomUUID().slice(0, 8);
await pool.query('INSERT INTO negocios(id,nombre,slug) VALUES($1,$2,$3),($4,$5,$6)', [nid, 'Negocio de prueba', slug, nidB, 'Otro negocio', slug + '-b']);
for (const [id, negocio, nombre] of [[ADMIN, nid, 'Admin de prueba'], [ENCARGADA, nid, 'Encargada de prueba'], [CAJERA, nid, 'Cajera de prueba'],
  [ADMIN_B, nidB, 'Admin ajeno'], [SUP, nid, 'Superadmin de prueba']]) {
  await pool.query("INSERT INTO usuarios(id,negocio_id,nombre,email,password_hash) VALUES($1,$2,$3,$4,'x')", [id, negocio, nombre, `${slug}-${id}@test.local`]);
}
await pool.query(`INSERT INTO usuario_negocios(usuario_id,negocio_id,rol,perfil,permisos_agregados,permisos_quitados) VALUES
  ($1,$5,'admin',NULL,'{}','{}'), ($2,$5,'staff','encargado','{}','{}'), ($3,$5,'staff',NULL,'{}','{}'), ($4,$6,'admin',NULL,'{}','{}')`,
[ADMIN, ENCARGADA, CAJERA, ADMIN_B, nid, nidB]);
await pool.query('INSERT INTO administradores_plataforma(usuario_id,activo) VALUES($1,true)', [SUP]);
for (const n of [nid, nidB]) await actualizarModulosNegocioSuperadmin(n, { personal: 'activo' }, SUP);
await pool.query("INSERT INTO sucursales(id,negocio_id,nombre) VALUES($1,$2,'Sucursal de prueba'),($3,$4,'Sucursal ajena')", [suc, nid, sucB, nidB]);

const jornada = [1, 2, 3, 4, 5, 6].map((dia) => ({ dia, entrada: '08:00', salida: '16:00' }));
const crear = async (negocio, sucursal, actor, numero, nombre) => {
  const e = await P.crearEmpleado(negocio, { numero, nombre, sucursal_id: sucursal, fecha_ingreso: '2026-01-01' }, { actorId: actor });
  await P.asignarJornada(negocio, e.id, { tipo: 'diurna', vigente_desde: '2026-01-01', dias: jornada }, { actorId: actor });
  return e;
};
const ana = await crear(nid, suc, ADMIN, 1, 'Ana Prueba');
const beto = await crear(nid, suc, ADMIN, 2, 'Beto Prueba');
const caro = await crear(nid, suc, ADMIN, 3, 'Caro Prueba');     // sin PIN
const dani = await crear(nid, suc, ADMIN, 4, 'Dani Prueba');     // se da de baja
const eva = await crear(nid, suc, ADMIN, 5, 'Eva Prueba');       // la de la pantalla
const ajeno = await crear(nidB, sucB, ADMIN_B, 1, 'Empleado Ajeno');
const PIN = {};
for (const e of [ana, beto, dani, eva]) PIN[e.id] = (await P.asignarPin(nid, e.id, { actorId: ADMIN })).pin;
await P.asignarPin(nidB, ajeno.id, { actorId: ADMIN_B });
const disp = await C.crearDispositivo(nid, { nombre: 'Tablet prueba', sucursal_id: suc }, { actorId: ADMIN });
const vinculo = await C.vincularDispositivo(disp.codigo);
const tablet = await C.autenticarDispositivo(vinculo.token);
const dispB = await C.crearDispositivo(nidB, { nombre: 'Tablet ajena', sucursal_id: sucB }, { actorId: ADMIN_B });
const tabletB = await C.autenticarDispositivo((await C.vincularDispositivo(dispB.codigo)).token);
const checar = (negocio, sucursal, dispositivo, empleado, tipo, hora, revision = []) => uno(`INSERT INTO xecador_checadas
  (negocio_id,empleado_id,sucursal_id,dispositivo_id,tipo,hora_oficial,clave,foto,revision)
  VALUES($1,$2,$3,$4,$5,$6,$7,'no_requerida',$8) RETURNING id`, [negocio, empleado, sucursal, dispositivo, tipo, hora, randomUUID(), revision]);
for (const e of [ana, caro, dani, eva]) {
  await checar(nid, suc, tablet.id, e.id, 'entrada', `${W}T08:00:00-06:00`);
  await checar(nid, suc, tablet.id, e.id, 'salida', `${W}T16:00:00-06:00`);
}
// Beto tiene horas por revisar: no puede aceptar, sí pedir una corrección.
await checar(nid, suc, tablet.id, beto.id, 'entrada', `${W}T08:00:00-06:00`, ['pin_no_valido']);
await checar(nid, suc, tablet.id, beto.id, 'salida', `${W}T16:00:00-06:00`, ['pin_no_valido']);
await checar(nidB, sucB, tabletB.id, ajeno.id, 'entrada', `${W}T08:00:00-06:00`);
await checar(nidB, sucB, tabletB.id, ajeno.id, 'salida', `${W}T16:00:00-06:00`);

const rolDe = (id) => (id === ADMIN || id === ADMIN_B ? 'admin' : 'staff');
const cookie = (id) => 'xabor_sesion=' + encodeURIComponent(crearTokenSesion({ usuarioId: id, negocioId: id === ADMIN_B ? nidB : nid, rol: rolDe(id) }));
const enlaces = async () => Number((await uno('SELECT count(*) FROM xecador_enlaces_semana WHERE negocio_id = ANY($1)', [[nid, nidB]])).count);
const respuestas = async (empleado) => (await pool.query(
  `SELECT decision, comentario, semana::text AS semana, enlace_id, dispositivo_id FROM xecador_aceptaciones WHERE empleado_id=$1 ORDER BY id`, [empleado])).rows;

// ── A. Base ────────────────────────────────────────────────────────────────
// Un enlace hecho a mano (para lo que el servidor nunca haría: vencido, etc.).
const aMano = async ({ empleado = ana.id, negocio = nid, semana = W, creado = 'NOW()', vence = `NOW() + interval '14 days'`, hash } = {}) => {
  const token = randomBytes(32).toString('base64url');
  const fila = await uno(`INSERT INTO xecador_enlaces_semana (negocio_id, empleado_id, semana, token_hash, creado_por, created_at, vence_at)
    VALUES ($1,$2,$3,$4,$5,${creado},${vence}) RETURNING id`, [negocio, empleado, semana, hash ?? sha256(token), negocio === nidB ? ADMIN_B : ADMIN]);
  return { token, id: fila.id };
};

await t('A1. los enlaces son de solo inserción: ni UPDATE, ni DELETE, ni TRUNCATE', async () => {
  const { id } = await aMano();
  for (const sql of [`UPDATE xecador_enlaces_semana SET vence_at = NOW() + interval '20 days' WHERE id = '${id}'`,
    `DELETE FROM xecador_enlaces_semana WHERE id = '${id}'`, 'TRUNCATE xecador_enlaces_semana CASCADE']) {
    const e = await pgFalla('P0001', () => pool.query(sql));
    assert.match(e.message, /solo inserción/, sql);
  }
  assert.ok(await uno('SELECT 1 FROM xecador_enlaces_semana WHERE id=$1', [id]));
});

await t('A2. reglas del enlace: lunes, hash de 64, vence en ≤31 días, empleado del mismo negocio', async () => {
  const antes = await enlaces();
  await pgFalla('23514', () => aMano({ semana: '2026-11-03' }), 'xecador_enlaces_semana_lunes_check');
  await pgFalla('23514', () => aMano({ hash: 'abc' }), 'xecador_enlaces_semana_token_check');
  await pgFalla('23514', () => aMano({ hash: 'A'.repeat(64) }), 'xecador_enlaces_semana_token_check');
  await pgFalla('23514', () => aMano({ vence: `NOW() + interval '32 days'` }), 'xecador_enlaces_semana_vence_check');
  await pgFalla('23514', () => aMano({ vence: 'NOW()' }), 'xecador_enlaces_semana_vence_check');
  await pgFalla('23503', () => aMano({ empleado: ajeno.id }), 'xecador_enlaces_semana_empleado_fkey');   // empleado de B con negocio A
  await pgFalla('23505', async () => { const h = sha256(randomUUID()); await aMano({ hash: h }); await aMano({ hash: h }); }, 'xecador_enlaces_semana_token');
  assert.strictEqual(await enlaces(), antes + 1, 'solo el primero del hash repetido entró');
});

await t('A3. cada respuesta trae la tablet O el enlace (nunca los dos ni ninguno), y nunca el enlace de otro negocio', async () => {
  const { id } = await aMano();
  const insertar = (negocio, empleado, dispositivo, enlace) => pool.query(`INSERT INTO xecador_aceptaciones
    (negocio_id,empleado_id,semana,huella,decision,comentario,dispositivo_id,enlace_id) VALUES ($1,$2,$3,$6,'aceptada','',$4,$5)`,
  [negocio, empleado, W, dispositivo, enlace, 'a'.repeat(64)]);
  await pgFalla('23514', () => insertar(nid, ana.id, null, null), 'xecador_aceptaciones_origen_check');
  await pgFalla('23514', () => insertar(nid, ana.id, tablet.id, id), 'xecador_aceptaciones_origen_check');
  await pgFalla('23503', () => insertar(nidB, ajeno.id, null, id), 'xecador_aceptaciones_enlace_fkey');   // enlace de A en una respuesta de B
  assert.deepStrictEqual(await respuestas(ana.id), []);
});

// ── B. Servidor ────────────────────────────────────────────────────────────
let server, browser;
try {
  server = await arrancarServidor({ PORT: process.env.TEST_PORT_SEMANA_ENLACE || '4861' }, { timeoutMs: 40000 });
  // Cada prueba desde su «conexión» (X-Forwarded-For; el servidor confía en un
  // salto): el límite por conexión de una no estorba a otra.
  const api = async (ruta, { quien = ADMIN, body, ip = '198.51.100.1', sinSesion = false, method } = {}) => {
    const r = await fetch(server.base + ruta, {
      method: method || (body ? 'POST' : 'GET'),
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip, ...(sinSesion ? {} : { Cookie: cookie(quien) }) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const texto = await r.text();
    let datos = {}; try { datos = JSON.parse(texto); } catch { datos = {}; }
    return { status: r.status, body: datos, texto, headers: r.headers };
  };
  const generar = (empleado_id, semana = W, quien = ADMIN) => api('/api/personal/checador/semana-enlace', { quien, body: { empleado_id, semana } });
  const tokenDe = (r) => r.body.enlace.ruta.split('/')[2];
  const pub = (que, token, cuerpo = {}, ip = '198.51.100.2') => api('/api/semana-enlace/' + que, { body: { token, ...cuerpo }, ip, sinSesion: true });
  const horasDe = async (empleado) => (await api('/api/personal/checador/horas?semana=' + W)).body.empleados.find((x) => x.id === empleado);

  let L1, L1token;
  await t('B1. el administrador genera el enlace: 201, vence en 14 días, en la base solo su hash y a su nombre', async () => {
    const antes = await enlaces();
    const r = await generar(ana.id);
    assert.strictEqual(r.status, 201, r.texto);
    assert.strictEqual(r.headers.get('cache-control'), 'no-store');
    L1 = r.body.enlace; L1token = tokenDe(r);
    assert.match(L1.ruta, /^\/semana\/[A-Za-z0-9_-]{43}$/);
    assert.strictEqual(L1.semana, W);
    assert.strictEqual(L1.empleado, 'Ana Prueba');
    const dias = (new Date(L1.vence_at) - Date.now()) / 86400000;
    assert.ok(dias > ENLACE_DIAS - 0.01 && dias <= ENLACE_DIAS, `vence en ${dias} días`);
    assert.strictEqual(await enlaces(), antes + 1);
    const fila = await uno(`SELECT row_to_json(l)::text AS todo, creado_por, token_hash, semana::text AS semana FROM xecador_enlaces_semana l WHERE id=$1`, [L1.id]);
    assert.strictEqual(fila.token_hash, sha256(L1token));
    assert.strictEqual(fila.creado_por, ADMIN);
    assert.strictEqual(fila.semana, W);
    assert.ok(!fila.todo.includes(L1token), 'el enlace en claro no se guarda');
  });

  await t('B2. la encargada con «Personal» lo genera a su nombre; la cajera sin el permiso recibe 403 y no se guarda nada', async () => {
    const r = await generar(ana.id, W, ENCARGADA);
    assert.strictEqual(r.status, 201, r.texto);
    assert.strictEqual((await uno('SELECT creado_por FROM xecador_enlaces_semana WHERE id=$1', [r.body.enlace.id])).creado_por, ENCARGADA);
    const antes = await enlaces();
    const no = await generar(ana.id, W, CAJERA);
    assert.strictEqual(no.status, 403, no.texto);
    assert.ok(!no.texto.includes('/semana/'));
    assert.strictEqual((await api('/api/personal/checador/semana-enlace', { body: { empleado_id: ana.id, semana: W }, sinSesion: true })).status, 401);
    assert.strictEqual(await enlaces(), antes);
  });

  await t('B3. no se genera para una semana sin terminar, sin lunes, sin registros, sin PIN, de baja o de otro negocio', async () => {
    const antes = await enlaces();
    const casos = [
      [ana.id, lunesActual, 400, 'SEMANA_NO_TERMINADA'],
      [ana.id, '2026-11-03', 400, 'SEMANA_INVALIDA'],
      [ana.id, '2025-11-03', 404, 'SEMANA_SIN_REGISTROS'],
      [caro.id, W, 409, 'SIN_PIN'],
      [ajeno.id, W, 404, 'EMPLEADO_NO_ENCONTRADO'],
      ['no-es-uuid', W, 400, 'EMPLEADO_INVALIDO'],
    ];
    for (const [empleado, semana, status, codigo] of casos) {
      const r = await generar(empleado, semana);
      assert.strictEqual(r.status, status, `${codigo}: ${r.texto}`);
      assert.strictEqual(r.body.codigo, codigo);
    }
    assert.strictEqual(await enlaces(), antes, 'ningún intento rechazado dejó enlace');
  });

  await t('B4. la página no trae datos, no se guarda en caché, no manda el enlace a nadie y no se indexa', async () => {
    const r = await fetch(server.base + L1.ruta);
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.headers.get('cache-control'), 'no-store');
    assert.strictEqual(r.headers.get('referrer-policy'), 'no-referrer');
    assert.strictEqual(r.headers.get('x-robots-tag'), 'noindex');
    const html = await r.text();
    assert.match(html, /<meta name="robots" content="noindex">/);
    assert.ok(!html.includes('Ana Prueba') && !html.includes(L1token), 'la página no trae el nombre ni el enlace');
    assert.ok(!/innerHTML|insertAdjacentHTML|document\.write/.test(html), 'lo del servidor se pinta con textContent');
    assert.match(html, /credentials: 'omit'/);
    // Un enlace bloqueado (423, ver B8d) va a la pantalla de error, no se queda pidiendo el PIN.
    assert.match(html, /if \(\[404, 410, 423\]\.includes\(r\.status\)\) return fallo\(/);
  });

  await t('B5. abrir enseña solo de quién y qué semana; un enlace inventado, mal formado o de otro tipo no abre', async () => {
    const r = await pub('abrir', L1token);
    assert.strictEqual(r.status, 200, r.texto);
    assert.deepStrictEqual(Object.keys(r.body).sort(), ['negocio', 'nombre', 'semana', 'vence_at']);
    assert.deepStrictEqual(r.body.semana, { lunes: W, domingo: sumarDias(W, 6) });
    assert.strictEqual(r.body.nombre, 'Ana Prueba');
    assert.strictEqual(r.headers.get('cache-control'), 'no-store');
    for (const malo of [randomBytes(32).toString('base64url'), 'corto', L1token + 'x', '', null, 12345, vinculo.token]) {
      const x = await pub('abrir', malo);
      assert.strictEqual(x.status, 404, `${String(malo)}: ${x.texto}`);
      assert.strictEqual(x.body.codigo, 'ENLACE_NO_VALIDO');
    }
  });

  await t('B6. un enlace vencido contesta 410 en abrir, ver y responder', async () => {
    const { token } = await aMano({ creado: `NOW() - interval '20 days'`, vence: `NOW() - interval '6 days'` });
    for (const que of ['abrir', 'ver', 'responder']) {
      const r = await pub(que, token, { pin: PIN[ana.id] }, '198.51.100.6');
      assert.strictEqual(r.status, 410, `${que}: ${r.texto}`);
      assert.strictEqual(r.body.codigo, 'ENLACE_VENCIDO');
    }
  });

  let pase, huella;
  await t('B7. con el PIN de OTRO empleado o uno equivocado: 401; con el suyo, su semana y un pase (sin datos del PIN)', async () => {
    const ip = '198.51.100.7';
    assert.strictEqual((await pub('ver', L1token, { pin: PIN[beto.id] }, ip)).status, 401);
    assert.strictEqual((await pub('ver', L1token, { pin: '12a' }, ip)).body.codigo, 'PIN_INVALIDO');
    const r = await pub('ver', L1token, { pin: PIN[ana.id] }, ip);
    assert.strictEqual(r.status, 200, r.texto);
    assert.strictEqual(r.body.empleado.id, ana.id);
    assert.strictEqual(r.body.semana.lunes, W);
    assert.ok(r.body.empleado.huella && r.body.pase);
    assert.ok(!r.texto.includes('scrypt$') && !r.texto.includes(PIN[ana.id]), 'ni el hash ni el PIN viajan de regreso');
    pase = r.body.pase; huella = r.body.empleado.huella;
  });

  await t('B8. cinco PIN equivocados pausan ESE enlace (aun con el PIN bueno); otro enlace y la tablet siguen sirviendo', async () => {
    const L2 = await generar(ana.id);
    const token2 = tokenDe(L2), ip = '198.51.100.8';
    const malo = String((Number(PIN[ana.id]) + 1) % 1000000).padStart(6, '0');
    for (let i = 1; i <= ENLACE_FALLOS; i++) {
      // (los intentos van en fila: cada uno espera al anterior)
      const r = await pub('ver', token2, { pin: malo }, ip);
      assert.strictEqual(r.status, 401, `intento ${i}: ${r.texto}`);
      assert.strictEqual(r.body.codigo, 'PIN_INCORRECTO');
    }
    const pausa = await pub('ver', token2, { pin: PIN[ana.id] }, ip);
    assert.strictEqual(pausa.status, 429, pausa.texto);
    assert.strictEqual(pausa.body.codigo, 'ENLACE_EN_PAUSA');
    assert.ok(pausa.body.segundos > 0 && pausa.body.segundos <= 15 * 60);
    assert.strictEqual((await pub('ver', L1token, { pin: PIN[ana.id] }, '198.51.100.81')).status, 200, 'el otro enlace no se pausa');
    const e = await uno('SELECT pin_fallos, pin_bloqueado_hasta FROM xecador_empleados WHERE id=$1', [ana.id]);
    assert.deepStrictEqual([e.pin_fallos, e.pin_bloqueado_hasta], [0, null], 'los fallos del enlace no cuentan para la tablet');
    const ident = await fetch(server.base + '/api/checador/identificar', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + vinculo.token }, body: JSON.stringify({ pin: PIN[ana.id] }) });
    assert.strictEqual(ident.status, 200, 'Ana sigue checando en la tablet');
  });

  const malo = String((Number(PIN[ana.id]) + 1) % 1000000).padStart(6, '0');
  await t('B8b. cuarenta PIN equivocados A LA VEZ (desde conexiones distintas): solo cinco se revisan', async () => {
    const L = await generar(ana.id);
    const rs = await Promise.all(Array.from({ length: 40 }, (_, i) => pub('ver', tokenDe(L), { pin: malo }, `198.51.100.${100 + i}`)));
    const cuenta = (s) => rs.filter((r) => r.status === s).length;
    assert.deepStrictEqual([cuenta(401), cuenta(429)], [ENLACE_FALLOS, 40 - ENLACE_FALLOS], rs.map((r) => r.status).join(','));
  });

  // En el mismo proceso, el orden de llegada es el de la llamada: determinista.
  const { pin_hash } = await uno('SELECT pin_hash FROM xecador_empleados WHERE id=$1', [ana.id]);
  const enlaceDePrueba = () => ({ id: randomUUID(), negocio_id: nid, empleado_id: ana.id, semana: W, pin_hash, nombre: 'Ana Prueba', negocio: 'Negocio de prueba', vence_at: new Date() });
  const codigo = (p) => p.then(() => 'ABRIÓ', (e) => e.codigo || e.message);
  await t('B8c. el intento se cuenta ANTES de revisar el PIN: el bueno, metido en una ráfaga, no se llega a revisar', async () => {
    const l = enlaceDePrueba();
    const r = await Promise.all([...Array.from({ length: 39 }, () => codigo(verConPin(l, malo))), codigo(verConPin(l, PIN[ana.id]))]);
    assert.strictEqual(r.filter((c) => c === 'PIN_INCORRECTO').length, ENLACE_FALLOS);
    assert.strictEqual(r.at(-1), 'ENLACE_EN_PAUSA', 'el PIN bueno llegó después de los permitidos');
    assert.ok(!r.includes('ABRIÓ'));
  });

  await t('B8d. tras diez equivocados el enlace ya no sirve, ni con el PIN bueno ni para abrir; otro enlace sí', async () => {
    const l = enlaceDePrueba(), real = Date.now;
    try {
      for (let ronda = 0; ronda < ENLACE_FALLOS_TOTAL / ENLACE_FALLOS; ronda++) {
        for (let i = 0; i < ENLACE_FALLOS; i++) assert.strictEqual(await codigo(verConPin(l, malo)), 'PIN_INCORRECTO', `ronda ${ronda}, intento ${i}`);
        if (ronda === 0) {
          assert.strictEqual(await codigo(verConPin(l, PIN[ana.id])), 'ENLACE_EN_PAUSA');
          const t0 = real(); Date.now = () => t0 + ENLACE_PAUSA_MS + 1000;     // pasa la pausa
        }
      }
      assert.strictEqual(await codigo(verConPin(l, PIN[ana.id])), 'ENLACE_BLOQUEADO');
      assert.throws(() => presentar(l), (e) => e.codigo === 'ENLACE_BLOQUEADO' && e.http === 423);
      assert.strictEqual(typeof (await verConPin(enlaceDePrueba(), PIN[ana.id])).pase, 'string');
    } finally { Date.now = real; }
  });

  await t('B9. responder exige el pase de ESE enlace y vigente', async () => {
    const ip = '198.51.100.9';
    const secreto = process.env.SESSION_SECRET || 'xabor-session-secret-temporal';
    const paseHecho = (l, x) => {
      const datos = Buffer.from(JSON.stringify({ l, x })).toString('base64url');
      return `${datos}.${createHmac('sha256', secreto).update(`xecador-enlace-semana|${datos}`).digest('base64url')}`;
    };
    const L3 = await generar(ana.id);
    const otro = await pub('ver', tokenDe(L3), { pin: PIN[ana.id] }, ip);
    for (const [nombre, p] of [['inventado', 'abc.def'], ['vacío', ''], ['de otro enlace', otro.body.pase],
      ['con los datos cambiados', Buffer.from(JSON.stringify({ l: L1.id, x: Date.now() + 9e8 })).toString('base64url') + '.' + pase.split('.')[1]],
      ['vencido', paseHecho(L1.id, Date.now() - 1000)]]) {
      const r = await pub('responder', L1token, { pase: p, huella, decision: 'aceptada' }, ip);
      assert.strictEqual(r.status, 401, `${nombre}: ${r.texto}`);
      assert.strictEqual(r.body.codigo, 'PASE_INVALIDO', nombre);
    }
    // Testigo: el mismo pase hecho a mano, vigente, sí pasa (y choca con la huella).
    const testigo = await pub('responder', L1token, { pase: paseHecho(L1.id, Date.now() + 60000), huella: 'x', decision: 'aceptada' }, ip);
    assert.strictEqual(testigo.body.codigo, 'SEMANA_CAMBIO', testigo.texto);
    assert.deepStrictEqual(await respuestas(ana.id), []);
  });

  await t('B10. si la semana cambió después de verla: 409 SEMANA_CAMBIO; la vuelve a ver y acepta, a nombre del enlace', async () => {
    const ip = '198.51.100.10';
    const aj = await api('/api/personal/checador/ajustes-dia', { body: { empleado_id: ana.id, fecha: sumarDias(W, 1), tipo: 'falta', justificada: true, categoria: 'permiso', motivo: 'Permiso acordado', base: null } });
    assert.strictEqual(aj.status, 201, aj.texto);
    const vieja = await pub('responder', L1token, { pase, huella, decision: 'aceptada' }, ip);
    assert.strictEqual(vieja.status, 409, vieja.texto);
    assert.strictEqual(vieja.body.codigo, 'SEMANA_CAMBIO');
    const r = await pub('ver', L1token, { pin: PIN[ana.id] }, ip);
    assert.notStrictEqual(r.body.empleado.huella, huella);
    // La semana es la del enlace aunque el cuerpo diga otra.
    const ok = await pub('responder', L1token, { pase: r.body.pase, huella: r.body.empleado.huella, decision: 'aceptada', semana: '2026-11-09' }, ip);
    assert.strictEqual(ok.status, 201, ok.texto);
    assert.deepStrictEqual(await respuestas(ana.id), [{ decision: 'aceptada', comentario: '', semana: W, enlace_id: L1.id, dispositivo_id: null }]);
    assert.strictEqual((await horasDe(ana.id)).aceptacion.estado, 'aceptada');
  });

  await t('B11. con horas por revisar no se acepta; pedir una corrección exige comentario y llega al administrador', async () => {
    const ip = '198.51.100.11';
    const L = await generar(beto.id);
    const v = await pub('ver', tokenDe(L), { pin: PIN[beto.id] }, ip);
    assert.strictEqual(v.status, 200, v.texto);
    const base = { pase: v.body.pase, huella: v.body.empleado.huella };
    assert.strictEqual((await pub('responder', tokenDe(L), { ...base, decision: 'aceptada' }, ip)).body.codigo, 'SEMANA_PENDIENTE');
    assert.strictEqual((await pub('responder', tokenDe(L), { ...base, decision: 'en_desacuerdo' }, ip)).body.codigo, 'COMENTARIO_REQUERIDO');
    assert.strictEqual((await pub('responder', tokenDe(L), { ...base, decision: 'otra' }, ip)).body.codigo, 'RESPUESTA_INVALIDA');
    const r = await pub('responder', tokenDe(L), { ...base, decision: 'en_desacuerdo', comentario: 'Mi entrada del lunes fue a las 7:50' }, ip);
    assert.strictEqual(r.status, 201, r.texto);
    const h = await horasDe(beto.id);
    assert.strictEqual(h.aceptacion.estado, 'en_desacuerdo');
    assert.match(h.aceptacion.comentario, /7:50/);
    assert.strictEqual((await respuestas(beto.id))[0].enlace_id, L.body.enlace.id);
  });

  await t('B12. un empleado dado de baja ya no abre su enlace ni se le genera otro', async () => {
    const L = await generar(dani.id);
    assert.strictEqual(L.status, 201, L.texto);
    await P.darDeBajaEmpleado(nid, dani.id, { tipo: 'renuncia', actorId: ADMIN });
    try {
      const r = await pub('abrir', tokenDe(L), {}, '198.51.100.12');
      assert.strictEqual(r.status, 404, r.texto);
      assert.strictEqual(r.body.codigo, 'ENLACE_NO_VALIDO');
      assert.strictEqual((await pub('ver', tokenDe(L), { pin: PIN[dani.id] }, '198.51.100.12')).status, 404);
      assert.strictEqual((await generar(dani.id)).body.codigo, 'EMPLEADO_DE_BAJA');
    } finally { await P.reactivarEmpleado(nid, dani.id, { actorId: ADMIN }); }
  });

  await t('B13. con el módulo Personal suspendido, el enlace no abre', async () => {
    await actualizarModulosNegocioSuperadmin(nid, { personal: 'suspendido' }, SUP);
    try {
      for (const que of ['abrir', 'ver']) {
        const r = await pub(que, L1token, { pin: PIN[ana.id] }, '198.51.100.13');
        assert.strictEqual(r.status, 403, `${que}: ${r.texto}`);
      }
    } finally { await actualizarModulosNegocioSuperadmin(nid, { personal: 'activo' }, SUP); }
    assert.strictEqual((await pub('abrir', L1token, {}, '198.51.100.13')).status, 200);
  });

  await t('B14. 30 errores desde una conexión la frenan 10 minutos (aun con un enlace bueno); otra conexión sigue', async () => {
    const ip = '198.51.100.14';
    for (let i = 0; i < 30; i++) assert.strictEqual((await pub('abrir', randomBytes(32).toString('base64url'), {}, ip)).status, 404);
    const r = await pub('abrir', L1token, {}, ip);
    assert.strictEqual(r.status, 429, r.texto);
    assert.strictEqual(r.body.codigo, 'DEMASIADOS_INTENTOS');
    assert.strictEqual((await pub('abrir', L1token, {}, '198.51.100.140')).status, 200);
  });

  await t('B15. la reversa de la 182 no corre si ya hay enlaces o respuestas por enlace', async () => {
    const antes = [await enlaces(), Number((await uno('SELECT count(*) FROM xecador_aceptaciones WHERE enlace_id IS NOT NULL')).count)];
    const sql = readFileSync(new URL('../migrations/182_xecador_semana_enlace_down.sql', import.meta.url), 'utf8')
      .split('\n').filter((l) => !l.startsWith('\\')).join('\n');      // \set es de psql
    const client = await pool.connect();
    try { await assert.rejects(client.query(sql), /Conserva la 182/); } finally { await client.query('ROLLBACK'); client.release(); }
    assert.deepStrictEqual([await enlaces(), Number((await uno('SELECT count(*) FROM xecador_aceptaciones WHERE enlace_id IS NOT NULL')).count)], antes);
    assert.ok(await uno(`SELECT 1 FROM information_schema.columns WHERE table_name='xecador_aceptaciones' AND column_name='enlace_id'`));
  });

  // ── C. Pantalla ──────────────────────────────────────────────────────────
  if (process.env.SIN_NAVEGADOR === '1') {
    console.log('(SIN_NAVEGADOR=1: se salta la pantalla)');
  } else {
    const { default: puppeteer } = await import('puppeteer');
    browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox'] });
    const capturas = resolve(process.env.XECADOR_CAPTURAS || 'informes/semana-enlace'); mkdirSync(capturas, { recursive: true });
    let url;
    await t('C1. en Asistencia, el administrador copia el enlace de quien no ha aceptado una semana terminada', async () => {
      const page = await browser.newPage(); const errores = []; page.on('pageerror', (e) => errores.push(e.message));
      await page.setCookie({ name: 'xabor_sesion', value: cookie(ADMIN).split('=')[1], url: server.base });
      await page.setViewport({ width: 1280, height: 1000 });
      await page.goto(server.base + '/personal', { waitUntil: 'networkidle0' });
      await page.click('#tab-checador'); await page.waitForSelector('.horas-emp');
      // Semana en curso: todavía no hay botón.
      await page.evaluate((l) => { HS_LUNES = l; return cargarHoras(); }, lunesActual);
      assert.strictEqual(await page.$$eval('.enlace-semana', (es) => es.length), 0, 'una semana sin terminar no ofrece enlace');
      await page.evaluate((l) => { HS_LUNES = l; return cargarHoras(); }, W);
      const sel = `.horas-emp[data-empleado="${eva.id}"]`;
      await page.$eval(sel, (d) => { d.open = true; });
      assert.strictEqual(await page.$$eval(`.horas-emp[data-empleado="${ana.id}"] .enlace-semana`, (es) => es.length), 0, 'quien ya aceptó no necesita enlace');
      await page.click(`${sel} .enlace-semana button`);
      await page.waitForSelector(`${sel} .enlace-url`);
      url = await page.$eval(`${sel} .enlace-url`, (e) => e.textContent);
      assert.match(url, new RegExp('^' + server.base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '/semana/[A-Za-z0-9_-]{43}$'));
      assert.match(await page.$eval(`${sel} .enlace-estado`, (e) => e.textContent), /Mándaselo a Eva Prueba; le pedirá su PIN\. Vence el/);
      assert.strictEqual((await uno('SELECT creado_por FROM xecador_enlaces_semana WHERE token_hash=$1', [sha256(url.split('/').pop())])).creado_por, ADMIN);
      await page.$eval(sel, (e) => e.scrollIntoView());
      await page.screenshot({ path: resolve(capturas, 'asistencia-copiar-enlace.png') });
      assert.deepStrictEqual(errores, []);
      await page.close();
    });

    await t('C2. el empleado abre el enlace en su teléfono, escribe su PIN, revisa y acepta', async () => {
      assert.ok(url, 'necesita el enlace de C1');
      const page = await browser.newPage(); const errores = []; page.on('pageerror', (e) => errores.push(e.message));
      await page.setViewport({ width: 390, height: 780 });
      await page.goto(url, { waitUntil: 'networkidle0' });
      await page.waitForSelector('#p-pin:not(.oculto)');
      assert.strictEqual(await page.$eval('#saludo', (e) => e.textContent), 'Hola, Eva Prueba.');
      assert.match(await page.$eval('#pin-semana', (e) => e.textContent), /2 de noviembre al domingo, 8 de noviembre/);
      await page.screenshot({ path: resolve(capturas, 'telefono-pin.png') });
      const malo = String((Number(PIN[eva.id]) + 1) % 1000000).padStart(6, '0');
      await page.type('#pin', malo); await page.click('#pin-ver');
      await page.waitForFunction(() => document.getElementById('pin-error').textContent.length > 0);
      assert.strictEqual(await page.$eval('#pin-error', (e) => e.textContent), 'PIN incorrecto.');
      await page.type('#pin', PIN[eva.id]); await page.keyboard.press('Enter');
      await page.waitForSelector('#p-semana:not(.oculto)');
      assert.strictEqual(await page.$$eval('#dias .dia', (es) => es.length), 7);
      assert.match(await page.$eval('#semana-total', (e) => e.textContent), /Total: 8:00 h trabajadas/);
      assert.strictEqual(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'sin desborde en el teléfono');
      assert.strictEqual(await page.$eval('#aceptar', (b) => b.disabled), false);
      await page.screenshot({ path: resolve(capturas, 'telefono-semana.png'), fullPage: true });
      await page.click('#aceptar');
      await page.waitForSelector('#p-listo:not(.oculto)');
      assert.strictEqual(await page.$eval('#listo-titulo', (e) => e.textContent), 'Semana aceptada');
      await page.screenshot({ path: resolve(capturas, 'telefono-listo.png') });
      const [resp] = await respuestas(eva.id);
      assert.ok(resp && resp.decision === 'aceptada' && resp.enlace_id && resp.dispositivo_id === null, JSON.stringify(resp));
      assert.strictEqual((await horasDe(eva.id)).aceptacion.estado, 'aceptada');
      assert.deepStrictEqual(errores, []);
      await page.close();
    });

    await t('C3. un enlace vencido enseña por qué y no pide el PIN', async () => {
      const { token } = await aMano({ empleado: eva.id, creado: `NOW() - interval '20 days'`, vence: `NOW() - interval '6 days'` });
      const page = await browser.newPage();
      await page.setViewport({ width: 390, height: 780 });
      await page.goto(server.base + '/semana/' + token, { waitUntil: 'networkidle0' });
      await page.waitForSelector('#p-error:not(.oculto)');
      assert.match(await page.$eval('#error-texto', (e) => e.textContent), /ya venció/);
      assert.strictEqual(await page.$eval('#p-pin', (e) => e.classList.contains('oculto')), true);
      await page.close();
    });
  }
} finally {
  if (browser) await browser.close();
  if (server) server.detener();
  await pool.end();
}
console.log(`RESULTADO ${pasadas} pasadas, ${fallidas} fallidas`);
process.exit(fallidas ? 1 : 0);
