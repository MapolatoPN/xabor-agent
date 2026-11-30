import { pool } from './database.js';
import { zonaPersonal } from './contextoPersonal.js';
import { jornadaDelDia, descansoObligatorio, sumarDias } from './horasChecador.js';
import { periodosLaborales, empleadoEnFecha } from './periodosLaborales.js';
import { turnosCalendario, consultasCalendario } from './calendarioPersonalDatos.js';
import { exigirId, exigirFecha, exigirMotivo, exigirBase, fallar, transaccion } from './personalOperacionComun.js';
import { politicaVacaciones,proximoAniversario } from './vacacionesPersonalDatos.js';

export const CATEGORIAS_AUSENCIA=['permiso','vacaciones','incapacidad'];
const seleccionar=`SELECT a.id,a.empleado_id,e.numero_empleado AS numero,e.nombre AS empleado,a.categoria,
 a.desde::text,a.hasta::text,a.motivo,a.clave,a.creado_por,a.dispositivo_id,a.aprobacion_inmediata,a.created_at,
 COALESCE(d.accion,'pendiente') AS estado,d.id AS version,d.motivo AS nota,d.created_at AS resuelta_at,u.nombre AS resuelta_por,
 COALESCE((SELECT json_agg(to_char(fecha,'YYYY-MM-DD') ORDER BY fecha) FROM unnest(d.dias) fecha),'[]') AS dias
 FROM xecador_ausencias a JOIN xecador_empleados e ON e.id=a.empleado_id AND e.negocio_id=a.negocio_id
 LEFT JOIN LATERAL (SELECT * FROM xecador_ausencia_decisiones d WHERE d.negocio_id=a.negocio_id AND d.solicitud_id=a.id ORDER BY d.id DESC LIMIT 1) d ON true
 LEFT JOIN usuarios u ON u.id=d.creado_por`;
const publico=r=>({...r,version:r.version===null?null:Number(r.version),cantidad_dias:r.dias.length});

export async function obtenerAusencia(nid,id) {
 exigirId(nid,'Negocio');exigirId(id,'Solicitud');
 const {rows:[r]}=await pool.query(seleccionar+' WHERE a.negocio_id=$1 AND a.id=$2',[nid,id]);
 if(!r) fallar('Solicitud no encontrada','SOLICITUD_NO_ENCONTRADA',404);
 return {solicitud:publico(r)};
}

