-- 188: escalera de premios en la tarjeta de visitas (5-dic-2026).
--
-- Mario (5-dic), al configurar su cupón: «no había manera de combinar, por
-- ejemplo, a la quinta visita recibe X, a la décima recibe Y», y un cupón
-- solo podía ser un platillo. Propuesta aprobada el mismo día («Sí, ármala
-- así»). Ver docs/rewards-escalera-premios.md.
--
--   rewards_config gana:
--     visitas_escalones         los premios ANTES del final: de 1 a 3, en un
--                               arreglo ordenado por visitas. NULL = sin
--                               escalones (así nacen todos y así se quedan
--                               hasta que su administrador ponga uno).
--     visitas_premio_productos  los platillos del premio final cuando son 2 a
--                               5. Con uno solo se sigue usando
--                               visitas_premio_producto (187), que además
--                               guarda el primero de la lista.
--
--   rewards_cupones: los cupones ganados en un escalón. El premio final se
--   sigue sacando del saldo de visitas, como desde la 183. Cada fila guarda
--   la foto de su premio (no cambia si después se edita la escalera), qué
--   venta y qué movimiento la ganaron, y si se cobró o se revocó.
--
-- Aditiva: dos columnas que nacen NULL y una tabla vacía. Ningún negocio
-- cambia (ni su tarjeta, ni sus pases, ni sus mensajes) hasta que su
-- administrador ponga un escalón o un segundo platillo.

ALTER TABLE rewards_config ADD COLUMN IF NOT EXISTS visitas_escalones jsonb;
ALTER TABLE rewards_config ADD COLUMN IF NOT EXISTS visitas_premio_productos jsonb;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rewards_config_escalera_valida') THEN
    ALTER TABLE rewards_config ADD CONSTRAINT rewards_config_escalera_valida CHECK (
      (visitas_escalones IS NULL
        OR (jsonb_typeof(visitas_escalones) = 'array' AND jsonb_array_length(visitas_escalones) BETWEEN 1 AND 3))
      AND (visitas_premio_productos IS NULL
        OR (jsonb_typeof(visitas_premio_productos) = 'array' AND jsonb_array_length(visitas_premio_productos) BETWEEN 2 AND 5)));
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS rewards_cupones (
  id                      bigserial PRIMARY KEY,
  tenant_id               text NOT NULL,
  account_id              integer NOT NULL REFERENCES rewards_accounts(id) ON DELETE CASCADE,
  escalon                 smallint NOT NULL CHECK (escalon BETWEEN 1 AND 3),
  visitas                 smallint NOT NULL CHECK (visitas BETWEEN 1 AND 49),
  premio                  jsonb NOT NULL CHECK (jsonb_typeof(premio) = 'object'),
  ganado_at               timestamptz NOT NULL DEFAULT NOW(),
  ganado_folio            text,
  ganado_movimiento_id    integer REFERENCES rewards_movements(id) ON DELETE SET NULL,
  ganado_sucursal         text,
  canjeado_at             timestamptz,
  canjeado_folio          text,
  canjeado_movimiento_id  integer REFERENCES rewards_movements(id) ON DELETE SET NULL,
  canjeado_sucursal       text,
  revocado_at             timestamptz,
  revocado_motivo         text,
  CONSTRAINT rewards_cupones_cobrado_o_revocado CHECK (canjeado_at IS NULL OR revocado_at IS NULL)
);

CREATE INDEX IF NOT EXISTS rewards_cupones_vigentes
  ON rewards_cupones (account_id, ganado_at) WHERE canjeado_at IS NULL AND revocado_at IS NULL;
CREATE INDEX IF NOT EXISTS rewards_cupones_ganado_mov ON rewards_cupones (ganado_movimiento_id);
CREATE INDEX IF NOT EXISTS rewards_cupones_canjeado_mov ON rewards_cupones (canjeado_movimiento_id);
