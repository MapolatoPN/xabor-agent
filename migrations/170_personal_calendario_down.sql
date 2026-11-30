-- Volver primero al binario anterior. La planeación utilizada se conserva.
BEGIN;
LOCK TABLE xecador_turnos_calendario,xecador_calendario_operaciones IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM xecador_calendario_operaciones) OR EXISTS(SELECT 1 FROM xecador_turnos_calendario) THEN
  RAISE EXCEPTION 'Hay planeación registrada: conservar la migración 170';
 END IF;
END $$;
DROP TABLE xecador_turnos_calendario,xecador_calendario_operaciones;
DROP FUNCTION xecador_calendario_inmutable();
COMMIT;
