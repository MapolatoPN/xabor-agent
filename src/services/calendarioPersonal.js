import { pool } from './database.js';
import { zonaPersonal } from './contextoPersonal.js';
import { huellaSemana } from './aceptacionPersonal.js';
import { exigirId, exigirFecha, exigirBase, exigirMotivo, fallar, transaccion } from './personalOperacionComun.js';
import { jornadaDelDia, esLunes, sumarDias, msLocal, descansoObligatorio } from './horasChecador.js';
import { periodosLaborales, empleadoEnFecha } from './periodosLaborales.js';
import { jornadasCalendario, turnosCalendario, crucesCalendario, consultasCalendario } from './calendarioPersonalDatos.js';
import { ausenciasDelPeriodo } from './ausenciasPersonal.js';
import { celdaCsv, local } from './exportacionFormato.js';
import { tipoDelTurno, avisoTurnoLargo } from '../../panel/personal-jornada-tipo.js';
import { sqlNombreSucursal } from './nombreSucursal.js';

const claveDia=(eid,fecha)=>`${eid}:${fecha}`;
function semanaValida(v){exigirFecha(v);if(!esLunes(v)||sumarDias(v,6)>'2100-12-31')fallar('Elige el lunes de la semana','SEMANA_INVALIDA');return v;}
async function contexto(q,nid,desde,hasta,ids=null){
 const {rows:[reloj]}=await q.query("SELECT clock_timestamp() AS ahora,to_char(clock_timestamp() AT TIME ZONE $1,'YYYY-MM-DD') AS hoy",[zonaPersonal()]);
 const {rows:empleados}=await q.query(`SELECT e.id,e.numero_empleado AS numero,e.nombre,e.estatus,e.fecha_ingreso::text,e.baja_fecha::text,${sqlNombreSucursal('s')} AS sucursal
  FROM xecador_empleados e LEFT JOIN sucursales s ON s.id=e.sucursal_id AND s.negocio_id=e.negocio_id
  WHERE e.negocio_id=$1 AND ($2::uuid[] IS NULL OR e.id=ANY($2)) ORDER BY e.numero_empleado`,[nid,ids]);
 const eids=empleados.map(e=>e.id);
 const [jornadas,planes,ausencias,{rows:historia},{rows:actividad}]=await consultasCalendario(q,[
  ()=>jornadasCalendario(q,nid,eids,sumarDias(hasta,1)),()=>turnosCalendario(q,nid,sumarDias(desde,-1),sumarDias(hasta,1),eids),
  ()=>ausenciasDelPeriodo(q,nid,desde,hasta),
  ()=>q.query(`SELECT empleado_id,tipo,cambios,to_char(created_at AT TIME ZONE $3,'YYYY-MM-DD') AS fecha
   FROM xecador_empleado_eventos WHERE negocio_id=$1 AND empleado_id=ANY($2) AND tipo IN ('baja','reactivacion') ORDER BY id`,[nid,eids,zonaPersonal()]),
  ()=>q.query(`SELECT empleado_id,to_char(hora_oficial AT TIME ZONE $4,'YYYY-MM-DD') AS fecha FROM xecador_checadas
   WHERE negocio_id=$1 AND empleado_id=ANY($2) AND tipo='entrada' AND hora_oficial>=($3::date::timestamp AT TIME ZONE $4)
   AND hora_oficial<(($5::date+1)::timestamp AT TIME ZONE $4)
   UNION SELECT empleado_id,to_char(hora AT TIME ZONE $4,'YYYY-MM-DD') FROM xecador_correcciones
   WHERE negocio_id=$1 AND empleado_id=ANY($2) AND tipo='entrada' AND hora>=($3::date::timestamp AT TIME ZONE $4)
   AND hora<(($5::date+1)::timestamp AT TIME ZONE $4)`,[nid,eids,desde,zonaPersonal(),hasta])
 ]);
 return {ahora:new Date(reloj.ahora).getTime(),hoy:reloj.hoy,empleados,jornadas,planes,ausencias,
  actividad:new Set(actividad.map(a=>claveDia(a.empleado_id,a.fecha))),
  periodos:new Map(empleados.map(e=>[e.id,periodosLaborales(e,historia.filter(h=>h.empleado_id===e.id))]))};
}
function diaCalendario(c,e,fecha){
 const jornadas=c.jornadas.filter(j=>j.empleado_id===e.id),planes=c.planes.filter(p=>p.empleado_id===e.id);
 const habitual=jornadaDelDia(jornadas,fecha),actual=jornadaDelDia(jornadas,fecha,planes),ultimo=planes.find(p=>p.fecha===fecha);
 const empleado=empleadoEnFecha(fecha,c.periodos.get(e.id));
 const solicitudes=c.ausencias.filter(a=>a.empleado_id===e.id&&a.desde<=fecha&&a.hasta>=fecha);
 const ausencia=solicitudes.find(a=>a.estado==='aprobada');
 let bloqueo=null;
 if(process.env.XABOR_CALENDARIO_ESCRITURA==='false')bloqueo='La planeación está temporalmente disponible solo para consulta';
 else if(fecha<c.hoy)bloqueo='Día anterior: el historial no se reprograma';
 else if(fecha>sumarDias(c.hoy,366))bloqueo='Puedes planear hasta un año por adelantado';
 else if(e.estatus!=='activo'||!empleado)bloqueo='Fuera del periodo activo del empleado';
 else if(ausencia)bloqueo='Hay una ausencia aprobada. Ajústala primero en Ausencias';
 else if(fecha===c.hoy&&c.actividad.has(claveDia(e.id,fecha)))bloqueo='El empleado ya registró entrada este día';
 else if(fecha===c.hoy&&actual.dia&&msLocal(fecha,actual.dia.entrada)<=c.ahora)bloqueo='La jornada de hoy ya empezó';
 return {fecha,base:ultimo?.id || null,
  huella:huellaSemana({empleado_id:e.id,fecha,base:ultimo?.id || null,habitual:habitual.jornada?.id || null,empleado,estatus:e.estatus,ausencia:ausencia?{id:ausencia.id,version:ausencia.version}:null}),
  estado:!empleado?'no_laboraba':actual.dia?'turno':actual.jornada?'descanso':'sin_jornada',
  tipo:actual.dia?actual.jornada.tipo:null,entrada:actual.dia?.entrada || null,salida:actual.dia?.salida || null,
  origen:ultimo&&ultimo.accion!=='habitual'?'calendario':'habitual',motivo:ultimo?.motivo || null,autor:ultimo?.autor || null,cambiado_at:ultimo?.created_at || null,
  // Lo que diría el horario base ese día, sin cambios por fecha (Fase 3: base en gris, cambio en naranja).
  horario_base:{estado:!empleado?'no_laboraba':habitual.dia?'turno':habitual.jornada?'descanso':'sin_jornada',entrada:habitual.dia?.entrada || null,salida:habitual.dia?.salida || null},
  festivo:descansoObligatorio(fecha),editable:!bloqueo,bloqueo,
  ausencia:ausencia?{id:ausencia.id,categoria:ausencia.categoria}:null,solicitud_pendiente:solicitudes.some(a=>a.estado==='pendiente')};
}
export async function calendarioDeSemana(nid,{semana}={},q=pool){
 exigirId(nid,'Negocio');const lunes=semanaValida(semana),domingo=sumarDias(lunes,6),c=await contexto(q,nid,lunes,domingo);
 return {semana:{lunes,domingo},hoy:c.hoy,timezone:zonaPersonal(),solo_lectura:process.env.XABOR_CALENDARIO_ESCRITURA==='false',empleados:c.empleados.map(e=>({...e,
  dias:Array.from({length:7},(_,i)=>diaCalendario(c,e,sumarDias(lunes,i)))})).filter(e=>e.dias.some(d=>d.estado!=='no_laboraba'))};
}
function cambioValido(v){
 const empleado_id=exigirId(v?.empleado_id,'Empleado'),fecha=exigirFecha(v.fecha),base=exigirBase(v.base);
 if(typeof v.huella!=='string'||!/^[a-f0-9]{64}$/.test(v.huella))fallar('Vuelve a cargar el calendario antes de guardar','VERSION_REQUERIDA');
 if(!['turno','descanso','habitual'].includes(v.accion))fallar('Elige turno, descanso o jornada habitual','ACCION_INVALIDA');
 let tipo=null,entrada=null,salida=null;
 if(v.accion==='turno'){
  entrada=v.entrada;salida=v.salida;
  if(![entrada,salida].every(h=>typeof h==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(h))||entrada===salida)fallar('Indica las horas de entrada y salida en formato de 24 horas','HORARIO_INVALIDO');
  // Fase 7: el tipo se calcula con las horas (lo que mande el panel se ignora),
  // y un turno que pasa de la medianoche y dura más de 12 h es un a. m. por p. m.
  const largo=avisoTurnoLargo(entrada,salida);if(largo)fallar(largo,'HORARIO_INVALIDO');
  tipo=tipoDelTurno(entrada,salida);
 }
 return {empleado_id,fecha,base,huella:v.huella,accion:v.accion,tipo,entrada,salida};
}
function crucesPropuestos(c,cambios){
 const conflictos=[];
 for(const eid of new Set(cambios.map(p=>p.empleado_id))){
  const propios=cambios.filter(p=>p.empleado_id===eid),fechas=new Set(propios.map(p=>p.fecha));
  const planes=c.planes.filter(p=>p.empleado_id===eid&&!fechas.has(p.fecha)).concat(propios);
  const cruces=crucesCalendario(c.jornadas.filter(j=>j.empleado_id===eid),planes,fechas);
  const e=c.empleados.find(e=>e.id===eid);for(const [desde,hasta] of cruces)conflictos.push({empleado:e.nombre,desde,hasta});
 }
 return conflictos;
}
export async function guardarCalendario(nid,b,{actorId}={}){
 if(process.env.XABOR_CALENDARIO_ESCRITURA==='false')fallar('La planeación está temporalmente disponible solo para consulta. Los turnos guardados siguen vigentes.','CALENDARIO_SOLO_LECTURA',503);
 exigirId(nid,'Negocio');exigirId(actorId,'Administrador');const clave=exigirId(b?.clave,'Operación'),motivo=exigirMotivo(b.motivo),origen=b.origen || 'dia';
 if(!['dia','asignar','copiar'].includes(origen))fallar('Operación no válida','ORIGEN_INVALIDO');
 if(!Array.isArray(b.cambios)||!b.cambios.length||b.cambios.length>350)fallar('Selecciona de 1 a 350 días de trabajo o descanso','CAMBIOS_INVALIDOS');
 const cambios=b.cambios.map(cambioValido).sort((a,b)=>a.empleado_id.localeCompare(b.empleado_id)||a.fecha.localeCompare(b.fecha));
 const claves=new Set(cambios.map(c=>claveDia(c.empleado_id,c.fecha))),ids=[...new Set(cambios.map(c=>c.empleado_id))];
 if(claves.size!==cambios.length||ids.length>50)fallar('Cada empleado y día se asigna una vez; selecciona hasta 50 personas','CAMBIOS_INVALIDOS');
 const firma=huellaSemana({cambios,motivo,origen}),fechas=cambios.map(c=>c.fecha).sort();
 return transaccion(async q=>{
  await q.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`calendario:${nid}:${clave}`]);
  const {rows:[previa]}=await q.query('SELECT firma,creado_por FROM xecador_calendario_operaciones WHERE negocio_id=$1 AND clave=$2',[nid,clave]);
  if(previa){
   if(previa.firma!==firma||previa.creado_por!==actorId)fallar('Esta operación ya se usó con otros datos','OPERACION_CAMBIO',409);
   const {rows:[n]}=await q.query('SELECT count(*)::int AS n FROM xecador_turnos_calendario WHERE negocio_id=$1 AND operacion_id=$2',[nid,clave]);return {guardados:n.n,repetida:true};
  }
  const {rows:bloqueados}=await q.query('SELECT id FROM xecador_empleados WHERE negocio_id=$1 AND id=ANY($2::uuid[]) ORDER BY id FOR UPDATE',[nid,ids]);
  if(bloqueados.length!==ids.length)fallar('Empleado no encontrado','EMPLEADO_NO_ENCONTRADO',404);
  const c=await contexto(q,nid,fechas[0],fechas.at(-1),ids),guardar=[];
  for(const p of cambios){
   const e=c.empleados.find(e=>e.id===p.empleado_id),dia=diaCalendario(c,e,p.fecha);
   if(dia.base!==p.base||dia.huella!==p.huella)fallar(`${e.nombre}: el calendario cambió. Vuelve a cargarlo.`,'CALENDARIO_CAMBIO',409);
   if(!dia.editable)fallar(`${e.nombre}, ${p.fecha}: ${dia.bloqueo}`,'DIA_BLOQUEADO',409);
   const efectivo=jornadaDelDia(c.jornadas.filter(j=>j.empleado_id===e.id),p.fecha,[p]);
   if(efectivo.dia)for(const [fecha,hora] of [[p.fecha,efectivo.dia.entrada],[efectivo.dia.salida<=efectivo.dia.entrada?sumarDias(p.fecha,1):p.fecha,efectivo.dia.salida]]){
    const convertido=local(msLocal(fecha,hora));
    if(convertido.fecha!==fecha||convertido.hora.slice(0,5)!==hora)fallar(`La hora ${hora} del ${fecha} no existe en la zona del negocio por el cambio de horario. Elige otra hora.`,'HORARIO_INEXISTENTE');
   }
   if(p.fecha===c.hoy&&efectivo.dia&&msLocal(p.fecha,efectivo.dia.entrada)<=c.ahora)fallar('El turno nuevo de hoy debe empezar después de la hora actual','TURNO_YA_EMPEZADO',409);
   const anterior=c.planes.find(x=>x.empleado_id===e.id&&x.fecha===p.fecha);
   if(anterior&&['accion','tipo','entrada','salida'].every(k=>(anterior[k]??null)===(p[k]??null)))continue;
   if(!anterior&&p.accion==='habitual')continue;
   guardar.push(p);
  }
  const cruces=crucesPropuestos(c,cambios);
  if(cruces.length)fallar(`${cruces[0].empleado}: los turnos de ${cruces[0].desde} y ${cruces[0].hasta} se superponen. Ajusta la entrada o salida.`,'TURNOS_SUPERPUESTOS',409,{conflictos:cruces});
  await q.query('INSERT INTO xecador_calendario_operaciones(negocio_id,clave,firma,origen,motivo,creado_por) VALUES($1,$2,$3,$4,$5,$6)',[nid,clave,firma,origen,motivo,actorId]);
  for(const p of guardar)await q.query(`INSERT INTO xecador_turnos_calendario(negocio_id,empleado_id,fecha,operacion_id,base,accion,tipo,entrada,salida)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8::time,$9::time)`,[nid,p.empleado_id,p.fecha,clave,p.base,p.accion,p.tipo,p.entrada,p.salida]);
  return {guardados:guardar.length,repetida:false};
 });
}
export async function prepararCopiaCalendario(nid,b){
 exigirId(nid,'Negocio');const desde=semanaValida(b?.desde),hasta=semanaValida(b.hasta);
 if(desde===hasta)fallar('Elige otra semana como origen','MISMA_SEMANA');
 if(!Array.isArray(b.empleados)||!b.empleados.length||b.empleados.length>50)fallar('Selecciona de 1 a 50 empleados','EMPLEADOS_INVALIDOS');
 const ids=[...new Set(b.empleados.map(e=>exigirId(e,'Empleado')))];
 const [fuente,c]=await Promise.all([contexto(pool,nid,desde,sumarDias(desde,6),ids),contexto(pool,nid,hasta,sumarDias(hasta,6),ids)]);
 if(c.empleados.length!==ids.length)fallar('Empleado no encontrado','EMPLEADO_NO_ENCONTRADO',404);
 const cambios=[],omitidos=[];
 for(const e of c.empleados)for(let i=0;i<7;i++){
  const origen=diaCalendario(fuente,fuente.empleados.find(x=>x.id===e.id),sumarDias(desde,i)),destino=diaCalendario(c,e,sumarDias(hasta,i));
  let razon=destino.bloqueo;
  if(!razon&&destino.origen==='calendario'&&b.reemplazar!==true)razon='Ya tiene un turno o descanso planeado';
  if(!razon&&['sin_jornada','no_laboraba'].includes(origen.estado))razon='La semana de origen no tiene horario asignado';
  if(razon){omitidos.push({empleado:e.nombre,fecha:destino.fecha,motivo:razon});continue;}
  cambios.push({empleado_id:e.id,empleado:e.nombre,fecha:destino.fecha,base:destino.base,huella:destino.huella,accion:origen.estado==='turno'?'turno':'descanso',tipo:origen.tipo,entrada:origen.entrada,salida:origen.salida});
 }
 return {desde,hasta,cambios,omitidos,conflictos:crucesPropuestos(c,cambios)};
}
export async function historialCalendario(nid,{empleado_id,fecha}){
 exigirId(nid,'Negocio');exigirId(empleado_id,'Empleado');exigirFecha(fecha);
 const {rows:[e]}=await pool.query('SELECT id FROM xecador_empleados WHERE negocio_id=$1 AND id=$2',[nid,empleado_id]);
 if(!e)fallar('Empleado no encontrado','EMPLEADO_NO_ENCONTRADO',404);
 const {rows}=await pool.query(`SELECT t.id,t.accion,t.tipo,to_char(t.entrada,'HH24:MI') AS entrada,to_char(t.salida,'HH24:MI') AS salida,o.motivo,o.origen,o.created_at,u.nombre AS autor
  FROM xecador_turnos_calendario t JOIN xecador_calendario_operaciones o ON o.negocio_id=t.negocio_id AND o.clave=t.operacion_id
  JOIN usuarios u ON u.id=o.creado_por WHERE t.negocio_id=$1 AND t.empleado_id=$2 AND t.fecha=$3 ORDER BY t.id DESC LIMIT 20`,[nid,empleado_id,fecha]);
 return {historial:rows};
}
export async function exportarCalendario(nid,opciones){
 const r=await calendarioDeSemana(nid,opciones),filas=[['Fecha','Núm.','Empleado','Sucursal','Estado','Entrada','Salida','Tipo','Origen','Ausencia aprobada']];
 for(const e of r.empleados)for(const d of e.dias)filas.push([d.fecha,e.numero,e.nombre,e.sucursal,{turno:'Turno',descanso:'Descanso',sin_jornada:'Por asignar',no_laboraba:'No laboraba'}[d.estado],d.entrada,d.salida,d.tipo,d.origen==='calendario'?'Calendario':'Jornada habitual',d.ausencia?.categoria || '']);
 return {nombre:`calendario-turnos_${r.semana.lunes}.csv`,contenido:'\ufeff'+filas.map(f=>f.map(v=>celdaCsv(v,{texto:true})).join(',')).join('\r\n')+'\r\n'};
}
