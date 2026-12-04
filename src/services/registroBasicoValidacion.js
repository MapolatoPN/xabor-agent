// Reglas puras de alta pública, sin BD ni proveedor de correo.
// Separadas para ejecutarse con node --test sin secretos ni servicios.
export class ErrorRegistroBasico extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.name = 'ErrorRegistroBasico';
    this.code = code;
    this.status = status;
  }
}
const EMAIL_RE = /^[^\s@]{1,100}@[^\s@]{1,190}\.[^\s@]{2,}$/;
export const registroBasicoPorInvitacion = (env=process.env) =>
  env.XABOR_ALTA_BASICO_MODO!=='publico' && (env.XABOR_ALTA_BASICO_MODO!==undefined || env.XABOR_ALTA_BASICO_EMAIL_PERMITIDO!==undefined);
// El piloto puede habilitar una sola invitación sin abrir el alta a todos.
export function correoRegistroBasicoPermitido(email,env=process.env){
  if(env.XABOR_ALTA_BASICO_MODO==='publico')return typeof email==='string'&&EMAIL_RE.test(email.trim());
  if(env.XABOR_ALTA_BASICO_MODO!==undefined&&env.XABOR_ALTA_BASICO_MODO!=='invitacion')return false;
  const autorizado=env.XABOR_ALTA_BASICO_EMAIL_PERMITIDO;
  if(autorizado===undefined)return env.XABOR_ALTA_BASICO_MODO===undefined;
  return typeof autorizado==='string'&&EMAIL_RE.test(autorizado.trim())&&typeof email==='string'&&
    email.trim().toLowerCase()===autorizado.trim().toLowerCase();
}
const texto = (valor, max) => typeof valor === 'string' ? valor.trim().slice(0, max + 1) : '';
// Celular mexicano a 10 dígitos. Se acepta escrito con espacios, guiones o
// paréntesis y con +52 / 52 / 521 delante; se guarda solo los 10 dígitos,
// que es a donde se manda el código. Cualquier otra cosa: null.
export function celularRegistro(valor) {
  if (typeof valor !== 'string' || valor.length > 25 || /[^\d\s()+.-]/.test(valor)) return null;
  let d = valor.replace(/\D/g, '');
  if (d.length === 13 && d.startsWith('521')) d = d.slice(3);
  else if (d.length === 12 && d.startsWith('52')) d = d.slice(2);
  return /^[1-9]\d{9}$/.test(d) ? d : null;
}
export function validarRegistroBasico(body = {}) {
  const nombreNegocio = texto(body.nombreNegocio, 100);
  const nombrePropietario = texto(body.nombrePropietario, 100);
  const email = texto(body.email, 320).toLowerCase();
  const ciudad = texto(body.ciudad || '', 100);
  const telefono = celularRegistro(body.telefono);
  const password = body.password;
  if (nombreNegocio.length < 2 || nombreNegocio.length > 100 ||
      nombrePropietario.length < 2 || nombrePropietario.length > 100) {
    throw new ErrorRegistroBasico('DATOS_INVALIDOS', 'Escribe el nombre del negocio y del propietario (2 a 100 caracteres)');
  }
  if (email.length > 320 || !EMAIL_RE.test(email)) {
    throw new ErrorRegistroBasico('EMAIL_INVALIDO', 'Escribe un correo válido');
  }
  if (!telefono) {
    throw new ErrorRegistroBasico('CONTACTO_INVALIDO', 'Escribe tu celular a 10 dígitos: ahí te enviaremos un código');
  }
  if (ciudad.length > 100) {
    throw new ErrorRegistroBasico('CONTACTO_INVALIDO', 'Revisa los datos de contacto');
  }
  if (typeof password !== 'string' || password.length < 10 || password.length > 128) {
    throw new ErrorRegistroBasico('PASSWORD_INVALIDA', 'La contraseña debe tener de 10 a 128 caracteres');
  }
  if (password.toLowerCase() === email) {
    throw new ErrorRegistroBasico('PASSWORD_INVALIDA', 'Usa una contraseña distinta a tu correo');
  }
  if (body.aceptaAvisoPrivacidad !== true) {
    throw new ErrorRegistroBasico('PRIVACIDAD_REQUERIDA', 'Debes aceptar el aviso de privacidad');
  }
  return { nombreNegocio, nombrePropietario, email, telefono, ciudad, password };
}
