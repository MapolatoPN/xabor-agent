# Tarjeta de Rewards en Apple Wallet — Fase 3

Fecha: 2-dic-2026. Migración: **181** (columnas nuevas en
`rewards_wallet_pases`; tablas `rewards_wallet_apple_dispositivos` y
`rewards_wallet_apple_registros`). Va encima de la Fase 1
(`docs/rewards-tarjeta-qr.md`) y de la Fase 2 (`docs/rewards-google-wallet.md`).

## Qué es

En la página de la tarjeta (`/tarjeta/XR…`), en iPhone, iPad y Mac, aparece
**«Agregar a Apple Wallet»**. Al tocarlo, Safari ofrece guardar el pase. El
pase muestra el nombre, el logo y el color del negocio, el nombre de pila de la
persona, sus puntos, su nivel y **el mismo QR** de la página: en caja se
escanea igual, sin cambiar nada.

En iPhone no sale el botón de Google. En una Mac pueden salir los dos.

El pase **no guarda puntos**. Al guardarlo, el iPhone se registra con Xabor.
Cada 5 minutos el servidor mira qué pases cambiaron (saldo, nivel, nombre,
color o logo del negocio) y le avisa a cada iPhone por el servicio de avisos de
Apple (APNs). El iPhone pide entonces el pase nuevo y muestra «Ahora tienes N
puntos». Entre vueltas el pase puede ir unos 5 minutos atrasado. La caja
siempre usa el saldo real.

A diferencia de Google, Apple no guarda nada de su lado. El pase es un archivo
firmado con un certificado de Xabor, y Xabor guarda qué iPhones tienen cada
pase.

## Cómo se ve (diseño 2, aprobado por Mario el 4-dic-2026)

```
┌───────────────────────────────────┐
│ Mapolato                   PUNTOS │  ← nombre corto · puntos (lo único
│                               120 │    que se ve con los pases apilados)
│                                   │
│          [ m a p o l a t o ]      │  ← la franja: el logo de la tienda
│              R E W A R D S        │    grande, en blanco y sin su fondo
│                                   │
│ NOMBRE     NIVEL       PARA SILVER│  ← una sola fila
│ Ana        🥉 Bronze   faltan 380 │
│                                   │
│             ┌───────┐             │
│             │  QR   │             │  ← el mismo QR de la página
│             └───────┘             │
└───────────────────────────────────┘
```

- **Nombre corto y etiqueta.** Salen del nombre del negocio y del programa: las
  primeras palabras que comparten son el nombre corto («Mapolato Obispado» +
  «Mapolato Rewards» → «Mapolato») y lo que sigue del programa es la etiqueta
  de la franja («REWARDS»). Si no comparten nada, arriba va el nombre del
  negocio y en la franja el programa completo (el de omisión es «Xabor
  Rewards»). Mayúsculas y acentos no cuentan.
- **La franja** (`strip.png`, 375×144 puntos, en 1×, 2× y 3×) la arma
  `src/services/rewardsWalletFranja.js` con el logo de la tienda: recorta la
  figura de su fondo (transparente o de un solo color, como el JPEG rojo sobre
  blanco de Mapolato) y la pinta del color del texto del pase (blanco sobre un
  color oscuro, casi negro sobre uno claro) encima del color de la tienda.
- **Si el logo no se deja recortar** (una foto, un degradado, un sello que llena
  su recuadro, un cuadro liso) o no hay logo, la franja lleva el nombre corto
  en letras grandes y la etiqueta debajo. Nunca una mancha.
- **El pase anulado** conserva el diseño de antes: logo chico arriba, sin
  franja, con «Ya no es válida».
- **Los pases ya guardados se ponen al día solos.** La huella del pase incluye
  lo que dibuja la franja y la versión del diseño, así que la primera vuelta
  después de publicar avisa a cada iPhone y este baja el pase nuevo. Cambiar el
  nombre del programa también pone al día los pases, aunque el `pass.json` no
  cambie.
- Las letras de la franja usan Liberation Sans (viene en la imagen de Docker,
  paquete `fonts-liberation`). Las demás letras del pase las pone el iPhone.

## Lo que garantiza

- **Apagado por omisión, con dos llaves.** Sin la variable
  `APPLE_WALLET_CREDENCIALES` no se firma ni se avisa nada. Sin la bandera del
  negocio no hay botón. Además hacen falta la tarjeta QR encendida (Fase 1) y el
  programa activo.
