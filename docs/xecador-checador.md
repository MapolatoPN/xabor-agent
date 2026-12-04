# Xecador · checador digital (registro electrónico de jornada)

Módulo `personal` de Xabor. Lo administra solo el administrador de cada negocio
(el Superadmin no tiene acceso). Meta del dueño: A, B1, B2, B3 y B6 listos antes
del 1 de enero de 2027; B4 y B5 después. Piloto en Acuña.

## Fases

| Fase | Qué es | Migración |
|---|---|---|
| A | Catálogo completo del empleado: sucursal, fecha de ingreso, NSS, jornada con vigencia, PIN (solo hash), baja con motivo de catálogo, versión del expediente | 128 |
| B1 | Tablet autorizada por sucursal, checadas de solo inserción, PIN en pausa temporal con aviso, foto opcional | 129 |
| B2 | Correcciones: evento nuevo con motivo, autor y fecha; la checada original no se toca | 130 |
| B3 | Sin conexión: la tablet guarda y sincroniza; hora del servidor con reloj monotónico; PIN verificado al sincronizar. Además: IP de cada checada contra la habitual de la sucursal, «Para revisar» con «Revisada», aviso de empleados activos sin PIN | 131 |
| B6 | Exportación básica por empleado y periodo (CSV y PDF) con eventos, correcciones y aceptación; formato con versión | (sin migración) |
| Solo PIN | La tablet pide solo el PIN, sin el número de empleado; cada PIN es único en el negocio y lejos de los demás | 132 |
| Secuencia | La red de cada tablet es solo un dato; en descanso solo se puede terminar el descanso; «Para revisar» trae los turnos que no cuadran, con «Revisada» | 133 |
| Botones por turno | «Salida» primero y más grande pasada la mayor parte del turno; un descanso abierto más de 4 h termina el turno; el resumen CSV dice las alertas | (sin migración) |
| B4 | Horas y faltas: cada día contra la jornada que regía, fuera de jornada solo con extra autorizada, retardos sin tolerancia, faltas justificables, dobles y triples, máximo semanal por fecha | 138 |
| PIN + cara | Tras el PIN, la tablet compara la cara con la registrada (con consentimiento); si no coincide, se registra igual y queda para revisar. Ver `docs/xecador-cara.md` | 134 |
| B5 | Aceptación o desacuerdo del empleado en la tablet, con versión y comentario | 167 |
| B5 por enlace | Lo mismo desde el teléfono del empleado: un enlace por empleado y semana, con su PIN. Ver «Aceptar la semana por enlace» | 182 |

## Orden de despliegue

Las migraciones van en el runner del Pre-Deploy (`scripts/predeploy-run-032-033.mjs`)
en orden: 127 → 128 → 129 → 130 → 131 → 132 → 133 → 134 → 138 → 167. Cada predeploy necesita a la
anterior y falla cerrado si no está (la 138 pide las tablas de jornadas y
checadas). Para revertir: primero el código y después
las migraciones en orden inverso (134 → 133 → 132 → 131 → 130 → 129 → 128); cada reversa se
niega a correr si ya hay datos que se perderían. La 132 no guarda nada que no
se pueda reconstruir: el código anterior no la usa, así que basta revertir el
código para volver a número + PIN. La 133 tampoco estorba al código anterior
(no la lee): revertir el código basta; su reversa solo hace falta para quitar
la tabla, y se niega si ya hay alertas marcadas «Revisada». La 138 igual: el
código anterior no la lee, y su reversa se niega si ya hay ajustes guardados.

## Solo con el PIN (132)

Decisión del dueño del 7-nov-2026: el número de empleado sobraba en la tablet.

- **Cómo se reconoce.** Junto al hash del PIN (scrypt, con sal propia) el
  servidor guarda un índice: el HMAC del PIN con una llave propia, atado al
  negocio. La base lo hace único por negocio, contando las bajas: dos
  empleados nunca comparten PIN y el de alguien que se fue no se le da a otro.
- **PIN nuevo.** Siempre de 6 dígitos y no trivial. Se descarta si él o lo que
  se teclea por error al escribirlo (un dígito distinto, dos vecinos
  volteados) ya es de otro empleado: un dedazo da «PIN incorrecto», nunca la
  checada de un compañero.
- **PIN anteriores.** Los generados antes de la 132 no traen índice: se
  reconocen comparando con su hash y reciben su índice la primera vez que el
  empleado checa. No hay que repartir PIN nuevos. Lo mismo pasa si cambia el
  secreto del servidor (cada índice lleva la huella de su llave).
- **Intentos fallidos.** Un PIN equivocado no es de nadie: lo frena la pausa de
  la tablet (muchos fallos en poco tiempo → un minuto en pausa y aviso).
- **Sin conexión.** La tablet no sabe de quién es el PIN (no guarda nada de los
  empleados): el empleado elige qué registra y el servidor lo reconoce al
  sincronizar. Un PIN que no es de nadie no tiene a quién registrarse: queda
  un aviso con la hora y la tablet, y el administrador la agrega con una
  corrección.
- **Tablets con la página anterior.** El servidor sigue aceptando número + PIN
  (y las checadas que ya estaban en su cola) con las reglas de antes.

Las reglas de cada tabla (CHECK y llaves) van fuera del `CREATE TABLE`: si
alguna falta, volver a aplicar la migración la repone (con el mismo nombre).

## Sin conexión (B3)

Decisiones del dueño del 6 y 7-nov-2026. Una checada guardada sin internet
**nunca se pierde**: lo dudoso se registra igual y queda «para revisar».

- **Hora.** No se confía en el reloj de la tablet. Cada respuesta del servidor
  trae su hora firmada para esa tablet; sin internet, la tablet mide el tiempo
  transcurrido con su reloj monotónico (`performance.now()`). Al sincronizar,
  la hora oficial es esa referencia más el transcurrido. La hora del reloj de
  la tablet se guarda aparte: si difiere más de 2 minutos, «reloj desfasado».
  Sin referencia válida (la tablet se reinició sin internet), se usa la de la
  tablet y se marca «sin hora del servidor».
- **PIN.** Se verifica al sincronizar. La tablet lo cifra en el momento con la
  llave pública del servidor (ECDH P-256 + HKDF + AES-GCM, atado a la clave de
  esa checada) y no lo puede volver a leer. Un PIN que no es —o una
  confirmación que ya no se puede verificar— se registra con «PIN no válido» y
  aviso al administrador. Un número que no es de nadie no tiene a quién
  registrarse: queda el aviso. La respuesta a la tablet es la misma en todos
  los casos.
- **Orden.** Sin conexión no se exige el orden del turno (pudo checar en otra
  tablet mientras tanto); la vista del día marca lo que quedó fuera de orden.
- **IP.** Cada checada guarda la suya, pero es **solo un dato** (10-nov-2026):
  quien checa lo dice el token de la tablet, no la IP. Ver «Secuencia (133)».
- **«Para revisar».** Junta lo marcado (reloj desfasado, sin hora del servidor,
  PIN no válido, otra sucursal, empleado de baja, sin foto) y los turnos que no
  cuadran. El administrador lo corrige desde el día si hace falta y lo marca
  «Revisada» con una nota: una sola vez, con autor, de solo inserción.

## Secuencia (133)

Pedido de Mario del 10-nov-2026, por tres casos reales: una tablet marcaba
«IP distinta» checada sí y checada no; un empleado checó Inicio de descanso y
Salida en el mismo minuto; otro checó Salida y 17 minutos después Entrada.

- **Red de la tablet.** La habitual se aprende **por tablet** (no por
  sucursal: dos tablets de la misma sucursal pueden estar en redes distintas)
  y se compara la **red** (/24 en IPv4, /64 en IPv6), no la IP exacta: el
  módem cambia el último número sin que nada raro pase. Sigue haciendo falta
  un mínimo de 5 checadas en 14 días. Una red distinta se anota en la checada
  («Otra red», en gris, con la IP en el detalle del día), pero **no** la manda
  a «Para revisar» ni sale en la exportación. Las checadas que ya estaban
  marcadas con la regla anterior no se tocan (son de solo inserción): se
  filtran al leer.
- **Tablet.** Ofrece solo lo que toca según la última checada: sin checadas o
  ya salió, Entrada; trabajando, Inicio de descanso y Salida; en descanso,
  **solo** Fin de descanso. El servidor lo exige (409 `ACCION_NO_VALIDA`). El
  nombre va en grande al confirmar y la acción registrada en grande y con su
  color al terminar. Sin conexión siguen los cuatro botones (no se sabe la
  última checada); lo que no cuadre lo muestra «Para revisar».
- **Botones según el turno (14-nov-2026, primera semana en Acuña).** Al salir
  se tocaba «Inicio de descanso», que iba arriba, y a la mañana siguiente la
  tablet solo ofrecía «Fin de descanso»: la entrada del día quedaba como
  regreso de un descanso de 16 h. Ahora (`src/services/turnoChecador.js`):
  - Trabajando, a media mañana los dos botones van iguales. Pasadas 6 h de la
    entrada, o con un descanso ya tomado en el turno, el servidor manda
    `destacada: 'salida'` y la tablet pone «Salida» primero y más grande, y el
    descanso más chico. `sugerida` no cambia (la usa la página anterior).
  - Un inicio de descanso de hace más de 4 h ya no es un descanso: el turno se
    da por terminado sin salida, como a las 16 h. La tablet ofrece Entrada,
    avisa que el turno anterior quedó sin cerrar (`turno_sin_cerrar`) y el
    administrador recibe el aviso de siempre; ese turno queda en «Para
    revisar» como descanso sin cerrar y sin salida. Un turno partido con un
    descanso de más de 4 h no cabe en esta regla.
  - La misma regla la usan las alertas, la vista del día (fuera de orden) y el
    resumen, así que las checadas que ya pasaron así se ven como dos turnos que
    hay que corregir, no como uno de 32 h.
- **Alertas** (`src/services/alertasSecuencia.js`, puro). Se calculan al leer,
  sobre lo que cuenta (correcciones aplicadas, sin lo anulado) y en el orden de
  la hora real, así que lo que llega tarde o desordenado sin conexión se
  acomoda solo. Turno sin salida (16 h después de su última checada, o 4 h en
  un descanso sin cerrar, la regla de la tablet, u otra entrada), descanso sin cerrar, la misma checada dos
  veces en menos de 2 minutos, turno de más de 12 horas, salió y volvió a
  entrar en menos de 1 hora («¿era un descanso?»), sin entrada y fin de
  descanso sin inicio.
- **Qué se hace con una alerta.** «Ver día» y corregir con el flujo de siempre
  (agregar la salida que faltó, anular la repetida…): la alerta se quita sola
  y la checada original no cambia. Si lo que pasó es real (un doble turno, un
  permiso), «Revisada» con nota: se guarda en `xecador_revisiones_secuencia`
  (una por alerta, con autor, de solo inserción). Solo se puede marcar una
  alerta que exista en ese momento (409 `ALERTA_YA_NO_ESTA` si ya se corrigió).
  La alerta se identifica por su motivo y su checada ancla (`c:<id>` o
  `a:<id>` de una agregada).

## Exportación (B6)

Checador → «Exportar registro». Solo lee: no escribe nada en la base.

- **Qué sale.** Cada checada de la tablet (en línea y sin conexión), cada
  checada agregada por el administrador y, debajo de cada una, sus
  correcciones con motivo, autor y fecha. Se ven las dos: lo original y lo que
  cuenta. Lo anulado sigue saliendo, marcado. También lo que quedó para
  revisar, su revisión y lo fuera de orden.
