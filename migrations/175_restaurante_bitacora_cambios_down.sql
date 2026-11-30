-- Reversa MANUAL de la 175 (nadie la ejecuta en automático: solo con psql y a
-- propósito). Antes de correrla, regresa al binario anterior: el nuevo escribe
-- los tipos nuevos en cada descuento, y con la regla de la 140 ese descuento
-- fallaría.
--
-- No borra la historia: la regla vieja vuelve como NOT VALID, así que las filas
-- de los tipos nuevos que ya existan se conservan y solo se impiden las nuevas.

ALTER TABLE restaurante_cuenta_bitacora DROP CONSTRAINT IF EXISTS restaurante_cuenta_bitacora_tipo_check;
ALTER TABLE restaurante_cuenta_bitacora ADD CONSTRAINT restaurante_cuenta_bitacora_tipo_check
  CHECK (tipo IN ('mesa_movida', 'autorizacion_supervisor', 'cobro_identificado')) NOT VALID;

COMMENT ON TABLE restaurante_cuenta_bitacora IS
  'Bitácora de la cuenta de mesa: mesa movida, autorizaciones de supervisor y quién cobró (migración 140).';
