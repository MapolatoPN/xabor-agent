-- Aditiva. Cada respuesta se conserva con la versión exacta que vio el empleado.
CREATE TABLE IF NOT EXISTS xecador_aceptaciones (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 negocio_id uuid NOT NULL REFERENCES negocios(id) ON DELETE RESTRICT,
 empleado_id uuid NOT NULL,
 dispositivo_id uuid NOT NULL,
 semana date NOT NULL CHECK (extract(isodow FROM semana)=1),
 huella text NOT NULL CHECK (huella ~ '^[a-f0-9]{64}$'),
 decision text NOT NULL CHECK (decision IN ('aceptada','en_desacuerdo')),
 comentario text NOT NULL DEFAULT '' CHECK (length(comentario)<=500),
 created_at timestamptz NOT NULL DEFAULT NOW(),
 FOREIGN KEY (negocio_id,empleado_id) REFERENCES xecador_empleados(negocio_id,id) ON DELETE RESTRICT,
 FOREIGN KEY (negocio_id,dispositivo_id) REFERENCES xecador_dispositivos(negocio_id,id) ON DELETE RESTRICT,
 CHECK (decision <> 'en_desacuerdo' OR btrim(comentario)<>'')
);
CREATE INDEX IF NOT EXISTS xecador_aceptaciones_semana ON xecador_aceptaciones(negocio_id,empleado_id,semana,id DESC);
CREATE OR REPLACE FUNCTION xecador_aceptacion_inmutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Las respuestas del empleado son de solo inserción'; END $$;
DROP TRIGGER IF EXISTS xecador_aceptaciones_inmutables ON xecador_aceptaciones;
CREATE TRIGGER xecador_aceptaciones_inmutables BEFORE UPDATE OR DELETE OR TRUNCATE ON xecador_aceptaciones
 FOR EACH STATEMENT EXECUTE FUNCTION xecador_aceptacion_inmutable();
ALTER TABLE xecador_ajustes_dia ADD COLUMN IF NOT EXISTS categoria text;
ALTER TABLE xecador_ajustes_dia DROP CONSTRAINT IF EXISTS xecador_ajuste_categoria;
ALTER TABLE xecador_ajustes_dia ADD CONSTRAINT xecador_ajuste_categoria
 CHECK (categoria IS NULL OR (tipo='falta' AND categoria IN ('permiso','vacaciones','incapacidad','otro')));
