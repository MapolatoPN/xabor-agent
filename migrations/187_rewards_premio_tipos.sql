-- 187: el premio de la tarjeta de visitas, a la medida de cada negocio (5-dic-2026).
--
-- Mario (4-dic): «deberíamos de ser capaces de editar los premios como
-- queramos». Plan aprobado el 5-dic («Sí, ármalo así»): además del descuento
-- en pesos de siempre, un porcentaje con tope o un producto del menú gratis,
-- y un nombre propio para el cupón, que es lo que ve el cliente en su tarjeta.
-- La escalera de varios premios queda para después.
--
--   rewards_config gana:
--     visitas_premio_tipo        'pesos' (como hasta hoy), 'porcentaje' o 'producto'.
--     visitas_premio_porcentaje  de 1 a 100; obligatorio con 'porcentaje'.
--     visitas_premio_tope        lo más que descuenta el porcentaje, en pesos;
--                                obligatorio con 'porcentaje'.
--     visitas_premio_producto    el nombre del producto del menú que sale gratis;
--                                obligatorio con 'producto'. Va por nombre: con
--                                un programa compartido (186) cada sucursal tiene
--                                su menú y se empareja por nombre en su venta.
--     visitas_premio_nombre      el nombre del cupón en la tarjeta (opcional; sin
--                                él se arma solo: «$100 de descuento», «15% de
--                                descuento», «Café americano gratis»).
--   `visitas_premio` (183) sigue siendo el monto del tipo 'pesos' y se conserva
--   aunque el negocio cambie de tipo.
--
-- Aditiva: columnas que nacen en 'pesos' y vacías, así que ningún negocio
-- cambia, ni su tarjeta, ni sus pases, ni sus mensajes, hasta que su
-- administrador elija otro tipo o le ponga nombre al cupón.

ALTER TABLE rewards_config ADD COLUMN IF NOT EXISTS visitas_premio_tipo text NOT NULL DEFAULT 'pesos';
ALTER TABLE rewards_config ADD COLUMN IF NOT EXISTS visitas_premio_porcentaje numeric(5,2);
ALTER TABLE rewards_config ADD COLUMN IF NOT EXISTS visitas_premio_tope numeric(10,2);
ALTER TABLE rewards_config ADD COLUMN IF NOT EXISTS visitas_premio_producto text;
ALTER TABLE rewards_config ADD COLUMN IF NOT EXISTS visitas_premio_nombre text;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rewards_config_premio_valido') THEN
    ALTER TABLE rewards_config ADD CONSTRAINT rewards_config_premio_valido CHECK (
      visitas_premio_tipo IN ('pesos', 'porcentaje', 'producto')
      AND (visitas_premio_porcentaje IS NULL OR visitas_premio_porcentaje BETWEEN 1 AND 100)
      AND (visitas_premio_tope IS NULL OR (visitas_premio_tope > 0 AND visitas_premio_tope <= 100000))
      AND (visitas_premio_producto IS NULL OR char_length(btrim(visitas_premio_producto)) BETWEEN 1 AND 150)
      AND (visitas_premio_nombre IS NULL OR char_length(btrim(visitas_premio_nombre)) BETWEEN 1 AND 40)
      AND (visitas_premio_tipo <> 'porcentaje'
           OR (visitas_premio_porcentaje IS NOT NULL AND visitas_premio_tope IS NOT NULL))
      AND (visitas_premio_tipo <> 'producto' OR visitas_premio_producto IS NOT NULL));
  END IF;
END $$;
