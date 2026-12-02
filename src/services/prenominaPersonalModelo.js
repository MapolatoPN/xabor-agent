// Cálculo de apoyo administrativo. No ejecuta pagos, timbra ni calcula impuestos.
//
// Fase 6 del rediseño de Personal (30-nov-2026): una línea por concepto, con de
// dónde sale cada número. Lo que antes eran avisos sueltos ahora se calcula:
//   · Salario del día = sueldo semanal ÷ días laborables de su horario base, la
//     misma base que la tarifa por hora (panel/personal-tarifa.js).
//   · Falta: se descuenta un salario del día. Solo las que el reporte da por
//     faltas: día con turno, ya terminado, sin checar, que no es festivo ni
//     está cubierto por un permiso o vacación aprobados ni justificado. Si su
//     horario base decía descanso y un cambio del calendario lo puso a
//     trabajar, o hay una solicitud de ausencia sin resolver, queda «Por
//     confirmar» y no se descuenta hasta que el administrador decida.
//   · Domingo trabajado: +25 % del salario del día (LFT art. 71).
//   · Descanso trabajado: dos salarios del día más (art. 73). Las horas extra
//     autorizadas de ese día no se cuentan otra vez como extra. Si su horario
//     base decía que trabajaba y el calendario lo puso de descanso, «Por
//     confirmar».
//   · Festivo trabajado (descanso obligatorio del calendario oficial, arts. 74
//     y 75; horasChecador.js): dos salarios del día más. Si además era su
//     descanso, se paga una vez.
//   · Horas extra: las autorizadas; las primeras a doble y el resto a triple.
//   · Incapacidad (1-dic-2026, decisión del dueño: «los cubre el IMSS»): cada
//     día de trabajo que cubre una incapacidad aprobada se descuenta como una
//     falta, un salario del día, sin pasar de su sueldo de la semana junto con
//     las faltas. Va en su propia línea, una por incapacidad. Los permisos y
//     las vacaciones siguen sin descontarse.
//   · «¿Cambió su día de descanso?» (2-dic-2026, decisión del dueño): una falta
//     en un día que su horario base trabaja y un descanso de su horario base
//     que sí trabajó, en la misma semana y sin cambio en el calendario, casi
//     siempre son un cambio de descanso que nadie registró en Horarios. Pagado
//     tal cual cobraría un día de más (−1 por la falta, +2 por el descanso).
//     Los dos quedan «Por confirmar» con una sola pregunta. «Sí» = ni se
//     descuenta la falta ni se paga doble el descanso; «No» = los dos como
//     siempre. Se guarda con las mismas confirmaciones de cada día.
// Todo en centavos (MXN), redondeado al centavo con la mitad hacia arriba.
import { createHash } from 'node:crypto';
import { celdaCsv, escaparHtml } from './exportacionFormato.js';
import { fallar, exigirMotivo } from './personalOperacionComun.js';
import { limitesExtra, nombreDescansoObligatorio, TEXTOS_HORAS, hm } from './horasChecador.js';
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
/** a ÷ b al entero más cercano, la mitad hacia arriba (a ≥ 0, b > 0). */
const mitadArriba=(a,b)=>Number((2n*BigInt(a)+BigInt(b))/(2n*BigInt(b)));
/** 250000 → '$2,500.00' */
export const mxn=c=>`${c<0?'−':''}$${String(Math.floor(Math.abs(c)/100)).replace(/\B(?=(\d{3})+(?!\d))/g,',')}.${String(Math.abs(c)%100).padStart(2,'0')}`;
const DIAS=['domingo','lunes','martes','miércoles','jueves','viernes','sábado'];
const MESES=['ene','feb','mar','abr','may','jun','jul','ago','sep','oct','nov','dic'];
const diaUTC=f=>new Date(f+'T12:00:00Z').getUTCDay();
/** '2026-11-25' → 'miércoles 25' */
export const diaYFecha=f=>`${DIAS[diaUTC(f)]} ${Number(f.slice(8,10))}`;
/** '2026-11-23','2026-11-29' → '23 – 29 nov 2026'; si cambia de mes, '30 nov – 6 dic 2026'. */
export function textoSemana(lunes,domingo) {
 const [a1,m1,d1]=lunes.split('-').map(Number),[a2,m2,d2]=domingo.split('-').map(Number);
 if(a1!==a2)return `${d1} ${MESES[m1-1]} ${a1} – ${d2} ${MESES[m2-1]} ${a2}`;
 return m1===m2?`${d1} – ${d2} ${MESES[m1-1]} ${a1}`:`${d1} ${MESES[m1-1]} – ${d2} ${MESES[m2-1]} ${a1}`;
}
// «+ Bono / Descuento»: el catálogo que pidió el dueño. Bono suma; préstamo,
// adelanto y uniforme descuentan; «Otro» puede ir de los dos lados.
export const CATALOGO={bono:{bono:'Bono',otro:'Otro'},descuento:{prestamo:'Préstamo',adelanto:'Adelanto',uniforme:'Uniforme',otro:'Otro'}};
export function ajustesNomina(lista,ids) {
 if(lista===undefined)return [];
 if(!Array.isArray(lista)||lista.length>500)fallar('Revisa los bonos y descuentos de la semana','AJUSTES_INVALIDOS');
 return lista.map((a,indice)=>{
  const tipo=a?.tipo,concepto=a?.concepto??(tipo==='bono'?'bono':'otro');
  if(!ids.includes(a?.empleado_id)||!Object.hasOwn(CATALOGO,tipo||'')||!Object.hasOwn(CATALOGO[tipo],concepto))fallar('Empleado o concepto no válido','AJUSTES_INVALIDOS');
  if(tipo==='descuento'&&a.autorizado!==true)fallar('Confirma que el descuento está acordado con la persona','DESCUENTO_SIN_AUTORIZACION');
  return {indice,empleado_id:a.empleado_id,tipo,concepto,centavos:centavos(a.importe),motivo:exigirMotivo(a.motivo),...(tipo==='descuento'?{autorizado:true}:{})};
 });
}
/** Lo que el administrador decidió de cada caso «Por confirmar»: { empleado_id, tipo: 'falta'|'descanso', fecha, aplicar }. */
export function confirmacionesNomina(lista,ids) {
 if(lista===undefined)return [];
 if(!Array.isArray(lista)||lista.length>500)fallar('Revisa lo que confirmaste','CONFIRMACIONES_INVALIDAS');
 const vistas=new Set();
 return lista.map(c=>{
  if(!ids.includes(c?.empleado_id)||!['falta','descanso'].includes(c.tipo)||typeof c.fecha!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(c.fecha)||typeof c.aplicar!=='boolean')fallar('Revisa lo que confirmaste','CONFIRMACIONES_INVALIDAS');
  const k=`${c.empleado_id}|${c.tipo}|${c.fecha}`;if(vistas.has(k))fallar('Revisa lo que confirmaste','CONFIRMACIONES_INVALIDAS');vistas.add(k);
  return {empleado_id:c.empleado_id,tipo:c.tipo,fecha:c.fecha,aplicar:c.aplicar};
 });
}
const AUSENCIA={permiso:'Permiso aprobado',vacaciones:'Vacaciones',incapacidad:'Incapacidad'};
/**
 * Empareja cada descanso trabajado con la falta más cercana de la misma semana
 * (a igual distancia, la anterior). Las faltas que sobran se tratan como
 * siempre. El salario del día es el mismo toda la semana: cuál falta queda en
 * el par no cambia el importe.  faltas, descansos: fechas 'AAAA-MM-DD'.
 */
