// Alta pública verificable de negocios de alimentos. Aislada del alta de
// Superadmin: no utiliza privilegios de plataforma ni crea invitaciones.
// Deshabilitada por defecto en HTTP (ver registroBasicoRutas.js).
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pool, listarModulosDisponibles } from './database.js';
import { hashPassword } from './password.js';
import { enviarCorreoVerificacionBasico, correoVerificacionBasicoDisponible, enviarNotificacionAltaBasico } from './email.js';
import { ErrorRegistroBasico, validarRegistroBasico,correoRegistroBasicoPermitido,celularRegistro } from './registroBasicoValidacion.js';
import { MODULOS_PLAN_BASICO } from './planBasico.js';
import { ofertaAutoservicio, altaPlanHabilitada } from './planesAutoservicio.js';
import { whatsappAltaDisponible, enviarCodigoAltaWhatsapp } from './codigoAltaWhatsapp.js';
import { permitirCodigoTelefono } from './limitesRegistroBasico.js';
export { ErrorRegistroBasico, validarRegistroBasico } from './registroBasicoValidacion.js';

export const MODULOS_BASICO = MODULOS_PLAN_BASICO;
const DURACION_TOKEN_MIN = 30;
const PRIVACIDAD_SHA256=createHash('sha256').update(readFileSync(new URL('../../public/landing/aviso-privacidad.html',import.meta.url))).digest('hex');

export const hashTokenRegistro = token => createHash('sha256').update(token).digest('hex');

// ─── Celular verificado con un código por WhatsApp ─────────────────────────
// El negocio no se crea hasta que el celular de la solicitud confirma un
// código. El número es el que se escribió en el registro: el navegador no
// puede cambiarlo al pedir el código. En la base va solo el HMAC del código.
const CODIGO_VIGENCIA_MIN = 5;      // lo que dice la plantilla («Vence en 5 minutos»)
const CODIGO_LARGO = 6;
const CODIGO_MAX_INTENTOS = 5;      // fallidos por código; después se quema
const CODIGO_MAX_ENVIOS = 3;        // por solicitud; otro requiere registrarse otra vez

// El código sale por el WhatsApp de Xabor (codigoAltaWhatsapp.js). Fuera de
// producción y sin ese número, por el registro del servidor (desarrollo). En
// producción sin número de Xabor el alta queda cerrada. No depende de
// OTP_PROVEEDOR: ese es el canal del código de la tienda.
export function canalCodigoTelefono() {
  if (whatsappAltaDisponible()) return 'whatsapp';
  return process.env.NODE_ENV === 'production' ? null : 'dev';
}
export const codigoTelefonoDisponible = () => canalCodigoTelefono() !== null;

export const hashCodigoTelefono = (solicitudId, telefono, codigo) =>
  createHmac('sha256', process.env.SESSION_SECRET || 'registro-local-sin-envio')
    .update(`alta|${solicitudId}|${telefono}|${codigo}`).digest('hex');
const iguales = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length &&
  timingSafeEqual(Buffer.from(a), Buffer.from(b));
const enlaceInvalido = () => new ErrorRegistroBasico('ENLACE_INVALIDO', 'El enlace no es válido o ya venció', 410);
const sinTelefono = () => new ErrorRegistroBasico('TELEFONO_REQUERIDO',
  'Esta solicitud no tiene un celular válido. Vuelve a registrarte con tu celular a 10 dígitos.', 409);

async function enviarCodigoRegistro({ telefono, codigo }) {
  const canal = canalCodigoTelefono();
  if (canal === 'whatsapp') return enviarCodigoAltaWhatsapp({ telefono, codigo });
  if (canal === 'dev') {
    console.log(`[registro-basico dev] código ${codigo} para el celular …${telefono.slice(-4)}`);
    return { canal: 'dev' };
  }
  throw new ErrorRegistroBasico('CODIGO_NO_DISPONIBLE', 'La verificación del celular no está disponible por el momento. Intenta más tarde.', 503);
}

