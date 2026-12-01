// Incapacidades del IMSS en Personal (1-dic-2026, migración 178).
// El administrador registra la incapacidad con su certificado (tipo, inicial /
// subsecuente / recaída, folio y días autorizados); queda aprobada al guardarla.
// En la prenómina los días de trabajo que cubre no se pagan («los cubre el
// IMSS», decisión del dueño): un salario del día por día, sin pasar del sueldo
// de la semana junto con las faltas.
// Solo PostgreSQL local desechable (test_*). Nombres genéricos de prueba; ninguna persona real.
//   SOLO_MODELO=1  corre solo las pruebas del cálculo (sin base ni navegador).
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { calcularPrenomina, csvPrenomina, htmlRecibos } from '../src/services/prenominaPersonalModelo.js';
import { horasDeLaSemana, jornadaDelDia, sumarDias, msLocal } from '../src/services/horasChecador.js';
import { horarioDeLaSemana, medidaDelHorario } from '../panel/personal-tarifa.js';

let pasadas = 0, fallidas = 0;
const t = async (nombre, fn) => { try { await fn(); pasadas++; console.log('OK ' + nombre); } catch (e) { fallidas++; console.error('FALLO ' + nombre + ' ' + e.stack); } };

// ── A. El cálculo: la función real de horas con turnos armados a mano ───────
const L = '2026-11-23';
const lunASab = [1, 2, 3, 4, 5, 6].map((dia) => ({ dia, entrada: '08:00', salida: '16:00' }));
const J = [{ id: 1, vigente_desde: '2026-01-01', tipo: 'diurna', dias: lunASab }];
const tr = (fecha, de, a) => ({ inicio: msLocal(fecha, de), entrada: msLocal(fecha, de), salida: msLocal(fecha, a), descansos: [], eventos: [], notas: new Set() });
function emp(id, { trabaja = [0, 1, 2, 3, 4, 5], ausencias = [], ajustes = [] } = {}) {
 const turnos = trabaja.map((i) => tr(sumarDias(L, i), '08:00', '16:00'));
 return { id, numero: 1, nombre: 'Prueba ' + id, sucursal: 'Sucursal de prueba', aceptacion: { estado: 'sin_respuesta' },
  ...horasDeLaSemana({ lunes: L, ahora: sumarDias(L, 8) + 'T18:00:00Z', jornadas: J, calendario: [], ausencias, ajustes, fechaIngreso: '2026-01-01', turnos }) };
}
function baseDe(jornadas, lunes) {
 const turno = {};
 for (let i = 0; i < 7; i++) { const f = sumarDias(lunes, i), { jornada, dia } = jornadaDelDia(jornadas, f); if (jornada) turno[f] = !!dia; }
 return { laborables: medidaDelHorario(horarioDeLaSemana(jornadas, lunes)).dias, turno };
}
function calc(e, { sinBase = false } = {}) {
 const reporte = { semana: { lunes: L, domingo: sumarDias(L, 6) }, empleados: [e], solicitudes_pendientes: [] };
 const bases = sinBase ? new Map() : new Map([[e.id, baseDe(J, L)]]);
 return calcularPrenomina(reporte, [{ id: 1, empleado_id: e.id, semanal_centavos: 250000, hora_centavos: 5000 }], { bases }).empleados[0];
}
const SALARIO_DIA = 41667;                                 // $2,500 ÷ 6 días
const MOTIVO = 'Enfermedad general · certificado inicial · folio AB123456';
const incap = (id, dias, motivo = MOTIVO) => ({ id, categoria: 'incapacidad', motivo, desde: dias[0], hasta: dias.at(-1), version: 1, dias });
const lineasDe = (e, tipo) => e.lineas.filter((l) => l.tipo === tipo);

