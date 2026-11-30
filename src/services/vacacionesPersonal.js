import { randomUUID,createHash } from 'node:crypto';
import { pool } from './database.js';
import { saldoVacaciones } from './ausenciasPersonal.js';
import { exigirId,exigirFecha,exigirMotivo,exigirBase,fallar,transaccion } from './personalOperacionComun.js';
import { zonaPersonal,conZonaPersonal } from './contextoPersonal.js';
import { periodosLaborales,empleadoEnFecha } from './periodosLaborales.js';
import { politicaVacaciones,proximoAniversario,aniversario,diasPorAntiguedad,automatizacionVacacionesHabilitada } from './vacacionesPersonalDatos.js';
const hoy=()=>new Intl.DateTimeFormat('en-CA',{timeZone:zonaPersonal()}).format(new Date());
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
async function empleado(q,nid,eid,bloquear=false){
 const {rows:[e]}=await q.query(`SELECT id,estatus,fecha_ingreso::text,baja_fecha::text FROM xecador_empleados WHERE negocio_id=$1 AND id=$2 ${bloquear?'FOR UPDATE':''}`,[nid,eid]);
 if(!e)fallar('Empleado no encontrado','EMPLEADO_NO_ENCONTRADO',404);return e;
}
async function historia(q,nid,eid){return (await q.query(`SELECT id,tipo,cambios,created_at,to_char(created_at AT TIME ZONE $3,'YYYY-MM-DD') AS fecha
 FROM xecador_empleado_eventos WHERE negocio_id=$1 AND empleado_id=$2 AND tipo IN ('baja','reactivacion') ORDER BY id`,[nid,eid,zonaPersonal()])).rows;}
