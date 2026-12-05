# Xabor — Agente de Pedidos y Panel de Comandas

## Descripción
Sistema de gestión de pedidos para restaurante. Recibe órdenes por WhatsApp, llamada y presencial (POS). Las muestra en un panel web en tiempo real con WebSocket, imprime comandas de cocina y tickets de cliente, y envía reportes diarios por WhatsApp.

## Stack
- **Backend**: Node.js 22 (>=22.12.0, ver `.nvmrc`/`engines`) + Express, ESModules (`"type": "module"`). Migración preparada localmente; la versión productiva debe verificarse al desplegar.
- **Base de datos**: PostgreSQL (Railway) vía `pg` pool
- **WebSocket**: `ws` nativo. Lista CERRADA de rutas: `/ws/panel` (sesión +
  membresía), `/ws/superadmin` (Superadmin) y `/ws/print-agent` (Edge; nada
  antes de autenticar terminal y token). Cualquier otra ruta —incluida la raíz
  `/` del print-agent legado, retirada el 27-sep-2026— recibe 404 sin tocar la
  base. Todo mensaje entrante mide como mucho 64 KiB (`MAX_PAYLOAD_WS`; lo
  mayor que manda un Edge son 63,173 bytes) y toda conexión tiene escucha de
  `error`: sin ella, un frame inválido termina el proceso. El print-agent
  ignora el JSON que no es objeto y recoge con `.catch` cualquier error de un
  mensaje. El upgrade de `/ws/panel` y `/ws/superadmin` pasa por
  `prepararUpgrade`: escucha de `error` del socket antes de consultar la base,
  `.catch` con 503 genérico y una sola respuesta. Antes, un reset TCP en esa
  espera terminaba el proceso. `leerCookieSesion` ya no lanza con una cookie
  mal codificada. `initDB` ya no siembra `print_agent_legacy_activo`.
  No hay envío a todos los sockets (el `broadcast()` global se retiró el
  27-sep-2026): cada emisión elige una clase autenticada y su identidad
  (`broadcastNegocio`, `broadcastSuperadmin`, `enviarTrabajoATerminal`,
  `broadcastPrintAgentNegocio`), y un `/ws/print-agent` sin autenticar no
  recibe nada. `scripts/check-websocket-lista-cerrada.mjs` (predeploy) exige
  todo esto. Los lotes offline (`sala_lote`, `llevar_lote`) NO caben en 64 KiB:
  ver `docs/ws-limite-mensajes-edge.md` antes de integrarlos.
- **Push notifications**: Web Push API + VAPID (`web-push`)
- **WhatsApp**: Meta Cloud API (whatsapp-meta.js)
- **Versión de la Graph API**: una sola, `versionGraph()` en
  `src/services/metaVersionGraph.js` (v25.0 desde el 27-nov-2026; antes `v20.0`
  escrita a mano, caducada el 24-sep). `META_GRAPH_VERSION` en Railway la cambia
  sin tocar código; `v20.0` deja las URLs como antes. El arranque escribe
  `[Startup] Graph API de Meta: vNN.0`. `scripts/check-graph-version-unica.mjs`
  (predeploy) rechaza versiones escritas a mano y URLs de Graph sin versión. La
  versión de los WEBHOOKS es otra cosa: la tiene cada campo en el App Dashboard.
- **Deploy**: Railway, **manual** (el auto-deploy desde GitHub está apagado — ver «Desplegar a producción»)
- **Timezone**: `America/Matamoros` (CST, UTC-6)

## Estructura de archivos
```
src/
  server.js              # Servidor Express principal, rutas API, WebSocket, jobs
  orders/orderManager.js # Gestión en memoria + emisión WS de pedidos activos
  services/database.js   # Pool PostgreSQL, todas las funciones de DB
  channels/
    whatsapp-meta.js     # Webhook y envío Meta Cloud API
    rappi.js             # Webhook Rappi
  agent/
    brain.js             # Lógica del agente conversacional (OpenAI)
    session.js           # Sesiones de conversación en memoria
    prompts.js           # System prompts
  services/
    clip-api.js          # Generación de enlaces de pago Clip
    rappi-api.js         # OAuth + endpoints Rappi
    learner.js           # Análisis semanal de conversaciones
panel/
  index.html             # Panel de comandas (SPA, sin framework)
  sw.js                  # Service Worker para push notifications
  login.html             # Login simple
public/
  menu.png               # Imagen del menú
```

