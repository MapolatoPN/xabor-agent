// Alta autónoma con celular verificado (migración 184, 4-dic-2026). Sin base
// ni red: el WhatsApp sale contra un fetch simulado y las reglas se leen del código.
//
//   CEL   el celular es obligatorio y se guarda a 10 dígitos
//   WA    el envío por la plantilla de Xabor manda lo que debe y no filtra números al log
//   CANAL el alta solo usa el WhatsApp de Xabor (o dev fuera de producción); sin él, cerrada
//   RUTA  el código se pide con el enlace y la confirmación exige el código
//   MIG   la 184 es aditiva, va al final del runner y tiene reversa
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validarRegistroBasico, celularRegistro } from '../src/services/registroBasicoValidacion.js';
import { enviarCodigoAltaWhatsapp, whatsappAltaDisponible } from '../src/services/codigoAltaWhatsapp.js';

const leer = (...p) => readFileSync(new URL('../' + p.join('/'), import.meta.url), 'utf8');
const bueno = () => ({ nombreNegocio: 'Fonda QA', nombrePropietario: 'Persona QA', email: 'qa@ejemplo.invalid',
  password: 'UnaClaveSegura2026!', aceptaAvisoPrivacidad: true, telefono: '878 123 4567' });
const conEntorno = async (vars, fn) => {
  const antes = Object.fromEntries(Object.keys(vars).map(k => [k, process.env[k]]));
  for (const [k, v] of Object.entries(vars)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  try { return await fn(); } finally {
    for (const [k, v] of Object.entries(antes)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
};

test('CEL sin celular no hay registro', () => {
  for (const telefono of [undefined, '', '   ', null, 8781234567]) {
    assert.throws(() => validarRegistroBasico({ ...bueno(), telefono }), e => e.code === 'CONTACTO_INVALIDO', String(telefono));
  }
});
test('CEL se guarda a 10 dígitos aunque se escriba con lada o separadores', () => {
  for (const [entrada, esperado] of [['878 123 4567', '8781234567'], ['(878) 123-4567', '8781234567'],
    ['+52 878 123 4567', '8781234567'], ['52 8781234567', '8781234567'], ['+52 1 878 123 4567', '8781234567']]) {
    assert.equal(celularRegistro(entrada), esperado, entrada);
    assert.equal(validarRegistroBasico({ ...bueno(), telefono: entrada }).telefono, esperado, entrada);
  }
});
test('CEL rechaza lo que no es un celular de 10 dígitos', () => {
  for (const malo of ['123', '87812345678', '0781234567', '878123456a', '878-123-4567 ext 2', '1'.repeat(26), '+1 878 123 4567']) {
    assert.equal(celularRegistro(malo), null, malo);
  }
});

const WA = { XABOR_ALTA_WA_PHONE_ID: '1234567890', XABOR_ALTA_WA_TOKEN: 'qa-token-wa', XABOR_ALTA_WA_PLANTILLA: 'xabor_codigo_alta', XABOR_ALTA_WA_IDIOMA: undefined, META_GRAPH_VERSION: undefined, META_GRAPH_BASE_URL: undefined };
const SIN_WA = { XABOR_ALTA_WA_PHONE_ID: undefined, XABOR_ALTA_WA_TOKEN: undefined, XABOR_ALTA_WA_PLANTILLA: undefined, XABOR_ALTA_WA_IDIOMA: undefined };

test('WA Meta recibe el destino 52+10 dígitos, la plantilla del alta y el código en el cuerpo y en el botón', async () => {
  const llamadas = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, op) => { llamadas.push({ url, op }); return new Response(JSON.stringify({ messages: [{ id: 'wamid.QA' }] }), { status: 200 }); };
  try {
    await conEntorno(WA, async () => {
      assert.deepEqual(await enviarCodigoAltaWhatsapp({ telefono: '8781234567', codigo: '123456' }), { canal: 'whatsapp', wamid: 'wamid.QA' });
      const { url, op } = llamadas.at(-1);
      assert.equal(url, 'https://graph.facebook.com/v25.0/1234567890/messages');
      assert.equal(op.method, 'POST');
      assert.equal(op.headers.Authorization, 'Bearer qa-token-wa');
      const cuerpo = JSON.parse(op.body);
      assert.equal(cuerpo.messaging_product, 'whatsapp');
      assert.equal(cuerpo.to, '528781234567');
      assert.equal(cuerpo.type, 'template');
      assert.equal(cuerpo.template.name, 'xabor_codigo_alta');
      assert.equal(cuerpo.template.language.code, 'es_MX');
      const [body, boton] = cuerpo.template.components;
      assert.deepEqual(body, { type: 'body', parameters: [{ type: 'text', text: '123456' }] });
      assert.deepEqual(boton, { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: '123456' }] });
      // El idioma se puede cambiar sin tocar código.
      await conEntorno({ XABOR_ALTA_WA_IDIOMA: 'es' }, () => enviarCodigoAltaWhatsapp({ telefono: '8781234567', codigo: '654321' }));
      assert.equal(JSON.parse(llamadas.at(-1).op.body).template.language.code, 'es');
      // Un destino o un código malformado no llega a Meta.
      const n = llamadas.length;
      await assert.rejects(enviarCodigoAltaWhatsapp({ telefono: '123', codigo: '123456' }), /inválido/);
      await assert.rejects(enviarCodigoAltaWhatsapp({ telefono: '8781234567', codigo: '12345' }), /inválido/);
      assert.equal(llamadas.length, n);
    });
  } finally { globalThis.fetch = original; }
});
test('WA un rechazo de Meta es un error con su código y sin números de teléfono', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ error: { code: 132001, message: 'Template name does not exist for +528781234567' } }), { status: 400 });
  try {
    await conEntorno(WA, async () => {
      await assert.rejects(enviarCodigoAltaWhatsapp({ telefono: '8781234567', codigo: '123456' }), e => {
        assert.match(e.message, /Meta respondió 400 \(132001\)/);
        assert.doesNotMatch(e.message, /8781234567|1234567890|qa-token/);
        return true;
      });
      // Un 200 sin identificador del mensaje no se toma como enviado.
      globalThis.fetch = async () => new Response('{}', { status: 200 });
      await assert.rejects(enviarCodigoAltaWhatsapp({ telefono: '8781234567', codigo: '123456' }), /sin confirmar el envío/);
    });
    // Sin configuración no se llama a Meta.
    globalThis.fetch = async () => { throw new Error('no debía llamar a Meta'); };
    await conEntorno(SIN_WA, () => assert.rejects(enviarCodigoAltaWhatsapp({ telefono: '8781234567', codigo: '123456' }), /no está configurado/));
  } finally { globalThis.fetch = original; }
});