export function emparejarCambiosDescanso(faltas,descansos) {
 const libres=[...faltas].sort(),pares=[],dist=(a,b)=>Math.abs(Date.parse(a+'T12:00:00Z')-Date.parse(b+'T12:00:00Z'));
 for(const descanso of [...descansos].sort()) {
  if(!libres.length)break;
  let i=0;for(let j=1;j<libres.length;j++)if(dist(libres[j],descanso)<dist(libres[i],descanso))i=j;
  pares.push({falta:libres.splice(i,1)[0],descanso});
 }
 return pares;
}
/**
 * La prenómina de la semana a partir del reporte de horas (la copia del cierre).
 *   sueldos         el vigente de cada empleado esa semana (con hora_auto_centavos si aplica)
 *   bases           Map empleado_id → { laborables, turno: { 'AAAA-MM-DD': true|false } } de su horario base
 *   confirmaciones  lo decidido de los casos «Por confirmar»
 */
export function calcularPrenomina(reporte,sueldos,{ajustes=[],revisados=[],confirmaciones=[],bases=new Map()}={}) {
 const lunes=reporte.semana.lunes,limite=limitesExtra(lunes).dobles;
 const solicitudes=reporte.solicitudes_pendientes||[];
 const empleados=reporte.empleados.map(e=>{
  const s=sueldos.find(x=>x.empleado_id===e.id),t=e.totales,hb=bases.get(e.id)||null;
  const base=s?Number(s.semanal_centavos):0;
  const salarioDia=s&&hb?.laborables?mitadArriba(base,hb.laborables):null;
  const decision=(tipo,fecha)=>confirmaciones.find(c=>c.empleado_id===e.id&&c.tipo===tipo&&c.fecha===fecha)?.aplicar??null;
  const bloqueos=[],pendientes=[],faltasL=[],primasL=[],infoL=[],sinSalario=new Set();
  let faltas=0,faltasPorConfirmar=0,faltasCentavos=0,prima=0,descansos=0,excluidos=0;
  const justificados=new Map(),incapacidades=new Map();
  const pedidaDia=fecha=>solicitudes.some(a=>a.empleado_id===e.id&&(a.dias||[]).includes(fecha));
  const festivoDe=d=>(d.notas||[]).includes('festivo_trabajado')?nombreDescansoObligatorio(d.fecha):null;
  // «¿Cambió su día de descanso?»: solo lo que su horario base dice y el calendario no tocó.
  const pares=hb?emparejarCambiosDescanso(
   e.dias.filter(d=>d.falta&&!d.justificada&&hb.turno[d.fecha]===true&&!pedidaDia(d.fecha)).map(d=>d.fecha),
   e.dias.filter(d=>(d.notas||[]).includes('descanso_trabajado')&&!festivoDe(d)&&hb.turno[d.fecha]===false).map(d=>d.fecha)):[];
  const parDe=(tipo,fecha)=>{const p=pares.find(x=>x[tipo]===fecha);return p?{falta:p.falta,descanso:p.descanso}:null;};
  const cambios=pares.map(p=>{
   const df=decision('falta',p.falta),dd=decision('descanso',p.descanso);
   // Las dos respuestas tienen que coincidir: «no descontar la falta y pagar doble» cobraría dos días de más.
   if(df===null||df!==dd)pendientes.push({tipo:'cambio_descanso',fecha:p.falta,texto:`¿Cambió su día de descanso? Faltó el ${diaYFecha(p.falta)} y trabajó su descanso del ${diaYFecha(p.descanso)}`});
   return {falta:p.falta,descanso:p.descanso,respuesta:df===false&&dd===false?'si':df===true&&dd===true?'no':null};
  });
  for(const d of e.dias) {
   const fecha=d.fecha,nombre=diaYFecha(fecha),turnoBase=hb?hb.turno[fecha]:undefined;
   if(d.falta&&!d.justificada) {
    const pedida=pedidaDia(fecha),par=parDe('falta',fecha);
    const duda=turnoBase===false?'Su horario base dice descanso ese día; un cambio del calendario lo puso a trabajar.':pedida?'Tiene una solicitud de ausencia sin resolver para ese día.':par?`¿Cambió su día de descanso? Trabajó su descanso del ${diaYFecha(par.descanso)}.`:null;
    const dec=duda?decision('falta',fecha):true,confirmar=duda?{confirmar:{tipo:'falta',fecha},decision:dec,...(par?{par}:{})}:{};
    if(dec===null){faltasPorConfirmar++;if(!par)pendientes.push({tipo:'falta',fecha,texto:`Decide si se descuenta la falta del ${nombre}`});faltasL.push({tipo:'falta',fecha,texto:`Falta por confirmar: ${nombre}`,detalle:`${duda} No se descuenta hasta que lo decidas.`,centavos:0,...confirmar});}
    else if(dec===false&&par)faltasL.push({tipo:'falta',fecha,texto:`Cambio de descanso: no vino el ${nombre}`,detalle:`Cambió su descanso por el ${diaYFecha(par.descanso)}: no se descuenta.`,centavos:0,...confirmar});
    else if(dec===false)faltasL.push({tipo:'falta',fecha,texto:`Falta: ${nombre}`,detalle:`No se descuenta: lo decidiste al revisar. ${duda}`,centavos:0,...confirmar});
    else if(salarioDia===null){faltas++;sinSalario.add('faltas');faltasL.push({tipo:'falta',fecha,texto:`Falta: ${nombre} — no checó`,detalle:'Falta su horario base para calcular el salario del día.',centavos:0,...confirmar});}
    else {faltas++;faltasCentavos+=salarioDia;faltasL.push({tipo:'falta',fecha,texto:`Falta: ${nombre} — no checó`,detalle:`Se descuenta un salario del día (${mxn(salarioDia)}).${par?' Revisaste: no fue un cambio de descanso.':''}`,centavos:-salarioDia,...confirmar});}
   } else if(d.falta&&d.justificada) {
    const cat=d.ausencia?.categoria||d.ajustes?.falta?.categoria,etiqueta=AUSENCIA[cat]||'Falta justificada';
    if(cat==='incapacidad'){
     // Una línea por incapacidad (la aprobada, o la justificación del día), con su certificado.
     const clave=d.ausencia?.categoria==='incapacidad'?`a:${d.ausencia.id}`:'dia',motivo=d.ausencia?.categoria==='incapacidad'?d.ausencia.motivo:d.ajustes?.falta?.motivo;
     if(!incapacidades.has(clave))incapacidades.set(clave,{fechas:[],motivo:motivo||''});incapacidades.get(clave).fechas.push(fecha);
    } else {if(!justificados.has(etiqueta))justificados.set(etiqueta,[]);justificados.get(etiqueta).push(fecha);}
   }
   const trabajo=(d.dentro||0)+(d.fuera||0)>0;
   if(d.dia===7&&trabajo) {
    if(salarioDia===null)sinSalario.add('domingo');
    else {const p=mitadArriba(salarioDia*25,100);prima+=p;primasL.push({tipo:'prima_dominical',fecha,texto:`Domingo trabajado: ${nombre}`,detalle:`25 % de su salario del día (${mxn(salarioDia)}).`,centavos:p});}
   }
   const festivo=festivoDe(d),descanso=(d.notas||[]).includes('descanso_trabajado');
   if(festivo||descanso) {
    const par=descanso&&!festivo?parDe('descanso',fecha):null;
    const duda=descanso&&!festivo&&turnoBase===true?'Su horario base dice que trabaja ese día; un cambio del calendario lo puso de descanso.':par?`¿Cambió su día de descanso? Faltó el ${diaYFecha(par.falta)}.`:null;
    const dec=duda?decision('descanso',fecha):true,confirmar=duda?{confirmar:{tipo:'descanso',fecha},decision:dec,...(par?{par}:{})}:{};
    const texto=festivo?`Festivo trabajado: ${nombre} (${festivo})`:`Descanso trabajado: ${nombre}`;
    if(dec===null){if(!par)pendientes.push({tipo:'descanso',fecha,texto:`Decide si se paga doble el ${nombre}`});primasL.push({tipo:'descanso',fecha,texto:`${texto} — por confirmar`,detalle:`${duda} No se paga doble hasta que lo decidas.`,centavos:0,...confirmar});}
    else if(dec===false&&par)primasL.push({tipo:'descanso',fecha,texto:`Cambio de descanso: trabajó el ${nombre}`,detalle:`Era su descanso y lo cambió por el ${diaYFecha(par.falta)}: no se paga doble.`,centavos:0,...confirmar});
    else if(dec===false)primasL.push({tipo:'descanso',fecha,texto,detalle:`No se paga doble: lo decidiste al revisar. ${duda}`,centavos:0,...confirmar});
    else if(salarioDia===null)sinSalario.add('descanso');
    else {
     const m=2*salarioDia;descansos+=m;if(descanso&&d.autorizado)excluidos+=d.autorizado;
     primasL.push({tipo:'descanso',fecha,texto,centavos:m,...confirmar,
      detalle:`Se paga doble: 2 × su salario del día (${mxn(salarioDia)}).${festivo&&descanso?' También era su día de descanso: se paga una vez.':''}${descanso&&d.autorizado?` Las ${hm(d.autorizado)} h extra autorizadas de ese día ya van aquí.`:''}${par?' Revisaste: no fue un cambio de descanso.':''}`});
    }
   }
   if(d.festivo&&!trabajo)infoL.push({tipo:'info',fecha,texto:`Festivo: ${nombre} (${nombreDescansoObligatorio(fecha)})`,detalle:'Descanso obligatorio: se paga con su sueldo y no cuenta como falta.',centavos:0});
  }
  const incapL=[];let incapDias=0,incapCentavos=0;
  for(const {fechas,motivo} of incapacidades.values()){
   incapDias+=fechas.length;const texto=`Incapacidad: ${fechas.map(diaYFecha).join(', ')}`,cual=motivo?` ${motivo}.`:'';
   if(salarioDia===null){sinSalario.add('incapacidad');incapL.push({tipo:'incapacidad',texto,detalle:`No se paga: la cubre el IMSS. Falta su horario base para calcular el salario del día.${cual}`,centavos:0});}
   else {const m=fechas.length*salarioDia;incapCentavos+=m;
    incapL.push({tipo:'incapacidad',texto,centavos:-m,detalle:`No se paga: la cubre el IMSS. ${fechas.length===1?`Se descuenta un salario del día (${mxn(salarioDia)}).`:`Se descuentan ${fechas.length} salarios del día (${fechas.length} × ${mxn(salarioDia)}).`}${cual}`});}
  }
  // Faltar todos los días no puede descontar más que el sueldo: el redondeo del
  // salario del día (p. ej. 6 × $416.67 = $2,500.02) se le quita a la última.
  // Las faltas y la incapacidad juntas tampoco.
  if(faltasCentavos+incapCentavos>base){
   let sobra=faltasCentavos+incapCentavos-base;
   for(const l of [...faltasL,...incapL].filter(x=>x.centavos<0).reverse()){
    if(!sobra)break;const q=Math.min(sobra,-l.centavos);l.centavos+=q;sobra-=q;l.detalle+=' Ajustado para no descontar más que el sueldo de la semana.';
   }
   faltasCentavos=-faltasL.reduce((n,l)=>n+l.centavos,0);incapCentavos=-incapL.reduce((n,l)=>n+l.centavos,0);
  }
  for(const [etiqueta,fechas] of justificados)infoL.unshift({tipo:'info',texto:`${etiqueta}: ${fechas.map(diaYFecha).join(', ')}`,detalle:`No se descuenta${etiqueta==='Vacaciones'?'. Si pagas la prima vacacional esta semana, agrégala con «+ Bono / Descuento».':'.'}`,centavos:0});
  if(t.retardos)infoL.push({tipo:'info',texto:`Retardos: ${t.retardos}`,detalle:'No se descuentan.',centavos:0});
  if(e.dias.some(d=>!d.empleado))infoL.push({tipo:'info',texto:'Entró o salió a media semana',detalle:'Revisa si le corresponde la semana completa.',centavos:0});
  const avisos=e.avisos.filter(a=>a!=='sin_jornada').map(a=>TEXTOS_HORAS.aviso[a]||a);
  if(avisos.length)infoL.push({tipo:'info',texto:'Avisos de su asistencia',detalle:avisos.join('. ')+'.',centavos:0});
  if(!s)bloqueos.push('Falta el sueldo semanal');
  if(sinSalario.size)bloqueos.push(sinSalario.has('incapacidad')?'Falta su horario base para calcular el salario del día (faltas, incapacidad, domingo o descanso trabajado)':'Falta su horario base para calcular el salario del día (faltas, domingo o descanso trabajado)');
  // Horas extra: las autorizadas, sin las de un descanso que ya se paga doble.
  const extraMin=Math.max(0,(t.autorizado||0)-excluidos),minDobles=Math.min(extraMin,limite),minTriples=Math.max(0,extraMin-limite);
  // La acordada gana; si no hay, la calculada con el horario base (Fase 5).
  const tarifa=s?.hora_centavos?Number(s.hora_centavos):s?.hora_auto_centavos?Number(s.hora_auto_centavos):0;
  if(extraMin&&!tarifa)bloqueos.push('Falta la tarifa por hora para calcular extras: captura su horario base o una tarifa en su ficha');
  if(extraMin&&e.avisos.includes('semana_cambio_limites'))bloqueos.push('La semana cruza un cambio legal: requiere valoración administrativa de las extras fuera de este cálculo');
  const dobles=tarifa?pagoExtra(minDobles,tarifa,2):0,triples=tarifa?pagoExtra(minTriples,tarifa,3):0;
  const propios=ajustes.filter(a=>a.empleado_id===e.id);
  const bonos=propios.filter(a=>a.tipo!=='descuento').reduce((n,a)=>n+a.centavos,0),descMan=propios.filter(a=>a.tipo==='descuento').reduce((n,a)=>n+a.centavos,0);
  const total=base-faltasCentavos-incapCentavos+dobles+triples+prima+descansos+bonos-descMan;
  if(total<0)bloqueos.push('Los descuentos superan el importe de la semana');
  for(const p of pendientes)bloqueos.push(p.texto);
  const lineas=[
   ...(s?[{tipo:'sueldo',texto:'Sueldo semanal',detalle:salarioDia!==null?`Salario del día: ${mxn(salarioDia)} (${mxn(base)} ÷ ${hb.laborables} días laborables).`:'',centavos:base}]:[]),
   ...faltasL,
   ...incapL,
   ...(extraMin?[{tipo:'extra',texto:`Horas extra: ${hm(extraMin)} h`,centavos:dobles+triples,
    detalle:`Las primeras ${limite/60} h a doble, después a triple${minTriples?` (${hm(minDobles)} h a doble y ${hm(minTriples)} h a triple)`:''}. Tarifa: ${tarifa?`${mxn(tarifa)}/h, ${s?.hora_centavos?'acordada':'calculada'}`:'sin capturar'}.`}]:[]),
   ...primasL,
   ...propios.map(a=>({tipo:a.tipo,concepto:a.concepto,indice:a.indice,texto:`${CATALOGO[a.tipo][a.concepto]}: ${a.motivo}`,centavos:a.tipo==='descuento'?-a.centavos:a.centavos})),
   ...infoL,
  ];
  return {id:e.id,numero:e.numero,nombre:e.nombre,sucursal:e.sucursal,sueldo_id:s?Number(s.id):null,base_centavos:base,hora_centavos:tarifa||null,hora_origen:s?.hora_centavos?'acordada':tarifa?'automatica':null,
   salario_dia_centavos:salarioDia,dias_laborables:hb?.laborables||null,dias_trabajados:e.dias.filter(d=>(d.turnos||[]).length).length,
   faltas,faltas_por_confirmar:faltasPorConfirmar,faltas_centavos:faltasCentavos,incapacidad_dias:incapDias,incapacidad_centavos:incapCentavos,
   extras_minutos:extraMin,extras_dobles_minutos:minDobles,extras_triples_minutos:minTriples,extras_dobles_centavos:dobles,extras_triples_centavos:triples,
   prima_dominical_centavos:prima,descanso_festivo_centavos:descansos,bonos_capturados_centavos:bonos,descuentos_capturados_centavos:descMan,
   // Las columnas de siempre siguen sumando: base + extras + adicionales − descuentos = total.
   adicionales_centavos:bonos+prima+descansos,descuentos_centavos:descMan+faltasCentavos+incapCentavos,total_centavos:total,
   cambios_descanso:cambios,ajustes:propios,lineas,pendientes,notas:[...faltasL,...incapL,...primasL,...infoL].map(l=>l.texto),bloqueos,revisado:revisados.includes(e.id)};
 });
 return {empleados,total_centavos:empleados.reduce((n,e)=>n+e.total_centavos,0),sin_sueldo:empleados.filter(e=>!e.sueldo_id).length,moneda:'MXN'};
}
// ── Descargas ────────────────────────────────────────────────────────────────
// El CSV conserva sus columnas y su orden; las de la Fase 6 van al final.
export function csvPrenomina(r,estado) {
 const filas=[['PRENÓMINA PARA REVISIÓN · NO ES RECIBO DE PAGO'],['Semana',r.semana.lunes,r.semana.domingo],['Estado',estado],['Versión',r.id],
  ['Núm.','Empleado','Base semanal MXN','Extra doble MXN','Extra triple MXN','Adicionales MXN','Descuentos autorizados MXN','Total propuesto MXN','Notas de revisión',
   'Días trabajados','Faltas descontadas','Faltas descontadas MXN','Horas extra','Prima dominical MXN','Descanso o festivo trabajado MXN','Bonos capturados MXN','Descuentos capturados MXN',
   // 1-dic-2026: incapacidad (no se paga: la cubre el IMSS). Al final, como las demás que se agregan.
   'Días de incapacidad','Incapacidad MXN']];
 for(const e of r.empleados)filas.push([e.numero,e.nombre,...['base_centavos','extras_dobles_centavos','extras_triples_centavos','adicionales_centavos','descuentos_centavos','total_centavos'].map(k=>importe(e[k]||0)),(e.notas||e.alertas||[]).join('; '),
  e.dias_trabajados??'',e.faltas??'',importe(e.faltas_centavos||0),hm(e.extras_minutos??((e.extras_dobles_minutos||0)+(e.extras_triples_minutos||0))),importe(e.prima_dominical_centavos||0),importe(e.descanso_festivo_centavos||0),importe(e.bonos_capturados_centavos||0),importe(e.descuentos_capturados_centavos||0),
  e.incapacidad_dias??'',importe(e.incapacidad_centavos||0)]);
 filas.push(['Total propuesto MXN',importe(r.total_centavos)],['Nota',r.motivo],['Alcance','Importes sujetos a revisión administrativa. Sin ISR, IMSS, timbrado ni ejecución de pago.']);
 return String.fromCharCode(0xfeff)+filas.map(f=>f.map(v=>celdaCsv(v,{texto:true})).join(',')).join('\r\n')+'\r\n';
}
const ALCANCE='Preparación para revisión: no incluye impuestos ni timbrado, y no es un recibo fiscal.';
// Las columnas de la tabla de la pantalla, en el mismo orden (Excel y PDF).
const COLUMNAS=[['Núm.',e=>e.numero],['Empleado',e=>e.nombre],['Sueldo semanal',e=>e.base_centavos,1],['Días trabajados',e=>e.dias_trabajados??''],['Faltas',e=>e.faltas??''],
 ['Horas extra',e=>(e.extras_dobles_centavos||0)+(e.extras_triples_centavos||0),1],['Bonos',e=>e.adicionales_centavos||0,1],['Descuentos',e=>e.descuentos_centavos||0,1],['Total a pagar',e=>e.total_centavos||0,1]];
