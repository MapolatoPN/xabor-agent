// Fase 7 del rediseño de Personal (30-nov-2026): la sucursal se muestra con su
// nombre real, «nunca "Principal"» (pedido del dueño).
//
// La primera sucursal de un negocio nace como «Principal» (alta en Superadmin)
// o «Sucursal principal» (registro del plan Básico). En pantalla eso no dice
// en qué restaurante se está, así que en su lugar se muestra el nombre del
// negocio (el de Obispado, el de Acuña…). Una sucursal con nombre propio se
// muestra tal cual.
//
// Solo cambia lo que se MUESTRA en Personal y en la tablet: la base no se toca,
// la bitácora guarda el nombre como está y la exportación legal del registro
// de asistencia (exportacionService.js) entrega el nombre guardado.

export const NOMBRES_GENERICOS = ['principal', 'sucursal principal'];

/**
 * Expresión SQL con el nombre que se muestra de la sucursal `alias` (una fila
 * de `sucursales`). Con un LEFT JOIN sin sucursal da NULL, igual que antes.
 */
export function sqlNombreSucursal(alias = 's') {
  if (!/^[a-z_][a-z0-9_]*$/i.test(alias)) throw new Error('Alias de sucursal no válido');
  const genericos = NOMBRES_GENERICOS.map((n) => `'${n}'`).join(', ');
  return `(CASE WHEN lower(btrim(${alias}.nombre)) IN (${genericos})
     THEN COALESCE((SELECT NULLIF(btrim(neg.nombre), '') FROM negocios neg WHERE neg.id = ${alias}.negocio_id), ${alias}.nombre)
     ELSE ${alias}.nombre END)`;
}
