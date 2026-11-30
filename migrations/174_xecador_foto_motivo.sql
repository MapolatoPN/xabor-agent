-- 174: por qué una checada quedó «sin foto» (Fase 1 del rediseño de Personal,
-- 30-nov-2026).
--
-- Antes la tablet tragaba el error de la cámara y el servidor guardaba
-- foto = 'no_disponible' sin decir por qué: no había forma de distinguir una
-- tablet sin permiso de cámara de una que tocó el botón antes de que la cámara
-- encendiera. Desde ahora la tablet manda el motivo y aquí se guarda.
--
-- Aditiva: una columna NULL sin DEFAULT. No reescribe filas ni dispara el
-- trigger que hace inmutables las checadas (es DDL, no UPDATE): las checadas
-- que ya existen se quedan como estaban, con motivo NULL («sin dato»).
--
-- Motivos (la tablet clasifica el error del navegador; el servidor solo
-- acepta estos):
--   permiso_denegado  el navegador no tiene permiso de usar la cámara
--   sin_camara        el navegador no encontró cámara
--   camara_ocupada    otra aplicación tiene la cámara
--   camara_no_lista   la cámara no dio imagen a tiempo
--   error_camara      cualquier otro error de la cámara
--   sin_soporte       el navegador no ofrece la cámara (página sin https, navegador viejo)
--   foto_invalida     llegó una foto que no era JPEG/WebP válido (lo decide el servidor)

ALTER TABLE xecador_checadas ADD COLUMN IF NOT EXISTS foto_motivo text NULL;

ALTER TABLE xecador_checadas
  DROP CONSTRAINT IF EXISTS xecador_checadas_foto_motivo_check,
  ADD CONSTRAINT xecador_checadas_foto_motivo_check CHECK (
    foto_motivo IS NULL OR (foto = 'no_disponible' AND foto_motivo IN (
      'permiso_denegado', 'sin_camara', 'camara_ocupada', 'camara_no_lista', 'error_camara', 'sin_soporte', 'foto_invalida')));
