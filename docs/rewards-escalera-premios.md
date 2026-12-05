# Escalera de premios en la tarjeta de visitas

Migración 188. Mario pidió (5-dic-2026) poder dar un premio a la quinta visita
y otro a la décima, en lugar de un solo cupón, y que un cupón pueda valer por
varios platillos. Al configurar «Chilaquiles» notó que solo podía elegir un
platillo y un solo premio. Aprobó la propuesta el mismo 5-dic con «Sí, ármala
así».

## Qué ve el negocio

En Rewards › Config, con el programa por visitas, el cupón de siempre pasa a
ser **el premio final** (el de la última visita). Antes de él se pueden poner
hasta **3 escalones**, para un total de 4 premios. Ejemplo:

| Visita | Premio |
|---|---|
| 5 | Bebida gratis |
| 10 (final) | Chilaquiles |

- Cada escalón tiene sus visitas, su tipo (pesos, porcentaje con tope o
  platillo gratis) y, si se quiere, su nombre (40 letras).
- Un cupón de platillo puede valer por **hasta 5 platillos**, por ejemplo
  «Chilaquiles Sencillos o Mixtos». Se descuenta **una pieza** del que venga
  en la venta, a su precio de menú en la sucursal. Si vienen dos de la lista,
  se descuenta **el más barato**, para cuidar el costo del negocio.
- Al llegar al premio final, la tarjeta **vuelve a 0** y empieza otra vuelta.
- **Los cupones ganados se guardan.** Si el cliente no usó el de la visita 5
  y llega a la 10, tiene los dos. Se usa **uno por venta**: la caja los lista
  y la cajera elige cuál.

## La regla de oro

Sin escalones y con un solo platillo (como están hoy todos los negocios) todo
sale igual que antes de la 188: la tarjeta, los pases de Apple y Google (la
misma huella, así que ningún teléfono recibe un pase nuevo), los WhatsApp, la
tienda y la caja.

## Cómo funciona por dentro

La idea es cambiar lo menos posible. El premio final **funciona exactamente
como hasta hoy**; lo nuevo son los cupones de los escalones.

- **El premio final** se sigue sacando del saldo de visitas
  (`visitas_balance`). Hay uno listo por cada vuelta completa
  (`floor(saldo / meta)`), y cobrarlo descuenta las visitas de una vuelta.
  Así ya funcionaba la 183.
- **Los escalones** son filas de `rewards_cupones`. Una fila nace cuando una
  visita deja la tarjeta justo en el escalón (`saldo % meta == visitas del
  escalón`). Guarda una **foto del premio** (tipo, monto, platillos y
  nombre), la venta que lo ganó y su movimiento.
- **Posición en la tarjeta**: sin escalones, la de siempre (llena mientras el
  premio final espera). Con escalones, `saldo % meta`: la tarjeta vuelve a 0
  aunque el premio final siga guardado en la lista de cupones.

### Cobrar

- La caja pide `canje-disponible` y recibe `cupones`: cada uno con su
  `id` (`final` o el número de la fila), su nombre, si aplica a la venta y
  cuánto descuenta. El campo `premio` de siempre sigue ahí, con el cupón que
  se cobra si nadie elige (el final si hay, si no el más viejo).
- La cajera elige uno. El pedido lleva `rewards_canje_cupon`, y un pedido
  por cobrar lo guarda en `rewards_pendiente.cupon`.
- `registrarPremio` cobra el elegido:
  - el final, como siempre (descuenta una vuelta de visitas);
  - un escalón, marcando la fila como cobrada. Su movimiento `premio` lleva
    0 visitas y el número de cupón en `metadata`.
- **Sigue habiendo un premio por venta**: lo asegura el mismo índice único
  de movimientos `premio` por folio.

### Cancelar una venta

- Si la venta **ganó** un cupón de escalón y no se ha usado, se revoca. Si ya
  se usó, se respeta, igual que el premio final desde la 183.
- Si la venta **cobró** un cupón de escalón, vuelve a quedar disponible.
  Excepción: si la venta que lo ganó también se canceló, regresa revocado
  («Se canceló la venta que lo ganó»).
- El saldo de visitas se mueve como siempre.

### Cambiar la escalera

