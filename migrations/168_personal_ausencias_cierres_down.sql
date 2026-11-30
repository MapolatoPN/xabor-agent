-- Volver primero al binario anterior. No elimina historia de operación.
BEGIN;
LOCK TABLE xecador_ausencias,xecador_ausencia_decisiones,xecador_vacaciones_movimientos,xecador_cierres_personal IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM xecador_ausencias) OR EXISTS(SELECT 1 FROM xecador_ausencia_decisiones)
 OR EXISTS(SELECT 1 FROM xecador_vacaciones_movimientos) OR EXISTS(SELECT 1 FROM xecador_cierres_personal) THEN
  RAISE EXCEPTION 'Hay solicitudes, movimientos o cierres: conservar la migración 168';
 END IF;
END $$;
DROP TABLE xecador_cierres_personal,xecador_vacaciones_movimientos,xecador_ausencia_decisiones,xecador_ausencias;
DROP FUNCTION xecador_operacion_inmutable();
COMMIT;
