// Reconstruye la relación laboral desde su bitácora inmutable. Una reactivación
// abre otro periodo: nunca convierte en faltas el tiempo entre baja y reingreso.
export function periodosLaborales(empleado, eventos = []) {
  let inicio = empleado.fecha_ingreso || '2000-01-01';
  const periodos = [];
  for (const ev of eventos) {
    if (ev.tipo === 'baja') {
      const fin = ev.cambios?.fecha || ev.fecha;
      if (inicio && fin) periodos.push({ desde: inicio, hasta: fin });
      inicio = null;
    } else if (ev.tipo === 'reactivacion') {
      if (!inicio) inicio = ev.cambios?.fecha || ev.fecha;
    }
  }
  if (inicio) periodos.push({ desde: inicio, hasta: empleado.estatus === 'baja' ? empleado.baja_fecha : null });
  return periodos;
}
export const empleadoEnFecha = (fecha, periodos) => periodos.some(p => fecha >= p.desde && (!p.hasta || fecha < p.hasta));