- Los cupones ya ganados **conservan su premio** (su foto).
- El premio final sigue a la configuración, como siempre.
- Las visitas no se pierden. Un escalón que ya quedó atrás en la vuelta
  actual no se da: se gana en la siguiente vuelta.

### Ajustes a mano

Sumar visitas a mano también da los cupones de los escalones que cruza.
Restar visitas no revoca cupones.

### Tarjeta compartida (186)

- Al unir una sucursal, sus cupones guardados pasan a la cuenta de la dueña.
- Al separarla, se quedan con la dueña, como las visitas.
- El platillo se busca por nombre en el menú de la sucursal donde se cobra.

## Dónde se ve

- **Tarjeta del cliente** (`/tarjeta/…`): los sellos muestran el premio de
  cada escalón en su lugar y debajo la lista de cupones guardados.
- **Apple y Google Wallet**: «Siguiente premio: Bebida en 2 visitas» y
  cuántos cupones tiene. La franja de Apple marca los escalones.
- **WhatsApp**: al sumar una visita dice si ganó un cupón o cuánto le falta
  para el siguiente premio. «¿Cuántas llevo?» lista los cupones guardados.
- **Caja** (Para llevar): con escalera, «Visitas 4 de 10 · siguiente: …» y,
  si hay cupones, una lista para que la cajera elija cuál usar. Un cupón que
  no aplica a la venta (falta el platillo) sale como «no aplica» y dice por
  qué. Si el carrito cambia y el cupón aplicado deja de aplicar, se retira
  con un aviso.
- **Tienda** (Mi cuenta): los sellos con una ★ en cada escalón, la escalera
  de premios y cuántos cupones tiene listos. Los cupones se usan en caja,
  como desde la 183. La respuesta de la tienda no lleva los nombres de los
  cupones de la persona: también se pide con un teléfono tecleado sin sesión.
- **Mesas**: todavía no (Entrega C).

## Dónde vive

- `migrations/188_rewards_escalera_premios.sql`:
  - `rewards_config.visitas_escalones` (jsonb, los escalones antes del
    final);
  - `rewards_config.visitas_premio_productos` (jsonb, los platillos del
    premio final cuando son más de uno);
  - la tabla `rewards_cupones`.
- `src/services/rewardsService.js`:
  - el estado: `estadoVisitas` (con `escalera`, `escalones`, `siguiente` y
    `cupones`), `escalonesDe`, `conEscalera`, `siguientePremioDe`,
    `cuponesVigentes`;
  - ganar: `darCuponesDeEscalon`, desde `acumularVisita` y
    `ajustarVisitasManual`;
  - cobrar: `disponibleEnCaja` (la lista), `normalizarCuponCanje`,
    `registrarPremio` → `cobrarCuponDeEscalon`;
  - cancelar: `revertirMovimientosFolio` → `revertirCuponesDelMovimiento`;
  - captura: `normalizarEscalones` y `actualizarConfig`
    (`ESCALON_FUERA_DE_META`).
- `src/server.js`: `POST /api/pedido-presencial` acepta
  `rewards_canje_cupon` (400 «Cupón inválido» si no tiene forma).
- `src/services/rewardsPrograma.js`: unir una sucursal mueve sus cupones.
- `src/services/rewardsWalletApple.js`, `rewardsWalletGoogle.js`,
  `rewardsWalletFranja.js`, `rewardsTarjeta.js`: los pases y la tarjeta.
- `panel/rewards-escalera.js` (editor de Config y lista de la caja), con
  ganchos opcionales (`typeof … === 'function'`) en `panel/index.html`.
  `panel/tarjeta.html` y `panel/tienda.html`.

## Pruebas

- `test/fase-rewards-escalera-premios.mjs`: la suite (migración, captura,
  estado, textos, ganar, caja, cobro, cancelación, unión, pases, tarjeta,
  tienda, HTTP y panel). Compara la tarjeta pública y los sellos de la
  tienda sin escalera contra `f1eb6ebf`, el commit anterior a la 188.
- Prueba de mordida: cada garantía se desactivó una por una y la suite
  cayó en el caso esperado.

## Reversa

`migrations/188_rewards_escalera_premios_down.sql`, solo a mano con `psql`.
Se niega si algún negocio tiene escalones o varios platillos, o si existe un
cupón de escalón.
