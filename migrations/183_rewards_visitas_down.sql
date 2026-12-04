-- Reversa de la 183. Solo a mano, con psql, y a propósito.
--
-- Se niega si algún negocio está en modo visitas o si ya hay movimientos de
-- visitas: quitar las columnas borraría los sellos y los premios de la gente.
-- Primero se regresa cada negocio a 'puntos' y se decide qué pasa con esos
-- sellos.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM rewards_config WHERE modo = 'visitas') THEN
    RAISE EXCEPTION 'hay negocios en modo visitas: regresarlos a puntos antes de quitar la 183';
  END IF;
  IF EXISTS (SELECT 1 FROM rewards_movements WHERE tipo IN ('visita', 'premio', 'visita_ajuste', 'visita_reverso')) THEN
    RAISE EXCEPTION 'rewards_movements tiene movimientos de visitas: decidir qué pasa con ellos antes de quitar la 183';
  END IF;
END $$;

DROP INDEX IF EXISTS idx_rewards_movements_visitas_no_dup;
ALTER TABLE rewards_movements DROP CONSTRAINT IF EXISTS rewards_movements_tipo_check;
ALTER TABLE rewards_movements ADD CONSTRAINT rewards_movements_tipo_check CHECK (tipo IN (
  'acumulacion', 'canje', 'ajuste_positivo', 'ajuste_negativo', 'expiracion', 'reverso'));

ALTER TABLE rewards_accounts DROP CONSTRAINT IF EXISTS rewards_accounts_visitas_no_negativas;
ALTER TABLE rewards_accounts DROP COLUMN IF EXISTS premios_canjeados_total;
ALTER TABLE rewards_accounts DROP COLUMN IF EXISTS visitas_total;
ALTER TABLE rewards_accounts DROP COLUMN IF EXISTS visitas_balance;

ALTER TABLE rewards_config DROP CONSTRAINT IF EXISTS rewards_config_visitas_validas;
ALTER TABLE rewards_config DROP CONSTRAINT IF EXISTS rewards_config_modo_valido;
ALTER TABLE rewards_config DROP COLUMN IF EXISTS puntos_canje_hasta;
ALTER TABLE rewards_config DROP COLUMN IF EXISTS visitas_compra_minima;
ALTER TABLE rewards_config DROP COLUMN IF EXISTS visitas_premio;
ALTER TABLE rewards_config DROP COLUMN IF EXISTS visitas_meta;
ALTER TABLE rewards_config DROP COLUMN IF EXISTS modo;
