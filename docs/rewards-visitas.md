# Rewards por visitas (cupón de visitas)

Migración 183. Pedido de Mario (4-dic-2026): «más que rewards o puntos, que
fuera por visita». Reglas aprobadas por él el mismo día.

El mismo 4-dic, segunda vuelta (Entrega A): «debemos separar puntos y
visitas» y «debe verse como un cupón de visitas». Desde entonces, en modo
visitas **no existe nada de puntos** en ninguna pantalla, y la tarjeta se ve
como cupón.

## Qué es

Un segundo modo del programa de lealtad, elegido **por negocio**:

| | Modo puntos (el de siempre) | Modo visitas |
|---|---|---|
| Cada compra | suma puntos según el monto | suma **una visita** si es de la compra mínima o más |
| Tope | ninguno | **una visita por día** por cliente (fecha de Matamoros) |
| Premio | canjear puntos en bloques | al juntar la meta, **un cupón de descuento fijo** que se cobra en caja |

Valores de fábrica: **10 visitas → cupón de $100 de descuento**, compra
mínima **$100**. Todo se cambia en Rewards › Config.

Todos los negocios nacen y siguen en **modo puntos**. Nada cambia hasta que
el administrador elige «Por visitas».

## Cómo se enciende

Panel › Rewards › Config › «Cómo premia el programa» › **Por visitas**.
Aparecen:

- **Visitas para el premio** (2 a 50).
- **Premio: descuento en pesos.**
- **Compra mínima para sumar una visita** (0 = cualquier compra).

Al guardar pide confirmación. Para regresar a puntos, lo mismo al revés.
Con «Por visitas» la Config esconde todo lo de puntos (valor del punto,
canje mínimo, vencimiento).

## Puntos y visitas van separados

En modo visitas:

- Las compras **no dan puntos**: dan visitas.
- Los puntos que ya tenían los clientes **no se canjean, no se ajustan y no
  vencen**. Quedan guardados tal cual en la base.
- **No se ven en ningún lado**: ni en la caja, ni en «Confirmar cobro», ni
  en Rewards (Resumen, Clientes, Movimientos, perfil), ni en la ficha del
  cliente, ni en la tienda (Mi cuenta y checkout), ni en la tarjeta (página
  /tarjeta, Apple Wallet, Google Wallet), ni en el WhatsApp.
- El Resumen cuenta **Visitas sumadas**, **Cupones listos por usar** y
  **Cupones usados**. Movimientos solo lista visitas, cupones, ajustes y
  reversos de visitas.

Si el negocio **regresa a puntos**, los saldos de puntos reaparecen tal
cual, se pueden canjear y vuelven a correr su vencimiento.

La columna `puntos_canje_hasta` de la 183 («los puntos de antes se canjean
hasta…») quedó **sin uso**: con la separación ya no hay canje de puntos en
modo visitas.

## Dónde suma una visita

Con las **mismas puertas** que los puntos: módulo Rewards contratado,
programa activo, canal encendido en Config, cliente **inscrito** e
identificado. La visita se suma cuando el pedido se entrega (el mismo
momento en que antes se sumaban los puntos).

- **Mostrador / POS de envíos**: sí (canal «Mostrador»).
- **WhatsApp**: sí (canal «WhatsApp»).
- **Tienda en línea**: sí (canal «Tienda en línea»).
- **Mesas: todavía no.** Las mesas cierran sin cliente asignado. Queda para
  la Entrega C (escanear la tarjeta en la mesa y cobrar el cupón ahí).

Al sumar una visita, el cliente recibe un WhatsApp con la conexión del propio
negocio («¡Sumaste una visita…! Llevas 4 de 10») y su pase de Apple o Google
Wallet se pone al día solo.

## Cómo se ve la tarjeta (cupón)

- **Apple Wallet**: pase de estilo **cupón** (la orilla dentada). Arriba a
  la derecha «VISITAS 4 de 10»; la franja con los sellos (palomitas y
  círculos punteados; el último dice el premio); abajo el nombre, «CUPÓN
  $100 de descuento» y «TE FALTAN 6 visitas». Al completar: la franja dice
  **¡CUPÓN LISTO! · $100 DE DESCUENTO · PÍDELO EN CAJA**, arriba «CUPÓN
  LISTO» y el pase se pone **verde**.
- **Avisos en el iPhone**: un solo campo avisa, «Tu tarjeta», en el reverso.
  Cada visita: «Llevas 4 de 10 visitas: te faltan 6 para tu cupón de $100».
  Al completar: «¡Tu cupón de $100 está listo! Pídelo en caja en tu próxima
  compra». Una notificación por cambio, no dos.
