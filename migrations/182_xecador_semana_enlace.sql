-- 182: aceptar la semana por enlace (B5, 4-dic-2026).
--
-- Hasta hoy el empleado respondía su semana solo en la tablet (167): cada
-- respuesta llevaba la tablet. Desde aquí también por un enlace que genera el
-- administrador (o la encargada con el permiso «Personal») y que el empleado
-- abre en su teléfono; para responder escribe su PIN.
--
-- Aditiva:
--   · xecador_enlaces_semana: un enlace por empleado y semana. Del enlace solo
--     se guarda el hash; vence solo. De solo inserción, como las respuestas:
--     queda quién lo generó y cuándo.
--   · xecador_aceptaciones: la respuesta trae la tablet O el enlace, nunca los
--     dos ni ninguno. Las respuestas que ya existen (todas de tablet) cumplen.
--     Es DDL, no UPDATE: no dispara el trigger de solo inserción.

CREATE TABLE IF NOT EXISTS xecador_enlaces_semana (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  negocio_id uuid NOT NULL REFERENCES negocios(id) ON DELETE RESTRICT,
  empleado_id uuid NOT NULL,
  semana date NOT NULL,
  token_hash text NOT NULL,
  creado_por uuid NOT NULL REFERENCES usuarios(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT NOW(),
  vence_at timestamptz NOT NULL
);
-- Las restricciones van fuera del CREATE TABLE: así el predeploy las repone.
ALTER TABLE xecador_enlaces_semana
  DROP CONSTRAINT IF EXISTS xecador_enlaces_semana_empleado_fkey,
  ADD CONSTRAINT xecador_enlaces_semana_empleado_fkey
    FOREIGN KEY (negocio_id, empleado_id) REFERENCES xecador_empleados(negocio_id, id) ON DELETE RESTRICT,
  DROP CONSTRAINT IF EXISTS xecador_enlaces_semana_lunes_check,
  ADD CONSTRAINT xecador_enlaces_semana_lunes_check CHECK (extract(isodow FROM semana) = 1),
  DROP CONSTRAINT IF EXISTS xecador_enlaces_semana_token_check,
  ADD CONSTRAINT xecador_enlaces_semana_token_check CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  DROP CONSTRAINT IF EXISTS xecador_enlaces_semana_vence_check,
  ADD CONSTRAINT xecador_enlaces_semana_vence_check CHECK (vence_at > created_at AND vence_at <= created_at + interval '31 days');
CREATE UNIQUE INDEX IF NOT EXISTS xecador_enlaces_semana_token ON xecador_enlaces_semana (token_hash);
CREATE INDEX IF NOT EXISTS xecador_enlaces_semana_empleado ON xecador_enlaces_semana (negocio_id, empleado_id, semana);
-- La respuesta apunta al enlace con su negocio: no puede colgarse de uno ajeno.
CREATE UNIQUE INDEX IF NOT EXISTS xecador_enlaces_semana_id_negocio ON xecador_enlaces_semana (negocio_id, id);

CREATE OR REPLACE FUNCTION xecador_enlace_semana_inmutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Los enlaces de la semana son de solo inserción'; END $$;
DROP TRIGGER IF EXISTS xecador_enlaces_semana_inmutables ON xecador_enlaces_semana;
CREATE TRIGGER xecador_enlaces_semana_inmutables BEFORE UPDATE OR DELETE OR TRUNCATE ON xecador_enlaces_semana
  FOR EACH STATEMENT EXECUTE FUNCTION xecador_enlace_semana_inmutable();

ALTER TABLE xecador_aceptaciones ADD COLUMN IF NOT EXISTS enlace_id uuid NULL;
ALTER TABLE xecador_aceptaciones ALTER COLUMN dispositivo_id DROP NOT NULL;
ALTER TABLE xecador_aceptaciones
  DROP CONSTRAINT IF EXISTS xecador_aceptaciones_enlace_fkey,
  ADD CONSTRAINT xecador_aceptaciones_enlace_fkey
    FOREIGN KEY (negocio_id, enlace_id) REFERENCES xecador_enlaces_semana(negocio_id, id) ON DELETE RESTRICT,
  DROP CONSTRAINT IF EXISTS xecador_aceptaciones_origen_check,
  ADD CONSTRAINT xecador_aceptaciones_origen_check CHECK (num_nonnulls(dispositivo_id, enlace_id) = 1);
