-- 179: tarjeta de Rewards con QR (Fase 1 de la tarjeta digital, 1-dic-2026).
--
-- Una tarjeta es un código al azar que identifica a una persona inscrita en
-- Rewards de UN negocio. El QR de la tarjeta lleva solo ese código, nunca el
-- teléfono: quien fotografíe la tarjeta no se lleva el número, y una tarjeta
-- se puede dar de baja y volver a emitir sin tocar los puntos.
--
-- La tarjeta NO guarda puntos. El saldo sigue viviendo en rewards_accounts;
-- la tarjeta solo dice de quién es. Por eso va por persona (teléfono de 10
-- dígitos), no por cuenta: si la misma persona tiene dos cuentas con su
-- número en formatos distintos, la caja resuelve la cuenta igual que hoy.
--
-- Formato del código: «XR» + 10 caracteres del alfabeto Crockford base32
-- (sin I, L, O ni U). Solo letras mayúsculas y dígitos, para que un lector
-- USB lo escriba igual con cualquier distribución de teclado.
--
-- Aditiva: una tabla nueva que nace vacía. La función queda apagada hasta
-- que el negocio tenga en `configuracion` la clave rewards_tarjeta_qr_v1 =
-- 'true'.

CREATE TABLE IF NOT EXISTS rewards_tarjetas (
 id bigserial PRIMARY KEY,
 negocio_id uuid NOT NULL REFERENCES negocios(id) ON DELETE CASCADE,
 telefono varchar(10) NOT NULL CHECK (telefono ~ '^[0-9]{10}$'),
 codigo varchar(12) NOT NULL UNIQUE CHECK (codigo ~ '^XR[0-9A-HJKMNP-TV-Z]{10}$'),
 origen text NOT NULL CHECK (origen IN ('tienda','panel')),
 creada_por text,
 created_at timestamptz NOT NULL DEFAULT NOW(),
 revocada_at timestamptz,
 revocada_por text,
 CHECK ((revocada_at IS NULL) = (revocada_por IS NULL))
);

-- Una sola tarjeta vigente por persona y negocio. Las dadas de baja se
-- conservan: dicen cuándo y quién la reemitió.
CREATE UNIQUE INDEX IF NOT EXISTS rewards_tarjetas_vigente
 ON rewards_tarjetas(negocio_id, telefono) WHERE revocada_at IS NULL;
