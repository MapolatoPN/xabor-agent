// Personal para la encargada de sucursal (1-dic-2026, decisión del dueño).
//
// Un staff con el permiso «Personal» (lo trae el perfil Encargado; a una Cajera
// se le puede marcar la casilla) administra empleados, horarios y descansos,
// asistencia y «Para resolver», permisos, vacaciones e incapacidades, sin ser
// administrador. Sueldos, prenómina, el cierre de la semana y las tablets
// siguen siendo SOLO del administrador.
//
//   A. (estático) cada ruta de Personal está en RUTAS_POR_PERMISO.personal o
//      en la lista SOLO_ADMIN de aquí: una ruta nueva obliga a decidir. Lo de
//      dinero, cierre y tablets nunca entra al mapa. La pantalla no pide ni
//      muestra eso a quien no es administrador.
//   B. (servidor) /api/auth/me; la encargada da de alta, pone horario y
//      registra un permiso a su nombre; las rutas de dinero/cierre/tablets le
//      contestan 403 y no escriben nada; la cajera y la encargada a la que le
//      quitaron la casilla no entran a nada de Personal; quitar la casilla
//      cierra la siguiente petición; con el módulo apagado tampoco entra.
//   C. (pantalla, Chrome) la encargada abre /personal sin un solo 403: no ve
//      Prenómina, «Capturar sueldos», tablets, el sueldo de la ficha ni el
//      botón «Cerrar semana».
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pool, actualizarModulosNegocioSuperadmin } from '../src/services/database.js';
import { crearTokenSesion } from '../src/services/session.js';
import { RUTAS_POR_PERMISO, PERFILES, CLAVES_PERMISOS, permisoDeRuta } from '../src/services/permisos.js';
import { arrancarServidor } from './lib-servidor.mjs';

const raiz = (p) => resolve(process.cwd(), p);
let pasadas = 0, fallidas = 0;
const t = async (nombre, fn) => {
  try { await fn(); pasadas++; console.log('OK ' + nombre); } catch (e) { fallidas++; console.error('FALLO ' + nombre + ' ' + (e.stack || e)); }
};

// ── A. Estático ─────────────────────────────────────────────────────────────
// Lo que la encargada NO abre, a propósito.
const SOLO_ADMIN = [
  'GET /api/personal/checador/config',
  'PUT /api/personal/checador/config',
  'GET /api/personal/checador/dispositivos',
  'POST /api/personal/checador/dispositivos',
  'POST /api/personal/checador/dispositivos/:id/revocar',
  'GET /api/personal/sueldos/:empleadoId',
  'POST /api/personal/sueldos',
  'POST /api/personal/prenomina/vista',
  'POST /api/personal/prenomina',
  'GET /api/personal/prenomina/:id.csv',
  'GET /api/personal/prenomina/:id.xlsx',
  'GET /api/personal/prenomina/:id.pdf',
  'POST /api/personal/checador/cierres',
  'GET /api/personal/checador/cierres/:id.csv',
  // PIN + cara (migración 134): consentimiento, registro y foto de referencia.
  // Son datos biométricos: solo el administrador.
  'GET /api/personal/cara/estado',
  'GET /api/personal/empleados/:id/cara',
  'PUT /api/personal/empleados/:id/consentimiento-cara',
  'POST /api/personal/empleados/:id/cara',
  'DELETE /api/personal/empleados/:id/cara',
  'GET /api/personal/empleados/:id/cara/foto',
];
const ARCHIVOS = ['src/services/personalRutas.js', 'src/services/checadorRutas.js', 'src/services/personalOperacionRutas.js',
  'src/services/caraRutas.js'];
