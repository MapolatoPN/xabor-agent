CREATE TABLE IF NOT EXISTS xecador_vacaciones_politicas (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 negocio_id uuid NOT NULL, empleado_id uuid NOT NULL, clave uuid NOT NULL,
 firma text NOT NULL CHECK (firma ~ '^[a-f0-9]{64}$'), base bigint,
 activa boolean NOT NULL, desde date NOT NULL, antiguedad_desde date NOT NULL,
 primer_anio integer NOT NULL CHECK(primer_anio BETWEEN 2000 AND 2100),
 bisiesto text CHECK(bisiesto IN ('feb28','mar1')), trasladar boolean NOT NULL,
 reingreso_base bigint NOT NULL DEFAULT 0 CHECK(reingreso_base>=0),
 motivo text NOT NULL CHECK(length(btrim(motivo)) BETWEEN 1 AND 300),
 creado_por uuid NOT NULL REFERENCES usuarios(id) ON DELETE RESTRICT,
 created_at timestamptz NOT NULL DEFAULT NOW(),
 UNIQUE(negocio_id,clave),UNIQUE(negocio_id,empleado_id,id),
 FOREIGN KEY(negocio_id,empleado_id) REFERENCES xecador_empleados(negocio_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(negocio_id,empleado_id,base) REFERENCES xecador_vacaciones_politicas(negocio_id,empleado_id,id) ON DELETE RESTRICT
);
CREATE TABLE IF NOT EXISTS xecador_vacaciones_automaticas (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 negocio_id uuid NOT NULL,empleado_id uuid NOT NULL,politica_id bigint NOT NULL,
 tipo text NOT NULL CHECK(tipo IN ('aniversario','traspaso','adicional')),fecha date NOT NULL,
 anio_origen integer,anio_destino integer NOT NULL CHECK(anio_destino BETWEEN 2000 AND 2100),
 dias integer NOT NULL CHECK(dias BETWEEN 1 AND 366),
 abono uuid NOT NULL,cargo uuid,
 created_at timestamptz NOT NULL DEFAULT NOW(),
 FOREIGN KEY(negocio_id,empleado_id,politica_id) REFERENCES xecador_vacaciones_politicas(negocio_id,empleado_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(negocio_id,abono) REFERENCES xecador_vacaciones_movimientos(negocio_id,clave) ON DELETE RESTRICT,
 FOREIGN KEY(negocio_id,cargo) REFERENCES xecador_vacaciones_movimientos(negocio_id,clave) ON DELETE RESTRICT,
 CHECK((tipo IN ('aniversario','adicional') AND anio_origen IS NULL AND cargo IS NULL) OR
       (tipo='traspaso' AND anio_origen<anio_destino AND cargo IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS xecador_vacaciones_aniversario_unico ON xecador_vacaciones_automaticas(negocio_id,empleado_id,anio_destino) WHERE tipo='aniversario';
CREATE OR REPLACE FUNCTION xecador_vacaciones_auto_inmutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION '% es de solo inserción; no admite UPDATE, DELETE o TRUNCATE',TG_TABLE_NAME; END $$;
DROP TRIGGER IF EXISTS historial_inmutable ON xecador_vacaciones_politicas;
CREATE TRIGGER historial_inmutable BEFORE UPDATE OR DELETE OR TRUNCATE ON xecador_vacaciones_politicas FOR EACH STATEMENT EXECUTE FUNCTION xecador_vacaciones_auto_inmutable();
DROP TRIGGER IF EXISTS historial_inmutable ON xecador_vacaciones_automaticas;
CREATE TRIGGER historial_inmutable BEFORE UPDATE OR DELETE OR TRUNCATE ON xecador_vacaciones_automaticas FOR EACH STATEMENT EXECUTE FUNCTION xecador_vacaciones_auto_inmutable();
