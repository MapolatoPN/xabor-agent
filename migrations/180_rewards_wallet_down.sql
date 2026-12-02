-- Reversa de la 180. Solo a mano, con psql, y a propósito.
--
-- Se niega si ya hay pases en Google: borrar estas filas no borra los pases de
-- los teléfonos de la gente, y sin ellas el servidor ya no sabría cuáles
-- marcar como vencidos. Primero hay que vencerlos allá.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM rewards_wallet_pases) THEN
    RAISE EXCEPTION 'rewards_wallet_pases tiene pases emitidos: vencerlos en Google antes de quitar la 180';
  END IF;
END $$;

DROP TABLE IF EXISTS rewards_wallet_pases;
DROP TABLE IF EXISTS rewards_wallet_clases;
