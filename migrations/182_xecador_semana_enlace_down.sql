-- Reversa de la 182. Solo a mano, con psql, a propósito y DESPUÉS de quitar
-- el código. Si ya hay enlaces o respuestas por enlace, no se borra nada: son
-- la evidencia de lo que aceptó el empleado (tablas de solo inserción).
\set ON_ERROR_STOP on
BEGIN;
DO $$ BEGIN
 IF EXISTS (SELECT 1 FROM xecador_enlaces_semana) OR EXISTS (SELECT 1 FROM xecador_aceptaciones WHERE enlace_id IS NOT NULL) THEN
  RAISE EXCEPTION 'Ya hay enlaces o respuestas por enlace. Conserva la 182.';
 END IF;
END $$;
ALTER TABLE xecador_aceptaciones
  DROP CONSTRAINT IF EXISTS xecador_aceptaciones_origen_check,
  DROP CONSTRAINT IF EXISTS xecador_aceptaciones_enlace_fkey,
  DROP COLUMN IF EXISTS enlace_id;
ALTER TABLE xecador_aceptaciones ALTER COLUMN dispositivo_id SET NOT NULL;
DROP TABLE IF EXISTS xecador_enlaces_semana;
DROP FUNCTION IF EXISTS xecador_enlace_semana_inmutable();
COMMIT;
