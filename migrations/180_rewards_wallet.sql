-- 180: la tarjeta de Rewards en Google Wallet (Fase 2 de la tarjeta digital,
-- 2-dic-2026).
--
-- Google guarda dos cosas por su lado: una «clase» por negocio (nombre, logo y
-- color de la tarjeta) y un «objeto» por tarjeta (nombre de pila, puntos y el
-- QR). Estas tablas recuerdan qué se le mandó, para mandar solo lo que cambió:
--
--   rewards_wallet_clases  la clase de cada negocio y la huella de lo último
--                          que se le envió (si el negocio cambia su nombre,
--                          su logo o su color, la huella cambia y se actualiza).
--   rewards_wallet_pases   el objeto de cada tarjeta, con los puntos, el
--                          estado y la huella de lo que tiene en Google. El
--                          trabajo periódico compara contra el saldo, el
--                          nombre y el nivel reales y manda solo si cambió;
--                          una tarjeta reemitida se marca EXPIRED allá.
--
-- Los puntos NO viven aquí: siguen en rewards_accounts. `puntos_enviados` es
-- solo lo último que vio Google.
--
-- `proveedor` admite 'apple' desde ya para que la Fase 3 no tenga que tocar
-- estas restricciones; hoy solo se escribe 'google'.
--
-- Aditiva: dos tablas nuevas que nacen vacías. Todo queda apagado hasta que
-- existan las credenciales de Google en el servidor Y el negocio tenga en
-- `configuracion` la clave rewards_wallet_google_v1 = 'true'.

CREATE TABLE IF NOT EXISTS rewards_wallet_clases (
 negocio_id uuid NOT NULL REFERENCES negocios(id) ON DELETE CASCADE,
 proveedor text NOT NULL CHECK (proveedor IN ('google','apple')),
 clase_id text NOT NULL,
 huella text NOT NULL,
 actualizada_at timestamptz NOT NULL DEFAULT NOW(),
 PRIMARY KEY (negocio_id, proveedor)
);

CREATE TABLE IF NOT EXISTS rewards_wallet_pases (
 id bigserial PRIMARY KEY,
 tarjeta_id bigint NOT NULL REFERENCES rewards_tarjetas(id) ON DELETE CASCADE,
 proveedor text NOT NULL CHECK (proveedor IN ('google','apple')),
 objeto_id text NOT NULL UNIQUE,
 puntos_enviados integer,
 estado_enviado text CHECK (estado_enviado IN ('ACTIVE','EXPIRED')),
 huella text,
 created_at timestamptz NOT NULL DEFAULT NOW(),
 sincronizado_at timestamptz,
 intentos_fallidos integer NOT NULL DEFAULT 0,
 ultimo_error text,
 UNIQUE (tarjeta_id, proveedor)
);
