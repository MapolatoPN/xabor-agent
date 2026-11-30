// XECADOR · Fase 1 del rediseño de Personal (30-nov-2026): la tablet.
//
// Lo que protege:
//   1. Un botón grande con lo que toca (ENTRADA, SALIDA o Regresar de
//      descanso); trabajando, «Salir a descanso» abajo y más chico. «Otra
//      opción» enseña las cuatro; las que no tocan, apagadas y con el porqué.
//   2. «Salir a descanso» a 30 min o menos de la salida del horario (o ya
//      pasada) pregunta «¿Ya terminaste tu turno?». «Registrar SALIDA» con más
//      de 60 min por delante pregunta «¿Vas a salir a descanso?». Sin horario,
//      no pregunta. Un cambio del calendario gana a la base.
//   3. Confirmación de 3 s: «Salida registrada» y «3:02 pm — ¡Hasta mañana, Juan!».
//   4. La foto espera a que la cámara dé imagen (antes salía «sin foto» por
//      tocar rápido) y, si no hay foto, la checada guarda el motivo (174).
//      Con la cámara rota, la tablet dice «La cámara no funciona, avisa al encargado».
//   5. «Configurar tablet»: nombre, sucursal y «Probar cámara». Una tablet sin
//      autorizar dice «Dispositivo no autorizado».
//   6. La tablet se recarga sola cuando el servidor sirve una página nueva.
//
// Datos de prueba con nombres genéricos. Base LOCAL test_* con la 174.
// Variables opcionales: TEST_PORT_XECADOR_TABLET (4787), CASOS=A,B,C.
import assert from 'assert';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { arrancarServidor } from './lib-servidor.mjs';

const URL_DB = new URL(process.env.DATABASE_URL || 'postgresql://x@nadie/nada');
if (!['localhost', '127.0.0.1', '::1'].includes(URL_DB.hostname) || !URL_DB.pathname.slice(1).startsWith('test')) {
  console.error('ABORTO: esta suite solo corre contra una base local cuyo nombre empiece con "test".');
  process.exit(2);
}
const PUERTO = process.env.TEST_PORT_XECADOR_TABLET || '4787';
const PARTES = new Set((process.env.CASOS || 'A,B,C').split(',').map((s) => s.trim().toUpperCase()));
const CAPTURAS = process.env.XECADOR_CAPTURAS || tmpdir();

const { pool } = await import('../src/services/database.js');
const P = await import('../src/services/personalService.js');
const HT = await import('../src/services/horarioTablet.js');
const { msLocal } = await import('../src/services/horasChecador.js');
const { crearTokenSesion } = await import('../src/services/session.js');

let pasadas = 0, fallidas = 0; const fallos = [];
async function t(nombre, fn) {
  try { await fn(); console.log(`  OK  ${nombre}`); pasadas++; }
  catch (e) { console.log(`FALLO ${nombre}: ${e.message}`); fallidas++; fallos.push(`${nombre}: ${e.message}`); }
}
const q1 = async (sql, p) => (await pool.query(sql, p)).rows[0];

