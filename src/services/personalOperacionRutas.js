import { listarAusencias, obtenerAusencia, crearAusencia, resolverAusencia, saldoVacaciones, moverVacaciones } from './ausenciasPersonal.js';
import { cambiarCierre, descargarCierre } from './cierrePersonal.js';
import { leerPase } from './checadorService.js';
import { calendarioDeSemana, guardarCalendario, prepararCopiaCalendario, historialCalendario, exportarCalendario } from './calendarioPersonal.js';
import { diagnosticoHorarioBase, restaurarHorarioBase } from './horarioBaseService.js';
import { leerSueldos, guardarSueldo, previsualizarPrenomina, prepararPrenomina, descargarPrenomina } from './prenominaPersonal.js';
import { leerPoliticaVacaciones,guardarPoliticaVacaciones,reconciliarVacaciones,iniciarVacacionesAutomaticas } from './vacacionesPersonal.js';

export function registrarOperacionPersonal(app,{puertas,manejar,conTablet,descargar}) {
 iniciarVacacionesAutomaticas();
 app.get('/api/personal/vacaciones/automaticas/:empleadoId',...puertas,manejar(async(req,res)=>res.json(await leerPoliticaVacaciones(req.negocioId,req.params.empleadoId))));
 app.post('/api/personal/vacaciones/automaticas',...puertas,manejar(async(req,res)=>{const r=await guardarPoliticaVacaciones(req.negocioId,req.body,{actorId:req.usuarioId});res.status(r.repetida?200:201).json(r);}));
 app.post('/api/personal/vacaciones/automaticas/:empleadoId/actualizar',...puertas,manejar(async(req,res)=>res.json(await reconciliarVacaciones(req.negocioId,req.params.empleadoId))));
 app.get('/api/personal/sueldos/:empleadoId',...puertas,manejar(async(req,res)=>res.json(await leerSueldos(req.negocioId,req.params.empleadoId))));
 app.post('/api/personal/sueldos',...puertas,manejar(async(req,res)=>{const r=await guardarSueldo(req.negocioId,req.body,{actorId:req.usuarioId});res.status(r.repetida?200:201).json(r);}));
 app.post('/api/personal/prenomina/vista',...puertas,manejar(async(req,res)=>res.json(await previsualizarPrenomina(req.negocioId,req.body))));
 app.post('/api/personal/prenomina',...puertas,manejar(async(req,res)=>{const r=await prepararPrenomina(req.negocioId,req.body,{actorId:req.usuarioId});res.status(r.repetida?200:201).json(r);}));
 app.get('/api/personal/prenomina/:id.csv',...puertas,manejar(async(req,res)=>descargar(res,await descargarPrenomina(req.negocioId,req.params.id),'text/csv; charset=utf-8')));
 // Fase 6: el Excel para pagar y los recibos para firma (PDF). El CSV de siempre no cambia.
 app.get('/api/personal/prenomina/:id.xlsx',...puertas,manejar(async(req,res)=>descargar(res,await descargarPrenomina(req.negocioId,req.params.id,'xlsx'),'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')));
 app.get('/api/personal/prenomina/:id.pdf',...puertas,manejar(async(req,res)=>descargar(res,await descargarPrenomina(req.negocioId,req.params.id,'pdf'),'application/pdf')));
 app.get('/api/personal/calendario',...puertas,manejar(async(req,res)=>res.json(await calendarioDeSemana(req.negocioId,{semana:req.query.semana}))));
 app.post('/api/personal/calendario',...puertas,manejar(async(req,res)=>{const r=await guardarCalendario(req.negocioId,req.body,{actorId:req.usuarioId});res.status(r.repetida?200:201).json(r);}));
 app.post('/api/personal/calendario/copiar',...puertas,manejar(async(req,res)=>res.json(await prepararCopiaCalendario(req.negocioId,req.body))));
 app.get('/api/personal/calendario/historial',...puertas,manejar(async(req,res)=>res.json(await historialCalendario(req.negocioId,req.query))));
 // Fase 3: el horario base contra los cambios por fecha (diagnóstico de solo lectura; restaurar nace apagado).
 app.get('/api/personal/calendario/diagnostico',...puertas,manejar(async(req,res)=>{res.set('Cache-Control','no-store');res.json(await diagnosticoHorarioBase(req.negocioId,{semana:req.query.semana}));}));
 app.post('/api/personal/calendario/restaurar',...puertas,manejar(async(req,res)=>{const r=await restaurarHorarioBase(req.negocioId,req.body,{actorId:req.usuarioId});res.status(r.repetida?200:201).json(r);}));
 app.get('/api/personal/calendario.csv',...puertas,manejar(async(req,res)=>descargar(res,await exportarCalendario(req.negocioId,{semana:req.query.semana}),'text/csv; charset=utf-8')));
 app.get('/api/personal/ausencias',...puertas,manejar(async(req,res)=>{
  res.json(await listarAusencias(req.negocioId,{estado:req.query.estado,empleadoId:req.query.empleado_id,antes:req.query.antes}));
 }));
 app.post('/api/personal/ausencias',...puertas,manejar(async(req,res)=>{
  const r=await crearAusencia(req.negocioId,req.body,{actorId:req.usuarioId});res.status(r.repetida?200:201).json(r);
 }));
 app.get('/api/personal/ausencias/:id',...puertas,manejar(async(req,res)=>{
  res.json(await obtenerAusencia(req.negocioId,req.params.id));
 }));
 app.post('/api/personal/ausencias/:id/resolver',...puertas,manejar(async(req,res)=>{
  res.status(201).json(await resolverAusencia(req.negocioId,req.params.id,req.body,{actorId:req.usuarioId}));
 }));
 app.get('/api/personal/vacaciones/saldo',...puertas,manejar(async(req,res)=>{
  res.json(await saldoVacaciones(req.negocioId,req.query.empleado_id,req.query.anio));
 }));
 app.post('/api/personal/vacaciones/movimientos',...puertas,manejar(async(req,res)=>{
  const r=await moverVacaciones(req.negocioId,req.body,{actorId:req.usuarioId});res.status(r.repetida?200:201).json(r);
 }));
 app.post('/api/personal/checador/cierres',...puertas,manejar(async(req,res)=>{
  res.json(await cambiarCierre(req.negocioId,req.body,{actorId:req.usuarioId}));
 }));
 app.get('/api/personal/checador/cierres/:id.csv',...puertas,manejar(async(req,res)=>{
  descargar(res,await descargarCierre(req.negocioId,req.params.id),'text/csv; charset=utf-8');
 }));
 const quien=req=>({dispositivoId:req.dispositivo.id,empleadoId:leerPase(req.dispositivo,req.body?.pase)});
 app.post('/api/checador/ausencias/listar',...conTablet,manejar(async(req,res)=>{
  res.json(await listarAusencias(req.negocioId,{empleadoId:quien(req).empleadoId}));
 }));
 app.post('/api/checador/ausencias',...conTablet,manejar(async(req,res)=>{
  const r=await crearAusencia(req.negocioId,req.body,quien(req));res.status(r.repetida?200:201).json(r);
 }));
 app.post('/api/checador/ausencias/:id/cancelar',...conTablet,manejar(async(req,res)=>{
  res.status(201).json(await resolverAusencia(req.negocioId,req.params.id,{...req.body,accion:'cancelada'},quien(req)));
 }));
 app.post('/api/checador/vacaciones/saldo',...conTablet,manejar(async(req,res)=>{
  res.json(await saldoVacaciones(req.negocioId,quien(req).empleadoId,req.body?.anio));
 }));
}