## Variables de entorno (Railway)
```
DATABASE_URL             # PostgreSQL connection string (Railway provee)
ADMIN_TOKEN              # Contraseña del administrador del panel
PANEL_PASSWORD           # Contraseña del operador (staff)
OPENAI_API_KEY           # GPT-4o para el agente conversacional
WHATSAPP_TOKEN           # Meta Cloud API token
WHATSAPP_PHONE_ID        # ID del número de WhatsApp Business
WHATSAPP_VERIFY_TOKEN    # Token de verificación del webhook
VAPID_PUBLIC_KEY         # Para Web Push (generar con web-push)
VAPID_PRIVATE_KEY        # Para Web Push
VAPID_EMAIL              # mailto:admin@xabor.mx
WHATSAPP_ADMIN_NUMERO    # Número admin para reporte diario (ej: 528781234567)
RAPPI_CLIENT_ID          # OAuth Rappi
RAPPI_CLIENT_SECRET      # OAuth Rappi
```
> **Pagos (Clip y otros)**: ya NO se configuran por variable de entorno global.
> Cada negocio guarda sus propias credenciales cifradas por negocio (Superadmin
> → Negocios → Integraciones → Pagos, o `PUT /api/superadmin/negocios/:id/integraciones/pagos/:proveedor`).
> Ver `docs/pagos-multiempresa.md` y `docs/alta-clip-negocio.md`.

> **Canal de voz: RETIRADO (27-sep-2026, decisión del dueño).** Ya no existen
> `/webhook/voice/start` ni `/ws/voice` (el upgrade responde 404), ni
> `ELEVENLABS_*` / `DEEPGRAM_API_KEY`. `scripts/check-voz-retirada.mjs` (en el
> predeploy) falla si alguna pieza vuelve. Quedan solo los datos históricos
> (`transcripciones_voz`) y su consulta de administrador (pestaña Llamadas).

## Tablas principales en PostgreSQL
```sql
clientes           -- telefono (PK), nombre, ultima_visita, bot_pausado
pedidos            -- historial (WhatsApp/llamada, con FK a clientes)
pedidos_activos    -- todos los pedidos en curso (folio PK, datos JSONB, estado)
pedidos_programados-- pedidos agendados para fecha futura
mensajes           -- historial de chat WhatsApp
llamadas           -- registro histórico de llamadas de voz (canal retirado)
transcripciones    -- mensajes de cada llamada
push_subscriptions -- suscripciones Web Push
menu_categorias    -- categorías del menú
menu_productos     -- productos con precio
caja_fondo         -- fondo inicial de caja por día
```

> **Nota**: `pedidos_activos` es la fuente de verdad para corte de caja y ventas. Los presenciales solo se guardan aquí (la tabla `pedidos` tiene FK de teléfono que bloquea presenciales).

## Roles del panel
- **admin** — acceso completo: Comandas, POS, Corte, Historial, Ventas, Chats, Llamadas, Menú
- **staff** — acceso limitado: Comandas, POS, Chats

El token se genera como `hash(contraseña)`. El middleware `requireAdmin` compara contra `TOKEN_ADMIN`.

