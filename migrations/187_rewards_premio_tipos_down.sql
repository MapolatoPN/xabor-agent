-- Reversa de la 187. Solo a mano, con psql, y a propósito.
--
-- Se niega si algún negocio ya usa un premio que no es en pesos o le puso
-- nombre a su cupón: quitar las columnas cambiaría en silencio lo que esos
-- clientes ven en su tarjeta y lo que la caja les descuenta. Primero se
-- regresa ese negocio a «Descuento en pesos» y sin nombre (Rewards › Config).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM rewards_config
              WHERE visitas_premio_tipo <> 'pesos' OR visitas_premio_nombre IS NOT NULL) THEN
    RAISE EXCEPTION 'Hay negocios con un premio que no es en pesos o con nombre propio: regrésalos a «Descuento en pesos» antes de quitar la 187';
  END IF;
END $$;

ALTER TABLE rewards_config DROP CONSTRAINT IF EXISTS rewards_config_premio_valido;
ALTER TABLE rewards_config DROP COLUMN IF EXISTS visitas_premio_nombre;
ALTER TABLE rewards_config DROP COLUMN IF EXISTS visitas_premio_producto;
ALTER TABLE rewards_config DROP COLUMN IF EXISTS visitas_premio_tope;
ALTER TABLE rewards_config DROP COLUMN IF EXISTS visitas_premio_porcentaje;
ALTER TABLE rewards_config DROP COLUMN IF EXISTS visitas_premio_tipo;
