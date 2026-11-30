// Cálculo de apoyo administrativo. No ejecuta pagos, timbra ni calcula impuestos.
import { createHash } from 'node:crypto';
import { celdaCsv } from './exportacionFormato.js';
import { fallar, exigirMotivo } from './personalOperacionComun.js';
export const hashNomina = v => createHash('sha256').update(JSON.stringify(v)).digest('hex');
export function centavos(v,{opcional=false}={}) {
 if(opcional && (v===null||v===undefined||v===''))return null;
 if(typeof v!=='string'||!/^\d{1,7}(\.\d{1,2})?$/.test(v))fallar('Escribe un importe positivo con hasta dos decimales','IMPORTE_INVALIDO');
 const [pesos,dec='']=v.split('.'),n=Number(BigInt(pesos)*100n+BigInt(dec.padEnd(2,'0')));
 if(n<1||n>100000000)fallar('El importe debe estar entre $0.01 y $1,000,000','IMPORTE_INVALIDO');
 return n;
}
export const importe = c => `${Math.floor(Math.abs(c)/100)}.${String(Math.abs(c)%100).padStart(2,'0')}`;
const pagoExtra=(min,tarifa,multiplicador)=>Number((BigInt(min)*BigInt(tarifa)*BigInt(multiplicador)+30n)/60n);
const conceptos=new Set(['bono','descuento','prima_dominical','descanso_festivo','prima_vacacional','otro']);
export function ajustesNomina(lista,ids) {
 if(lista===undefined)return [];
 if(!Array.isArray(lista)||lista.length>500)fallar('Revisa los ajustes de la semana','AJUSTES_INVALIDOS');
 return lista.map(a=>{
  if(!ids.includes(a?.empleado_id)||!conceptos.has(a.tipo))fallar('Empleado o concepto no válido','AJUSTES_INVALIDOS');
  if(a.tipo==='descuento'&&a.autorizado!==true)fallar('Confirma la autorización del descuento y documenta su motivo','DESCUENTO_SIN_AUTORIZACION');
  return {empleado_id:a.empleado_id,tipo:a.tipo,centavos:centavos(a.importe),motivo:exigirMotivo(a.motivo),...(a.tipo==='descuento'?{autorizado:true}:{})};
 });
}
export function calcularPrenomina(reporte,sueldos,{ajustes=[],revisados=[]}={}) {
 const empleados=reporte.empleados.map(e=>{
  const s=sueldos.find(x=>x.empleado_id===e.id),t=e.totales,alertas=[];
  if(t.faltas)alertas.push(`${t.faltas} faltas: revisar el sueldo base`);
  if(t.retardos)alertas.push(`${t.retardos} retardos: sin descuento automático`);
  if(e.dias.some(d=>!d.empleado))alertas.push('Alta o baja durante la semana: revisar el sueldo base');
  if(e.dias.some(d=>d.dia===7&&(d.dentro>0||d.fuera>0)))alertas.push('Trabajo en domingo: revisar prima dominical');
  if(e.dias.some(d=>d.notas.some(n=>['descanso_trabajado','festivo_trabajado'].includes(n))))alertas.push('Descanso o festivo trabajado: revisar pago y evitar duplicarlo con las extras');
  if(e.dias.some(d=>d.ausencia?.categoria==='vacaciones'||d.ajustes.falta?.categoria==='vacaciones'))alertas.push('Vacaciones: revisar prima vacacional y su pago previo');
  if(e.dias.some(d=>d.ausencia&&d.ausencia.categoria!=='vacaciones'))alertas.push('Ausencia aprobada: revisar si corresponde pago');
  if(e.avisos.length)alertas.push('Revisar los avisos del reporte de asistencia');
  if(e.aceptacion?.estado!=='aceptada')alertas.push('El empleado no ha aceptado esta versión de la semana');
  const bloqueos=[];
  if(!s)bloqueos.push('Falta el sueldo semanal');
  // La acordada gana; si no hay, la calculada con el horario base (Fase 5).
  const tarifa=s?.hora_centavos?Number(s.hora_centavos):s?.hora_auto_centavos?Number(s.hora_auto_centavos):0;
  if(t.autorizado&&!tarifa)bloqueos.push('Falta la tarifa por hora para calcular extras: captura su horario base o una tarifa en su ficha');
  if(t.autorizado&&e.avisos.includes('semana_cambio_limites'))bloqueos.push('La semana cruza un cambio legal: requiere valoración administrativa de las extras fuera de este cálculo');
  const propios=ajustes.filter(a=>a.empleado_id===e.id);
  const base=s?Number(s.semanal_centavos):0;
  const dobles=tarifa?pagoExtra(t.extra_dobles,tarifa,2):0,triples=tarifa?pagoExtra(t.extra_triples,tarifa,3):0;
  const adicionales=propios.filter(a=>a.tipo!=='descuento').reduce((n,a)=>n+a.centavos,0),descuentos=propios.filter(a=>a.tipo==='descuento').reduce((n,a)=>n+a.centavos,0);
  const total=base+dobles+triples+adicionales-descuentos;
  if(total<0)bloqueos.push('Los descuentos superan el importe de la semana');
  return {id:e.id,numero:e.numero,nombre:e.nombre,sucursal:e.sucursal,sueldo_id:s?Number(s.id):null,base_centavos:base,hora_centavos:tarifa||null,hora_origen:s?.hora_centavos?'acordada':tarifa?'automatica':null,
   extras_dobles_minutos:t.extra_dobles,extras_triples_minutos:t.extra_triples,extras_dobles_centavos:dobles,extras_triples_centavos:triples,
   adicionales_centavos:adicionales,descuentos_centavos:descuentos,total_centavos:total,ajustes:propios,alertas,bloqueos,revisado:revisados.includes(e.id)};
 });
 return {empleados,total_centavos:empleados.reduce((n,e)=>n+e.total_centavos,0),moneda:'MXN'};
}
export function csvPrenomina(r,estado) {
 const filas=[['PRENÓMINA PARA REVISIÓN · NO ES RECIBO DE PAGO'],['Semana',r.semana.lunes,r.semana.domingo],['Estado',estado],['Versión',r.id],
  ['Núm.','Empleado','Base semanal MXN','Extra doble MXN','Extra triple MXN','Adicionales MXN','Descuentos autorizados MXN','Total propuesto MXN','Notas de revisión']];
 for(const e of r.empleados)filas.push([e.numero,e.nombre,...['base_centavos','extras_dobles_centavos','extras_triples_centavos','adicionales_centavos','descuentos_centavos','total_centavos'].map(k=>importe(e[k])),e.alertas.join('; ')]);
 filas.push(['Total propuesto MXN',importe(r.total_centavos)],['Nota',r.motivo],['Alcance','Importes sujetos a revisión administrativa. Sin ISR, IMSS, timbrado ni ejecución de pago.']);
 return '\ufeff'+filas.map(f=>f.map(v=>celdaCsv(v,{texto:true})).join(',')).join('\r\n')+'\r\n';
}
