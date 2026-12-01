# Personal: textos revisados en la Fase 7

Fase 7 del rediseño de Personal (30-nov-2026). Esta es la tabla de textos que pidió el dueño, con el texto de antes y el de ahora. Hay tres criterios:

- Se dice «horario» donde se decía «jornada». La excepción es el tipo de jornada, que es el término de la ley.
- Se dice «aplica» donde se decía «rige» o «vigente».
- No se usan palabras internas, como «checador» para la pantalla o «calendario».

Los ejemplos de horas y fechas son ilustrativos.

## Horario base (Equipo › ⋯ › Cambiar horario, y Horarios › Cambiar horario base)

| Dónde | Antes | Ahora |
|---|---|---|
| Tipo | Lista «Tipo de jornada *» para elegir Diurna, Nocturna o Mixta | «Tipo de jornada: Mixta», calculado solo, con su porqué: «El viernes trabaja 2 h entre las 20:00 y las 6:00 (menos de 3 h 30 min).» |
| Tipo guardado distinto | — | «Su horario guardado dice "Diurna"; al guardar queda "Mixta".» |
| Fecha | «Vigente desde *» | «¿Desde cuándo aplica? *», con hoy por defecto |
| Ayuda de un cambio | «Un cambio rige de esta fecha en adelante; la jornada anterior se conserva para los días pasados.» | «Los días anteriores no se modifican.» |
| Ayuda del primer horario | «Primera jornada: puede regir desde su fecha de ingreso.» (y la fecha empezaba en el ingreso) | «Los días anteriores no se modifican. Es su primer horario: si ya trabajaba aquí, puede aplicar desde su ingreso.» y el botón «Desde su ingreso (5 ene 2026)» |
| Encabezado | «Vigente: Diurna desde 6 nov…» | «Ahora: Diurna desde 6 nov…» |
| Sin horario | «Todavía no tiene jornada asignada.» | «Todavía no tiene horario base.» |
| Error de fecha | «Escribe desde qué fecha rige la jornada.» | «Elige desde cuándo aplica el horario.» |
| Error de fecha pasada | «Un cambio de jornada rige de hoy en adelante: elige hoy o una fecha posterior.» | «Un cambio de horario aplica de hoy en adelante (los días anteriores no se modifican): elige hoy o una fecha posterior.» |
| Error a. m. / p. m. | «El viernes la salida (03:00) es antes que la entrada (08:00): una jornada diurna no pasa de la medianoche. Si sale por la tarde, revisa que diga p.m. …» (solo en diurnas) | «El viernes el turno de 08:00 a 03:00 terminaría al día siguiente y duraría 19 h. Si sale por la tarde, revisa que diga p.m. (las 3 de la tarde son las 15:00).» (cualquier turno de más de 12 h que cruce la medianoche) |
| Error al tipo | «Elige el tipo de jornada.» | Ya no existe |
| Errores al cargar o guardar | «…cargar la jornada», «…guardar la jornada» | «…cargar el horario», «…guardar el horario» |
| Servidor, empleado de baja | «…reactívalo para cambiar su jornada» | «…reactívalo para cambiar su horario» |
| Servidor, choque con cambios | «La jornada se cruza con el calendario entre…» | «El horario se cruza con los cambios de Horarios entre…» |
| Servidor, ausencia | «La jornada cambiaría una ausencia aprobada. Ajusta primero el periodo desde Ausencias.» | «El horario cambiaría una ausencia aprobada. Ajusta primero el periodo desde Permisos y vacaciones.» |
| Ficha › Horario | «Diurna · vigente desde el 6 nov» | «Diurna · aplica desde el 6 nov» |

## Horarios (semana)

| Dónde | Antes | Ahora |
|---|---|---|
| Cambio de un día | Lista «Tipo de jornada» | «Tipo de jornada: Diurna (se calcula solo con las horas)» |
| Cambiar solo esta semana | Lista «Tipo de jornada» | Igual que el cambio de un día. Con un turno de más de 12 h que cruza la medianoche, avisa del a. m. / p. m. y no deja guardar. |
| Servidor, a. m. / p. m. | «La salida está antes de la entrada. Revisa a.m./p.m. o elige nocturna o mixta si termina al día siguiente.» | El mismo aviso que el horario base |
| Servidor, horas | «Indica el tipo y las horas de entrada y salida…» | «Indica las horas de entrada y salida…» |
| Cambiar horario base | «Un cambio rige de la fecha que elijas en adelante; las semanas pasadas se conservan.» | «Un cambio aplica desde la fecha que elijas; los días anteriores no se modifican.» |
| Pie de la tabla | «Los días anteriores, las jornadas ya iniciadas y las ausencias aprobadas se conservan.» | «Los días anteriores, los turnos ya empezados y las ausencias aprobadas no se modifican.» |
| Solo consulta | «…El checador sigue usando los turnos guardados.» | «…La tablet sigue usando los turnos guardados.» |
| Límite | «Selecciona hasta 50 personas por operación.» | «Selecciona hasta 50 personas a la vez.» |

