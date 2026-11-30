-- Reversa de la 176 · Permisos por persona. Solo a mano, con psql, y a
-- propósito: borra los perfiles y casillas que el administrador haya decidido.
-- Antes de correrla, regresar el código a uno que no lea estas columnas (la
-- consulta de membresía las lee de forma tolerante, pero la pantalla de
-- Usuarios y la ruta de permisos sí las escriben).

ALTER TABLE usuario_negocios DROP CONSTRAINT IF EXISTS usuario_negocios_perfil_check;
ALTER TABLE usuario_negocios DROP COLUMN IF EXISTS permisos_quitados;
ALTER TABLE usuario_negocios DROP COLUMN IF EXISTS permisos_agregados;
ALTER TABLE usuario_negocios DROP COLUMN IF EXISTS perfil;
