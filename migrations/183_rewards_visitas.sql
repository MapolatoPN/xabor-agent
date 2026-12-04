-- 183: lealtad por VISITA, una tarjeta de sellos (4-dic-2026).
--
-- Mario esperaba que el programa fuera «por visita», no por puntos, y aprobó
-- estas reglas (4-dic):
--   · 10 visitas dan un premio de $100 de descuento;
--   · una visita es una compra de al menos $100, máximo una por día;
--   · los puntos que ya existen se pueden canjear hasta una fecha y las
--     compras nuevas suman visitas;
--   · el modo se elige por negocio.
--
--   rewards_config gana:
--     modo                   'puntos' (como hasta hoy) o 'visitas'.
--     visitas_meta           cuántas visitas hacen un premio (de 2 a 50).
--     visitas_premio         de cuánto es el premio, en pesos.
--     visitas_compra_minima  lo mínimo que hay que pagar para que cuente.
--     puntos_canje_hasta     en modo visitas, el último día en que los puntos
--                            de antes se pueden canjear (NULL = sin límite).
--   rewards_accounts gana:
--     visitas_balance          los sellos que tiene hoy la tarjeta.
--     visitas_total            todas las visitas que ha sumado (histórico).
--     premios_canjeados_total  cuántos premios ha cobrado.
--   rewards_movements admite cuatro tipos nuevos: 'visita' (+1 por compra),
--   'premio' (-meta al cobrarlo), 'visita_ajuste' (a mano, el administrador)
--   y 'visita_reverso' (al cancelar la venta). En esos renglones, `puntos` y
--   los balances cuentan VISITAS, no puntos. Un folio da una sola visita y un
--   solo premio (índice único parcial, igual que acumulación y canje).
--
-- Aditiva: columnas que nacen con su valor de fábrica y el modo en 'puntos',
-- así que ningún negocio cambia hasta que su administrador elija «visitas».

ALTER TABLE rewards_config ADD COLUMN IF NOT EXISTS modo text NOT NULL DEFAULT 'puntos';
ALTER TABLE rewards_config ADD COLUMN IF NOT EXISTS visitas_meta integer NOT NULL DEFAULT 10;
ALTER TABLE rewards_config ADD COLUMN IF NOT EXISTS visitas_premio numeric(10,2) NOT NULL DEFAULT 100;
ALTER TABLE rewards_config ADD COLUMN IF NOT EXISTS visitas_compra_minima numeric(10,2) NOT NULL DEFAULT 100;
ALTER TABLE rewards_config ADD COLUMN IF NOT EXISTS puntos_canje_hasta date;

ALTER TABLE rewards_accounts ADD COLUMN IF NOT EXISTS visitas_balance integer NOT NULL DEFAULT 0;
ALTER TABLE rewards_accounts ADD COLUMN IF NOT EXISTS visitas_total integer NOT NULL DEFAULT 0;
ALTER TABLE rewards_accounts ADD COLUMN IF NOT EXISTS premios_canjeados_total integer NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rewards_config_modo_valido') THEN
    ALTER TABLE rewards_config ADD CONSTRAINT rewards_config_modo_valido
      CHECK (modo IN ('puntos', 'visitas'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rewards_config_visitas_validas') THEN
    ALTER TABLE rewards_config ADD CONSTRAINT rewards_config_visitas_validas
      CHECK (visitas_meta BETWEEN 2 AND 50
             AND visitas_premio > 0 AND visitas_premio <= 100000
             AND visitas_compra_minima >= 0 AND visitas_compra_minima <= 100000);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rewards_accounts_visitas_no_negativas') THEN
    ALTER TABLE rewards_accounts ADD CONSTRAINT rewards_accounts_visitas_no_negativas
      CHECK (visitas_balance >= 0 AND visitas_total >= 0 AND premios_canjeados_total >= 0);
  END IF;
END $$;

-- La lista de tipos vive en una sola CHECK. Se reemplaza entera (con los
-- seis de siempre más los cuatro de visitas), en la misma transacción.
ALTER TABLE rewards_movements DROP CONSTRAINT IF EXISTS rewards_movements_tipo_check;
ALTER TABLE rewards_movements ADD CONSTRAINT rewards_movements_tipo_check CHECK (tipo IN (
  'acumulacion', 'canje', 'ajuste_positivo', 'ajuste_negativo', 'expiracion', 'reverso',
  'visita', 'premio', 'visita_ajuste', 'visita_reverso'));

CREATE UNIQUE INDEX IF NOT EXISTS idx_rewards_movements_visitas_no_dup
  ON rewards_movements (tenant_id, folio_venta, tipo)
  WHERE tipo IN ('visita', 'premio');