// Paso 2 del alta: quien tiene el enlace del correo pide el código, que llega
// por WhatsApp al celular de la solicitud. `enviar` solo lo inyectan pruebas y
// scripts internos; por HTTP siempre sale por el canal configurado.
export async function solicitarCodigoTelefono(token, { enviar, ip = '', exigirHabilitado = false } = {}) {
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) throw enlaceInvalido();
  if (!enviar && !codigoTelefonoDisponible()) {
    throw new ErrorRegistroBasico('CODIGO_NO_DISPONIBLE', 'La verificación del celular no está disponible por el momento. Intenta más tarde.', 503);
  }
  const client = await pool.connect();
  let solicitudId, telefono, codigo, hash;
  try {
    await client.query('BEGIN');
    const { rows: [solicitud] } = await client.query(
      'SELECT * FROM solicitudes_registro_basico WHERE token_hash = $1 FOR UPDATE', [hashTokenRegistro(token)]);
    if (!solicitud || solicitud.used_at || Date.parse(solicitud.expires_at) <= Date.now() || !correoRegistroBasicoPermitido(solicitud.email)) {
      throw enlaceInvalido();
    }
    if (exigirHabilitado && !altaPlanHabilitada(ofertaAutoservicio(solicitud.plan_solicitado).plan)) {
      throw new ErrorRegistroBasico('REGISTRO_NO_DISPONIBLE', 'El registro de este plan está temporalmente cerrado.', 503);
    }
    telefono = celularRegistro(solicitud.telefono || '');
    if (!telefono) throw sinTelefono();
    if ((solicitud.codigo_telefono_envios || 0) >= CODIGO_MAX_ENVIOS) {
      throw new ErrorRegistroBasico('CODIGO_DEMASIADOS', 'Ya te enviamos varios códigos. Vuelve a registrarte para pedir otro.', 429);
    }
    if (!(await permitirCodigoTelefono({ telefono, ip: String(ip || 'sin-ip') }))) {
      throw new ErrorRegistroBasico('CODIGO_DEMASIADOS', 'Ya enviamos varios códigos a ese celular. Espera quince minutos.', 429);
    }
    solicitudId = solicitud.id;
    codigo = String(randomInt(0, 10 ** CODIGO_LARGO)).padStart(CODIGO_LARGO, '0');
    hash = hashCodigoTelefono(solicitudId, telefono, codigo);
    // Pedir otro código revoca el anterior y reinicia sus intentos.
    await client.query(
      `UPDATE solicitudes_registro_basico SET codigo_telefono_hash = $2,
         codigo_telefono_expira = NOW() + ($3::int * INTERVAL '1 minute'),
         codigo_telefono_intentos = 0, codigo_telefono_envios = codigo_telefono_envios + 1
       WHERE id = $1`, [solicitudId, hash, CODIGO_VIGENCIA_MIN]);
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally { client.release(); }
  try {
    await (enviar || enviarCodigoRegistro)({ telefono, codigo });
  } catch (e) {
    // Un código que no salió no puede quedar vigente; se retira solo el nuestro.
    await pool.query(
      `UPDATE solicitudes_registro_basico SET codigo_telefono_hash = NULL, codigo_telefono_expira = NULL
        WHERE id = $1 AND codigo_telefono_hash = $2`, [solicitudId, hash]).catch(() => {});
    if (e instanceof ErrorRegistroBasico) throw e;
    console.error('[registro-basico] No se pudo enviar el código por WhatsApp:', e?.message || 'desconocido');
    throw new ErrorRegistroBasico('CODIGO_NO_ENVIADO', 'No pudimos enviarte el código. Intenta de nuevo en un momento.', 502);
  }
  // Ni el código ni el número completo vuelven al navegador.
  return { ok: true, terminacion: telefono.slice(-4), vigenciaMinutos: CODIGO_VIGENCIA_MIN };
}

function slugBasico(nombre) {
  const base = nombre.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 38) || 'alimentos';
  return `${base}-${randomBytes(6).toString('hex')}`;
}

const respuestaSolicitud = () => ({
  ok: true,
  mensaje: 'Si el correo puede registrarse, recibirás un enlace para verificarlo.',
});

