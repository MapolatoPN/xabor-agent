-- Planeación por fecha, sin reescribir la jornada habitual ni sus versiones.
CREATE TABLE IF NOT EXISTS xecador_calendario_operaciones (
 negocio_id uuid NOT NULL REFERENCES negocios(id) ON DELETE RESTRICT,
 clave uuid NOT NULL,
 firma text NOT NULL CHECK (firma ~ '^[a-f0-9]{64}$'),
 origen text NOT NULL CHECK (origen IN ('dia','asignar','copiar')),
 motivo text NOT NULL CHECK (length(btrim(motivo)) BETWEEN 1 AND 300),
 creado_por uuid NOT NULL REFERENCES usuarios(id) ON DELETE RESTRICT,
 created_at timestamptz NOT NULL DEFAULT NOW(),
 PRIMARY KEY(negocio_id,clave)
);
CREATE TABLE IF NOT EXISTS xecador_turnos_calendario (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 negocio_id uuid NOT NULL,
 empleado_id uuid NOT NULL,
 fecha date NOT NULL CHECK (fecha BETWEEN '2000-01-01' AND '2100-12-31'),
 operacion_id uuid NOT NULL,
 base bigint,
 accion text NOT NULL CHECK (accion IN ('turno','descanso','habitual')),
 tipo text CHECK (tipo IN ('diurna','nocturna','mixta')),
 entrada time, salida time,
 UNIQUE(negocio_id,empleado_id,fecha,id),
 FOREIGN KEY(negocio_id,empleado_id) REFERENCES xecador_empleados(negocio_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(negocio_id,operacion_id) REFERENCES xecador_calendario_operaciones(negocio_id,clave) ON DELETE RESTRICT,
 FOREIGN KEY(negocio_id,empleado_id,fecha,base) REFERENCES xecador_turnos_calendario(negocio_id,empleado_id,fecha,id) ON DELETE RESTRICT,
 CHECK ((accion='turno' AND tipo IS NOT NULL AND entrada IS NOT NULL AND salida IS NOT NULL AND entrada<>salida
          AND (tipo<>'diurna' OR salida>entrada))
     OR (accion IN ('descanso','habitual') AND tipo IS NULL AND entrada IS NULL AND salida IS NULL))
);
CREATE INDEX IF NOT EXISTS xecador_turnos_calendario_semana ON xecador_turnos_calendario(negocio_id,fecha,empleado_id,id DESC);
CREATE OR REPLACE FUNCTION xecador_calendario_inmutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION '% es de solo inserción; no admite UPDATE, DELETE o TRUNCATE',TG_TABLE_NAME; END $$;
DROP TRIGGER IF EXISTS historial_inmutable ON xecador_calendario_operaciones;
CREATE TRIGGER historial_inmutable BEFORE UPDATE OR DELETE OR TRUNCATE ON xecador_calendario_operaciones FOR EACH STATEMENT EXECUTE FUNCTION xecador_calendario_inmutable();
DROP TRIGGER IF EXISTS historial_inmutable ON xecador_turnos_calendario;
CREATE TRIGGER historial_inmutable BEFORE UPDATE OR DELETE OR TRUNCATE ON xecador_turnos_calendario FOR EACH STATEMENT EXECUTE FUNCTION xecador_calendario_inmutable();