> **Contraseña global: solo fuera de producción (19-nov-2026).** En producción
> `POST /api/auth/login` responde 410 y `TOKEN_ADMIN`/`TOKEN_STAFF` no valen en
> ninguna ruta (`src/services/accesoLegado.js`). El panel entra por `/login`
> con correo y contraseña. Reversa sin código: `XABOR_ACCESO_LEGADO=permitir`
> en Railway. Las suites locales siguen usando el token legado.
>
> **«Cancelar pedido» del personal (Fase 1, 21-nov-2026).** Pide la clave
> PERSONAL de quien autoriza (la de quitar platillos en mesas, migración 101;
> la da el administrador en Configuración › Usuarios), con el mismo contador
> de 5 intentos. `ADMIN_PASSWORD` ya no cancela. Sin nadie con clave en el
> negocio, cancela solo el administrador con su sesión. Queda en
> `datos.cancelacion`: `por` (quién lo pidió) y `autorizo`/`autorizo_nombre`.
>
> **Bitácora de cuentas de Mesas (migración 175).** Lo que cambia una cuenta
> después de imprimir su precuenta se ve en vivo en `/bitacora-cuentas` (solo
> administrador) y en el Corte de caja; los datos los da
> `GET /api/restaurante/bitacora-precuenta` (`src/services/bitacoraCuentas.js`).
> Con la bandera `restaurante_identificar_cambios` (apagada sin fila), lo que
> BAJA una cuenta con precuenta impresa (rebajar, quitar, cancelar, descontar,
> revertir un cobro, liberar) pide el nombre y el PIN de quien lo hace
> (`IDENTIFICACION_REQUERIDA`, cuerpo `quien: { usuario_id, pin }`) y queda a
> su nombre; la sesión se anota aparte (`cambio_identificado`). Las cajeras
> son usuarios «Mesero o cajera» (nombre y PIN). Suite:
> `test/fase-restaurante-bitacora-cambios.mjs`.
>
> **Permisos por persona (Fase 1, migración 176).** Cada usuario `staff`
> tiene un perfil (`cajera` / `encargado`, columna `usuario_negocios.perfil`)
> y casillas sueltas encima (`permisos_agregados`, `permisos_quitados`). Sin
> perfil = Cajera sin casillas = el operador de antes. El administrador tiene
> todo y no se edita; el mesero no gana nada aunque su fila traiga perfil.
> Catálogo, perfiles y el mapa de qué ruta abre cada permiso viven en
> `src/services/permisos.js` (`RUTAS_POR_PERMISO`): `requireAdminSeguro`
> deja pasar a un staff solo si el método + patrón exacto de la ruta
> (`req.route.path`) está en el mapa y la persona tiene el permiso. Lo que no
> está en el mapa sigue siendo solo de administrador (lista cerrada). Los
> eventos de Chats del WebSocket siguen la misma regla (`PERMISO_EVENTO_WS`),
> releída en cada envío. Se edita en Configuración › Usuarios › «Permisos»
> (`panel/usuarios-permisos.js`, `PUT /api/admin/usuarios/:id/permisos`,
> solo administrador, con auditoría `usuario_permisos_cambiados`). Una ruta
> nueva de una pantalla con permiso se agrega al mapa A PROPÓSITO; la suite
> `test/fase-permisos-por-persona.mjs` barre todas las rutas de
> administrador como Encargado.
>
> **Permiso «Personal» (1-dic-2026).** La encargada de sucursal (staff con
> el permiso; lo trae el perfil Encargado) administra empleados, horarios,
> asistencia, permisos, vacaciones e incapacidades. Sueldos, prenómina,
> cierre de la semana y tablets siguen SOLO del administrador. Cada ruta con
> `...puertas` (Personal) debe estar en `RUTAS_POR_PERMISO.personal` o en
> `SOLO_ADMIN` de `test/fase-personal-permiso-encargado.mjs`: una ruta nueva
> de Personal obliga a decidir.
>
> **Entrar con PIN (Fase 2, migración 177).** En un aparato dado de alta
> (cookie `xabor_aparato`; en `aparatos_pin` solo su sha256), `/login`
> muestra «¿Quién eres?» y el staff entra con su nombre y su PIN; el
> administrador sigue con correo. La sesión lleva `apa` (el aparato) en el
> token y `sesionDeAparatoValida()` (`src/services/aparatosPin.js`) la
> exige en TODO punto que lee la membresía de una sesión del panel (HTTP y
> WebSocket): una lectura nueva de membresía sin esa revisión rompe
> `test/fase-entrar-con-pin.mjs`. No cambia de sucursal ni abre Superadmin.
> «Cambiar de usuario» cierra la sesión anterior solo tras el PIN bueno.
> Intentos por persona en la MISMA llave que la estación de meseros. Un
> «Mesero o cajera» con «Dar acceso al panel» pasa a `staff` y sale de
> `/mesero`. Rutas en `aparatosPinRutas.js`; operación y reversa en
> `docs/entrar-con-pin.md`.
>
> **Portal del repartidor** (`/api/repartidor/*` salvo las ofertas): solo para
> un negocio activo con el módulo «repartidores» encendido; apagarlo cierra
> también los tokens ya emitidos. Una suite que use el portal debe encender
> el módulo (ver `test/fase-portal-repartidor.mjs`).

## Flujo de un pedido WhatsApp
1. Cliente escribe → webhook `/webhook/whatsapp` → `brain.js` genera respuesta con GPT-4o
2. Al confirmar → `registrarPedido()` → `guardarPedidoActivo()` + broadcast WS `nuevo_pedido`
3. Panel recibe WS → `agregarPedido()` → muestra comanda + auto-imprime comanda de cocina (800ms delay)
4. Staff cambia estado (en_preparacion → listo → entregado)
5. Al entregar → `archivarPedidoActivo()` (estado = 'entregado' en pedidos_activos)

## Impresión térmica (EC Line 80mm)
- **Comanda cocina** (`imprimirComanda`): número de orden grande, cliente, modalidad, items sin precios — auto-print al llegar pedido
- **Ticket cliente** (`imprimirTicketCliente`): receipt completo con RFC, Gran Total, monto en letras — auto-print al registrar el pago (Confirmar cobro y ✏️ Pago de la comanda); el botón 🧾 queda para reimprimir
- Ambos usan popup aislado (`window.open`) para evitar que el UI del panel interfiera con la impresión