const necesitaRevision=(e,p,h)=>e.estatus!=='activo'?'El empleado está de baja':h.some(ev=>ev.tipo==='reactivacion'&&BigInt(ev.id)>BigInt(p.reingreso_base))?'Revisa la antigüedad después del reingreso':null;
export async function leerPoliticaVacaciones(nid,eid){
 exigirId(nid);exigirId(eid);const e=await empleado(pool,nid,eid),p=await politicaVacaciones(pool,nid,eid),h=await historia(pool,nid,eid);
 const {rows:eventos}=await pool.query(`SELECT tipo,fecha::text,anio_origen,anio_destino,dias,created_at FROM xecador_vacaciones_automaticas WHERE negocio_id=$1 AND empleado_id=$2 ORDER BY id DESC LIMIT 30`,[nid,eid]);
 return {politica:p,fecha_ingreso:e.fecha_ingreso,hoy:hoy(),habilitada:automatizacionVacacionesHabilitada(),proximo:proximoAniversario(p,hoy()),requiere_revision:p?necesitaRevision(e,p,h):null,eventos};
}
export async function guardarPoliticaVacaciones(nid,b,{actorId}={}){
 exigirId(nid);exigirId(actorId);const eid=exigirId(b?.empleado_id),clave=exigirId(b.clave),base=exigirBase(b.base),antiguedad=exigirFecha(b.antiguedad_desde),motivo=exigirMotivo(b.motivo),primer=Number(b.primer_anio);
 if(typeof b.activa!=='boolean'||typeof b.trasladar!=='boolean')fallar('Elige si se automatizan y trasladan los días','POLITICA_INVALIDA');
 if(antiguedad>hoy()||!Number.isInteger(primer)||primer<2000||primer>2100)fallar('Revisa la antigüedad y el primer año de asignación','POLITICA_INVALIDA');
 const bisiesto=b.bisiesto||null;
 if(bisiesto!==null&&!['feb28','mar1'].includes(bisiesto)||antiguedad.endsWith('02-29')&&!bisiesto)fallar('Elige cómo revisar el aniversario del 29 de febrero en años sin ese día','BISIESTO_REQUERIDO');
 if(b.activa&&b.confirmar!==true)fallar('Confirma la antigüedad, el saldo inicial y el régimen de trabajo continuo','REVISION_REQUERIDA');
 const firma=hash({actorId,eid,base,antiguedad,primer,bisiesto,activa:b.activa,trasladar:b.trasladar,motivo});
 return transaccion(async q=>{
  const e=await empleado(q,nid,eid,true),p=await politicaVacaciones(q,nid,eid);
  const {rows:[repetida]}=await q.query('SELECT id,firma FROM xecador_vacaciones_politicas WHERE negocio_id=$1 AND clave=$2',[nid,clave]);
  if(repetida){if(repetida.firma!==firma)fallar('Esta operación ya se usó con otros datos','OPERACION_CAMBIO',409);return {id:Number(repetida.id),repetida:true};}
  if((p?.id||null)!==base)fallar('La política cambió. Vuelve a cargarla.','POLITICA_CAMBIO',409);
  if(b.activa&&e.estatus!=='activo')fallar('Reactiva al empleado antes de automatizar sus vacaciones','EMPLEADO_DE_BAJA',409);
  const fecha=aniversario(antiguedad,primer,bisiesto);
  const cambiaInicio=!p||p.antiguedad_desde!==antiguedad||p.primer_anio!==primer||p.bisiesto!==bisiesto;
  if(b.activa&&cambiaInicio&&(!fecha||fecha<hoy()||primer-Number(antiguedad.slice(0,4))<1))fallar('El primer aniversario automático debe estar pendiente y cumplir al menos un año de servicio','ANIVERSARIO_PASADO');
  if(b.activa){
   const {rows}=await q.query(`SELECT DISTINCT m.anio FROM xecador_vacaciones_movimientos m WHERE m.negocio_id=$1 AND m.empleado_id=$2 AND m.anio>=GREATEST($3::integer,$4::integer) AND m.dias>0
   AND NOT EXISTS(SELECT 1 FROM xecador_vacaciones_automaticas a WHERE a.negocio_id=m.negocio_id AND a.abono=m.clave) ORDER BY m.anio`,[nid,eid,primer,Number(hoy().slice(0,4))]);
   if(rows.length)fallar(`Ya hay días asignados manualmente en ${rows.map(x=>x.anio).join(', ')}. Revisa esos saldos o elige un primer año posterior para evitar duplicarlos.`,'SALDO_INICIAL_PENDIENTE',409);
  }
  const {rows:[reingreso]}=await q.query("SELECT COALESCE(max(id),0) AS id FROM xecador_empleado_eventos WHERE negocio_id=$1 AND empleado_id=$2 AND tipo='reactivacion'",[nid,eid]);
  const {rows:[r]}=await q.query(`INSERT INTO xecador_vacaciones_politicas(negocio_id,empleado_id,clave,firma,base,activa,desde,antiguedad_desde,primer_anio,bisiesto,trasladar,motivo,creado_por,reingreso_base)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`,[nid,eid,clave,firma,base,b.activa,hoy(),antiguedad,primer,bisiesto,b.trasladar,motivo,actorId,reingreso.id]);
  return {id:Number(r.id),repetida:false};
 });
}
async function movimiento(q,nid,eid,p,anio,dias,motivo){
 const clave=randomUUID();await q.query(`INSERT INTO xecador_vacaciones_movimientos(negocio_id,empleado_id,clave,anio,dias,motivo,creado_por) VALUES($1,$2,$3,$4,$5,$6,$7)`,[nid,eid,clave,anio,dias,motivo,p.creado_por]);return clave;
}
// `fecha` es un reloj interno para pruebas y recuperación; la API nunca lo acepta.
export async function reconciliarVacaciones(nid,eid,{fecha=hoy()}={}){
 exigirId(nid);exigirId(eid);exigirFecha(fecha);
 if(!automatizacionVacacionesHabilitada())fallar('Las asignaciones automáticas están en pausa. Puedes consultar los saldos.','VACACIONES_EN_PAUSA',503);
 return transaccion(async q=>{
  const {rows:[disponible]}=await q.query("SELECT 1 FROM negocios n JOIN negocio_modulos m ON m.negocio_id=n.id WHERE n.id=$1 AND n.activo AND m.modulo='personal' AND m.estado IN ('activo','configurado')",[nid]);
  if(!disponible)return {creados:0};
  const e=await empleado(q,nid,eid,true),p=await politicaVacaciones(q,nid,eid),h=await historia(q,nid,eid);
  if(!p?.activa||necesitaRevision(e,p,h)||p.desde>fecha)return {creados:0,requiere_revision:p?necesitaRevision(e,p,h):null};
  const {rows:politicas}=await q.query('SELECT *,desde::text,antiguedad_desde::text FROM xecador_vacaciones_politicas WHERE negocio_id=$1 AND empleado_id=$2 ORDER BY id',[nid,eid]);
  const periodos=periodosLaborales(e,h),anioActual=Number(fecha.slice(0,4));let creados=0;
  for(const politica of politicas){
   if(!politica.activa)continue;
   for(let anio=politica.primer_anio;anio<=anioActual;anio++){
    const dia=aniversario(politica.antiguedad_desde,anio,politica.bisiesto),anos=anio-Number(politica.antiguedad_desde.slice(0,4));
    if(!dia||dia>fecha||dia<politica.desde||anos<1||!empleadoEnFecha(dia,periodos))continue;
    if(politicas.filter(x=>x.desde<=dia).at(-1)?.id!==politica.id)continue;
    const {rows:[hecho]}=await q.query("SELECT id FROM xecador_vacaciones_automaticas WHERE negocio_id=$1 AND empleado_id=$2 AND anio_destino=$3 AND tipo='aniversario'",[nid,eid,anio]);if(hecho)continue;
    const {rows:[manual]}=await q.query(`SELECT 1 FROM xecador_vacaciones_movimientos m WHERE m.negocio_id=$1 AND m.empleado_id=$2 AND m.anio=$3 AND m.dias>0
     AND NOT EXISTS(SELECT 1 FROM xecador_vacaciones_automaticas a WHERE a.negocio_id=m.negocio_id AND a.abono=m.clave) LIMIT 1`,[nid,eid,anio]);
    if(manual)continue; // No sumar una segunda asignación sobre un saldo manual.
    const dias=diasPorAntiguedad(anos),abono=await movimiento(q,nid,eid,politica,anio,dias,`Asignación automática: aniversario ${anos}, política ${politica.id}`);
    await q.query(`INSERT INTO xecador_vacaciones_automaticas(negocio_id,empleado_id,politica_id,tipo,fecha,anio_destino,dias,abono)
     VALUES($1,$2,$3,'aniversario',$4,$5,$6,$7)`,[nid,eid,politica.id,dia,anio,dias,abono]);creados++;
   }
  }
  if(p.trasladar&&anioActual>=p.primer_anio){
   const {rows:anios}=await q.query('SELECT DISTINCT anio FROM xecador_vacaciones_movimientos WHERE negocio_id=$1 AND empleado_id=$2 AND anio<$3 ORDER BY anio',[nid,eid,anioActual]);
   for(const {anio} of anios){
    let disponibles=(await saldoVacaciones(nid,eid,anio,q)).disponibles;
    while(disponibles>0){
     const dias=Math.min(disponibles,366),cargo=await movimiento(q,nid,eid,p,anio,-dias,`Traslado automático al ${anioActual}, política ${p.id}`),abono=await movimiento(q,nid,eid,p,anioActual,dias,`Saldo trasladado de ${anio}, política ${p.id}`);
     await q.query(`INSERT INTO xecador_vacaciones_automaticas(negocio_id,empleado_id,politica_id,tipo,fecha,anio_origen,anio_destino,dias,abono,cargo)
      VALUES($1,$2,$3,'traspaso',$4,$5,$6,$7,$8,$9)`,[nid,eid,p.id,fecha,anio,anioActual,dias,abono,cargo]);disponibles-=dias;creados++;
    }
   }
  }
  return {creados};
 });
}
let iniciado=false,ejecutando=false;
export async function ejecutarVacacionesAutomaticas(){
  if(ejecutando||!automatizacionVacacionesHabilitada())return {procesados:0,errores:0};ejecutando=true;let procesados=0,errores=0;
  try{
   const {rows}=await pool.query(`SELECT DISTINCT p.negocio_id,p.empleado_id,COALESCE(c.valor,'America/Matamoros') AS zona
    FROM xecador_vacaciones_politicas p JOIN negocios n ON n.id=p.negocio_id AND n.activo
    JOIN negocio_modulos m ON m.negocio_id=p.negocio_id AND m.modulo='personal' AND m.estado IN ('activo','configurado')
    LEFT JOIN configuracion c ON c.negocio_id=p.negocio_id AND c.clave='timezone'`);
   for(const r of rows){try{await conZonaPersonal(r.zona,()=>reconciliarVacaciones(r.negocio_id,r.empleado_id));procesados++;}catch(e){errores++;console.error('[Personal vacaciones] No se completó una asignación:',e.codigo||e.code||'error');}}
  }catch(e){errores++;console.error('[Personal vacaciones] No se completó el ciclo:',e.code||'error');}finally{ejecutando=false;}
  return {procesados,errores};
}
export function iniciarVacacionesAutomaticas(){
 if(iniciado)return;iniciado=true;
 setTimeout(ejecutarVacacionesAutomaticas,60000).unref();setInterval(ejecutarVacacionesAutomaticas,15*60000).unref();
}
