# Tarjeta de Rewards en Google Wallet — Fase 2

Fecha: 2-dic-2026. Migración: **180** (`rewards_wallet_clases`,
`rewards_wallet_pases`). Va encima de la Fase 1 (`docs/rewards-tarjeta-qr.md`).

## Qué es

En la página de la tarjeta (`/tarjeta/XR…`) aparece el botón **«Agregar a
Google Wallet»**. El pase muestra el nombre, el logo y el color del negocio, el
nombre de pila de la persona, sus puntos, su nivel y **el mismo QR** de la
página: en caja se escanea igual, sin cambiar nada.

En iPhone el botón no sale: allá la cartera es Apple Wallet (Fase 3). En una
computadora sí sale, porque Google Wallet guarda el pase en la cuenta de Google
y aparece en el teléfono.

El pase **no guarda puntos**. Cada 5 minutos el servidor le manda a Google lo
que cambió: saldo, nivel, nombre y el aspecto del negocio. Entre vueltas el
pase puede ir hasta unos 5 minutos atrasado. La caja siempre usa el saldo real.

## Lo que garantiza

- **Apagado por omisión, con dos llaves.** Sin las dos variables de Railway no
  se llama a Google nunca. Sin la bandera del negocio no hay botón. Además hacen
  falta la tarjeta QR encendida (Fase 1) y el programa activo.
- **A Google solo van** el nombre de pila, los puntos, el nivel, el código de
  la tarjeta y el nombre, el logo y el color del negocio. Nunca va el teléfono
  ni el apellido. El enlace para guardar solo nombra el pase; no lleva datos.
- **La llave privada no se escribe** en logs ni en respuestas.
- **Reemitir la tarjeta vence el pase viejo**, que aparece como vencido en el
  teléfono; el nuevo es otro pase. Desinscribir a la persona también lo vence, y
  volver a inscribirla lo reactiva.
- **En pausa o con la bandera apagada, los pases se congelan** con el último
  saldo, sin vencerse. Al reanudar se ponen al día solos.
- **Si Google falla, nada se rompe.** El botón pide intentarlo de nuevo y el
  trabajo vuelve a intentar en la siguiente vuelta. Después de 5 fallos seguidos
  de un mismo pase, lo intenta una vez por hora.
- **El trabajo de 5 minutos nunca corre en el camino de una venta.** Si hay dos
  servidores, el candado de la base asegura que solo uno mande.

## Lo que tiene que hacer Mario (una sola vez, sirve para todos los negocios)

Son cuentas y llaves de Google: las crea Mario, no se hacen desde aquí.

1. **Google Cloud.** En un proyecto (puede ser uno nuevo, «Xabor Wallet»),
   habilitar **Google Wallet API** en «APIs y servicios».
2. **Cuenta de servicio.** En «IAM y administración → Cuentas de servicio»,
   crear una (por ejemplo `xabor-wallet`) y generarle una **llave JSON**. Ese
   archivo es secreto: no va al repositorio (es público) ni a ningún chat.
3. **Google Pay & Wallet Console** (`pay.google.com/business/console`). Crear
   la cuenta de emisor y anotar el **Issuer ID** (un número largo).
4. En esa consola, en **Usuarios**, invitar el correo de la cuenta de servicio
   (el `client_email` del JSON) con acceso de **Desarrollador**.
5. **Railway**, en las variables del servicio:
   - `GOOGLE_WALLET_ISSUER_ID` = el Issuer ID.
   - `GOOGLE_WALLET_CREDENCIALES` = el contenido del JSON, tal cual o en
     Base64.

   Conviene ponerlas juntas, porque cambiar variables reinicia el servicio:
   mejor en una hora tranquila. Las dos están declaradas con `preserve()` en
   `.railway/railway.ts`, igual que las demás credenciales, para que un plan de
   Railway no las borre. Por eso tienen que existir en Railway antes de
   publicar. Si alguna de las dos está mal, el log dice
   `[RewardsWallet] GOOGLE_WALLET_ISSUER_ID o GOOGLE_WALLET_CREDENCIALES no son
   válidas` y Google Wallet queda apagado, sin afectar lo demás.
6. **Modo de demostración.** Una cuenta de emisor nueva empieza en modo demo.
   Los pases salen marcados «[TEST ONLY]» y Google limita quién puede
   guardarlos: hay que agregar como cuentas de prueba, en la consola, las
   cuentas de Google con las que se va a probar. Para abrirlo a todos los
   clientes se pide el **acceso de publicación** desde la misma consola. Google
   lo revisa y tarda unos días.

## Cómo se enciende (por negocio)

Requisitos: las variables del paso 5, la tarjeta QR encendida
(`rewards_tarjeta_qr_v1`) y el programa activo.

```sql
INSERT INTO configuracion (negocio_id, clave, valor)
VALUES ('<negocio_id>', 'rewards_wallet_google_v1', 'true')
ON CONFLICT (negocio_id, clave) DO UPDATE SET valor = 'true';
```

Para apagarlo en un negocio:

```sql
DELETE FROM configuracion WHERE negocio_id = '<negocio_id>' AND clave = 'rewards_wallet_google_v1';
```

Al apagarlo desaparece el botón. Los pases ya guardados se quedan con su último
saldo y la caja los sigue reconociendo mientras la tarjeta QR esté encendida.
Para apagarlo en todos los negocios a la vez, basta quitar las dos variables de
Railway.

## Primera prueba sugerida

1. Con la cuenta de Google de Mario agregada como cuenta de prueba, abrir su
   tarjeta en un Android y pulsar «Agregar a Google Wallet» → Guardar.
2. En caja, escanear el QR del pase: debe asignar a Mario.
3. Hacer una venta con puntos: en unos 5 minutos el pase muestra el saldo
   nuevo.

## Pendiente antes de abrirlo a todos los clientes

- **El botón oficial.** Los lineamientos de marca de Google piden usar su
  imagen oficial de «Agregar a Google Wallet». Hoy es un botón negro con ese
  texto. Antes de pedir el acceso de publicación conviene cambiarlo por la
  imagen oficial, que se descarga de la página de lineamientos de Google Wallet.
- **El logo del negocio** debe ser una dirección pública (`https://…` o una
  ruta del propio Xabor). Si no hay, el pase usa el logo de Xabor.

## Límites conocidos

- El saldo del pase puede ir hasta unos 5 minutos atrasado.
- Cada vuelta hace como máximo 200 llamadas a Google; lo que falte sale en la
  siguiente.
- «Agregar a Google Wallet» tiene un tope de 10 clics por minuto por conexión
  (`XABOR_TARJETA_LIMITE_WALLET`).
- Apagar la bandera no vence los pases: los congela.

## Archivos

- `migrations/180_rewards_wallet.sql` y su reversa `_down`. La reversa se niega
  a correr si ya hay pases emitidos: primero hay que vencerlos en Google. El
  script es `scripts/predeploy-180-rewards-wallet.mjs`.
- `src/services/rewardsWalletGoogle.js`: credenciales, clase y objeto, enlace
  para guardar y la sincronización de cada 5 minutos.
- `src/services/rewardsTarjeta.js`: los datos que comparten la página y el pase.
- `src/services/rewardsTarjetaRutas.js`: `POST /api/tarjeta/:codigo/google-wallet`.
- `panel/tarjeta.html`: el botón. Solo abre enlaces de `pay.google.com`.
- `src/server.js`: el trabajo de 5 minutos, junto al vencimiento de Rewards.
- Suite: `test/fase-rewards-google-wallet.mjs`. Simula Google Wallet en local
  y nunca sale a internet.
