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
