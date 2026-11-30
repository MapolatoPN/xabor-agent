-- 172 · Asistente del restaurante, Fase 5 (30-nov-2026, plan aprobado por el
-- dueño): «Pregúntale al asistente».
--
-- Dos cosas, las dos aditivas:
--   · gasto_ia   — la regla del propósito acepta 'pregunta': cada llamada a la
--                  IA para entender o redactar una pregunta cuenta en el tope
--                  mensual de la sucursal, igual que los avisos.
--   · preguntas  — cada pregunta hecha en la pestaña Asistente de Reportes:
--                  quién, cuándo, el texto (máximo 200 letras), si fue una
--                  sugerida o escrita, qué consulta de la lista cerrada se usó
--                  y con qué parámetros, cómo terminó y cuánto costó. Sirve
--                  para el límite diario por sucursal y para ver qué se
--                  pregunta. Nunca guarda la respuesta ni cifras de venta.
--
-- No toca ventas, cortes, facturas ni lo que ya había del asistente. El código
-- anterior no lee nada de esto. La reversa es 172_asistente_preguntas_down.sql.

ALTER TABLE asistente_restaurante_gasto_ia DROP CONSTRAINT IF EXISTS asistente_restaurante_gasto_ia_proposito;
ALTER TABLE asistente_restaurante_gasto_ia ADD CONSTRAINT asistente_restaurante_gasto_ia_proposito
  CHECK (proposito IN ('avisos', 'resumen_diario', 'resumen_semanal', 'pregunta'));

CREATE TABLE IF NOT EXISTS asistente_restaurante_preguntas (
  id           bigserial PRIMARY KEY,
  negocio_id   uuid NOT NULL REFERENCES negocios(id) ON DELETE CASCADE,
  usuario_id   uuid REFERENCES usuarios(id) ON DELETE SET NULL,
  pregunta     text NOT NULL,
  -- 'sugerida' = una de las preguntas que ofrece la caja; 'escrita' = la suya.
  origen       text NOT NULL,
  -- La clave de la consulta (lista cerrada en preguntas.js); NULL si no hubo.
  consulta     text,
  parametros   jsonb,
  -- 'ok' contestada · 'sin_datos' sin ventas en ese periodo · 'no_se_puede'
  -- fuera de lo que sabe Xabor · 'tope' la IA llegó a su tope · 'error'.
  resultado    text NOT NULL,
  -- ¿Las frases las redactó la IA? (false = el texto de Xabor).
  con_ia       boolean NOT NULL DEFAULT false,
  costo_usd    numeric(10, 5) NOT NULL DEFAULT 0,
  creada_en    timestamptz NOT NULL DEFAULT now()
);
DO $$ BEGIN
  ALTER TABLE asistente_restaurante_preguntas ADD CONSTRAINT asistente_restaurante_preguntas_texto
    CHECK (char_length(pregunta) BETWEEN 1 AND 200);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE asistente_restaurante_preguntas ADD CONSTRAINT asistente_restaurante_preguntas_origen
    CHECK (origen IN ('sugerida', 'escrita'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE asistente_restaurante_preguntas ADD CONSTRAINT asistente_restaurante_preguntas_consulta
    CHECK (consulta IS NULL OR consulta ~ '^[a-z_]{1,40}$');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE asistente_restaurante_preguntas ADD CONSTRAINT asistente_restaurante_preguntas_parametros
    CHECK (parametros IS NULL OR (jsonb_typeof(parametros) = 'object' AND pg_column_size(parametros) <= 2000));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE asistente_restaurante_preguntas ADD CONSTRAINT asistente_restaurante_preguntas_resultado
    CHECK (resultado IN ('ok', 'sin_datos', 'no_se_puede', 'tope', 'error'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE asistente_restaurante_preguntas ADD CONSTRAINT asistente_restaurante_preguntas_costo
    CHECK (costo_usd >= 0);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
-- «¿Cuántas lleva hoy esta sucursal?»
CREATE INDEX IF NOT EXISTS asistente_restaurante_preguntas_dia
  ON asistente_restaurante_preguntas (negocio_id, creada_en);