## Jobs automáticos en server.js
- Cada 5 min: activar pedidos programados, sincronizar estado Rappi, reconciliar pagos Clip pendientes
- Cada minuto: el resumen por WhatsApp del asistente. APAGADO desde la Fase 4
  (27-nov-2026): no manda nada salvo `XABOR_ASISTENTE_RESUMEN_WA=permitir`,
  que no se pone sin orden del dueño; las recomendaciones se ven en
  Reportes › Asistente. Ver `docs/asistente-resumen-whatsapp.md`. El reporte
  de las 22:01 se retiró (27-nov-2026)

## Entorno local de pruebas (Docker) — receta completa

Reconstruido desde cero el 2026-09-09 en una máquina nueva. Los pasos van en
este orden; saltarse uno produce errores que no dicen lo que realmente falta.

**0. Fines de línea.** Desde el 2026-09-09 el repo trae `.gitattributes`, que
fija LF para todo y CRLF para `.bat`/`.cmd`. Con él, un clon nuevo queda bien
sin configurar nada.

Antes no existía, y el síntoma vale la pena recordarlo porque no se parece en
nada a su causa: un Git recién instalado en Windows trae `core.autocrlf=true`
y convertía 639 de los 652 archivos a CRLF al clonar. Git no lo reporta como
cambio, pero Node lee los bytes crudos, y las suites que hacen aserciones
sobre el HTML del panel fallaban sin mencionar jamás los fines de línea
(`fase-impresion-self-service` fue una). Para auditar cualquier checkout:
`git ls-files --eol | Select-String 'w/crlf'` — solo deben salir `.bat` y
`.cmd`.

Si alguna máquina ya tiene un checkout en CRLF, no hace falta `reset --hard`:
basta `git config core.autocrlf false` y reescribir en disco los archivos
desajustados quitándoles el `\r`. Después, **`git update-index --refresh`** —
sin eso `git status` sigue mostrando cientos de archivos "modificados" que en
realidad solo tienen la caché de `stat` vieja, y se pierde media hora
persiguiendo un diff que no existe.

**1. Base de datos.** Postgres 18.4 (la misma que producción), contenedor
`pg-restv2`, puerto `55453`, base `edged1`:
```powershell
docker run -d --name pg-restv2 -e "POSTGRES_PASSWORD=<local>" -e POSTGRES_DB=edged1 -p 55453:5432 postgres:18.4
```
Después: `docker start pg-restv2`.

**2. SSL es obligatorio, también en local.** El pool de `src/services/database.js`
trae `ssl: { rejectUnauthorized: false }` fijo porque Railway lo exige, y esa
opción gana sobre `sslmode=disable` en la cadena de conexión. Un contenedor
Postgres recién creado NO trae SSL, y el síntoma es
`FALLO: The server does not support SSL connections`. Se le genera un
certificado autofirmado (basta con autofirmado: `rejectUnauthorized` está en
`false`) y se prende SSL por `ALTER SYSTEM`, que persiste en
`postgresql.auto.conf`:
```powershell
$pgdata = (docker exec pg-restv2 psql -U postgres -d edged1 -tAc 'show data_directory').Trim()
docker exec -u root pg-restv2 bash -c "openssl req -new -x509 -days 3650 -nodes -text -subj '/CN=localhost' -out $pgdata/server.crt -keyout $pgdata/server.key && chmod 600 $pgdata/server.key && chown postgres:postgres $pgdata/server.key $pgdata/server.crt"
docker exec pg-restv2 psql -U postgres -d edged1 -c "ALTER SYSTEM SET ssl='on'" -c "ALTER SYSTEM SET ssl_cert_file='server.crt'" -c "ALTER SYSTEM SET ssl_key_file='server.key'"
docker restart pg-restv2
```

**3. Variables.** Copiar `dev-local.env.example.cmd` a `dev-local.env.cmd`
(ignorado por git) y llenarlo. `INTEGRATIONS_ENCRYPTION_KEY` no es texto libre:
debe ser **Base64 de exactamente 32 bytes** o `cifradoIntegraciones.js` falla
cerrado.

**4. Esquema — son TRES fuentes, no una.** Aplicar en este orden:
- `node test/aplicar-migraciones.mjs` — pero su lista `ORDEN_MIGRACIONES` está
  escrita a mano y **termina en `050`**. No recorre `migrations/`.
- `node scripts/predeploy-0NN-*.mjs` de la **051 a la 068**, en orden. Ahí vive
  el esquema posterior (`tienda_promociones`, pagos, folios, cortes).
