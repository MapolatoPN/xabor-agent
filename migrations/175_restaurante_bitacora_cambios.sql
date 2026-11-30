-- 175 · Bitácora de cambios a la cuenta de mesa después de la precuenta
-- (30-nov-2026, pedido de Mario: «quiero saber si se hacen modificaciones a
-- las cuentas después de imprimir la precuenta, qué tipo y quién las hace»).
--
-- La 140 ya guarda cada precuenta impresa y una bitácora de la cuenta con tres
-- tipos (mesa movida, autorización de supervisor, quién cobró). Lo que se
-- quita de la cuenta ya deja rastro en restaurante_item_eventos (101) y lo que
-- se revierte en restaurante_cuenta_pagos (083). Faltaban:
--
--   · descuento_aplicado / descuento_quitado: el descuento vivía en una sola
--     columna de la cuenta. Cambiarlo borraba el anterior y quitarlo no dejaba
--     nada. Ahora cada uno deja su fila, con el que había antes.
--   · cambio_identificado: con la bandera 'restaurante_identificar_cambios',
--     quien quita, rebaja, cancela, descuenta, revierte un cobro o libera la
--     mesa después de la precuenta da su nombre y su PIN. La acción queda a su
--     nombre, y aquí, con qué sesión se hizo (las cajeras usan la de otro).
--   · venta_revertida / cuenta_reabierta: quién y cuándo (antes solo un texto
--     dentro de la venta, o nada).
--
-- Aditiva: solo amplía la lista de tipos que admite la bitácora. No toca
-- cuentas, platillos, pagos ni ventas, ni enciende nada (la bandera no se
-- crea: sin fila, apagada). La reversa es 175_restaurante_bitacora_cambios_down.sql.

ALTER TABLE restaurante_cuenta_bitacora DROP CONSTRAINT IF EXISTS restaurante_cuenta_bitacora_tipo_check;
ALTER TABLE restaurante_cuenta_bitacora ADD CONSTRAINT restaurante_cuenta_bitacora_tipo_check
  CHECK (tipo IN ('mesa_movida', 'autorizacion_supervisor', 'cobro_identificado',
                  'cambio_identificado', 'descuento_aplicado', 'descuento_quitado',
                  'venta_revertida', 'cuenta_reabierta'));

COMMENT ON TABLE restaurante_cuenta_bitacora IS
  'Bitácora de la cuenta de mesa: mesa movida, autorizaciones de supervisor, quién cobró (140); descuentos, quién hizo cada cambio tras la precuenta, ventas revertidas y reaperturas (175).';
