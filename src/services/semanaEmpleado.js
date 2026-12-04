import { pool } from './database.js';
import { leerPase } from './checadorService.js';
import { horasDeSemana } from './horasService.js';
import { reporteRegistro } from './exportacionService.js';
import { PersonalError } from './personalService.js';
import { zonaPersonal } from './contextoPersonal.js';
import { esLunes, sumarDias } from './horasChecador.js';

const error = (mensaje,codigo,http=400) => { throw new PersonalError(mensaje,codigo,http); };
export const hoyDelNegocio = () => new Intl.DateTimeFormat('en-CA',{timeZone:zonaPersonal()}).format(new Date());
/** La semana (lunes a domingo) de un empleado, como la ve él: en la tablet o por enlace. */
export async function semanaDeEmpleado(negocioId, empleadoId, datos = {}) {
 const hoy = hoyDelNegocio();
 const dia = new Date(`${hoy}T12:00:00Z`).getUTCDay() || 7;
 const lunes = datos.semana || sumarDias(hoy, 1-dia-7);
 if (!esLunes(lunes) || lunes<'2000-01-01' || sumarDias(lunes,6)>=hoy) error('Elige una semana que ya terminó','SEMANA_NO_TERMINADA');
 const horas = await horasDeSemana(negocioId,{semana:lunes});
 const empleado = horas.empleados.find(e=>e.id===empleadoId);
 if (!empleado) error('No tienes registros en esa semana','SEMANA_SIN_REGISTROS',404);
 const registro = await reporteRegistro(negocioId,{desde:lunes,hasta:sumarDias(lunes,6),empleadoId});
 const correcciones = (registro.empleados[0]?.eventos || []).filter(e=>e.correcciones.length || e.fuente==='agregada');
 return {semana:horas.semana,timezone:horas.timezone,empleado,correcciones};
}
export async function semanaParaEmpleado(dispositivo, datos = {}) {
 return semanaDeEmpleado(dispositivo.negocio_id, leerPase(dispositivo, datos.pase), datos);
}
function validarRespuesta(datos) {
 if (!['aceptada','en_desacuerdo'].includes(datos.decision)) error('Indica si estás de acuerdo','RESPUESTA_INVALIDA');
 const comentario = typeof datos.comentario === 'string' ? datos.comentario.trim() : '';
 if (comentario.length>500 || comentario.includes('\0')) error('El comentario admite hasta 500 caracteres','COMENTARIO_INVALIDO');
 if (datos.decision==='en_desacuerdo' && !comentario) error('Cuéntanos qué hay que corregir','COMENTARIO_REQUERIDO');
 return comentario;
}
// La respuesta se guarda con la huella de lo que vio el empleado; si la semana
// cambió entre que la vio y respondió, 409 y la vuelve a ver.
async function guardarRespuesta(negocioId, empleadoId, origen, datos, comentario) {
 const r = await semanaDeEmpleado(negocioId, empleadoId, datos);
 if (r.empleado.huella!==datos.huella) error('La semana cambió. Revísala de nuevo antes de responder.','SEMANA_CAMBIO',409);
 if (datos.decision==='aceptada' && (r.empleado.totales.pendientes || r.empleado.totales.incompletos || r.empleado.avisos.some(a=>['sin_jornada','asistencia_en_ausencia'].includes(a)))) {
   error('El administrador debe resolver los pendientes antes de que aceptes la semana.','SEMANA_PENDIENTE',409);
 }
 const valores = [negocioId,r.empleado.id,r.semana.lunes,r.empleado.huella,datos.decision,comentario];
 const {rows:[respuesta]} = origen.enlaceId
  ? await pool.query(`INSERT INTO xecador_aceptaciones
     (negocio_id,empleado_id,semana,huella,decision,comentario,enlace_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING decision,comentario,created_at`, [...valores, origen.enlaceId])
  : await pool.query(`INSERT INTO xecador_aceptaciones
     (negocio_id,empleado_id,semana,huella,decision,comentario,dispositivo_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING decision,comentario,created_at`, [...valores, origen.dispositivoId]);
 return {respuesta};
}
export async function responderSemana(dispositivo, datos = {}) {
 const comentario = validarRespuesta(datos);
 const empleadoId = leerPase(dispositivo, datos.pase);
 return guardarRespuesta(dispositivo.negocio_id, empleadoId, {dispositivoId:dispositivo.id}, datos, comentario);
}
/** Lo mismo que en la tablet, desde un enlace (semanaEnlace.js ya verificó el enlace y el PIN). */
export async function responderSemanaPorEnlace(enlace, datos = {}) {
 const comentario = validarRespuesta(datos);
 return guardarRespuesta(enlace.negocio_id, enlace.empleado_id, {enlaceId:enlace.id}, {...datos, semana:enlace.semana}, comentario);
}
