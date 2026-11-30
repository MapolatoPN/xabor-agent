DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM xecador_vacaciones_politicas) OR EXISTS(SELECT 1 FROM xecador_vacaciones_automaticas) THEN
  RAISE EXCEPTION 'Hay política o historial automático de vacaciones. Conserva sus tablas.';
 END IF;
END $$;
DROP TABLE xecador_vacaciones_automaticas,xecador_vacaciones_politicas;
DROP FUNCTION xecador_vacaciones_auto_inmutable();
