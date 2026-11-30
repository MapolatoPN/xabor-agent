-- Revertir primero el binario. Nunca elimina respuestas o categorías ya utilizadas.
BEGIN;
LOCK TABLE xecador_aceptaciones, xecador_ajustes_dia IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM xecador_aceptaciones) OR EXISTS(SELECT 1 FROM xecador_ajustes_dia WHERE categoria IS NOT NULL) THEN
  RAISE EXCEPTION 'Hay respuestas del empleado o incidencias clasificadas: conservar la migración 167';
 END IF;
END $$;
DROP TABLE xecador_aceptaciones;
DROP FUNCTION xecador_aceptacion_inmutable();
ALTER TABLE xecador_ajustes_dia DROP CONSTRAINT xecador_ajuste_categoria;
ALTER TABLE xecador_ajustes_dia DROP COLUMN categoria;
COMMIT;
