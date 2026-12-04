-- 185: Mensajes a la tarjeta (4-dic-2026).
--
-- Mario (4-dic): «también podemos enviarles SMS pop up». El administrador
-- escribe un aviso corto en Rewards › Mensajes y le llega a quien tiene la
-- tarjeta en Apple Wallet o Google Wallet, como notificación del teléfono.
--
--   rewards_mensajes   un renglón por aviso enviado: el texto, el día (de
--                      Matamoros) y quién lo mandó. El índice único
--                      (negocio_id, dia) es el tope de UN aviso por día por
--                      negocio: dos envíos a la vez no pasan los dos.
--                      google_* cuenta cómo le fue con Google.
--
--   rewards_wallet_pases.mensaje_id
--                      el último aviso que ya se le mandó a ese pase de
--                      Google (addMessage). Apple no lo necesita: el aviso va
--                      dentro del pase y el iPhone avisa cuando cambia.
--   rewards_wallet_pases.cupon_avisado
--                      Google: ya se le avisó que su cupón de visitas está
--                      listo (se vuelve a false al usarlo).
--
-- Aditiva: una tabla nueva que nace vacía y dos columnas con valor de fábrica.
-- Nada se manda sin la bandera rewards_mensajes_v1 encendida en el negocio.
-- La 184 la tiene apartada otra rama (alta con teléfono verificado).

CREATE TABLE IF NOT EXISTS rewards_mensajes (
 id bigserial PRIMARY KEY,
 negocio_id uuid NOT NULL REFERENCES negocios(id) ON DELETE CASCADE,
 texto text NOT NULL CHECK (char_length(texto) BETWEEN 5 AND 150),
 dia date NOT NULL,
 enviado_por text,
 created_at timestamptz NOT NULL DEFAULT NOW(),
 google_avisados integer NOT NULL DEFAULT 0,
 google_sin_aviso integer NOT NULL DEFAULT 0,
 google_errores integer NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS rewards_mensajes_uno_por_dia ON rewards_mensajes (negocio_id, dia);
CREATE INDEX IF NOT EXISTS rewards_mensajes_recientes ON rewards_mensajes (negocio_id, id DESC);

ALTER TABLE rewards_wallet_pases ADD COLUMN IF NOT EXISTS mensaje_id bigint;
ALTER TABLE rewards_wallet_pases ADD COLUMN IF NOT EXISTS cupon_avisado boolean NOT NULL DEFAULT false;