// ═══ A. La regla, sin base de datos ════════════════════════════════════════
if (PARTES.has('A')) {
  console.log('\n── A. Salida programada y cuándo preguntar');
  // 30-nov-2026 es lunes. Lunes a sábado de 09:00 a 17:00; el domingo descansa.
  const BASE = [{ vigente_desde: '2026-01-01', tipo: 'diurna',
    dias: [1, 2, 3, 4, 5, 6].map((dia) => ({ dia, entrada: '09:00', salida: '17:00' })) }];
  const L = (fecha, hhmm) => new Date(msLocal(fecha, hhmm)).toISOString();

  await t('A1. trabajando a media jornada: faltan 5 h; la salida pregunta y el descanso no', () => {
    const s = HT.salidaProgramada({ ahora: L('2026-11-30', '12:00'), entrada: L('2026-11-30', '09:05'), jornadas: BASE });
    assert.deepStrictEqual(s, { salida: L('2026-11-30', '17:00'), minutos: 300 });
    assert.strictEqual(HT.preguntaAntesDe('salida', s.minutos), 'descanso');
    assert.strictEqual(HT.preguntaAntesDe('inicio_descanso', s.minutos), null);
  });

  await t('A2. a 20 min de la salida, y ya pasada: el descanso pregunta «¿Ya terminaste?» y la salida no', () => {
    for (const [hora, minutos] of [['16:40', 20], ['17:15', -15]]) {
      const s = HT.salidaProgramada({ ahora: L('2026-11-30', hora), entrada: L('2026-11-30', '08:55'), jornadas: BASE });
      assert.strictEqual(s.minutos, minutos, hora);
      assert.strictEqual(HT.preguntaAntesDe('inicio_descanso', s.minutos), 'termino', hora);
      assert.strictEqual(HT.preguntaAntesDe('salida', s.minutos), null, hora);
    }
  });

  await t('A3. los bordes: 30 min sí pregunta el descanso, 31 no; 60 min no pregunta la salida, 61 sí', () => {
    assert.deepStrictEqual([30, 31].map((m) => HT.preguntaAntesDe('inicio_descanso', m)), ['termino', null]);
    assert.deepStrictEqual([60, 61].map((m) => HT.preguntaAntesDe('salida', m)), [null, 'descanso']);
    assert.deepStrictEqual([null, undefined, NaN].map((m) => HT.preguntaAntesDe('salida', m)), [null, null, null], 'sin horario no pregunta');
    assert.strictEqual(HT.preguntaAntesDe('entrada', -100), null);
    assert.strictEqual(HT.preguntaAntesDe('fin_descanso', 10), null);
  });

  await t('A4. el calendario gana a la base: un turno de 14:00 a 22:00 ese día, y un descanso ese día (no pregunta)', () => {
    const turno = [{ fecha: '2026-11-30', accion: 'turno', tipo: 'mixta', entrada: '14:00', salida: '22:00' }];
    const s = HT.salidaProgramada({ ahora: L('2026-11-30', '21:40'), entrada: L('2026-11-30', '13:58'), jornadas: BASE, calendario: turno });
    assert.deepStrictEqual(s, { salida: L('2026-11-30', '22:00'), minutos: 20 });
    const descanso = [{ fecha: '2026-11-30', accion: 'descanso' }];
    assert.strictEqual(HT.salidaProgramada({ ahora: L('2026-11-30', '16:50'), entrada: L('2026-11-30', '09:00'), jornadas: BASE, calendario: descanso }), null,
      'trabajó su descanso: no hay salida programada');
    // El domingo no tiene horario en la base.
    assert.strictEqual(HT.salidaProgramada({ ahora: L('2026-11-29', '16:50'), entrada: L('2026-11-29', '09:00'), jornadas: BASE }), null);
  });

  await t('A5. un turno que cruza la medianoche: la salida es al día siguiente', () => {
    const NOCHE = [{ vigente_desde: '2026-01-01', tipo: 'nocturna', dias: [{ dia: 1, entrada: '22:00', salida: '06:00' }] }];
    const s = HT.salidaProgramada({ ahora: L('2026-12-01', '05:45'), entrada: L('2026-11-30', '21:55'), jornadas: NOCHE });
    assert.deepStrictEqual(s, { salida: L('2026-12-01', '06:00'), minutos: 15 });
    // Sin la entrada (el turno empezó con otra checada), con la hora actual: también lo encuentra.
    assert.deepStrictEqual(HT.salidaProgramada({ ahora: L('2026-12-01', '05:45'), jornadas: NOCHE }), s);
  });

  await t('A6. llegar hasta 3 h antes cuenta para ese turno; más temprano, no; sin entrada y pasada la salida, no se pregunta', () => {
    assert.ok(HT.salidaProgramada({ ahora: L('2026-11-30', '10:00'), entrada: L('2026-11-30', '06:30'), jornadas: BASE }));
    assert.strictEqual(HT.salidaProgramada({ ahora: L('2026-11-30', '10:00'), entrada: L('2026-11-30', '05:30'), jornadas: BASE }), null);
    assert.strictEqual(HT.salidaProgramada({ ahora: L('2026-11-30', '17:20'), entrada: null, jornadas: BASE }), null);
    assert.deepStrictEqual(HT.fechasDelTurno({ ahora: L('2026-11-30', '10:00') }), { desde: '2026-11-29', hasta: '2026-11-30' });
    assert.strictEqual(HT.salidaProgramada({ ahora: 'no es fecha', jornadas: BASE }), null);
  });
}

// ═══ Fixture para B y C ════════════════════════════════════════════════════
const SUF = randomUUID().slice(0, 8);
const N = (await q1(`INSERT INTO negocios (nombre, slug, activo, estado) VALUES ('Negocio Tablet', $1, true, 'activo') RETURNING id`,
  [`tablet-boton-${SUF}`])).id;
const SUC = (await q1(`INSERT INTO sucursales (negocio_id, nombre, activo) VALUES ($1, 'Sucursal Centro', true) RETURNING id`, [N])).id;
const ADMIN = (await q1(`INSERT INTO usuarios (negocio_id, nombre, email, activo) VALUES ($1, 'Admin Tablet', $2, true) RETURNING id`,
  [N, `admin-${SUF}@tablet.test.local`])).id;
await pool.query(`INSERT INTO usuario_negocios (usuario_id, negocio_id, rol, activo) VALUES ($1, $2, 'admin', true)`, [ADMIN, N]);
const PLAT = (await q1(`INSERT INTO negocios (nombre, slug, activo, estado) VALUES ('Plataforma Tablet', $1, true, 'activo') RETURNING id`,
  [`tablet-plataforma-${SUF}`])).id;
const SUPER = (await q1(`INSERT INTO usuarios (negocio_id, nombre, email, activo) VALUES ($1, 'Super Tablet', $2, true) RETURNING id`,
  [PLAT, `super-${SUF}@tablet.test.local`])).id;