- **Periodo.** Días completos en la zona horaria configurada del negocio,
  «hasta» incluido; el cambio de horario lo resuelve la zona. Una checada que
  una corrección movió fuera del periodo sale por su hora original.
- **CSV.** De un empleado o de todos los que tienen algo en el periodo (con
  las bajas), hasta un año. Una fila por checada, agregada o corrección; UTF-8
  con BOM (Excel lee los acentos) y lo escrito por una persona no se abre como
  fórmula.
- **PDF.** De un empleado, hasta tres meses, agrupado por semana. Se imprime
  con Chromium sin JavaScript y sin red: solo con lo que trae la página.
- **Resumen (CSV, 7-nov-2026, pedido de Mario).** Para leerlo, no para una
  inspección: un renglón por turno con fecha, día, número, empleado, entrada,
  descansos, salida, horas trabajadas y observaciones en palabras sencillas
  («Sin salida», «En turno», «Corregida por el administrador», «Para revisar:
  …»). Usa lo que CUENTA (correcciones aplicadas, sin lo anulado). Un turno va
  de la entrada a la salida; lo que llega más de 16 h después de su última
  checada, o más de 4 h después de un descanso sin cerrar, ya es otro turno (la
  regla de la tablet). Desde el 14-nov-2026 también dice las alertas de
  secuencia que no se ven en sus columnas («Turno de más de 12 h», «Salió y
  volvió a entrar en menos de 1 h», «Checada repetida»), salvo las marcadas
  como revisadas. Cada turno es del día de su
  primera checada; para no partir un turno de noche se mira lo que cuenta 7
  días antes y 2 días después del periodo. Horas = salida − entrada −
  descansos, con tiempo real (el cambio de horario no suma ni resta una hora);
  si falta la entrada, la salida o el inicio de un descanso, va vacío y la
  observación lo dice. Sin versión ni lo original: eso es el registro.
- **Aceptación.** El registro completo y el PDF reflejan la respuesta de cada
  semana: sin respuesta, aceptada, pide una corrección o requiere nueva aceptación.
- **Sin cálculos de jornada.** El resumen suma el tiempo de cada turno, pero no
  calcula extras, retardos ni faltas contra la jornada asignada: eso está en
  «Horas de la semana» (B4, abajo).
- **Formato.** Todo lo que decide cómo se ve el archivo vive en
  `src/services/exportacionFormato.js` (textos, columnas del CSV y diseño del
  PDF), con su `VERSION` (hoy `xecador-registro-2`) en cada fila y en cada
  hoja. Cuando la STPS publique las disposiciones generales se cambia ese
  archivo y se sube la versión; `exportacionService.js` solo junta los datos.
- **Rutas.** `GET /api/personal/checador/exportar.csv` y `exportar.pdf`, con
  `desde`, `hasta` (AAAA-MM-DD) y `empleado_id` (obligatorio en el PDF). El
  CSV con `vista=resumen` es el resumen por turno (`resumen-jornada_….csv`);
  sin `vista` o con `vista=completo`, el registro. Las mismas puertas que el
  resto del módulo; la descarga es privada y sin caché.

## Horas y faltas (B4, 138)

Checador → «Horas de la semana». Reglas decididas por Mario el 14-nov-2026.
El cálculo vive en `src/services/horasChecador.js` (sin base) y se hace al
leer: no se guarda ningún total. `horasService.js` junta los datos.

- **Semana.** De lunes a domingo, en la hora de los negocios. Usa los mismos
  turnos que el resumen por turno (lo que CUENTA, con correcciones; cada turno
  es del día de su primera checada).
- **Jornada.** La que regía ESE día (las versiones de la jornada, por
  `vigente_desde`); un día que no está en ella es su descanso. Si la salida es
  antes que la entrada, cruza la medianoche; desde el 17-nov-2026 eso solo se
  acepta en una nocturna o mixta: una diurna (6:00 a 20:00) que cruza la
  medianoche se rechaza al capturarla, en el panel y en el servidor (era un
  «3:00 a. m.» elegido por «3:00 p. m.»). Las ya guardadas no cambian: se
  corrigen con una versión nueva, de hoy en adelante. Sin jornada capturada, todo sale
  «fuera de jornada» y la tarjeta dice «Sin jornada»: no hay faltas ni
  retardos que calcular.
- **Horas en jornada** = lo checado dentro del horario de su jornada. **Fuera
  de jornada** = lo checado antes de su entrada, después de su salida o en su
  día de descanso: se muestra aparte y **solo cuenta si el administrador lo
  autoriza como extra** («Autorizar extra», con minutos y motivo; nunca más de
  lo checado fuera). **Horas trabajadas** = en jornada + extra autorizada.
- **El descanso se paga**: no se descuenta.
- **Retardo, sin tolerancia**: el minuto de la primera entrada del día contra
  el de la jornada (7:01 con jornada de 7:00 es 1 min; 7:00:59 no). También
  dice cuántos minutos salió antes.
- **Falta**: un día de su jornada, ya terminado, sin ningún turno, siendo
  empleado (desde su fecha de ingreso y antes de su baja). Mientras no termina
  su jornada de hoy dice «Sin entrada todavía». Se justifica con motivo
  («Justificar»; se puede quitar). Un turno sin salida no es falta: es
  «Turno incompleto» y se corrige con «Ver día».
- **Días de descanso obligatorio (LFT 74)**: 1 de enero, primer lunes de
  febrero, tercer lunes de marzo, 1 de mayo, 16 de septiembre, tercer lunes de
  noviembre, 25 de diciembre y el 1 de octubre de cada seis años desde 2024 (el
  de elecciones no se calcula). No son falta ni horas programadas; trabajado,
  se marca.
- **Extra de la semana**: dobles las primeras 9 h, triples después (LFT 67 y
  68). Avisos: más de 3 h en un día o extra en más de 3 días (LFT 66); un turno
  de más de 6 h sin ningún descanso; la jornada de la semana sobre el máximo.
  El máximo (48 h) está en `MAXIMO_SEMANAL` por fecha de inicio: si la ley lo
  baja, se agrega un renglón.
- **Lo que decide el administrador** va en `xecador_ajustes_dia` (138): de
  solo inserción, con autor, motivo (hasta 300 caracteres) y fecha. Manda el
  último de cada día y tipo; `base` (el último que vio la pantalla) evita pisar
  el cambio de otra persona (409 `AJUSTE_CAMBIO`). Extra 0 retira la extra.
- **CSV.** «Horas de la semana (CSV)»: un renglón por empleado y día, y uno de
  total por empleado (programadas, trabajadas, retardos, faltas y
  justificadas, extra en dobles y triples, avisos). UTF-8 con BOM.
- **Rutas.** `GET /api/personal/checador/horas?semana=AAAA-MM-DD` (su lunes),
  `GET …/horas.csv?semana=…` y `POST …/ajustes-dia` con `{ empleado_id, fecha,
  tipo: 'extra'|'falta', minutos | justificada, motivo, base }`. Las mismas
  puertas que el resto del módulo; solo el administrador del negocio.

## Operación para Xabor Pro (migración 167)

Publicada con el PR 21, commit `9c065e76`. Las ampliaciones de la migración 168 se describen al final y se revisan por separado.

### Operación diaria

1. **Empleados**: dar de alta, asignar jornada y generar PIN. La tarjeta muestra lo que falta.
2. **Checador → Revisar pendientes**: corregir lo que falta desde Ver día, o confirmar con Revisada y una nota.
3. **Ver semana**: tarjetas de horas computables, horas por revisar y faltas sin justificar. Se puede buscar a una persona o filtrar solo incidencias.
4. **Justificar** distingue permiso, vacaciones, incapacidad y otro motivo; conserva autor, fecha y texto.
5. **Descargar reportes**: Horas de la semana para horas y faltas; Resumen por turno para tiempo efectivo sin descansos; Registro completo o PDF para originales, correcciones y aceptación.

La pantalla comparte la paleta clara, bordes, botones y acento naranja del panel. La tablet mantiene botones grandes. Configurar una tablet tiene su acceso directo y no se mezcla con la captura diaria.

### Integridad de horas e históricos

- La bitácora reconstruye los intervalos de relación laboral. Reactivar no convierte el tiempo de baja en faltas; las horas programadas solo incluyen días en que era empleado.
- Las checadas aún no revisadas con PIN no válido, sin referencia, otra sucursal u otras marcas se conservan. Sus horas se separan como **pendientes**, con aviso, y no suman como computables ni como retardos hasta resolverlas. Un registro incompleto sigue requiriendo corrección.
- Toda la petición, incluida la conversión de correcciones y las exportaciones, usa la zona del negocio. El contexto se aísla entre peticiones concurrentes con AsyncLocalStorage; la tablet recuerda solo el identificador de zona para funcionar sin conexión.
- El formato de registro pasa a **xecador-registro-2**. El resumen se etiqueta Tiempo efectivo (sin descansos); las horas semanales dicen Horas computables (descanso pagado).

### Aceptación semanal en la tablet

Después de escribir su PIN, el empleado puede elegir **Revisar mi semana anterior** y navegar por semanas terminadas. Ve sus días, horas computables y cada corrección (original, resultado, motivo, autor y fecha). Puede aceptar o pedir corrección con un comentario obligatorio. Un turno incompleto, horas pendientes o una jornada faltante impiden aceptar hasta que el administrador lo resuelva.

Cada respuesta se guarda en xecador_aceptaciones, ligada al negocio, empleado, tablet, semana y huella de los datos que vio. Es de solo inserción. Si después cambia la semana, el estado requiere nueva aceptación; el servidor rechaza una respuesta enviada sobre una versión anterior (409 SEMANA_CAMBIO). El administrador ve el desacuerdo y su comentario. Las exportaciones muestran el estado vigente y nunca inventan una aceptación.

La revisión usa el pase corto obtenido al verificar el PIN. Volver al inicio elimina los datos personales de la pantalla. Una respuesta tardía no reabre la semana del empleado anterior. Esta entrega usa la tablet; el enlace al teléfono llegó con la 182 (ver «Aceptar la semana por enlace»). El envío por WhatsApp sigue fuera: el enlace lo manda una persona.

### Reinicio sin conexión

checador-sw.js guarda exclusivamente la pantalla estática bajo el ámbito /checador. No intercepta ni cachea API, fotos, PIN o sesiones. Tras una primera apertura con internet y la instalación del worker, la tablet puede recargarse sin red; su cola IndexedDB permanece y se sincroniza con las reglas anteriores, sin duplicados. Una tablet nueva todavía necesita conexión para vincularse por primera vez.

### Publicación y reversa

Publicar el commit revisado sobre la rama que esté configurada en Railway, comprobándola otra vez al publicar. El runner ejecuta predeploy-167-personal-semanas.mjs antes del nuevo binario. Es aditiva e idempotente: una tabla nueva de respuestas y una categoría opcional en los ajustes. No activa módulos ni cambia datos existentes.

Para revertir, volver primero al binario anterior. La tabla y la columna nuevas pueden quedarse: el código anterior las ignora. La reversa SQL solo se permite si no hay respuestas ni categorías utilizadas; nunca borra evidencia del empleado.

### Validación reproducible

Base local exclusiva test_*, Node 22 y Chromium. La suite fase-personal-pro.mjs cubre los fallos de la auditoría, aislamiento de zonas, aceptación/desacuerdo, cambios de versión, recarga sin red, sincronización única, limpieza de datos personales y tamaños de 390 y 1280 px. Las siete suites anteriores del checador se ejecutan además sobre el candidato.

El reconocimiento facial sigue en su rama separada. Esta entrega conserva el PIN y la foto opcional existentes. La migración 167 clasifica incidencias por día; los periodos y saldos se agregan en la 168. La nómina monetaria sigue pendiente.

