import { pool } from './database.js';
import { leerPase } from './checadorService.js';
import { horasDeSemana } from './horasService.js';
import { reporteRegistro } from './exportacionService.js';
import { PersonalError } from './personalService.js';
import { zonaPersonal } from './contextoPersonal.js';
import { esLunes, sumarDias } from './horasChecador.js';

const error = (mensaje,codigo,http=400) => { throw new PersonalError(mensaje,codigo,http); };
export async function semanaParaEmpleado(dispositivo, datos = {}) {
 const empleadoId = leerPase(dispositivo, datos.pase);
 const hoy = new Intl.DateTimeFormat('en-CA',{timeZone:zonaPersonal()}).format(new Date());
 const dia = new Date(`${hoy}T12:00:00Z`).getUTCDay() || 7;
 const lunes = datos.semana || sumarDias(hoy, 1-dia-7);
 if (!esLunes(lunes) || lunes<'2000-01-01' || sumarDias(lunes,6)>=hoy) error('Elige una semana que ya terminó','SEMANA_NO_TERMINADA');
 const horas = await horasDeSemana(dispositivo.negocio_id,{semana:lunes});
 const empleado = horas.empleados.find(e=>e.id===empleadoId);
 if (!empleado) error('No tienes registros en esa semana','SEMANA_SIN_REGISTROS',404);
 const registro = await reporteRegistro(dispositivo.negocio_id,{desde:lunes,hasta:sumarDias(lunes,6),empleadoId});
 const correcciones = (registro.empleados[0]?.eventos || []).filter(e=>e.correcciones.length || e.fuente==='agregada');
 return {semana:horas.semana,timezone:horas.timezone,empleado,correcciones};
}
export async function responderSemana(dispositivo, datos = {}) {
 if (!['aceptada','en_desacuerdo'].includes(datos.decision)) error('Indica si estás de acuerdo','RESPUESTA_INVALIDA');
 const comentario = typeof datos.comentario === 'string' ? datos.comentario.trim() : '';
 if (comentario.length>500 || comentario.includes('\0')) error('El comentario admite hasta 500 caracteres','COMENTARIO_INVALIDO');
 if (datos.decision==='en_desacuerdo' && !comentario) error('Cuéntanos qué hay que corregir','COMENTARIO_REQUERIDO');
 const r = await semanaParaEmpleado(dispositivo,datos);
 if (r.empleado.huella!==datos.huella) error('La semana cambió. Revísala de nuevo antes de responder.','SEMANA_CAMBIO',409);
 if (datos.decision==='aceptada' && (r.empleado.totales.pendientes || r.empleado.totales.incompletos || r.empleado.avisos.some(a=>['sin_jornada','asistencia_en_ausencia'].includes(a)))) {
   error('El administrador debe resolver los pendientes antes de que aceptes la semana.','SEMANA_PENDIENTE',409);
 }
 const {rows:[respuesta]} = await pool.query(`INSERT INTO xecador_aceptaciones
 (negocio_id,empleado_id,dispositivo_id,semana,huella,decision,comentario)
 VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING decision,comentario,created_at`,
 [dispositivo.negocio_id,r.empleado.id,dispositivo.id,r.semana.lunes,r.empleado.huella,datos.decision,comentario]);
 return {respuesta};
}
