import { jornadaDelDia, sumarDias, msLocal } from './horasChecador.js';
import { pool } from './database.js';

export async function consultasCalendario(q,tareas){
 if(q===pool)return Promise.all(tareas.map(fn=>fn()));
 const resultados=[];for(const fn of tareas)resultados.push(await fn());return resultados;
}

export async function turnosCalendario(q,nid,desde,hasta,ids=null){
 const {rows}=await q.query(`SELECT DISTINCT ON (t.empleado_id,t.fecha) t.id,t.empleado_id,t.fecha::text,t.accion,t.tipo,
  to_char(t.entrada,'HH24:MI') AS entrada,to_char(t.salida,'HH24:MI') AS salida,o.motivo,o.created_at,u.nombre AS autor
  FROM xecador_turnos_calendario t JOIN xecador_calendario_operaciones o ON o.negocio_id=t.negocio_id AND o.clave=t.operacion_id
  JOIN usuarios u ON u.id=o.creado_por
  WHERE t.negocio_id=$1 AND t.fecha BETWEEN $2::date AND $3::date AND ($4::uuid[] IS NULL OR t.empleado_id=ANY($4))
  ORDER BY t.empleado_id,t.fecha,t.id DESC`,[nid,desde,hasta,ids]);
 return rows.map(r=>({...r,id:Number(r.id)}));
}
export async function jornadasCalendario(q,nid,ids,hasta){
 const {rows}=await q.query(`SELECT j.id,j.empleado_id,j.tipo,j.vigente_desde::text,
  COALESCE(json_agg(json_build_object('dia',d.dia,'entrada',to_char(d.entrada,'HH24:MI'),'salida',to_char(d.salida,'HH24:MI')) ORDER BY d.dia)
  FILTER(WHERE d.dia IS NOT NULL),'[]') AS dias FROM xecador_jornadas j
  LEFT JOIN xecador_jornada_dias d ON d.jornada_id=j.id
  WHERE j.negocio_id=$1 AND j.empleado_id=ANY($2::uuid[]) AND j.vigente_desde<=$3::date
  GROUP BY j.id ORDER BY j.vigente_desde,j.id`,[nid,ids,hasta]);
 return rows;
}
export function crucesCalendario(jornadas,planes,fechas){
 const candidatos=new Set();for(const f of fechas){candidatos.add(f);candidatos.add(sumarDias(f,-1));}
 const intervalo=f=>{const {dia}=jornadaDelDia(jornadas,f,planes);return dia?[msLocal(f,dia.entrada),msLocal(dia.salida<=dia.entrada?sumarDias(f,1):f,dia.salida)]:null;};
 const cruces=[];
 for(const f of candidatos){const siguiente=sumarDias(f,1),a=intervalo(f),b=intervalo(siguiente);if(a&&b&&a[1]>b[0])cruces.push([f,siguiente]);}
 return cruces;
}
