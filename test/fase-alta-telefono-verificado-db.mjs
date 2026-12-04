// Alta autónoma con celular verificado (184), contra PostgreSQL local. El WhatsApp
// lo atiende un enviador inyectado: aquí se prueba qué guarda y qué exige el
// servidor, no el transporte (eso está en fase-alta-telefono-verificado).
//
//   SIN   sin código no se crea nada, ni antes de pedirlo
//   ENV   el código va al celular de la solicitud y en la base solo queda su HMAC
//   MAL   cinco intentos fallidos lo queman; uno nuevo reinicia la cuenta
//   OK    con el código correcto nace el negocio y queda la constancia
//   VEN   un código vencido no sirve
//   AJENO el código de una solicitud no abre otra
//   TOPE  tres códigos por solicitud y por celular; un correo nuevo no lo reinicia
//   FALLA si el WhatsApp no sale, el código no queda vigente
//   VIEJA una solicitud sin celular no puede terminar
//   DOS   dos confirmaciones a la vez: una alta
import './entorno-superadmin-local.mjs';
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, randomBytes } from 'node:crypto';
import { pool } from '../src/services/database.js';
import { confirmarRegistroBasico, solicitarCodigoTelefono, solicitarRegistroBasico, hashTokenRegistro } from '../src/services/registroBasico.js';
process.env.XABOR_ALTA_BASICO_MODO = 'publico';
after(async () => { await pool.end(); });

let serie = 0;
const celular = () => '55' + String(Date.now() % 1e6).padStart(6, '0') + String(serie++ % 100).padStart(2, '0');
async function solicitud({ telefono = celular() } = {}) {
  const token = randomBytes(32).toString('hex'), email = 'tel-' + randomUUID() + '@ejemplo.invalid';
  const { rows: [s] } = await pool.query(`INSERT INTO solicitudes_registro_basico(email,token_hash,password_hash,nombre_propietario,nombre_negocio,telefono,expires_at)
    VALUES($1,$2,'QA_HASH_SIN_ACCESO','Propietario QA','Alta celular QA',$3,now()+INTERVAL '30 minutes') RETURNING id`, [email, hashTokenRegistro(token), telefono]);
  return { id: s.id, token, email, telefono };
}
const fila = async id => (await pool.query('SELECT * FROM solicitudes_registro_basico WHERE id=$1', [id])).rows[0];
const sinAviso = { notificarAlta: async () => ({ enviado: true }) };
async function pedir(s, ip = 'qa-' + randomUUID()) {
  const enviados = [];
  const r = await solicitarCodigoTelefono(s.token, { ip, enviar: async m => { enviados.push(m); } });
  return { r, codigo: enviados.at(-1)?.codigo, enviados };
}
const otro = c => String((Number(c) + 1) % 1e6).padStart(6, '0');

test('SIN sin código, o antes de pedirlo, no nace negocio ni usuario', async () => {
  const s = await solicitud();
  await assert.rejects(confirmarRegistroBasico(s.token, sinAviso), e => e.code === 'CODIGO_REQUERIDO' && e.status === 400);
  await assert.rejects(confirmarRegistroBasico(s.token, { ...sinAviso, codigo: '12345' }), e => e.code === 'CODIGO_REQUERIDO');
  await assert.rejects(confirmarRegistroBasico(s.token, { ...sinAviso, codigo: '123456' }), e => e.code === 'CODIGO_VENCIDO');
  assert.equal((await pool.query('SELECT 1 FROM usuarios WHERE email=$1', [s.email])).rowCount, 0);
  assert.equal((await fila(s.id)).used_at, null);
});

test('ENV el código va al celular guardado y la base solo tiene su HMAC', async () => {
  // Celular único por corrida: el tope por celular dura 15 minutos entre corridas.
  const c = celular();
  const s = await solicitud({ telefono: `(${c.slice(0, 2)}) ${c.slice(2, 6)}-${c.slice(6)}` });
  const { r, codigo, enviados } = await pedir(s);
  assert.equal(enviados.length, 1); assert.equal(enviados[0].telefono, c); assert.match(codigo, /^\d{6}$/);
  assert.deepEqual(r, { ok: true, terminacion: c.slice(-4), vigenciaMinutos: 5 });
  const f = await fila(s.id);
  assert.match(f.codigo_telefono_hash, /^[a-f0-9]{64}$/); assert(!f.codigo_telefono_hash.includes(codigo));
  assert.equal(f.codigo_telefono_envios, 1); assert.equal(f.codigo_telefono_intentos, 0);
  const vence = Date.parse(f.codigo_telefono_expira) - Date.now();
  assert(vence > 4 * 60e3 && vence <= 5 * 60e3 + 5e3, 'vence en cinco minutos');
});