Resultado del candidato: **223 pruebas aprobadas** (211 de las siete suites anteriores y 12 de Personal Pro), con Node 22.23.5, PostgreSQL local y Chromium. Predeploy 167 aplicado dos veces, reversa sin datos y reaplicación correctos; reversa con respuestas existentes rechazada sin pérdida. Capturas locales en informes/personal-pro/. Base de publicación verificada: 740545ee, rama feat/asistente-m3-encabezado; volver a comprobarla antes de publicar.

## Ausencias por periodo y cierre semanal (migración 168)

Publicado con el PR 22, commit `3d51d488`.

### Solicitar y resolver un periodo

En la tablet, después del PIN, **Solicitar permiso o vacaciones** permite elegir permiso, vacaciones o incapacidad, fechas y motivo. Se necesita conexión para enviar y consultar solicitudes. El pase identifica al empleado en el servidor: no puede elegir a otra persona, aprobar periodos ni ver sus datos. Puede cancelar sus propias solicitudes pendientes. Al volver al inicio se vacían el formulario y la lista.

En **Empleados → Ausencias**, el administrador consulta pendientes, aprueba, rechaza o cancela con motivo. También puede registrar y aprobar un periodo en una sola operación. Se cuentan los días de la jornada vigente dentro de los intervalos de empleo; quedan fuera los descansos y los días de descanso obligatorio del cálculo existente. No se admiten periodos sin días de trabajo ni superiores a 366 días. No pueden aprobarse dos ausencias sobre el mismo día de trabajo.

Los días aprobados se conservan en la decisión: cambiar después la jornada no mueve silenciosamente la reserva. Para cambiar un periodo aprobado se cancela y se registra el correcto. Una baja no cancela solicitudes automáticamente: el administrador debe resolverlas y ajustar los saldos que correspondan.

La semana muestra el tipo y motivo del periodo. Justifica los días aprobados, sin inventar horas trabajadas. Si hay checadas en esos días, aparece una incidencia que debe resolverse antes del cierre y de la aceptación del empleado. Los ajustes individuales anteriores conservan su historia; no pueden usarse para quitar solo un día de un periodo aprobado.

### Días de vacaciones

**Ausencias → Días de vacaciones** muestra disponibles, aprobados y capturados por empleado y año. El administrador agrega o descuenta días con motivo; el historial conserva autor y fecha. Son saldos capturados manualmente, no un cálculo automático de prestaciones por antigüedad ni un sistema de nómina. No se permite un ajuste que deje menos días que los ya aprobados.

La aprobación reserva únicamente días de trabajo. Un periodo que cruza de año necesita saldo suficiente en cada año. Cancelarlo devuelve la reserva una sola vez. Las operaciones se serializan por empleado: dos administradores no pueden gastar simultáneamente el mismo saldo. Los reintentos de altas, movimientos y cierres conservan su clave de operación y no duplican registros.

### Revisar y cerrar una semana

En **Checador → Horas de la semana**, una semana terminada puede cerrarse después de revisar sus empleados. Bloquean el cierre los turnos incompletos, horas pendientes, jornadas faltantes, checadas durante un periodo aprobado, desacuerdos o aceptaciones desactualizadas y solicitudes de ausencia pendientes. Las faltas sin justificar siguen visibles y forman parte del reporte que autoriza el administrador.

Si hay empleados sin respuesta, el cierre exige una confirmación explícita. Sus aceptaciones continúan pendientes: el cierre administrativo no las sustituye. Aceptar después las mismas horas no invalida el cierre; un desacuerdo, una corrección, una solicitud pendiente o cambios en los datos de la semana hacen que requiera revisión. Las checadas originales siguen abiertas a sincronización y corrección.

Cada cierre conserva una copia de los datos revisados. **Historial de cierres → Descargar copia del cierre** descarga el CSV guardado, aunque después cambien los registros. El CSV habitual muestra el cálculo vigente. Ambos incluyen el estado de la semana y, por separado, la revisión y comentario del empleado; una semana cerrada puede mostrar «Sin respuesta del empleado». Reabrir requiere motivo y agrega un evento; no borra el cierre anterior. La interfaz muestra los últimos 20 eventos de esa semana.

### Datos, publicación y reversa

Las tablas nuevas `xecador_ausencias`, `xecador_ausencia_decisiones`, `xecador_vacaciones_movimientos` y `xecador_cierres_personal` son de solo inserción. Las decisiones usan la versión que vio el administrador para evitar que otra decisión la pise. Las rutas administrativas reutilizan sesión, rol y módulo contratado; la tablet reutiliza dispositivo vinculado y pase de PIN. Todo queda acotado al negocio y usa su zona horaria.

El runner aplica `predeploy-168-personal-ausencias-cierres.mjs` después de la 167, en una transacción con bloqueo de migración y espera limitada. No modifica los datos existentes ni activa el módulo. El worker de la tablet guarda también el nuevo archivo estático; no guarda solicitudes, saldos ni respuestas de las API.

Para revertir se vuelve al binario anterior y se conservan las tablas nuevas. El SQL `168_personal_ausencias_cierres_down.sql` permite retirarlas solamente si las cuatro están vacías; con historia se detiene sin borrar datos.

La suite `test/fase-personal-periodos-cierre.mjs` valida permisos, periodos, saldos, cruces de año, concurrencia, copias del cierre, aislamiento entre negocios, reversa con datos y operación real con Chromium a 390 y 1280 px. Se ejecutan además las ocho suites anteriores. Capturas locales en `informes/personal-periodos/`.

Resultado local: **246 pruebas aprobadas**, 223 anteriores y 23 nuevas, con Node 22.23.5 y PostgreSQL 18. Migración 168 aplicada dos veces, reversa vacía y reaplicación correctas; la reversa con datos se rechaza sin pérdida. La preparación de todas las migraciones desde una base vacía también pasó. El workflow `personal-pro.yml` repite las nueve suites de forma secuencial en PostgreSQL desechable, sin secretos de producción ni acceso externo desde los procesos de prueba.

## Gráfico semanal de asistencia

En **Checador → Horas de la semana**, la matriz **Asistencia de la semana** muestra un empleado por fila y los siete días de lunes a domingo. Comparte la semana, la búsqueda y el filtro de incidencias del reporte. El selector Mostrar filtra tanto el gráfico como las tarjetas de horas. No necesita migración ni consultas adicionales: interpreta el reporte de horas existente.

- **✓ Jornada completa**: todas las horas programadas se cubrieron dentro del horario, sin retardo, salida anticipada ni registros pendientes.
- **! Retardo o parcial**: asistió, pero llegó tarde, salió antes o no cubrió la jornada. La extra fuera del horario no sustituye las horas que faltaron dentro de él.
- **× Falta**: el cálculo vigente marca falta sin justificar, después de terminar la jornada.
- **P, V, I, J**: permiso, vacaciones, incapacidad u otra justificación. Se muestran aparte y no cuentan como asistencia ni falta sin justificar.
- **! Por revisar, con borde punteado**: checadas pendientes, turno incompleto, jornada faltante o checada durante una ausencia aprobada.
- **— Descanso / no laboraba**, **· Programado**, **◷ En turno**: no se convierten en faltas por estar vacíos. La zona del negocio y los turnos nocturnos siguen las reglas del reporte.

**Semana cumplida** se muestra cuando terminó la semana y todas las jornadas tuvieron asistencia completa. Las semanas con ausencias justificadas tienen su propio estado. El balance cuenta días con asistencia cerrada, separa las justificaciones y avisa si hay un turno abierto. La aceptación del empleado y el cierre administrativo siguen siendo procesos distintos.

Tocar una casilla muestra horario, entradas y salidas, horas, motivo y acceso a las checadas del día. Tocar el nombre abre las horas de esa persona. En celular cada empleado ocupa una tarjeta con sus siete días en una fila. Los símbolos, etiquetas accesibles y detalles acompañan al color.

Al cambiar de semana se limpian los datos anteriores; una respuesta tardía no sustituye la semana nueva. Un fallo de conexión muestra el error y no conserva un gráfico o cierre de otra semana. La suite `fase-personal-asistencia.mjs` verifica 16 casos, incluidos datos reales de API, reglas de clasificación, filtros, lectura del detalle, 390/1280 px, respuestas fuera de orden y textos con HTML. Capturas en `informes/personal-asistencia/`.

### Pendientes para completar la oferta Pro

1. Prenómina: convertir las horas e incidencias revisadas en un resumen de importes y descuentos con reglas configuradas por el negocio.
2. Vacaciones automáticas: antigüedad, reglas de acumulación y traslado de saldos. En la versión publicada los saldos se capturan manualmente por año.
3. Validación e integración del reconocimiento facial, que permanece en una rama separada; la operación publicada usa PIN y foto opcional.
4. Piloto de operación real con empleados, turnos nocturnos, correcciones y cierre semanal para confirmar que el flujo se entiende sin asistencia técnica.

## Calendario semanal de turnos (migración 170)

> Desde la Fase 3 (30-nov-2026) la pestaña se llama **Horarios** y «Asignar horario» es «Cambiar solo esta semana»: ver «Horario base y cambios de la semana», más abajo.

**Empleados → Turnos** muestra de lunes a domingo el horario de cada persona y cuántas personas tienen turno cada día, excluyendo ausencias aprobadas. La jornada habitual sigue como base; un cambio del calendario solo aplica a la fecha elegida. El buscador filtra por nombre, número o sucursal. En celular los siete días caben dentro de la tarjeta de cada empleado.

### Operación

1. **Asignar horario**: elegir uno o varios empleados (o Seleccionar todos), marcar los días y capturar entrada, salida y tipo de jornada. La casilla «Los demás días serán de descanso» está marcada inicialmente; al quitarla, esos días conservan su horario. El resumen muestra cuántos turnos y descansos se guardarán y qué días bloqueados se conservarán.
2. **Cambiar un día**: tocar su casilla, asignar otro horario, marcar descanso o volver a la jornada habitual. La nota viene precargada y puede editarse. Cada evento conserva autor, fecha y motivo; el diálogo muestra los últimos 20 cambios.
3. **Copiar otra semana**: elegir origen y empleados, pulsar Ver qué se copiará y revisar la lista antes de guardar. Por defecto conserva los turnos y descansos que ya estaban planeados en el destino. Reemplazarlos requiere marcarlo explícitamente. Se copian horarios, sin trasladar permisos o vacaciones.
4. **Descargar semana (CSV)**: un renglón por empleado y día, con sucursal, horario, origen y categoría de ausencia aprobada. No incluye motivos médicos ni comentarios privados de la solicitud. UTF-8 con BOM y protección contra fórmulas en los textos.

Se planea hasta 366 días por adelantado, con un máximo de 50 personas y 350 fechas por operación. Esta entrega admite un turno continuo por persona y fecha; no incluye turnos partidos ni cambio de sucursal por día. Una salida al día siguiente usa nocturna o mixta y se marca +1. Una hora inexistente por un cambio de horario se rechaza, en lugar de convertirla silenciosamente en otra hora.

Los días anteriores se consultan, sin reprogramarlos. Hoy solo se permite cambiar antes de empezar la jornada, sin una entrada ya registrada y con el nuevo inicio todavía en el futuro. También se rechazan cruces entre días consecutivos, incluidos domingo y lunes. Una ausencia aprobada bloquea la planeación de su periodo: se puede abrir directamente desde el día para ajustarla primero en Ausencias.

### Horas, vacaciones e historial

