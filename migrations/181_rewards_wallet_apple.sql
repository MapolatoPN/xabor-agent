-- 181: la tarjeta de Rewards en Apple Wallet (Fase 3 de la tarjeta digital,
-- 2-dic-2026).
--
-- A diferencia de Google, Apple no guarda el pase de su lado: el pase es un
-- archivo firmado (.pkpass) que vive en el iPhone. Para ponerlo al día, el
-- iPhone se registra con el servidor (servicio web de Apple Wallet) y el
-- servidor le avisa por APNs cuando algo cambió; entonces el iPhone pide el
-- pase nuevo.
--
--   rewards_wallet_pases (de la 180) gana dos columnas para Apple:
--     token_apple      la llave con la que el iPhone se presenta para ESE
--                      pase («Authorization: ApplePass <token>»). Va dentro
--                      del pase; no sirve para ningún otro.
--     cambiado_at      cuándo cambió por última vez lo que enseña el pase
--                      (saldo, nombre, nivel, aspecto o anulado). Es la
--                      «última modificación» que el iPhone pregunta.
--     aviso_pendiente  hubo un cambio y algún aviso por APNs falló: la
--                      siguiente vuelta lo reintenta.
--   rewards_wallet_apple_dispositivos  cada iPhone (o reloj) registrado y su
--                                      token de APNs.
--   rewards_wallet_apple_registros     qué pase tiene cada dispositivo.
--
-- Los pases de Apple usan la MISMA tabla que los de Google, con
-- proveedor = 'apple' (la 180 ya lo admite). Los puntos NO viven aquí.
--
-- Aditiva: columnas nuevas que nacen vacías y dos tablas nuevas. Todo queda
-- apagado hasta que exista APPLE_WALLET_CREDENCIALES en el servidor Y el
-- negocio tenga en `configuracion` la clave rewards_wallet_apple_v1 = 'true'.

ALTER TABLE rewards_wallet_pases ADD COLUMN IF NOT EXISTS token_apple text;
ALTER TABLE rewards_wallet_pases ADD COLUMN IF NOT EXISTS cambiado_at timestamptz;
ALTER TABLE rewards_wallet_pases ADD COLUMN IF NOT EXISTS aviso_pendiente boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS rewards_wallet_apple_dispositivos (
 dispositivo text PRIMARY KEY,
 push_token text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT NOW(),
 actualizado_at timestamptz NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS rewards_wallet_apple_registros (
 dispositivo text NOT NULL REFERENCES rewards_wallet_apple_dispositivos(dispositivo) ON DELETE CASCADE,
 pase_id bigint NOT NULL REFERENCES rewards_wallet_pases(id) ON DELETE CASCADE,
 created_at timestamptz NOT NULL DEFAULT NOW(),
 PRIMARY KEY (dispositivo, pase_id)
);

CREATE INDEX IF NOT EXISTS rewards_wallet_apple_registros_pase ON rewards_wallet_apple_registros (pase_id);