- **Al pase y a Apple solo van** el nombre de pila, los puntos, el nivel, el
  código de la tarjeta y el nombre, el logo y el color del negocio. Nunca va el
  teléfono ni el apellido. El aviso por APNs va vacío (`{}`).
- **La llave privada no se escribe** en logs, en respuestas ni en pantalla. El
  log solo dice qué falló de la variable, nunca su contenido.
- **Cada pase solo se deja leer, registrar o borrar con su propia llave**, que
  va dentro del pase. La llave de un pase no abre otro.
- **Reemitir la tarjeta anula el pase viejo.** El iPhone lo muestra como «Ya no
  es válida» y sin QR. El pase nuevo es otro. Desinscribir a la persona también
  lo anula, y volver a inscribirla lo reactiva.
- **En pausa o con la bandera apagada, los pases se congelan** con el último
  saldo, sin anularse. Al reanudar se ponen al día solos.
- **Si APNs falla, nada se rompe.** El aviso queda pendiente y se reintenta en
  la siguiente vuelta. Después de 5 fallos seguidos de un mismo pase, se
  reintenta una vez por hora. Si Apple dice que un iPhone ya no existe, se borra.
- **El trabajo de 5 minutos nunca corre en el camino de una venta.** Si hay dos
  servidores, el candado de la base asegura que solo uno avise.

## Lo que tiene que hacer Mario (una sola vez, sirve para todos los negocios)

Son cuentas y certificados de Apple: los crea Mario, no se hacen desde aquí.

1. **Apple Developer Program** (developer.apple.com/programs, de pago, anual).
   Se puede inscribir como persona o como empresa. Como empresa, Apple pide el
   número D-U-N-S, y eso puede tardar días.
2. **Pass Type ID.** En developer.apple.com → *Certificates, Identifiers &
   Profiles* → *Identifiers* → «+» → *Pass Type IDs*. Descripción: «Xabor
   Rewards». Identificador sugerido: `pass.mx.xabor.rewards`.
3. **Solicitud de certificado**, en la computadora de Mario, desde la carpeta
   del repo:

   ```powershell
   node scripts/apple-wallet-preparar.mjs solicitud
   ```

   Crea la llave privada y la solicitud en `%USERPROFILE%\.xabor\apple-wallet\`,
   fuera del repo (que es público). La llave nunca se sube a ningún lado.
4. **Certificado.** En el Pass Type ID del paso 2 → *Create Certificate* →
   subir `solicitud.certSigningRequest` → descargar `pass.cer`.
5. **Certificado intermedio de Apple (WWDR G4).** En
   apple.com/certificateauthority descargar *Worldwide Developer Relations - G4*
   (`AppleWWDRCAG4.cer`).
6. **Armar la variable:**

   ```powershell
   node scripts/apple-wallet-preparar.mjs variable <ruta de pass.cer> <ruta de AppleWWDRCAG4.cer>
   ```

   El script revisa todo con la misma revisión que hace el servidor y deja el
   valor en el portapapeles. No lo imprime ni lo guarda. Muestra el Pass Type
   ID, el equipo y **la fecha en que vence el certificado**: hay que apuntarla.
7. **Railway**, en las variables del servicio: `APPLE_WALLET_CREDENCIALES` =
   pegar el portapapeles. Cambiar variables reinicia el servicio: mejor en una
   hora tranquila.

   La variable está declarada con `preserve()` en `.railway/railway.ts`, igual
   que las demás credenciales, para que un plan de Railway no la borre. Por eso
   **tiene que existir en Railway antes de publicar esta fase**. Si está mal, el
   log dice `[RewardsWallet] APPLE_WALLET_CREDENCIALES no son válidas (motivo):
   Apple Wallet queda apagado`, y lo demás sigue igual.

`PUBLIC_URL` tiene que ser la dirección `https://` pública de Xabor: va dentro
de cada pase y es adonde el iPhone pide los cambios. Apple no acepta `http`.

## Cómo se enciende (por negocio)

Requisitos: la variable del paso 7, la tarjeta QR encendida
(`rewards_tarjeta_qr_v1`) y el programa activo.

```sql
INSERT INTO configuracion (negocio_id, clave, valor)
VALUES ('<negocio_id>', 'rewards_wallet_apple_v1', 'true')
ON CONFLICT (negocio_id, clave) DO UPDATE SET valor = 'true';
```

Para apagarlo en un negocio:

