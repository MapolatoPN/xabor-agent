# Tarjeta de Rewards compartida entre sucursales

Migración 186. Pedido de Mario (4-dic-2026): «estaría bien que la misma
tarjeta de visitas sea válida en Obispado y en Acuña». Plan aprobado el
5-dic («Sí, ármalo así»).

## Qué es

Una sucursal puede **usar el programa de Rewards de otra**, la *dueña*.
Mientras esté unida, para el cliente hay **una sola tarjeta**: las visitas
que junta en una sucursal cuentan en la otra, y el premio se cobra en
cualquiera.

| Va con el programa (es de la dueña) | Se queda en cada sucursal |
|---|---|
| Configuración: modo, meta, premio, compra mínima, canales, nombre | Sus pedidos y su corte de caja |
| Cuentas, visitas, puntos, premios | Su Lista de Clientes |
| Tarjeta QR, pases de Apple y Google Wallet | El WhatsApp con el que avisa «sumaste una visita» |
| Mensajes a la tarjeta y sus banderas | Su módulo Rewards contratado |

- **Una visita por día en todo el grupo.** Quien compra en Obispado y luego en
  Acuña el mismo día suma una sola visita: la cuenta es una.
- **Cada movimiento dice en qué sucursal pasó** (`rewards_movements.sucursal_id`).
  Rewards › Resumen enseña, por sucursal, las visitas sumadas, los premios
  cobrados y el descuento dado.
- Un teléfono propio o un cliente interno de **cualquier** sucursal del grupo
  no se inscribe ni acumula.

## Quién lo decide

Solo **Superadmin**, desde Negocios › (la sucursal) › «Rewards — tarjeta
compartida». Unir deja que una sucursal vea y mueva las cuentas de la otra,
así que no lo decide el administrador de un negocio. Unir y separar quedan en
`auditoria_plataforma` (`rewards_programa_unido`, `rewards_programa_separado`).

En el panel de cada sucursal, Rewards › Config avisa que la tarjeta es
compartida y que lo que se cambie ahí aplica en todas.

## Cómo se une

1. Superadmin abre la sucursal que se va a unir (Acuña) y elige la dueña
   (Obispado) en «Rewards — tarjeta compartida».
2. **Ver qué pasaría**: la vista previa corre la unión completa y la deshace
   (ROLLBACK). Lo que enseña es exactamente lo que pasará.
3. **Unir**: pide confirmación.

Al unir, en una sola transacción:

- Cada persona de la sucursal queda en el programa de la dueña: si ya tenía
  cuenta ahí, se usa esa; si no, se crea (solo si estaba inscrita o tenía
  saldo). Si estaba inscrita en la sucursal, queda inscrita en el programa.
- Sus **visitas y puntos pasan** a la cuenta del programa con dos movimientos
  (`visita_ajuste` / `ajuste_positivo` de ida y `visita_ajuste` /
  `ajuste_negativo` de vuelta) que dicen de dónde vienen. La cuenta de la
  sucursal queda en cero. El acumulado de puntos (el nivel) viaja con ellos.
- Las **tarjetas QR de la sucursal se dan de baja** (`revocada_por =
  'union:<dueña>'`) y sus pases de Wallet quedan anulados. La persona pide su
  tarjeta otra vez (Mi cuenta o caja) y recibe la del programa.
- La configuración propia de la sucursal **queda guardada sin usarse**; no
  vence puntos mientras está unida.

Reglas: no hay cadenas. Una sucursal unida no es dueña de nadie y la dueña no
se une a otra. Lo aseguran el servidor (con candado) y un disparador en la
base.

## Cómo se separa

Superadmin › la sucursal › **Separar**. La sucursal vuelve a su configuración
y a sus cuentas propias, que quedaron en cero al unirse. Lo juntado en la
tarjeta compartida **se queda con la dueña**, y las tarjetas que se dieron
estando unida siguen siendo de la dueña.

## Casos que conviene saber

- **Una venta de antes de unirse que se cancela después** se revierte en el
  programa propio de la sucursal, sin bajar de cero. La visita que ya pasó a
  la tarjeta compartida no se quita.
- **El día de la unión** una persona puede sumar una visita más: la visita
  que traía de la sucursal llega como ajuste y no como visita del día.
- **Campañas de WhatsApp por saldo de puntos** (segmento `rewards_N`) siguen
  contando las cuentas de la propia sucursal. Solo afecta al modo puntos.

## Producción

Nada cambia al publicar: ninguna sucursal está unida hasta hacerlo desde
Superadmin. Para Obispado y Acuña (las dos por visitas al 5-dic):

- Se une **Acuña a Obispado**. Manda la configuración de Obispado.
- Acuña tenía 1 cuenta y 0 visitas: no hay nada que mover.
- El programa propio de Acuña se llama «Xabor Rewards». Queda guardado sin
  usarse.

## Reversa

`migrations/186_rewards_programa_compartido_down.sql`, a mano y a propósito.
Se niega si hay alguna sucursal unida o algún movimiento hecho en una
sucursal distinta de su programa.

## Pruebas

`test/fase-rewards-programa-compartido.mjs` cubre la migración, la unión y su
vista previa, el uso compartido, el premio, los reversos, el corte, las
cifras, la separación, las rutas y las pantallas. Cada garantía tiene su
prueba de mordida.
