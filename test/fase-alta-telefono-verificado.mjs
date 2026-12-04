// Alta autónoma con celular verificado (migración 184, 4-dic-2026). Sin base
// ni red: el SMS sale contra un fetch simulado y las reglas se leen del código.
//
//   CEL   el celular es obligatorio y se guarda a 10 dígitos
//   SMS   el envío por Twilio manda lo que debe y no filtra números al log
//   CANAL el alta solo usa SMS (o dev fuera de producción); sin canal, cerrada
//   RUTA  el código se pide con el enlace y la confirmación exige el código
//   MIG   la 184 es aditiva, va al final del runner y tiene reversa
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validarRegistroBasico, celularRegistro } from '../src/services/registroBasicoValidacion.js';
import { enviarCodigo } from '../src/services/otpProveedores.js';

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

test('SMS Twilio recibe el destino +52, el remitente de la cuenta y el código, con autenticación básica', async () => {
  const llamadas = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, op) => { llamadas.push({ url, op }); return new Response(JSON.stringify({ sid: 'SMQA' }), { status: 201 }); };
  try {
    await conEntorno({ TWILIO_ACCOUNT_SID: 'ACqa0000', TWILIO_AUTH_TOKEN: 'qa-token', TWILIO_PHONE_NUMBER: '+525500000000',
      OTP_SMS_DESDE: undefined, OTP_SMS_MESSAGING_SERVICE: undefined, OTP_SMS_PREFIJO: undefined, TWILIO_SMS_NUMBER: undefined }, async () => {
      assert.deepEqual(await enviarCodigo({ canal: 'sms', telefono: '8781234567', codigo: '123456', nombreNegocio: 'Xabor' }), { canal: 'sms' });
      const { url, op } = llamadas.at(-1);
      assert.equal(url, 'https://api.twilio.com/2010-04-01/Accounts/ACqa0000/Messages.json');
      assert.equal(op.method, 'POST');
      assert.equal(op.headers.Authorization, 'Basic ' + Buffer.from('ACqa0000:qa-token').toString('base64'));
      const form = new URLSearchParams(op.body);
      assert.equal(form.get('To'), '+528781234567');
      assert.equal(form.get('From'), '+525500000000');
      assert.match(form.get('Body'), /^Xabor: tu código de acceso es 123456\. Vence en 5 minutos/);
      // Con Messaging Service, va ese y no un número.
      await conEntorno({ OTP_SMS_MESSAGING_SERVICE: 'MGqa' }, () => enviarCodigo({ canal: 'sms', telefono: '8781234567', codigo: '654321' }));
      const f2 = new URLSearchParams(llamadas.at(-1).op.body);
      assert.equal(f2.get('MessagingServiceSid'), 'MGqa'); assert.equal(f2.get('From'), null);
    });
  } finally { globalThis.fetch = original; }
});
test('SMS un rechazo de Twilio es un error con su código y sin números de teléfono', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ code: 21660, message: "Mismatch between the 'From' number +525500000000 and the account ACqa" }), { status: 400 });
  try {
    await conEntorno({ TWILIO_ACCOUNT_SID: 'ACqa', TWILIO_AUTH_TOKEN: 'qa', TWILIO_PHONE_NUMBER: '+525500000000' }, async () => {
      await assert.rejects(enviarCodigo({ canal: 'sms', telefono: '8781234567', codigo: '123456' }), e => {
        assert.match(e.message, /Twilio respondió 400 \(21660\)/);
        assert.doesNotMatch(e.message, /5500000000|8781234567/);
        return true;
      });
    });
    globalThis.fetch = async () => new Response('{}', { status: 201 });
    await conEntorno({ TWILIO_ACCOUNT_SID: 'ACqa', TWILIO_AUTH_TOKEN: 'qa', TWILIO_PHONE_NUMBER: '+525500000000' }, () =>
      assert.rejects(enviarCodigo({ canal: 'sms', telefono: '8781234567', codigo: '123456' }), /sin confirmación/));
  } finally { globalThis.fetch = original; }
});

test('CANAL el alta usa SMS o dev; WhatsApp o nada la dejan cerrada', async () => {
  const { canalCodigoTelefono, codigoTelefonoDisponible } = await import('../src/services/registroBasico.js');
  const twilio = { TWILIO_ACCOUNT_SID: 'ACqa', TWILIO_AUTH_TOKEN: 'qa', TWILIO_PHONE_NUMBER: '+525500000000' };
  const sinTwilio = { TWILIO_ACCOUNT_SID: undefined, TWILIO_AUTH_TOKEN: undefined, TWILIO_PHONE_NUMBER: undefined, TWILIO_SMS_NUMBER: undefined, OTP_SMS_DESDE: undefined, OTP_SMS_MESSAGING_SERVICE: undefined };
  await conEntorno({ ...twilio, NODE_ENV: 'production', OTP_PROVEEDOR: 'sms' }, () => assert.equal(canalCodigoTelefono(), 'sms'));
  await conEntorno({ ...sinTwilio, NODE_ENV: 'production', OTP_PROVEEDOR: 'sms' }, () => assert.equal(codigoTelefonoDisponible(), false));
  await conEntorno({ ...twilio, NODE_ENV: 'production', OTP_PROVEEDOR: 'whatsapp', OTP_WA_PLANTILLA: 'qa' }, () => assert.equal(canalCodigoTelefono(), null));
  await conEntorno({ ...twilio, NODE_ENV: 'production', OTP_PROVEEDOR: undefined }, () => assert.equal(canalCodigoTelefono(), null));
  await conEntorno({ ...sinTwilio, NODE_ENV: 'production', OTP_PROVEEDOR: 'dev' }, () => assert.equal(canalCodigoTelefono(), null));
  await conEntorno({ ...sinTwilio, NODE_ENV: 'test', OTP_PROVEEDOR: undefined }, () => assert.equal(canalCodigoTelefono(), 'dev'));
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
