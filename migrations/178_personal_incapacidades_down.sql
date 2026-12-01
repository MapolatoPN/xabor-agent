-- Reversa de la 178. Solo a mano y a propósito. Si ya hay una incapacidad
-- capturada con su certificado, no se borra: la tabla es solo inserción y
-- quitarla perdería el folio y los días autorizados. Las ausencias de la 168
-- no se tocan en ningún caso.
DO $$ BEGIN
 IF to_regclass('public.xecador_incapacidades') IS NOT NULL
    AND EXISTS (SELECT 1 FROM xecador_incapacidades) THEN
  RAISE EXCEPTION 'Hay incapacidades capturadas con su certificado. Conserva la tabla.';
 END IF;
END $$;
DROP TABLE IF EXISTS xecador_incapacidades;
