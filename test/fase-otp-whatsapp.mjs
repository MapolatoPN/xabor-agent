// test/fase-otp-whatsapp.mjs — El código de acceso de la tienda por WhatsApp.
//
// Origen (4-dic-2026): desde el 21-sep el código de «Mi cuenta» no sale por
// SMS (Twilio responde 21660 a cada envío): 120 personas lo pidieron en
// Obispado y Acuña y nadie lo recibió. Mario aprobó mandarlo por el WhatsApp
// del propio negocio, con una plantilla de AUTENTICACIÓN de Meta que cada
// negocio da de alta desde Superadmin › Negocio › WhatsApp.
//
// Categorías:
//   PLT   la plantilla: el alta va como la documenta Meta; nunca se duplica;
//         el estado lee solo el nombre exacto y el idioma; errores con código
//   CAN   el canal: con OTP_PROVEEDOR=whatsapp basta (nombre de fábrica)
//   OTP   pedir el código por la tienda: sale una plantilla con el número y el
//         token DEL negocio, el código dos veces (cuerpo y botón) y abre
//         sesión; si Meta rechaza, el cliente lo sabe, el código muere y el
//         log trae el código de Meta sin el teléfono
//   RUTA  Superadmin: estado sin caché, alta con auditoría; nadie más entra
//   PAN   Superadmin › WhatsApp: el bloque escapa lo que dice Meta y pide
//         confirmación antes de crear
//
// Uso: node test/fase-otp-whatsapp.mjs (base local, red-solo-local).
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import http from 'node:http';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { arrancarServidor } from './lib-servidor.mjs';
import { cookieSuperadminCon2fa } from './lib-superadmin-2fa.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const RAIZ = join(__dirname, '..');
const SEED = JSON.parse(readFileSync(join(__dirname, '.datos-prueba.json'), 'utf8'));
const PUERTO = process.env.TEST_PORT || '4791';
const PUERTO_META = process.env.TEST_PORT_OTPWA_META || '4792';
const META = `http://127.0.0.1:${PUERTO_META}`;

{
  const url = new URL(process.env.DATABASE_URL);
  assert.ok(['localhost', '127.0.0.1', '::1'].includes(url.hostname), 'solo contra una base local');
  assert.match(process.env.NODE_OPTIONS || '', /red-solo-local/, 'corre con NODE_OPTIONS=--import=./test/red-solo-local.mjs');
}

// ── Meta simulado (antes de importar los módulos: leen la URL al cargar) ─────
process.env.META_GRAPH_BASE_URL = META;
for (const k of ['OTP_WA_PLANTILLA', 'OTP_WA_IDIOMA', 'OTP_WA_PREFIJO']) delete process.env[k];

const M = { pedidos: [], plantillas: new Map(), respuestaMensaje: null, respuestaAlta: null, errorLectura: false };
const servidorMeta = http.createServer((req, res) => {
  let crudo = '';
  req.on('data', (d) => { crudo += d; });
  req.on('end', () => {
    const u = new URL(req.url, META);
    let body = null;
    try { body = crudo ? JSON.parse(crudo) : null; } catch { body = { crudo }; }
    M.pedidos.push({ metodo: req.method, ruta: u.pathname, query: Object.fromEntries(u.searchParams), auth: req.headers.authorization || '', body });
    const responder = (status, obj) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
    let m;
    if (req.method === 'POST' && /^\/v\d+\.\d+\/[^/]+\/messages$/.test(u.pathname)) {
      if (M.respuestaMensaje) return responder(M.respuestaMensaje.status, M.respuestaMensaje.body);
      return responder(200, { messaging_product: 'whatsapp', contacts: [{ input: body?.to, wa_id: body?.to }], messages: [{ id: `wamid.${randomUUID()}` }] });
    }
    if ((m = /^\/v\d+\.\d+\/([^/]+)\/message_templates$/.exec(u.pathname))) {
      const waba = decodeURIComponent(m[1]);
      const lista = M.plantillas.get(waba) || [];
      if (req.method === 'GET') {
        if (M.errorLectura) return responder(400, { error: { code: 100, message: 'Invalid parameter' } });
        // Meta busca por nombre PARECIDO: devuelve también los que lo contienen.
        const nombre = u.searchParams.get('name') || '';
        return responder(200, { data: lista.filter((p) => p.name.includes(nombre)) });
      }
      if (req.method === 'POST') {
        if (M.respuestaAlta) return responder(M.respuestaAlta.status, M.respuestaAlta.body);
        const id = String(1e9 + M.pedidos.length);
        lista.push({ id, name: body.name, language: body.language, status: 'PENDING', category: 'AUTHENTICATION' });
        M.plantillas.set(waba, lista);
        return responder(200, { id, status: 'PENDING', category: 'AUTHENTICATION' });
      }
    }
    return responder(404, { error: { code: 803, message: 'ruta desconocida en el Meta de prueba' } });
  });
});
await new Promise((r) => servidorMeta.listen(Number(PUERTO_META), '127.0.0.1', r));