- La **065** y la **066** no tienen script `predeploy`: se aplican a mano con
  `psql -f migrations/065_ajustes_cierre.sql` y `066_conversaciones_control.sql`
  (`facturas_pedido`, `ajustes_cierre`, `conversaciones_control`).
- La **087** (facturación por negocio) y la **089** (autofactura) sí tienen
  predeploy: `node scripts/predeploy-087-clientes-fiscales.mjs` y
  `node scripts/predeploy-089-autofactura-xabor.mjs` (o `psql -f` de su `.sql`).
  La 087 exige la 065 aplicada antes. Ninguna de estas está en
  `aplicar-migraciones.mjs`: ese runner no cubre las migraciones recientes.

Al terminar deben existir **81 tablas** en `public` (86 con la 087 y la 089).

En producción las migraciones se aplican EXCLUSIVAMENTE por el runner del
Pre-Deploy Command de Railway (`scripts/predeploy-run-032-033.mjs`, arreglo
`SCRIPTS`): no hay autodescubrimiento de `migrations/` y una migración que no
esté en esa lista no llega nunca a producción. Los `*_down.sql` no los ejecuta
nadie en automático: solo a mano, con `psql`, y a propósito.

**5. Datos de prueba.** `node test/seed-datos-prueba.mjs`. Genera
`test/.datos-prueba.json`; sin ese archivo ~20 suites revientan con un
`ENOENT` que no menciona el seed por ningún lado.

**6. Correr una suite.** Cargar las variables y `node test/<suite>.mjs`. En
PowerShell **no** uses `2>&1` con node: envuelve stderr en ErrorRecord y
ensucia el diagnóstico. Redirige a archivo (`> $log 2>&1`) y lee el archivo.

## Desplegar a producción

**Comprueba el comportamiento antes de hacer push.** El 21-sep-2026, un push a
la rama configurada `prod/mesero-shadow-v3` inició automáticamente un build de
Railway. Esto contradice la observación anterior de que el auto-deploy estaba
apagado. Un push a esa rama se trata desde ahora como un despliegue; no ejecutes
además `redeploy` si Railway ya creó un deployment para el commit. Cuando no lo
haga, el despliegue explícito es:

```powershell
railway redeploy --yes --from-source
```

**Secretos obligatorios (19-nov-2026).** En producción (`NODE_ENV=production`
o cualquier `RAILWAY_*`), el primer chequeo del predeploy
(`scripts/predeploy-check-secretos.mjs`) y el arranque del servidor
(`src/services/guardaSecretos.js`) fallan sin `SESSION_SECRET` propio o
sin `META_APP_SECRET` (la firma del webhook de WhatsApp; Fase 1, 21-nov), y
Railway conserva el deployment anterior. `RAPPI_WEBHOOK_FIRMA` distinta de
`exigir` solo avisa. La imagen de Docker trae `NODE_ENV=production`: un
predeploy local en Docker necesita que se le pasen `SESSION_SECRET` y
`META_APP_SECRET`. Cambiar `SESSION_SECRET` cierra todas las sesiones y
afecta a las llaves derivadas del Xecador (ver `pinIndice.js`,
`sinConexionCripto.js`): decidirlo antes, nunca de pasada.

Detalles que cuestan tiempo si no se saben:

- **`railway link` es por DIRECTORIO.** Ejecutar el comando desde otra carpeta
  falla con `No linked project found`. Hay que estar en `C:\xabor-agent`.
- El comando escupe un *warning* de deprecación de `railway.json` que tapa su
  propia salida. Con `--json` responde limpio: `{"success":true}`.
- `--from-source` toma **el último commit del origen configurado**, no el
  checkout local. Si alguien más mergeó a `main` antes, ese trabajo también sale
  a producción — conviene mirar `git log HEAD..origin/main` antes de desplegar.

**Verificar que llegó, no suponerlo.** `/health` responde 200 con el build
viejo igual que con el nuevo, así que no prueba nada por sí solo. Lo que sí
prueba: buscar una huella del código nuevo en lo que sirve producción, por
ejemplo `Invoke-WebRequest https://xabor.mx/app` y comprobar que aparece un
identificador que solo existe en el commit recién desplegado. Para cambios de
servidor no hay huella externa equivalente: ahí la confirmación real es una
conversación de prueba.

**La hora de los logs de Railway es UTC-6**, no UTC. Se confirmó con una línea
de Postgres que traía `UTC` embebido junto al sello del panel. Confundirlo lleva
a concluir que un smoke corrió sobre código viejo cuando corrió sobre el nuevo.

