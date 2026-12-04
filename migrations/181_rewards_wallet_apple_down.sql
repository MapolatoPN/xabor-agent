-- Reversa de la 181. Solo a mano, con psql, y a propósito.
--
-- Se niega si ya hay pases de Apple: sin estas filas el servidor ya no sabría
-- a qué iPhones avisar ni podría anular los pases de tarjetas reemitidas, y
-- los pases de la gente se quedarían con su último saldo para siempre.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM rewards_wallet_pases WHERE proveedor = 'apple') THEN
    RAISE EXCEPTION 'rewards_wallet_pases tiene pases de Apple: anularlos antes de quitar la 181';
  END IF;
END $$;

DROP TABLE IF EXISTS rewards_wallet_apple_registros;
DROP TABLE IF EXISTS rewards_wallet_apple_dispositivos;
ALTER TABLE rewards_wallet_pases DROP COLUMN IF EXISTS aviso_pendiente;
ALTER TABLE rewards_wallet_pases DROP COLUMN IF EXISTS cambiado_at;
ALTER TABLE rewards_wallet_pases DROP COLUMN IF EXISTS token_apple;