test('MAL cinco intentos fallidos queman el código; uno nuevo reinicia los intentos', async () => {
  const s = await solicitud();
  const { codigo } = await pedir(s);
  for (let i = 1; i <= 4; i++) {
    await assert.rejects(confirmarRegistroBasico(s.token, { ...sinAviso, codigo: otro(codigo) }), e => e.code === 'CODIGO_INVALIDO');
    assert.equal((await fila(s.id)).codigo_telefono_intentos, i, 'el intento fallido se guarda');
  }
  await assert.rejects(confirmarRegistroBasico(s.token, { ...sinAviso, codigo: otro(codigo) }), e => e.code === 'CODIGO_INVALIDO' && /Pide uno nuevo/.test(e.message));
  assert.equal((await fila(s.id)).codigo_telefono_hash, null, 'al quinto se quema');
  await assert.rejects(confirmarRegistroBasico(s.token, { ...sinAviso, codigo }), e => e.code === 'CODIGO_VENCIDO', 'el correcto ya no sirve');
  const nuevo = await pedir(s);
  assert.equal((await fila(s.id)).codigo_telefono_intentos, 0);
  assert.equal((await confirmarRegistroBasico(s.token, { ...sinAviso, codigo: nuevo.codigo })).ok, true);
});

test('OK con el código correcto nace el negocio con el celular verificado', async () => {
  const c = celular();
  const s = await solicitud({ telefono: `+52 1 ${c.slice(0, 2)} ${c.slice(2, 6)} ${c.slice(6)}` });
  const avisos = [];
  const { codigo } = await pedir(s);
  const r = await confirmarRegistroBasico(s.token, { codigo: ' ' + codigo.slice(0, 3) + '-' + codigo.slice(3) + ' ', notificarAlta: async a => { avisos.push(a); } });
  assert.equal(r.ok, true);
  const f = await fila(s.id);
  assert(f.used_at); assert(f.telefono_verificado_at); assert.equal(f.codigo_telefono_hash, null);
  assert.equal(f.telefono, c);
  assert.equal((await pool.query("SELECT valor FROM configuracion WHERE negocio_id=$1 AND clave='telefono'", [f.negocio_id])).rows[0].valor, c);
  for (let i = 0; i < 50 && !avisos.length; i++) await new Promise(r => setTimeout(r, 20));
  assert.equal(avisos[0].telefono, c); assert.equal(avisos[0].telefonoVerificado, true);
  await assert.rejects(confirmarRegistroBasico(s.token, { ...sinAviso, codigo }), e => e.code === 'ENLACE_INVALIDO', 'un solo uso');
});

test('VEN un código vencido no sirve aunque sea el correcto', async () => {
  const s = await solicitud();
  const { codigo } = await pedir(s);
  await pool.query("UPDATE solicitudes_registro_basico SET codigo_telefono_expira=now()-INTERVAL '1 second' WHERE id=$1", [s.id]);
  await assert.rejects(confirmarRegistroBasico(s.token, { ...sinAviso, codigo }), e => e.code === 'CODIGO_VENCIDO');
  assert.equal((await fila(s.id)).used_at, null);
});

test('AJENO el código de una solicitud no abre otra con el mismo celular', async () => {
  const telefono = celular();
  const a = await solicitud({ telefono }), b = await solicitud({ telefono });
  const ca = (await pedir(a)).codigo;
  await pedir(b);
  // B recibe el HMAC exacto de A: si el HMAC no incluyera la solicitud, el
  // código de A abriría B.
  const fa = await fila(a.id);
  await pool.query('UPDATE solicitudes_registro_basico SET codigo_telefono_hash=$2, codigo_telefono_expira=$3 WHERE id=$1',
    [b.id, fa.codigo_telefono_hash, fa.codigo_telefono_expira]);
  await assert.rejects(confirmarRegistroBasico(b.token, { ...sinAviso, codigo: ca }), e => e.code === 'CODIGO_INVALIDO');
  assert.equal((await fila(b.id)).used_at, null);
  assert.equal((await confirmarRegistroBasico(a.token, { ...sinAviso, codigo: ca })).ok, true, 'en su solicitud sí abre');
});

