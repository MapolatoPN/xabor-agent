import { pool } from './database.js';
import { PersonalError } from './personalService.js';
export const uuid = v => typeof v==='string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
export function fallar(mensaje,codigo,http=400,extra) {const e=new PersonalError(mensaje,codigo,http); if(extra) e.extra=extra; throw e;}
export function exigirId(valor,campo='Identificador') {
 if(!uuid(valor)) fallar(`${campo} no válido`,'ID_INVALIDO');
 return valor.toLowerCase();
}
export function exigirFecha(v) {
 if(typeof v!=='string' || !/^\d{4}-\d{2}-\d{2}$/.test(v) || v<'2000-01-01' || v>'2100-12-31'
   || Number.isNaN(new Date(v+'T12:00:00Z').getTime()) || new Date(v+'T12:00:00Z').toISOString().slice(0,10)!==v) fallar('Escribe una fecha válida','FECHA_INVALIDA');
 return v;
}
export function exigirMotivo(v,max=300) {
 if(typeof v!=='string' || !v.trim() || v.trim().length>max || /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/.test(v)) {
  fallar(`Escribe un motivo de hasta ${max} caracteres`,'MOTIVO_INVALIDO');
 }
 return v.trim();
}
export function exigirBase(v) {
 if(v===null || v===undefined) return null;
 if(!Number.isSafeInteger(v) || v<1) fallar('La referencia de la pantalla no es válida','BASE_INVALIDA');
 return v;
}
export async function transaccion(fn) {
 const q=await pool.connect();
 try {await q.query('BEGIN');const r=await fn(q);await q.query('COMMIT');return r;}
 catch(e){await q.query('ROLLBACK').catch(()=>{});if(e.code==='23505') fallar('La operación ya se usó con otros datos','OPERACION_CAMBIO',409);throw e;}
 finally{q.release();}
}
