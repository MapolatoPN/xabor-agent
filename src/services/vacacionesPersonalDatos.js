import { empleadoEnFecha } from './periodosLaborales.js';
export const automatizacionVacacionesHabilitada=()=>process.env.XABOR_VACACIONES_AUTOMATICAS!=='false';
export const diasPorAntiguedad=anos=>anos<1?0:anos<=5?10+anos*2:22+Math.floor((anos-6)/5)*2;
export function aniversario(ingreso,anio,bisiesto=null){
 let md=ingreso.slice(5);
 if(md==='02-29'&&new Date(Date.UTC(anio,1,29)).getUTCMonth()!==1){if(!bisiesto)return null;md=bisiesto==='feb28'?'02-28':'03-01';}
 return `${anio}-${md}`;
}
export async function politicaVacaciones(q,nid,eid) {
 const {rows:[p]}=await q.query(`SELECT *,desde::text AS desde,antiguedad_desde::text AS antiguedad_desde
 FROM xecador_vacaciones_politicas WHERE negocio_id=$1 AND empleado_id=$2 ORDER BY id DESC LIMIT 1`,[nid,eid]);
 return p?{...p,id:Number(p.id),base:p.base?Number(p.base):null}:null;
}
export function proximoAniversario(p,hoy){
 if(!p?.activa)return null;
 for(let anio=Math.max(Number(hoy.slice(0,4)),p.primer_anio);anio<=2100;anio++){
  const fecha=aniversario(p.antiguedad_desde,anio,p.bisiesto),anos=anio-Number(p.antiguedad_desde.slice(0,4));
  if(fecha&&fecha>=hoy&&anos>=1)return {fecha,dias:diasPorAntiguedad(anos),anos};
 }
 return null;
}
// Cada aniversario ya cumplido que rige una política, y qué pasó con él. Es la
// misma decisión para asignar (reconciliarVacaciones) y para mostrar pendientes
// (leerPoliticaVacaciones): un aniversario que no se asigna nunca queda oculto.
//   asignado    → ya tiene su asignación automática.
//   por_asignar → lo rige una política activa y falta asignarlo.
//   manual      → ese año ya tenía días capturados a mano: no se suma otra vez.
//   pausa       → cayó con la asignación apagada después de haberla usado.
//   capturado   → cayó en pausa y ese año ya tiene días capturados a mano.
export function clasificarAniversarios({politicas,periodos,asignados,manuales,hasta}){
 const vistos=new Set(),res=[],anioHasta=Number(hasta.slice(0,4));
 politicas.forEach((p,i)=>{
  if(!p.activa&&!politicas.slice(0,i).some(x=>x.activa))return;
  for(let anio=p.primer_anio;anio<=anioHasta;anio++){
   if(vistos.has(anio))continue;
   const fecha=aniversario(p.antiguedad_desde,anio,p.bisiesto),anos=anio-Number(p.antiguedad_desde.slice(0,4));
   if(!fecha||fecha>hasta||fecha<p.desde||anos<1||!empleadoEnFecha(fecha,periodos))continue;
   if(politicas.filter(x=>x.desde<=fecha).at(-1)?.id!==p.id)continue;
   vistos.add(anio);
   const estado=asignados.has(anio)?'asignado':manuales.has(anio)?(p.activa?'manual':'capturado'):p.activa?'por_asignar':'pausa';
   res.push({anio,fecha,anos,dias:diasPorAntiguedad(anos),politica_id:p.id,estado});
  }
 });
 return res.sort((a,b)=>a.anio-b.anio);
}
export async function historialAniversarios(q,nid,eid){
 const [{rows:politicas},{rows:hechos},{rows:manuales}]=await Promise.all([
  q.query('SELECT *,desde::text AS desde,antiguedad_desde::text AS antiguedad_desde FROM xecador_vacaciones_politicas WHERE negocio_id=$1 AND empleado_id=$2 ORDER BY id',[nid,eid]),
  q.query("SELECT anio_destino FROM xecador_vacaciones_automaticas WHERE negocio_id=$1 AND empleado_id=$2 AND tipo='aniversario'",[nid,eid]),
  q.query(`SELECT DISTINCT m.anio FROM xecador_vacaciones_movimientos m WHERE m.negocio_id=$1 AND m.empleado_id=$2 AND m.dias>0
   AND NOT EXISTS(SELECT 1 FROM xecador_vacaciones_automaticas a WHERE a.negocio_id=m.negocio_id AND a.abono=m.clave)`,[nid,eid])]);
 return {politicas:politicas.map(p=>({...p,id:Number(p.id),base:p.base?Number(p.base):null})),
  asignados:new Set(hechos.map(r=>Number(r.anio_destino))),manuales:new Set(manuales.map(r=>Number(r.anio)))};
}
