// Fase 7 del rediseño de Personal (30-nov-2026): lenguaje y detalles.
//  - El tipo de jornada se calcula solo (LFT art. 60) en el panel y en el servidor.
//  - «¿Desde cuándo aplica?» empieza en hoy: «Los días anteriores no se modifican.»
//  - La sucursal se muestra con su nombre real, nunca «Principal».
//  - Textos revisados y, a 390 px, ninguna pestaña se sale de lado ni tiene botones de menos de 44 px.
// Solo PostgreSQL local desechable. Nombres genéricos de prueba; ninguna persona real.
// SOLO_MODELO=1 corre solo el cálculo del tipo (sin base ni navegador).
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { tipoDelTurno, tipoDeJornada, avisoTurnoLargo, medirTurno } from '../panel/personal-jornada-tipo.js';

let pasadas = 0, fallidas = 0, server, browser, pool;
const t = async (nombre, fn) => { try { await fn(); pasadas++; console.log('OK ' + nombre); } catch (e) { fallidas++; console.error('FALLO ' + nombre + ' ' + e.stack); } };
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const fin = async () => {
  try { await browser?.close(); } catch {}
  try { await server?.detener?.(); } catch {}
  try { await pool?.end(); } catch {}
  console.log(`RESULTADO ${pasadas} pasadas, ${fallidas} fallidas`);
  process.exit(fallidas ? 1 : 0);
};

