// Runner del Pre-Deploy Command de Railway para este release.
//
// Railway NO interpreta "&&" como un shell (comprobado en el deploy de
// hoy: con preDeployCommand="node a.mjs && node b.mjs" solo corrio a.mjs
// -- el resto quedo como argv ignorado, sin error, sin abortar). Este
// runner ejecuta cada script como su PROPIO proceso hijo (execFileSync),
// para que el process.exit(0) interno de cada uno nunca mate al runner
// antes de tiempo, y se detiene (exit 1) si cualquiera de los dos falla.
//
// Cada migracion sigue viviendo en su propio script angosto
// (predeploy-032-notificaciones-repartidor.mjs, predeploy-033-token-
// aceptacion-repartidor.mjs, predeploy-034-modo-conversacion-repartidor.mjs)
// -- este runner no duplica su logica, solo los invoca en orden. El nombre
// de archivo se quedo en "032-033" por no generar un rename innecesario;
// la lista SCRIPTS de abajo es la fuente de verdad de qué corre.
import { execFileSync } from 'child_process';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const CHECKS = [
  // Primero los secretos: sin SESSION_SECRET propio (o con el valor de
  // respaldo del código) no se migra ni se despliega nada.
  'predeploy-check-secretos.mjs',
  // Incidentes productivos del 21-sep: se prueban antes de tocar el esquema.
  // Si reaparece la doble confirmación, el menú pegado, el redirect de sesión
  // o el replay de pedidos viejos/cancelados, Railway conserva el deployment
  // anterior.
  'predeploy-check-incidentes.mjs',
  'predeploy-check-asistente.mjs',
];
const SCRIPTS = [
  '032-notificaciones-repartidor',
  '033-token-aceptacion-repartidor',
  '034-modo-conversacion-repartidor',
  '035-perfil-repartidor',
  '036-entregado-at-pedidos',
  '037-central-operaciones',
  '038-red-repartidores-config',
  '039-restaurante-mesas',
  '040-restaurante-integracion-ventas',
  '041-usuarios-mesero-pin',
  '042-password-reset',
  '043-impresion-edge',
  '045-nombre-visible',
  '046-auditoria-actor',
  '048-menu-automatico',
  '049-whatsapp-coexistence',
  '050-menu-multiimagen',
  '051-tienda-online',
  '052-impresion-legacy-idempotente',
  '053-impresion-legacy-pendientes',
  '054-pagos-routing-y-ids',
  '055-pagos-ciclo-vida',
  '056-pagos-expiracion',
  '057-promo-reservas',
  '058-compras-reales',
  // 059 va DETRAS de 058 y no es opcional: el codigo nuevo llama a
  // `nextval('folio_pedido_seq')` en cada pedido. Sin esta linea, un deploy
  // normal dejaria binario que exige una secuencia que nadie creo, y
  // `registrarPedido` fallaria en el primer pedido.
  '059-folio-durable',
  // 060 va PEGADA a la 059: es la barrera que hace segura la ventana en la que
  // el binario viejo --con su contador en memoria-- sigue vivo mientras la
  // secuencia ya existe. Sin ella, OLD puede reinsertar un folio historico que
  // el UNIQUE de `pedidos_activos` no bloquea porque ya no esta activo.
  '060-barrera-folio',
  // 061 sustituye la barrera de la 060 por un ledger de claims: cubre las 12
  // fuentes de folio que la 059 ya reconocia, no solo `pedidos`, y exige que la
  // activacion de un programado demuestre SU identidad, no solo su numero.
  '061-folios-claim',
  // 062 cierra P0-15C: un pedido programado nace como pedido ACTIVO, asi que su
  // folio ya esta reclamado como 'usado'. Sin la conversion atomica, el
  // programado queda pendiente para siempre y nunca se activa.
  '062-conversion-programada',
  // 063 cierra P0-11: deuda durable de emision operacional. Sin ella, un
  // pedido puede quedar aceptado en pedidos_activos sin ninguna obligacion
  // durable que garantice que llegue a cocina si el proceso muere antes de
  // terminar emitirPedido.
  '063-emision-operacional',
  '064-cortes-caja',
  // 067 amplia `tienda_promociones` con los tipos per-unit '2x1' y
  // 'segundo_descuento' (motor de promociones multi-canal). Idempotente y no
  // destructivo. Va aqui para que el ALTER corra ANTES de que el binario nuevo
  // (que ya conoce los tipos) empiece a atender pedidos.
  '067-promociones-multitipo',
  // 068 agrega `condiciones_modificadores` (jsonb) a `tienda_promociones`
  // (promociones condicionadas por modificadores). Idempotente y no destructivo:
  // solo una columna nullable. Corre ANTES de que el binario nuevo la lea.
  '068-promo-condiciones-modificadores',
  '070-compras-pagos-fondos',
  // 076 crea `conversacion_estado`: el pedido conversacional deja de vivir
  // solo en la memoria del proceso. Va ANTES de que el binario nuevo atienda
  // trafico -- `sesionDurable.js` escribe en cada turno, y un backend que
  // guarda en una tabla inexistente perderia el carrito igual que antes, solo
  // que ademas llenando el log de errores.
  '076-conversacion-durable',
  // 077 crea la constancia durable del webhook. Va ANTES del binario nuevo:
  // el webhook escribe ahi ANTES de acusarle recibo a Meta, asi que sin la
  // tabla fallaria cada mensaje entrante -- justo el punto que este cambio
  // quiere hacer seguro.
  '077-webhook-entrante',
  '078-whatsapp-continuidad',
  // 079 agrega rewards_config.canal_tienda. Va ANTES del binario nuevo
  // porque el mapa de canales de rewardsService la LEE en cada venta: sin la
  // columna, obtenerConfig devuelve una fila sin ese campo y la tienda
  // seguiria sin acumular -- exactamente el fallo que arregla. No enciende
  // nada para nadie (DEFAULT FALSE): el comportamiento solo cambia cuando un
  // negocio marca la casilla en su panel.
  '079-rewards-canal-tienda',
  // 080 crea el cliente canónico de la tienda (clientes_negocio y sus
  // satélites), agrega punteros NULLABLES a rewards_accounts y
  // pedidos_activos y el interruptor tienda_config.cuentas_clientes
  // (DEFAULT FALSE). Aditiva e idempotente; su backfill solo crea clientes y
  // pone punteros -- jamás mueve puntos (el predeploy lo verifica y aborta
  // si un saldo cambió). Va ANTES del binario nuevo porque el checkout con
  // sesión escribe pedidos_activos.cliente_id.
  '080-clientes-tienda',
  // 081 pone el índice (negocio, teléfono a 10 dígitos) sobre pedidos_activos
  // y hace el backfill de clientes_negocio desde los pedidos: solo INSERTA
  // clientes (DO NOTHING sobre los existentes); el predeploy aborta si
  // pedidos o Rewards cambian. Va ANTES del binario nuevo porque el tab
  // Clientes v2 lo consulta.
  '081-crm-clientes-negocio',
  // 082 añade a Restaurante el descuento de cuenta (con motivo y auditoría),
  // el efectivo recibido y el cambio por pago, y el contador de reimpresiones
  // del ticket. Solo columnas con default: el predeploy aborta si cambia el
  // número o el importe de cuentas, pagos o ventas de mesa. Va ANTES del
  // binario nuevo porque los totales de la cuenta leen descuento_monto.
  '082-restaurante-cobro',
  // 083 añade a Restaurante la división por consumo real: cobro_id y tipo de
  // cobro en los pagos, reverso auditado, la tabla de porciones por renglón
  // y la división del remanente. Solo columnas con default y una tabla
  // vacía; el predeploy aborta si cambia el número o el importe de cuentas,
  // pagos o ventas de mesa. Va ANTES del binario nuevo porque los totales
  // de la cuenta leen revertido_at.
  '083-restaurante-division-consumo',
  // 084 es la barrera durable contra una doble confirmación del agente. El
  // código productivo no puede arrancar confiando en agente_operaciones si el
  // predeploy no garantiza antes la tabla y sus dos UNIQUE (operación y
  // confirmación por ciclo de conversación).
  '084-agente-operaciones',
  // 085 depende de la 084 y conserva los efectos que aún no pudieron salir.
  // Debe existir antes de que el agente nuevo atienda el primer mensaje del
  // deployment.
  '085-agente-outbox',
  // 086 cierra el incidente XAB-0458: una confirmación de pago ya había
  // mandado la comanda a cocina, pero datos.estado conservaba pendiente_pago
  // y el replay podía ocultar el pedido del tablero. Repara las fotografías y
  // deja un trigger que las mantiene alineadas con el estado SQL autoritativo.
  '086-estado-pedidos',
  // 087 crea la configuración y el recibo idempotente de facturación por
  // negocio. Va antes del binario que expone esas rutas.
  '087-facturacion',
  // 088 agrega a cortes_caja tres columnas informativas (descuento_manual,
  // descuento_promocional, rewards_canjeados) -- solo ADD COLUMN con DEFAULT,
  // no bloquea nada ni le exige nada al binario viejo si algo sale mal. Va
  // ANTES del binario nuevo porque cerrarCorte()/listarCortes() ya las
  // nombran explícitamente en su INSERT/SELECT.
  '088-cortes-descuentos-promociones',
  // 089 le pone fecha a cada clave de `configuracion`, que es donde viven
  // todos los interruptores del producto y donde no había ni una. Va aquí, al
  // final, porque nada depende de ella para arrancar: es para poder contestar
  // «¿desde cuándo está así este negocio?» la próxima vez que haga falta.
  '089-configuracion-fechada',
  // 090 rellena la fecha real de cierre de los ciclos legacy desde el libro
  // de operaciones. Va después de 084 (que crea el libro) y al final porque
  // toca conversaciones vivas bajo el mismo lock que usa WhatsApp.
  '090-agente-terminado-en',
  // 091 agrega tienda_promocion_usos.canal con DEFAULT compatible con el
  // binario anterior, backfill y NOT NULL. No toca limite_usos ni el ciclo
  // reserva/consumo; POS/WhatsApp son filas de auditoria, no de enforcement.
  '091-tienda-promocion-usos-canal',
  // 092 deja de sobrescribir la única devolución en datos.devolucion: crea un
  // ledger append-only y sólo backfillea la evidencia que aún existe.
  '092-devoluciones-venta',
  // Autofactura nativa y facturación de servicios: estas migraciones se
  // mantienen por encima del último esquema productivo (092).
  '093-autofactura-xabor',
  '094-autofactura-emision',
  '095-autofactura-portal',
  '096-facturacion-servicios',
  // 097 crea las formas de cobro configurables del mostrador y siembra las
  // de hoy (Rappi, Transferencia). Aditiva e idempotente. Va ANTES del
  // binario nuevo porque la Caja y la ruta de cobro la leen; si faltara,
  // las dos usan la lista inicial en memoria y nadie se queda sin cobrar.
  '097-formas-cobro',
  // 098 separa el catálogo que puede ofrecer el agente de WhatsApp del menú
  // operativo. Va antes del binario nuevo: sin la tabla, el agente falla
  // CERRADO (carta vacía → una persona), nunca con la carta completa.
  '098-catalogo-whatsapp',
  // 099 agrega la traza de turnos y las columnas del outbox que el commit del
  // turno escribe en la misma transacción que el estado. Aditiva.
  '099-agente-turnos',
  // 100: el menú en imagen solo sale revisado contra la carta vigente. Va
  // antes del binario nuevo: sin sus funciones, el envío cae al menú en texto
  // (fallo cerrado), nunca a una imagen sin revisar. No aprueba nada.
  '100-revision-menu-whatsapp',
  // 101: quitar o cambiar platillos con autorización (PIN de quien autoriza,
  // motivo por código, bitácora de lo que se quita). Va antes del binario
  // nuevo: la cancelación y el quitar de lo pendiente escriben la bitácora.
  // Solo columnas nullables y una tabla vacía; aborta si cambia un renglón,
  // un pago o una venta de mesa.
  '101-restaurante-cancelaciones',
  // 102: liberar una mesa sin consumo (motivo de por qué se liberó). Va
  // antes del binario nuevo: /liberar escribe estas columnas. Solo columnas
  // nullables; aborta si cambia una cuenta, un pago o una venta de mesa.
  '102-restaurante-liberar-mesa',
  // Botones: asociaciones durables y elecciones; apagados por omisión.
  '103-agente-botones',
  '104-agente-elecciones',
  '105-agente-edicion-interactiva',
  '106-agente-flows',
  '107-agente-flow-repetible',
  '108-agente-servicios-mapo',
  '109-promociones-vigencia-local',
  '110-agente-actividad-formulario',
  '111-whatsapp-estados-mensaje',
  // 112: bitácora de correcciones de caja (fondo y movimientos con el día
  // abierto). Antes del binario nuevo: la corrección escribe aquí.
  '112-caja-correcciones',
  // 113: bitácora del vencimiento de pausas del bot por conversación. Antes
  // del binario nuevo: el job escribe aquí y /estado-bot lee el último
  // vencimiento. Una tabla vacía; aborta si cambia una pausa o una revisión.
  // El job no hace nada sin `whatsapp_pausa_vence_horas` en el negocio.
  '113-pausa-vencimientos',
  // 114: la telemetría de formularios admite los pasos de la tienda (TIENDA,
  // DIRECCION). Solo amplía un CHECK; sin ella el binario funciona igual (el
  // evento se pierde en su SAVEPOINT).
  '114-actividad-formulario-tienda',
  // Separación de preparación por comensal. Columna nullable, sin activar negocios.
  '115-ordenes-por-persona',
  '116-conversaciones-atencion',
  '117-comprobantes-lecturas',
  '118-formulario-pantalla',
  // Cancelación de CFDI desde Xabor: tabla nueva, sin tocar las existentes.
  '119-cancelacion-cfdi',
  // Descarga SAT por negocio: columnas nuevas y datos de 'default' al negocio con e.firma.
  '120-sat-descarga-por-negocio',
  // Avisos de Facturapi sobre recibos: dos tablas nuevas, vacías.
  '121-facturapi-webhooks',
  // Facturación fase 1: bitácora nueva y marca de CFDI de venta cancelado.
  '122-facturacion-bitacora-cancelada',
  // Facturación fase 2: plazo por negocio y mes desde el que Xabor hace la global.
  '123-facturacion-plazo',
  // Facturación fase 3: globales de Xabor (tablas nuevas, vacías) y formas de pago por negocio.
  '124-factura-global',
  // Dólares en el mostrador: bitácora del tipo de cambio (vacía: nadie los
  // acepta hasta encenderlos) y la clave 'dolares' reservada en formas_cobro.
  '125-pos-dolares',
  // Dólares en Mesas: metodo 'dolares' y tres columnas vacías en los pagos
  // de mesa. Antes del binario nuevo: el cobro de mesa en dólares escribe ahí.
  '126-mesas-dolares',
  // Xecador (directorio de empleados): 'personal' en el CHECK de módulos y dos
  // tablas nuevas, vacías. No enciende ni apaga el módulo para ningún negocio.
  // Ojo con la 051, que también reescribe ese CHECK con su propia lista: si
  // alguna vez volviera a aplicarse habiendo filas 'personal' (las crea el alta
  // de negocios), su ALTER fallaría y detendría el despliegue antes de llegar
  // aquí. Cualquier migración futura que toque ese CHECK debe incluir 'personal'.
  '127-xecador-empleados',
  // Xecador, Parte A (catálogo completo): sucursal, fecha de ingreso, NSS,
  // datos de la baja, PIN con hash, versión del expediente y jornadas con
  // vigencia. Aditiva; necesita la 127 (justo arriba). No cambia ninguna fila.
  '128-xecador-catalogo',
  // Xecador, Parte B1 (checador): tablets autorizadas, checadas de solo
  // inserción, bloqueo temporal del PIN, avisos y foto opcional. Aditiva;
  // necesita la 128 (justo arriba). No cambia ninguna fila.
  '129-xecador-checadas',
  // Xecador, Parte B2: correcciones de checadas (eventos nuevos que apuntan a
  // la original; solo inserción). Aditiva; necesita la 129 (justo arriba).
  '130-xecador-correcciones',
  // Xecador, Parte B3: checadas sin conexión (origen, motivos de revisión, IP,
  // hora calculada con la referencia del servidor) y revisiones. Aditiva;
  // necesita la 130 (justo arriba).
  '131-xecador-sin-conexion',
  // Xecador: checar solo con el PIN (índice del PIN, único por negocio).
  // Aditiva; necesita la 131 (justo arriba). No cambia ninguna fila.
  '132-xecador-pin-indice',
  // Xecador: «Revisada» para las alertas de secuencia (turnos que no cuadran).
  // Aditiva; necesita la 131. No cambia ninguna fila.
  '133-xecador-revisiones-secuencia',
  // Xecador: PIN + cara (consentimiento, cara registrada y cifrada, cómo salió
  // la cara en cada checada). Aditiva y apagada; necesita la 132.
  '134-xecador-cara',
  // Pedidos de temporada (formulario de Thanksgiving por ventana de entrega):
  // dos tablas nuevas, sin campañas. Aditiva; no cambia ninguna fila. Es la
  // 135 y no la 134 porque la 134 ya la tiene apartada feat/xecador-cara.
  '135-pedidos-temporada',
  // Descuento al abrir para quien escribió con el negocio cerrado: bitácora
  // de envíos, uno por cliente. Aditiva (tabla nueva y vacía). Va antes del
  // binario: sin ella el job no manda nada. Es la 136: la 133 y la 135 ya
  // están en producción y la 134 la tiene apartada feat/xecador-cara.
  '136-descuento-tras-cierre',
  // Xecador, Parte B4 (horas y faltas): extra autorizada y faltas justificadas
  // por día, de solo inserción. Aditiva (tabla nueva y vacía); necesita la 128
  // y la 129. Es la 138: la 134 la tiene apartada feat/xecador-cara y la 137
  // feat/numero-por-sucursal.
  '138-xecador-ajustes-dia',
  // Pedidos de temporada: pagos (anticipo, precio congelado y movimientos que
  // solo se anulan), estado de entrega, captura en el panel y bitácora de
  // solo inserción. Aditiva; necesita la 135. Los pedidos existentes quedan
  // «Sin pago» y «Agendado». Es la 139: la 134 la tiene apartada
  // feat/xecador-cara y la 137 feat/numero-por-sucursal.
  '139-temporada-pagos-entrega',
  // Mesas: precuentas registradas (folio y hora en el papel), bitácora de la
  // cuenta (mover de mesa, autorizaciones de supervisor, quién cobró) y
  // autorizaciones a distancia. Tres tablas nuevas y vacías; el candado y el
  // cobro identificado se encienden por negocio en `configuracion`. Va antes del binario: imprimir una
  // precuenta ya escribe en restaurante_precuentas.
  '140-restaurante-candado-precuenta',
  // Temporada: una campaña puede decir en qué otra sucursal se prepara
  // (CEDIS); esa sucursal la ve en solo lectura. Una columna NULL y un índice
  // parcial; necesita la 139. Va antes del binario: /temporada la lee.
  '141-temporada-preparada-en',
  // Campañas de WhatsApp con plantilla aprobada por Meta: cola en
  // campana_envios (un redeploy ya no la corta) y acuses reales por wamid.
  // Columnas NULL o constantes, índices parciales y una regla NOT VALID. Va
  // antes del binario: el trabajo de la cola lee las columnas nuevas.
  '142-campanas-whatsapp-plantilla',
  // Saneamiento de Clientes, fase 1: teléfonos del negocio, marca de interno
  // con bitácora, campañas por tandas (tope en 24 h, pausa por rechazos) y la
  // baja guardada en el cliente. Tablas nuevas vacías y columnas NULL o
  // constantes. Va antes del binario: la Lista y la cola leen lo nuevo.
  '143-clientes-saneamiento',
  // 144: segundo factor (TOTP) de Superadmin e IP en la bitácora. Antes del
  // binario nuevo: requireSuperadmin lee superadmin_totp y la bitácora
  // escribe la columna ip. Aborta si cambia un superadmin o la bitácora.
  '144-superadmin-2fa',
  // 145: límites de intentos y sesiones cerradas en la base. Antes del
  // binario: el login, los PIN y el cierre de sesión escriben las dos tablas.
  '145-limites-y-sesiones',
  // 146: saneamiento de Clientes, fase 2: versiones del aviso de promociones
  // de la tienda y, en cada aceptación, el folio y la versión que vio el
  // cliente. Una tabla nueva y vacía, dos columnas NULL y un índice único
  // parcial sobre una fuente sin filas. Necesita la 143. Va antes del
  // binario: la tienda y el reconciliador leen lo nuevo.
  '146-aviso-promociones',
  // 149: saneamiento de Clientes, fase 3: Rewards solo para inscritos. Tres
  // columnas NULL en rewards_accounts (cuándo, por dónde y quién inscribió),
  // una en rewards_config (desde cuándo cuenta el vencimiento) y la bitácora
  // de ajustes, nueva y vacía. Ninguna cuenta queda inscrita: las que existen
  // siguen «sin inscribir» con su saldo intacto. La 147 y la 148 las tomó la
  // rama feat/xabor-basico-150. Va antes del binario: la acumulación, la caja
  // y la tienda leen lo nuevo.
  '149-rewards-inscripcion',
  // Aditiva, opcional si Básico sigue apagado. Activarlo sin su esquema
  // completo aborta; preparar tablas nuevas requiere XABOR_MIGRAR_BASICO=SI.
  '150-basico-saas',
  // 160: avisos del panel (la campanita). Una tabla nueva y vacía; solo la
  // usa el negocio con avisos_panel_v1 encendida. Del 150 al 159 los tomaron
  // otras ramas (Fase 0, Fase 2, xabor-basico y la Fase 4). Va antes del
  // binario: con la bandera encendida, los avisos se guardan aquí.
  '160-avisos-panel',
  // 161: Fase 2, datos estructurados de producto y modificadores. Aditiva:
  // menu_productos.tipo nace 'platillo' en todos, dos columnas NULL en los
  // artículos de mesa y cuatro tablas nuevas y vacías (el registro de líneas
  // y los emparejamientos de Rappi). Nació como 151, número que ya ocupa
  // Básico en producción. Va antes del binario: el editor del Menú, la
  // captura de Mesas y el proceso del registro leen lo nuevo.
  '161-lineas-estructuradas',
  // 162: permiso explícito para conservar Personal en negocios propios al
  // ser superadmin. Nace apagado; no cambia cuentas ni membresías.
  '162-superadmin-personal',
  '163-selfonboarding',
  // 164: asistente del restaurante, Fase 1 (avisos de la campanita). Cuatro
  // tablas nuevas y vacías; solo las usa la sucursal con
  // asistente_restaurante_v1 encendida. Va antes del binario: la corrida de
  // la mañana escribe aquí.
  '164-asistente-restaurante',
  // 165: asistente del restaurante, Fase 3 (la IA redacta y el resumen por
  // WhatsApp). Una columna NULL en las corridas, dos tablas nuevas y vacías y
  // dos tipos más en la lista cerrada de la campanita. Va antes del binario:
  // la revisión de la mañana y el resumen escriben aquí.
  '165-asistente-ia-resumen',
  // 166: asistente del restaurante, Mejora 1 (el botón de cada tarjeta). Una
  // tabla nueva y vacía que anota qué botón se usó. Va antes del binario: al
  // pulsar un botón, el panel escribe aquí.
  '166-asistente-acciones',
  '167-personal-semanas',
  '168-personal-ausencias-cierres',
  // 169: asistente del restaurante, Mejora 4 (ver qué revisó). Una columna
  // NULL en las corridas con la lista de revisiones. Va antes del binario: la
  // revisión de la mañana la escribe (aparte; si falla, la corrida sigue).
  '169-asistente-revisiones',
  '170-personal-calendario',
  '171-personal-prenomina',
  // 175: bitácora de cambios a la cuenta de mesa tras la precuenta. Solo
  // amplía los tipos de la bitácora de la 140. Va antes del binario: aplicar
  // o quitar un descuento escribe ahí en la misma transacción.
  '175-restaurante-bitacora-cambios',
  // 172: asistente del restaurante, Fase 5 (Pregúntale al asistente). El gasto
  // de la IA acepta 'pregunta' y nace la tabla de preguntas, vacía. Va antes
  // del binario: la ruta nueva escribe ahí con cada pregunta. Va después de
  // la 175 porque se publicó después; no dependen una de la otra.
  '172-asistente-preguntas',
  // 173: Personal, vacaciones por aniversario y traslado de saldos. Va al
  // final porque se publicó después de la 175 y la 172; no depende de ellas
  // (solo de la 171 de la prenómina).
  '173-personal-vacaciones-automaticas',
  // 176 (30-nov-2026): permisos por persona. Aditiva: perfil y casillas en
  // usuario_negocios, vacíos para todos (el staff sigue siendo el operador de
  // antes). Va antes del binario: la pantalla de Usuarios las escribe. Va
  // después de la 173 porque se publicó después; no dependen una de la otra.
  '176-permisos-por-persona',
  // 177 (30-nov-2026): aparatos dados de alta para entrar con PIN (Fase 2 de
  // usuarios). Aditiva: una tabla nueva, nace vacía. No depende de la 176.
  '177-aparatos-pin',
  // 174: checador, por qué una checada quedó «sin foto». Una columna NULL en
  // xecador_checadas. Va antes del binario: la tablet nueva manda el motivo y
  // el servidor lo escribe al registrar. Va al final porque se publicó después
  // de la 176 y la 177; no depende de ellas (solo de las tablas del Xecador).
  '174-xecador-foto-motivo',
  // 178 (1-dic-2026): incapacidades del IMSS en Personal. Aditiva: una tabla
  // nueva, solo inserción, que nace vacía; las ausencias de la 168 no cambian.
  // Va antes del binario: registrar una incapacidad escribe ahí. Va al final
  // porque se publica después de la 174; solo depende de la 168.
  '178-personal-incapacidades',
  // 179 (1-dic-2026): tarjeta de Rewards con QR. Aditiva: una tabla nueva que
  // nace vacía; la función queda apagada hasta encender rewards_tarjeta_qr_v1
  // en `configuracion`. Va antes del binario: emitir una tarjeta escribe ahí.
  // Va al final porque se publica después de la 178; no depende de ella.
  '179-rewards-tarjetas',
  // 180 (2-dic-2026): la tarjeta de Rewards en Google Wallet. Aditiva: dos
  // tablas nuevas que nacen vacías; nada se manda a Google sin credenciales
  // en el servidor y rewards_wallet_google_v1 encendida. Depende de la 179
  // (la llave foránea a rewards_tarjetas), por eso va detrás.
  '180-rewards-wallet',
  // 182 (4-dic-2026): aceptar la semana por enlace (B5 del checador). Aditiva:
  // una tabla nueva de solo inserción y la respuesta del empleado puede traer
  // la tablet o el enlace. Depende de la 167 (xecador_aceptaciones); va al
  // final porque se publica después de la 180. La 181 la tiene apartada la
  // rama de Apple Wallet.
  '182-xecador-semana-enlace',
  // 181 (2-dic-2026): la tarjeta de Rewards en Apple Wallet. Aditiva: tres
  // columnas nuevas en rewards_wallet_pases que nacen vacías y dos tablas
  // nuevas (iPhones registrados); nada se firma ni se avisa sin
  // APPLE_WALLET_CREDENCIALES en el servidor y rewards_wallet_apple_v1
  // encendida. Depende de la 180; va después de la 182 porque se publica
  // después (no depende de ella).
  '181-rewards-wallet-apple',
  // 183 (4-dic-2026): lealtad por visita (tarjeta de sellos). Aditiva:
  // columnas con su valor de fábrica, el modo nace en 'puntos' para todos, y
  // la CHECK de tipos de movimiento admite cuatro tipos nuevos de visitas.
  // Va antes del binario: acumular, canjear y mostrar leen esas columnas. Va
  // al final porque se publica después de la 181; no depende de ella.
  '183-rewards-visitas',
  // 185 (4-dic-2026): mensajes a la tarjeta de Wallet. Aditiva: una tabla
  // nueva que nace vacía y dos columnas con valor de fábrica en
  // rewards_wallet_pases; nada se manda sin rewards_mensajes_v1 encendida.
  // Depende de la 180 y la 181; va al final porque se publica después de la
  // 183. La 184 la tiene apartada otra rama.
  '185-rewards-mensajes',
  // 186 (5-dic-2026): una sola tarjeta de Rewards para varias sucursales.
  // Aditiva: una tabla nueva que nace vacía (ninguna sucursal unida) y una
  // columna que nace en NULL en rewards_movements. Va antes del binario:
  // acumular, canjear y mostrar leen las dos. Va al final porque se publica
  // después de la 185; la 184 sigue apartada en otra rama.
  '186-rewards-programa-compartido',
  // 187 (5-dic-2026): el premio de la tarjeta de visitas a la medida (pesos,
  // porcentaje con tope o un producto gratis, y nombre del cupón). Aditiva:
  // columnas que nacen en 'pesos' y vacías, así que nada cambia al publicar.
  // Va antes del binario: la caja, la tarjeta y los pases leen esas columnas.
  // Va al final porque se publica después de la 186.
  '187-rewards-premio-tipos',
  // 188 (5-dic-2026): escalera de premios en la tarjeta de visitas (hasta 3
  // escalones antes del premio final, cupones guardados y varios platillos
  // por cupón). Aditiva: dos columnas que nacen NULL y una tabla vacía, así
  // que nada cambia al publicar. Va antes del binario: la caja, la tarjeta y
  // los pases leen la tabla. Va al final porque se publica después de la 187.
  '188-rewards-escalera-premios',
];

