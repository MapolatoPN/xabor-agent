# Rewards por visitas (tarjeta de sellos)

Migración 183. Pedido de Mario (4-dic-2026): «más que rewards o puntos, que
fuera por visita». Reglas aprobadas por él el mismo día.

## Qué es

Un segundo modo del programa de lealtad, elegido **por negocio**:

| | Modo puntos (el de siempre) | Modo visitas |
|---|---|---|
| Cada compra | suma puntos según el monto | suma **una visita** si es de la compra mínima o más |
| Tope | ninguno | **una visita por día** por cliente (fecha de Matamoros) |
| Premio | canjear puntos en bloques | al juntar la meta, **un descuento fijo** que se cobra en caja |

Valores de fábrica: **10 visitas → $100 de descuento**, compra mínima **$100**.
Todo se cambia en Rewards › Config.

Todos los negocios nacen y siguen en **modo puntos**. Nada cambia hasta que
el administrador elige «Por visitas».

## Cómo se enciende

Panel › Rewards › Config › «Cómo premia el programa» › **Por visitas**.
Aparecen:

- **Visitas para el premio** (2 a 50).
- **Premio: descuento en pesos.**
- **Compra mínima para sumar una visita** (0 = cualquier compra).
- **Los puntos de antes se pueden canjear hasta** (fecha; vacío = sin
  límite). El formulario sugiere 90 días.

Al guardar pide confirmación. Para regresar a puntos, lo mismo al revés.

## Qué pasa con los puntos que ya tienen los clientes

- **No se pierden.** Se pueden canjear en caja hasta la fecha elegida, como
  siempre (en bloques de «canje mínimo»).
- Las compras nuevas ya **no dan puntos**: dan visitas.
- Pasada la fecha, la caja deja de ofrecer el canje de puntos y la tarjeta
  deja de mencionarlos. El saldo queda en la base (no se borra).
- Solo se muestran si alcanzan para un bloque: unos puntos que no se pueden
  usar no se presumen.

## Dónde suma una visita

Con las **mismas puertas** que los puntos: módulo Rewards contratado,
programa activo, canal encendido en Config, cliente **inscrito** e
identificado. La visita se suma cuando el pedido se entrega (el mismo
momento en que antes se sumaban los puntos).

- **Mostrador / POS de envíos**: sí (canal «Mostrador»).
- **WhatsApp**: sí (canal «WhatsApp»).
- **Tienda en línea**: sí (canal «Tienda en línea»).
- **Mesas: todavía no.** Las mesas cierran sin cliente asignado. Queda para
  la Parte 2 (escanear la tarjeta en la mesa y cobrar el premio ahí).

Al sumar una visita, el cliente recibe un WhatsApp con la conexión del propio
negocio («¡Sumaste una visita…! Llevas 4 de 10») y su pase de Apple o Google
Wallet se pone al día solo (Apple avisa en el iPhone).

## Cobrar el premio

Solo en caja, en **Para llevar**:

1. Escanear la tarjeta (o buscar al cliente) en «Rewards — Cliente».
2. Si ya juntó la meta, aparece «🎉 ¡Premio listo! $100 de descuento» y el
   botón **Cobrar premio**.
3. El premio se descuenta de esa venta y se restan las visitas de la meta
   (si tenía 12 de meta 10, le quedan 2).

Reglas:

- El premio **no puede ser mayor que la compra**: con una compra menor, la
  caja lo muestra pero no deja cobrarlo. Si se quita algo del carrito y ya
  no cabe, el premio se retira solo y lo avisa.
- Funciona con el pedido «por cobrar»: el premio queda apartado y se cobra en
  «Confirmar cobro», igual que el canje de puntos.
- La compra donde se cobra el premio solo cuenta lo que el cliente **pagó**
  para la compra mínima: una cuenta de $150 con el premio de $100 es una
  compra de $50 y no suma visita (con la mínima de $100). Igual que con los
  puntos: lo descontado no acumula, y la propina tampoco.
- En «Confirmar cobro» el renglón dice «Premio de visitas».
- Un premio completo se sigue cobrando aunque el negocio regrese a puntos.
- La tienda en línea **no** cobra premios: solo dice cuántas visitas llevas.

## Cancelaciones

Cancelar un pedido revierte lo que ese folio movió, igual que con los
puntos (`revertirMovimientosFolio`):

- Una visita sumada se quita (`visita_reverso`), y ese día vuelve a quedar
  libre para sumar otra.
- Un premio cobrado se devuelve a la tarjeta.

Una devolución (↩ del historial) no toca Rewards, igual que hoy con los
puntos.

## Ajustes a mano

Perfil del cliente › **± Ajustar visitas** (solo administrador): agregar o
quitar visitas con motivo obligatorio. Queda como `visita_ajuste` con el
nombre de quien lo hizo.

## Datos (migración 183)

- `rewards_config`: `modo` ('puntos' | 'visitas', DEFAULT 'puntos'),
  `visitas_meta`, `visitas_premio`, `visitas_compra_minima`,
  `puntos_canje_hasta`.
- `rewards_accounts`: `visitas_balance`, `visitas_total`,
  `premios_canjeados_total`.
- `rewards_movements.tipo` admite además `visita`, `premio`,
  `visita_ajuste`, `visita_reverso`. En esas filas `puntos` y los balances
  cuentan **visitas**, y `metadata.unidad = 'visitas'`.
- Índice único parcial `(tenant_id, folio_venta, tipo)` para `visita` y
  `premio`: un folio no suma dos visitas ni cobra dos premios aunque se
  reintente.

Se aplica sola en el predeploy (`scripts/predeploy-183-rewards-visitas.mjs`,
último de la lista de `predeploy-run-032-033.mjs`). Solo agrega columnas con
DEFAULT, un CHECK más amplio y un índice: ningún negocio cambia de modo.

## Reversa

1. **Sin código**: regresar el negocio a «Por puntos» en Rewards › Config.
   Las visitas quedan guardadas; las compras vuelven a dar puntos.
2. **Esquema** (solo a mano, con `psql`, a propósito):
   `migrations/183_rewards_visitas_down.sql`. Se niega a correr si algún
   negocio está en modo visitas o si ya hay movimientos de visitas: borrar
   esas columnas perdería tarjetas de clientes.

## Pruebas

`test/fase-rewards-visitas.mjs`.