await pool.query(`INSERT INTO usuario_negocios (usuario_id, negocio_id, rol, activo) VALUES ($1, $2, 'admin', true)`, [SUPER, PLAT]);
await pool.query(`INSERT INTO administradores_plataforma (usuario_id, activo) VALUES ($1, true)`, [SUPER]);
const COOKIE = crearTokenSesion({ usuarioId: ADMIN, negocioId: N, rol: 'admin' });
const { cookie2faDe } = await import('./lib-superadmin-2fa.mjs');
const COOKIE_SUPER = crearTokenSesion({ usuarioId: SUPER, negocioId: PLAT, rol: 'admin' });
const SA2FA = await cookie2faDe({ usuarioId: SUPER, tokenSesion: COOKIE_SUPER });

let numero = 0;
async function empleado(nombre) {
  const e = await P.crearEmpleado(N, { numero: ++numero, nombre, sucursal_id: SUC }, { actorId: ADMIN });
  const { pin } = await P.asignarPin(N, e.id, { longitud: 6, actorId: ADMIN });
  return { ...e, pin };
}
// 'HH:MM' en la hora de los negocios, ahora más `minutos`.
const horaMas = async (minutos) => (await q1(
  `SELECT to_char((NOW() AT TIME ZONE 'America/Matamoros') + make_interval(mins => $1), 'HH24:MI') AS h`, [minutos])).h;
// Todos los días, de `desde` a `hasta` minutos de ahora (mixta: puede cruzar la medianoche).
async function horario(e, desde, hasta) {
  const [entrada, salida] = [await horaMas(desde), await horaMas(hasta)];
  await P.asignarJornada(N, e.id, { tipo: 'mixta', vigente_desde: '2026-01-01',
    dias: [1, 2, 3, 4, 5, 6, 7].map((dia) => ({ dia, entrada, salida })) }, { actorId: ADMIN });
  return { entrada, salida };
}
let DISP = null;
async function entroHace(e, minutos) {
  await pool.query(
    `INSERT INTO xecador_checadas (negocio_id, empleado_id, sucursal_id, dispositivo_id, tipo, hora_oficial, clave, foto)
     VALUES ($1, $2, $3, $4, 'entrada', NOW() - make_interval(mins => $5), $6, 'no_requerida')`,
    [N, e.id, SUC, DISP, minutos, randomUUID()]);
}
const ultimaDe = async (e) => q1(`SELECT id, tipo, foto, foto_motivo FROM xecador_checadas WHERE empleado_id = $1 ORDER BY id DESC LIMIT 1`, [e.id]);

let servidor = null;
async function http(metodo, ruta, { cookie, tablet, cuerpo, superadmin } = {}) {
  const headers = {};
  if (cookie) headers.Cookie = `xabor_sesion=${encodeURIComponent(cookie)}` + (superadmin ? `; ${SA2FA}` : '');
  if (tablet) headers.Authorization = `Bearer ${tablet}`;
  if (cuerpo !== undefined) headers['Content-Type'] = 'application/json';
  const r = await fetch(servidor.base + ruta, { method: metodo, headers, body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo) });
  let datos = null;
  try { datos = await r.json(); } catch { /* no es JSON */ }
  return { status: r.status, datos };
}
const CHK = '/api/personal/checador';
const foto = (si) => http('PUT', `${CHK}/config`, { cookie: COOKIE, cuerpo: { foto_al_checar: si } });
let TABLET = null;

if (PARTES.has('B') || PARTES.has('C')) {
  servidor = await arrancarServidor({ PORT: PUERTO }, { timeoutMs: 120000 });
  const m = await http('PATCH', `/api/superadmin/negocios/${N}/modulos`, { cookie: COOKIE_SUPER, superadmin: true, cuerpo: { modulos: { personal: 'activo' } } });
  assert.strictEqual(m.status, 200, `precondición: módulo encendido (${JSON.stringify(m.datos)})`);
  const c = await http('POST', `${CHK}/dispositivos`, { cookie: COOKIE, cuerpo: { nombre: 'Tablet de la entrada', sucursal_id: SUC } });
  assert.strictEqual(c.status, 201, JSON.stringify(c.datos));
  const v = await http('POST', '/api/checador/vincular', { cuerpo: { codigo: c.datos.codigo } });
  assert.strictEqual(v.status, 200, JSON.stringify(v.datos));
  TABLET = v.datos.token;
  DISP = c.datos.dispositivo.id;
}
const identificar = (pin) => http('POST', '/api/checador/identificar', { tablet: TABLET, cuerpo: { pin } });
async function checar(e, tipo, extra = {}) {
  const id = await identificar(e.pin);
  assert.strictEqual(id.status, 200, JSON.stringify(id.datos));
  return http('POST', '/api/checador/checar', { tablet: TABLET, cuerpo: { pase: id.datos.pase, tipo, clave: randomUUID(), ...extra } });
}
// Una foto JPEG mínima, y una que no lo es.
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(300, 7), Buffer.from([0xff, 0xd9])]).toString('base64');
const NO_JPEG = Buffer.alloc(300, 7).toString('base64');