Los reportes, el gráfico de asistencia y la revisión semanal del empleado usan primero el turno por fecha y, si no existe, la jornada habitual. Los descansos del calendario no crean faltas. La aprobación de vacaciones cuenta los días laborales del calendario y reserva el saldo correspondiente. Los días de descanso obligatorio conservan el tratamiento del cálculo existente.

Sin jornada habitual también se puede planear una semana: hay que dejar todos sus días como turno o descanso. Si quedan días sin asignar, la revisión de horas avisa que falta jornada y no permite cerrar la semana. El directorio reconoce que el empleado usa el calendario y no obliga a inventarle una jornada habitual.

Cambiar una jornada habitual tampoco puede provocar un cruce con los turnos ya planeados ni mover silenciosamente una ausencia aprobada. Toda operación comprueba la versión del día y la jornada que vio la pantalla. Los lotes se guardan completos o se revierten; un reintento con la misma clave no duplica registros. Una respuesta atrasada no reemplaza el calendario de una semana nueva.

Las tablas `xecador_calendario_operaciones` y `xecador_turnos_calendario` son de solo inserción. Reutilizan sesión de administrador, permiso de negocio y módulo Personal; los identificadores enviados por el cliente nunca eligen el negocio. La planeación requiere conexión; el funcionamiento sin conexión de la tablet permanece igual.

### Publicación y recuperación

El runner ejecuta `predeploy-170-personal-calendario.mjs` después de la 169. La migración es aditiva y transaccional, con bloqueo de aplicación y espera limitada. No crea horarios, activa módulos ni cambia jornadas existentes.

**Después de guardar planeación, no usar un binario anterior que ignore el calendario para calcular horas.** Para detener nuevas asignaciones conservando los horarios y reportes correctos, establecer `XABOR_CALENDARIO_ESCRITURA=false`: el calendario queda en consulta y el checador sigue leyendo los turnos guardados. Quitar la variable restaura la edición con sus validaciones habituales. La reversa SQL solamente retira las tablas si ambas están vacías; con historial se detiene sin pérdida.

La suite `test/fase-personal-calendario.mjs` cubre concurrencia, reintentos, lotes atómicos, fechas protegidas, cruces nocturnos y de semana, vacaciones sobre turnos por fecha, integridad de semanas pasadas, aislamiento, CSV, historial, edición y copia con Chromium a 390/1280 px, respuestas tardías y modo de consulta. Se suma a las diez suites anteriores. Capturas locales en `informes/personal-calendario/`.

Resultado local: **291 pruebas aprobadas**, 262 anteriores y 29 nuevas, con Node 22.23.5, PostgreSQL 18 y Chromium. Preparación de esquema desde cero, reversa vacía y reaplicación doble de la 170 verificadas. Con planeación registrada, la reversa se detiene sin borrar historia.

## Prenómina semanal (migración 171)

En Personal › Prenómina se elige el lunes de la semana, se configura el sueldo semanal de cada empleado y se revisan sus importes. La tarifa ordinaria por hora se captura explícitamente; no se infiere dividiendo el sueldo entre horas. Cada versión conserva vigencia, autor y motivo. Una vigencia futura no modifica semanas anteriores.

La preparación requiere una semana cerrada y vigente en Checador, sueldo para todos los empleados y confirmación individual de revisión. Usa la copia aprobada del cierre y los minutos de extras autorizadas. Calcula doble y triple con centavos enteros y redondeo por concepto. Faltas, retardos, altas/bajas, domingos, descansos/festivos y vacaciones se señalan para revisar el sueldo o agregar los conceptos correspondientes, evitando descuentos y recargos automáticos sin contexto. Los descuentos requieren autorización expresa y motivo; la casilla documenta una decisión administrativa, no sustituye sus documentos de soporte. El total propuesto no puede ser negativo.

Permite agregar bonos, prima dominical, descanso/festivo, prima vacacional, otros adicionales y descuentos documentados. No calcula ISR, IMSS u otras retenciones, no timbra CFDI y no ejecuta pagos. El CSV lo indica como prenómina para revisión. No debe presentarse como recibo ni como cálculo fiscal definitivo.

Cada preparación guarda el cierre, la versión de cada sueldo, los conceptos, las revisiones y el total. Preparaciones y sueldos son de solo inserción. Si cambian la asistencia, el cierre o un sueldo aplicable, la versión anterior queda «Requiere revisión» y su CSV conserva los importes originales con ese aviso. Una versión sustituida también se identifica como histórica al descargarla. Las revisiones de la pantalla se limpian cuando cambia la fuente.

Las mismas tres puertas de Personal protegen sueldos, preparación y exportación: administrador con sesión propia, permiso del negocio y módulo contratado. Ni la tablet, ni staff, ni soporte reciben los importes.

### Vigencias de los límites de jornada