```sql
DELETE FROM configuracion WHERE negocio_id = '<negocio_id>' AND clave = 'rewards_wallet_apple_v1';
```

Al apagarlo desaparece el botón. Los pases ya guardados se quedan con su último
saldo y la caja los sigue reconociendo mientras la tarjeta QR esté encendida.
Para apagarlo en todos los negocios a la vez, basta quitar la variable de
Railway.

## Primera prueba sugerida

1. En el iPhone de Mario, abrir su tarjeta en Safari y tocar «Agregar a Apple
   Wallet» → Agregar.
2. En caja, escanear el QR del pase: debe asignar a Mario.
3. Hacer una venta con puntos. En unos 5 minutos debe llegar el aviso «Ahora
   tienes N puntos» y el pase debe mostrar el saldo nuevo.
4. Si el saldo no cambia: en el pase, «…» → deslizar hacia abajo para
   actualizar. Si así sí cambia, el servicio web funciona y lo que falla es el
   aviso de APNs. El log del servidor dice `[RewardsWallet] Apple: …` en cada
   vuelta con cambios, y `Apple dice: …` cuando el iPhone reporta un error.

## Renovar el certificado

El certificado del Pass Type ID vence (la fecha la dio el paso 6). Al vencer,
Xabor deja de firmar y de avisar: el botón desaparece y los pases se quedan con
su último saldo. Antes de esa fecha se repiten los pasos 3, 4, 6 y 7 con
`solicitud --reemplazar`. Los pases ya guardados siguen funcionando con el
certificado nuevo, porque el Pass Type ID es el mismo.

## Pendiente antes de anunciarlo

- **El botón oficial.** Los lineamientos de Apple piden usar su imagen oficial
  «Add to Apple Wallet» / «Agregar a Apple Wallet». Hoy es un botón negro con
  ese texto. Antes de anunciarlo conviene cambiarlo por la imagen oficial, que
  se descarga de la página de lineamientos de marketing de Apple Wallet.
- **El logo del negocio** sale del logo de la tienda (`https://…` o una ruta
  del propio Xabor), y se baja una vez cada 6 horas. Si no hay o no se puede
  bajar, el icono es el de Xabor y la franja lleva el nombre en letras. Cambiar
  la imagen en la MISMA dirección no avisa a los iPhones: el logo nuevo llega
  con el siguiente cambio del pase. Por lo mismo, si el logo no se pudo bajar
  justo cuando un iPhone pidió el pase, ese iPhone se queda con la franja en
  letras hasta el siguiente cambio (un punto más basta).

## Límites conocidos

- El saldo del pase puede ir unos 5 minutos atrasado.
- Cada vuelta avisa como máximo 200 pases; lo que falte sale en la siguiente.
- «Agregar a Apple Wallet» comparte con Google el tope de 10 por minuto por
  conexión (`XABOR_TARJETA_LIMITE_WALLET`). El servicio web que llama el iPhone
  tiene el suyo, de 120 por minuto (`XABOR_AWALLET_LIMITE`).
- Un pase vive en 10 aparatos como máximo; al registrarse el 11.º sale el más
  viejo.
- Apagar la bandera no anula los pases: los congela.

## Archivos

- `migrations/181_rewards_wallet_apple.sql` y su reversa `_down`. La reversa se
  niega a correr si ya hay pases de Apple. El script es
  `scripts/predeploy-181-rewards-wallet-apple.mjs`.
- `src/services/rewardsWalletApple.js`: credenciales, el pase y su firma, el
  servicio web, los avisos por APNs y la vuelta de cada 5 minutos.
- `src/services/rewardsWalletFranja.js`: la franja del diseño 2 (recortar el
  logo y dibujar `strip.png`). No toca la base ni la red.
- `src/services/rewardsWalletAppleRutas.js`:
  `GET /api/tarjeta/:codigo/apple-wallet` y el servicio web
  `/api/wallet-apple/v1/…` que define Apple.
- `panel/tarjeta.html`: el botón.
- `src/server.js`: el trabajo de 5 minutos y el límite de 16 KB del servicio web.
- `scripts/apple-wallet-preparar.mjs`: la solicitud y la variable (paso 3 y 6).
- Suite: `test/fase-rewards-apple-wallet.mjs`, con `test/lib-apple-wallet-prueba.mjs`.
  Simula a Apple en local (certificados de prueba, APNs y servidor de imágenes)
  y nunca sale a internet. Cada `.pkpass` se revisa como lo revisa el iPhone.
