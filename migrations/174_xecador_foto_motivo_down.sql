-- Reversa de la 174. Solo a mano y a propósito. Si alguna checada ya trae su
-- motivo, no se borra: quitar la columna perdería ese dato de una tabla que es
-- solo inserción.
DO $$ BEGIN
 IF EXISTS (SELECT 1 FROM xecador_checadas WHERE foto_motivo IS NOT NULL) THEN
  RAISE EXCEPTION 'Hay checadas con el motivo de su falta de foto. Conserva la columna.';
 END IF;
END $$;
ALTER TABLE xecador_checadas
  DROP CONSTRAINT IF EXISTS xecador_checadas_foto_motivo_check,
  DROP COLUMN IF EXISTS foto_motivo;
