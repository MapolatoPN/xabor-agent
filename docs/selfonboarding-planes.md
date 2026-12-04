# Alta autónoma de Xabor

El mismo registro crea negocios Básico o Pro. `/registro?plan=basico` y
`/registro?plan=pro` comparten `/api/publico/registro-basico/*`; se conservan
las direcciones anteriores y los enlaces de verificación ya emitidos.

El servidor fija la oferta al solicitar el correo: Básico, 150 MXN con siete
días de prueba; Pro, 900 MXN sin prueba, instalación incluida. Verificar el
correo crea el negocio y al administrador, pero no autoriza ningún cobro.
La cuenta inicia sesión y continúa en `/empezar`.

Un reenvío de correo no puede reiniciar una solicitud consumida ni retirar
su vínculo con la suscripción, aunque haya leído al usuario antes de que
termine una confirmación concurrente. La condición se comprueba otra vez
al bloquear y actualizar la solicitud en PostgreSQL.

Pro requiere `XABOR_ALTA_PUBLICA_PRO=true`. Básico conserva su bandera y
política de invitaciones. Cerrar el registro no cancela los contratos existentes.
El CTA de Pro de la web abre el registro cuando su bandera está activa;
conserva la solicitud acompañada cuando está cerrada o no responde el servicio.
El formulario acompañado sigue disponible para quien necesita ayuda y para
clientes existentes que quieran cambiar de plan. No se crean cuentas duplicadas
ni se convierten contratos Básico en Pro automáticamente.

## Celular verificado (migración 184)

El celular es obligatorio y se confirma con un código por WhatsApp antes de
crear el negocio. El orden es: el registro guarda el celular a 10 dígitos y
manda el enlace al correo; el enlace abre `/activar-basico`, donde «Enviarme
el código» manda un WhatsApp al celular **guardado en la solicitud** (el
navegador no puede elegir otro número); con el código correcto se crea el
negocio.

- El código tiene 6 dígitos y vence en 5 minutos. En la base va solo su HMAC.
- Cinco intentos fallidos lo queman. Pedir otro revoca el anterior.
- Topes: 3 códigos por solicitud, 3 por celular y 6 por IP cada 15 minutos
  (compartidos entre réplicas en `limites_registro_basico`). Registrarse otra
  vez con otro correo no reinicia el tope del celular. Meta cobra cada código.
- Abrir el enlace no manda nada: hay que pulsar el botón (los filtros de
  correo que abren enlaces no gastan mensajes).
- El aviso de alta al dueño dice «Celular verificado (WhatsApp)».

### El número de WhatsApp de Xabor

El código sale con un número **de Xabor**, no con el de un negocio: en el alta
todavía no hay negocio (`src/services/codigoAltaWhatsapp.js`). No depende de
`OTP_PROVEEDOR` ni de Twilio, que son del código de la tienda. Variables de
Railway:

| Variable | Qué es |
| --- | --- |
| `XABOR_ALTA_WA_PHONE_ID` | El *phone_number_id* del número de Xabor (WhatsApp Manager › Números de teléfono, o «Configuración de la API»). |
| `XABOR_ALTA_WA_TOKEN` | Token de un usuario del sistema del portafolio de Xabor con `whatsapp_business_messaging` sobre esa cuenta. Uno permanente evita el vencimiento de 60 días de los tokens del registro insertado. |
| `XABOR_ALTA_WA_PLANTILLA` | Nombre de la plantilla aprobada. |
| `XABOR_ALTA_WA_IDIOMA` | Idioma de la plantilla; `es_MX` si falta. |

La plantilla se crea en WhatsApp Manager con categoría **Autenticación**,
entrega «Copiar código», idioma *Spanish (MEX)*; se recomienda marcar el aviso
de seguridad y el vencimiento de 5 minutos. El servidor la llena con el código
en el cuerpo y en el botón.

Ese número **no se da de alta como canal de ningún negocio**. El webhook
descarta los mensajes que llegan a un `phone_number_id` sin negocio, así que si
alguien le contesta no despierta a ningún bot.

**Sin las tres primeras variables, en producción el alta queda cerrada**:
`/estado` responde `habilitado:false` y `/solicitar` responde 503. Fuera de
producción el código se escribe en el log del servidor. Que el canal esté
configurado no prueba que Meta entregue: si Meta rechaza (plantilla no
aprobada, token vencido), el alta responde «No pudimos enviarte el código» y el
motivo (estado HTTP y código de Meta) queda en el log sin números de teléfono.
Si el celular no tiene WhatsApp, Meta acepta el envío y no lo entrega: la
página le pide a la persona revisar que ese número tenga WhatsApp.

## Contratación y acceso

Se reutilizan la aplicación, webhook, conciliación y cancelación SaaS de
Mercado Pago. La referencia nueva es `xabor-pro:<uuid>`; las anteriores
`xabor-basico:<uuid>` se conservan. La mensualidad del contrato guardado es
la autoridad al comprobar las facturas y pagos, también para reembolsos,
renovaciones y cancelaciones. Nunca se toma el precio ni el negocio del body.

El cliente revisa la renovación y autoriza el checkout personalmente. Un
contrato autorizado no acredita una mensualidad: Pro obtiene acceso después
de un pago aprobado y verificado. La cancelación conserva lo ya pagado.
Sin acceso comercial, solo están disponibles la gestión de la suscripción y
la lectura de la guía, ambas para el administrador autenticado. Las ventas,
el menú, WebSocket, tienda pública y canales siguen sujetos a la vigencia.

Documentación del flujo de pago pendiente:
https://www.mercadopago.com.mx/developers/es/docs/subscriptions/integration-configuration/subscription-no-associated-plan/pending-payments

## Configuración guiada

La guía lee los datos reales del negocio de la sesión. No permite declarar
pagados los contratos ni marcar conectada una integración. Enlaza a las
pantallas habituales de Configuración, Menú, Mesas, Tienda y entrenamiento.
Los pasos opcionales se muestran aparte para que la instalación de una
impresora no impida empezar en mostrador. La asignación de impresoras no
acredita la salida física del papel: la guía pide revisarla en el negocio.

Pro incluye los módulos de la oferta vigente. Voz y el asistente de IA no se
habilitan. Repartidores queda contratado pero pendiente de configuración:
no se abre su portal público ni se implementa la futura red regional. La
automatización de WhatsApp nace apagada, y conectar Meta exige sus cuentas
y su autorización. Las tarifas de mensajería de Meta, el equipo y las tarifas
de otros proveedores no se incluyen en los 900 MXN.

El aviso de alta verificada al correo comercial configurado incluye el plan
y distingue una prueba Básico de un Pro pendiente de pago. Es un aviso
secundario: un fallo del correo al dueño no elimina el negocio ni revierte
el registro; la lista de Superadmin conserva la nueva alta.

## Migración y publicación

La migración 163 añade tres columnas a las solicitudes y amplía la regla de
referencias de suscripción. Las filas anteriores quedan como Básico con
siete días; no se cambia su precio, sus módulos, sus datos ni sus contratos.
El predeploy requiere `XABOR_MIGRAR_BASICO=SI` si faltan esas columnas,
rechaza una preparación parcial y comprueba la referencia Pro antes de arrancar.
No se debe abrir Pro sin publicar el binario compatible y aplicar la migración.

La publicación productiva y la apertura de Pro requieren la aprobación
expresa de su propietario. Las pruebas locales usan cuentas sintéticas,
proveedores en localhost y bloqueo de red externa; no acreditan un cobro real.
