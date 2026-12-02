// ─── Permisos por persona (Fase 1, migración 176) ───────────────────────────
//
// Pedido del dueño (30-nov-2026): que cada persona tenga los permisos o
// módulos que le tocan, no los de una cuenta compartida. Fase 1: a cada
// operador (rol staff) se le elige un perfil (Cajera o Encargado) y casillas
// sueltas encima. Lo que esta suite garantiza, contra el servidor y Postgres
// reales:
//   A. (estático) cada ruta de RUTAS_POR_PERMISO existe en el código; el
//      runner del predeploy trae la 176 después de la 175 y la 172; el panel
//      carga usuarios-permisos.js con su huella; el panel solo usa permisos
//      que existen; la 176 tiene su reversa y su predeploy es idempotente.
//   B. (servidor) en cada ruta del mapa: el administrador entra; el operador
//      de antes (sin perfil) sigue rechazado; el Encargado entra; la Cajera
//      con la casilla «Caja» entra SOLO a caja; al Encargado al que se le
//      quita «Chats» se le cierra solo chats; el mesero no entra aunque su
//      fila traiga un perfil.
//   C. (servidor) el Encargado sigue SIN entrar a todo lo demás que es de
//      administrador: menú, configuración, usuarios y permisos, compras,
//      facturación... (barrido de todas las rutas con puerta de administrador).
//   D. Guardar permisos: solo el administrador; solo a un operador activo de
//      su negocio; perfil y permisos validados; se guarda solo la diferencia
//      con el perfil; deja auditoría; /api/auth/me y la lista de usuarios
//      dicen lo que la persona tiene.
//   E. (WebSocket) los eventos de chat llegan a quien tiene «Chats» y no a
//      quien no; quitarle el permiso lo corta en el siguiente evento, sin
//      que tenga que recargar.
// Negocios propios (slug permisos-persona-*), se reconstruyen en cada corrida.
//
// Uso: DATABASE_URL=... (y el resto de variables de las suites) node test/fase-permisos-por-persona.mjs
import assert from 'assert';
import { readFileSync, readdirSync, statSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { createHash, randomUUID } from 'crypto';
import { spawnSync } from 'child_process';
import WebSocket from 'ws';
import { arrancarServidor } from './lib-servidor.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const raiz = (p) => join(__dirname, '..', p);
const PUERTO = process.env.TEST_PORT_PERMISOS_PERSONA || '4995';

const { pool, guardarMensaje } = await import('../src/services/database.js');
const { crearTokenSesion } = await import('../src/services/session.js');
const { RUTAS_POR_PERMISO, CLAVES_PERMISOS, PERFILES, permisoDeRuta } = await import('../src/services/permisos.js');

let pasadas = 0, fallidas = 0;
const fallos = [];
async function t(cat, nombre, fn) {
  if (process.env.CASOS && !new RegExp(process.env.CASOS).test(`${cat} ${nombre}`)) return;
  try { await fn(); console.log(`  OK  [${cat}] ${nombre}`); pasadas++; }
  catch (e) { console.log(`FALLO [${cat}] ${nombre}: ${e.message}`); fallidas++; fallos.push(`[${cat}] ${nombre}: ${e.message}`); }
}

// ── Rutas del código ────────────────────────────────────────────────────────
const ARCHIVOS = [];
(function recorrer(d) {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) recorrer(p);
    else if (p.endsWith('.js')) ARCHIVOS.push(p);
  }
})(raiz('src'));
const FUENTES = ARCHIVOS.map(a => ({ archivo: a, src: readFileSync(a, 'utf8') }));
// Puertas de administrador en la línea de registro de la ruta. requireSuperadmin
// no es del panel de un negocio: no se barre. `...puertas` son las de Personal
// (requireAdminModerno + soloAdminDelNegocio + módulo): desde el permiso
// «Personal» (1-dic-2026) también se barren, para que sueldos, prenómina,
// cierre y tablets sigan cerrados al Encargado.
const PUERTA_ADMIN = /\b(requireAdminSeguro|requireAdminModerno|requireAdminNegocio|requireAdmin|soloAdmin)\b|requireSesionNegocio\(\s*'admin'\s*\)|resolverNegocioSeguro\(\s*'admin'\s*\)|\.\.\.puertas\b/;
const RUTAS_ADMIN = [];
for (const { archivo, src } of FUENTES) {
  for (const m of src.matchAll(/\bapp\.(get|post|put|patch|delete)\(\s*(['"`])([^'"`]+)\2([^\n]*)/g)) {
    const ini = src.lastIndexOf('\n', m.index) + 1;
    if (src.slice(ini, m.index).includes('//')) continue;
    if (!PUERTA_ADMIN.test(m[4]) || /\brequireSuperadmin\b/.test(m[4])) continue;
    if (m[3].startsWith('/test/')) continue; // solo existen con el modo de pruebas encendido
    RUTAS_ADMIN.push({ metodo: m[1].toUpperCase(), ruta: m[3], archivo: archivo.slice(raiz('').length) });
  }
}
const registrada = (metodo, ruta) => FUENTES.some(({ src }) =>
  new RegExp(`\\b(app|router)\\.${metodo.toLowerCase()}\\(\\s*(['"\`])${ruta.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\2`).test(src));

const TEL = '5218789990176';
const UUID = randomUUID();
const VALORES = { telefono: TEL, id: UUID, fecha: '2026-09-01', folio: 'XAB-0001' };
const concreta = (ruta) => ruta.replace(/:(\w+)(\([^)]*\))?\??/g, (_, nombre, regex) =>
  regex && /\\d/.test(regex) ? '176' : (VALORES[nombre] || 'p176x'));
const MAPEADAS = Object.entries(RUTAS_POR_PERMISO).flatMap(([permiso, rutas]) =>
  rutas.map(r => { const [metodo, ruta] = r.split(' '); return { permiso, metodo, ruta }; }));

// ── A. Estático ─────────────────────────────────────────────────────────────
await t('A', 'cada ruta del mapa existe en el código, una sola vez en el mapa', () => {
  const faltan = MAPEADAS.filter(r => !registrada(r.metodo, r.ruta)).map(r => `${r.metodo} ${r.ruta}`);
  assert.deepStrictEqual(faltan, [], `rutas del mapa que no existen: ${faltan.join(', ')}`);
  const claves = MAPEADAS.map(r => `${r.metodo} ${r.ruta}`);
  assert.strictEqual(new Set(claves).size, claves.length, 'una ruta aparece dos veces');
  for (const r of MAPEADAS) assert.strictEqual(permisoDeRuta(r.metodo, r.ruta), r.permiso);
  assert.strictEqual(permisoDeRuta('HEAD', '/api/historial'), 'historial', 'HEAD debe tratarse como GET');
  assert.strictEqual(permisoDeRuta('GET', undefined), null, 'sin patrón (app.use) no se abre nada');
  assert.strictEqual(permisoDeRuta('DELETE', '/api/historial'), null, 'otro método no hereda el permiso');
});

await t('A', 'el mapa no abre rutas de menú, configuración, usuarios, facturación ni compras', () => {
  const prohibidas = MAPEADAS.filter(r => /\/(menu|config|usuarios|permisos|facturacion|factura|compras|superadmin|modulos|integraciones)(\/|$)/.test(r.ruta));
  assert.deepStrictEqual(prohibidas.map(r => `${r.metodo} ${r.ruta}`), []);
});

await t('A', 'el runner del predeploy aplica la 176 después de la 175 y la 172', () => {
  const runner = readFileSync(raiz('scripts/predeploy-run-032-033.mjs'), 'utf8');
  const pos = (s) => runner.indexOf(`'${s}'`);
  assert.ok(pos('176-permisos-por-persona') > 0, 'la 176 no está en SCRIPTS');
  assert.ok(pos('175-restaurante-bitacora-cambios') > 0 && pos('172-asistente-preguntas') > 0, 'se perdió la 175 o la 172 del runner');
  assert.ok(pos('176-permisos-por-persona') > pos('175-restaurante-bitacora-cambios'), 'la 176 va antes que la 175');
  assert.ok(pos('176-permisos-por-persona') > pos('172-asistente-preguntas'), 'la 176 va antes que la 172');
  // La 173 (vacaciones de Personal) se publicó antes que la 176: se conserva.
  assert.ok(pos('173-personal-vacaciones-automaticas') > 0, 'se perdió la 173 del runner');
  assert.ok(pos('176-permisos-por-persona') > pos('173-personal-vacaciones-automaticas'), 'la 176 va antes que la 173');
  assert.strictEqual(runner.split(`'176-permisos-por-persona'`).length - 1, 1, 'la 176 aparece dos veces');
  assert.ok(existsSync(raiz('scripts/predeploy-176-permisos-por-persona.mjs')), 'falta el script de la 176');
});

await t('A', 'la 176 solo agrega columnas y su reversa las quita', () => {
  const sube = readFileSync(raiz('migrations/176_permisos_por_persona.sql'), 'utf8');
  const baja = readFileSync(raiz('migrations/176_permisos_por_persona_down.sql'), 'utf8');
  const sinComentarios = (s) => s.replace(/--[^\n]*/g, '');
  assert.ok(!/\b(DROP\s+TABLE|DELETE\s+FROM|UPDATE\s+\w|TRUNCATE)\b/i.test(sinComentarios(sube)), 'la 176 borra o reescribe datos');
  for (const c of ['perfil', 'permisos_agregados', 'permisos_quitados']) {
    assert.ok(new RegExp(`ADD COLUMN IF NOT EXISTS ${c}\\b`).test(sube), `la 176 no agrega ${c}`);
    assert.ok(new RegExp(`DROP COLUMN IF EXISTS ${c}\\b`).test(baja), `la reversa no quita ${c}`);
  }
});

const HTML = readFileSync(raiz('panel/index.html'), 'utf8');
await t('A', 'el panel carga usuarios-permisos.js una vez y con su huella', () => {
  const huella = createHash('sha256').update(readFileSync(raiz('panel/usuarios-permisos.js'))).digest('hex').slice(0, 8);
  assert.ok(HTML.includes(`<script src="/usuarios-permisos.js?v=${huella}"></script>`), `la huella correcta es ?v=${huella}`);
  assert.strictEqual(HTML.split('/usuarios-permisos.js?v=').length - 1, 1, 'el archivo se carga dos veces');
});

await t('A', 'el panel solo usa permisos que existen', () => {
  const usados = new Set([
    ...[...HTML.matchAll(/data-permiso="([^"]+)"/g)].map(m => m[1]),
    ...[...HTML.matchAll(/\bpuede\('([^']+)'\)/g)].map(m => m[1]),
  ]);
  assert.ok(usados.size >= 5, `el panel casi no usa permisos (${usados.size}): ¿se perdió el cableado?`);
  const raros = [...usados].filter(p => !CLAVES_PERMISOS.includes(p));
  assert.deepStrictEqual(raros, [], `permisos inexistentes en el panel: ${raros.join(', ')}`);
  // Lo que se esconde por rol en el panel se decide en un solo lugar.
  assert.ok(/el\.dataset\.permiso && puede\(el\.dataset\.permiso\)/.test(HTML), 'el ocultamiento por rol ya no consulta data-permiso');
});

await t('A', 'el panel no pide lo que la persona no tiene (bitácora del Corte, cerrar sesiones del cliente)', () => {
  // Caja sin «Bitácora de cuentas»: los dos bloques de control del Corte no
  // se piden (darían 403) y se quedan ocultos.
  assert.match(HTML, /if \(puede\('bitacora_cuentas'\)\) \{\s*cargarCancelacionesCorte\(CORTE_FECHA, data\.timezone\);\s*window\.cargarBitacoraCorte\?\.\(CORTE_FECHA, data\.timezone\);/,
    'el Corte pide la bitácora sin mirar el permiso');
  assert.strictEqual(permisoDeRuta('GET', '/api/restaurante/cancelaciones'), 'bitacora_cuentas');
  assert.strictEqual(permisoDeRuta('GET', '/api/restaurante/bitacora-precuenta'), 'bitacora_cuentas');
  // Cerrar las sesiones de la tienda de un cliente no está en el mapa: el
  // botón es solo del administrador.
  assert.strictEqual(permisoDeRuta('POST', '/api/admin/clientes/v2/:id/cerrar-sesiones'), null);
  assert.ok(HTML.includes("${f.sesiones.activas && ROL === 'admin' ? ` <button onclick=\"cliCerrarSesiones("), 'el botón «Cerrar sesiones» del cliente se ve sin ser administrador');
});

await t('A', 'la 176 está aplicada en esta base y su predeploy es idempotente', async () => {
  const { rows } = await pool.query(`
    SELECT column_name, data_type, is_nullable FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'usuario_negocios'
       AND column_name IN ('perfil','permisos_agregados','permisos_quitados') ORDER BY column_name`);
  assert.deepStrictEqual(rows.map(r => `${r.column_name}:${r.data_type}:${r.is_nullable}`),
    ['perfil:text:YES', 'permisos_agregados:ARRAY:NO', 'permisos_quitados:ARRAY:NO']);
  const r = spawnSync(process.execPath, [raiz('scripts/predeploy-176-permisos-por-persona.mjs')], { env: process.env, encoding: 'utf8', timeout: 60000 });
  assert.strictEqual(r.status, 0, `el predeploy de la 176 falló en una base que ya la tiene: ${(r.stderr || r.stdout || '').slice(-400)}`);
});

// ── Negocios de prueba ──────────────────────────────────────────────────────
const SLUGS = ['permisos-persona-a', 'permisos-persona-b'];
async function limpiar() {
  const { rows } = await pool.query(`SELECT id FROM negocios WHERE slug = ANY($1)`, [SLUGS]);
  const ids = rows.map(r => r.id);
  if (!ids.length) return;
  // Todas las tablas con negocio_id, en varias pasadas (las llaves foráneas
  // deciden el orden; lo que falla en una pasada se borra en la siguiente).
  const { rows: tablas } = await pool.query(`
    SELECT table_name FROM information_schema.columns
     WHERE table_schema = 'public' AND column_name = 'negocio_id'
       AND table_name NOT IN ('negocios','usuario_negocios','usuarios')
       AND table_name IN (SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE')`);
  for (let pasada = 0; pasada < 4; pasada++) {
    for (const { table_name } of tablas) {
      await pool.query(`DELETE FROM "${table_name}" WHERE negocio_id = ANY($1)`, [ids]).catch(() => {});
    }
  }
  await pool.query(`DELETE FROM usuario_negocios WHERE negocio_id = ANY($1)`, [ids]).catch(() => {});
  await pool.query(`DELETE FROM usuarios WHERE negocio_id = ANY($1)`, [ids]).catch(() => {});
  await pool.query(`DELETE FROM negocios WHERE id = ANY($1)`, [ids]);
}
await limpiar();

const { rows: modulos } = await pool.query(`
  SELECT unnest(ARRAY['pos','usuarios','caja','menu','impresion','whatsapp','rappi','facturacion','rewards',
    'chat_imagenes','chat_documentos_pdf','cotizaciones','generador_cotizaciones','pagos','repartidores',
    'asistente_comercial_cotizaciones','restaurante','tienda_online','personal']) AS m`);
async function negocio(nombre, slug) {
  const { rows: [n] } = await pool.query(`INSERT INTO negocios (nombre, slug) VALUES ($1, $2) RETURNING id`, [nombre, slug]);
  // Todos los módulos encendidos: así un 403 solo puede venir del rol o del
  // permiso, nunca de un módulo no contratado.
  for (const { m } of modulos) {
    await pool.query(`INSERT INTO negocio_modulos (negocio_id, modulo, estado) VALUES ($1,$2,'activo')
      ON CONFLICT (negocio_id, modulo) DO UPDATE SET estado = 'activo'`, [n.id, m]);
  }
  await pool.query(`INSERT INTO sucursales (negocio_id, nombre) VALUES ($1,'Principal')`, [n.id]);
  // Reportes › Productos tiene su propia bandera: encendida, para que el 403
  // de «reporte apagado» no se confunda con el de permisos.
  await pool.query(`INSERT INTO configuracion (negocio_id, clave, valor) VALUES ($1,'reportes_productos_v1','true')`, [n.id]);
  return n.id;
}
async function usuario(negocioId, nombre, rol, { activo = true } = {}) {
  const { rows: [u] } = await pool.query(
    `INSERT INTO usuarios (negocio_id, nombre, email, password_hash) VALUES ($1,$2,$3,'x') RETURNING id`,
    [negocioId, nombre, `permisos-${rol}-${Math.random().toString(36).slice(2)}@test.local`]);
  await pool.query(`INSERT INTO usuario_negocios (usuario_id, negocio_id, rol, activo) VALUES ($1,$2,$3,$4)`, [u.id, negocioId, rol, activo]);
  return u.id;
}
const membresia = async (usuarioId, negocioId) => (await pool.query(
  `SELECT perfil, permisos_agregados, permisos_quitados FROM usuario_negocios WHERE usuario_id = $1 AND negocio_id = $2`,
  [usuarioId, negocioId])).rows[0];

const A = await negocio('Permisos A', SLUGS[0]);
const B = await negocio('Permisos B', SLUGS[1]);
const ADMIN = await usuario(A, 'Admin Permisos', 'admin');
const ADMIN2 = await usuario(A, 'Otro Admin', 'admin');
const LEGADO = await usuario(A, 'Operador de antes', 'staff');
const CAJERA = await usuario(A, 'Cajera con caja', 'staff');
const ENCARGADO = await usuario(A, 'Encargado', 'staff');
const SIN_CHATS = await usuario(A, 'Encargado sin chats', 'staff');
const MESERO = await usuario(A, 'Mesero', 'mesero');
const INACTIVO = await usuario(A, 'Operador inactivo', 'staff', { activo: false });
const DE_B = await usuario(B, 'Operador de B', 'staff');
const ADMIN_B = await usuario(B, 'Admin B', 'admin');
// El mesero entra solo a Mesas: aunque su fila traiga un perfil (a mano, en
// la base), no gana nada.
await pool.query(`UPDATE usuario_negocios SET perfil = 'encargado', permisos_agregados = $3 WHERE usuario_id = $1 AND negocio_id = $2`,
  [MESERO, A, CLAVES_PERMISOS]);

const sesion = (usuarioId, negocioId, rol) => `xabor_sesion=${encodeURIComponent(crearTokenSesion({ usuarioId, negocioId, rol }))}`;
const C = {
  admin: sesion(ADMIN, A, 'admin'), legado: sesion(LEGADO, A, 'staff'), cajera: sesion(CAJERA, A, 'staff'),
  encargado: sesion(ENCARGADO, A, 'staff'), sinChats: sesion(SIN_CHATS, A, 'staff'), mesero: sesion(MESERO, A, 'mesero'),
  adminB: sesion(ADMIN_B, B, 'admin'),
};

const srv = await arrancarServidor({ PORT: PUERTO }, { timeoutMs: 40000 });
const base = srv.base;
async function api(path, { cookie = C.admin, method = 'GET', body } = {}) {
  const r = await fetch(base + path, {
    method, redirect: 'manual',
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
    body: method === 'GET' || method === 'HEAD' ? undefined : JSON.stringify(body ?? {}),
  });
  let json = null; try { json = await r.json(); } catch { /* binario o vacío */ }
  return { status: r.status, body: json };
}
// La puerta de rol/permiso responde 403 SIN `codigo`; la de módulo, CON él.
const rechazoPorRol = (r) => (r.status === 403 && !(r.body && r.body.codigo)) || r.status === 401;
const permisosPut = (id, perfil, permisos, cookie = C.admin) =>
  api(`/api/admin/usuarios/${id}/permisos`, { cookie, method: 'PUT', body: { perfil, permisos } });

const sockets = [];
try {
  // ── D. Guardar permisos (va primero: arma a las personas de B y C) ──
  await t('D', 'el administrador elige perfil y casillas; se guarda solo la diferencia con el perfil', async () => {
    let r = await permisosPut(CAJERA, 'cajera', ['caja']);
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.deepStrictEqual(r.body.permisos, ['caja']);
    assert.deepStrictEqual(await membresia(CAJERA, A), { perfil: 'cajera', permisos_agregados: ['caja'], permisos_quitados: [] });

    r = await permisosPut(ENCARGADO, 'encargado', [...PERFILES.encargado.permisos]);
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.deepStrictEqual(await membresia(ENCARGADO, A), { perfil: 'encargado', permisos_agregados: [], permisos_quitados: [] });

    r = await permisosPut(SIN_CHATS, 'encargado', PERFILES.encargado.permisos.filter(p => p !== 'chats'));
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.ok(!r.body.permisos.includes('chats'));
    assert.deepStrictEqual(await membresia(SIN_CHATS, A), { perfil: 'encargado', permisos_agregados: [], permisos_quitados: ['chats'] });
  });

  await t('D', 'guardar deja auditoría con quién, a quién, antes y después', async () => {
    const { rows } = await pool.query(`
      SELECT actor_usuario_id, usuario_id, estado_anterior, estado_nuevo FROM auditoria_plataforma
       WHERE negocio_id = $1 AND accion = 'usuario_permisos_cambiados' AND usuario_id = $2 ORDER BY id DESC LIMIT 1`, [A, SIN_CHATS]);
    assert.strictEqual(rows.length, 1, 'no hay fila de auditoría');
    assert.strictEqual(rows[0].actor_usuario_id, ADMIN);
    assert.strictEqual(rows[0].estado_anterior?.perfil ?? null, null, 'el estado anterior no es el de antes');
    assert.deepStrictEqual(rows[0].estado_nuevo?.permisos_quitados, ['chats']);
  });

  await t('D', 'solo se ajusta a un operador activo del propio negocio (admin, mesero, inactivo y ajeno: 404)', async () => {
    for (const [quien, id] of [['otro admin', ADMIN2], ['el propio admin', ADMIN], ['mesero', MESERO], ['inactivo', INACTIVO], ['operador de otro negocio', DE_B], ['id inventado', randomUUID()]]) {
      const r = await permisosPut(id, 'encargado', []);
      assert.strictEqual(r.status, 404, `${quien}: ${r.status} ${JSON.stringify(r.body)}`);
      assert.strictEqual(r.body?.codigo, 'NO_ES_OPERADOR', quien);
    }
    const { rows: [m] } = await pool.query(`SELECT perfil FROM usuario_negocios WHERE usuario_id = $1`, [ADMIN2]);
    assert.strictEqual(m.perfil, null, 'al admin se le guardó un perfil');
  });

  await t('D', 'perfil o permisos inválidos: 400 y no cambia nada', async () => {
    const antes = await membresia(CAJERA, A);
    for (const [caso, body] of [
      ['perfil inventado', { perfil: 'dueno', permisos: [] }], ['perfil admin', { perfil: 'admin', permisos: [] }],
      ['sin perfil', { permisos: [] }], ['permiso inventado', { perfil: 'cajera', permisos: ['menu'] }],
      ['permisos no es lista', { perfil: 'cajera', permisos: 'caja' }], ['permiso no es texto', { perfil: 'cajera', permisos: [1] }],
    ]) {
      const r = await api(`/api/admin/usuarios/${CAJERA}/permisos`, { method: 'PUT', body });
      assert.strictEqual(r.status, 400, `${caso}: ${r.status}`);
    }
    assert.deepStrictEqual(await membresia(CAJERA, A), antes);
  });

  await t('D', 'un operador, aunque sea Encargado, no ve ni cambia permisos', async () => {
    for (const cookie of [C.encargado, C.cajera, C.legado, C.mesero]) {
      const put = await permisosPut(LEGADO, 'encargado', [...CLAVES_PERMISOS], cookie);
      assert.ok(rechazoPorRol(put), `PUT permisos: ${put.status}`);
      const cat = await api('/api/admin/permisos/catalogo', { cookie });
      assert.ok(rechazoPorRol(cat), `catálogo: ${cat.status}`);
    }
    assert.strictEqual((await membresia(LEGADO, A)).perfil, null, 'el operador se dio permisos solo');
    const adminB = await permisosPut(CAJERA, 'encargado', [...CLAVES_PERMISOS], C.adminB);
    assert.strictEqual(adminB.status, 404, `el admin de otro negocio tocó a la cajera: ${adminB.status}`);
  });

  await t('D', 'catálogo, lista de usuarios y /api/auth/me dicen lo que cada quien tiene', async () => {
    const cat = await api('/api/admin/permisos/catalogo');
    assert.strictEqual(cat.status, 200);
    assert.deepStrictEqual(cat.body.permisos.map(p => p.clave), [...CLAVES_PERMISOS]);
    assert.deepStrictEqual(cat.body.perfiles.map(p => p.clave).sort(), ['cajera', 'encargado']);

    const lista = await api('/api/admin/usuarios');
    assert.strictEqual(lista.status, 200);
    const usuarios = lista.body.usuarios || lista.body;
    const de = (id) => usuarios.find(u => String(u.id) === String(id));
    assert.deepStrictEqual(de(CAJERA).permisos, ['caja']);
    assert.strictEqual(de(CAJERA).perfil, 'cajera');
    assert.strictEqual(de(LEGADO).perfil, 'cajera', 'el operador de antes debe verse como Cajera');
    assert.deepStrictEqual(de(LEGADO).permisos, []);
    assert.deepStrictEqual([...de(ADMIN).permisos].sort(), [...CLAVES_PERMISOS].sort());
    assert.strictEqual(de(ADMIN).perfil ?? null, null, 'el admin no lleva perfil');
    for (const u of usuarios) assert.ok(!('permisos_agregados' in u) && !('permisos_quitados' in u), 'la lista filtra las columnas crudas');

    const meE = await api('/api/auth/me', { cookie: C.sinChats });
    assert.strictEqual(meE.status, 200);
    assert.strictEqual(meE.body.perfil, 'encargado');
    assert.deepStrictEqual([...meE.body.permisos].sort(), CLAVES_PERMISOS.filter(p => p !== 'chats').sort());
    const meL = await api('/api/auth/me', { cookie: C.legado });
    assert.deepStrictEqual(meL.body.permisos, []);
    assert.strictEqual(meL.body.perfil, 'cajera');
    const meA = await api('/api/auth/me');
    assert.deepStrictEqual([...meA.body.permisos].sort(), [...CLAVES_PERMISOS].sort());
  });

  // ── B. Cada ruta del mapa, con cada persona ──
  await guardarMensaje(TEL, 'Cliente prueba permisos', 'entrante', 'hola, ¿tienen chilaquiles?', A);
  const PERSONAS = [
    ['administrador', C.admin, () => true],
    ['operador de antes (sin perfil)', C.legado, () => false],
    ['Encargado', C.encargado, () => true],
    ['Cajera + Caja', C.cajera, (p) => p === 'caja'],
    ['Encargado sin Chats', C.sinChats, (p) => p !== 'chats'],
    ['mesero con perfil en su fila', C.mesero, () => false],
  ];
  for (const [nombre, cookie, entra] of PERSONAS) {
    await t('B', `${nombre}: entra exactamente a lo suyo en las ${MAPEADAS.length} rutas del mapa`, async () => {
      const mal = [];
      for (const r of MAPEADAS) {
        const res = await api(concreta(r.ruta), { cookie, method: r.metodo });
        const rechazada = rechazoPorRol(res);
        if (entra(r.permiso) === rechazada) mal.push(`${r.metodo} ${r.ruta} → ${res.status}${res.body?.error ? ` (${res.body.error})` : ''}`);
      }
      assert.deepStrictEqual(mal, [], `${entra('x') ? 'rechazada' : 'abierta'} donde no debe:\n      ${mal.join('\n      ')}`);
    });
  }

  // ── C. El Encargado sigue fuera de todo lo demás que es de administrador ──
  await t('C', 'el Encargado (todas las casillas) no entra a ninguna otra ruta de administrador', async () => {
    const mapeadas = new Set(MAPEADAS.map(r => `${r.metodo} ${r.ruta}`));
    const otras = RUTAS_ADMIN.filter(r => !mapeadas.has(`${r.metodo} ${r.ruta}`));
    assert.ok(otras.length > 150, `el barrido encontró pocas rutas (${otras.length}): ¿cambió la forma de registrarlas?`);
    const abiertas = [];
    for (const r of otras) {
      const res = await api(concreta(r.ruta), { cookie: C.encargado, method: r.metodo });
      if (!(res.status === 401 || res.status === 403)) abiertas.push(`${r.metodo} ${r.ruta} → ${res.status} [${r.archivo}]`);
    }
    assert.deepStrictEqual(abiertas, [], `abiertas al Encargado:\n      ${abiertas.join('\n      ')}`);
  });

  // ── E. WebSocket ──
  const conectar = (cookie) => new Promise((resolve, reject) => {
    const ws = new WebSocket(base.replace(/^http/, 'ws') + '/ws/panel', { headers: { Cookie: cookie } });
    const recibidos = [];
    ws.on('message', (d) => { try { recibidos.push(JSON.parse(String(d))); } catch { /* ignorar */ } });
    ws.on('open', () => resolve({ ws, recibidos }));
    ws.on('error', reject);
    sockets.push(ws);
  });
  const esperar = (ms) => new Promise(r => setTimeout(r, ms));
  const pausar = async () => {
    const r = await api(`/api/conversacion/${TEL}/pausar`, { method: 'POST' });
    assert.strictEqual(r.status, 200, `no se pudo pausar: ${r.status} ${JSON.stringify(r.body)}`);
    await esperar(500);
    await api(`/api/conversacion/${TEL}/reactivar`, { method: 'POST' });
    await esperar(500);
  };
  const deChat = (lista) => lista.filter(m => m.tipo === 'bot_pausado' && m.telefono === TEL).length;

  await t('E', 'los eventos de chat llegan a quien tiene «Chats» y no a quien no', async () => {
    const admin = await conectar(C.admin);
    const encargado = await conectar(C.encargado);
    const sinChats = await conectar(C.sinChats);
    const legado = await conectar(C.legado);
    await esperar(400);
    await pausar();
    assert.ok(deChat(admin.recibidos) >= 1, 'al admin no le llegó (la prueba no prueba nada)');
    assert.ok(deChat(encargado.recibidos) >= 1, 'al Encargado con Chats no le llegó');
    assert.strictEqual(deChat(sinChats.recibidos), 0, 'le llegó al Encargado sin Chats');
    assert.strictEqual(deChat(legado.recibidos), 0, 'le llegó al operador de antes');
  });

  await t('E', 'quitarle «Chats» con el panel abierto lo corta en el siguiente evento', async () => {
    const encargado = await conectar(C.encargado);
    await esperar(400);
    const r = await permisosPut(ENCARGADO, 'encargado', PERFILES.encargado.permisos.filter(p => p !== 'chats'));
    assert.strictEqual(r.status, 200);
    try {
      await pausar();
      assert.strictEqual(deChat(encargado.recibidos), 0, 'siguió recibiendo chats después de quitarle el permiso');
      const http = await api('/api/conversaciones', { cookie: C.encargado });
      assert.ok(rechazoPorRol(http), `la ruta siguió abierta: ${http.status}`);
    } finally {
      await permisosPut(ENCARGADO, 'encargado', [...PERFILES.encargado.permisos]);
    }
  });
} finally {
  for (const ws of sockets) { try { ws.close(); } catch { /* ya cerrado */ } }
  srv.detener();
  await limpiar().catch(e => console.log('limpieza:', e.message));
  await pool.end().catch(() => {});
}

console.log(`\n${pasadas} pasadas, ${fallidas} fallidas`);
if (fallos.length) { console.log('FALLOS:'); fallos.forEach(f => console.log(' - ' + f)); }
process.exit(fallidas ? 1 : 0);
