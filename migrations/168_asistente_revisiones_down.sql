-- Reversa MANUAL de la 168 (nadie la ejecuta en automático: solo con psql y a
-- propósito). Antes de correrla, regresa al binario anterior (9c065e76): el
-- nuevo escribe aquí cada mañana.
--
-- Borra la lista de revisiones de cada corrida. Es un registro del asistente,
-- no ventas, cortes ni facturas: nada más lo lee.

ALTER TABLE asistente_restaurante_corridas DROP CONSTRAINT IF EXISTS asistente_restaurante_corridas_revisiones;
ALTER TABLE asistente_restaurante_corridas DROP COLUMN IF EXISTS revisiones;