- **Página /tarjeta**: el mismo cupón (sellos, verde y «¡Felicidades!
  Juntaste tus 10 visitas» al completar).
- **Google Wallet**: solo texto. Saldo «Visitas 4 de 10» o «Tu cupón $100
  listo». Google no avisa al cambiar el saldo: el cupón listo se avisa con
  un mensaje (`addMessage`), una vez por cupón (ver
  `docs/rewards-mensajes.md`).
- **Modo puntos**: los pases quedan idénticos a antes (estilo tarjeta, misma
  huella): cambiar a cupón solo pasa en modo visitas.

Cambiar un pase ya guardado de tarjeta a cupón: Apple permite cambiar todo
el pase salvo el número de serie y el token. Se comprueba en el iPhone de
Mario después de publicar.

## Usar el cupón

Solo en caja, en **Para llevar**:

1. Escanear la tarjeta (o buscar al cliente) en «Rewards — Cliente».
2. Si ya juntó la meta, aparece «🎉 ¡Cupón listo! $100 de descuento» y el
   botón **Usar cupón**.
3. El cupón se descuenta de esa venta y se restan las visitas de la meta
   (si tenía 12 de meta 10, le quedan 2).

Reglas:

- El cupón **no puede ser mayor que la compra**: con una compra menor, la
  caja lo muestra pero no deja usarlo. Si se quita algo del carrito y ya no
  cabe, el cupón se retira solo y lo avisa.
- Funciona con el pedido «por cobrar»: el cupón queda apartado y se cobra en
  «Confirmar cobro», igual que el canje de puntos.
- La compra donde se usa el cupón solo cuenta lo que el cliente **pagó**
  para la compra mínima: una cuenta de $150 con el cupón de $100 es una
  compra de $50 y no suma visita (con la mínima de $100). Lo descontado no
  acumula, y la propina tampoco.
- En «Confirmar cobro» el renglón dice «Cupón de visitas».
- Un cupón completo se sigue cobrando aunque el negocio regrese a puntos.
- La tienda en línea **no** cobra cupones: solo dice cuántas visitas llevas.

## Cancelaciones

Cancelar un pedido revierte lo que ese folio movió, igual que con los
puntos (`revertirMovimientosFolio`):

- Una visita sumada se quita (`visita_reverso`), y ese día vuelve a quedar
  libre para sumar otra.
- Un cupón usado se devuelve a la tarjeta.

Una devolución (↩ del historial) no toca Rewards, igual que hoy con los
puntos.

## Ajustes a mano

Perfil del cliente › **± Ajustar visitas** (solo administrador): agregar o
quitar visitas con motivo obligatorio. Queda como `visita_ajuste` con el
nombre de quien lo hizo. En modo visitas los puntos no se ajustan.

## Datos (migración 183)

- `rewards_config`: `modo` ('puntos' | 'visitas', DEFAULT 'puntos'),
  `visitas_meta`, `visitas_premio`, `visitas_compra_minima`,
  `puntos_canje_hasta` (sin uso desde la Entrega A).
- `rewards_accounts`: `visitas_balance`, `visitas_total`,
  `premios_canjeados_total`.
- `rewards_movements.tipo` admite además `visita`, `premio`,
  `visita_ajuste`, `visita_reverso`. En esas filas `puntos` y los balances
  cuentan **visitas**, y `metadata.unidad = 'visitas'`.
- Índice único parcial `(tenant_id, folio_venta, tipo)` para `visita` y
  `premio`: un folio no suma dos visitas ni cobra dos cupones aunque se
  reintente.

Se aplica sola en el predeploy (`scripts/predeploy-183-rewards-visitas.mjs`,
en la lista de `predeploy-run-032-033.mjs`, después de la 181). Solo agrega
columnas con DEFAULT, un CHECK más amplio y un índice: ningún negocio cambia
de modo. La Entrega A no trae migración para esto (la 185 es la de
mensajes).

## Reversa

1. **Sin código**: regresar el negocio a «Por puntos» en Rewards › Config.
   Las visitas quedan guardadas; las compras vuelven a dar puntos y los
   saldos de puntos reaparecen.
2. **Esquema** (solo a mano, con `psql`, a propósito):
   `migrations/183_rewards_visitas_down.sql`. Se niega a correr si algún
   negocio está en modo visitas o si ya hay movimientos de visitas: borrar
   esas columnas perdería tarjetas de clientes.

## Pruebas

`test/fase-rewards-visitas.mjs` (incluye la separación, `SEP`, y el cupón,
`WAL`). Los mensajes a la tarjeta: `test/fase-rewards-mensajes.mjs`.