// El primer paso NO crea un negocio ni una cuenta con acceso.
// El correo es el único canal para demostrar control del buzón.
export async function solicitarRegistroBasico(body, { enviarCorreo = enviarCorreoVerificacionBasico } = {}) {
  const datos = validarRegistroBasico(body);
  let oferta;
  try { oferta = ofertaAutoservicio(body.plan); }
  catch { throw new ErrorRegistroBasico('PLAN_INVALIDO','Elige Básico o Pro.'); }
  if(!correoRegistroBasicoPermitido(datos.email))return respuestaSolicitud();
  // Sin canal para el código del celular no se podría terminar el alta: mejor
  // no mandar el enlace del correo.
  if (!codigoTelefonoDisponible()) {
    throw new ErrorRegistroBasico('CODIGO_NO_DISPONIBLE', 'El registro está temporalmente fuera de servicio', 503);
  }
  if (!correoVerificacionBasicoDisponible()) {
    throw new ErrorRegistroBasico('CORREO_NO_DISPONIBLE', 'El registro está temporalmente fuera de servicio', 503);
  }
  const passwordHash = hashPassword(datos.password);
  const token = randomBytes(32).toString('hex');
  const tokenHash = hashTokenRegistro(token);
  // No vinculamos silenciosamente cuentas existentes a otra empresa.
  const existente = await pool.query('SELECT 1 FROM usuarios WHERE lower(email) = $1', [datos.email]);
  if (existente.rows.length) return respuestaSolicitud();
  const guardada = await pool.query(
    `INSERT INTO solicitudes_registro_basico
       (email, token_hash, password_hash, nombre_propietario, nombre_negocio, telefono, ciudad, expires_at,privacidad_aceptada_at,privacidad_sha256,plan_solicitado,dias_prueba,mensualidad_solicitada)
     VALUES ($1,$2,$3,$4,$5,$6,$7,NOW() + INTERVAL '30 minutes',NOW(),$8,$9,$10,$11)
     ON CONFLICT (email) DO UPDATE SET
       token_hash = EXCLUDED.token_hash, password_hash = EXCLUDED.password_hash,
       nombre_propietario = EXCLUDED.nombre_propietario, nombre_negocio = EXCLUDED.nombre_negocio,
       telefono = EXCLUDED.telefono, ciudad = EXCLUDED.ciudad,
       expires_at = EXCLUDED.expires_at, created_at = NOW(), used_at = NULL, negocio_id = NULL,
       privacidad_aceptada_at=NOW(),privacidad_sha256=EXCLUDED.privacidad_sha256,
       plan_solicitado=EXCLUDED.plan_solicitado,dias_prueba=EXCLUDED.dias_prueba,mensualidad_solicitada=EXCLUDED.mensualidad_solicitada,
       codigo_telefono_hash=NULL,codigo_telefono_expira=NULL,codigo_telefono_intentos=0,codigo_telefono_envios=0,telefono_verificado_at=NULL
     WHERE solicitudes_registro_basico.used_at IS NULL AND solicitudes_registro_basico.negocio_id IS NULL
     RETURNING id`,
    [datos.email, tokenHash, passwordHash, datos.nombrePropietario, datos.nombreNegocio, datos.telefono, datos.ciudad,PRIVACIDAD_SHA256,oferta.plan,oferta.diasPrueba,oferta.montoMensual]);
  // El SELECT anterior puede haber ocurrido antes de una confirmación
  // concurrente. La condición del UPSERT vuelve a comprobar la fila bloqueada
  // e impide retirar su vínculo comercial o reabrir una prueba ya consumida.
  if(!guardada.rowCount)return respuestaSolicitud();
  const publicUrl = (process.env.PUBLIC_URL || 'https://xabor.mx').replace(/\/$/, '');
  // No se devuelve el token en respuesta ni se imprime en logs.
  const resultado = await enviarCorreo({
    to: datos.email, nombre: datos.nombrePropietario, negocioNombre: datos.nombreNegocio,
    enlace: `${publicUrl}/activar-basico?token=${token}`, minutos: DURACION_TOKEN_MIN, plan:oferta.plan,
  });
  if (!resultado?.enviado) {
    // Si el correo no salió, revocar solo NUESTRO token; nunca uno más reciente.
    await pool.query('DELETE FROM solicitudes_registro_basico WHERE email = $1 AND token_hash = $2 AND used_at IS NULL',
      [datos.email, tokenHash]);
    throw new ErrorRegistroBasico('CORREO_NO_ENVIADO', 'No pudimos enviar el enlace. Intenta más tarde.', 503);
  }
  return respuestaSolicitud();
}