test('CANAL el alta usa el WhatsApp de Xabor o dev; sin él, en producción queda cerrada', async () => {
  const { canalCodigoTelefono, codigoTelefonoDisponible } = await import('../src/services/registroBasico.js');
  await conEntorno({ ...WA, NODE_ENV: 'production' }, () => assert.equal(canalCodigoTelefono(), 'whatsapp'));
  await conEntorno({ ...SIN_WA, NODE_ENV: 'production' }, () => assert.equal(codigoTelefonoDisponible(), false));
  // A medias tampoco: cada una de las tres hace falta.
  for (const falta of ['XABOR_ALTA_WA_PHONE_ID', 'XABOR_ALTA_WA_TOKEN', 'XABOR_ALTA_WA_PLANTILLA']) {
    await conEntorno({ ...WA, [falta]: undefined, NODE_ENV: 'production' }, () => assert.equal(canalCodigoTelefono(), null, falta));
  }
  await conEntorno({ ...WA, XABOR_ALTA_WA_PHONE_ID: 'no-es-id', NODE_ENV: 'production' }, () => assert.equal(whatsappAltaDisponible(), false));
  await conEntorno({ ...WA, XABOR_ALTA_WA_PLANTILLA: 'Con Espacios', NODE_ENV: 'production' }, () => assert.equal(whatsappAltaDisponible(), false));
  // El proveedor del código de la tienda no abre ni cierra el alta.
  await conEntorno({ ...SIN_WA, NODE_ENV: 'production', OTP_PROVEEDOR: 'sms', TWILIO_ACCOUNT_SID: 'ACqa', TWILIO_AUTH_TOKEN: 'qa', TWILIO_PHONE_NUMBER: '+525500000000' },
    () => assert.equal(canalCodigoTelefono(), null));
  await conEntorno({ ...SIN_WA, NODE_ENV: 'production', OTP_PROVEEDOR: 'dev' }, () => assert.equal(canalCodigoTelefono(), null));
  await conEntorno({ ...SIN_WA, NODE_ENV: 'test' }, () => assert.equal(canalCodigoTelefono(), 'dev'));
  await conEntorno({ ...WA, NODE_ENV: 'test' }, () => assert.equal(canalCodigoTelefono(), 'whatsapp'));
  const { pool } = await import('../src/services/database.js');
  await pool.end();
});