const xml=v=>String(v??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c])).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,'');
/** Excel (.xlsx) de una hoja: un renglón por empleado y la columna «Firma de recibido». */
export async function xlsxPrenomina(r,estado,{negocio=''}={}) {
 const {default:Zip}=await import('adm-zip');
 const letra=i=>String.fromCharCode(65+i);
 const celda=(ref,v,{dinero=false,negrita=false}={})=>typeof v==='number'&&dinero?`<c r="${ref}" s="${negrita?3:1}"><v>${(v/100).toFixed(2)}</v></c>`
  :typeof v==='number'?`<c r="${ref}"${negrita?' s="2"':''}><v>${v}</v></c>`:`<c r="${ref}" t="inlineStr"${negrita?' s="2"':''}><is><t xml:space="preserve">${xml(v)}</t></is></c>`;
 const renglones=[];const fila=(celdas)=>{const n=renglones.length+1;renglones.push(`<row r="${n}">${celdas.map((c,i)=>c===null?'':celda(letra(i)+n,c[0],c[1])).join('')}</row>`);};
 fila([[`Prenómina · ${negocio}`.trim(),{negrita:true}]]);fila([[`Semana del ${textoSemana(r.semana.lunes,r.semana.domingo)}`]]);fila([[`Versión ${r.id} · ${estado}`]]);fila([]);
 fila([...COLUMNAS.map(c=>[c[0],{negrita:true}]),['Firma de recibido',{negrita:true}]]);
 for(const e of r.empleados)fila([...COLUMNAS.map(c=>[c[1](e),{dinero:!!c[2]}]),['']]);
 fila([null,['Total a pagar',{negrita:true}],null,null,null,null,null,null,[r.total_centavos||0,{dinero:true,negrita:true}]]);fila([]);fila([[ALCANCE]]);
 const zip=new Zip();
 const poner=(ruta,texto)=>zip.addFile(ruta,Buffer.from('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'+texto,'utf8'));
 poner('[Content_Types].xml','<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>');
 poner('_rels/.rels','<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>');
 poner('xl/workbook.xml','<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Prenómina" sheetId="1" r:id="rId1"/></sheets></workbook>');
 poner('xl/_rels/workbook.xml.rels','<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>');
 poner('xl/styles.xml','<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="&quot;$&quot;#,##0.00"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="4"><xf/><xf numFmtId="164" applyNumberFormat="1"/><xf fontId="1" applyFont="1"/><xf numFmtId="164" fontId="1" applyNumberFormat="1" applyFont="1"/></cellXfs></styleSheet>');
 poner('xl/worksheets/sheet1.xml',`<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cols><col min="1" max="1" width="7" customWidth="1"/><col min="2" max="2" width="30" customWidth="1"/><col min="3" max="9" width="15" customWidth="1"/><col min="10" max="10" width="28" customWidth="1"/></cols><sheetData>${renglones.join('')}</sheetData></worksheet>`);
 return zip.toBuffer();
}
/** El HTML de los recibos para firma (se imprime a PDF sin JavaScript ni red): una hoja por empleado. */
export function htmlRecibos(r,estado,{negocio=''}={}) {
 const e=escaparHtml,semana=textoSemana(r.semana.lunes,r.semana.domingo);
 const recibo=x=>{
  const lineas=(x.lineas||[]).filter(l=>l.centavos||l.tipo==='falta'||l.tipo==='descanso'||l.tipo==='incapacidad');
  return `<section class="recibo"><header><div><b>${e(negocio)}</b>${x.sucursal&&x.sucursal!==negocio?` · ${e(x.sucursal)}`:''}</div><div>Semana del ${e(semana)}</div></header>
  <h1>${e(x.nombre)} <span>#${e(x.numero)}</span></h1>
  <table><tbody>${lineas.map(l=>`<tr><td>${e(l.texto)}${l.detalle?`<small>${e(l.detalle)}</small>`:''}</td><td class="n">${l.centavos?e(mxn(l.centavos)):'—'}</td></tr>`).join('')}</tbody>
  <tfoot><tr><td>Total a pagar</td><td class="n">${e(mxn(x.total_centavos||0))}</td></tr></tfoot></table>
  <p class="recibi">Recibí ${e(mxn(x.total_centavos||0))} por la semana del ${e(semana)}.</p>
  <div class="firma"><div>Firma de recibido</div><div>Fecha</div></div>
  <p class="nota">${e(ALCANCE)} Versión ${e(r.id)} · ${e(estado)}.</p></section>`;
 };
 return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>Recibos de prenómina</title><style>
 body{font-family:'Liberation Sans',Arial,Helvetica,sans-serif;color:#111;font-size:11px;margin:0}
 .recibo+.recibo{break-before:page}header{display:flex;justify-content:space-between;color:#444;border-bottom:1px solid #999;padding-bottom:6px}
 h1{font-size:18px;margin:14px 0 10px}h1 span{color:#666;font-weight:normal;font-size:13px}
 table{width:100%;border-collapse:collapse}td{padding:6px 4px;border-bottom:1px solid #ddd;vertical-align:top}td small{display:block;color:#555;font-size:9.5px;margin-top:2px}
 .n{text-align:right;white-space:nowrap}tfoot td{font-weight:bold;font-size:13px;border-top:2px solid #111;border-bottom:0}
 .recibi{margin:26px 0 40px}.firma{display:flex;gap:40px}.firma div{flex:1;border-top:1px solid #111;padding-top:4px;color:#444}.firma div+div{flex:0 0 30%}
 .nota{margin-top:28px;color:#666;font-size:8.5px}</style></head><body>${r.empleados.map(recibo).join('')}</body></html>`;
}
