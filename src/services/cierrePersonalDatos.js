import { huellaSemana } from './aceptacionPersonal.js';
export function huellaCierre(reporte) {
 return huellaSemana({semana:reporte.semana,timezone:reporte.timezone,
  empleados:reporte.empleados.map(e=>({id:e.id,huella:e.huella,disputa:e.aceptacion?.estado==='en_desacuerdo'})),
  solicitudes:(reporte.solicitudes_pendientes||[]).map(a=>a.id).sort()});
}
export function bloqueosCierre(reporte) {
 const bloqueos=[];
 const n=(fn)=>reporte.empleados.filter(fn).length;
 const agregar=(cantidad,texto)=>{if(cantidad)bloqueos.push({cantidad,texto});};
 agregar(n(e=>e.totales.pendientes>0),'empleados con horas pendientes de revisión');
 agregar(n(e=>e.totales.incompletos>0 || e.dias.some(d=>d.en_curso)),'empleados con turnos incompletos');
 agregar(n(e=>e.avisos.includes('sin_jornada')),'empleados sin jornada asignada');
 agregar(n(e=>e.avisos.includes('asistencia_en_ausencia')),'empleados con checadas durante una ausencia aprobada');
 agregar(n(e=>['en_desacuerdo','requiere_nueva_aceptacion'].includes(e.aceptacion?.estado)),'empleados con correcciones pendientes de aceptación');
 agregar((reporte.solicitudes_pendientes||[]).length,'solicitudes de ausencia pendientes de resolver');
 return bloqueos;
}
export async function adjuntarCierre(q,nid,reporte) {
 const {rows}=await q.query(`SELECT c.id,c.accion,c.huella,c.motivo,c.created_at,u.nombre AS autor
 FROM xecador_cierres_personal c JOIN usuarios u ON u.id=c.creado_por
 WHERE c.negocio_id=$1 AND c.semana=$2 ORDER BY c.id DESC LIMIT 20`,[nid,reporte.semana.lunes]);
 const ultima=rows[0],huella=huellaCierre(reporte);
 const estado=!ultima||ultima.accion==='reabierta'?'abierta':ultima.huella===huella?'cerrada':'requiere_revision';
 return {...reporte,cierre:{estado,base:ultima?Number(ultima.id):null,huella,
  autor:ultima?.autor || null,fecha:ultima?.created_at || null,motivo:ultima?.motivo || null,
  bloqueos:bloqueosCierre(reporte),sin_respuesta:reporte.empleados.filter(e=>e.aceptacion?.estado==='sin_respuesta').length,
  historial:rows.map(r=>({...r,id:Number(r.id)}))}};
}