export async function ausenciasDelPeriodo(q,nid,desde,hasta) {
 const {rows}=await q.query(seleccionar+` WHERE a.negocio_id=$1 AND a.desde<=$3::date AND a.hasta>=$2::date AND COALESCE(d.accion,'pendiente') IN ('pendiente','aprobada') ORDER BY a.desde,a.id`,[nid,desde,hasta]);
 return rows.map(publico);
}
export async function ausenciasAprobadas(q,nid,desde,hasta) {
 const {rows}=await q.query(seleccionar+` WHERE a.negocio_id=$1 AND a.desde<=$3::date AND a.hasta>=$2::date AND d.accion='aprobada' ORDER BY a.desde,a.id`,[nid,desde,hasta]);
 return rows.map(publico);
}
export async function listarAusencias(nid,{empleadoId=null,estado='todas',antes=null}={}) {
 exigirId(nid,'Negocio'); if(empleadoId) exigirId(empleadoId,'Empleado');
 if(!['todas','pendiente','aprobada','rechazada','cancelada'].includes(estado)) fallar('Elige un estado válido','ESTADO_INVALIDO');
 const cursor=antes?exigirId(antes,'Página'):null;
 const {rows}=await pool.query(seleccionar+` WHERE a.negocio_id=$1 AND ($2::uuid IS NULL OR a.empleado_id=$2)
 AND ($3='todas' OR COALESCE(d.accion,'pendiente')=$3)
 AND ($4::uuid IS NULL OR (a.created_at,a.id)<(SELECT created_at,id FROM xecador_ausencias WHERE negocio_id=$1 AND id=$4))
 ORDER BY a.created_at DESC,a.id DESC LIMIT 101`,[nid,empleadoId,estado,cursor]);
 const hayMas=rows.length>100;
 return {solicitudes:rows.slice(0,100).map(publico),siguiente:hayMas?rows[99].id:null};
}
async function cargarEmpleado(q,nid,eid,{bloquear=false}={}) {
 const {rows:[e]}=await q.query(`SELECT id,estatus,to_char(fecha_ingreso,'YYYY-MM-DD') AS fecha_ingreso,
 to_char(baja_fecha,'YYYY-MM-DD') AS baja_fecha FROM xecador_empleados WHERE negocio_id=$1 AND id=$2${bloquear?' FOR UPDATE':''}`,[nid,eid]);
 if(!e) fallar('Empleado no encontrado','EMPLEADO_NO_ENCONTRADO',404);
 return e;
}
async function diasElegibles(q,nid,e,desde,hasta) {
 const [{rows:jornadas},{rows:eventos},calendario]=await consultasCalendario(q,[
  ()=>q.query(`SELECT j.id,j.tipo,to_char(j.vigente_desde,'YYYY-MM-DD') AS vigente_desde,
   COALESCE(json_agg(json_build_object('dia',d.dia,'entrada',to_char(d.entrada,'HH24:MI'),'salida',to_char(d.salida,'HH24:MI')) ORDER BY d.dia)
   FILTER(WHERE d.dia IS NOT NULL),'[]') AS dias FROM xecador_jornadas j LEFT JOIN xecador_jornada_dias d ON d.jornada_id=j.id
   WHERE j.negocio_id=$1 AND j.empleado_id=$2 AND j.vigente_desde<=$3::date GROUP BY j.id ORDER BY j.vigente_desde,j.id`,[nid,e.id,hasta]),
  ()=>q.query(`SELECT tipo,cambios,to_char(created_at AT TIME ZONE $3,'YYYY-MM-DD') AS fecha
   FROM xecador_empleado_eventos WHERE negocio_id=$1 AND empleado_id=$2 AND tipo IN ('baja','reactivacion') ORDER BY id`,[nid,e.id,zonaPersonal()]),
  ()=>turnosCalendario(q,nid,desde,hasta,[e.id])
 ]);
 const periodos=periodosLaborales(e,eventos),dias=[];
 for(let fecha=desde;fecha<=hasta;fecha=sumarDias(fecha,1)) {
  if(empleadoEnFecha(fecha,periodos) && jornadaDelDia(jornadas,fecha,calendario).dia && !descansoObligatorio(fecha)) dias.push(fecha);
 }
 if(!dias.length) fallar('El periodo no tiene días de trabajo. Revisa las fechas y la jornada del empleado.','SIN_DIAS_LABORALES');
 return dias;
}
export async function saldoVacaciones(nid,empleadoId,anio,q=pool) {
 exigirId(nid,'Negocio');const eid=exigirId(empleadoId,'Empleado');
 const year=Number(anio);if(!Number.isInteger(year)||year<2000||year>2100) fallar('Elige un año válido','ANIO_INVALIDO');
 await cargarEmpleado(q,nid,eid);
 const [{rows:[creditos]},{rows:[uso]},{rows:movimientos}]=await consultasCalendario(q,[
  ()=>q.query('SELECT COALESCE(sum(dias),0)::int AS dias FROM xecador_vacaciones_movimientos WHERE negocio_id=$1 AND empleado_id=$2 AND anio=$3',[nid,eid,year]),
  ()=>q.query(`SELECT count(*)::int AS dias FROM xecador_ausencias a
   JOIN LATERAL(SELECT accion,dias FROM xecador_ausencia_decisiones WHERE negocio_id=a.negocio_id AND solicitud_id=a.id ORDER BY id DESC LIMIT 1) d ON d.accion='aprobada'
   CROSS JOIN LATERAL unnest(d.dias) fecha WHERE a.negocio_id=$1 AND a.empleado_id=$2 AND a.categoria='vacaciones' AND extract(year FROM fecha)=$3`,[nid,eid,year]),
  ()=>q.query(`SELECT m.id,m.dias,m.motivo,m.created_at,u.nombre AS autor FROM xecador_vacaciones_movimientos m JOIN usuarios u ON u.id=m.creado_por
   WHERE m.negocio_id=$1 AND m.empleado_id=$2 AND m.anio=$3 ORDER BY m.id DESC LIMIT 30`,[nid,eid,year])
 ]);
 const politica=await politicaVacaciones(q,nid,eid),hoy=new Intl.DateTimeFormat('en-CA',{timeZone:zonaPersonal()}).format(new Date());
 return {empleado_id:eid,anio:year,asignados:creditos.dias,reservados:uso.dias,disponibles:creditos.dias-uso.dias,movimientos,
  automatica:politica?{id:politica.id,activa:politica.activa,primer_anio:politica.primer_anio,proximo:proximoAniversario(politica,hoy)}:null};
}
export async function moverVacaciones(nid,b,{actorId}={}) {
 exigirId(nid,'Negocio');exigirId(actorId,'Administrador');const eid=exigirId(b?.empleado_id,'Empleado'),clave=exigirId(b.clave,'Operación');
 const motivo=exigirMotivo(b.motivo),anio=Number(b.anio),dias=b.dias;
 if(!Number.isInteger(anio)||anio<2000||anio>2100) fallar('Elige un año válido','ANIO_INVALIDO');
 if(!Number.isInteger(dias)||dias===0||Math.abs(dias)>366) fallar('Escribe de 1 a 366 días para agregar o descontar','DIAS_INVALIDOS');
 return transaccion(async q=>{
  await cargarEmpleado(q,nid,eid,{bloquear:true});
  const {rows:[anterior]}=await q.query('SELECT * FROM xecador_vacaciones_movimientos WHERE negocio_id=$1 AND clave=$2',[nid,clave]);
  if(anterior) {
   if(anterior.empleado_id!==eid||anterior.anio!==anio||anterior.dias!==dias||anterior.motivo!==motivo||anterior.creado_por!==actorId) fallar('Esta operación ya se usó con otros datos','OPERACION_CAMBIO',409);
   return {repetida:true,saldo:await saldoVacaciones(nid,eid,anio,q)};
  }
  const saldo=await saldoVacaciones(nid,eid,anio,q);
  if(dias>0&&saldo.automatica?.activa&&anio>=saldo.automatica.primer_anio&&b.confirmar_automatico!==true)fallar('Este empleado tiene asignación automática. Confirma que estos días son adicionales y que no duplican su aniversario.','AJUSTE_AUTOMATICO_SIN_REVISAR',409);
  if(saldo.disponibles+dias<0) fallar('El ajuste dejaría menos días que los ya aprobados. Cancela primero las vacaciones que no se tomarán.','SALDO_INSUFICIENTE',409);
  await q.query('INSERT INTO xecador_vacaciones_movimientos(negocio_id,empleado_id,clave,anio,dias,motivo,creado_por) VALUES($1,$2,$3,$4,$5,$6,$7)',[nid,eid,clave,anio,dias,motivo,actorId]);
  if(dias>0&&saldo.automatica?.activa&&anio>=saldo.automatica.primer_anio)await q.query(`INSERT INTO xecador_vacaciones_automaticas(negocio_id,empleado_id,politica_id,tipo,fecha,anio_destino,dias,abono)
   VALUES($1,$2,$3,'adicional',$4,$5,$6,$7)`,[nid,eid,saldo.automatica.id,new Intl.DateTimeFormat('en-CA',{timeZone:zonaPersonal()}).format(new Date()),anio,dias,clave]);
  return {repetida:false,saldo:await saldoVacaciones(nid,eid,anio,q)};
 });
}
async function decidir(q,nid,a,accion,motivo,{actorId=null,dispositivoId=null,empleadoId=null},base) {
 const {rows:[ultima]}=await q.query('SELECT id,accion FROM xecador_ausencia_decisiones WHERE negocio_id=$1 AND solicitud_id=$2 ORDER BY id DESC LIMIT 1',[nid,a.id]);
 if((ultima?Number(ultima.id):null)!==base) fallar('La solicitud cambió. Vuelve a cargarla.','SOLICITUD_CAMBIO',409);
 const estado=ultima?.accion || 'pendiente';
 if(dispositivoId && (a.empleado_id!==empleadoId || accion!=='cancelada' || estado!=='pendiente')) fallar('Solo puedes cancelar tu propia solicitud pendiente','SIN_PERMISO',403);
 if((accion==='aprobada'||accion==='rechazada')&&estado!=='pendiente'||accion==='cancelada'&&!['pendiente','aprobada'].includes(estado)) fallar('Esa solicitud ya está resuelta','SOLICITUD_RESUELTA',409);
 let dias=[];
 if(accion==='aprobada') {
  const e=await cargarEmpleado(q,nid,a.empleado_id);
  dias=await diasElegibles(q,nid,e,a.desde,a.hasta);
  const existentes=await ausenciasAprobadas(q,nid,a.desde,a.hasta);
  if(existentes.some(x=>x.empleado_id===a.empleado_id && x.dias.some(d=>dias.includes(d)))) fallar('Ya hay una ausencia aprobada en esos días','PERIODO_OCUPADO',409);
  if(a.categoria==='vacaciones') for(const anio of new Set(dias.map(d=>Number(d.slice(0,4))))) {
   const saldo=await saldoVacaciones(nid,a.empleado_id,anio,q),pedidos=dias.filter(d=>d.startsWith(String(anio))).length;
   if(pedidos>saldo.disponibles) fallar(`En ${anio} hay ${saldo.disponibles} días disponibles y el periodo necesita ${pedidos}. Captura los días disponibles antes de aprobar.`,'SALDO_INSUFICIENTE',409,{anio,disponibles:saldo.disponibles,solicitados:pedidos});
  }
 }
 await q.query(`INSERT INTO xecador_ausencia_decisiones(negocio_id,solicitud_id,accion,base,dias,motivo,creado_por,dispositivo_id)
 VALUES($1,$2,$3,$4,$5::date[],$6,$7,$8)`,[nid,a.id,accion,base,dias,motivo,actorId,dispositivoId]);
 const {rows:[actual]}=await q.query(seleccionar+' WHERE a.negocio_id=$1 AND a.id=$2',[nid,a.id]);
 return publico(actual);
}
export async function crearAusencia(nid,b,{actorId=null,dispositivoId=null,empleadoId=null}={}) {
 exigirId(nid,'Negocio');if(actorId) exigirId(actorId,'Administrador');if(dispositivoId) exigirId(dispositivoId,'Tablet');
 if(!!actorId===!!dispositivoId) fallar('No se pudo identificar al solicitante','AUTOR_REQUERIDO',401);
 const eid=exigirId(dispositivoId?empleadoId:b?.empleado_id,'Empleado'),clave=exigirId(b?.clave,'Operación');
 const desde=exigirFecha(b.desde),hasta=exigirFecha(b.hasta),motivo=exigirMotivo(b.motivo);
 if(hasta<desde || Date.parse(hasta)-Date.parse(desde)>365*86400000) fallar('El periodo puede cubrir hasta 366 días y debe terminar después de iniciar','PERIODO_INVALIDO');
 if(!CATEGORIAS_AUSENCIA.includes(b.categoria)) fallar('Elige permiso, vacaciones o incapacidad','CATEGORIA_INVALIDA');
 const aprobar=!!actorId && b.aprobar===true;
 return transaccion(async q=>{
  const e=await cargarEmpleado(q,nid,eid,{bloquear:true});
  const {rows:[previa]}=await q.query(seleccionar+' WHERE a.negocio_id=$1 AND a.clave=$2',[nid,clave]);
  if(previa) {
   if(previa.empleado_id!==eid || previa.desde!==desde || previa.hasta!==hasta || previa.motivo!==motivo || previa.categoria!==b.categoria || previa.aprobacion_inmediata!==aprobar || previa.creado_por!==actorId || previa.dispositivo_id!==dispositivoId) fallar('Esta operación ya se usó con otros datos','OPERACION_CAMBIO',409);
   return {solicitud:publico(previa),repetida:true};
  }
  await diasElegibles(q,nid,e,desde,hasta);
  const {rows:[a]}=await q.query(`INSERT INTO xecador_ausencias(negocio_id,empleado_id,clave,categoria,desde,hasta,motivo,creado_por,dispositivo_id,aprobacion_inmediata)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id,empleado_id,desde::text,hasta::text,categoria`,[nid,eid,clave,b.categoria,desde,hasta,motivo,actorId,dispositivoId,aprobar]);
  if(aprobar) return {solicitud:await decidir(q,nid,a,'aprobada',motivo,{actorId},null),repetida:false};
  const {rows:[actual]}=await q.query(seleccionar+' WHERE a.negocio_id=$1 AND a.id=$2',[nid,a.id]);
  return {solicitud:publico(actual),repetida:false};
 });
}
export async function resolverAusencia(nid,id,b,{actorId=null,dispositivoId=null,empleadoId=null}={}) {
 exigirId(nid,'Negocio');exigirId(id,'Solicitud');
 if(!!actorId===!!dispositivoId) fallar('No se pudo identificar al responsable','AUTOR_REQUERIDO',401);
 if(actorId) exigirId(actorId,'Administrador');if(dispositivoId) exigirId(dispositivoId,'Tablet');
 if(!['aprobada','rechazada','cancelada'].includes(b?.accion)) fallar('Elige una acción válida','ACCION_INVALIDA');
 const motivo=exigirMotivo(b.motivo),base=exigirBase(b.base);
 return transaccion(async q=>{
  const {rows:[a]}=await q.query('SELECT id,empleado_id,desde::text,hasta::text,categoria FROM xecador_ausencias WHERE negocio_id=$1 AND id=$2',[nid,id]);
  if(!a || dispositivoId && a.empleado_id!==empleadoId) fallar('Solicitud no encontrada','SOLICITUD_NO_ENCONTRADA',404);
  await cargarEmpleado(q,nid,a.empleado_id,{bloquear:true});
  return {solicitud:await decidir(q,nid,a,b.accion,motivo,{actorId,dispositivoId,empleadoId},base)};
 });
}
