-- Reversa MANUAL de la 172 (nadie la ejecuta en automático: solo con psql y a
-- propósito). Antes de correrla, regresa al binario anterior (09c49ee1): el
-- nuevo escribe aquí con cada pregunta.
--
-- Borra el registro de preguntas (es del asistente, no ventas, cortes ni
-- facturas) y regresa la regla del propósito del gasto de la IA a la de la
-- 165. Los renglones de gasto 'pregunta' que ya existan se quedan (son parte
-- del gasto del mes): por eso la regla vuelve NOT VALID, que no los revisa.

DROP TABLE IF EXISTS asistente_restaurante_preguntas;
ALTER TABLE asistente_restaurante_gasto_ia DROP CONSTRAINT IF EXISTS asistente_restaurante_gasto_ia_proposito;
ALTER TABLE asistente_restaurante_gasto_ia ADD CONSTRAINT asistente_restaurante_gasto_ia_proposito
  CHECK (proposito IN ('avisos', 'resumen_diario', 'resumen_semanal')) NOT VALID;
