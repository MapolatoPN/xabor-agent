# Código de acceso de la tienda por WhatsApp

## Por qué

«Mi cuenta» de la tienda en línea entra con teléfono y un código de 6 dígitos
(`docs/clientes-tienda.md`). Ese código salía por SMS de Twilio
(`OTP_PROVEEDOR=sms`), y **desde el 21-sep-2026 ningún SMS sale**: Twilio
responde 21660 a cada envío. Al 4-dic, 120 personas habían pedido su código
en Obispado y Acuña (290 intentos) y nadie lo recibió. El cliente veía «No
pudimos enviarte el código».

El 4-dic Mario aprobó mandarlo **por el WhatsApp del propio negocio**.

## Cómo funciona

- El código sale del **número de WhatsApp del negocio** de la tienda (sus
  credenciales cifradas, las mismas de las campañas y del bot), nunca de un
  número global.
- Fuera de la ventana de 24 h Meta solo entrega una **plantilla aprobada**.
  Para códigos existe la categoría **Autenticación**: el texto lo fija Meta
  (el código «es tu código de verificación», la recomendación de no
  compartirlo y el aviso de que caduca en 5 minutos) con un botón **Copiar
  código**. No se puede cambiar ni agregar nada.
- Cada negocio tiene su propia cuenta de WhatsApp Business (WABA), así que la
  plantilla hay que **darla de alta en cada negocio**, con el mismo nombre
  (`xabor_codigo_acceso`, idioma `es_MX`).
- El destinatario va como en las campañas: `52` + los 10 dígitos.
- Si el envío falla (plantilla sin aprobar, número sin WhatsApp, token
  vencido), el cliente ve «No pudimos enviarte el código por WhatsApp…», el
  código queda revocado y el log dice
  `[OTP] No se pudo enviar el código por whatsapp: Meta respondió 400 (código N)`.
  **Nunca** se cae a SMS ni a otro canal.
- Todo lo demás no cambia: 6 dígitos, 5 minutos, un solo uso, 5 intentos,
  3 códigos por teléfono y 20 por IP cada 15 minutos.

Código: `src/services/otpProveedores.js` (envío) y
`src/services/otpPlantillaWhatsapp.js` (estado y alta de la plantilla, rutas
de Superadmin).

## Activación (la hace Mario, después de publicar)

1. **Superadmin › Negocios › (el negocio) › Integraciones › WhatsApp.** Abajo
   aparece «Código de acceso de la tienda»: el nombre de la plantilla, su
   estado en Meta y por dónde sale hoy el código.
2. **«Crear plantilla del código»** (pide confirmación). Queda «PENDING»:
   Meta la revisa. Si ya existe, no se duplica: el botón está apagado y la
   ruta responde lo que hay.
3. **«Revisar de nuevo»** hasta que diga ✅ APPROVED. Repetir 1–3 en cada
   negocio con cuentas encendidas (hoy Obispado y Acuña).
4. Railway → servicio `xabor-agent` → Variables: **`OTP_PROVEEDOR = whatsapp`**.
   Railway redepliega; esperar `SUCCESS`. Ninguna otra variable hace falta.
5. Prueba real con el teléfono de Mario en cada tienda: Iniciar sesión →
   llega el WhatsApp del negocio → Copiar código → entra.

`OTP_PROVEEDOR` es global: con `whatsapp`, un negocio con cuentas encendidas
y sin plantilla aprobada responde «No pudimos enviarte el código por
WhatsApp», igual que hoy con el SMS en todos. Por eso el paso 4 va después de
tener todas aprobadas.

Crear la plantilla queda en `auditoria_plataforma`
(`otp_whatsapp_plantilla_creada`, a nombre del superadmin).

## Si Meta no acepta el idioma

Si el alta responde que el idioma no es válido para la categoría, o Meta la
rechaza por idioma: fijar `OTP_WA_IDIOMA` (por ejemplo `es`) en Railway y
volver a crear la plantilla en cada negocio. El envío usa la misma variable.

## Errores de Meta que se ven en el log

| Código | Qué significa | Qué hacer |
|---|---|---|
| 132001 | La plantilla no existe en ese idioma | Crearla en ese negocio (o revisar `OTP_WA_IDIOMA`) |
| 132015 / 132016 | Plantilla pausada o desactivada | Revisar su estado en Superadmin |
| 131026 | No se pudo entregar (número sin WhatsApp) | Nada: el cliente lo sabe por el mensaje |
| 190 | Token del negocio vencido | Renovar el token de WhatsApp de ese negocio |

## Costo

Meta cobra cada plantilla de autenticación entregada, a la cuenta de WhatsApp
Business del negocio (como las campañas), con la tarifa de autenticación de
México. Solo sale cuando una persona pide su código; los límites por teléfono
e IP siguen.

## Reversa

- Sin tocar código: en Railway, `OTP_PROVEEDOR = sms` (vuelve al SMS, que hoy
  no sale) o quitar la variable (la tienda dice que el inicio de sesión no
  está disponible). La plantilla en Meta se queda; sin uso no cuesta.
- Código: `git revert` del commit. No hay migración.

## Pruebas

`test/fase-otp-whatsapp.mjs` (17 casos, Meta simulado en local): alta como
la documenta Meta y sin duplicar; nombre e idioma exactos; aprobada y de
autenticación = lista; errores con su código; envío con el número y el token
de cada negocio, código en cuerpo y botón, sesión abierta; rechazo de Meta
con el código muerto y el log sin el teléfono; rutas de Superadmin (sin
caché, auditoría, ni administradores de negocio ni visitas); bloque del panel
escapado y con confirmación. Cada garantía tiene su mordida.
