-- 176 · Permisos por persona (30-nov-2026, Fase 1 de usuarios y permisos).
--
-- Hasta aquí la membresía de un usuario en un negocio tenía solo un rol:
-- 'admin' (todo), 'staff' (el operador: pedidos, POS y mesas) o 'mesero'
-- (Mesas con su PIN). Ahora el staff tiene además un PERFIL (plantilla:
-- 'cajera' o 'encargado') y casillas que le agregan o le quitan permisos
-- sueltos. El catálogo de permisos y qué ruta abre cada uno viven en el
-- código (src/services/permisos.js): aquí solo se guarda la decisión.
--
-- Aditiva: tres columnas nuevas con valores que no cambian nada. Sin perfil
-- (NULL) el staff es «cajera» sin casillas, que es el operador de siempre.
-- No toca roles, usuarios, contraseñas ni PINs. La reversa es
-- 176_permisos_por_persona_down.sql.

ALTER TABLE usuario_negocios ADD COLUMN IF NOT EXISTS perfil TEXT;
ALTER TABLE usuario_negocios ADD COLUMN IF NOT EXISTS permisos_agregados TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE usuario_negocios ADD COLUMN IF NOT EXISTS permisos_quitados TEXT[] NOT NULL DEFAULT '{}';

ALTER TABLE usuario_negocios DROP CONSTRAINT IF EXISTS usuario_negocios_perfil_check;
ALTER TABLE usuario_negocios ADD CONSTRAINT usuario_negocios_perfil_check
  CHECK (perfil IS NULL OR perfil IN ('cajera', 'encargado'));

COMMENT ON COLUMN usuario_negocios.perfil IS
  'Plantilla de permisos del staff (176): cajera | encargado. NULL = cajera (el operador de antes). Admin y mesero la ignoran.';
COMMENT ON COLUMN usuario_negocios.permisos_agregados IS
  'Permisos que el administrador le agregó a esta persona además de su perfil (176). Claves de src/services/permisos.js.';
COMMENT ON COLUMN usuario_negocios.permisos_quitados IS
  'Permisos de su perfil que el administrador le quitó a esta persona (176).';