const { pool } = await import('../src/services/database.js');
const pl = await import('../src/services/otpPlantillaWhatsapp.js');
const prov = await import('../src/services/otpProveedores.js');
const { crearTokenSesion } = await import('../src/services/session.js');

let pasadas = 0, fallidas = 0;
async function t(cat, nombre, fn) {
  try { await fn(); console.log(`  OK  [${cat}] ${nombre}`); pasadas++; }
  catch (e) { console.log(`FALLO [${cat}] ${nombre}: ${String(e?.message || e).split('\n').slice(0, 4).join(' ')}`); fallidas++; }
}
const desde = (marca) => M.pedidos.slice(marca);
const reiniciarMeta = () => { M.respuestaMensaje = null; M.respuestaAlta = null; M.errorLectura = false; };

// ── Negocios propios: tienda con cuentas y su WhatsApp (número, token, WABA) ──
const creados = [];
const suf = Date.now().toString().slice(-5);
let n = 0;
const tel = () => `86${suf}${String(++n).padStart(3, '0')}`;
async function negocio({ whatsapp = true, waba = true } = {}) {
  const marca = randomUUID().slice(0, 8);
  const slug = `otpwa-${marca}`;
  const { rows: [r] } = await pool.query('INSERT INTO negocios (nombre, slug) VALUES ($1, $2) RETURNING id', [`Tienda OTP ${marca}`, slug]);
  creados.push(r.id);
  for (const m of ['tienda_online', 'whatsapp']) {
    await pool.query(`INSERT INTO negocio_modulos (negocio_id, modulo, estado) VALUES ($1, $2, 'activo')
      ON CONFLICT (negocio_id, modulo) DO UPDATE SET estado = 'activo'`, [r.id, m]);
  }
  await pool.query(`INSERT INTO tienda_config (negocio_id, estado, slug_publico, titular, modalidades, cuentas_clientes)
    VALUES ($1, 'publicada', $2, $3, $4, TRUE)`, [r.id, slug, `Tienda OTP ${marca}`, JSON.stringify(['recoger'])]);
  const d = { id: r.id, slug, phoneId: `pn-${marca}`, token: `tk-${marca}`, waba: `waba-${marca}` };
  if (whatsapp) {
    await pool.query(`INSERT INTO integraciones_canal (negocio_id, canal, proveedor, identificador, estado, activo, waba_id)
      VALUES ($1, 'whatsapp', 'meta', $2, 'activo', true, $3)`, [r.id, d.phoneId, waba ? d.waba : null]);
    await pool.query(`INSERT INTO configuracion (negocio_id, clave, valor) VALUES ($1, 'int_wa_phone_id', $2), ($1, 'int_wa_token', $3)`,
      [r.id, d.phoneId, d.token]);
  }
  return d;
}
const plantilla = (neg, datos) => {
  const lista = M.plantillas.get(neg.waba) || [];
  lista.push({ id: String(5e8 + lista.length), category: 'AUTHENTICATION', ...datos });
  M.plantillas.set(neg.waba, lista);
};

const NA = await negocio();
const NB = await negocio();
const SIN_WA = await negocio({ whatsapp: false });
const SIN_WABA = await negocio({ waba: false });

// ── El servidor: SOLO OTP_PROVEEDOR=whatsapp (sin nombre de plantilla) ───────
const srv = await arrancarServidor({
  PORT: PUERTO, META_GRAPH_BASE_URL: META, OTP_PROVEEDOR: 'whatsapp', XABOR_OTP_LIMITE_IP: '100000',
}, { timeoutMs: 40000, omitir: ['NODE_ENV', 'XABOR_OTP_DEV_EXPONER', 'OTP_WA_PLANTILLA', 'OTP_WA_IDIOMA', 'OTP_WA_PREFIJO'] });