Fuente: [LFT vigente, reforma DOF 01-05-2026 y transitorios segundo y cuarto](https://www.diputados.gob.mx/LeyesBiblio/pdf/LFT.pdf). El máximo semanal ordinario pasa de 48 h en 2026 a 46/44/42/40 en 2027/2028/2029/2030. Las extras dobles tienen topes de 9/9/10/11/12 h respectivamente. Desde mayo de 2026 los avisos diarios usan 4 h en hasta 4 días, y se advierte al superar 12 h totales en un día o el límite extraordinario más sus 4 h adicionales. Las semanas que cruzan una vigencia llevan aviso y bloquean la valoración automática de extras: requieren revisar su distribución administrativamente. Estos límites generan avisos, sin omitir el tiempo registrado ni reducir el sueldo.

Las copias históricas cerradas permanecen intactas. Un cambio en el cálculo que afecte su huella exige revisar y cerrar otra versión; el sistema no presenta la anterior como vigente silenciosamente.

### Despliegue y recuperación

El predeploy ejecuta la 171 después de la 170. Es aditiva e idempotente; no configura sueldos ni prepara nóminas reales. Con historial, la reversa SQL se detiene sin borrarlo; se puede revertir el código conservando estas tablas y el lector del calendario 170. Pruebas en `test/fase-personal-prenomina.mjs`: dinero, permisos, concurrencia, preparación/cierre, cambios de sueldo, CSV, inmutabilidad, vigencias y operación a 390/1280 px. Las imágenes y datos de prueba son sintéticos.

## Vacaciones por aniversario (migración 173)

En **Ausencias → Días de vacaciones → Asignación por aniversario**, el administrador puede pedir que el sistema sume los días de vacaciones de un empleado en cada aniversario. Nace **apagada para cada empleado**: la migración no crea políticas ni abona días a nadie. El número es 173 y no 172 porque la 172 está reservada para otra entrega (`172_asistente_preguntas`).

### Activar, pausar y reactivar

- Para activar hay que confirmar la antigüedad reconocida, el saldo inicial y que se trata de trabajo continuo. El diálogo dice de qué empleado es.
- El primer año automático debe tener su aniversario pendiente (hoy o después) y al menos un año de servicio. El diálogo sugiere el primer aniversario que todavía no pasa. Los años anteriores se quedan en el saldo manual: el sistema no vuelve a abonarlos.
- Si ya hay días capturados a mano en el primer año automático o después, la activación se detiene (`SALDO_INICIAL_PENDIENTE`) para no duplicarlos.
- Un ingreso el 29 de febrero exige elegir el criterio para los años sin ese día (28 de febrero o 1 de marzo).
- Cada guardado crea una versión nueva de la política (solo inserción). Pausar es guardar una versión apagada; reactivar es guardar otra encendida.
- Una baja detiene las asignaciones. Después de un reingreso hay que revisar y guardar la política otra vez antes de que vuelva a asignar.

### Qué se suma y cuándo

- Días por año de servicio: 12, 14, 16, 18 y 20 del año 1 al 5; 22 del año 6 al 10; luego 2 más por cada 5 años (LFT art. 76, reforma 2023; [tabla de PROFEDET](https://www.profedet.gob.mx/micrositio/index.php/vacaciones)).
- Cada asignación es un movimiento más en `xecador_vacaciones_movimientos`, así que el saldo se lee igual que antes. Su origen queda en `xecador_vacaciones_automaticas`.
- **Traslado:** si la política lo pide, el saldo disponible de años anteriores pasa al año en curso con un cargo y un abono auditados. Los días no caducan. Las vacaciones ya aprobadas conservan su reserva; si se cancelan, esos días se trasladan en la siguiente revisión.
- Una revisión automática corre un minuto después de arrancar el servidor y luego cada 15 minutos. Respeta el negocio activo, el módulo Personal y la zona horaria de cada negocio. Un candado por empleado evita duplicados entre dos revisiones simultáneas.
- Con la política activa, agregar días a mano a un año automático pide confirmar que son **adicionales**; quedan marcados así y no cuentan como el saldo manual que detendría una asignación.

### Nada se omite en silencio

El diálogo enseña, en ámbar, cada aniversario ya cumplido que no tiene su asignación automática:

- **Ya tenía días capturados a mano** ese año: no se sumó otra asignación. Hay que revisar que el saldo de ese año esté completo.
- **Cayó con la asignación en pausa:** si le tocaban días, se capturan a mano. Si ese año ya tiene días a mano, deja de aparecer.
- **Faltan días por asignar:** se suman en la siguiente revisión, o con «Actualizar saldo automático ahora».

La regla que decide qué se asigna y la que decide qué se enseña es la misma función (`clasificarAniversarios`, en `vacacionesPersonalDatos.js`).

### Publicación y reversa

- El predeploy `predeploy-173-personal-vacaciones-automaticas.mjs` corre después de la 171. Es aditivo e idempotente (se probó dos veces seguidas sobre una base nueva).
- Pausa general sin desplegar: `XABOR_VACACIONES_AUTOMATICAS=false`. Detiene asignaciones y traslados nuevos; las consultas y los saldos siguen.
- La API nunca acepta una fecha del cliente. El parámetro `fecha` de `reconciliarVacaciones` es solo para pruebas internas.
- La reversa SQL (`173_..._down.sql`) se niega si ya hay alguna política o asignación. Con historial, se revierte el código y se conservan las tablas.
- Pruebas: `test/fase-personal-vacaciones-auto.mjs` (puerto 4798). Cubre tabla de días, 29 de febrero, duplicados, concurrencia, traslados, reservas, pausa, baja y reingreso, inmutabilidad, el ciclo real del trabajo, pendientes visibles y el diálogo a 390 px. Los datos son sintéticos.

## La tablet: un botón sugerido y foto con motivo (migración 174)

Fase 1 del rediseño de Personal (30-nov-2026). Cambia cómo se ve la tablet y qué pregunta. No cambia qué acciones se permiten (la regla del 10-nov sigue en `turnoChecador.js`) ni cómo se calculan las horas.

### Qué ve el empleado

- Después del PIN, **un botón grande** con lo que toca: «Registrar ENTRADA», «Registrar SALIDA» o «Regresar de descanso». Trabajando, «Salir a descanso» va abajo y más chico.
- **«Otra opción»** enseña las cuatro acciones. Las que no tocan salen apagadas y con el porqué («Primero registra tu entrada», «Estás en descanso: primero regresa de descanso»…). El servidor de todas formas rechaza una acción fuera de orden.
- **Pregunta antes de registrar** si lo que tocó probablemente no es lo que quiso. La hora de salida sale de su horario: la base y los cambios del calendario, que ganan a la base.
  - «Salir a descanso» a 30 min o menos de la salida, o ya pasada: «¿Ya terminaste tu turno?» → [Sí, registrar salida] [No, voy a descanso]. Es el caso del 14-nov: se tocaba el descanso al irse.
  - «Registrar SALIDA» con más de 60 min por delante: «¿Vas a salir a descanso?» → [Sí, salir a descanso] [No, registrar salida]. Es la protección del 10-nov: con la Salida resaltada se tocaba queriendo un descanso.
  - Sin horario para ese turno (día de descanso trabajado o jornada sin capturar), no pregunta.
  - Los umbrales están en `src/services/horarioTablet.js` (`PREGUNTAR_DESCANSO_MIN`, `PREGUNTAR_SALIDA_MIN`).
- **Confirmación de 3 s:** «Salida registrada» y debajo «3:02 pm — ¡Hasta mañana, Juan!». Usa la hora del servidor y el primer nombre.
- **«Configurar tablet»** (debajo del teclado): nombre, sucursal, negocio, si se pide foto y «Probar cámara». El nombre y la sucursal no se cambian desde la tablet: los pone el administrador al autorizarla.
- Una tablet sin token dice **«Dispositivo no autorizado»** y pide el código de un solo uso.

### La foto y por qué falta

Antes, la tablet tomaba la foto en el instante del toque. Si la cámara aún no daba imagen (se toca rápido al llegar) o fallaba, la checada quedaba «sin foto» sin decir por qué. Ahora:

- Al confirmar, la tablet **espera hasta 2.5 s** a que la cámara dé imagen.
- Si no hay foto, la checada se registra igual y guarda el motivo en `xecador_checadas.foto_motivo` (columna nueva y opcional): `permiso_denegado`, `sin_camara`, `camara_ocupada`, `camara_no_lista`, `error_camara`, `sin_soporte` o `foto_invalida`. El último lo decide el servidor: llegó algo que no era JPEG/WebP válido.
- Con la cámara rota, la tablet dice **«La cámara no funciona, avisa al encargado»**.
- El detalle del día dice el motivo («Sin foto: la tablet no tiene permiso de cámara»), y el resumen semanal de «Para resolver» cuenta cuántas hay por motivo (Fase 2). Las checadas anteriores a la 174 no lo tienen y dicen solo «Sin foto».
- Sin conexión, el motivo viaja con la checada guardada y se escribe al sincronizar.

### La tablet se actualiza sola

`GET /api/checador/estado` trae la huella de la página (`pagina`). Si cambia, la tablet se recarga sola en cuanto está en la pantalla del PIN sin nada escrito, a lo más una vez cada 10 minutos. Las checadas sin conexión siguen en IndexedDB. Las tablets que hoy tienen la página anterior a esta entrega **no** tienen este mecanismo: hay que recargarlas una vez a mano.

### Publicación y reversa

- `predeploy-174-xecador-foto-motivo.mjs` corre después de la 173. Es aditivo e idempotente: una columna NULL sin DEFAULT. No reescribe filas ni toca el trigger de inmutabilidad.
- La reversa (`174_..._down.sql`) se niega si alguna checada ya tiene motivo.
- Sin la 174 aplicada, el código nuevo falla al registrar, porque escribe la columna. El runner la aplica antes de arrancar el binario.
- Pruebas: `test/fase-xecador-tablet-boton.mjs` (puerto 4787), con datos sintéticos. Cubre:
  - la regla de la salida programada (bordes, calendario, turno nocturno);
  - lo que devuelve `identificar`;
  - el motivo en línea y sin conexión, y la restricción de la base;
  - la tablet en un navegador con cámara simulada (negada, que nunca enciende y lenta);
  - «Otra opción», «Configurar tablet», la recarga sola y el motivo en el panel.

## «Para resolver»: una incidencia por persona y día

Fase 2 del rediseño de Personal (30-nov-2026). Antes, «Avisos» y «Para revisar» enseñaban cada cosa por separado: una checada sin foto, un descanso sin cerrar y el turno sin salida del mismo descanso eran tres filas. La pestaña contaba solo los avisos guardados. Ahora hay un solo bloque, «Para resolver».

### Qué se junta

- **Una tarjeta por empleado y día.** Junta sus checadas marcadas (reloj desfasado, PIN no válido…), sus turnos que no cuadran (alertas de secuencia) y sus avisos. El aviso de «turno sin cerrar» cuenta en el día de ese turno, no en el de la entrada nueva.
- **Sin foto, por semana.** Las checadas cuyo único problema es la foto no hacen tarjeta. Van a un resumen de lunes a domingo con cuántas hay por motivo y de quién.
- **Avisos generales.** Los que no son de nadie (una tablet en pausa, una checada sin conexión con un PIN que no es de nadie) van en su propia tarjeta.
- **La pestaña cuenta lo mismo que el bloque:** días + semanas sin foto + avisos generales.

Lo calcula `src/services/incidenciasPersonal.js` (puro) sobre las mismas tres fuentes de antes. `incidenciasService.js` lo sirve en `GET /api/personal/checador/incidencias`. Las rutas viejas (`/revisar`, `/avisos`, `/revisiones`, `/revisiones-secuencia`) siguen.

### Qué se puede hacer con una tarjeta

- **«Sí, corregir»**, solo cuando el arreglo es claro:
  - «Salir a descanso» fue lo último del turno, el turno se dio por terminado sin salida y el descanso fue 4 h o más después de empezar: se cambia ese descanso por SALIDA a la misma hora. A menos de 4 h se toma por un descanso de verdad y no se adivina, porque pagarle de menos al empleado es peor.
  - Una checada repetida (doble toque): se anula la segunda.

  Es una corrección normal (`correccionesService.corregir`): queda quién, cuándo y el motivo «Arreglo sugerido (Para resolver): …». La checada original no cambia. El servidor vuelve a calcular el día: si ya no sugiere ese arreglo, responde 409 y no corrige nada (`POST …/incidencias/arreglar`).
- **«Editar a mano»** abre el día con el editor de siempre. **«Agregar salida»** aparece cuando el turno quedó sin salida y no hay arreglo claro.
- **«Listo»** («Está bien así» si había un arreglo sugerido) unifica los «Atendido» y «Revisada» de antes. Pide confirmar y acepta una nota. Marca revisado todo lo que ese día tiene AHORA (`POST …/incidencias/listo`): las mismas revisiones de solo inserción (`xecador_revisiones`, `xecador_revisiones_secuencia`) y los avisos atendidos. El resumen sin foto se marca igual por semana (`POST …/incidencias/sin-foto/listo`). Un aviso general se atiende con un toque.

No hay migración: nada se guarda de forma nueva. La exportación no cambia; su columna «Para revisar» sigue igual.

### Cuántas quedan

`node scripts/reporte-incidencias-personal.mjs [--negocio=<uuid>] [--dias=31]` cuenta, por negocio, las filas que enseñaba la pantalla de antes y las tarjetas que quedan ahora, y cuántos días traen un arreglo sugerido.

- Es de **solo lectura**: abre cada conexión con `default_transaction_read_only = on` y se detiene si la base no lo confirma.
- No imprime nombres de empleados.
- No «reagrupa» nada en la base: la agrupación se calcula al vuelo.

### Pruebas

`test/fase-personal-incidencias.mjs` (puerto 4788), con datos sintéticos. Cubre:

- la agrupación, la semana sin foto y los arreglos sugeridos, incluido el borde de las 4 h;
- «Sí, corregir», «Está bien así» y el «Listo» semanal en la base, con autor y nota; las checadas no cambian;
- las rutas y el reporte de solo lectura (no escribe nada);
- el panel a 390 px: la pestaña cuenta lo mismo que el servidor; botones de 44 px; sin scroll horizontal.

## Horario base y cambios de la semana

Fase 3 del rediseño de Personal (30-nov-2026). «Jornada» y «Turnos» se juntan en un solo concepto, **Horario**:

- Cada persona tiene su **horario base**: el de todas las semanas, con su vigencia. Es lo que antes se llamaba «Jornada»; se edita en Empleados › Horario base o desde el botón **Cambiar horario base** de la pestaña Horarios.
- Encima van los **cambios solo para un día**: en gris lo que sigue el horario base y en naranja lo que cambió. El título de cada día dice «Cambio solo para este día. Horario base: …».
- Un cambio que **contradice** el horario base lleva borde naranja fuerte y la nota «Base: desc.» o «Base: turno». Contradice cuando convierte un descanso en día laboral, o al revés.

### Cambiar solo esta semana

Es la antigua «Asignar horario». Los siete días vienen marcados y hay tres modos para los días de descanso:

1. **Cada quien descansa su día de siempre** (por omisión). Un día marcado que para esa persona es de descanso no se toca. El día que no se marca queda como está.
2. **Solo cambian los días marcados.** Los demás quedan igual.
3. **Los días que no marqué serán de descanso para todos.** Es el comportamiento de antes.

La vista previa dice cuántas personas cambian, cuántas normalmente descansan uno de los días marcados (con nombre y día) y a quién se le respeta el descanso.

- Lo que ya está así no se guarda: un día que no cambia no se pinta de naranja.
- El primer toque solo pregunta: «Esto cambiará el horario de N personas, incluyendo M que normalmente descansan ese día. ¿Continuar?».
- Cualquier cambio en el formulario vuelve a pedir la vista previa.

**Copiar semana anterior** abre la copia con la semana anterior ya elegida.

### Diagnóstico: cambios que contradicen el horario base

Debajo de la leyenda, cada semana enseña los días cuyo cambio contradice el horario base, por persona. De cada día dice:

- qué dice su horario base y qué puso el cambio;
- si vino;
- qué pasa con las cuentas;
- quién hizo el cambio y con qué nota.

Las cuentas (faltas, descansos trabajados y domingos trabajados) salen dos veces: **tal como está** y **si se restaura el horario base**. Las calcula `horasDeSemana` con y sin esos cambios (`sinCambios`), así que coinciden con Asistencia y la prenómina.

Restaurar no siempre mejora: si el cambio era un día de descanso legítimo y la persona no vino, con el horario base quedaría una falta. El diagnóstico lo dice («quedaría como falta»).

El mismo cálculo, en la terminal y de solo lectura, imprime nombres; el resultado es para el dueño:

```
node scripts/diagnostico-horarios-personal.mjs --negocio=<uuid> [--semanas=2026-11-16,2026-11-23,2026-11-30]
```

### Restaurar horario base

Se restaura por semana («Restaurar horario base de toda la semana») o por empleado. Antes de guardar, una confirmación lista cada día («de 08:00 a 16:00 a Descanso») y las cuentas antes → después, y avisa si la semana ya estaba cerrada o si alguien ya la había aceptado.

- **Nace apagado en cada negocio.** El diagnóstico se ve siempre. El botón aparece solo con `configuracion.personal_restaurar_horario_base = 'true'`, que enciende el dueño después de revisar el reporte:
  ```sql
  INSERT INTO configuracion (negocio_id, clave, valor) VALUES ('<negocio>', 'personal_restaurar_horario_base', 'true')
  ON CONFLICT (negocio_id, clave) DO UPDATE SET valor = 'true';
  ```
  Para apagarlo, el mismo comando con `'false'`. Con el interruptor apagado, el servidor responde 409 `RESTAURAR_APAGADO`.
- **Solo inserción.** Agrega un «volver al horario base» (`accion = 'habitual'`) en cada día, con autor y motivo («Restaurar horario base, semana del …»). El cambio anterior queda en el historial del día.
- **También en días pasados.** Es la única forma de quitar las faltas que inventó una asignación masiva. Hoy y los días por venir siguen las reglas de siempre (por ejemplo, no se toca una jornada ya empezada).
- **Pide confirmación y firma.** Pide `confirmar: true` y la firma del diagnóstico que se vio. Si algo cambió mientras tanto, responde 409 `DIAGNOSTICO_CAMBIO` y hay que volver a revisar. La misma clave no duplica nada.
- **Semana cerrada.** Queda «requiere revisión» y hay que volver a cerrarla. Quien ya la había aceptado tiene que aceptarla de nuevo. La prenómina de una semana cerrada usa su copia aprobada hasta que se vuelva a cerrar.
- **Modo de consulta.** Con `XABOR_CALENDARIO_ESCRITURA=false` tampoco se restaura.

Rutas de administrador:

- `GET /api/personal/calendario/diagnostico?semana=AAAA-MM-DD`, sin caché;
- `POST /api/personal/calendario/restaurar`, con `{ semana, empleado_id?, firma, clave, confirmar: true, nota? }`.

No hay migración: usa las tablas del calendario (170) y la tabla `configuracion`.

### Pruebas

`test/fase-personal-horario-base.mjs` (puerto 4789) usa personas de prueba con distinto día de descanso y una asignación masiva vieja. Cubre:

- el horario base de cada día;
- el diagnóstico y sus cuentas, incluida la falta que aparecería, y el script de solo lectura;
- una ausencia aprobada manda (no se lista); un día pasado se restaura, hoy solo si la jornada no ha empezado;
- restaurar: apagado, confirmación, firma vieja (también si cambió un día después de ver el diagnóstico), repetida, por empleado y por semana, semana cerrada. Lo que predice el diagnóstico es lo que después pasa;
- las rutas;
- el panel a 390 px: «Horarios», gris y naranja, los tres modos y su «¿Continuar?», el diagnóstico apagado y encendido, «Cambiar horario base» y botones de 44 px.

`test/fase-personal-calendario.mjs` se ajustó al modo «Los días que no marqué serán de descanso» y a la confirmación.

## Pestañas nuevas y «Hoy»

Fase 4 del rediseño de Personal (30-nov-2026). Las pestañas quedan **Hoy · Horarios · Asistencia · Permisos y vacaciones · Prenómina · Equipo**, y la página abre en **Hoy**. Los `id` de antes se conservan: `tab-checador` es Asistencia y `tab-empleados` es Equipo.

### Hoy

Una fila por persona con su estado de este momento, primero lo que pide atención:

- 🔴 Faltó · 🔴 No ha llegado («Entra a las 08:00»);
- 🟡 Llegó tarde (12 min);
- 🔵 En descanso («Desde las 12:00»);
- 🟢 Llegó 7:58;
- ✅ Ya salió («A las 16:00», y el retardo si lo hubo);
- ⏳ Entra a las 15:00, cuando su turno todavía no empieza;
- ⚪ Sin horario («Captúralo en Equipo › ⋯ › Cambiar horario», desde la Fase 5), ⚪ Vacaciones/Permiso/Incapacidad hoy, ⚪ Falta justificada, ⚪ Descansa hoy.

Quien checa sin que le toque sale con lo que hizo («Llegó …») y el porqué en gris: «En su día de descanso», «Sin horario capturado», «En descanso obligatorio» o «Tenía permiso hoy».

Arriba va el resumen («4 de 7 ya llegaron · 1 tarde · 1 no ha llegado · 1 falta»), que cuenta solo a quien le toca trabajar hoy. Debajo, «Tienes N cosas por resolver»: el mismo número de la pestaña, que baja a la lista de «Para resolver» (Fase 2), que ahora vive en esta pestaña junto con el aviso de quién no tiene PIN.

No hay reglas nuevas: el estado sale del mismo reporte de horas de Asistencia y de la prenómina (`GET /api/personal/checador/horas`), que decide el retardo, la falta y «sin entrada todavía». El modelo está en `panel/personal-hoy-modelo.js`; la pantalla, en `panel/personal-hoy.js`.

Se actualiza cada 60 segundos solo mientras Hoy está a la vista, la ventana del navegador no está oculta y no hay un diálogo abierto. Si la consulta falla, se dice y se conserva la hora de la última actualización.

### Asistencia

El antiguo «Ver semana». Cada casilla dice como mucho cinco cosas, con color y palabra:

- Asistió;
- Tarde (o «Salió antes», «Incompleta»);
- Faltó;
- Permiso o vacaciones (la palabra dice cuál);
- Descanso.

Algo por resolver es un borde punteado, no un sexto estado. En el celular la palabra se abrevia («Vacac.», «Desc.»). «Horas computables» se llama ahora **Horas trabajadas**; el cálculo no cambió.

«Cerrar semana» va arriba, con un aviso previo: «3 días por resolver antes de cerrar». Cuenta los días (persona y día) con horas por revisar, un turno incompleto o abierto, o checadas durante una ausencia aprobada, que son los que impiden el cierre. «Ver qué falta» lleva a Hoy.

Las checadas del día y la exportación siguen en Asistencia. «Editar a mano», en una tarjeta de «Para resolver», cambia a Asistencia y abre ese día.

### Permisos y vacaciones y Equipo

**Permisos y vacaciones** es el antiguo «Ausencias». Vacío, explica en una línea para qué sirve y da un ejemplo.

**Equipo** es el catálogo de empleados, y ahora también trae las tablets autorizadas y la configuración del checador.

### Pruebas

`test/fase-personal-hoy.mjs` (puerto 4790). Cubre:

- el modelo de Hoy: cada estado, el orden, el resumen, los plurales y que no modifica el reporte;
- los cinco estados de Asistencia;
- con datos reales: la pestaña por omisión, el orden de las pestañas, cada fila de Hoy, «Tienes N cosas por resolver» contra el número de la pestaña;
- Equipo con las tablets;
- el cierre de una semana con un día por revisar;
- Permisos vacío;
- con un día fijo: cada icono y palabra en orden, a 1280 y 390 px;
- un nombre con HTML y un fallo de conexión;
- la actualización cada minuto: solo en Hoy, sin diálogo abierto y con un solo reloj;
- «Editar a mano» desde Hoy lleva a Asistencia, al día de la tarjeta.

Las capturas quedan en `informes/personal-hoy/`. Se ajustaron los textos que cambiaron en `fase-personal-asistencia`, `fase-personal-periodos-cierre`, `fase-personal-pro` y `fase-xecador-horas`. Las suites que esperaban abrir en el directorio (`fase-xecador-empleados`, `-checador`, `-horas`, `-sin-conexion`, `-exportacion`, `-secuencia` y `fase-personal-incidencias`) ahora pulsan «Equipo» o esperan las pestañas. Como «Para resolver» ya viene pintado desde Hoy, antes de leer las checadas del día hay que esperar `#ch-checadas .fila`.

No hay migración ni cambios de servidor.

## Ficha del empleado y sueldos

Fase 5 del rediseño de Personal (30-nov-2026).

### La tarjeta de Equipo

Cada tarjeta trae solo cinco cosas:

- el número;
- el nombre, que abre la ficha;
- el puesto;
- el estado de hoy, con el mismo icono y la misma palabra que Hoy;
- el botón «⋯».

De una baja se ve «Baja desde el …» en lugar del estado. Lo que antes iba en la tarjeta ahora está en la ficha: la sucursal, «Expediente incompleto», los datos de la baja y la bitácora.

El menú «⋯» trae Editar datos, Cambiar sueldo, Cambiar horario, Restablecer PIN (o «Dar PIN») y, separado y en rojo, «Dar de baja». De una baja trae Reactivar y Ver historial de cambios.

El menú se cierra con Esc (y el foco regresa al «⋯»), con un toque fuera o si el «⋯» sale de la pantalla al desplazarse. Mientras el «⋯» siga a la vista, desplazarse no lo cierra: tocar un «⋯» a medio asomar desplaza la página, y ese evento llega después del toque. Si la lista se vuelve a pintar con el menú abierto, el menú pasa al «⋯» nuevo con los datos nuevos.

**Dar de baja** pide escribir el nombre de la persona. No importan las mayúsculas, los acentos ni los espacios de más, pero no basta con una parte del nombre. Mientras no coincida, el botón queda apagado.

### La ficha

Las secciones van en este orden:

- **Datos.**
- **Sueldo**, con su historial.
- **Horario:** el horario base vigente, un renglón por día.
- **Asistencias del mes:** un calendario con los colores de Asistencia y el total de horas trabajadas, retardos y faltas. Se puede cambiar de mes. Sale de los mismos reportes de horas por semana (`GET /api/personal/checador/horas`) y no pinta los días que aún no llegan.
- **Permisos:** sus periodos y su saldo de vacaciones.
- **«Ver historial de cambios»:** la bitácora de siempre, cerrada al final. Se consulta solo al abrirla.

Si la lista de Equipo se recarga con la ficha abierta y la persona no cambió, la ficha no se mueve. Si cambió, toma los datos nuevos y, si el historial está abierto, lo vuelve a consultar. Una respuesta del historial que llega tarde no se pinta en otra ficha, y cerrar una ficha y abrir otra en seguida no borra la nueva.

Cada sección trae su propio botón: Editar datos, Cambiar sueldo, Cambiar horario e «Ir a Permisos y vacaciones». La pantalla está en `panel/personal-ficha.js` y `panel/personal-ficha.css`; las cuentas y los textos, en `panel/personal-ficha-modelo.js`.

### Sueldo y tarifa por hora

El sueldo semanal se captura en la ficha, con «¿Desde cuándo aplica?» (un lunes) y un motivo. Se guarda en la misma tabla de siempre, `xecador_sueldos` (migración 171): solo se agregan renglones, y la ficha enseña el historial.

La tarifa por hora se calcula sola:

```
sueldo semanal ÷ días laborables ÷ horas de la jornada diaria
```

- **Días laborables:** los días con turno en el horario base que rige esa semana. Es el que regía el lunes o, para un alta a media semana, el primero que empieza en esa semana.
- **Horas de la jornada diaria:** si los días no duran lo mismo, son el promedio de la semana. Entonces la cuenta equivale a sueldo ÷ horas de la semana. Un turno que termina después de medianoche cuenta hasta su salida.
- **Redondeo:** se hace en centavos, con la mitad hacia arriba. Ejemplo: $2,500.00 ÷ 6 días ÷ 8 h = $52.08/h.

La ficha lo enseña como «Calculada automáticamente: $52.08/h», con la cuenta debajo. Con «Usar otra tarifa» se fija una a mano, que siempre gana. Sin horario base, la tarifa no se puede calcular y la ficha lo dice.

La cuenta vive en un solo archivo, `panel/personal-tarifa.js`, que usan la ficha y la prenómina. La prenómina toma la tarifa acordada o, si no hay, la calculada. Solo se usa para las extras autorizadas, y cada renglón dice de dónde salió (`hora_origen`: `acordada` o `automatica`). Sin ninguna de las dos, las extras siguen bloqueadas: «Falta la tarifa por hora para calcular extras: captura su horario base o una tarifa en su ficha».

La huella de la prenómina no cambió. La huella del cierre ya incluye las versiones del horario hasta el domingo, así que cambiar el horario deja la prenómina por revisar.

Un cambio de sueldo usa la misma clave mientras no cambien los datos, así que un reintento no duplica. Si alguien más lo cambió mientras se editaba, el servidor responde 409 y la ficha lo avisa sin pisar nada.

### Capturar sueldos

El botón «Capturar sueldos» de Equipo abre una tabla con todo el personal activo (Nombre · Puesto · Sueldo semanal), en orden de número, con la semana y el motivo comunes.

- Antes de mandar nada se revisan todos los renglones; si uno está mal, no se guarda ninguno.
- Solo se mandan los renglones nuevos o cambiados. Una tarifa acordada se conserva.
- Si un renglón falla, los demás se guardan y la tabla dice cuántos quedaron. Reintentar usa la misma clave y no duplica.

En Cambiar sueldo y en Capturar sueldos, el aviso de error se quita en cuanto se corrige algo; al guardar se revisa de nuevo. La nota de cada renglón («Sin conexión», «Guardado») se queda.

### Pruebas

`test/fase-personal-ficha.mjs` (puerto 4791; con `SOLO_MODELO=1` corre solo los casos del modelo). Cubre:

- la cuenta de la tarifa: redondeo, medianoche, días desiguales, sin sueldo y sin horario;
- el horario de la semana, la lectura de importes, el sueldo vigente y el próximo;
- el calendario del mes y las tarifas de la prenómina;
- la tarjeta de cinco partes;
- el menú: orden, rojo, separador, teclado, desplazamiento, repintado y salir de la pantalla;
- la baja con el nombre escrito;
- el orden de la ficha y cada sección, con los totales del mes calculados aparte;
- el historial: se consulta solo al abrirse, sigue abierto tras una recarga, trae el evento nuevo y no pinta la respuesta vieja de otra ficha;
- cerrar una ficha y abrir otra en el mismo instante;
- Cambiar sueldo: la tarifa al escribir, «Usar otra tarifa», la vuelta a la calculada y el 409;
- un reintento después de perder la respuesta;
- Capturar sueldos: solo activos aunque Equipo muestre las bajas, todo o nada, un renglón que falla, el reintento sin duplicar y la tarifa acordada que se conserva;
- sin sueldo ni horario;
- 390 px;
- un nombre con HTML;
- los textos de la prenómina.

Las capturas quedan en `informes/personal-ficha/`.

Ajustes en otras suites:

- `fase-personal-prenomina`: el caso 11 ahora calcula las extras con la tarifa del horario base.
- `fase-personal-hoy`: el texto de «Sin horario».
- `fase-xecador-empleados`: las acciones van por el menú «⋯». La bitácora de un activo, el expediente incompleto, la sucursal y los datos de la baja se leen en la ficha. La baja escribe el nombre.

No hay migración.

## Prenómina en tabla

Fase 6 del rediseño de Personal (30-nov-2026). Todas las cantidades van en pesos (MXN). Es una preparación para pagar: no incluye impuestos (ISR, IMSS) ni timbrado, y no ejecuta pagos.

### La pantalla

- **Semana con flechas** ‹ 23 – 29 nov ›, como en Asistencia. Abre en la semana pasada y no avanza más allá de la actual.
- **Cuatro pasos arriba, con su estado real**, que se habilitan en orden:
  1. **Resolver incidencias.** Cuenta lo que impide cerrar (los mismos bloqueos del cierre) y lleva a Asistencia.
  2. **Cerrar semana.** El botón está aquí mismo y usa la misma ruta que Asistencia (`POST /api/personal/checador/cierres`). Se puede cerrar desde el lunes siguiente.
  3. **Revisar montos.** «N de M revisados».
  4. **Descargar para pagar.**

  Debajo, una sola línea explica qué falta para el paso en el que vas.
- **Una tabla, no tarjetas:** Empleado · Días trabajados · Faltas · Horas extra · Bonos · Descuentos · **Total a pagar** · ✓ Revisado.
  - Las celdas en cero se ven como «—».
  - «Bonos» incluye la prima dominical y el descanso o festivo trabajado.
  - «Descuentos» incluye las faltas.
  - El total general queda abajo y fijo.
  - En el celular (≤ 700 px), cada fila es una tarjeta con el total a la vista, sin desplazamiento lateral. Los botones miden 44 px o más.
- **Sin sueldo:** arriba sale un solo aviso, «Te falta capturar el sueldo de N empleados», con [Capturar sueldos]. Abre la captura masiva de la Fase 5 en la semana que se revisa y, al cerrarla, la prenómina se recalcula. Esa fila dice «Falta sueldo» en vez de $0.00. Si nadie tiene sueldo, no se pinta la tabla.
- **Aceptación del empleado:** un solo resumen, «0 de 15 confirmaron sus horas», que explica que se confirma en la tablet al checar («Revisar mi semana anterior» › «Estoy de acuerdo»). No detiene el cierre: «Cerrar semana» manda `aceptar_sin_respuesta`. Un desacuerdo sí lo detiene, igual que antes.
- **Revisión:** cada fila tiene su botón «✓ Revisado», y hay uno general, «Marcar todos como revisados», que se salta a quien tenga algo por decidir. Antes del cierre, nadie se puede marcar.

### El detalle de una persona

Al tocar una fila se abre el detalle, con una línea por concepto y de dónde sale cada número. Por ejemplo, «Falta: miércoles 25 — no checó», con «Ver el día», que abre ese día en Asistencia.

Ahí mismo:

- **«+ Bono / Descuento»**, con un catálogo: Bono, Préstamo, Adelanto, Uniforme y Otro («Otro» suma o descuenta). Cada uno lleva una nota. Un descuento pide marcar «Lo acordé con la persona».
- «Quitar» en cada bono o descuento capturado.
- Cambiar sueldo, con el diálogo de la ficha, en la semana que se revisa.
- «✓ Revisado».

Cualquier cambio a una persona le quita el «Revisado».

Lo que se decide (bonos, descuentos, los casos «Por confirmar» y quién quedó revisado) es un borrador que viaja completo en cada vista previa. Se guarda en ese equipo, por semana, en `localStorage`. Si el borrador guardado ya no sirve (otro negocio, otra versión), se descarta solo.

### Cómo se calcula

Lo calcula `src/services/prenominaPersonalModelo.js`. Todo se lleva en centavos y se redondea al centavo, con la mitad hacia arriba.

- **Salario del día** = sueldo semanal ÷ días laborables de su horario base. Es la misma base que la tarifa por hora. Ejemplo: $2,500.00 ÷ 6 = $416.67.
- **Falta:** se descuenta un salario del día. Solo cuentan las del reporte de horas: un día con turno, ya terminado y sin checar. No cuentan los festivos, los días cubiertos por un permiso, vacación o incapacidad aprobados, ni los días justificados. Faltar toda la semana descuenta exactamente el sueldo, nunca más (el redondeo se le quita a la última falta).
- **«Por confirmar»:** el sistema no descuenta solo cuando hay duda. Queda «Por confirmar» si:
  - su horario base dice descanso ese día y un cambio del calendario lo puso a trabajar;
  - o hay una solicitud de ausencia sin resolver para ese día.

  El detalle trae «Descontar» y «No descontar». Mientras no se decida, esa persona no se puede marcar revisada.
- **Domingo trabajado:** +25 % del salario del día (LFT art. 71).
- **Descanso trabajado:** dos salarios del día más (art. 73). Las horas extra autorizadas de ese día no se vuelven a contar como extra. Si su horario base decía que trabajaba y el calendario lo puso de descanso, el pago doble queda «Por confirmar» («Pagar doble» / «No pagar doble»).
- **Festivo trabajado:** dos salarios del día más (arts. 74 y 75), con el nombre del festivo. Sale del calendario oficial (`nombreDescansoObligatorio` en `horasChecador.js`). Si además era su descanso, se paga una vez. Un festivo que no se trabajó no es falta. La semana del 23 al 29 de noviembre de 2026 no tiene festivos: el Día de la Revolución de 2026 fue el lunes 16.
- **Horas extra:** las autorizadas. Las primeras 9 h de la semana van a doble y el resto a triple (`limitesExtra`). El detalle lo explica con la tarifa y si es acordada o calculada.
- **Total a pagar** = sueldo − faltas + horas extra + prima dominical + descanso o festivo trabajado + bonos − descuentos.

Los avisos sueltos de antes («Descanso o festivo trabajado», «no ha aceptado», «faltas») ya no existen. Ahora son líneas del detalle; lo que no tiene importe (retardos, alta a media semana, avisos de asistencia) va como información.

El horario base de cada persona, sin el calendario, lo arma `src/services/prenominaPersonal.js` con las versiones vigentes hasta el domingo. La huella no cambió.

### Descargar para pagar

Al descargar se guarda la versión, igual que antes (`POST /api/personal/prenomina`). Mientras no cambie nada, las tres descargas son de esa misma versión:

- **Recibos para firma (PDF):** `GET /api/personal/prenomina/:id.pdf`. Una hoja por persona con sus líneas, el total, «Recibí $X» y renglones para firma y fecha.
- **Excel:** `GET /api/personal/prenomina/:id.xlsx`. Las columnas de la pantalla más «Firma de recibido».
- **CSV (formato actual):** `GET /api/personal/prenomina/:id.csv`. Conserva sus columnas y su orden, incluso «Total propuesto MXN». Las nuevas van al final: Días trabajados, Faltas descontadas (cantidad y MXN), Horas extra, Prima dominical, Descanso o festivo trabajado, Bonos capturados y Descuentos capturados. Una versión guardada antes de la Fase 6 se sigue descargando.

El aviso de que es una preparación va como nota pequeña al pie. El PDF lo hace `htmlAPdf` de `exportacionService.js` (sin JavaScript ni red), ahora con su propio pie de página. El del registro de jornada no cambia.

Las tres rutas son solo para el administrador, como el CSV.

### Pruebas

`test/fase-personal-prenomina-tabla.mjs` (puerto 4799; con `SOLO_MODELO=1` corre solo el cálculo). El cálculo se prueba con la función real de horas (`horasDeLaSemana`):

- una falta normal;
- un descanso base que no es falta y el «Por confirmar» del calendario;
- un permiso o vacaciones aprobados y una solicitud sin resolver;
- domingo y descanso trabajados, sin pagar dos veces sus extras;
- el pago doble por confirmar;
- los festivos reales (y ninguno del 23 al 29 de noviembre);
- las extras dobles y triples;
- el total a pagar;
- faltar toda la semana;
- el catálogo y las decisiones;
- sin horario base;
- los textos;
- el CSV, el Excel y los recibos escapados.

Con servidor y navegador:

- el estado real de los pasos;
- la tabla con «—» y el aviso único de sueldos;
- los pasos en orden;
- Capturar sueldos en la semana que se revisa;
- cerrar aquí mismo sin exigir aceptaciones;
- «Marcar todos»;
- decidir una falta y marcar revisado en el detalle;
- «+ Bono / Descuento»;
- «Ver el día»;
- las tres descargas de una misma versión;
- el borrador tras recargar;
- 390 px;
- tipos y escapado de las descargas;
- un nombre con HTML.

Las capturas quedan en `informes/personal-prenomina-tabla/`.

Ajustes en otras suites:

- `fase-personal-prenomina`: los totales ya descuentan las faltas (la semana de prueba tiene 5). La pantalla es la tabla, y el sueldo se cambia con el diálogo de la ficha. Los conceptos especiales son líneas.
- `fase-personal-ficha`: el reporte de prueba trae su semana, y la prenómina ya no tiene un diálogo de sueldo propio.

No hay migración.

## Lenguaje y detalles

Fase 7 del rediseño de Personal (30-nov-2026). No hay migración y no cambia ningún cálculo de horas ni de pago.

### El tipo de jornada se calcula solo

Ya no se elige en una lista. Lo calcula `panel/personal-jornada-tipo.js` con las horas. Es un módulo compartido: lo usan el panel y el servidor, igual que `personal-tarifa.js`. La regla es la de la LFT, art. 60:

- **Diurna:** entre las 6:00 y las 20:00.
- **Nocturna:** entre las 20:00 y las 6:00.
- **Mixta:** tiene de las dos, siempre que lo nocturno sea menos de 3 h 30 min. Con 3 h 30 min o más de noche, cuenta como nocturna.

Un horario base tiene un solo tipo, el de su día más nocturno (nocturna, luego mixta, luego diurna). El diálogo lo muestra y explica por qué, por ejemplo: «El viernes trabaja 2 h entre las 20:00 y las 6:00 (menos de 3 h 30 min).» Si la versión guardada tenía otro tipo, lo avisa: «Su horario guardado dice "Diurna"; al guardar queda "Mixta"».

El servidor lo calcula por su cuenta e ignora el `tipo` que mande el panel:

- `personalService.validarJornada` para el horario base;
- `calendarioPersonal.cambioValido` para los cambios de Horarios.

El panel lo sigue mandando por si habla con un servidor anterior. Las versiones guardadas conservan su tipo: la tabla es de solo inserción. Al revisar una ausencia aprobada solo cuentan las horas del día. Así, corregir el tipo de una versión vieja no bloquea en falso.

**El aviso de a. m. y p. m.** (17-nov-2026) antes solo revisaba las jornadas diurnas. Ahora revisa cualquier turno que pase de la medianoche y dure más de 12 h, en el panel y en el servidor (`avisoTurnoLargo`). Un turno de 12 h exactas, de 19:00 a 07:00, sí se acepta.

### «¿Desde cuándo aplica?»

Así se llama ahora la fecha del horario base y de los sueldos. Empieza en hoy y lleva la ayuda «Los días anteriores no se modifican.»

- **Horario base.** Un cambio no puede ir hacia atrás: el mínimo es hoy. El primer horario de alguien que ya trabajaba puede empezar en su ingreso, con el botón «Desde su ingreso (fecha)».
- **Sueldos.** Se elige cualquier día. El sueldo cubre la semana entera de ese día: «Aplica a toda la semana del lunes X (de lunes a domingo). Las semanas anteriores no se modifican.»

### El nombre real de la sucursal

La primera sucursal de un negocio nace como «Principal» (Superadmin) o «Sucursal principal» (registro Básico). En pantalla se muestra en su lugar el nombre del negocio. La regla está en `src/services/nombreSucursal.js` (`sqlNombreSucursal`) y la usan:

- las sucursales y el directorio de Equipo;
- Horarios, Asistencia y Hoy;
- las tablets y lo que recibe la tablet;
- las checadas y los recibos de prenómina.

La tablet y los recibos no repiten el nombre del negocio. **No cambian:**

- la fila guardada en `sucursales`;
- la bitácora;
- la exportación legal del registro de asistencia (`exportacionService.js`), que entrega el nombre guardado.

### Textos y celular

Los textos se revisaron para decir «horario» donde decían «jornada», «aplica» donde decían «rige» o «vigente», y «h trabajadas» en la tablet donde decía «h computables». La tabla completa de antes y después está en `docs/personal-textos-fase7.md`.

A 390 px ninguna pestaña se sale de lado, y todos los botones miden 44 px o más. Por eso subieron a 44 px:

- las flechas de semana;
- los botones de las filas;
- el nombre en Asistencia;
- el nombre en Equipo.

### Pruebas

`test/fase-personal-lenguaje.mjs` (puerto 4801; con `SOLO_MODELO=1` corre solo el cálculo del tipo). Cubre:

- la regla de la LFT;
- que el servidor no le cree al panel;
- a. m. y p. m.;
- «¿Desde cuándo aplica?»;
- la sucursal y que la exportación legal no cambia;
- los textos;
- el barrido de las seis pestañas a 390 px.

Las capturas quedan en `informes/personal-lenguaje/`.

## Incapacidades del IMSS (migración 178)

1-dic-2026, pedido del dueño: registrar incapacidades en Personal. Decisión del dueño sobre el pago: **no se pagan en la prenómina, los cubre el IMSS**.

### Registrar

- En **Permisos y vacaciones**, el botón **«+ Registrar incapacidad»**. También en la ficha de la persona, sección Permisos: **«Registrar incapacidad»** (solo si está activa). La ficha se queda abierta y se actualiza al guardar.
- Se captura como viene en el certificado:
  - tipo: enfermedad general, riesgo de trabajo o maternidad;
  - certificado: inicial, subsecuente o recaída;
  - folio (opcional; se guarda en mayúsculas y sin espacios);
  - primer día y días autorizados;
  - una nota opcional.
- La pantalla dice cuándo termina («Termina el miércoles 9 dic 2026. Regresa el jueves 10 dic 2026 si le toca trabajar.»). El servidor rechaza fechas que no cuadren con los días autorizados (`DIAS_NO_COINCIDEN`).
- La captura el administrador y queda **aprobada** al guardarla. Los días que cuenta son los de trabajo de su horario, sin descansos ni festivos, igual que un permiso.
- Un folio no puede estar en dos incapacidades vigentes del negocio (`FOLIO_REPETIDO`, dice de quién es). Si se capturó mal, se cancela la incapacidad y se registra de nuevo: el certificado es solo inserción.
- «+ Registrar periodo» ya no ofrece Incapacidad. La tablet sigue pudiendo pedir una incapacidad sin certificado (queda pendiente) y no puede mandar uno (`SIN_PERMISO`).
- Misma ruta de siempre: `POST /api/personal/ausencias` con `categoria: 'incapacidad'` y `incapacidad: { ramo, certificado, folio, dias }`. El motivo de la ausencia se arma con el certificado («Enfermedad general · certificado inicial · folio AB123456 · nota»), así que la lista, la ficha y Asistencia lo muestran sin cambiar su forma. La huella de las semanas cerradas no lee la tabla nueva.

### En la prenómina

- Cada día de trabajo que cubre una incapacidad aprobada se descuenta como una falta: **un salario del día**. Va en su propia línea, una por incapacidad («Incapacidad: lunes 9, martes 10, miércoles 11 · No se paga: la cubre el IMSS. Se descuentan 3 salarios del día (3 × $416.67).»), con el certificado.
- Una falta justificada como incapacidad desde Asistencia (sin periodo) se descuenta igual.
- Faltas e incapacidad juntas no descuentan más que el sueldo de la semana.
- Sin horario base no se inventa el salario del día: lo pide en «por decidir».
- En la tabla, «Descuentos» la incluye y la columna Faltas lleva «N de incapacidad». El CSV agrega al final «Días de incapacidad» e «Incapacidad MXN». El recibo para firma trae la línea.
- Permisos y vacaciones siguen sin descontarse. Fuera de alcance: el subsidio del IMSS, el ISR y el timbrado.

### Publicación y reversa

- `predeploy-178-personal-incapacidades.mjs` corre después de la 174. Es aditivo e idempotente: crea `xecador_incapacidades` (vacía) con el trigger de solo inserción de la 168. No toca las ausencias existentes.
- La reversa (`178_..._down.sql`) se niega si ya hay algún certificado capturado.
- Sin la 178 aplicada, registrar una incapacidad con certificado falla (escribe la tabla). El runner la aplica antes de arrancar el binario.
- Cambio de cálculo: una incapacidad que ya existía (sin certificado) ahora **sí** se descuenta en una prenómina nueva. Las prenóminas ya preparadas no cambian.

### Pruebas

`test/fase-personal-incapacidades.mjs` (puerto 4803; con `SOLO_MODELO=1` corre solo el cálculo). Cubre:

- el cálculo: descuento, tope con las faltas, justificación del día, sin horario base, CSV y recibo;
- el servidor: validaciones, folio repetido, reintento, encimarse con un permiso, solo inserción, la tablet y el operador;
- la pantalla a 390 px: el formulario, la fecha en que termina, la lista y la ficha.

Las capturas quedan en `informes/personal-incapacidades/`.

## Aceptar la semana por enlace (migración 182)

Lo mismo que «Revisar mi semana anterior» de la tablet, desde el teléfono del
empleado y para UNA semana. Sirve para quien no pasa por la tablet a tiempo
o para pedirle que vuelva a aceptar tras una corrección.

### Generarlo

- En **Asistencia**, al abrir a una persona en una semana ya terminada que no
  ha aceptado («Sin respuesta», «Pide corrección» o «Volver a aceptar»),
  aparece **Copiar enlace para aceptar**. Lo genera el administrador o quien
  tenga el permiso «Personal» (la encargada); la cajera no.
- El enlace se copia y se enseña en la pantalla: **lo manda la persona** (por
  WhatsApp, a mano). Xabor no le manda nada al empleado.
- No se genera para una semana sin terminar, sin registros, para un empleado
  de baja ni para uno sin PIN (el enlace se lo pide).
- Vence a los **14 días**. Se puede generar otro cuando se quiera; los
  anteriores siguen sirviendo hasta vencer.

### Qué ve el empleado

1. Abre el enlace: «Hola, (nombre)» y de qué semana se trata. Nada más.
2. Escribe **su PIN del checador**. El PIN de otra persona no sirve.
3. Ve sus días, el total y las correcciones (original, resultado, motivo,
   autor), igual que en la tablet.
4. **Estoy de acuerdo** o **Pedir una corrección** (con comentario). Con
   horas por revisar, un turno incompleto o sin horario no puede aceptar,
   igual que en la tablet; sí puede pedir la corrección.

Si la semana cambia entre que la ve y responde, el servidor lo rechaza
(409 SEMANA_CAMBIO) y la página le pide el PIN para verla de nuevo.

### Seguridad

- En la base solo queda el **hash** del enlace (`xecador_enlaces_semana`,
  de solo inserción), con quién lo generó y cuándo vence. El enlace en claro
  solo viaja en la respuesta a quien lo generó.
- La página no trae datos, no se guarda en caché, no manda el enlace a otro
  sitio (`no-referrer`), no se indexa y no usa la sesión de nadie: todo lo
  pide con el enlace en el cuerpo.
- Cinco PIN equivocados pausan **ese enlace** 15 minutos; con diez
  equivocados en total el enlace se bloquea («pide uno nuevo»). Cada intento
  se cuenta antes de revisar el PIN: muchos intentos a la vez no son más
  oportunidades. Los contadores viven en memoria (un reinicio los pone en
  cero; el enlace sigue venciendo a los 14 días). Esos fallos no cuentan
  para la tablet: quien tenga el enlace no puede dejar al empleado sin
  checar. Además, 30 errores desde una misma conexión la frenan 10 minutos.
- Tras el PIN bueno, un pase de 10 minutos (firmado y atado al enlace) para
  responder.
- La respuesta queda en `xecador_aceptaciones` con el **enlace** en lugar de
  la tablet (siempre una de las dos, nunca ambas). Para el administrador, la
  prenómina y las exportaciones es una aceptación como cualquier otra.
- Empleado dado de baja o módulo Personal suspendido: el enlace no abre.

### Publicación y reversa

- `predeploy-182-xecador-semana-enlace.mjs` corre después de la 180. Es
  aditivo e idempotente: crea la tabla de enlaces (vacía), agrega
  `enlace_id` a las respuestas y permite que `dispositivo_id` falte cuando
  hay enlace. Las respuestas existentes (todas de tablet) no cambian; el
  predeploy lo comprueba.
- Para revertir: primero el código. La tabla y la columna pueden quedarse:
  el código anterior no las lee. La reversa (`182_..._down.sql`, con psql y a
  mano) se niega si ya hay enlaces o respuestas por enlace.

### Pruebas

`test/fase-xecador-semana-enlace.mjs` (puerto 4861; con `SIN_NAVEGADOR=1` se
salta la pantalla). Cubre las reglas de la base, quién genera, para qué
semana, PIN y pausa (sin tocar la tablet), pase, huella, pendientes, enlace
vencido, baja, módulo, límite por conexión, la reversa y, en Chrome, copiar
el enlace en Asistencia y aceptar desde un teléfono de 390 px. Capturas en
`informes/semana-enlace/`.