// La confirmación valida un token de un solo uso, con bloqueo de fila.
// Todas las inserciones de negocio/usuario/módulos se ejecutan en una
// misma transacción: no hay negocio huérfano si algo falla.
export async function confirmarRegistroBasico(token, { codigo, notificarAlta = enviarNotificacionAltaBasico, exigirHabilitado=false } = {}) {
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) {
    throw enlaceInvalido();
  }
  // El código del WhatsApp es obligatorio: no hay forma de crear el negocio sin él.
  const cod = (typeof codigo === 'string' || typeof codigo === 'number') ? String(codigo).replace(/\D/g, '') : '';
  if (cod.length !== CODIGO_LARGO) {
    throw new ErrorRegistroBasico('CODIGO_REQUERIDO', 'Escribe el código de 6 dígitos que te enviamos por WhatsApp.', 400);
  }
  const client = await pool.connect();
  let cerrada = false;
  try {
    await client.query('BEGIN');
    const { rows: [solicitud] } = await client.query(
      `SELECT * FROM solicitudes_registro_basico
        WHERE token_hash = $1 FOR UPDATE`, [hashTokenRegistro(token)]);
    if (!solicitud || solicitud.used_at || Date.parse(solicitud.expires_at) <= Date.now()||!correoRegistroBasicoPermitido(solicitud.email)) {
      throw enlaceInvalido();
    }
    const telefono = celularRegistro(solicitud.telefono || '');
    if (!telefono) throw sinTelefono();
    if (!solicitud.codigo_telefono_hash || !solicitud.codigo_telefono_expira ||
        Date.parse(solicitud.codigo_telefono_expira) <= Date.now()) {
      throw new ErrorRegistroBasico('CODIGO_VENCIDO', 'El código venció o ya no es válido. Pide uno nuevo.', 400);
    }
    if (!iguales(solicitud.codigo_telefono_hash, hashCodigoTelefono(solicitud.id, telefono, cod))) {
      // El intento fallido se guarda aunque el alta no siga; al quinto se quema.
      const intentos = (solicitud.codigo_telefono_intentos || 0) + 1;
      await client.query(
        `UPDATE solicitudes_registro_basico SET codigo_telefono_intentos = $2::int,
           codigo_telefono_hash = CASE WHEN $2::int >= $3::int THEN NULL ELSE codigo_telefono_hash END
         WHERE id = $1`, [solicitud.id, intentos, CODIGO_MAX_INTENTOS]);
      await client.query('COMMIT'); cerrada = true;
      throw new ErrorRegistroBasico('CODIGO_INVALIDO', intentos >= CODIGO_MAX_INTENTOS
        ? 'Código incorrecto. Pide uno nuevo.' : 'Código incorrecto. Revisa el WhatsApp e inténtalo de nuevo.', 400);
    }
    const { rows: usuarios } = await client.query('SELECT 1 FROM usuarios WHERE lower(email) = $1', [solicitud.email]);
    if (usuarios.length) {
      throw new ErrorRegistroBasico('CUENTA_EXISTENTE', 'Este correo ya tiene una cuenta. Inicia sesión.', 409);
    }
    const oferta = ofertaAutoservicio(solicitud.plan_solicitado);
    if(exigirHabilitado&&!altaPlanHabilitada(oferta.plan))throw new ErrorRegistroBasico('REGISTRO_NO_DISPONIBLE','El registro de este plan está temporalmente cerrado.',503);
    const { rows: [negocio] } = await client.query(
      `INSERT INTO negocios (nombre, slug, activo, estado, plan, checklist)
       VALUES ($1,$2,TRUE,'activo','prueba',$3::jsonb)
       RETURNING id,nombre,slug`,
      [solicitud.nombre_negocio, slugBasico(solicitud.nombre_negocio),
       JSON.stringify({negocio_creado:true,administrador_creado:true,sucursal_creada:true,
         datos_generales_completos:false,menu_cargado:false,usuarios_creados:false,
         terminal_creada:false,impresion_probada:false,whatsapp_configurado:false,
         rappi_configurado:false,pedido_prueba:false,listo_para_operar:false})]);
    await client.query('INSERT INTO sucursales (negocio_id, nombre) VALUES ($1,$2)',
      [negocio.id, 'Sucursal principal']);
    const { rows: [usuario] } = await client.query(
      `INSERT INTO usuarios (negocio_id,nombre,email,password_hash)
       VALUES ($1,$2,$3,$4) RETURNING id`,
      [negocio.id, solicitud.nombre_propietario, solicitud.email, solicitud.password_hash]);
    await client.query(
      `INSERT INTO usuario_negocios (usuario_id,negocio_id,rol,activo) VALUES ($1,$2,'admin',TRUE)`,
      [usuario.id, negocio.id]);
    for (const [clave, valor] of [
      ['nombre', negocio.nombre], ['nombre_corto', negocio.nombre.slice(0,20)],
      ['ciudad', solicitud.ciudad], ['telefono', telefono],
    ]) {
      await client.query('INSERT INTO configuracion (negocio_id,clave,valor) VALUES ($1,$2,$3)',
        [negocio.id, clave, valor]);
    }
    const disponibles = listarModulosDisponibles().map(m => m.clave);
    for (const modulo of oferta.modulos) {
      if (!disponibles.includes(modulo)) {
        throw new ErrorRegistroBasico('MODULO_INVALIDO', 'No se pudo preparar el negocio', 503);
      }
    }
    for (const modulo of disponibles) {
      await client.query('INSERT INTO negocio_modulos (negocio_id,modulo,estado) VALUES ($1,$2,$3)',
        [negocio.id, modulo, oferta.modulos.includes(modulo) ?
          (modulo==='repartidores'?'pendiente_configuracion':'activo') : 'no_configurado']);
    }
    for (const [tipo, habilitado, orden] of [
      ['efectivo',true,0], ['terminal',true,1], ['enlace_pago',false,2], ['transferencia',false,3],
    ]) {
      await client.query(
        'INSERT INTO metodos_pago (negocio_id,tipo,habilitado,orden) VALUES ($1,$2,$3,$4)',
        [negocio.id,tipo,habilitado,orden]);
    }
    // Precio fijado al contratar: cambiar la configuración no altera clientes existentes.
    await client.query(
      `INSERT INTO negocio_plan_comercial
       (negocio_id,plan,mensualidad,costo_instalacion,instalacion_pagada,fecha_inicio,proxima_fecha_pago,estado,notas)
       VALUES ($1,$2,$3,0,TRUE,CURRENT_DATE,CURRENT_DATE + ($4::int * INTERVAL '1 day'),$5,
         'Alta autoservicio verificada. Acceso sujeto a facturación SaaS.')`,
      [negocio.id, oferta.plan, solicitud.mensualidad_solicitada ?? oferta.montoMensual,
        solicitud.dias_prueba, solicitud.dias_prueba>0?'prueba':'vencido']);
    await client.query(
      `UPDATE solicitudes_registro_basico SET used_at = NOW(), negocio_id = $2,
        password_hash = '[consumido]', telefono = $3, telefono_verificado_at = NOW(),
        codigo_telefono_hash = NULL, codigo_telefono_expira = NULL WHERE id = $1`, [solicitud.id, negocio.id, telefono]);
    await client.query('COMMIT'); cerrada = true;
    // Solo después del COMMIT y una vez por token consumido. Un fallo del
    // proveedor no revierte ni oculta un alta ya completada.
    void Promise.resolve().then(()=>notificarAlta({solicitudId:solicitud.id,
      negocio:negocio.nombre,propietario:solicitud.nombre_propietario,email:solicitud.email,
      ciudad:solicitud.ciudad,telefono,telefonoVerificado:true,plan:oferta.plan,diasPrueba:solicitud.dias_prueba}))
      .catch(()=>console.error('[registro-basico] No se pudo enviar el aviso del alta al administrador'));
    return { ok:true, negocio:{ nombre:negocio.nombre, slug:negocio.slug }, login:'/login?redirect=%2Fempezar' };
  } catch (e) {
    if (!cerrada) await client.query('ROLLBACK').catch(() => {});
    if (e.code === '23505') {
      throw new ErrorRegistroBasico('REGISTRO_CONFLICTO', 'No se pudo completar el registro. Solicita un enlace nuevo.', 409);
    }
    throw e;
  } finally { client.release(); }
}
