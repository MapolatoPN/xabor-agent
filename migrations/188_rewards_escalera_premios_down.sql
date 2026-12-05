-- Reversa de la 188. Solo a mano, con psql, y a propósito.
--
-- Se niega si algún negocio tiene escalones o varios platillos en su premio
-- final, o si ya existe un cupón de escalón: quitar las columnas o la tabla
-- borraría en silencio premios que esos clientes ven en su tarjeta o que ya
-- ganaron. Primero se quitan los escalones y los platillos extra en Rewards ›
-- Config, y los cupones se cobran o se revocan.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM rewards_config
              WHERE visitas_escalones IS NOT NULL OR visitas_premio_productos IS NOT NULL) THEN
    RAISE EXCEPTION 'Hay negocios con escalones o con varios platillos en el premio: quítalos antes de quitar la 188';
  END IF;
  IF EXISTS (SELECT 1 FROM rewards_cupones) THEN
    RAISE EXCEPTION 'Hay cupones de escalón guardados: no se quita la 188';
  END IF;
END $$;

DROP TABLE IF EXISTS rewards_cupones;
ALTER TABLE rewards_config DROP CONSTRAINT IF EXISTS rewards_config_escalera_valida;
ALTER TABLE rewards_config DROP COLUMN IF EXISTS visitas_premio_productos;
ALTER TABLE rewards_config DROP COLUMN IF EXISTS visitas_escalones;