## Principio innegociable: Estabilidad operacional primero

> El restaurante nunca deja de vender mientras evolucionamos el producto.

XABOR procesa pedidos reales. El flujo crítico es:
```
WhatsApp → IA → Pedido → Comanda → Impresión → Repartidor → Confirmación
```

**Componentes protegidos** — antes de modificar cualquiera de estos, explicar el riesgo y obtener aprobación:
- `src/agent/brain.js` — lógica conversacional
- `src/channels/whatsapp-meta.js` — recepción y envío WA
- `src/orders/orderManager.js` — registro y estado de pedidos
- `panel/index.html` — gestión de estados e impresión
- `src/server.js` rutas `/pedidos` y `/pedidos/:id/estado`

**Estrategia por defecto para nuevas features:**
- Módulos nuevos en archivos nuevos; no modificar críticos para agregar funcionalidad nueva
- Feature flags en tabla `configuracion` para activar/desactivar sin redeploy
- Jobs en background nunca en el path síncrono de respuesta al cliente
- Si hay duda sobre el riesgo: módulo independiente primero, integración después

## Convenciones importantes
- **No avanzar** integraciones de pago ni cambios en producción sin aprobación del dueño
- IDs de pedido: `XAB-NNNN` (folio secuencial, nunca se reutiliza)
- `panelListo` flag: evita auto-print de pedidos existentes al reconectar WS (3s de gracia)
- `actualizarContador()` es null-safe — el elemento `#contador` puede no existir
- Git: hacer commits siempre desde PowerShell en Windows, NUNCA desde el sandbox de Claude (corrompe archivos)
- **Errores de ruta (Fase 1, 21-nov-2026):** `capturarErroresAsync()`
  (`src/services/erroresAsync.js`) manda a `next(err)` el rechazo de una ruta
  async, y `manejadorErroresFinal` responde 500 sin detalles internos. Antes,
  un rechazo sin `try/catch` terminaba el proceso para todos los negocios.
  Un rechazo fuera de una petición se anota como `unhandledRejection` y el
  servidor sigue
- **Formas públicas (Temporada y tienda):** tope de pedidos vigentes por
  teléfono en una campaña (`XABOR_TEMPORADA_MAX_POR_TELEFONO`, 3) y de pedidos
  CREADOS por conexión en una hora (`XABOR_TEMPORADA_LIMITE_ENVIO_HORA`, 6;
  `XABOR_TIENDA_LIMITE_PEDIDOS_HORA`, 15), en memoria (`limiteAltas.js`). El
  webhook de Clip: 60 por minuto por conexión (`XABOR_CLIP_WEBHOOK_LIMITE`)

## Estado actual (julio 2026)
- Push notifications: funcionando en desktop y computadora del negocio ✅
- Corte de caja: solo visible para admin ✅
- Reporte diario WhatsApp de las 22:01: RETIRADO (27-nov-2026). Las
  recomendaciones del asistente se ven en Reportes › Asistente (Fase 4); su
  resumen por WhatsApp quedó apagado
- Editar forma de pago: disponible para admin en comandas activas e historial ✅
- Comanda cocina vs Ticket de cliente: separados, auto-print es comanda sin precios ✅
- CLAUDE.md en repo para contexto entre sesiones y máquinas ✅
- Configuración del negocio desde panel (Config tab, tabla configuracion) ✅
- Seguimiento de pedido por WhatsApp: cliente pregunta estado → respuesta directa de DB ✅
- Notificación automática "listo" al cliente por WA al cambiar estado en panel ✅
- Escalación de quejas: WhatsApp al admin (WHATSAPP_ADMIN_NUMERO) + SMS Twilio fallback ✅
- Monitoreo de errores: alerta WA al admin si bot falla 3+ veces en 5 min ✅
- Inventario rápido: checkbox disponible/agotado en tab Menú del panel (ya existía) ✅
- Cancelaciones: botón 🚫 en comandas activas (admin), estado=cancelado, excluido del corte ✅
- Devoluciones: botón ↩ en historial (admin), monto+motivo, se refleja en corte ✅
- Control de descuentos: staff ≤ 10%, motivo obligatorio, admin sin límite ✅
- CFDI con Facturapi: servicio facturapi.js, modal en panel, genera factura timbrada ✅
- Rewards en la tienda en línea: acumula y canjea en el checkout web. Se
  enciende por negocio con la casilla «Tienda en línea» (Rewards → Config);
  nace APAGADA para no cambiarle la configuración a nadie. Ver
  `docs/rewards-tienda-online.md` ✅

## Historial de decisiones importantes

