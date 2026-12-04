-- 184 (4-dic-2026): el alta autónoma confirma el celular con un código por
-- WhatsApp antes de crear el negocio. Aditiva: cinco columnas en las solicitudes,
-- vacías o en cero para todas las filas. No cambia negocios, usuarios,
-- contratos ni cobros; las altas ya consumidas quedan como estaban.
--
-- En la base va solo el HMAC del código (nunca el código), su vencimiento,
-- los intentos fallidos, cuántos se han enviado y cuándo quedó verificado.
ALTER TABLE solicitudes_registro_basico
  ADD COLUMN IF NOT EXISTS codigo_telefono_hash TEXT,
  ADD COLUMN IF NOT EXISTS codigo_telefono_expira TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS codigo_telefono_intentos INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS codigo_telefono_envios INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS telefono_verificado_at TIMESTAMPTZ;
