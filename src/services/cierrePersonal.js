import { pool } from './database.js';
import { horasDeSemana } from './horasService.js';
import { csvHoras, esLunes, sumarDias } from './horasChecador.js';
import { zonaPersonal, conZonaPersonal } from './contextoPersonal.js';
import { exigirId, exigirMotivo, exigirBase, fallar, transaccion } from './personalOperacionComun.js';

export async function cambiarCierre(nid,b,{actorId}={}) {
 exigirId(nid,'Negocio');exigirId(actorId,'Administrador');const clave=exigirId(b?.clave,'Operación');
 if(!esLunes(b.semana)||b.semana<'2000-01-01'||b.semana>'2100-12-31') fallar('La semana se indica con la fecha de su lunes','SEMANA_INVALIDA');
 if(!['cerrada','reabierta'].includes(b.accion)) fallar('Elige cerrar o reabrir la semana','ACCION_INVALIDA');
 const motivo=exigirMotivo(b.motivo,500),base=exigirBase(b.base);
 const hoy=new Intl.DateTimeFormat('en-CA',{timeZone:zonaPersonal()}).format(new Date());
 if(sumarDias(b.semana,6)>=hoy) fallar('La semana debe haber terminado para poder cerrarla','SEMANA_NO_TERMINADA');
 const reporte=await horasDeSemana(nid,{semana:b.semana});
 if(!reporte.empleados.length) fallar('Esta semana no tiene empleados para revisar','SEMANA_VACIA');
 if(b.huella!==reporte.cierre.huella) fallar('La semana cambió. Vuelve a revisarla antes de continuar.','SEMANA_CAMBIO',409);
 if(b.accion==='cerrada') {
  if(reporte.cierre.bloqueos.length) fallar('Resuelve los pendientes antes de cerrar la semana','CIERRE_CON_PENDIENTES',409,{bloqueos:reporte.cierre.bloqueos});
  if(reporte.cierre.sin_respuesta && b.aceptar_sin_respuesta!==true) fallar('Hay empleados sin respuesta. Confirma explícitamente que cerrarás con esas respuestas pendientes.','RESPUESTAS_PENDIENTES',409,{cantidad:reporte.cierre.sin_respuesta});
 }
 await transaccion(async q=>{
  await q.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`personal-cierre:${nid}:${b.semana}`]);
  const {rows:[repetida]}=await q.query('SELECT *,semana::text AS semana FROM xecador_cierres_personal WHERE negocio_id=$1 AND clave=$2',[nid,clave]);
  if(repetida) {
   if(repetida.semana!==b.semana || repetida.accion!==b.accion || repetida.huella!==b.huella || repetida.motivo!==motivo || repetida.creado_por!==actorId) fallar('Esta operación ya se usó con otros datos','OPERACION_CAMBIO',409);
   return;
  }
  const {rows:[ultima]}=await q.query('SELECT id,accion FROM xecador_cierres_personal WHERE negocio_id=$1 AND semana=$2 ORDER BY id DESC LIMIT 1',[nid,b.semana]);
  if((ultima?Number(ultima.id):null)!==base) fallar('Otra persona cambió el cierre. Vuelve a cargar la semana.','CIERRE_CAMBIO',409);
  if(b.accion==='reabierta' && (!ultima||ultima.accion==='reabierta')) fallar('La semana ya está abierta','SEMANA_ABIERTA',409);
  if(b.accion==='cerrada' && reporte.cierre.estado==='cerrada') fallar('La semana ya está cerrada','SEMANA_CERRADA',409);
  const resumen=b.accion==='cerrada'?{...reporte,cierre:{...reporte.cierre,estado:'cerrada',autor:null,motivo,fecha:new Date().toISOString(),sin_respuesta:reporte.cierre.sin_respuesta}}:null;
  await q.query(`INSERT INTO xecador_cierres_personal(negocio_id,clave,semana,accion,base,huella,resumen,motivo,creado_por)
   VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9)`,[nid,clave,b.semana,b.accion,base,b.huella,resumen?JSON.stringify(resumen):null,motivo,actorId]);
 });
 // Las checadas no se congelan. Una sincronización tardía o corrección cambia
 // la huella y hace visible "requiere revisión" en lugar de un cierre obsoleto.
 return {reporte:await horasDeSemana(nid,{semana:b.semana})};
}
export async function descargarCierre(nid,id) {
 exigirId(nid,'Negocio');
 if(!/^\d{1,15}$/.test(String(id))||Number(id)<1) fallar('Cierre no encontrado','CIERRE_NO_ENCONTRADO',404);
 const {rows:[r]}=await pool.query(`SELECT semana::text,resumen FROM xecador_cierres_personal WHERE negocio_id=$1 AND id=$2 AND accion='cerrada'`,[nid,id]);
 if(!r) fallar('Cierre no encontrado','CIERRE_NO_ENCONTRADO',404);
 return {nombre:`semana-aprobada_${r.semana}_${id}.csv`,contenido:'\ufeff'+conZonaPersonal(r.resumen.timezone,()=>csvHoras(r.resumen))};
}
