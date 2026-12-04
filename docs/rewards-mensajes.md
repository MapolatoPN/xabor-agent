# Rewards › Mensajes a la tarjeta

Fecha: 4-dic-2026. Migración: **185** (`rewards_mensajes` y dos columnas en
`rewards_wallet_pases`). La 184 la tiene apartada otra rama (alta con
teléfono verificado).

Pedido de Mario: «también podemos enviarles SMS pop up». No es SMS: es la
notificación de la cartera del teléfono. El administrador escribe un aviso
corto y le llega a quien guardó su tarjeta en **Apple Wallet** o **Google
Wallet**. Sin costo por mensaje y sin plantillas de Meta.

## Cómo se usa

Panel › Rewards › **Mensajes** (la pestaña solo aparece con la bandera
encendida; solo el administrador):

1. Arriba dice a cuántas tarjetas llega: «Lo reciben 12 tarjetas: 9 en
   Apple Wallet y 3 en Google Wallet».
2. Se escribe el aviso (5 a 150 letras, una línea).
3. **Enviar aviso** pide confirmación y lo manda.
4. Abajo queda el historial: fecha, texto, quién lo mandó y, para Google,
   cuántos llegaron con notificación, sin notificación o con error.

Llega en unos segundos (se adelanta la vuelta de las carteras); si algo
falla, la vuelta de cada 5 minutos lo reintenta.

## Lo que garantiza

- **Apagado por omisión.** Sin `rewards_mensajes_v1 = 'true'` en
  `configuracion` del negocio no hay pestaña, la ruta dice «apagado», enviar
  responde 403 y los pases quedan **idénticos** a hoy.
- **Uno por día por negocio** (día de Matamoros). Lo asegura el índice único
  de la base: dos envíos a la vez no pasan los dos.
- **Ni repetido ni vacío.** Un texto igual al último no se manda (el iPhone
  solo avisa cuando el texto cambia). De 5 a 150 letras, sin saltos de línea
  ni caracteres de control.
- **Solo el administrador.** La cajera y el encargado no tienen la ruta
  (no está en el mapa de permisos).
- **Fuera del camino de las ventas.** Mandar es guardar un renglón; lo que
  va a Apple y a Google lo hacen las vueltas de las carteras, en segundo
  plano y con su candado.
- **Queda el historial**: qué se mandó, cuándo y quién.

## Cómo llega

**Apple Wallet.** El aviso va en el reverso del pase, arriba de todo, en el
campo «Avisos», que avisa al cambiar (`changeMessage: '%@'`). Mandar un aviso
cambia el pase → la vuelta avisa por APNs a los iPhones registrados → el
iPhone baja el pase nuevo y muestra el texto como notificación. Antes del
primer aviso el campo dice «Aquí te avisaremos de las promociones de
<negocio>».

**Google Wallet.** Google no avisa por cambios del pase: el aviso se agrega
con `addMessage` y `TEXT_AND_NOTIFY`. Google deja **3 notificaciones por pase
cada 24 horas** (y cuentan también las de cambios del pase); pasado el cupo
responde con error de cuota y el aviso se agrega como `TEXT`: se ve en la
tarjeta, sin notificación. Se manda una vez por pase (`mensaje_id`) y solo a
pases que **ya existían** cuando se mandó el aviso.

**Cupón listo (modo visitas).** En Apple lo avisa el campo «Tu tarjeta» del
pase (ver `docs/rewards-visitas.md`). En Google se manda un `addMessage`
«¡Tu cupón está listo!» una vez por cupón (`cupon_avisado`; vuelve a `false`
al usarlo, para avisar el siguiente). Esto no depende de la bandera de
mensajes: es parte del cupón de visitas.

## Cómo se enciende (por negocio)

Lo corre Mario en producción (es una escritura):

```sql
INSERT INTO configuracion (negocio_id, clave, valor)
VALUES ('<negocio_id>', 'rewards_mensajes_v1', 'true')
ON CONFLICT (negocio_id, clave) DO UPDATE SET valor = 'true';
```

Al encenderla, cada pase de Apple de ese negocio cambia una vez (aparece el
campo «Avisos» con el texto de espera) y el iPhone lo baja. **Se espera que
un campo nuevo no muestre notificación** (Apple avisa cuando un valor
*cambia*), pero hay que comprobarlo primero en el iPhone de Mario, en
Obispado, antes de encenderla en otro negocio.

Primera prueba sugerida: encender en Obispado, ver que en el iPhone de Mario
aparece «Avisos» en el reverso sin notificación, mandar un aviso corto y ver
que llega.

## Apagar y reversa

1. **Sin código**: borrar la fila de `rewards_mensajes_v1` (o ponerla en
   otro valor). La pestaña desaparece y los pases de Apple pierden el campo
   «Avisos» en la siguiente vuelta. El historial queda.
2. **Esquema** (solo a mano, con `psql`, a propósito):
   `migrations/185_rewards_mensajes_down.sql`. Se niega si ya se mandó algún
   aviso: primero se decide qué pasa con ese historial.

## Datos (migración 185)

- `rewards_mensajes`: `id`, `negocio_id`, `texto` (CHECK 5–150), `dia`
  (fecha de Matamoros), `enviado_por`, `created_at`, `google_avisados`,
  `google_sin_aviso`, `google_errores`. Índice único
  `rewards_mensajes_uno_por_dia (negocio_id, dia)`.
- `rewards_wallet_pases.mensaje_id`: el último aviso que ya se le mandó a ese
  pase de Google.
- `rewards_wallet_pases.cupon_avisado`: Google ya avisó el cupón listo.

Se aplica sola en el predeploy (`scripts/predeploy-185-rewards-mensajes.mjs`,
último de `SCRIPTS` en `predeploy-run-032-033.mjs`). Aditiva: no toca datos
ni enciende nada.

## Límites conocidos

- Un pase de Google guardado **después** de un aviso no lo recibe (sí los
  siguientes). En Apple sí lo ve en el reverso, sin notificación.
- Las notificaciones no se pueden retirar del teléfono una vez enviadas.
- Que un aviso «llegue» depende de que la persona no haya apagado las
  notificaciones de esa tarjeta en su teléfono. Mandar pocos y útiles (el
  tope de uno por día ayuda).

## Archivos

- `src/services/rewardsMensajes.js` — estado, enviar, alcance, conteos.
- `src/services/rewardsTarjetaRutas.js` — `GET/POST /api/rewards/mensajes`.
- `src/services/rewardsTarjeta.js` — `CLAVE_MENSAJES`, `ultimoMensaje`, y
  `datosNegocioTarjeta` con el último aviso.
- `src/services/rewardsWalletApple.js` — `campoMensaje`.
- `src/services/rewardsWalletGoogle.js` — `agregarMensajeGoogle` y los
  avisos de la vuelta (`avisosDelPase`).
- `panel/index.html` — pestaña Rewards › Mensajes.
- Pruebas: `test/fase-rewards-mensajes.mjs`.