await t('A1. tres días de incapacidad no se pagan: una línea, un salario del día por día, con el certificado', () => {
 const e = calc(emp('a', { trabaja: [3, 4, 5], ausencias: [incap(7, ['2026-11-23', '2026-11-24', '2026-11-25'])] }));
 assert.equal(e.faltas, 0, 'la incapacidad no es falta'); assert.equal(e.faltas_centavos, 0);
 assert.equal(e.incapacidad_dias, 3); assert.equal(e.incapacidad_centavos, 3 * SALARIO_DIA);
 assert.equal(e.descuentos_centavos, 3 * SALARIO_DIA); assert.equal(e.total_centavos, 250000 - 3 * SALARIO_DIA);
 const [l, ...otras] = lineasDe(e, 'incapacidad'); assert.equal(otras.length, 0);
 assert.equal(l.texto, 'Incapacidad: lunes 23, martes 24, miércoles 25'); assert.equal(l.centavos, -3 * SALARIO_DIA);
 assert.equal(l.detalle, `No se paga: la cubre el IMSS. Se descuentan 3 salarios del día (3 × $416.67). ${MOTIVO}.`);
 assert(!e.lineas.some((x) => x.tipo === 'info' && /^Incapacidad/.test(x.texto)), 'ya no sale como «No se descuenta»');
 assert(e.notas.includes(l.texto)); assert.deepEqual(e.bloqueos, []);
 assert.equal(e.base_centavos + e.extras_dobles_centavos + e.extras_triples_centavos + e.adicionales_centavos - e.descuentos_centavos, e.total_centavos, 'las columnas de siempre siguen sumando');
});
await t('A2. un día: «Se descuenta un salario del día»; dos incapacidades en la semana son dos líneas', () => {
 const e = calc(emp('a', { trabaja: [1, 3, 4, 5], ausencias: [incap(7, ['2026-11-23']), incap(8, ['2026-11-25'], 'Enfermedad general · certificado subsecuente · sin folio')] }));
 const ls = lineasDe(e, 'incapacidad'); assert.equal(ls.length, 2);
 assert.equal(ls[0].texto, 'Incapacidad: lunes 23'); assert.equal(ls[0].detalle, `No se paga: la cubre el IMSS. Se descuenta un salario del día ($416.67). ${MOTIVO}.`);
 assert.equal(ls[1].texto, 'Incapacidad: miércoles 25'); assert.match(ls[1].detalle, /subsecuente · sin folio\.$/);
 assert.equal(e.incapacidad_dias, 2); assert.equal(e.total_centavos, 250000 - 2 * SALARIO_DIA);
});
await t('A3. permisos y vacaciones siguen sin descontarse', () => {
 const permiso = { id: 9, categoria: 'permiso', motivo: 'Trámite', desde: '2026-11-25', hasta: '2026-11-25', version: 1, dias: ['2026-11-25'] };
 const e = calc(emp('a', { trabaja: [0, 1, 3, 4, 5], ausencias: [permiso] }));
 assert.equal(e.total_centavos, 250000); assert.equal(e.incapacidad_dias, 0); assert.equal(e.incapacidad_centavos, 0);
 assert.equal(e.lineas.find((l) => /^Permiso aprobado/.test(l.texto)).centavos, 0);
});
await t('A4. incapacitado toda la semana: se descuenta exactamente el sueldo, nunca más', () => {
 const e = calc(emp('a', { trabaja: [], ausencias: [incap(7, [0, 1, 2, 3, 4, 5].map((i) => sumarDias(L, i)))] }));
 assert.equal(e.incapacidad_dias, 6); assert.equal(e.incapacidad_centavos, 250000); assert.equal(e.total_centavos, 0);
 assert.match(lineasDe(e, 'incapacidad')[0].detalle, /Ajustado para no descontar más que el sueldo de la semana\.$/);
 assert(!e.bloqueos.some((b) => b.includes('superan')));
});
await t('A5. faltas e incapacidad juntas tampoco pasan del sueldo', () => {
 const e = calc(emp('a', { trabaja: [], ausencias: [incap(7, [0, 1, 2, 3, 4].map((i) => sumarDias(L, i)))] }));
 assert.equal(e.faltas, 1); assert.equal(e.incapacidad_dias, 5);
 assert.equal(e.faltas_centavos + e.incapacidad_centavos, 250000); assert.equal(e.total_centavos, 0);
 assert.equal(e.lineas.filter((l) => l.centavos < 0).reduce((n, l) => n + l.centavos, 0), -250000);
});
await t('A6. una falta justificada como incapacidad (sin periodo) también se descuenta, con su motivo', () => {
 const ajustes = [{ id: 1, fecha: '2026-11-25', tipo: 'falta', justificada: true, categoria: 'incapacidad', motivo: 'Trae el certificado mañana' }];
 const e = calc(emp('a', { trabaja: [0, 1, 3, 4, 5], ajustes }));
 const [l] = lineasDe(e, 'incapacidad'); assert.equal(l.texto, 'Incapacidad: miércoles 25'); assert.match(l.detalle, /Trae el certificado mañana\.$/);
 assert.equal(e.total_centavos, 250000 - SALARIO_DIA); assert.equal(e.faltas, 0);
});
await t('A7. sin horario base no se inventa el salario del día: lo pide y nombra la incapacidad', () => {
 const e = calc(emp('a', { trabaja: [1, 2, 3, 4, 5], ausencias: [incap(7, ['2026-11-23'])] }), { sinBase: true });
 assert.equal(e.incapacidad_centavos, 0); assert.equal(lineasDe(e, 'incapacidad')[0].centavos, 0);
 assert(e.bloqueos.includes('Falta su horario base para calcular el salario del día (faltas, incapacidad, domingo o descanso trabajado)'), JSON.stringify(e.bloqueos));
 const sinIncap = calc(emp('a', { trabaja: [1, 2, 3, 4, 5] }), { sinBase: true });
 assert(sinIncap.bloqueos.includes('Falta su horario base para calcular el salario del día (faltas, domingo o descanso trabajado)'), 'sin incapacidad, el texto de siempre');
});
await t('A8. el CSV agrega «Días de incapacidad» e «Incapacidad MXN» al final; una versión vieja se sigue descargando', () => {
 const e = calc(emp('a', { trabaja: [3, 4, 5], ausencias: [incap(7, ['2026-11-23', '2026-11-24', '2026-11-25'])] }));
 const r = { id: 3, semana: { lunes: L, domingo: '2026-11-29' }, empleados: [e], total_centavos: e.total_centavos, motivo: 'Revisión' };
 const filas = csvPrenomina(r, 'Preparada').slice(1).split('\r\n'), cab = filas[4].split(','), fila = filas[5].split(',');
 assert.equal(cab.length, 19); assert.deepEqual(cab.slice(17), ['Días de incapacidad', 'Incapacidad MXN']);
 assert.equal(cab[8], 'Notas de revisión'); assert.equal(cab[16], 'Descuentos capturados MXN', 'las de antes no se movieron');
 assert.deepEqual(fila.slice(-2), ['3', '1250.01']); assert.equal(fila[6], '1250.01', '«Descuentos autorizados» la incluye');
 const vieja = { id: 1, semana: r.semana, motivo: 'x', total_centavos: 1, empleados: [{ numero: 1, nombre: 'Prueba', base_centavos: 1, total_centavos: 1 }] };
 assert.deepEqual(csvPrenomina(vieja, 'Histórica').slice(1).split('\r\n')[5].split(',').slice(-2), ['', '0.00']);
});
await t('A9. el recibo para firma muestra la línea de incapacidad con su importe', () => {
 const e = calc(emp('a', { trabaja: [3, 4, 5], ausencias: [incap(7, ['2026-11-23', '2026-11-24', '2026-11-25'])] }));
 const html = htmlRecibos({ id: 3, semana: { lunes: L, domingo: '2026-11-29' }, empleados: [e], total_centavos: e.total_centavos }, 'Preparada', { negocio: 'Negocio de prueba' });
 assert.match(html, /Incapacidad: lunes 23, martes 24, miércoles 25<small>No se paga: la cubre el IMSS\./); assert.match(html, /−\$1,250\.01/);
});