for (const nombre of CHECKS) {
  // `test/` no entra a la imagen productiva (.dockerignore). Estos checks
  // viven junto al runner para que la barrera exista también dentro de Docker,
  // no solo en el checkout local.
  const ruta = join(__dirname, nombre);
  console.log(`[predeploy-run] Comprobando ${nombre}...`);
  try {
    execFileSync(process.execPath, [ruta], { stdio: 'inherit', env: process.env });
  } catch (e) {
    console.error(`[predeploy-run] FALLO en ${nombre} -- se conserva el deployment anterior.`);
    process.exit(1);
  }
}

for (const nombre of SCRIPTS) {
  const ruta = join(__dirname, `predeploy-${nombre}.mjs`);
  console.log(`[predeploy-run] Ejecutando predeploy-${nombre}...`);
  try {
    execFileSync(process.execPath, [ruta], { stdio: 'inherit', env: process.env });
  } catch (e) {
    console.error(`[predeploy-run] FALLO en predeploy-${nombre} -- se aborta el deploy.`);
    process.exit(1);
  }
}

// La migración puede haber sido idempotente/no-op, pero el binario nuevo no
// puede arrancar si alguna tabla, índice o columna financiera sigue faltando.
// Esta barrera corre DESPUÉS de 087/088/089/091/092 y es exclusivamente READ ONLY.
console.log('[predeploy-run] Ejecutando gate financiero...');
try {
  execFileSync(process.execPath,
    [join(__dirname, 'release-gate-financiero.mjs')],
    { stdio: 'inherit', env: process.env });
} catch (e) {
  console.error('[predeploy-run] FALLO en gate financiero -- se conserva el deployment anterior.');
  process.exit(1);
}

// Última puerta, ya con el esquema completo: inspecciona en READ ONLY todos
// los negocios que tienen el agente encendido. Un checkout huérfano, un pago
// sin derivar, una carta vacía o dos pedidos idénticos vivos conservan el
// deployment anterior.
console.log('[predeploy-run] Ejecutando barrera de datos productivos...');
try {
  execFileSync(process.execPath,
    [join(__dirname, 'release-gate.mjs'), '--db-only', '--all-agent-businesses'],
    { stdio: 'inherit', env: process.env });
} catch (e) {
  console.error('[predeploy-run] FALLO en barrera de datos -- se conserva el deployment anterior.');
  process.exit(1);
}
console.log('[predeploy-run] Todos los pasos completados.');
process.exit(0);
