-- Reversa de la 185. Solo a mano, con psql, y a propósito.
--
-- Se niega si ya se mandó algún aviso: quitar la tabla borraría el historial
-- de lo que se les mandó a los clientes. Primero se decide qué pasa con él.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM rewards_mensajes) THEN
    RAISE EXCEPTION 'rewards_mensajes tiene avisos enviados: decidir qué pasa con ese historial antes de quitar la 185';
  END IF;
END $$;

ALTER TABLE rewards_wallet_pases DROP COLUMN IF EXISTS cupon_avisado;
ALTER TABLE rewards_wallet_pases DROP COLUMN IF EXISTS mensaje_id;
DROP TABLE IF EXISTS rewards_mensajes;