// ═══ B. Servidor ═══════════════════════════════════════════════════════════
if (PARTES.has('B')) {
  console.log('\n── B. Servidor');

  await t('B1. identificar: con horario, la salida programada y qué preguntar; sin horario o sin turno, nada', async () => {
    const fin = await empleado('Juan Final');
    await horario(fin, -120, 20);
    await entroHace(fin, 60);
    const media = await empleado('Rita Media');
    await horario(media, -120, 180);
    await entroHace(media, 60);
    const libre = await empleado('Omar Libre');
    await entroHace(libre, 60);
    const fuera = await empleado('Sara Fuera');
    await horario(fuera, -120, 20);

    const a = (await identificar(fin.pin)).datos;
    assert.ok(a.minutos_para_salida >= 18 && a.minutos_para_salida <= 21, String(a.minutos_para_salida));
    assert.ok(typeof a.salida_programada === 'string' && !Number.isNaN(Date.parse(a.salida_programada)));
    assert.deepStrictEqual(a.preguntar, { inicio_descanso: 'termino', salida: null });
    const b = (await identificar(media.pin)).datos;
    assert.deepStrictEqual(b.preguntar, { inicio_descanso: null, salida: 'descanso' });
    const c = (await identificar(libre.pin)).datos;
    assert.deepStrictEqual([c.salida_programada, c.minutos_para_salida, c.preguntar], [null, null, { inicio_descanso: null, salida: null }]);
    const d = (await identificar(fuera.pin)).datos;
    assert.deepStrictEqual([d.posibles, d.salida_programada, d.preguntar], [['entrada'], null, { inicio_descanso: null, salida: null }],
      'sin turno abierto no se lee el horario');
    // Lo de antes no cambia (las tablets con la página anterior lo usan).
    assert.deepStrictEqual([a.posibles, a.sugerida], [['salida', 'inicio_descanso'], 'salida']);
  });

  await t('B2. el motivo de «sin foto» se guarda; uno desconocido queda sin dato; una foto inválida es «foto_invalida»', async () => {
    assert.strictEqual((await foto(true)).status, 200);
    try {
      const e = await empleado('Paco Camara');
      const casos = [
        [{ foto_motivo: 'permiso_denegado' }, 'no_disponible', 'permiso_denegado'],
        [{ foto_motivo: 'hackeo' }, 'no_disponible', null],
        [{}, 'no_disponible', null],
        [{ foto: { datos: NO_JPEG } }, 'no_disponible', 'foto_invalida'],
        [{ foto: { datos: JPEG }, foto_motivo: 'sin_camara' }, 'tomada', null],
      ];
      const tipos = ['entrada', 'salida'];
      for (const [i, [extra, estado, motivo]] of casos.entries()) {
        const r = await checar(e, tipos[i % 2], extra);
        assert.strictEqual(r.status, 201, `${i}: ${JSON.stringify(r.datos)}`);
        assert.deepStrictEqual(Object.keys(r.datos.checada).sort(), ['foto', 'hora_oficial', 'id', 'tipo'], 'la respuesta no cambia');
        const u = await ultimaDe(e);
        assert.deepStrictEqual([u.foto, u.foto_motivo], [estado, motivo], `caso ${i} ${JSON.stringify(extra).slice(0, 60)}`);
      }
    } finally { await foto(false); }
    // Sin foto requerida, el motivo no se guarda.
    const e2 = await empleado('Lalo Sinfoto');
    assert.strictEqual((await checar(e2, 'entrada', { foto_motivo: 'permiso_denegado' })).status, 201);
    assert.deepStrictEqual(Object.values(await ultimaDe(e2)).slice(1), ['entrada', 'no_requerida', null]);
  });

  await t('B3. sin conexión también: la checada que llega al sincronizar guarda su motivo', async () => {
    assert.strictEqual((await foto(true)).status, 200);
    try {
      const e = await empleado('Nora Sinred');
      const id = (await identificar(e.pin)).datos;
      const item = { clave: randomUUID(), pase: id.pase, tipo: 'entrada', ref: id.ref, transcurrido_ms: 500,
        hora_dispositivo: new Date().toISOString(), foto_motivo: 'camara_no_lista' };
      const r = await http('POST', '/api/checador/sincronizar', { tablet: TABLET, cuerpo: { checadas: [item] } });
      assert.strictEqual(r.status, 200, JSON.stringify(r.datos));
      assert.strictEqual(r.datos.resultados[0].estado, 'recibida', JSON.stringify(r.datos));
      assert.deepStrictEqual(Object.values(await ultimaDe(e)).slice(1), ['entrada', 'no_disponible', 'camara_no_lista']);
    } finally { await foto(false); }
  });

  await t('B4. la base: el motivo solo va con «sin foto» y solo de la lista; la checada sigue sin poder cambiarse', async () => {
    const e = await empleado('Beto Base');
    const ins = (foto, motivo) => pool.query(
      `INSERT INTO xecador_checadas (negocio_id, empleado_id, sucursal_id, dispositivo_id, tipo, clave, foto, foto_motivo)
       VALUES ($1, $2, $3, $4, 'entrada', $5, $6, $7)`, [N, e.id, SUC, DISP, randomUUID(), foto, motivo]);
    for (const [f, m] of [['tomada', 'permiso_denegado'], ['no_requerida', 'sin_camara'], ['no_disponible', 'otro']]) {
      await assert.rejects(ins(f, m), (err) => err.constraint === 'xecador_checadas_foto_motivo_check', `${f}/${m}`);
    }
    await ins('no_disponible', 'sin_soporte');
    const u = await ultimaDe(e);
    await assert.rejects(pool.query(`UPDATE xecador_checadas SET foto_motivo = 'error_camara' WHERE id = $1`, [u.id]), 'inmutable');
  });

  await t('B5. el estado de la tablet trae la huella de la página (la misma en cada llamada)', async () => {
    const [a, b] = [await http('GET', '/api/checador/estado', { tablet: TABLET }), await http('GET', '/api/checador/estado', { tablet: TABLET })];
    assert.match(a.datos.pagina, /^[0-9a-f]{16}$/);
    assert.strictEqual(a.datos.pagina, b.datos.pagina);
  });

  await t('B6. «Para revisar» trae el motivo de cada «sin foto»', async () => {
    const r = await http('GET', `${CHK}/revisar`, { cookie: COOKIE });
    assert.strictEqual(r.status, 200, JSON.stringify(r.datos));
    const motivos = (r.datos.checadas || []).filter((c) => c.motivos.includes('sin_foto')).map((c) => c.foto_motivo);
    for (const m of ['permiso_denegado', 'foto_invalida', 'camara_no_lista', null]) assert.ok(motivos.includes(m), `falta ${m} en ${motivos}`);
  });
}

