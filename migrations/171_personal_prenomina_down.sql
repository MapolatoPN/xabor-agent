DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM xecador_prenominas) OR EXISTS(SELECT 1 FROM xecador_sueldos) THEN
  RAISE EXCEPTION 'Hay historial de sueldos o prenóminas. Conserva las tablas y revierte solo el código.';
 END IF;
END $$;
DROP TABLE xecador_prenominas, xecador_sueldos;
DROP FUNCTION xecador_prenomina_inmutable();