try {
  await t('1. el tipo de un turno sigue la LFT (art. 60): 6–20 diurna, 20–6 nocturna, mixta con menos de 3 h 30 min de noche', () => {
    const casos = [
      ['08:00', '16:00', 'diurna'], ['06:00', '20:00', 'diurna'], ['05:30', '14:00', 'mixta'], ['14:00', '22:00', 'mixta'],
      ['16:30', '23:00', 'mixta'], ['16:30', '23:59', 'nocturna'], ['16:00', '23:30', 'nocturna'], ['18:00', '02:00', 'nocturna'], ['22:00', '06:00', 'nocturna'],
      ['23:00', '01:00', 'nocturna'], ['20:00', '23:00', 'nocturna'], ['05:00', '07:00', 'mixta'], ['00:00', '06:00', 'nocturna'],
    ];
    for (const [e, s, tipo] of casos) assert.equal(tipoDelTurno(e, s), tipo, `${e} a ${s}`);
    assert.deepEqual(medirTurno('14:00', '22:00'), { minutos: 480, nocturnos: 120, cruza: false });
    assert.deepEqual(medirTurno('22:00', '06:00'), { minutos: 480, nocturnos: 480, cruza: true });
    for (const [e, s] of [['08:00', '08:00'], ['', '16:00'], ['8:00', '16:00'], ['24:00', '06:00'], [null, undefined]]) assert.equal(tipoDelTurno(e, s), null, `${e} a ${s}`);
  });
  await t('2. el horario base toma el día más nocturno y explica por qué', () => {
    const semana = (...extra) => [1, 2, 3].map((dia) => ({ dia, entrada: '08:00', salida: '16:00' })).concat(extra);
    assert.deepEqual(tipoDeJornada(semana()), { tipo: 'diurna', razon: 'Todas sus horas caen entre las 6:00 y las 20:00.' });
    assert.deepEqual(tipoDeJornada(semana({ dia: 5, entrada: '14:00', salida: '22:00' })),
      { tipo: 'mixta', razon: 'El viernes trabaja 2 h entre las 20:00 y las 6:00 (menos de 3 h 30 min).' });
    assert.deepEqual(tipoDeJornada(semana({ dia: 5, entrada: '14:00', salida: '22:00' }, { dia: 6, entrada: '16:00', salida: '23:30' })),
      { tipo: 'nocturna', razon: 'El sábado trabaja 3 h 30 min entre las 20:00 y las 6:00 (3 h 30 min o más cuenta como nocturna).' });
    assert.deepEqual(tipoDeJornada([{ dia: 7, entrada: '22:00', salida: '06:00' }]), { tipo: 'nocturna', razon: 'El domingo trabaja solo entre las 20:00 y las 6:00.' });
    assert.deepEqual(tipoDeJornada([]), { tipo: null, razon: '' });
    assert.deepEqual(tipoDeJornada([{ dia: 1, entrada: 'x', salida: 'y' }]), { tipo: null, razon: '' });
  });
  await t('3. a. m. por p. m.: solo un turno que pasa de la medianoche y dura más de 12 h', () => {
    assert.equal(avisoTurnoLargo('08:00', '03:00', 1),
      'El lunes el turno de 08:00 a 03:00 terminaría al día siguiente y duraría 19 h. Si sale por la tarde, revisa que diga p.m. (las 3 de la tarde son las 15:00).');
    assert.match(avisoTurnoLargo('18:00', '06:30'), /^El turno de 18:00 a 06:30 terminaría al día siguiente y duraría 12 h 30 min\./);
    for (const [e, s] of [['19:00', '07:00'], ['22:00', '06:00'], ['14:00', '02:00'], ['06:00', '20:00'], ['00:30', '23:30']]) assert.equal(avisoTurnoLargo(e, s), null, `${e} a ${s}`);
  });
  if (process.env.SOLO_MODELO === '1') await fin();

  const db = new URL(process.env.DATABASE_URL || 'postgresql://x@nadie/no');
  if (!['localhost', '127.0.0.1', '::1'].includes(db.hostname) || !db.pathname.startsWith('/test_')) throw Error('Requiere base local test_*');
  const { default: puppeteer } = await import('puppeteer');
  const D = await import('../src/services/database.js');
  pool = D.pool;
  const P = await import('../src/services/personalService.js');
  const C = await import('../src/services/checadorService.js');
  const CAL = await import('../src/services/calendarioPersonal.js');
  const H = await import('../src/services/horasService.js');
  const X = await import('../src/services/exportacionService.js');
  const { sqlNombreSucursal } = await import('../src/services/nombreSucursal.js');
  const { sumarDias } = await import('../src/services/horasChecador.js');
  const { crearTokenSesion } = await import('../src/services/session.js');
  const { arrancarServidor } = await import('./lib-servidor.mjs');

  // Datos: un negocio con su sucursal «Principal» y otra con nombre propio.
  const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Matamoros', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const dow = new Date(hoy + 'T12:00:00Z').getUTCDay() || 7, LUNES = sumarDias(hoy, 1 - dow), PROXIMO = sumarDias(LUNES, 7);
  const nid = randomUUID(), uid = randomUUID(), sup = randomUUID(), principal = randomUUID(), norte = randomUUID();
  const slug = 'lenguaje-' + randomUUID().slice(0, 8), NEGOCIO = 'Restaurante Prueba ' + slug.slice(-4);
  await pool.query('INSERT INTO negocios(id,nombre,slug) VALUES($1,$2,$3)', [nid, NEGOCIO, slug]);
  for (const [id, nombre] of [[uid, 'Administradora'], [sup, 'Superadmin']]) await pool.query("INSERT INTO usuarios(id,negocio_id,nombre,email,password_hash) VALUES($1,$2,$3,$4,'x')", [id, nid, nombre, slug + id + '@test.local']);
  await pool.query("INSERT INTO usuario_negocios(usuario_id,negocio_id,rol) VALUES($1,$2,'admin')", [uid, nid]);
  await pool.query('INSERT INTO administradores_plataforma(usuario_id,activo) VALUES($1,true)', [sup]);
  await D.actualizarModulosNegocioSuperadmin(nid, { personal: 'activo' }, sup);
  await pool.query("INSERT INTO sucursales(id,negocio_id,nombre,created_at) VALUES($1,$2,'Principal',NOW()-interval '1 day'),($3,$2,'Sucursal Norte',NOW())", [principal, nid, norte]);
  const disp = await C.crearDispositivo(nid, { nombre: 'Tablet Caja', sucursal_id: principal }, { actorId: uid });
  const alta = (numero, nombre, sucursal_id) => P.crearEmpleado(nid, { numero, nombre, puesto: 'Cocina', sucursal_id, fecha_ingreso: '2026-01-05' }, { actorId: uid });
  const ana = await alta(1, 'Ana Prueba', principal), beto = await alta(2, 'Beto Prueba', norte), caro = await alta(3, 'Caro Prueba', principal);
  const seis = [1, 2, 3, 4, 5, 6].map((dia) => ({ dia, entrada: '08:00', salida: '16:00' }));
  const versiones = async (e) => (await pool.query(
    `SELECT j.id, j.tipo, to_char(j.vigente_desde,'YYYY-MM-DD') AS desde FROM xecador_jornadas j WHERE j.empleado_id=$1 ORDER BY j.id`, [e.id])).rows;
  const falla = async (fn, codigo, texto) => {
    try { await fn(); } catch (e) { assert.equal(e.codigo, codigo, e.message); if (texto) assert.match(e.message, texto); return e; }
    assert.fail('debía fallar con ' + codigo);
  };

  await t('4. el servidor calcula el tipo y no le cree al panel', async () => {
    await P.asignarJornada(nid, ana.id, { vigente_desde: '2026-01-05', tipo: 'nocturna', dias: seis }, { actorId: uid });
    await P.asignarJornada(nid, beto.id, { vigente_desde: '2026-01-05', tipo: 'diurna', dias: [{ dia: 1, entrada: '14:00', salida: '22:00' }] }, { actorId: uid });
    await P.asignarJornada(nid, caro.id, { vigente_desde: '2026-01-05', dias: [{ dia: 2, entrada: '22:00', salida: '06:00' }] }, { actorId: uid });
    assert.deepEqual([await versiones(ana), await versiones(beto), await versiones(caro)].map((v) => v.map((x) => x.tipo)), [['diurna'], ['mixta'], ['nocturna']]);
  });
  await t('5. a. m. por p. m. se rechaza en cualquier tipo; 12 h nocturnas sí se aceptan', async () => {
    await falla(() => P.asignarJornada(nid, caro.id, { vigente_desde: hoy, dias: [{ dia: 4, entrada: '08:00', salida: '03:00' }] }, { actorId: uid }),
      'HORARIO_INVALIDO', /^El jueves el turno de 08:00 a 03:00 terminaría al día siguiente y duraría 19 h\. Si sale por la tarde, revisa que diga p\.m\./);
    assert.equal((await versiones(caro)).length, 1, 'no se guardó nada');
    await P.asignarJornada(nid, caro.id, { vigente_desde: sumarDias(hoy, 1), dias: [{ dia: 2, entrada: '19:00', salida: '07:00' }] }, { actorId: uid });
    assert.deepEqual((await versiones(caro)).map((v) => v.tipo), ['nocturna', 'nocturna']);
  });
  await t('6. un cambio aplica de hoy en adelante y los días anteriores no se modifican', async () => {
    const antes = await versiones(ana);
    await falla(() => P.asignarJornada(nid, ana.id, { vigente_desde: sumarDias(hoy, -1), dias: seis }, { actorId: uid }),
      'VIGENCIA_INVALIDA', /aplica de hoy en adelante \(los días anteriores no se modifican\)/);
    await falla(() => P.asignarJornada(nid, ana.id, { vigente_desde: '2026-02-30', dias: seis }, { actorId: uid }), 'VIGENCIA_INVALIDA', /^Fecha de inicio: esa fecha no existe/);
    assert.deepEqual(await versiones(ana), antes, 'las versiones guardadas quedan intactas');
  });
  await t('7. Horarios (calendario): el tipo de un cambio también se calcula; a. m. por p. m. se rechaza', async () => {
    const semana = await CAL.calendarioDeSemana(nid, { semana: PROXIMO });
    const d = semana.empleados.find((e) => e.id === ana.id).dias[0];
    assert.equal(d.editable, true, JSON.stringify(d));
    const cambio = (entrada, salida, tipo) => ({ clave: randomUUID(), origen: 'dia', motivo: 'Prueba de tipo', cambios: [{ empleado_id: ana.id, fecha: d.fecha, base: d.base, huella: d.huella, accion: 'turno', tipo, entrada, salida }] });
    await falla(() => CAL.guardarCalendario(nid, cambio('09:00', '02:00', 'nocturna'), { actorId: uid }), 'HORARIO_INVALIDO', /duraría 17 h\. Si sale por la tarde/);
    await CAL.guardarCalendario(nid, cambio('16:00', '23:30', 'diurna'), { actorId: uid });
    const { rows: [fila] } = await pool.query(`SELECT tipo, to_char(entrada,'HH24:MI') e, to_char(salida,'HH24:MI') s FROM xecador_turnos_calendario WHERE empleado_id=$1 AND fecha=$2 ORDER BY id DESC LIMIT 1`, [ana.id, d.fecha]);
    assert.deepEqual(fila, { tipo: 'nocturna', e: '16:00', s: '23:30' });
  });
  await t('8. la sucursal «Principal» se muestra con el nombre del negocio; la base, la bitácora y la exportación legal no cambian', async () => {
    assert.deepEqual((await P.listarSucursales(nid)).map((s) => s.nombre), [NEGOCIO, 'Sucursal Norte']);
    const lista = await P.listarEmpleados(nid);
    assert.deepEqual(lista.map((e) => [e.nombre, e.sucursal_nombre]), [['Ana Prueba', NEGOCIO], ['Beto Prueba', 'Sucursal Norte'], ['Caro Prueba', NEGOCIO]]);
    assert.equal((await CAL.calendarioDeSemana(nid, { semana: LUNES })).empleados.find((e) => e.id === ana.id).sucursal, NEGOCIO);
    const horas = (await H.horasDeSemana(nid, { semana: LUNES })).empleados;
    assert.deepEqual([ana, beto].map((x) => horas.find((e) => e.id === x.id).sucursal), [NEGOCIO, 'Sucursal Norte']);
    assert.equal((await C.listarDispositivos(nid))[0].sucursal, NEGOCIO);
    assert.equal(disp.dispositivo.sucursal, NEGOCIO, 'al autorizar la tablet');
    // Lo guardado sigue igual.
    assert.equal((await pool.query('SELECT nombre FROM sucursales WHERE id=$1', [principal])).rows[0].nombre, 'Principal');
    // La exportación legal entrega el nombre guardado. La entrada sin salida va el
    // domingo pasado: cae en la última semana terminada, la que abre la prenómina
    // (la prueba 14 busca su «1 empleado con turnos incompletos»), cualquier día que se corra.
    const domingoPasado = sumarDias(LUNES, -1);
    await pool.query(`INSERT INTO xecador_checadas(negocio_id,empleado_id,sucursal_id,dispositivo_id,tipo,hora_oficial,clave,foto,revision)
      VALUES($1,$2,$3,$4,'entrada',$5,$6,'no_requerida','{}')`, [nid, ana.id, principal, disp.dispositivo.id, `${domingoPasado}T08:00:00-06:00`, randomUUID()]);
    const csv = (await X.exportarCsv(nid, { desde: domingoPasado, hasta: hoy })).contenido;
    assert.ok(csv.includes('Principal'), 'el registro legal dice «Principal»');
    // «Sucursal principal» (registro Básico) y con espacios o mayúsculas también; un nombre propio, tal cual.
    const { rows } = await pool.query(`SELECT ${sqlNombreSucursal('s')} AS n FROM (VALUES ('Sucursal principal',$1::uuid),(' PRINCIPAL ',$1::uuid),('Obispado',$1::uuid),(NULL,$1::uuid)) s(nombre,negocio_id)`, [nid]);
    assert.deepEqual(rows.map((r) => r.n), [NEGOCIO, NEGOCIO, 'Obispado', null]);
    assert.throws(() => sqlNombreSucursal('s; DROP'), /Alias/);
    // Los recibos de prenómina no repiten el nombre del negocio cuando la sucursal no tiene nombre propio.
    const { htmlRecibos } = await import('../src/services/prenominaPersonalModelo.js');
    const r = { id: 1, semana: { lunes: LUNES, domingo: sumarDias(LUNES, 6) }, empleados: [{ nombre: 'Ana Prueba', numero: 1, sucursal: NEGOCIO, lineas: [], total_centavos: 0 }, { nombre: 'Beto Prueba', numero: 2, sucursal: 'Sucursal Norte', lineas: [], total_centavos: 0 }] };
    const cabeceras = [...htmlRecibos(r, 'Preparada', { negocio: NEGOCIO }).matchAll(/<header><div>(.*?)<\/div>/g)].map((m) => m[1].replace(/<[^>]+>/g, ''));
    assert.deepEqual(cabeceras, [NEGOCIO, `${NEGOCIO} · Sucursal Norte`]);
  });

  server = await arrancarServidor({ PORT: '4801' }, { timeoutMs: 30000 });
  browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox'] });
  const page = await browser.newPage(), errores = [];
  page.on('pageerror', (e) => errores.push(e.message));
  await page.setViewport({ width: 1280, height: 1000 });
  await page.setCookie({ name: 'xabor_sesion', value: crearTokenSesion({ usuarioId: uid, negocioId: nid, rol: 'admin' }), url: server.base });
  const capturas = resolve('informes/personal-lenguaje'); mkdirSync(capturas, { recursive: true });
  const foto = (n) => page.screenshot({ path: resolve(capturas, n + '.png') });
  const ir = async (tab) => {
    await page.goto(server.base + '/personal', { waitUntil: 'networkidle0' });
    await page.waitForFunction(() => !!window.XaborJornadaTipo && !document.querySelector('#pestanas').classList.contains('oculto'));
    if (tab) { await page.click('#' + tab); await espera(600); }
  };
  const valor = (sel, v) => page.$eval(sel, (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }, v);
  const texto = (sel) => page.$eval(sel, (el) => el.innerText.trim());
  const abrirHorario = async (id) => {
    await ir('tab-empleados');
    await page.waitForSelector(`#lista .emp[data-id="${id}"] .mas`);
    await page.click(`#lista .emp[data-id="${id}"] .mas`); await page.waitForSelector('#emp-menu:not([hidden])');
    await page.click('#emp-menu [data-accion="jornada"]'); await page.waitForSelector('#dlg-jornada[open]');
    await page.waitForFunction(() => !document.getElementById('jor-guardar').disabled);
  };
  const dani = await alta(4, 'Dani Prueba', norte);

  await t('9. «Horario base»: sin lista de tipos; «¿Desde cuándo aplica?» empieza en hoy y el tipo se calcula al escribir', async () => {
    await abrirHorario(dani.id);
    assert.equal(await page.$('select#jor-tipo'), null, 'ya no se elige el tipo');
    assert.equal(await page.$eval('label[for="jor-desde"]', (l) => l.textContent), '¿Desde cuándo aplica? *');
    assert.equal(await page.$eval('#jor-desde', (i) => i.value), hoy);
    assert.equal(await texto('#jor-pista-desde'), 'Los días anteriores no se modifican. Es su primer horario: si ya trabajaba aquí, puede aplicar desde su ingreso.');
    assert.equal(await texto('#jor-desde-ingreso'), 'Desde su ingreso (5 ene 2026)');
    assert.equal(await texto('#jor-actual'), 'Todavía no tiene horario base.');
    assert.equal(await texto('#jor-tipo'), '—');
    await page.click('#jor-d1'); await valor('#jor-e1', '14:00'); await valor('#jor-s1', '22:00');
    assert.equal(await texto('#jor-tipo'), 'Mixta');
    assert.equal(await texto('#jor-tipo-razon'), 'El lunes trabaja 2 h entre las 20:00 y las 6:00 (menos de 3 h 30 min).');
    await valor('#jor-s1', '18:00'); assert.equal(await texto('#jor-tipo'), 'Diurna');
    await foto('1-horario-base');
  });
  await t('10. a. m. por p. m. se avisa sin ir al servidor; «Desde su ingreso» y guardar con el tipo calculado', async () => {
    const puts = []; const alPedir = (r) => { if (r.method() === 'PUT' && r.url().includes('/jornada')) puts.push(r.url()); };
    page.on('request', alPedir);
    await page.click('#jor-d5'); await valor('#jor-e5', '08:00'); await valor('#jor-s5', '03:00');
    await page.click('#jor-guardar');
    await page.waitForFunction(() => document.getElementById('jor-error').innerText.includes('p.m.'));
    assert.equal(await texto('#jor-error'), 'El viernes el turno de 08:00 a 03:00 terminaría al día siguiente y duraría 19 h. Si sale por la tarde, revisa que diga p.m. (las 3 de la tarde son las 15:00).');
    assert.deepEqual(puts, [], 'no se mandó nada');
    await foto('2-am-pm');
    await valor('#jor-e5', '22:00'); await valor('#jor-s5', '06:00');
    assert.equal(await texto('#jor-tipo'), 'Nocturna');
    await page.click('#jor-desde-ingreso'); assert.equal(await page.$eval('#jor-desde', (i) => i.value), '2026-01-05');
    await page.click('#jor-guardar'); await page.waitForFunction(() => !document.querySelector('#dlg-jornada[open]'));
    page.off('request', alPedir);
    assert.deepEqual((await versiones(dani)).map((v) => [v.tipo, v.desde]), [['nocturna', '2026-01-05']]);
  });
  await t('11. al cambiarlo: empieza en hoy, no deja ir atrás y avisa si el tipo guardado no coincide con sus horas', async () => {
    // Una versión de antes de la Fase 7, clasificada a mano como diurna (la tabla es de solo inserción).
    const { rows: [vieja] } = await pool.query(`INSERT INTO xecador_jornadas(negocio_id,empleado_id,vigente_desde,tipo,creado_por) VALUES($1,$2,'2026-02-02','diurna',$3) RETURNING id`, [nid, dani.id, uid]);
    await pool.query(`INSERT INTO xecador_jornada_dias(jornada_id,dia,entrada,salida) VALUES($1,1,'14:00','18:00'),($1,5,'22:00','06:00')`, [vieja.id]);
    await abrirHorario(dani.id);
    assert.equal(await page.$eval('#jor-desde', (i) => [i.value, i.min].join(' ')), `${hoy} ${hoy}`);
    assert.equal(await texto('#jor-pista-desde'), 'Los días anteriores no se modifican.');
    assert.equal(await page.$eval('#jor-desde-ingreso', (b) => b.classList.contains('oculto')), true);
    assert.match(await texto('#jor-actual'), /^Ahora: Diurna desde 2 feb 2026/);
    assert.equal(await texto('#jor-tipo'), 'Nocturna');
    assert.match(await texto('#jor-tipo-razon'), /Su horario guardado dice «Diurna»; al guardar queda «Nocturna»\.$/);
    await valor('#jor-desde', sumarDias(hoy, -1)); await page.click('#jor-guardar');
    await page.waitForFunction(() => document.getElementById('jor-error').innerText.includes('de hoy en adelante'));
    await page.click('#jor-cancelar');
    assert.deepEqual((await versiones(dani)).map((v) => [v.tipo, v.desde]), [['nocturna', '2026-01-05'], ['diurna', '2026-02-02']], 'lo guardado no se toca');
  });
  await t('12. Horarios: el día y «Cambiar solo esta semana» muestran el tipo calculado', async () => {
    await ir('tab-turnos'); await page.waitForSelector('#ct-tabla .ct-dia');
    await page.click('#ct-siguiente'); await page.waitForFunction(() => !document.getElementById('ct-estado').textContent.includes('Cargando'));
    await page.click(`#ct-tabla [data-ct-empleado="${beto.id}"] .ct-dia`); await page.waitForSelector('#ct-dia-dialogo[open]');
    assert.equal(await page.$('select#ct-dia-tipo'), null);
    assert.equal(await texto('#ct-dia-tipo'), 'Mixta', 'su lunes es de 14:00 a 22:00');
    await valor('#ct-dia-entrada', '08:00'); await valor('#ct-dia-salida', '16:00');
    assert.equal(await texto('#ct-dia-tipo'), 'Diurna');
    await page.$eval('#ct-dia-dialogo', (d) => d.close());
    await page.click('#ct-asignar'); await page.waitForSelector('#ct-asignar-dialogo[open]');
    assert.equal(await texto('#ct-asignar-tipo'), 'Diurna', '08:00 a 16:00 de inicio');
    await valor('#ct-asignar-salida', '03:00');
    assert.match(await texto('#ct-asignar-resumen'), /terminaría al día siguiente y duraría 19 h/);
    assert.equal(await page.$eval('#ct-asignar-guardar', (b) => b.disabled), true);
    await foto('3-cambiar-semana');
    await page.$eval('#ct-asignar-dialogo', (d) => d.close());
  });
  await t('13. sueldos: «¿Desde cuándo aplica?» empieza en hoy y explica la semana', async () => {
    await ir('tab-empleados'); await page.waitForSelector(`#lista .emp[data-id="${ana.id}"] .mas`);
    await page.click(`#lista .emp[data-id="${ana.id}"] .mas`); await page.waitForSelector('#emp-menu:not([hidden])');
    await page.click('#emp-menu [data-accion="sueldo"]'); await page.waitForSelector('#dlg-sueldo[open]');
    assert.equal(await page.$eval('#su-desde', (i) => i.value), hoy);
    const lunes = await page.evaluate((l) => fechaCorta(l), LUNES);
    assert.equal(await texto('#su-desde-texto'), `Aplica a toda la semana del lunes ${lunes} (de lunes a domingo). Las semanas anteriores no se modifican.`);
    await page.$eval('#dlg-sueldo', (d) => d.close());
  });
  await t('14. ningún texto de Personal dice «Principal», «Vigente desde», «rige» ni «computables»', async () => {
    await ir();
    let todo = '';
    for (const tab of ['tab-hoy', 'tab-turnos', 'tab-checador', 'tab-ausencias', 'tab-prenomina', 'tab-empleados']) { await page.click('#' + tab); await espera(700); todo += '\n' + await page.evaluate(() => document.body.innerText); }
    for (const prohibido of [/\bPrincipal\b/, /Vigente desde/i, /\brige\b/i, /computables/i, /Tipo de jornada \*/, /\b1 (empleados|solicitudes)\b/]) assert.doesNotMatch(todo, prohibido);
    assert.match(todo, /Antes de cerrar la semana: 1 empleado con turnos incompletos/, 'en singular');
    assert.ok(todo.includes(NEGOCIO), 'se ve el nombre del negocio en lugar de «Principal»');
    const fuentes = ['panel/personal.html', 'panel/checador.html', ...['calendario', 'ficha', 'asistencia', 'asistencia-modelo', 'hoy', 'hoy-modelo', 'prenomina', 'operacion', 'vacaciones'].map((n) => `panel/personal-${n}.js`)]
      .concat(['src/services/cierrePersonalDatos.js', 'src/services/prenominaPersonal.js'])
      .map((f) => readFileSync(f, 'utf8')).join('\n');
    for (const viejo of ['Vigente desde', 'h computables', 'Elige el tipo de jornada', 'una jornada diurna no pasa de la medianoche', 'Jornada parcial', 'Falta asignar jornada', 'sin jornada asignada', 'en Checador', 'solicitudes de ausencia']) assert.ok(!fuentes.includes(viejo), viejo);
  });
  await t('15. a 390 px ninguna pestaña se sale de lado y todos los botones miden 44 px o más', async () => {
    await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
    await ir();
    const problemas = [];
    for (const tab of ['tab-hoy', 'tab-turnos', 'tab-checador', 'tab-ausencias', 'tab-prenomina', 'tab-empleados']) {
      await page.click('#' + tab); await espera(900);
      const r = await page.evaluate(() => ({
        ancho: document.documentElement.scrollWidth,
        bajos: [...document.querySelectorAll('button')].filter((b) => b.offsetParent && !b.closest('dialog:not([open])') && b.getBoundingClientRect().height < 44)
          .map((b) => (b.id || b.className || '') + ':' + b.textContent.trim().slice(0, 30)),
      }));
      if (r.ancho > 391) problemas.push(`${tab}: ancho ${r.ancho}`);
      if (r.bajos.length) problemas.push(`${tab}: ${r.bajos.join(' | ')}`);
      if (r.ancho > 391 || r.bajos.length) console.log('390 px', tab, JSON.stringify(r));
      await foto('390-' + tab);
    }
    assert.deepEqual(problemas, []);
  });
  await t('16. a 390 px el diálogo de horario base cabe y sus botones se pueden tocar', async () => {
    await abrirHorario(ana.id);
    const r = await page.evaluate(() => {
      const d = document.getElementById('dlg-jornada');
      return { cabe: d.scrollWidth <= d.clientWidth + 1, bajos: [...d.querySelectorAll('button')].filter((b) => b.offsetParent && b.getBoundingClientRect().height < 44).map((b) => b.id) };
    });
    assert.deepEqual(r, { cabe: true, bajos: [] });
    await foto('4-horario-base-390');
    await page.$eval('#dlg-jornada', (d) => d.close());
    await page.setViewport({ width: 1280, height: 1000 });
  });
  await t('17. la tablet dice «h trabajadas» y no repite el nombre del negocio', async () => {
    const html = readFileSync('panel/checador.html', 'utf8');
    assert.ok(html.includes("' h trabajadas'") && !html.includes('computables'));
    assert.ok(html.includes("d.sucursal !== d.negocio ? d.sucursal : ''"));
    const r = await C.vincularDispositivo((await C.crearDispositivo(nid, { nombre: 'Tablet Barra', sucursal_id: principal }, { actorId: uid })).codigo);
    assert.deepEqual([r.dispositivo.negocio, r.dispositivo.sucursal], [NEGOCIO, NEGOCIO], 'la tablet recibe el nombre real');
  });
  await t('18. sin errores de JavaScript en la página', () => { assert.deepEqual(errores, []); });
} catch (e) {
  fallidas++; console.error('FALLO general ' + e.stack);
}
await fin();