// ═══ C. Navegador ══════════════════════════════════════════════════════════
if (PARTES.has('C')) {
  console.log('\n── C. Navegador');
  const { default: puppeteer } = await import('puppeteer');
  const navegador = await puppeteer.launch({ headless: true,
    args: ['--no-sandbox', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
  const ESPERA = { timeout: 8000 };
  const texto = (pagina, sel) => pagina.$eval(sel, (el) => el.innerText);
  const visible = (pagina, sel) => pagina.$eval(sel, (el) => !!el.offsetParent);
  // camara: 'normal' | 'negada' | 'nunca' | 'lenta' (tarda 1.2 s en encender)
  async function abrirTablet({ camara = 'normal', ancho = 800, alto = 1280 } = {}) {
    const ctx = await navegador.createBrowserContext();
    const pagina = await ctx.newPage();
    await pagina.setViewport({ width: ancho, height: alto, hasTouch: true });
    await pagina.evaluateOnNewDocument((modo) => {
      const md = navigator.mediaDevices;
      if (!md || modo === 'normal') return;
      const original = md.getUserMedia.bind(md);
      md.getUserMedia = (c) => (modo === 'negada' ? Promise.reject(new DOMException('No', 'NotAllowedError'))
        : modo === 'nunca' ? new Promise(() => {})
          : new Promise((ok) => setTimeout(ok, 1200)).then(() => original(c)));
    }, camara);
    await pagina.goto(servidor.base + '/checador', { waitUntil: 'networkidle0' });
    await pagina.evaluate((tk) => localStorage.setItem('xecador_tablet_token', tk), TABLET);
    await pagina.reload({ waitUntil: 'networkidle0' });
    await pagina.waitForFunction(() => document.body.dataset.pantalla === 'p-pin', ESPERA);
    return { pagina, ctx };
  }
  async function conPin(pagina, pin) {
    await pagina.waitForFunction(() => document.body.dataset.pantalla === 'p-pin', ESPERA);
    for (const d of pin) await pagina.click(`#pin-teclado [data-tecla="${d}"]`);
    await pagina.click('#pin-teclado [data-tecla="listo"]');
    await pagina.waitForFunction(() => document.body.dataset.pantalla === 'p-confirmar', ESPERA);
  }
  const botones = (pagina, sel = '#c-acciones') => pagina.$$eval(`${sel} button`, (bs) => bs.map((b) => [b.dataset.accion, b.textContent, b.className, b.disabled]));
  const alResultado = (pagina) => pagina.waitForFunction(() => document.body.dataset.pantalla === 'p-resultado', ESPERA);

  await t('C1. a 20 min de su salida, «Salir a descanso» pregunta; «Sí, registrar salida» registra la SALIDA y se despide 3 s', async () => {
    const e = await empleado('Juan Tarde');
    const { salida } = await horario(e, -120, 20);
    await entroHace(e, 60);
    const { pagina, ctx } = await abrirTablet({ ancho: 390, alto: 844 });
    await conPin(pagina, e.pin);
    assert.deepStrictEqual(await botones(pagina), [
      ['salida', 'Registrar SALIDA', 'btn mayor', false], ['inicio_descanso', 'Salir a descanso', 'btn menor', false]]);
    const altos = await pagina.$$eval('#c-acciones button', (bs) => bs.map((b) => b.getBoundingClientRect().height));
    assert.ok(altos[0] > altos[1] * 1.8 && altos[1] >= 44, `alturas ${altos}`);
    await pagina.screenshot({ path: join(CAPTURAS, 'tablet-boton-sugerido.png') });
    await pagina.click('#c-acciones [data-accion="inicio_descanso"]');
    await pagina.waitForFunction(() => !document.getElementById('c-pregunta').classList.contains('oculto'), ESPERA);
    assert.strictEqual(await texto(pagina, '#c-pregunta-titulo'), '¿Ya terminaste tu turno?');
    const [h, m] = salida.split(':').map(Number);
    const esperada = `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
    assert.strictEqual(await texto(pagina, '#c-pregunta-detalle'), `Tu salida es a las ${esperada}.`);
    assert.deepStrictEqual((await botones(pagina, '#c-pregunta-botones')).map(([a, txt]) => [a, txt]),
      [['salida', 'Sí, registrar salida'], ['inicio_descanso', 'No, voy a descanso']]);
    assert.deepStrictEqual(await Promise.all(['#c-acciones', '#c-otra', '#c-ausencia', '#c-semana'].map((s) => visible(pagina, s))),
      [false, false, false, false], 'mientras pregunta, solo la pregunta');
    assert.ok(await visible(pagina, '#c-cancelar'), '«No soy yo / Cancelar» sigue');
    await pagina.screenshot({ path: join(CAPTURAS, 'tablet-pregunta-termino.png') });
    const antes = (await ultimaDe(e)).id;
    await pagina.click('#c-pregunta-botones [data-accion="salida"]');
    await alResultado(pagina);
    const u = await ultimaDe(e);
    assert.ok(u.id > antes && u.tipo === 'salida', JSON.stringify(u));
    assert.strictEqual(await texto(pagina, '#r-texto'), 'Salida registrada');
    assert.match(await texto(pagina, '#r-detalle'), /^\d{1,2}:\d{2} [ap]m — ¡Hasta mañana, Juan!$/);
    await pagina.screenshot({ path: join(CAPTURAS, 'tablet-salida-registrada.png') });
    const t0 = Date.now();
    await pagina.waitForFunction(() => document.body.dataset.pantalla === 'p-pin', { timeout: 6000 });
    assert.ok(Date.now() - t0 < 3600, `vuelve al PIN en ~3 s (${Date.now() - t0} ms)`);
    await ctx.close();
  });

  await t('C2. ya pasada su salida, «No, voy a descanso» registra el descanso («era a las …»)', async () => {
    const e = await empleado('Lupe Pasada');
    await horario(e, -180, -20);
    await entroHace(e, 170);
    const { pagina, ctx } = await abrirTablet();
    await conPin(pagina, e.pin);
    await pagina.click('#c-acciones [data-accion="inicio_descanso"]');
    await pagina.waitForFunction(() => !document.getElementById('c-pregunta').classList.contains('oculto'), ESPERA);
    assert.match(await texto(pagina, '#c-pregunta-detalle'), /^Tu salida era a las \d{1,2}:\d{2} [ap]m\.$/);
    await pagina.click('#c-pregunta-botones [data-accion="inicio_descanso"]');
    await alResultado(pagina);
    assert.strictEqual((await ultimaDe(e)).tipo, 'inicio_descanso');
    assert.strictEqual(await texto(pagina, '#r-texto'), 'Salida a descanso registrada');
    assert.match(await texto(pagina, '#r-detalle'), /— ¡Buen descanso, Lupe!$/);
    await ctx.close();
  });

  await t('C3. a media jornada, «Registrar SALIDA» pregunta «¿Vas a salir a descanso?»; en descanso, solo «Regresar» y sin pregunta', async () => {
    const e = await empleado('Rita Temprano');
    await horario(e, -120, 180);
    await entroHace(e, 60);
    const { pagina, ctx } = await abrirTablet();
    await conPin(pagina, e.pin);
    await pagina.click('#c-acciones [data-accion="salida"]');
    await pagina.waitForFunction(() => !document.getElementById('c-pregunta').classList.contains('oculto'), ESPERA);
    assert.strictEqual(await texto(pagina, '#c-pregunta-titulo'), '¿Vas a salir a descanso?');
    assert.deepStrictEqual((await botones(pagina, '#c-pregunta-botones')).map(([a, txt]) => [a, txt]),
      [['inicio_descanso', 'Sí, salir a descanso'], ['salida', 'No, registrar salida']]);
    await pagina.screenshot({ path: join(CAPTURAS, 'tablet-pregunta-descanso.png') });
    await pagina.click('#c-pregunta-botones [data-accion="inicio_descanso"]');
    await alResultado(pagina);
    assert.strictEqual((await ultimaDe(e)).tipo, 'inicio_descanso');
    await conPin(pagina, e.pin);
    assert.deepStrictEqual(await botones(pagina), [['fin_descanso', 'Regresar de descanso', 'btn mayor', false]]);
    await pagina.click('#c-acciones button');
    await alResultado(pagina);
    assert.strictEqual((await ultimaDe(e)).tipo, 'fin_descanso');
    assert.match(await texto(pagina, '#r-detalle'), /— ¡A darle, Rita!$/);
    await ctx.close();
  });

  await t('C4. sin horario no pregunta: «Salir a descanso» registra directo', async () => {
    const e = await empleado('Omar Sinhorario');
    await entroHace(e, 30);
    const { pagina, ctx } = await abrirTablet();
    await conPin(pagina, e.pin);
    await pagina.click('#c-acciones [data-accion="inicio_descanso"]');
    await alResultado(pagina);
    assert.strictEqual((await ultimaDe(e)).tipo, 'inicio_descanso');
    await ctx.close();
  });

  await t('C5. «Otra opción»: las cuatro; las que no tocan, apagadas y con el porqué; la que toca registra', async () => {
    const e = await empleado('Ema Opciones');
    const { pagina, ctx } = await abrirTablet();
    await conPin(pagina, e.pin);
    assert.deepStrictEqual(await botones(pagina), [['entrada', 'Registrar ENTRADA', 'btn mayor', false]]);
    assert.strictEqual(await visible(pagina, '#c-otras'), false);
    await pagina.click('#c-otra');
    assert.strictEqual(await pagina.$eval('#c-otra', (b) => b.getAttribute('aria-expanded')), 'true');
    assert.deepStrictEqual((await botones(pagina, '#c-otras')).map(([a, , , off]) => [a, off]),
      [['entrada', false], ['inicio_descanso', true], ['fin_descanso', true], ['salida', true]]);
    const razones = await pagina.$$eval('#c-otras .razon', (ps) => ps.map((p) => p.textContent));
    assert.deepStrictEqual(razones.slice(0, 3), ['Primero registra tu entrada.', 'Primero registra tu entrada.', 'Primero registra tu entrada.']);
    assert.match(razones[3], /avisa al encargado/);
    await pagina.screenshot({ path: join(CAPTURAS, 'tablet-otra-opcion.png') });
    await pagina.click('#c-otras [data-accion="entrada"]');
    await alResultado(pagina);
    assert.strictEqual((await ultimaDe(e)).tipo, 'entrada');
    // Ya en turno: «Ya registraste tu entrada» y «No estás en descanso».
    await conPin(pagina, e.pin);
    await pagina.click('#c-otra');
    assert.deepStrictEqual(await pagina.$$eval('#c-otras .razon', (ps) => ps.map((p) => p.textContent)).then((r) => r.slice(0, 2)),
      ['Ya registraste tu entrada.', 'No estás en descanso.']);
    await ctx.close();
  });

  await t('C6. con la cámara negada: avisa «La cámara no funciona, avisa al encargado» y la checada guarda «permiso_denegado»', async () => {
    assert.strictEqual((await foto(true)).status, 200);
    try {
      const e = await empleado('Toño Negada');
      const { pagina, ctx } = await abrirTablet({ camara: 'negada' });
      await conPin(pagina, e.pin);
      await pagina.waitForFunction(() => !document.getElementById('c-camara-falla').classList.contains('oculto'), ESPERA);
      assert.strictEqual(await texto(pagina, '#c-camara-falla'), 'La cámara no funciona, avisa al encargado.');
      assert.strictEqual(await visible(pagina, '#c-nota-foto'), false);
      await pagina.screenshot({ path: join(CAPTURAS, 'tablet-camara-negada.png') });
      await pagina.click('#c-acciones button');
      await alResultado(pagina);
      assert.deepStrictEqual(Object.values(await ultimaDe(e)).slice(1), ['entrada', 'no_disponible', 'permiso_denegado']);
      await ctx.close();
    } finally { await foto(false); }
  });

  await t('C7. la cámara que nunca da imagen: espera ~2.5 s y guarda «camara_no_lista»', async () => {
    assert.strictEqual((await foto(true)).status, 200);
    try {
      const e = await empleado('Iris Nunca');
      const { pagina, ctx } = await abrirTablet({ camara: 'nunca' });
      await conPin(pagina, e.pin);
      const t0 = Date.now();
      await pagina.click('#c-acciones button');
      await alResultado(pagina);
      assert.ok(Date.now() - t0 >= 2300, `esperó ${Date.now() - t0} ms`);
      assert.deepStrictEqual(Object.values(await ultimaDe(e)).slice(1), ['entrada', 'no_disponible', 'camara_no_lista']);
      await ctx.close();
    } finally { await foto(false); }
  });

  await t('C8. la cámara lenta (1.2 s): tocar en cuanto sale el nombre ya NO deja la checada sin foto', async () => {
    assert.strictEqual((await foto(true)).status, 200);
    try {
      const e = await empleado('Gabo Rapido');
      const { pagina, ctx } = await abrirTablet({ camara: 'lenta' });
      await conPin(pagina, e.pin);
      assert.strictEqual(await pagina.$eval('#camara', (v) => v.videoWidth), 0, 'la cámara aún no da imagen al tocar');
      await pagina.click('#c-acciones button');
      await alResultado(pagina);
      const u = await ultimaDe(e);
      assert.deepStrictEqual([u.foto, u.foto_motivo], ['tomada', null]);
      const f = await q1(`SELECT mime, octet_length(datos) AS bytes FROM xecador_checada_fotos WHERE checada_id = $1`, [u.id]);
      assert.ok(f?.mime === 'image/jpeg' && f.bytes > 500, JSON.stringify(f));
      await ctx.close();
    } finally { await foto(false); }
  });

  await t('C9. «Configurar tablet»: nombre, sucursal y «Probar cámara» (funciona, y negada con su motivo); «Volver» la apaga', async () => {
    const { pagina, ctx } = await abrirTablet();
    await pagina.click('#pin-tablet');
    await pagina.waitForFunction(() => document.body.dataset.pantalla === 'p-tablet', ESPERA);
    assert.deepStrictEqual(await Promise.all(['#t-nombre', '#t-sucursal', '#t-negocio', '#t-foto'].map((s) => texto(pagina, s))),
      ['Tablet de la entrada', 'Sucursal Centro', 'Negocio Tablet', 'No']);
    await pagina.click('#t-probar');
    await pagina.waitForFunction(() => document.getElementById('t-camara').classList.contains('bien'), ESPERA);
    assert.strictEqual(await texto(pagina, '#t-camara'), '✓ La cámara funciona.');
    await pagina.screenshot({ path: join(CAPTURAS, 'tablet-configurar.png') });
    await pagina.click('#t-volver');
    await pagina.waitForFunction(() => document.body.dataset.pantalla === 'p-pin', ESPERA);
    assert.strictEqual(await pagina.$eval('#camara-prueba', (v) => !!v.srcObject), false, 'la cámara se apagó');
    await ctx.close();
    const negada = await abrirTablet({ camara: 'negada' });
    await negada.pagina.click('#pin-tablet');
    await negada.pagina.click('#t-probar');
    await negada.pagina.waitForFunction(() => document.getElementById('t-camara').classList.contains('mal'), ESPERA);
    assert.strictEqual(await texto(negada.pagina, '#t-camara'), '✗ La cámara no funciona: no tiene permiso de usar la cámara. Avisa al encargado.');
    await negada.ctx.close();
  });

  await t('C10. una tablet sin autorizar dice «Dispositivo no autorizado»', async () => {
    const ctx = await navegador.createBrowserContext();
    const pagina = await ctx.newPage();
    await pagina.goto(servidor.base + '/checador', { waitUntil: 'networkidle0' });
    await pagina.waitForFunction(() => document.body.dataset.pantalla === 'p-vincular', ESPERA);
    assert.strictEqual(await texto(pagina, '#p-vincular h1'), 'Dispositivo no autorizado');
    await ctx.close();
  });

  await t('C11. versión nueva de la página: se recarga sola en el PIN, no a media checada, y no dos veces en 10 min', async () => {
    const { pagina, ctx } = await abrirTablet();
    await pagina.evaluate(() => { window.__antes = 'sin recargar'; });
    // A media checada no se recarga.
    const e = await empleado('Vale Recarga');
    await conPin(pagina, e.pin);
    assert.strictEqual(await pagina.evaluate(async () => { PAGINA_VISTA = 'una-version-vieja'; await estado(); return recargarSiHayVersionNueva(); }), false);
    await pagina.click('#c-cancelar');
    await pagina.waitForFunction(() => document.body.dataset.pantalla === 'p-pin', ESPERA);
    await Promise.all([pagina.waitForNavigation({ waitUntil: 'networkidle0' }), pagina.evaluate(() => { recargarSiHayVersionNueva(); })]);
    assert.strictEqual(await pagina.evaluate(() => window.__antes), undefined, 'se recargó');
    await pagina.waitForFunction(() => document.body.dataset.pantalla === 'p-pin', ESPERA);
    assert.strictEqual(await pagina.evaluate(async () => { PAGINA_VISTA = 'otra-vieja'; await estado(); return recargarSiHayVersionNueva(); }), false,
      'no se vuelve a recargar antes de 10 minutos');
    await ctx.close();
  });

  // Desde la Fase 2 (30-nov-2026), las que solo no traen foto van al resumen
  // de su semana en «Para resolver», con cuántas por motivo.
  await t('C12. el panel: «Para resolver» dice por qué no hay foto', async () => {
    const ctx = await navegador.createBrowserContext();
    const pagina = await ctx.newPage();
    await pagina.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    await pagina.setCookie({ name: 'xabor_sesion', value: COOKIE, url: servidor.base });
    await pagina.goto(servidor.base + '/personal', { waitUntil: 'networkidle0' });
    const etiquetas = await pagina.evaluate(async () => {
      const r = await fetch('/api/personal/checador/incidencias', { credentials: 'same-origin' }).then((x) => x.json());
      pintarIncidencias(r);
      return [...document.querySelectorAll('#ch-revisar .incidencia')].map((f) => f.innerText);
    });
    const todo = etiquetas.join('\n');
    for (const t of ['la tablet no tiene permiso de cámara', 'la cámara no encendió a tiempo', 'la foto llegó dañada']) {
      assert.ok(todo.includes(t), `falta «${t}»`);
    }
    await ctx.close();
  });

  await navegador.close();
}

if (servidor) servidor.detener();
await pool.end();
console.log(`\n${pasadas} pasadas, ${fallidas} fallidas de ${pasadas + fallidas}`);
if (fallidas) { console.log('\nFallos:'); fallos.forEach((f) => console.log(' - ' + f)); }
process.exit(fallidas ? 1 : 0);
