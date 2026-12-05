# El cupón de la tarjeta de visitas, a la medida

Migración 187. Pedido de Mario (4-dic-2026): «deberíamos de ser capaces de
editar los premios como queramos y las visitas que queramos, poniéndonos en el
lugar de cada negocio». Plan aprobado el 5-dic («Sí, ármalo así»; «Sí,
arráncala»). La escalera de varios premios (por ejemplo, un café a las 5
visitas y una comida a las 10) queda para después.

## Qué puede elegir cada negocio

En Rewards › Config, con el programa por **visitas**:

| Cupón | Qué descuenta en caja | Cómo se llama solo |
|---|---|---|
| Descuento en pesos (el de siempre) | El monto completo, si la compra es de al menos ese monto | «$100 de descuento» |
| Porcentaje con tope | El % de los productos de la venta, sin pasar del tope ni de lo que queda de la venta | «15% de descuento» (letra chica: «Hasta $150 de descuento.») |
| Un producto del menú gratis | El precio de menú de **una pieza** de ese producto; los extras y las demás piezas se cobran. El producto tiene que ir en la venta | «Café Americano gratis» (letra chica: «Pide Café Americano en caja y no se cobra.») |

Y, opcional, **el nombre del cupón** (máximo 40 letras): lo que ve el
cliente en su tarjeta, en Apple y Google Wallet, en WhatsApp, en la tienda y
en la caja. Sin nombre se arma solo, como dice la tabla.

Las visitas para el cupón y la compra mínima por visita se editan igual que
desde la 183.

## La regla de oro

Con **«Descuento en pesos» y sin nombre propio** (así nacen todos los
negocios con la 187) todo sale **idéntico** a antes: los textos de WhatsApp,
la tarjeta, la tienda, la caja, y los pases de Apple (su `pass.json`, su
franja byte por byte y su huella, así que ningún iPhone recibe un pase nuevo)
y de Google. En el código esto es `premioVisitas(config).clasico`: cada
pantalla, si es clásico, usa las frases de siempre.

Solo cambia lo que el administrador cambie. Al ponerle nombre al cupón o
cambiar el tipo, los pases se actualizan (cambia su huella) con el texto
nuevo.

## Dónde vive

- **Base**: `rewards_config` gana `visitas_premio_tipo` ('pesos' por
  omisión), `visitas_premio_porcentaje`, `visitas_premio_tope`,
  `visitas_premio_producto` y `visitas_premio_nombre`, con una CHECK que
  respalda lo que valida el servidor. `visitas_premio` sigue siendo el monto
  del tipo 'pesos'.
- **Lo que un tipo no usa se conserva**: regresar de «porcentaje» a «pesos»
  no borra el porcentaje ni el tope; volver a elegirlo los recupera.
- **Servidor** (`src/services/rewardsService.js`):
  - `premioVisitas(config)`: el cupón (tipo, nombre, corto, clásico, letra
    chica). `estadoVisitas` lo trae en `premioInfo`; `premio` (el monto) es
    0 fuera de 'pesos'.
  - `montoPremioEnVenta(premio, { total, items })`: cuánto descuenta en una
    venta.
  - `disponibleEnCaja(..., { productos })`: lo que la caja ofrece. Para un
    producto, el precio sale del **menú de la sucursal** (`menu_productos`),
    nunca de la pantalla.
  - `registrarPremio`: el monto se calcula contra la venta guardada (sus
    renglones, con el precio que resolvió el servidor). Sin la venta, un
    cupón de porcentaje o de producto no se cobra.
- **Validación** (`normalizarConfigVisitas`), cada error con su código:
  `PREMIO_TIPO_INVALIDO`, `PREMIO_PORCENTAJE_INVALIDO` (1 a 100),
  `PREMIO_TOPE_INVALIDO`, `PREMIO_PRODUCTO_INVALIDO` (150 letras),
  `PREMIO_NOMBRE_INVALIDO` (40), `PREMIO_PORCENTAJE_INCOMPLETO` (el
  porcentaje necesita su tope, en el mismo guardado) y
  `PREMIO_PRODUCTO_FALTA`.

## La caja

- La caja manda a `canje-disponible` los nombres de lo que lleva el carrito
  (`productos`); el servidor dice si el cupón aplica y cuánto.
- «🎉 ¡Cupón listo! Café Americano gratis (-$45)», o, si no aplica, el
  motivo: «Agrega Café Americano a la venta para usar el cupón».
- Un cupón de porcentaje o de producto ya aplicado **sigue al carrito**: si
  cambia la venta, cambia el monto. Si deja de aplicar (se quitó el
  producto), se retira con su motivo.
- Al cobrar, el servidor vuelve a calcular con la venta guardada. Si no
  aplica, la venta se registra sin el descuento y avisa (como desde la 183
  con el cupón de pesos).
- El movimiento `premio` guarda en su `metadata` qué cupón fue
  (`premio_tipo`, `premio` y el porcentaje con su tope, o el producto), y la
  venta lo lleva en `rewards_canje.premio`. El de pesos sin nombre queda como
  siempre.

## Con la tarjeta compartida (186)

La configuración es una sola (la de la dueña), pero cada sucursal tiene su
menú. Un cupón de producto se busca **por nombre** (sin acentos ni
mayúsculas) en el menú y en la venta de la sucursal donde se cobra: si en
Acuña el café cuesta $39 y en Obispado $45, en cada una se descuenta su
precio. Si una sucursal no tiene ese producto, la caja lo dice: «Café
Americano no está en el menú de esta sucursal».

## Reversa

`migrations/187_rewards_premio_tipos_down.sql`, solo a mano con `psql`. Se
niega si algún negocio ya usa otro tipo o un nombre propio: primero se
regresa ese negocio a «Descuento en pesos» y sin nombre.

## Pruebas

- `test/fase-rewards-premio-tipos.mjs`: migración, validación, textos (los
  clásicos letra por letra), caja, cobro y cancelación por tipo, tarjeta
  compartida, rutas y panel.
- Las suites de visitas, Apple, Google, mensajes y tarjeta compartida siguen
  fijando los textos de siempre.