test('TOPE tres códigos por solicitud y tres por celular entre solicitudes', async () => {
  const telefono = celular();
  const a = await solicitud({ telefono });
  for (let i = 0; i < 3; i++) await pedir(a);
  await assert.rejects(pedir(a), e => e.code === 'CODIGO_DEMASIADOS' && e.status === 429 && /Vuelve a registrarte/.test(e.message),
    'el cuarto de la misma solicitud lo frena el tope por solicitud');
  const b = await solicitud({ telefono });
  await assert.rejects(pedir(b), e => e.code === 'CODIGO_DEMASIADOS' && /quince minutos/.test(e.message), 'otra solicitud no reinicia el tope del celular');
  assert.equal((await fila(b.id)).codigo_telefono_hash, null);
  // Tope por IP: seis por ventana, con celulares distintos.
  const ip = 'qa-ip-' + randomUUID();
  for (let i = 0; i < 6; i++) await pedir(await solicitud(), ip);
  await assert.rejects(pedir(await solicitud(), ip), e => e.code === 'CODIGO_DEMASIADOS');
});

test('FALLA si el WhatsApp no sale, no queda un código vigente y se dice sin detalles', async () => {
  const s = await solicitud();
  let codigo;
  await assert.rejects(solicitarCodigoTelefono(s.token, { ip: 'qa-' + randomUUID(), enviar: async m => { codigo = m.codigo; throw Error('Meta respondió 400 (132001)'); } }),
    e => e.code === 'CODIGO_NO_ENVIADO' && e.status === 502 && !/132001/.test(e.message));
  assert.equal((await fila(s.id)).codigo_telefono_hash, null);
  await assert.rejects(confirmarRegistroBasico(s.token, { ...sinAviso, codigo }), e => e.code === 'CODIGO_VENCIDO');
});

test('VIEJA una solicitud sin celular, o con uno inválido, no puede pedir código ni terminar', async () => {
  // La columna no admite NULL: las solicitudes de antes sin celular traen ''.
  for (const telefono of ['', '123']) {
    const s = await solicitud({ telefono });
    await assert.rejects(pedir(s), e => e.code === 'TELEFONO_REQUERIDO' && e.status === 409);
    await assert.rejects(confirmarRegistroBasico(s.token, { ...sinAviso, codigo: '123456' }), e => e.code === 'TELEFONO_REQUERIDO');
  }
  await assert.rejects(solicitarCodigoTelefono('0'.repeat(64), { enviar: async () => {} }), e => e.code === 'ENLACE_INVALIDO');
  await assert.rejects(solicitarCodigoTelefono('no-es-token', { enviar: async () => {} }), e => e.code === 'ENLACE_INVALIDO');
});

test('CERRADA en producción sin el WhatsApp de Xabor no se registra nadie ni se pide código', async () => {
  const VARS = ['NODE_ENV', 'OTP_PROVEEDOR', 'XABOR_ALTA_WA_PHONE_ID', 'XABOR_ALTA_WA_TOKEN', 'XABOR_ALTA_WA_PLANTILLA'];
  const antes = Object.fromEntries(VARS.map(k => [k, process.env[k]]));
  const s = await solicitud();
  // Con el OTP_PROVEEDOR de la tienda puesto sigue cerrada: no es su canal.
  Object.assign(process.env, { NODE_ENV: 'production', OTP_PROVEEDOR: 'sms' }); for (const k of VARS.slice(2)) delete process.env[k];
  try {
    const email = 'cerrada-' + randomUUID() + '@ejemplo.invalid';
    await assert.rejects(solicitarRegistroBasico({ nombreNegocio: 'Fonda QA', nombrePropietario: 'Persona QA', email,
      password: 'UnaClaveSegura2026!', telefono: celular(), aceptaAvisoPrivacidad: true }, { enviarCorreo: async () => ({ enviado: true }) }),
      e => e.code === 'CODIGO_NO_DISPONIBLE' && e.status === 503);
    assert.equal((await pool.query('SELECT 1 FROM solicitudes_registro_basico WHERE email=$1', [email])).rowCount, 0);
    await assert.rejects(solicitarCodigoTelefono(s.token, { ip: 'qa-' + randomUUID() }), e => e.code === 'CODIGO_NO_DISPONIBLE' && e.status === 503);
    assert.equal((await fila(s.id)).codigo_telefono_envios, 0);
  } finally {
    for (const [k, v] of Object.entries(antes)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
});

test('DOS dos confirmaciones a la vez con el código correcto crean una sola alta', async () => {
  const s = await solicitud();
  const { codigo } = await pedir(s);
  const rs = await Promise.allSettled([1, 2].map(() => confirmarRegistroBasico(s.token, { ...sinAviso, codigo })));
  assert.equal(rs.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(rs.filter(r => r.status === 'rejected' && r.reason.code === 'ENLACE_INVALIDO').length, 1);
  assert.equal((await pool.query('SELECT 1 FROM usuarios WHERE email=$1', [s.email])).rowCount, 1);
});