## Sueldos (Cambiar sueldo y Capturar sueldos)

| Dónde | Antes | Ahora |
|---|---|---|
| Fecha por omisión | El lunes de esta semana | Hoy |
| Ayuda | «Aplica desde el lunes 30 nov. Los sueldos van por semana, de lunes a domingo.» | «Aplica a toda la semana del lunes 30 nov (de lunes a domingo). Las semanas anteriores no se modifican.» |
| Errores | «Elige la semana en que empieza a aplicar.» / «Elige desde qué semana aplica(n).» | «Elige desde cuándo aplica(n).» |

## Asistencia

| Dónde | Antes | Ahora |
|---|---|---|
| Etiqueta | «Sin jornada» | «Sin horario» |
| Etiqueta | «Fuera de jornada 0:30» | «Fuera de horario 0:30» |
| Extra autorizada | «…checó 0:30 fuera de su jornada» | «…checó 0:30 fuera de su horario» |
| Origen del día | «Turno del calendario» / «Descanso del calendario» | «Turno por cambio de horario» / «Descanso por cambio de horario» |
| Aviso | «La jornada de la semana pasa del máximo legal.» | «Las horas de la semana pasan del máximo legal.» |
| Casillas | «Sin jornada asignada» / «Jornada parcial» / «Jornada completa» | «Sin horario base» / «Día incompleto» / «Día completo» |
| Detalle del día | «Jornada: 08:00 a 16:00. Horas trabajadas…» | «Horario: 08:00 a 16:00. Horas trabajadas…» |
| Semana en curso | «…Una falta se marca cuando termina la jornada.» | «…Una falta se marca cuando termina su turno.» |
| Cuenta | «Falta asignar jornada» | «Falta su horario base» |
| Error | «No se pudo cargar el checador» | «No se pudo cargar la asistencia» |

## Prenómina (y el cierre en Asistencia)

| Dónde | Antes | Ahora |
|---|---|---|
| Pendientes del cierre | «Antes de cerrar la semana: 1 empleados con turnos incompletos.» | «Antes de cerrar la semana: 1 empleado con turnos incompletos.» (también al fallar el cierre) |
| Pendiente | «… empleados sin jornada asignada» | «… empleados sin horario base» |
| Pendiente | «… solicitudes de ausencia pendientes de resolver» | «… solicitudes de permiso o vacaciones sin resolver» |
| Servidor, prenómina sin cierre | «Cierra y aprueba la semana en Checador antes de preparar la prenómina» | «Cierra la semana (paso 2) antes de preparar la prenómina» |

## Equipo

| Dónde | Antes | Ahora |
|---|---|---|
| Sucursal | «Principal» | El nombre del negocio (el de Obispado, el de Acuña…) |
| Título | «Configuración del checador» | «Configuración de las tablets» |
| Dar de baja | «Fecha efectiva *» | «Fecha de la baja *» |
| Historial | «…(antes: sin jornada)» | «…(antes: sin horario)» |

## Tablet («Revisar mi semana anterior»)

| Dónde | Antes | Ahora |
|---|---|---|
| Cada día | «7:45 h computables» | «7:45 h trabajadas» |
| Total | «Total: 40:00 h computables. El descanso se paga.» | «Total: 40:00 h trabajadas. El descanso se paga.» |
| Origen del día | «· Calendario» | «· Cambio de horario» |
| Dónde está | «Restaurante · Principal · Tablet Caja» | «Restaurante · Tablet Caja». La sucursal sin nombre propio no se repite. |

## Lo que no cambió, a propósito

- «Expediente» e «incidencias»: son palabras del dueño y del trabajo diario.
- Los textos de la exportación legal del registro de asistencia, como «Sin jornada asignada» y el nombre guardado de la sucursal. Su formato y sus reglas están fuera del alcance.
- «Tipo de jornada»: es el término de la LFT. Ahora se calcula, pero conserva el nombre.
