-- Aditiva. Solicitudes, decisiones, saldos capturados y cierres conservan su historia.
CREATE TABLE IF NOT EXISTS xecador_ausencias (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 negocio_id uuid NOT NULL REFERENCES negocios(id) ON DELETE RESTRICT,
 empleado_id uuid NOT NULL,
 clave uuid NOT NULL,
 aprobacion_inmediata boolean NOT NULL DEFAULT false,
 categoria text NOT NULL CHECK (categoria IN ('permiso','vacaciones','incapacidad')),
 desde date NOT NULL, hasta date NOT NULL,
 motivo text NOT NULL CHECK (length(btrim(motivo)) BETWEEN 1 AND 300),
 creado_por uuid REFERENCES usuarios(id) ON DELETE RESTRICT,
 dispositivo_id uuid,
 created_at timestamptz NOT NULL DEFAULT NOW(),
 UNIQUE(negocio_id,id), UNIQUE(negocio_id,clave),
 FOREIGN KEY(negocio_id,empleado_id) REFERENCES xecador_empleados(negocio_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(negocio_id,dispositivo_id) REFERENCES xecador_dispositivos(negocio_id,id) ON DELETE RESTRICT,
 CHECK (desde BETWEEN '2000-01-01' AND '2100-12-31' AND hasta BETWEEN desde AND desde+365),
 CHECK ((creado_por IS NULL) <> (dispositivo_id IS NULL)),
 CHECK (NOT aprobacion_inmediata OR creado_por IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS xecador_ausencias_periodo ON xecador_ausencias(negocio_id,empleado_id,desde,hasta);
CREATE TABLE IF NOT EXISTS xecador_ausencia_decisiones (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 negocio_id uuid NOT NULL,
 solicitud_id uuid NOT NULL,
 accion text NOT NULL CHECK (accion IN ('aprobada','rechazada','cancelada')),
 base bigint,
 dias date[] NOT NULL DEFAULT '{}',
 motivo text NOT NULL CHECK (length(btrim(motivo)) BETWEEN 1 AND 300),
 creado_por uuid REFERENCES usuarios(id) ON DELETE RESTRICT,
 dispositivo_id uuid,
 created_at timestamptz NOT NULL DEFAULT NOW(),
 UNIQUE(negocio_id,solicitud_id,id),
 FOREIGN KEY(negocio_id,solicitud_id) REFERENCES xecador_ausencias(negocio_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(negocio_id,solicitud_id,base) REFERENCES xecador_ausencia_decisiones(negocio_id,solicitud_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(negocio_id,dispositivo_id) REFERENCES xecador_dispositivos(negocio_id,id) ON DELETE RESTRICT,
 CHECK ((creado_por IS NULL) <> (dispositivo_id IS NULL)),
 CHECK ((accion='aprobada' AND cardinality(dias)>0) OR (accion<>'aprobada' AND cardinality(dias)=0))
);
CREATE INDEX IF NOT EXISTS xecador_ausencia_decisiones_ultima ON xecador_ausencia_decisiones(negocio_id,solicitud_id,id DESC);
CREATE TABLE IF NOT EXISTS xecador_vacaciones_movimientos (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 negocio_id uuid NOT NULL REFERENCES negocios(id) ON DELETE RESTRICT,
 empleado_id uuid NOT NULL,
 clave uuid NOT NULL,
 anio integer NOT NULL CHECK (anio BETWEEN 2000 AND 2100),
 dias integer NOT NULL CHECK (dias BETWEEN -366 AND 366 AND dias<>0),
 motivo text NOT NULL CHECK (length(btrim(motivo)) BETWEEN 1 AND 300),
 creado_por uuid NOT NULL REFERENCES usuarios(id) ON DELETE RESTRICT,
 created_at timestamptz NOT NULL DEFAULT NOW(),
 UNIQUE(negocio_id,clave),
 FOREIGN KEY(negocio_id,empleado_id) REFERENCES xecador_empleados(negocio_id,id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS xecador_vacaciones_movimientos_empleado ON xecador_vacaciones_movimientos(negocio_id,empleado_id,anio);
CREATE TABLE IF NOT EXISTS xecador_cierres_personal (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 negocio_id uuid NOT NULL REFERENCES negocios(id) ON DELETE RESTRICT,
 clave uuid NOT NULL,
 semana date NOT NULL CHECK (extract(isodow FROM semana)=1),
 accion text NOT NULL CHECK (accion IN ('cerrada','reabierta')),
 base bigint,
 huella text NOT NULL CHECK (huella ~ '^[a-f0-9]{64}$'),
 resumen jsonb,
 motivo text NOT NULL CHECK (length(btrim(motivo)) BETWEEN 1 AND 500),
 creado_por uuid NOT NULL REFERENCES usuarios(id) ON DELETE RESTRICT,
 created_at timestamptz NOT NULL DEFAULT NOW(),
 UNIQUE(negocio_id,clave), UNIQUE(negocio_id,semana,id),
 FOREIGN KEY(negocio_id,semana,base) REFERENCES xecador_cierres_personal(negocio_id,semana,id) ON DELETE RESTRICT,
 CHECK ((accion='cerrada' AND resumen IS NOT NULL) OR (accion='reabierta' AND resumen IS NULL))
);
CREATE INDEX IF NOT EXISTS xecador_cierres_personal_semana ON xecador_cierres_personal(negocio_id,semana,id DESC);
CREATE OR REPLACE FUNCTION xecador_operacion_inmutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION '% conserva su historia: solo inserción',TG_TABLE_NAME; END $$;
DO $$ DECLARE tabla text; BEGIN
 FOREACH tabla IN ARRAY ARRAY['xecador_ausencias','xecador_ausencia_decisiones','xecador_vacaciones_movimientos','xecador_cierres_personal'] LOOP
  EXECUTE format('DROP TRIGGER IF EXISTS historial_inmutable ON %I',tabla);
  EXECUTE format('CREATE TRIGGER historial_inmutable BEFORE UPDATE OR DELETE OR TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION xecador_operacion_inmutable()',tabla);
 END LOOP;
END $$;