async function api(ruta, { method = 'GET', body, cookie } = {}) {
  const r = await fetch(`${srv.base}${ruta}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, body: await r.json().catch(() => ({})), headers: r.headers };
}
const pedirCodigo = (neg, telefono) => api(`/api/tienda/${neg.slug}/cuenta/otp`, { method: 'POST', body: { telefono } });
const envios = (marca) => desde(marca).filter((p) => p.metodo === 'POST' && /\/messages$/.test(p.ruta));

try {
  // ═══ PLT: la plantilla ═══════════════════════════════════════════════════
  await t('PLT', 'el alta va como la documenta Meta para «copiar código» (autenticación, 5 minutos)', async () => {
    assert.deepEqual(pl.cuerpoAltaPlantillaOtp(), {
      name: 'xabor_codigo_acceso', language: 'es_MX', category: 'authentication',
      components: [
        { type: 'body', add_security_recommendation: true },
        { type: 'footer', code_expiration_minutes: 5 },
        { type: 'buttons', buttons: [{ type: 'otp', otp_type: 'copy_code', text: 'Copiar código' }] },
      ],
    });
    assert.ok('Copiar código'.length <= 25, 'Meta acepta hasta 25 letras en el botón');
  });

  await t('PLT', 'sin WhatsApp o sin la cuenta de WhatsApp Business: lo dice, sin llamar a Meta', async () => {
    const marca = M.pedidos.length;
    const a = await pl.estadoPlantillaOtp(SIN_WA.id);
    assert.equal(a.motivo, 'sin_whatsapp');
    assert.equal(a.listo, false);
    const b = await pl.estadoPlantillaOtp(SIN_WABA.id);
    assert.equal(b.motivo, 'sin_waba');
    assert.equal(desde(marca).length, 0, 'llamó a Meta sin cuenta');
    await assert.rejects(pl.crearPlantillaOtp(SIN_WA.id), (e) => e.codigo === 'SIN_WHATSAPP' && e.status === 409);
  });

  await t('PLT', 'solo cuenta el nombre exacto en el idioma: una parecida o en otro idioma no es la plantilla', async () => {
    plantilla(NA, { name: 'xabor_codigo_acceso_viejo', language: 'es_MX', status: 'APPROVED' });
    plantilla(NA, { name: 'xabor_codigo_acceso', language: 'es_ES', status: 'APPROVED' });
    const marca = M.pedidos.length;
    const e = await pl.estadoPlantillaOtp(NA.id);
    assert.equal(e.estado, 'NO_EXISTE');
    assert.equal(e.listo, false);
    assert.deepEqual(e.otrosIdiomas, ['es_ES']);
    const [lectura] = desde(marca);
    assert.equal(lectura.ruta.endsWith(`/${NA.waba}/message_templates`), true, lectura.ruta);
    assert.equal(lectura.auth, `Bearer ${NA.token}`, 'no usó el token del negocio');
    assert.equal(lectura.query.name, 'xabor_codigo_acceso');
  });

  await t('PLT', 'crear: una sola alta con el token del negocio; la segunda vez no la duplica', async () => {
    const marca = M.pedidos.length;
    const r = await pl.crearPlantillaOtp(NA.id);
    assert.equal(r.creada, true);
    assert.equal(r.estado, 'PENDING');
    assert.equal(r.listo, false);
    const altas = desde(marca).filter((p) => p.metodo === 'POST');
    assert.equal(altas.length, 1);
    assert.equal(altas[0].ruta.endsWith(`/${NA.waba}/message_templates`), true);
    assert.equal(altas[0].auth, `Bearer ${NA.token}`);
    assert.deepEqual(altas[0].body, pl.cuerpoAltaPlantillaOtp());
    const marca2 = M.pedidos.length;
    const otra = await pl.crearPlantillaOtp(NA.id);
    assert.equal(otra.creada, false);
    assert.equal(otra.estado, 'PENDING');
    assert.equal(desde(marca2).filter((p) => p.metodo === 'POST').length, 0, 'la duplicó');
  });

  await t('PLT', 'aprobada y de autenticación = lista; aprobada como marketing o rechazada no', async () => {
    const lista = M.plantillas.get(NA.waba);
    const p = lista.find((x) => x.name === 'xabor_codigo_acceso' && x.language === 'es_MX');
    p.status = 'APPROVED';
    let e = await pl.estadoPlantillaOtp(NA.id);
    assert.equal(e.listo, true);
    assert.equal(e.estado, 'APPROVED');
    p.category = 'MARKETING';
    e = await pl.estadoPlantillaOtp(NA.id);
    assert.equal(e.listo, false);
    assert.match(e.texto, /MARKETING/);
    p.category = 'AUTHENTICATION'; p.status = 'REJECTED'; p.rejected_reason = 'INVALID_FORMAT';
    e = await pl.estadoPlantillaOtp(NA.id);
    assert.equal(e.listo, false);
    assert.match(e.texto, /rechazó.*INVALID_FORMAT/);
    p.status = 'APPROVED'; delete p.rejected_reason;
  });

  await t('PLT', 'si Meta no deja leer o no crea, se dice con su código y su texto', async () => {
    M.errorLectura = true;
    const e = await pl.estadoPlantillaOtp(NB.id);
    assert.equal(e.motivo, 'meta_error');
    assert.equal(e.codigoMeta, 100);
    M.errorLectura = false;
    M.respuestaAlta = { status: 400, body: { error: { code: 100, error_user_msg: 'El idioma no es válido para esta categoría' } } };
    await assert.rejects(pl.crearPlantillaOtp(NB.id), (x) => x.codigo === 'META_RECHAZO' && x.codigoMeta === 100
      && /código 100/.test(x.message) && /idioma no es válido/.test(x.message));
    reiniciarMeta();
  });

  await t('PLT', 'OTP_WA_PLANTILLA y OTP_WA_IDIOMA cambian el nombre y el idioma (alta y envío)', async () => {
    process.env.OTP_WA_PLANTILLA = 'codigo_otro';
    process.env.OTP_WA_IDIOMA = 'es';
    try {
      assert.equal(pl.cuerpoAltaPlantillaOtp().name, 'codigo_otro');
      assert.equal(pl.cuerpoAltaPlantillaOtp().language, 'es');
      const marca = M.pedidos.length;
      await prov.enviarCodigo({ canal: 'whatsapp', negocioId: NB.id, telefono: tel(), codigo: '123456' });
      const [e] = envios(marca);
      assert.equal(e.body.template.name, 'codigo_otro');
      assert.deepEqual(e.body.template.language, { code: 'es' });
    } finally { delete process.env.OTP_WA_PLANTILLA; delete process.env.OTP_WA_IDIOMA; }
  });

  // ═══ CAN: el canal ═══════════════════════════════════════════════════════
  await t('CAN', 'OTP_PROVEEDOR=whatsapp basta; sin proveedor, en producción no hay código', async () => {
    const antes = { p: process.env.OTP_PROVEEDOR, e: process.env.NODE_ENV };
    try {
      process.env.OTP_PROVEEDOR = 'whatsapp';
      assert.equal(prov.canalDisponible(), 'whatsapp');
      delete process.env.OTP_PROVEEDOR;
      process.env.NODE_ENV = 'production';
      assert.equal(prov.canalDisponible(), null);
    } finally {
      if (antes.p === undefined) delete process.env.OTP_PROVEEDOR; else process.env.OTP_PROVEEDOR = antes.p;
      if (antes.e === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = antes.e;
    }
  });

  // ═══ OTP: pedir el código por la tienda ══════════════════════════════════
  const T1 = tel();
  let codigoT1 = null;
  await t('OTP', 'pedir el código manda la plantilla por el WhatsApp del negocio, con el código dos veces', async () => {
    const marca = M.pedidos.length;
    const r = await pedirCodigo(NA, T1);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.canal, 'whatsapp');
    assert.equal(r.body.codigoDev, undefined, 'el código viajó en la respuesta');
    const e = envios(marca);
    assert.equal(e.length, 1, `envíos: ${e.length}`);
    assert.equal(e[0].ruta.endsWith(`/${NA.phoneId}/messages`), true, e[0].ruta);
    assert.equal(e[0].auth, `Bearer ${NA.token}`);
    const b = e[0].body;
    assert.equal(b.messaging_product, 'whatsapp');
    assert.equal(b.type, 'template');
    assert.equal(b.to, `52${T1}`, 'el número va como en las campañas: 52 + 10 dígitos');
    assert.equal(b.template.name, 'xabor_codigo_acceso');
    assert.deepEqual(b.template.language, { code: 'es_MX' });
    const [cuerpo, boton] = b.template.components;
    assert.equal(cuerpo.type, 'body');
    assert.match(cuerpo.parameters[0].text, /^\d{6}$/);
    assert.deepEqual(boton, { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: cuerpo.parameters[0].text }] });
    codigoT1 = cuerpo.parameters[0].text;
  });

  await t('OTP', 'ese código abre la sesión de la tienda y queda anotado como de WhatsApp', async () => {
    assert.ok(codigoT1, 'sin código del caso anterior');
    const r = await api(`/api/tienda/${NA.slug}/cuenta/otp/verificar`, { method: 'POST', body: { telefono: T1, codigo: codigoT1, nombre: 'Cliente WhatsApp' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.match(r.headers.get('set-cookie') || '', /xabor_cliente=/);
    const { rows: [f] } = await pool.query(
      'SELECT canal, usado_at FROM cliente_otp WHERE negocio_id = $1 AND telefono = $2 ORDER BY id DESC LIMIT 1', [NA.id, T1]);
    assert.equal(f.canal, 'whatsapp');
    assert.ok(f.usado_at, 'el código no quedó usado');
  });

  await t('OTP', 'cada negocio manda con SU número y SU token', async () => {
    const marca = M.pedidos.length;
    const r = await pedirCodigo(NB, tel());
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const [e] = envios(marca);
    assert.equal(e.ruta.endsWith(`/${NB.phoneId}/messages`), true);
    assert.equal(e.auth, `Bearer ${NB.token}`);
  });

  await t('OTP', 'si Meta rechaza: el cliente lo sabe, el código muere y el log trae el código de Meta sin el teléfono', async () => {
    const T = tel();
    M.respuestaMensaje = { status: 400, body: { error: { code: 132001, message: `Template name does not exist in the translation; to ${T}` } } };
    const antes = srv.obtenerSalida().length;
    try {
      const r = await pedirCodigo(NA, T);
      assert.equal(r.status, 502, JSON.stringify(r.body));
      assert.equal(r.body.codigo, 'OTP_ENVIO_FALLIDO');
      assert.match(r.body.error, /por WhatsApp/);
    } finally { reiniciarMeta(); }
    const { rows } = await pool.query('SELECT revocado_at FROM cliente_otp WHERE negocio_id = $1 AND telefono = $2', [NA.id, T]);
    assert.equal(rows.length, 1);
    assert.ok(rows[0].revocado_at, 'quedó vivo un código que nadie recibió');
    await new Promise((r) => setTimeout(r, 150));
    const log = srv.obtenerSalida().slice(antes);
    assert.match(log, /\[OTP\] No se pudo enviar el código por whatsapp: Meta respondió 400 \(código 132001\)/);
    assert.ok(!log.includes(T), 'el teléfono salió en el log');
  });

  await t('OTP', 'un negocio sin WhatsApp no manda nada y el código muere', async () => {
    const T = tel();
    const marca = M.pedidos.length;
    const r = await pedirCodigo(SIN_WA, T);
    assert.equal(r.status, 502, JSON.stringify(r.body));
    assert.equal(envios(marca).length, 0);
    const { rows: [f] } = await pool.query('SELECT revocado_at FROM cliente_otp WHERE negocio_id = $1 AND telefono = $2', [SIN_WA.id, T]);
    assert.ok(f?.revocado_at, 'quedó vivo un código que nadie recibió');
  });

  // ═══ RUTA: Superadmin ════════════════════════════════════════════════════
  const SUPER = await cookieSuperadminCon2fa({ usuarioId: SEED.superadminUsuarioId, negocioId: SEED.negocioA });
  const ADMIN = `xabor_sesion=${encodeURIComponent(crearTokenSesion({ usuarioId: SEED.adminNegocioAUsuarioId, negocioId: SEED.negocioA, rol: 'admin' }))}`;
  const rutaPlantilla = (neg) => `/api/superadmin/negocios/${neg.id}/integraciones/whatsapp/plantilla-codigo`;

  await t('RUTA', 'Superadmin ve el estado sin caché y por dónde sale hoy el código', async () => {
    const r = await api(rutaPlantilla(NA), { cookie: SUPER });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.headers.get('cache-control'), 'no-store');
    assert.equal(r.body.listo, true);
    assert.equal(r.body.estado, 'APPROVED');
    assert.equal(r.body.canalActual, 'whatsapp');
    assert.ok(!JSON.stringify(r.body).includes(NA.token), 'el token salió en la respuesta');
  });

  await t('RUTA', 'Superadmin la crea; queda en la auditoría a su nombre', async () => {
    const r = await api(rutaPlantilla(NB), { method: 'POST', cookie: SUPER });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.creada, true);
    assert.equal(r.body.estado, 'PENDING');
    const { rows } = await pool.query(
      `SELECT superadmin_id, contexto FROM auditoria_plataforma WHERE negocio_id = $1 AND accion = 'otp_whatsapp_plantilla_creada'`, [NB.id]);
    assert.equal(rows.length, 1);
    assert.equal(String(rows[0].superadmin_id), String(SEED.superadminUsuarioId));
    assert.equal(rows[0].contexto.nombre, 'xabor_codigo_acceso');
    const otra = await api(rutaPlantilla(NB), { method: 'POST', cookie: SUPER });
    assert.equal(otra.body.creada, false);
    const { rows: [c] } = await pool.query(
      `SELECT count(*)::int AS n FROM auditoria_plataforma WHERE negocio_id = $1 AND accion = 'otp_whatsapp_plantilla_creada'`, [NB.id]);
    assert.equal(c.n, 1, 'una segunda vez sin alta no se audita como alta');
  });

  await t('RUTA', 'el administrador de un negocio y una visita sin sesión no ven ni crean; un id raro es 400', async () => {
    for (const cookie of [ADMIN, undefined]) {
      const marca = M.pedidos.length;
      const g = await api(rutaPlantilla(NA), { cookie });
      assert.ok([401, 403].includes(g.status), `GET ${cookie ? 'admin' : 'sin sesión'}: ${g.status}`);
      const p = await api(rutaPlantilla(NA), { method: 'POST', cookie });
      assert.ok([401, 403].includes(p.status), `POST ${cookie ? 'admin' : 'sin sesión'}: ${p.status}`);
      assert.equal(desde(marca).length, 0, 'llamó a Meta sin permiso');
    }
    const raro = await api('/api/superadmin/negocios/no-es-uuid/integraciones/whatsapp/plantilla-codigo', { cookie: SUPER });
    assert.equal(raro.status, 400);
  });

  // ═══ PAN: Superadmin › WhatsApp ══════════════════════════════════════════
  await t('PAN', 'el bloque del código escapa lo que dice Meta y pide confirmación antes de crear', async () => {
    const html = readFileSync(join(RAIZ, 'panel', 'superadmin.html'), 'utf8');
    assert.ok(html.includes('<div id="dt-wa-plantilla-codigo"></div>'), 'falta el bloque');
    assert.ok(html.includes('cargarPlantillaCodigo();\n}'), 'el WhatsApp del negocio no carga el bloque');
    const ini = html.indexOf('function pintarPlantillaCodigo(');
    const fin = html.indexOf('async function crearPlantillaCodigo(');
    assert.ok(ini > 0 && fin > ini);
    const pinta = html.slice(ini, fin);
    for (const campo of ['j.texto', 'j.nombre', 'j.idioma', 'j.estado']) {
      assert.ok(pinta.includes(`escaparHTML(${campo}`), `${campo} sin escapar`);
      assert.ok(!new RegExp(`\\$\\{${campo.replace('.', '\\.')}`).test(pinta), `${campo} va crudo`);
    }
    const crea = html.slice(fin, html.indexOf('\n}\n', fin));
    assert.ok(/if \(!confirm\(/.test(crea), 'crea sin confirmar');
    assert.ok(crea.indexOf('confirm(') < crea.indexOf("method: 'POST'"), 'confirma después de crear');
    assert.ok(crea.includes('escaparHTML(j.error'), 'el error de Meta va crudo');
  });
} finally {
  console.log(`\n${'='.repeat(60)}\nRESULTADO: ${pasadas} pasadas, ${fallidas} fallidas de ${pasadas + fallidas}\n${'='.repeat(60)}`);
  try { srv.detener(); } catch { /* ya detenido */ }
  servidorMeta.close();
  for (const tabla of ['cliente_otp', 'tienda_config', 'configuracion', 'integraciones_canal', 'negocio_modulos']) {
    await pool.query(`DELETE FROM ${tabla} WHERE negocio_id = ANY($1::uuid[])`, [creados]).catch(() => {});
  }
  await pool.query('DELETE FROM negocios WHERE id = ANY($1::uuid[])', [creados]).catch(() => {});
  await pool.end().catch(() => {});
  process.exitCode = fallidas > 0 ? 1 : 0;
}
