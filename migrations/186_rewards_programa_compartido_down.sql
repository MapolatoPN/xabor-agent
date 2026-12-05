-- Reversa de la 186. Solo a mano, con psql, y a propósito.
--
-- Se niega si alguna sucursal sigue unida a otra: primero se separa desde
-- Superadmin (eso deja a cada sucursal con su programa propio). También se
-- niega si algún movimiento ya pasó en una sucursal distinta de su programa:
-- quitar la columna borraría en qué sucursal se sumó cada visita.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM rewards_programa_sucursales) THEN
    RAISE EXCEPTION 'Hay sucursales unidas a otro programa: sepáralas desde Superadmin antes de quitar la 186';
  END IF;
  IF EXISTS (SELECT 1 FROM rewards_movements WHERE sucursal_id IS NOT NULL AND sucursal_id <> tenant_id) THEN
    RAISE EXCEPTION 'Hay movimientos de otra sucursal en un programa compartido: decidir qué pasa con ese dato antes de quitar la 186';
  END IF;
END $$;

DROP INDEX IF EXISTS idx_rewards_movements_sucursal;
ALTER TABLE rewards_movements DROP COLUMN IF EXISTS sucursal_id;
DROP TRIGGER IF EXISTS rewards_programa_sin_cadenas ON rewards_programa_sucursales;
DROP FUNCTION IF EXISTS rewards_programa_sin_cadenas();
DROP TABLE IF EXISTS rewards_programa_sucursales;
