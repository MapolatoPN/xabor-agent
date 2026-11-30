-- 169 · Asistente del restaurante, Mejora 4 (29-nov-2026, plan aprobado por
-- el dueño): ver qué revisó.
--
-- Cada corrida de la mañana guarda, aparte de sus hallazgos, la lista de las
-- revisiones que hizo: cuál encontró algo, cuál salió sin novedad, cuál no
-- se pudo hacer por falta de datos (y por qué) y cuál no tocaba ese día. Con
-- eso la pestaña Asistente de Reportes enseña «Revisé 12 cosas · 3 avisos» y
-- la lista completa.
--
-- Aditiva: una columna NULL en las corridas (NULL = corrida de antes, sin
-- lista). No toca ventas, cortes, facturas ni hallazgos. El código anterior
-- no la lee. La reversa es 169_asistente_revisiones_down.sql.

ALTER TABLE asistente_restaurante_corridas ADD COLUMN IF NOT EXISTS revisiones jsonb;
DO $$ BEGIN
  ALTER TABLE asistente_restaurante_corridas ADD CONSTRAINT asistente_restaurante_corridas_revisiones
    CHECK (revisiones IS NULL OR (jsonb_typeof(revisiones) = 'array' AND jsonb_array_length(revisiones) <= 40));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