### Impresión
- Se usa popup aislado (`window.open`) para imprimir — evita que el UI del panel aparezca en la impresión
- **Comanda** (🍽️): formato cocina, número de orden grande, sin precios, auto-print al llegar pedido
- **Ticket de cliente** (🧾): receipt completo, título "TICKET DE CLIENTE"
- El ticket de cliente sale SOLO al registrar el pago (`imprimirTicketDePago`): al
  confirmar el cobro de un pedido abierto y al fijar la forma de pago desde la
  comanda. No sale desde el Historial (ahí el modal es una corrección de un pedido
  ya cerrado), ni en un reintento sobre un pedido ya cobrado, ni si el servidor
  rechaza. Si el navegador bloquea la ventana emergente, el panel avisa: el
  silencio dejaría al operador entregando un pedido sin comprobante
- Impresora: EC Line 80mm

### Rewards — canales
- El canal de una venta se traduce a un interruptor de `rewards_config` con
  `MAPA_CANAL_CONFIG` (rewardsService.js). Es FUENTE ÚNICA: la acumulación y
  el canje de la tienda lo usan los dos. Un canal que no esté en ese mapa NO
  acumula (fallo cerrado, a propósito).
- `tienda_online` faltaba en ese mapa desde la 051. `undefined` es falsy, así
  que la tienda nunca dio un punto — en silencio y para todos los negocios.
  Corregido con la migración 079 (`canal_tienda`, DEFAULT FALSE).
- **Programa compartido (186, 5-dic-2026).** El `tenant_id` de las tablas
  `rewards_*` es el PROGRAMA, no siempre el negocio: una sucursal unida (desde
  Superadmin) usa el de la dueña. Todo código nuevo de Rewards resuelve
  `programaRewards(negocio)` para cuentas, config, tarjetas y mensajes, y deja
  en el negocio sus pedidos, su Lista, su WhatsApp y su módulo; cada
  movimiento nuevo lleva `sucursal_id`. Ver `docs/rewards-programa-compartido.md`
- **Cupón a la medida (187, 5-dic-2026).** El premio de visitas puede ser en
  pesos, un porcentaje con tope o un producto del menú gratis, con nombre
  propio opcional. Todo texto o pase nuevo del cupón sale de
  `premioVisitas(config)` (`estadoVisitas(...).premioInfo`), y con
  `clasico` (pesos sin nombre) usa las frases de SIEMPRE: los pases de Apple
  no cambian de huella. El monto lo calcula el servidor contra la venta
  (`montoPremioEnVenta`); el de un producto, con el precio del menú de la
  sucursal. Ver `docs/rewards-premio-tipos.md`
- **Escalera de premios (188, 5-dic-2026).** Hasta 3 premios antes del
  final (`visitas_escalones`) y hasta 5 platillos por cupón (se descuenta el
  más barato que venga en la venta). El final sigue saliendo del saldo; cada
  escalón ganado es una fila de `rewards_cupones` con la FOTO de su premio
  (cambiar la escalera no toca lo ya ganado). Una venta usa UN cupón (el
  mismo índice único de `premio` por folio) y la cajera elige cuál
  (`rewards_canje_cupon`). Sin escalones ni cupones guardados, todo sale
  igual que en la 187: lo nuevo se decide con `conEscalera(estado)` y las
  llaves nuevas solo aparecen con escalera. Ver
  `docs/rewards-escalera-premios.md`
- `pedido.total` NO significa lo mismo en todos los flujos: el POS clásico lo
  fija ANTES del canje (bruto) y el POS `por_cobrar` y la tienda lo fijan ya
  rebajado (neto). `datos.rewards_canje` es la señal que los distingue en
  `acumularPuntos`; sin ella se descontaba el canje dos veces.

### Corte de caja
- `obtenerVentas` y `obtenerResumenVentas` leen de `pedidos_activos` (JSONB), NO de `pedidos`
- Razón: la tabla `pedidos` tiene FK de teléfono que bloquea pedidos presenciales (teléfono "—")
- `pedidos_activos` es la fuente de verdad — contiene todos los canales

### Reporte diario WhatsApp (RETIRADO el 27-nov-2026)
- El de las 22:01 usaba un solo número global y la conexión de un negocio por
  omisión; Meta lo rechazaba cada noche. Se quitó del servidor
- `POST /api/admin/reporte-diario/enviar` queda solo para superadmin y responde 410
- `WHATSAPP_ADMIN_NUMERO` se queda: la usan las alertas de quejas
- El resumen por WhatsApp del asistente (Fase 3, plantilla
  `xabor_resumen_asistente_v1`) quedó apagado en la Fase 4: el dueño quiere
  las recomendaciones en pantalla, en Reportes › Asistente. Ver
  `docs/asistente-resumen-whatsapp.md`

