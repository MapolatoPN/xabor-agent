-- Importes en centavos; versiones y preparaciones de solo inserción.
CREATE TABLE IF NOT EXISTS xecador_sueldos (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 negocio_id uuid NOT NULL,
 empleado_id uuid NOT NULL,
 clave uuid NOT NULL,
 firma text NOT NULL CHECK (firma ~ '^[a-f0-9]{64}$'),
 semana_desde date NOT NULL CHECK (extract(isodow FROM semana_desde)=1),
 base bigint,
 semanal_centavos bigint NOT NULL CHECK (semanal_centavos BETWEEN 1 AND 100000000),
 hora_centavos bigint CHECK (hora_centavos BETWEEN 1 AND 100000000),
 motivo text NOT NULL CHECK (length(btrim(motivo)) BETWEEN 1 AND 300),
 creado_por uuid NOT NULL REFERENCES usuarios(id) ON DELETE RESTRICT,
 created_at timestamptz NOT NULL DEFAULT NOW(),
 UNIQUE(negocio_id,clave), UNIQUE(negocio_id,empleado_id,id),
 FOREIGN KEY(negocio_id,empleado_id) REFERENCES xecador_empleados(negocio_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(negocio_id,empleado_id,base) REFERENCES xecador_sueldos(negocio_id,empleado_id,id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS xecador_sueldos_vigencia ON xecador_sueldos(negocio_id,empleado_id,semana_desde DESC,id DESC);
CREATE UNIQUE INDEX IF NOT EXISTS xecador_cierres_personal_negocio_id ON xecador_cierres_personal(negocio_id,id);
CREATE TABLE IF NOT EXISTS xecador_prenominas (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 negocio_id uuid NOT NULL REFERENCES negocios(id) ON DELETE RESTRICT,
 clave uuid NOT NULL, firma text NOT NULL CHECK (firma ~ '^[a-f0-9]{64}$'),
 semana date NOT NULL CHECK (extract(isodow FROM semana)=1),
 base bigint, cierre_id bigint NOT NULL,
 huella text NOT NULL CHECK (huella ~ '^[a-f0-9]{64}$'),
 resumen jsonb NOT NULL CHECK (jsonb_typeof(resumen)='object'),
 motivo text NOT NULL CHECK (length(btrim(motivo)) BETWEEN 1 AND 500),
 creado_por uuid NOT NULL REFERENCES usuarios(id) ON DELETE RESTRICT,
 created_at timestamptz NOT NULL DEFAULT NOW(),
 UNIQUE(negocio_id,clave), UNIQUE(negocio_id,semana,id),
 FOREIGN KEY(negocio_id,cierre_id) REFERENCES xecador_cierres_personal(negocio_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(negocio_id,semana,base) REFERENCES xecador_prenominas(negocio_id,semana,id) ON DELETE RESTRICT
);
CREATE OR REPLACE FUNCTION xecador_prenomina_inmutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION '% es de solo inserción; no admite UPDATE, DELETE o TRUNCATE',TG_TABLE_NAME; END $$;
DROP TRIGGER IF EXISTS historial_inmutable ON xecador_sueldos;
CREATE TRIGGER historial_inmutable BEFORE UPDATE OR DELETE OR TRUNCATE ON xecador_sueldos FOR EACH STATEMENT EXECUTE FUNCTION xecador_prenomina_inmutable();
DROP TRIGGER IF EXISTS historial_inmutable ON xecador_prenominas;
CREATE TRIGGER historial_inmutable BEFORE UPDATE OR DELETE OR TRUNCATE ON xecador_prenominas FOR EACH STATEMENT EXECUTE FUNCTION xecador_prenomina_inmutable();