test('RUTA el código se pide con el enlace, la confirmación lo exige y el estado depende del canal', () => {
  const rutas = leer('src', 'services', 'registroBasicoRutas.js');
  assert.match(rutas, /'\/api\/publico\/registro-basico\/codigo'/);
  assert.match(rutas, /rateLimitMiddleware\(req => `codigo-basico:\$\{req\.ip\}`/);
  assert.match(rutas, /confirmarRegistroBasico\(req\.body\?\.token,\{codigo:req\.body\?\.codigo,exigirHabilitado:true\}\)/);
  assert.match(rutas, /solicitarCodigoTelefono\(req\.body\?\.token,\{ip:req\.ip,exigirHabilitado:true\}\)/);
  assert.match(rutas, /habilitado:altaPlanHabilitada\(oferta\.plan\)&&codigoTelefonoDisponible\(\)/);
  // El número sale de la solicitud guardada, nunca del cuerpo de /codigo.
  assert.doesNotMatch(rutas, /req\.body\?\.telefono/);
  const html = leer('panel', 'activar-basico.html');
  assert.match(html, /\/api\/publico\/registro-basico\/codigo/);
  assert.match(html, /JSON\.stringify\(\{token,codigo\}\)|\{token,codigo\}/);
  assert.match(leer('panel', 'registro-basico.html'), /id="telefono"[^>]*required/);
  // Las páginas dicen por dónde llega el código: por WhatsApp, no por SMS.
  for (const pagina of ['activar-basico.html', 'registro-basico.html']) {
    const texto = leer('panel', pagina);
    assert.match(texto, /código por WhatsApp/, pagina);
    assert.doesNotMatch(texto, /\bSMS\b|mensaje de texto/i, pagina);
  }
});

test('MIG la 184 es aditiva, va al final del runner y su reversa existe', () => {
  const runner = leer('scripts', 'predeploy-run-032-033.mjs');
  const inicio = runner.indexOf('const SCRIPTS = [');
  const nombres = [...runner.slice(inicio, runner.indexOf('];', inicio)).matchAll(/'(\d{3}-[a-z][a-z0-9-]*)'/g)].map(m => m[1]);
  assert.equal(nombres.at(-1), '184-alta-telefono-verificado');
  assert.equal(nombres.filter(n => n.startsWith('184-')).length, 1);
  assert.ok(leer('scripts', 'predeploy-184-alta-telefono-verificado.mjs').includes('184_alta_telefono_verificado.sql'));
  const sql = leer('migrations', '184_alta_telefono_verificado.sql').replace(/--[^\n]*/g, '');
  assert.doesNotMatch(sql, /\b(DROP|DELETE|UPDATE|TRUNCATE)\b/i);
  assert.equal((sql.match(/ADD COLUMN IF NOT EXISTS/g) || []).length, 5);
  assert.match(leer('migrations', '184_alta_telefono_verificado_down.sql'), /DROP COLUMN IF EXISTS telefono_verificado_at/);
});