### Editar forma de pago
- Solo admin puede editar (middleware `requireAdmin`)
- Endpoint: `PATCH /api/admin/pedido/:folio/pago`
- Actualiza en `pedidos_activos` con `jsonb_set`
- Se refleja en tiempo real vía WebSocket (`actualizar_pago`)
- Botón morado ✏️ Pago visible en comandas activas y en historial

### Seguimiento de pedido por WhatsApp
- En `whatsapp-meta.js`, antes de llamar a Claude, se detecta si el mensaje es una consulta de estado
- Regex: `/en\s*qu[eé]\s*va|estado.*pedido|cu[aá]nto\s*falta|ya\s*est[aá]\s*list.../i`
- Si hay pedido activo con ese teléfono en `pedidos_activos`, se responde directamente
- DB function: `obtenerPedidosActivosPorTelefono(telefono)` — busca por `datos->'cliente'->>'telefono'`
- Si no hay pedido activo, Claude responde de forma natural

### Notificación "listo" / "va en camino" al cliente
- En `PATCH /pedidos/:id/estado` el texto lo decide `src/services/avisosEstadoPedido.js`
- Desde el 15-oct-2026 (decisión de Mario, pedido de los trabajadores): «Listo» es
  «Listo, en espera de recolección» en el panel. A domicilio, al pulsar Listo se avisa
  «listo, en breve sale con el repartidor». El «va en camino» se manda al pulsar
  «🛵 Entregado a repartidor», que es el «Entregado» de los pedidos a domicilio:
  la tarjeta sale del tablero como antes y el historial dice «Entregado a repartidor»
- Recoger en tienda: «listo, puedes pasar» al estar listo y nada al entregar
- No envía sin teléfono real («—», vacío o el técnico `rappi-…`), ni si el estado no
  cambió (doble clic): el estado anterior se lee de la memoria, no de la base
- Tampoco a un pedido de días anteriores (17-oct-2026): pasadas 12 h de su hora
  (la programada, o la de registro) no se avisa. Cerrar uno viejo desde «Sin cerrar
  de días anteriores» usa la misma ruta y es una corrección, no una entrega
  (XAB-1401 de Acuña, del 9-oct, habría recibido «va en camino» el 17)

### Escalación de quejas
- `notificarEscalacion(telefono)` en `whatsapp-meta.js`
- Primero envía WA al admin (`WHATSAPP_ADMIN_NUMERO`)
- Luego SMS Twilio como fallback si `TWILIO_SMS_NUMBER` está configurado

### Monitoreo de errores
- Contador en memoria en `whatsapp-meta.js`: array `errores[]` con timestamps
- Si 3+ errores en 5 minutos → envía WA de alerta al admin
- `alertaEnviada` flag evita spam; se resetea tras 15 minutos

### Git — regla crítica
- **NUNCA hacer commits desde el sandbox de Claude** — corrompe archivos (trunca el contenido)
- Siempre hacer `git add`, `git commit`, `git push` desde PowerShell en Windows
- Si hay `index.lock` o `HEAD.lock`: `Remove-Item C:\xabor-agent\.git\*.lock -Force`

### Computadora del negocio
- El repo fue copiado por USB — está desactualizado
- Para actualizar: `cd C:\xabor-agent && git pull origin main`
- Abrir carpeta `C:\xabor-agent` en Cowork para que lea este CLAUDE.md automáticamente

## Pendientes

### POS completo (COMPLETADO ✅)
- Cancelaciones con motivo — botón admin en comandas, excluidas del corte ✅
- Devoluciones con monto+motivo — botón admin en historial, resta del corte ✅
- Control de descuentos por rol — staff ≤ 10%, motivo obligatorio ✅
- CFDI vía Facturapi — requiere `FACTURAPI_KEY` en Railway ✅
- Inventario: toggle disponible/agotado en tab Menú ✅

### Agente WhatsApp
- Imagen del menú automática: el marcador `<ENVIAR_MENU>` ya existe y funciona;
  el prompt ya instruye al bot a usarlo. Verificar con cliente real si se envía bien.

### SaaS / Productización
- Guía de onboarding para nuevos restaurantes (Railway + WA + variables de entorno)
- Modelo de negocio: mensualidad, por pedido, setup fee

### Técnicos
- Push notifications en móvil: pendiente verificar (en desktop/computadora del negocio ya funciona)
- JWT con expiración (tokens estáticos actuales son menos seguros)