const RUTAS_PERSONAL = ARCHIVOS.flatMap((a) => [...readFileSync(raiz(a), 'utf8')
  .matchAll(/\bapp\.(get|post|put|patch|delete)\(\s*(['"`])([^'"`]+)\2\s*,\s*\.\.\.puertas\b/g)]
  .map((m) => `${m[1].toUpperCase()} ${m[3]}`));
const MAPA = [...RUTAS_POR_PERMISO.personal];
const HTML = readFileSync(raiz('panel/personal.html'), 'utf8');
const FICHA = readFileSync(raiz('panel/personal-ficha.js'), 'utf8');
const OPERACION = readFileSync(raiz('panel/personal-operacion.js'), 'utf8');
const PANEL = readFileSync(raiz('panel/index.html'), 'utf8');

await t('A1. cada ruta de Personal está en el mapa del permiso o en «solo administrador», nunca en los dos', () => {
  assert.ok(RUTAS_PERSONAL.length >= 55, `el barrido encontró pocas rutas (${RUTAS_PERSONAL.length}): ¿cambió la forma de registrarlas?`);
  assert.strictEqual(new Set(RUTAS_PERSONAL).size, RUTAS_PERSONAL.length, 'una ruta de Personal se registra dos veces');
  const sinDecidir = RUTAS_PERSONAL.filter((r) => !MAPA.includes(r) && !SOLO_ADMIN.includes(r));
  assert.deepStrictEqual(sinDecidir, [], `rutas de Personal sin decidir (agrégalas al mapa o a SOLO_ADMIN): ${sinDecidir.join(', ')}`);
  const enLosDos = MAPA.filter((r) => SOLO_ADMIN.includes(r));
  assert.deepStrictEqual(enLosDos, []);
  const fantasmas = [...MAPA, ...SOLO_ADMIN].filter((r) => !RUTAS_PERSONAL.includes(r));
  assert.deepStrictEqual(fantasmas, [], `rutas que ya no existen con las puertas de Personal: ${fantasmas.join(', ')}`);
  for (const r of MAPA) { const [m, p] = r.split(' '); assert.strictEqual(permisoDeRuta(m, p), 'personal', r); }
  for (const r of SOLO_ADMIN) { const [m, p] = r.split(' '); assert.strictEqual(permisoDeRuta(m, p), null, `${r} no debe abrirse a nadie más que al administrador`); }
});

await t('A2. el permiso no abre dinero, cierre de semana ni tablets', () => {
  const malas = MAPA.filter((r) => /sueldo|prenomina|cierre|dispositivo|\/config\b/.test(r));
  assert.deepStrictEqual(malas, []);
});

await t('A3. el perfil Encargado trae «Personal»; la Cajera no', () => {
  assert.ok(CLAVES_PERMISOS.includes('personal'));
  assert.ok(PERFILES.encargado.permisos.includes('personal'));
  assert.ok(!PERFILES.cajera.permisos.includes('personal'));
});

await t('A4. /personal deja entrar al staff con el permiso y le esconde lo del administrador', () => {
  assert.ok(!/if \(me\.datos\.rol !== 'admin'\) return mostrarEstado/.test(HTML), 'la página sigue rechazando a todo staff');
  assert.match(HTML, /const staffConPermiso = rol === 'staff' && Array\.isArray\(me\.datos\.permisos\) && me\.datos\.permisos\.includes\('personal'\);/);
  assert.match(HTML, /if \(rol !== 'admin'\) document\.body\.classList\.add\('sin-admin'\);/);
  assert.match(HTML, /body\.sin-admin \.solo-admin \{ display:none !important; \}/);
  for (const id of ['tab-prenomina', 'btn-sueldos', 'ch-tablets-bloque', 'ch-config-bloque']) {
    assert.match(HTML, new RegExp(`id="${id}"[^>]*class="[^"]*solo-admin|class="[^"]*solo-admin[^"]*"[^>]*id="${id}"`), `#${id} no lleva solo-admin`);
  }
  // Ni las tablets ni su configuración se piden sin ser administrador.
  assert.match(HTML, /admin \? api\(CH \+ '\/dispositivos'\) : null, admin \? api\(CH \+ '\/config'\) : null,/);
  assert.match(HTML, /else \{ cargar\(\); if \(esAdminPersonal\(\)\) cargarTablets\(\); \}/);
  assert.match(HTML, /else if\(cual === 'prenomina'\) return esAdminPersonal\(\) \? window\.XaborPrenomina\?\.abrir\(\) : mostrarPestana\('hoy'\);/);
  // La ficha no pide el sueldo ni ofrece cambiarlo.
  assert.match(FICHA, /admin \? api\(`\$\{SUELDOS\}\/\$\{id\}`\) : null/);
  assert.match(FICHA, /\$\('fi-sueldo'\)\.classList\.toggle\('oculto', !admin\);/);
  assert.match(FICHA, /if \(esAdmin\(\)\) item\('Cambiar sueldo', 'sueldo', cambiarSueldo\);/);
  // El cierre de la semana: solo el administrador ve sus botones.
  assert.match(OPERACION, /if\(admin&&c\.estado!=='cerrada'\)\{const b=boton\('Cerrar semana'/);
  assert.match(OPERACION, /if\(admin&&terminada&&c\.base/);
});

await t('A5. el menú del panel muestra «Empleados» a quien tiene el permiso', () => {
  assert.ok(/<button class="tab-btn admin-only" id="tab-personal" data-modulo="personal" data-permiso="personal"/.test(PANEL),
    'panel/index.html: el botón «Empleados» (#tab-personal) no lleva data-permiso="personal"');
});

await t('A6. la segunda puerta no confía en la primera: staff sin la ruta concedida por «Personal» → 403', async () => {
  const { soloAdminDelNegocio } = await import('../src/services/personalRutas.js');
  const correr = async (req) => {
    let estado = null, siguio = false;
    const res = { status(s) { estado = s; return this; }, json() { return this; } };
    await soloAdminDelNegocio(req, res, () => { siguio = true; });
    return siguio ? 'pasa' : estado;
  };
  assert.strictEqual(await correr({ rol: 'staff', permisos: new Set(['personal']), permisoConcedido: 'personal' }), 'pasa');
  assert.strictEqual(await correr({ rol: 'staff', permisos: new Set(['personal']), permisoConcedido: 'caja' }), 403);
  assert.strictEqual(await correr({ rol: 'staff', permisos: new Set(['caja']), permisoConcedido: 'personal' }), 403);
  assert.strictEqual(await correr({ rol: 'staff', permisos: new Set(['personal']) }), 403);
  assert.strictEqual(await correr({ rol: 'mesero', permisos: new Set(['personal']), permisoConcedido: 'personal' }), 403);
  assert.strictEqual(await correr({ rol: 'admin', esSoporte: true, permisos: new Set(['personal']) }), 403);
});

// ── B. Servidor ─────────────────────────────────────────────────────────────
const db = new URL(process.env.DATABASE_URL || 'postgresql://x@nadie/no');
if (!['localhost', '127.0.0.1', '::1'].includes(db.hostname) || !db.pathname.startsWith('/test_')) throw Error('Requiere PostgreSQL local test_*');
const uno = async (sql, p) => (await pool.query(sql, p)).rows[0];
const nid = randomUUID(), suc = randomUUID(), slug = 'permiso-personal-' + randomUUID().slice(0, 8);
const ADMIN = randomUUID(), ENCARGADA = randomUUID(), CAJERA = randomUUID(), SIN_CASILLA = randomUUID(), CAJERA_CON = randomUUID(), SUP = randomUUID();
await pool.query('INSERT INTO negocios(id,nombre,slug) VALUES($1,$2,$2)', [nid, slug]);
for (const [id, nombre] of [[ADMIN, 'Administradora'], [ENCARGADA, 'Encargada Prueba'], [CAJERA, 'Cajera Prueba'],
  [SIN_CASILLA, 'Encargada sin Personal'], [CAJERA_CON, 'Cajera con Personal'], [SUP, 'Superadmin']]) {
  await pool.query("INSERT INTO usuarios(id,negocio_id,nombre,email,password_hash) VALUES($1,$2,$3,$4,'x')", [id, nid, nombre, `${slug}-${id}@test.local`]);
}
await pool.query(`INSERT INTO usuario_negocios(usuario_id,negocio_id,rol,perfil,permisos_agregados,permisos_quitados) VALUES
  ($1,$6,'admin',NULL,'{}','{}'), ($2,$6,'staff','encargado','{}','{}'), ($3,$6,'staff',NULL,'{}','{}'),
  ($4,$6,'staff','encargado','{}','{personal}'), ($5,$6,'staff','cajera','{personal}','{}')`,
[ADMIN, ENCARGADA, CAJERA, SIN_CASILLA, CAJERA_CON, nid]);
await pool.query('INSERT INTO administradores_plataforma(usuario_id,activo) VALUES($1,true)', [SUP]);
// «usuarios» para que el administrador pueda cambiar casillas (B6).
await actualizarModulosNegocioSuperadmin(nid, { personal: 'activo', usuarios: 'activo' }, SUP);
await pool.query("INSERT INTO sucursales(id,negocio_id,nombre) VALUES($1,$2,'Sucursal Centro')", [suc, nid]);
const rolDe = (id) => (id === ADMIN ? 'admin' : 'staff');
const cookie = (id) => 'xabor_sesion=' + encodeURIComponent(crearTokenSesion({ usuarioId: id, negocioId: nid, rol: rolDe(id) }));

const concreta = (ruta) => ruta.replace(/:(\w+)/g, () => randomUUID());
const dia = (n) => { const d = new Date(); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
let server, browser;
try {
  server = await arrancarServidor({ PORT: process.env.TEST_PORT_PERMISO_PERSONAL || '4817' }, { timeoutMs: 40000 });
  const api = async (ruta, { quien = ADMIN, method = 'GET', body } = {}) => {
    const r = await fetch(server.base + ruta, {
      method, redirect: 'manual',
      headers: { Cookie: cookie(quien), 'Content-Type': 'application/json' },
      body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
    });
    const texto = await r.text(); let datos; try { datos = JSON.parse(texto); } catch { datos = texto; }
    return { status: r.status, datos };
  };
  const puede = async (quien) => (await api('/api/auth/me', { quien })).datos.puedeAdministrarPersonal;

  await t('B1. /api/auth/me: ven Personal el administrador, la encargada y la cajera con la casilla', async () => {
    assert.deepStrictEqual(
      [await puede(ADMIN), await puede(ENCARGADA), await puede(CAJERA), await puede(SIN_CASILLA), await puede(CAJERA_CON)],
      [true, true, false, false, true]);
    const me = (await api('/api/auth/me', { quien: ENCARGADA })).datos;
    assert.ok(me.permisos.includes('personal'));
  });

  let empleado = null;
  await t('B2. la encargada da de alta, pone el horario base con descanso y registra un permiso, a su nombre', async () => {
    const alta = await api('/api/personal/empleados', { quien: ENCARGADA, method: 'POST',
      body: { numero: 501, nombre: 'Empleada de Prueba', puesto: 'Cocina', sucursal_id: suc, fecha_ingreso: dia(-30), claveAlta: randomUUID() } });
    assert.strictEqual(alta.status, 201, JSON.stringify(alta.datos));
    empleado = alta.datos.empleado;
    const ev = await uno('SELECT actor_id FROM xecador_empleado_eventos WHERE empleado_id=$1 AND tipo=$2', [empleado.id, 'alta']);
    assert.strictEqual(ev.actor_id, ENCARGADA, 'el alta no quedó a nombre de la encargada');
    // Lunes a sábado; el domingo es su descanso.
    const dias = [1, 2, 3, 4, 5, 6].map((d) => ({ dia: d, entrada: '08:00', salida: '16:00' }));
    const jor = await api(`/api/personal/empleados/${empleado.id}/jornada`, { quien: ENCARGADA, method: 'PUT',
      body: { tipo: 'diurna', vigente_desde: dia(-30), dias } });
    assert.strictEqual(jor.status, 200, JSON.stringify(jor.datos));
    let fecha = dia(7); while (new Date(fecha + 'T12:00:00Z').getUTCDay() === 0) fecha = dia(8);
    const aus = await api('/api/personal/ausencias', { quien: ENCARGADA, method: 'POST',
      body: { clave: randomUUID(), empleado_id: empleado.id, categoria: 'permiso', desde: fecha, hasta: fecha, motivo: 'Permiso de prueba', aprobar: true } });
    assert.ok([200, 201].includes(aus.status), JSON.stringify(aus.datos));
    const fila = await uno('SELECT creado_por FROM xecador_ausencias WHERE negocio_id=$1 AND empleado_id=$2', [nid, empleado.id]);
    assert.strictEqual(fila.creado_por, ENCARGADA);
    const lista = await api('/api/personal/empleados', { quien: ENCARGADA });
    assert.strictEqual(lista.status, 200);
    assert.ok(JSON.stringify(lista.datos).includes('Empleada de Prueba'));
  });

  await t('B3. a la encargada, sueldos, prenómina, cierre y tablets le contestan 403 y no escriben nada', async () => {
    const id = empleado?.id || randomUUID();
    const abiertas = [];
    for (const r of SOLO_ADMIN) {
      const [method, patron] = r.split(' ');
      const ruta = patron.replace(':empleadoId', id).replace(/:(\w+)/g, () => randomUUID());
      const res = await api(ruta, { quien: ENCARGADA, method,
        body: method === 'POST' && /sueldos$/.test(ruta) ? { empleado_id: id, semanal: 2500, semana_desde: dia(0), motivo: 'prueba' } : {} });
      if (res.status !== 403) abiertas.push(`${r} → ${res.status}`);
    }
    assert.deepStrictEqual(abiertas, []);
    assert.strictEqual((await uno('SELECT count(*)::int n FROM xecador_sueldos WHERE negocio_id=$1', [nid])).n, 0);
    assert.strictEqual((await uno('SELECT count(*)::int n FROM xecador_dispositivos WHERE negocio_id=$1', [nid])).n, 0);
    // El administrador sí entra (el 403 de arriba es del permiso, no de la ruta).
    assert.strictEqual((await api(`/api/personal/sueldos/${id}`)).status, 200);
    assert.strictEqual((await api('/api/personal/checador/config')).status, 200);
  });

  await t('B4. la encargada entra a todas las rutas del mapa (ninguna le contesta 401/403)', async () => {
    const cerradas = [];
    for (const r of MAPA) {
      const [method, patron] = r.split(' ');
      const res = await api(concreta(patron), { quien: ENCARGADA, method });
      if (res.status === 401 || res.status === 403) cerradas.push(`${r} → ${res.status} ${res.datos?.error || ''}`);
    }
    assert.deepStrictEqual(cerradas, []);
  });

  await t('B5. la cajera y la encargada sin la casilla no entran a nada de Personal; la cajera con la casilla sí, sin sueldos', async () => {
    for (const quien of [CAJERA, SIN_CASILLA]) {
      const abiertas = [];
      for (const r of [...MAPA, ...SOLO_ADMIN]) {
        const [method, patron] = r.split(' ');
        const res = await api(concreta(patron), { quien, method });
        if (res.status !== 403) abiertas.push(`${r} → ${res.status}`);
      }
      assert.deepStrictEqual(abiertas, [], quien === CAJERA ? 'cajera' : 'encargada sin casilla');
    }
    assert.strictEqual((await api('/api/personal/empleados', { quien: CAJERA_CON })).status, 200);
    assert.strictEqual((await api(`/api/personal/sueldos/${randomUUID()}`, { quien: CAJERA_CON })).status, 403);
  });

  await t('B6. quitarle la casilla cierra la siguiente petición; devolverla la abre', async () => {
    const sin = CLAVES_PERMISOS.filter((p) => p !== 'personal');
    const put = await api(`/api/admin/usuarios/${ENCARGADA}/permisos`, { method: 'PUT', body: { perfil: 'encargado', permisos: sin } });
    assert.strictEqual(put.status, 200, JSON.stringify(put.datos));
    assert.strictEqual((await api('/api/personal/empleados', { quien: ENCARGADA })).status, 403);
    assert.strictEqual(await puede(ENCARGADA), false);
    const vuelve = await api(`/api/admin/usuarios/${ENCARGADA}/permisos`, { method: 'PUT', body: { perfil: 'encargado', permisos: [...CLAVES_PERMISOS] } });
    assert.strictEqual(vuelve.status, 200);
    assert.strictEqual((await api('/api/personal/empleados', { quien: ENCARGADA })).status, 200);
  });

  await t('B7. con el módulo apagado la encargada no entra ni ve la entrada', async () => {
    await actualizarModulosNegocioSuperadmin(nid, { personal: 'suspendido' }, SUP);
    try {
      const r = await api('/api/personal/empleados', { quien: ENCARGADA });
      assert.strictEqual(r.status, 403);
      assert.match(String(r.datos?.codigo || ''), /^modulo_/);
      assert.strictEqual(await puede(ENCARGADA), false);
    } finally { await actualizarModulosNegocioSuperadmin(nid, { personal: 'activo' }, SUP); }
  });

  // ── C. Pantalla ──
  if (!process.env.SIN_NAVEGADOR) {
    await t('C1. la encargada abre /personal sin un 403 y sin ver lo del administrador', async () => {
      const { default: puppeteer } = await import('puppeteer');
      browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox'] });
      const page = await browser.newPage(); const errores = [], prohibidas = [];
      page.on('pageerror', (e) => errores.push(e.message));
      page.on('response', (r) => { if (r.url().includes('/api/') && (r.status() === 401 || r.status() === 403)) prohibidas.push(`${r.status()} ${r.url().replace(server.base, '')}`); });
      await page.setCookie({ name: 'xabor_sesion', value: cookie(ENCARGADA).split('=')[1], url: server.base });
      await page.setViewport({ width: 1280, height: 1000 });
      await page.goto(server.base + '/personal', { waitUntil: 'networkidle0' });
      await page.waitForFunction(() => !document.getElementById('pestanas').classList.contains('oculto'), { timeout: 15000 });
      const visible = (sel) => page.$eval(sel, (e) => !!(e.offsetWidth || e.offsetHeight || e.getClientRects().length)).catch(() => false);
      assert.strictEqual(await visible('#tab-prenomina'), false, 'se ve Prenómina');
      assert.strictEqual(await visible('#tab-turnos'), true, 'no se ve Horarios');
      // Equipo: la lista sí, sueldos y tablets no.
      await page.click('#tab-empleados');
      await page.waitForFunction(() => document.querySelector('#lista .emp'), { timeout: 15000 });
      assert.strictEqual(await visible('#btn-sueldos'), false, 'se ve «Capturar sueldos»');
      assert.strictEqual(await visible('#ch-tablets-bloque'), false, 'se ven las tablets');
      assert.strictEqual(await visible('#ch-config-bloque'), false, 'se ve la configuración de las tablets');
      assert.strictEqual(await visible('#btn-nuevo'), true, 'no se ve «+ Empleado»');
      // El menú «⋯» sin «Cambiar sueldo»; la ficha sin la sección de sueldo.
      await page.click('#lista .emp button.mas');
      await page.waitForFunction(() => !document.getElementById('emp-menu').hidden);
      assert.strictEqual(await page.$('#emp-menu [data-accion="sueldo"]'), null, 'el menú ofrece «Cambiar sueldo»');
      assert.ok(await page.$('#emp-menu [data-accion="jornada"]'), 'el menú no ofrece «Cambiar horario»');
      await page.keyboard.press('Escape');
      await page.click('#lista .emp button.nom');
      await page.waitForFunction(() => document.getElementById('dlg-ficha').open && !document.querySelector('#fi-horario-cuerpo')?.textContent.includes('Cargando'), { timeout: 15000 });
      assert.strictEqual(await visible('#fi-sueldo'), false, 'la ficha muestra el sueldo');
      await page.click('#fi-cerrar');
      // Asistencia: carga sin pedir tablets; el cierre de la semana no tiene botón.
      await page.click('#tab-checador');
      await page.waitForFunction(() => document.getElementById('hs-cierre')?.textContent.trim().length > 0, { timeout: 15000 });
      const cierre = await page.$eval('#hs-cierre', (e) => e.textContent);
      assert.match(cierre, /El cierre de la semana lo hace el administrador\./);
      assert.ok(!/Cerrar semana|Reabrir semana/.test(await page.$eval('#hs-cierre', (e) => [...e.querySelectorAll('button')].map((b) => b.textContent).join('|'))), 'hay botón de cierre');
      // Permisos y vacaciones, Horarios y la pestaña de prenómina escrita a mano.
      await page.click('#tab-ausencias'); await new Promise((r) => setTimeout(r, 800));
      await page.click('#tab-turnos'); await new Promise((r) => setTimeout(r, 800));
      await page.evaluate(() => mostrarPestana('prenomina')); await new Promise((r) => setTimeout(r, 500));
      assert.strictEqual(await visible('#prenomina'), false, 'se abrió la prenómina a mano');
      await page.waitForNetworkIdle({ idleTime: 500, timeout: 15000 }).catch(() => {});
      assert.deepStrictEqual(prohibidas, [], 'la página pidió algo que el permiso no abre');
      assert.deepStrictEqual(errores, []);
    });
    await t('C2. la cajera sin la casilla ve «Sin permiso» y cómo pedirlo', async () => {
      const page = await browser.newPage();
      await page.setCookie({ name: 'xabor_sesion', value: cookie(CAJERA).split('=')[1], url: server.base });
      await page.goto(server.base + '/personal', { waitUntil: 'networkidle0' });
      await page.waitForFunction(() => document.getElementById('estado').innerText.includes('Sin permiso'), { timeout: 15000 });
      assert.match(await page.$eval('#estado', (e) => e.innerText), /no tiene el permiso «Personal»/);
    });
  }
} finally {
  await browser?.close().catch(() => {});
  server?.detener();
  await pool.end().catch(() => {});
}
console.log(`\n${pasadas} pasadas, ${fallidas} fallidas`);
process.exitCode = fallidas ? 1 : 0;