if (process.env.SOLO_MODELO === '1') { console.log(`RESULTADO ${pasadas} pasadas, ${fallidas} fallidas`); process.exit(fallidas ? 1 : 0); }

// ── B y C. Servidor y pantalla ──────────────────────────────────────────────
const { default: puppeteer } = await import('puppeteer');
const { pool, actualizarModulosNegocioSuperadmin } = await import('../src/services/database.js');
const P = await import('../src/services/personalService.js');
const C = await import('../src/services/checadorService.js');
const { guardarSueldo } = await import('../src/services/prenominaPersonal.js');
const { crearTokenSesion } = await import('../src/services/session.js');
const { arrancarServidor } = await import('./lib-servidor.mjs');
const db = new URL(process.env.DATABASE_URL || 'postgresql://x@nadie/no');
if (!['localhost', '127.0.0.1', '::1'].includes(db.hostname) || !db.pathname.startsWith('/test_')) throw Error('Requiere base local test_*');
pool.options.connectionTimeoutMillis = 5000;
const uno = async (sql, p) => (await pool.query(sql, p)).rows[0];
let server, browser;
const nid = randomUUID(), uid = randomUUID(), staff = randomUUID(), sup = randomUUID(), suc = randomUUID(), slug = 'incap-' + randomUUID().slice(0, 8);
const W = '2026-11-09';                                    // semana ya terminada, sin festivos
try {
 await pool.query('INSERT INTO negocios(id,nombre,slug) VALUES($1,$2,$2)', [nid, slug]);
 for (const [id, nombre] of [[uid, 'Administradora'], [staff, 'Operador'], [sup, 'Superadmin']]) await pool.query("INSERT INTO usuarios(id,negocio_id,nombre,email,password_hash) VALUES($1,$2,$3,$4,'x')", [id, nid, nombre, slug + id + '@test.local']);
 await pool.query("INSERT INTO usuario_negocios(usuario_id,negocio_id,rol) VALUES($1,$3,'admin'),($2,$3,'staff')", [uid, staff, nid]);
 await pool.query('INSERT INTO administradores_plataforma(usuario_id,activo) VALUES($1,true)', [sup]);
 await actualizarModulosNegocioSuperadmin(nid, { personal: 'activo' }, sup);
 await pool.query("INSERT INTO sucursales(id,negocio_id,nombre) VALUES($1,$2,'Sucursal de prueba')", [suc, nid]);
 const alta = async (numero, nombre) => {
  const e = await P.crearEmpleado(nid, { numero, nombre, sucursal_id: suc, fecha_ingreso: '2026-01-01' }, { actorId: uid });
  await P.asignarJornada(nid, e.id, { vigente_desde: '2026-01-01', tipo: 'diurna', dias: lunASab }, { actorId: uid }); return e;
 };
 const ana = await alta(1, 'Ana Incapacidad'), beto = await alta(2, 'Beto Incapacidad'), carla = await alta(3, 'Carla Incapacidad');
 await guardarSueldo(nid, { empleado_id: ana.id, clave: randomUUID(), base: null, semana_desde: '2026-11-02', semanal: '2500.00', motivo: 'Sueldo acordado al ingresar' }, { actorId: uid });
 const disp = await C.crearDispositivo(nid, { nombre: 'Tablet de prueba', sucursal_id: suc }, { actorId: uid });
 const checar = (e, fecha) => pool.query(`INSERT INTO xecador_checadas(negocio_id,empleado_id,sucursal_id,dispositivo_id,tipo,hora_oficial,clave,foto,revision)
  VALUES($1,$2,$3,$4,'entrada',$5,$7,'no_requerida','{}'),($1,$2,$3,$4,'salida',$6,$8,'no_requerida','{}')`, [nid, e.id, suc, disp.dispositivo.id, `${fecha}T08:00:00-06:00`, `${fecha}T16:00:00-06:00`, randomUUID(), randomUUID()]);
 for (const i of [3, 4, 5]) await checar(ana, sumarDias(W, i));          // Ana trabaja de jueves a sábado
 const { pin } = await P.asignarPin(nid, ana.id, { actorId: uid });
 const { token } = await C.vincularDispositivo(disp.codigo);

 server = await arrancarServidor({ PORT: '4803' }, { timeoutMs: 30000 });
 const cookie = (id) => 'xabor_sesion=' + encodeURIComponent(crearTokenSesion({ usuarioId: id, negocioId: nid, rol: id === staff ? 'staff' : 'admin' }));
 const api = async (path, body, actor = uid) => {
  const r = await fetch(server.base + path, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', ...(actor === 'tablet' ? { Authorization: 'Bearer ' + token } : { Cookie: cookie(actor) }) }, body: body ? JSON.stringify(body) : undefined });
  const texto = await r.text(); let datos; try { datos = JSON.parse(texto); } catch { datos = texto; } return { status: r.status, datos, texto };
 };
 const A = '/api/personal/ausencias';
 const cuenta = async () => Number((await uno('SELECT (SELECT count(*) FROM xecador_ausencias WHERE negocio_id=$1)+(SELECT count(*) FROM xecador_incapacidades WHERE negocio_id=$1) AS n', [nid])).n);
 const cert = (extra = {}) => ({ ramo: 'enfermedad_general', certificado: 'inicial', folio: '', dias: 1, ...extra });
 const pedir = (e, desde, hasta, incapacidad, extra = {}) => ({ clave: randomUUID(), empleado_id: e.id, categoria: 'incapacidad', desde, hasta, motivo: '', incapacidad, ...extra });
 let anaIncap, anaBody;

 await t('B1. registrar con su certificado: queda aprobada, normaliza el folio y guarda el detalle', async () => {
  anaBody = pedir(ana, W, '2026-11-11', cert({ folio: ' ab 123 456 ', dias: 3 }), { aprobar: false });
  const r = await api(A, anaBody); assert.equal(r.status, 201, r.texto); anaIncap = r.datos.solicitud;
  assert.equal(anaIncap.estado, 'aprobada', 'la captura el administrador: no queda pendiente'); assert.equal(anaIncap.categoria, 'incapacidad');
  assert.deepEqual(anaIncap.dias, ['2026-11-09', '2026-11-10', '2026-11-11']); assert.equal(anaIncap.motivo, MOTIVO);
  assert.deepEqual(r.datos.incapacidad, { ramo: 'enfermedad_general', certificado: 'inicial', folio: 'AB123456', dias_autorizados: 3 });
  const fila = await uno('SELECT i.*,a.aprobacion_inmediata FROM xecador_incapacidades i JOIN xecador_ausencias a ON a.id=i.ausencia_id WHERE i.negocio_id=$1 AND i.ausencia_id=$2', [nid, anaIncap.id]);
  assert.equal(fila.folio, 'AB123456'); assert.equal(fila.dias_autorizados, 3); assert.equal(fila.creado_por, uid); assert.equal(fila.aprobacion_inmediata, true);
 });
 await t('B2. el reintento no duplica; la misma operación con otro folio se rechaza', async () => {
  const antes = await cuenta(), r = await api(A, anaBody);
  assert.equal(r.status, 200, r.texto); assert.equal(r.datos.solicitud.id, anaIncap.id); assert.equal(r.datos.repetida, true); assert.equal(r.datos.incapacidad.folio, 'AB123456');
  assert.equal((await api(A, { ...anaBody, incapacidad: { ...anaBody.incapacidad, folio: 'AB123457' } })).datos.codigo, 'OPERACION_CAMBIO');
  assert.equal((await api(A, { ...anaBody, incapacidad: undefined, motivo: MOTIVO, aprobar: true })).datos.codigo, 'OPERACION_CAMBIO', 'sin certificado tampoco');
  assert.equal(await cuenta(), antes);
 });
 await t('B3. lo que no viene en el certificado se rechaza con un mensaje claro y no guarda nada', async () => {
  const antes = await cuenta();
  const casos = [
   [cert({ ramo: 'otro' }), 'RAMO_INVALIDO'], [cert({ certificado: 'final' }), 'CERTIFICADO_INVALIDO'],
   [cert({ dias: 0 }), 'DIAS_INVALIDOS'], [cert({ dias: 367 }), 'DIAS_INVALIDOS'], [cert({ dias: '1' }), 'DIAS_INVALIDOS'], [cert({ dias: 1.5 }), 'DIAS_INVALIDOS'],
   [cert({ folio: 'A1' }), 'FOLIO_INVALIDO'], [cert({ folio: 'AB#1234' }), 'FOLIO_INVALIDO'], [cert({ folio: 12345678 }), 'FOLIO_INVALIDO'], [cert({ folio: 'A'.repeat(21) }), 'FOLIO_INVALIDO'],
   [[], 'INCAPACIDAD_INVALIDA'], ['texto', 'INCAPACIDAD_INVALIDA'],
  ];
  for (const [c, codigo] of casos) { const r = await api(A, pedir(beto, '2026-11-17', '2026-11-17', c)); assert.equal(r.status, 400, JSON.stringify(c)); assert.equal(r.datos.codigo, codigo, JSON.stringify(c)); }
  assert.equal((await api(A, pedir(beto, '2026-11-17', '2026-11-17', cert(), { categoria: 'permiso' }))).datos.codigo, 'INCAPACIDAD_INVALIDA');
  assert.equal((await api(A, pedir(beto, '2026-11-17', '2026-11-17', cert(), { motivo: 'x'.repeat(201) }))).datos.codigo, 'MOTIVO_INVALIDO');
  const fechas = await api(A, pedir(beto, '2026-11-17', '2026-11-19', cert({ dias: 2 })));
  assert.equal(fechas.datos.codigo, 'DIAS_NO_COINCIDEN'); assert.equal(fechas.datos.error, 'Con 2 días autorizados desde el 17 nov 2026, la incapacidad termina el 18 nov 2026. Revisa las fechas.');
  assert.equal(await cuenta(), antes);
 });
 await t('B4. un folio no cubre dos incapacidades vigentes; cancelada la primera, se puede volver a usar', async () => {
  const c = await api(A, pedir(carla, '2026-11-18', '2026-11-18', cert({ folio: 'ZZ-0001' }))); assert.equal(c.status, 201, c.texto);
  const antes = await cuenta(), repetido = await api(A, pedir(beto, '2026-11-18', '2026-11-18', cert({ folio: 'zz-0001' })));
  assert.equal(repetido.status, 409); assert.equal(repetido.datos.codigo, 'FOLIO_REPETIDO');
  assert.equal(repetido.datos.error, 'El folio ZZ-0001 ya está registrado en la incapacidad de Carla Incapacidad desde el 18 nov 2026. Revisa el certificado.');
  assert.equal(await cuenta(), antes);
  const s = c.datos.solicitud; assert.equal((await api(A + '/' + s.id + '/resolver', { accion: 'cancelada', motivo: 'Folio capturado en la persona equivocada', base: s.version })).status, 201);
  assert.equal((await api(A, pedir(beto, '2026-11-18', '2026-11-18', cert({ folio: 'zz-0001' })))).status, 201);
 });
 await t('B5. no se encima con un permiso aprobado y no deja un certificado suelto', async () => {
  const p = await api(A, { clave: randomUUID(), empleado_id: ana.id, categoria: 'permiso', desde: '2026-11-19', hasta: '2026-11-19', motivo: 'Permiso por trámite', aprobar: true }); assert.equal(p.status, 201, p.texto);
  const antes = await cuenta(), r = await api(A, pedir(ana, '2026-11-19', '2026-11-19', cert({ folio: 'XY900001' })));
  assert.equal(r.status, 409); assert.equal(r.datos.codigo, 'PERIODO_OCUPADO'); assert.equal(await cuenta(), antes);
  assert.equal((await uno('SELECT count(*)::int n FROM xecador_incapacidades WHERE negocio_id=$1 AND folio=$2', [nid, 'XY900001'])).n, 0);
 });
 await t('B6. el certificado capturado es historia: no se edita ni se borra', async () => {
  await assert.rejects(pool.query('UPDATE xecador_incapacidades SET folio=$2 WHERE negocio_id=$1', [nid, 'CAMBIADO1']), /conserva su historia/);
  await assert.rejects(pool.query('DELETE FROM xecador_incapacidades WHERE negocio_id=$1', [nid]), /conserva su historia/);
  assert.equal((await uno('SELECT folio FROM xecador_incapacidades WHERE negocio_id=$1 AND ausencia_id=$2', [nid, anaIncap.id])).folio, 'AB123456');
 });
 await t('B7. la tablet no captura certificados, pero sigue pudiendo pedir una incapacidad sin él', async () => {
  const pase = (await api('/api/checador/identificar', { pin }, 'tablet')).datos.pase;
  const con = await api('/api/checador/ausencias', { ...pedir(ana, '2026-11-24', '2026-11-24', cert({ folio: 'TB000001' })), pase }, 'tablet');
  assert.equal(con.status, 403); assert.equal(con.datos.codigo, 'SIN_PERMISO');
  const sin = await api('/api/checador/ausencias', { clave: randomUUID(), categoria: 'incapacidad', desde: '2026-11-24', hasta: '2026-11-24', motivo: 'Reposo médico', pase }, 'tablet');
  assert.equal(sin.status, 201, sin.texto); assert.equal(sin.datos.solicitud.estado, 'pendiente'); assert.equal(sin.datos.incapacidad, undefined);
  assert.equal((await uno('SELECT count(*)::int n FROM xecador_incapacidades WHERE ausencia_id=$1', [sin.datos.solicitud.id])).n, 0);
 });
 await t('B8. el operador no registra incapacidades', async () => {
  const r = await api(A, pedir(beto, '2026-11-25', '2026-11-25', cert({ folio: 'OP000001' })), staff); assert.equal(r.status, 403);
 });
 await t('B9. la prenómina de la semana no paga los días de incapacidad', async () => {
  const r = await api('/api/personal/prenomina/vista', { semana: W }); assert.equal(r.status, 200, r.texto);
  const a = r.datos.empleados.find((x) => x.id === ana.id);
  assert.equal(a.faltas, 0); assert.equal(a.incapacidad_dias, 3); assert.equal(a.incapacidad_centavos, 3 * SALARIO_DIA); assert.equal(a.total_centavos, 250000 - 3 * SALARIO_DIA);
  const l = a.lineas.find((x) => x.tipo === 'incapacidad');
  assert.equal(l.texto, 'Incapacidad: lunes 9, martes 10, miércoles 11'); assert.equal(l.detalle, `No se paga: la cubre el IMSS. Se descuentan 3 salarios del día (3 × $416.67). ${MOTIVO}.`);
 });

 // ── C. La pantalla, en el celular ──
 const capturas = resolve('informes/personal-incapacidades'); mkdirSync(capturas, { recursive: true });
 browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox'] });
 const page = await browser.newPage(), errores = []; page.on('pageerror', (e) => errores.push(e.message));
 await page.setCookie({ name: 'xabor_sesion', value: cookie(uid).split('=')[1], url: server.base });
 await page.setViewport({ width: 390, height: 844 });
 await page.goto(server.base + '/personal', { waitUntil: 'networkidle0' });
 await page.waitForFunction(() => !!window.XaborPersonalOperacion?.registrarIncapacidad && !!window.XaborFicha);
 const fecha = (sel, v) => page.$eval(sel, (e, v) => { e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); }, v);
 const alto = (sel) => page.$eval(sel, (e) => e.getBoundingClientRect().height);

 await t('C1. «+ Registrar incapacidad»: certificado, días y la fecha en que termina; se guarda aprobada', async () => {
  await page.click('#tab-ausencias');
  assert.deepEqual(await page.$$eval('#op-categoria option', (o) => o.map((x) => x.value)), ['permiso', 'vacaciones'], 'el periodo genérico ya no ofrece incapacidad');
  assert(await alto('#au-incapacidad') >= 44, 'botón de al menos 44 px');
  await page.click('#au-incapacidad'); await page.waitForSelector('#op-incap[open]');
  assert.match(await page.$eval('#op-incap .pista', (e) => e.textContent), /no se pagan en la prenómina: los cubre el IMSS/);
  await page.select('#op-incap-empleado', beto.id); await page.select('#op-incap-ramo', 'riesgo_trabajo'); await page.select('#op-incap-certificado', 'subsecuente');
  await page.type('#op-incap-folio', 'cd 654321'); await fecha('#op-incap-desde', '2026-12-07'); await page.type('#op-incap-dias', '3');
  assert.equal(await page.$eval('#op-incap-fin', (e) => e.textContent), 'Termina el miércoles 9 dic 2026. Regresa el jueves 10 dic 2026 si le toca trabajar.');
  assert(await alto('#op-incap-guardar') >= 44);
  await page.screenshot({ path: resolve(capturas, 'registrar-incapacidad-390.png') });
  await page.click('#op-incap-guardar'); await page.waitForFunction(() => !document.getElementById('op-incap').open);
  await page.waitForFunction(() => document.getElementById('au-lista').textContent.includes('folio CD654321'));
  const tarjeta = await page.$$eval('#au-lista [data-ausencia]', (cs) => cs.map((c) => c.textContent).find((x) => x.includes('CD654321')));
  assert.match(tarjeta, /Beto Incapacidad · Incapacidad/); assert.match(tarjeta, /Riesgo de trabajo · certificado subsecuente · folio CD654321/); assert.match(tarjeta, /3 días de trabajo/); assert.match(tarjeta, /Aprobada/);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'sin desplazamiento horizontal');
  await page.screenshot({ path: resolve(capturas, 'lista-con-incapacidad-390.png'), fullPage: true });
 });
 await t('C2. sin días autorizados avisa antes de enviar; un folio repetido muestra el mensaje del servidor', async () => {
  await page.click('#au-incapacidad'); await page.waitForSelector('#op-incap[open]');
  assert.equal(await page.$eval('#op-incap-fin', (e) => e.textContent), 'Escribe el primer día y los días autorizados del certificado.');
  const antes = await cuenta(); await page.click('#op-incap-guardar');
  assert.equal(await page.$eval('#op-incap-error', (e) => e.textContent), 'Escribe el primer día y los días autorizados del certificado (de 1 a 366).'); assert.equal(await cuenta(), antes);
  await page.select('#op-incap-empleado', carla.id); await page.type('#op-incap-folio', 'CD654321'); await fecha('#op-incap-desde', '2026-12-14'); await page.type('#op-incap-dias', '1');
  await page.click('#op-incap-guardar'); await page.waitForFunction(() => document.getElementById('op-incap-error').textContent.includes('ya está registrado'));
  assert.match(await page.$eval('#op-incap-error', (e) => e.textContent), /^El folio CD654321 ya está registrado en la incapacidad de Beto Incapacidad desde el 7 dic 2026\./);
  assert.equal(await page.$eval('#op-incap', (e) => e.open), true); assert.equal(await cuenta(), antes);
  await page.click('#op-incap [data-cerrar="op-incap"]');
 });
 await t('C3. desde la ficha: «Registrar incapacidad» trae a la persona elegida y la ficha se actualiza al guardar', async () => {
  await page.click('#tab-empleados'); await page.waitForSelector(`#lista .emp[data-id="${carla.id}"] .nom`);
  await page.click(`#lista .emp[data-id="${carla.id}"] .nom`);
  await page.waitForFunction(() => document.querySelector('#dlg-ficha').open && !document.getElementById('fi-permisos-cuerpo').textContent.includes('Cargando'), { timeout: 10000 });
  assert.deepEqual(await page.$$eval('#fi-permisos .fi-acc', (bs) => bs.map((b) => b.textContent)), ['Registrar incapacidad', 'Ir a Permisos y vacaciones']);
  await page.click('#fi-permisos .fi-acc'); await page.waitForSelector('#op-incap[open]');
  assert.equal(await page.$eval('#op-incap-empleado', (e) => e.value), carla.id); assert.equal(await page.$eval('#dlg-ficha', (e) => e.open), true, 'la ficha sigue abierta debajo');
  await fecha('#op-incap-desde', '2026-12-21'); await page.type('#op-incap-dias', '2'); await page.type('#op-incap-nota', 'Reposo <img src=x onerror="window.__xss=1">');
  await page.click('#op-incap-guardar'); await page.waitForFunction(() => !document.getElementById('op-incap').open);
  await page.waitForFunction(() => document.getElementById('fi-permisos-cuerpo').textContent.includes('21 dic 2026'), { timeout: 10000 });
  const p = await page.$eval('#fi-permisos-cuerpo', (e) => e.textContent);
  assert.match(p, /Incapacidad · 21 dic 2026 – 22 dic 2026/); assert.match(p, /Enfermedad general · certificado inicial · sin folio · Reposo <img/);
  assert.equal(await page.evaluate(() => window.__xss), undefined); assert.equal(await page.$$eval('#fi-permisos-cuerpo img', (e) => e.length), 0);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.screenshot({ path: resolve(capturas, 'ficha-incapacidad-390.png') });
  await page.evaluate(() => document.getElementById('dlg-ficha').close());
 });
 await t('C4. la prenómina explica que «Descuentos» incluye la incapacidad, y no hay errores en la página', async () => {
  assert.match(await page.$eval('#pn-leyenda', (e) => e.textContent), /«Descuentos» incluye las faltas y los días de incapacidad \(los cubre el IMSS\)\./);
  assert.deepEqual(errores, []);
 });
} finally { if (browser) await browser.close(); if (server) server.detener(); await pool.end(); }
console.log(`RESULTADO ${pasadas} pasadas, ${fallidas} fallidas`); process.exit(fallidas ? 1 : 0);
