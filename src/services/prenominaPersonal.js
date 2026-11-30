import { pool } from './database.js';
import { horasDeSemana } from './horasService.js';
import { esLunes, sumarDias, jornadaDelDia } from './horasChecador.js';
import { tarifaAutomatica, horarioDeLaSemana, medidaDelHorario } from '../../panel/personal-tarifa.js';
import { exigirId, exigirMotivo, exigirBase, fallar, transaccion } from './personalOperacionComun.js';
import { centavos, hashNomina, ajustesNomina, confirmacionesNomina, calcularPrenomina, csvPrenomina, xlsxPrenomina, htmlRecibos } from './prenominaPersonalModelo.js';
import { htmlAPdf } from './exportacionService.js';
import { zonaPersonal } from './contextoPersonal.js';
const semanaValida=v=>{if(!esLunes(v)||v<'2000-01-01'||v>'2100-12-24')fallar('Elige la fecha del lunes de la semana','SEMANA_INVALIDA');return v;};
const publicoSueldo=s=>({...s,id:Number(s.id),base:s.base?Number(s.base):null,semanal_centavos:Number(s.semanal_centavos),hora_centavos:s.hora_centavos?Number(s.hora_centavos):null});
async function empleado(q,nid,eid,{bloquear=false}={}) {
 const {rows:[e]}=await q.query(`SELECT id,nombre FROM xecador_empleados WHERE negocio_id=$1 AND id=$2 ${bloquear?'FOR UPDATE':''}`,[nid,eid]);
 if(!e)fallar('Empleado no encontrado','EMPLEADO_NO_ENCONTRADO',404);return e;
}
export async function leerSueldos(nid,eid) {
 exigirId(nid);exigirId(eid);await empleado(pool,nid,eid);
 const {rows}=await pool.query(`SELECT s.*,semana_desde::text AS semana_desde,u.nombre AS autor FROM xecador_sueldos s
 JOIN usuarios u ON u.id=s.creado_por WHERE s.negocio_id=$1 AND s.empleado_id=$2 ORDER BY s.id DESC LIMIT 50`,[nid,eid]);
 return {base:rows[0]?Number(rows[0].id):null,historial:rows.map(publicoSueldo)};
}
export async function guardarSueldo(nid,b,{actorId}={}) {
 exigirId(nid);exigirId(actorId);const eid=exigirId(b?.empleado_id),clave=exigirId(b.clave),base=exigirBase(b.base),semana=semanaValida(b.semana_desde);
 const semanal=centavos(b.semanal),hora=centavos(b.hora,{opcional:true}),motivo=exigirMotivo(b.motivo);
 const firma=hashNomina({actorId,eid,base,semana,semanal,hora,motivo});
 return transaccion(async q=>{
  await empleado(q,nid,eid,{bloquear:true});
  const {rows:[repetida]}=await q.query('SELECT id,firma FROM xecador_sueldos WHERE negocio_id=$1 AND clave=$2',[nid,clave]);
  if(repetida){if(repetida.firma!==firma)fallar('Esta operación ya se usó con otros datos','OPERACION_CAMBIO',409);return {id:Number(repetida.id),repetida:true};}
  const {rows:[ultima]}=await q.query('SELECT id FROM xecador_sueldos WHERE negocio_id=$1 AND empleado_id=$2 ORDER BY id DESC LIMIT 1',[nid,eid]);
  if((ultima?Number(ultima.id):null)!==base)fallar('El sueldo cambió. Vuelve a cargarlo.','SUELDO_CAMBIO',409);
  const {rows:[s]}=await q.query(`INSERT INTO xecador_sueldos(negocio_id,empleado_id,clave,firma,semana_desde,base,semanal_centavos,hora_centavos,motivo,creado_por)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,[nid,eid,clave,firma,semana,base,semanal,hora,motivo,actorId]);
  return {id:Number(s.id),repetida:false};
 });
}
async function contexto(nid,semana,q=pool) {
 const reporte=await horasDeSemana(nid,{semana});
 const {rows:sueldos}=await q.query(`SELECT DISTINCT ON (empleado_id) id,empleado_id,semanal_centavos,hora_centavos,semana_desde::text
 FROM xecador_sueldos WHERE negocio_id=$1 AND semana_desde<=$2 ORDER BY empleado_id,semana_desde DESC,id DESC`,[nid,semana]);
 const {rows:historial}=await q.query(`SELECT p.id,p.cierre_id,p.huella,p.motivo,p.created_at,u.nombre AS autor
 FROM xecador_prenominas p JOIN usuarios u ON u.id=p.creado_por WHERE p.negocio_id=$1 AND p.semana=$2 ORDER BY p.id DESC LIMIT 30`,[nid,semana]);
 // La fuente monetaria siempre es la copia aprobada, nunca una semana abierta.
 let fuente=reporte;
 if(reporte.cierre.estado==='cerrada') {
  const {rows:[c]}=await q.query("SELECT resumen FROM xecador_cierres_personal WHERE negocio_id=$1 AND id=$2 AND accion='cerrada'",[nid,reporte.cierre.base]);
  if(c)fuente=c.resumen;
 }
 const ids=fuente.empleados.map(e=>e.id),domingo=sumarDias(semana,6);
 // El horario base de cada quien (sin los cambios del calendario). La huella no
 // necesita llevarlo: el reporte de la semana ya incluye todas las versiones
 // del horario hasta el domingo, así que cambiarlo deja el cierre por revisar.
 const {rows:versiones}=ids.length?await q.query(`SELECT j.id,j.empleado_id,j.tipo,to_char(j.vigente_desde,'YYYY-MM-DD') AS vigente_desde,
  COALESCE(json_agg(json_build_object('dia',d.dia,'entrada',to_char(d.entrada,'HH24:MI'),'salida',to_char(d.salida,'HH24:MI')) ORDER BY d.dia)
   FILTER (WHERE d.dia IS NOT NULL),'[]') AS dias
  FROM xecador_jornadas j LEFT JOIN xecador_jornada_dias d ON d.jornada_id=j.id
  WHERE j.negocio_id=$1 AND j.empleado_id=ANY($2::uuid[]) AND j.vigente_desde<=$3::date GROUP BY j.id ORDER BY j.empleado_id,j.vigente_desde,j.id`,[nid,ids,domingo]):{rows:[]};
 // Fase 6: de ahí salen los días laborables del salario del día y si una falta
 // o un descanso trabajado chocan con el horario base («Por confirmar»).
 const bases=new Map();
 for(const id of ids){
  const suyas=versiones.filter(v=>v.empleado_id===id);if(!suyas.length)continue;
  const turno={};
  for(let i=0;i<7;i++){const f=sumarDias(semana,i),{jornada,dia}=jornadaDelDia(suyas,f);if(jornada)turno[f]=!!dia;}
  bases.set(id,{laborables:medidaDelHorario(horarioDeLaSemana(suyas,semana)).dias,turno});
 }
 // Fase 5 (30-nov-2026): sin tarifa acordada, la de las extras se calcula sola
 // con el horario base de esa semana (panel/personal-tarifa.js).
 for(const s of sueldos.filter(s=>!s.hora_centavos&&ids.includes(s.empleado_id))){
  const j=horarioDeLaSemana(versiones.filter(v=>v.empleado_id===s.empleado_id),semana),t=j&&tarifaAutomatica(Number(s.semanal_centavos),j);
  if(t)s.hora_auto_centavos=t.centavos;
 }
 const huella=hashNomina({cierre_id:reporte.cierre.base,cierre:reporte.cierre.huella,sueldos:sueldos.filter(s=>ids.includes(s.empleado_id)).map(s=>({empleado_id:s.empleado_id,id:Number(s.id)}))});
 const hoy=new Intl.DateTimeFormat('en-CA',{timeZone:zonaPersonal()}).format(new Date());
 // Quién confirmó sus horas en la tablet: se informa, no detiene el cierre.
 const aceptacion={confirmaron:reporte.empleados.filter(e=>e.aceptacion?.estado==='aceptada').length,total:reporte.empleados.length};
 return {reporte:fuente,sueldos,bases,huella,cierre:reporte.cierre,terminada:domingo<hoy,aceptacion,historial:historial.map(h=>({...h,id:Number(h.id),cierre_id:Number(h.cierre_id),estado:reporte.cierre.estado==='cerrada'&&h.huella===huella?'vigente':'requiere_revision'}))};
}
function vista(c,b={}) {
 const ids=c.reporte.empleados.map(e=>e.id),ajustes=ajustesNomina(b.ajustes,ids),confirmaciones=confirmacionesNomina(b.confirmaciones,ids);
 if(b.revisados!==undefined&&(!Array.isArray(b.revisados)||b.revisados.length>ids.length||new Set(b.revisados).size!==b.revisados.length||b.revisados.some(id=>!ids.includes(id))))fallar('Revisa la lista de empleados confirmados','REVISION_INVALIDA');
 const revisados=(b.revisados||[]).slice().sort();
 const calculo=calcularPrenomina(c.reporte,c.sueldos,{ajustes,revisados,confirmaciones,bases:c.bases});
 const bloqueos=[];
 if(c.cierre.estado!=='cerrada')bloqueos.push('Cierra y aprueba la semana en Checador antes de preparar la prenómina');
 if(!ids.length)bloqueos.push('La semana no tiene empleados');
 for(const e of calculo.empleados){for(const x of e.bloqueos)bloqueos.push(`${e.nombre}: ${x}`);if(!e.revisado)bloqueos.push(`${e.nombre}: falta revisar los importes y conceptos`);}
 // Lo que necesita el paso «Cerrar semana» de la pantalla, sin ir a Asistencia.
 const cierre={estado:c.cierre.estado,base:c.cierre.base,huella:c.cierre.huella,bloqueos:c.cierre.bloqueos||[],sin_respuesta:c.cierre.sin_respuesta||0,autor:c.cierre.autor||null,fecha:c.cierre.fecha||null};
 return {semana:c.reporte.semana,timezone:c.reporte.timezone,huella:c.huella,base:c.historial[0]?.id||null,cierre_id:c.cierre.base,
  cierre_estado:c.cierre.estado,cierre,terminada:c.terminada,aceptacion:c.aceptacion,...calculo,bloqueos,historial:c.historial,ajustes,revisados,confirmaciones};
}
export async function previsualizarPrenomina(nid,b) {
 exigirId(nid);const semana=semanaValida(b?.semana);return vista(await contexto(nid,semana),b);
}
export async function prepararPrenomina(nid,b,{actorId}={}) {
 exigirId(nid);exigirId(actorId);const semana=semanaValida(b?.semana),clave=exigirId(b.clave),base=exigirBase(b.base),motivo=exigirMotivo(b.motivo,500);
 if(typeof b.huella!=='string'||!(/^[a-f0-9]{64}$/).test(b.huella))fallar('Vuelve a calcular la vista previa','VERSION_REQUERIDA');
 // Las confirmaciones solo entran si las hay: así la firma de una operación anterior a la Fase 6 no cambia.
 const firma=hashNomina({actorId,semana,base,huella:b.huella,ajustes:b.ajustes||[],revisados:b.revisados||[],...(b.confirmaciones?.length?{confirmaciones:b.confirmaciones}:{}),motivo});
 return transaccion(async q=>{
  await q.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`personal-cierre:${nid}:${semana}`]);
  const {rows:[repetida]}=await q.query('SELECT id,firma FROM xecador_prenominas WHERE negocio_id=$1 AND clave=$2',[nid,clave]);
  if(repetida){if(repetida.firma!==firma)fallar('Esta operación ya se usó con otros datos','OPERACION_CAMBIO',409);return {id:Number(repetida.id),repetida:true};}
  // Los sueldos y otras preparaciones se serializan con las mismas filas.
  await q.query('SELECT id FROM xecador_empleados WHERE negocio_id=$1 ORDER BY id FOR UPDATE',[nid]);
  const c=await contexto(nid,semana,q),r=vista(c,b);
  if(base!==r.base||b.huella!==r.huella)fallar('La semana, el sueldo o la preparación cambió. Vuelve a revisar la vista previa.','PRENOMINA_CAMBIO',409);
  if(r.bloqueos.length)fallar('Resuelve los pendientes antes de preparar la prenómina','PRENOMINA_CON_PENDIENTES',409,{bloqueos:r.bloqueos});
  const resumen={...r,motivo,origen:'cierre_aprobado',historial:undefined,bloqueos:undefined,cierre:undefined,terminada:undefined};
  const {rows:[p]}=await q.query(`INSERT INTO xecador_prenominas(negocio_id,clave,firma,semana,base,cierre_id,huella,resumen,motivo,creado_por)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10) RETURNING id`,[nid,clave,firma,semana,base,r.cierre_id,r.huella,JSON.stringify(resumen),motivo,actorId]);
  return {id:Number(p.id),repetida:false};
 });
}
const PIE_RECIBOS=`<div style="font-family:'Liberation Sans',Arial,sans-serif;font-size:7px;color:#555;width:100%;padding:0 12mm;display:flex;justify-content:space-between;">`
 +`<span>Prenómina · preparación para revisión</span><span>Página <span class="pageNumber"></span> de <span class="totalPages"></span></span></div>`;
/** Una preparación guardada: CSV (el formato de siempre), Excel o los recibos para firma en PDF. */
export async function descargarPrenomina(nid,id,formato='csv') {
 exigirId(nid);if(!/^\d{1,15}$/.test(String(id))||Number(id)<1)fallar('Preparación no encontrada','PRENOMINA_NO_ENCONTRADA',404);
 const {rows:[p]}=await pool.query(`SELECT id,semana::text,resumen,huella FROM xecador_prenominas WHERE negocio_id=$1 AND id=$2`,[nid,id]);
 if(!p)fallar('Preparación no encontrada','PRENOMINA_NO_ENCONTRADA',404);
 const c=await contexto(nid,p.semana),vigente=c.cierre.estado==='cerrada'&&p.huella===c.huella;
 const estado=!vigente?'REQUIERE REVISIÓN: cambió la fuente de esta versión':c.historial[0]?.id!==Number(id)?'VERSIÓN HISTÓRICA: existe una preparación posterior':'Preparada para revisión administrativa';
 const r={...p.resumen,id:Number(id)};
 if(formato==='csv')return {nombre:`prenomina_${p.semana}_v${id}.csv`,contenido:csvPrenomina(r,estado)};
 const {rows:[n]}=await pool.query('SELECT nombre FROM negocios WHERE id=$1',[nid]),negocio=n?.nombre||'';
 if(formato==='xlsx')return {nombre:`prenomina_${p.semana}_v${id}.xlsx`,contenido:await xlsxPrenomina(r,estado,{negocio})};
 return {nombre:`recibos-prenomina_${p.semana}_v${id}.pdf`,contenido:await htmlAPdf(htmlRecibos(r,estado,{negocio}),{pie:PIE_RECIBOS})};
}
