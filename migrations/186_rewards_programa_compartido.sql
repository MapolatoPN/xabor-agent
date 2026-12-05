-- 186: Una sola tarjeta de Rewards para varias sucursales (5-dic-2026).
--
-- Mario (4-dic): «estaría bien que la misma tarjeta de visitas sea válida en
-- Obispado y en Acuña». Aprobado el 5-dic («Sí, ármalo así»).
--
--   rewards_programa_sucursales
--        Una fila por sucursal que USA el programa de otra. `negocio_id` es la
--        sucursal que se une; `programa_negocio_id` es la dueña del programa.
--        Mientras la fila exista, todo Rewards de la sucursal (configuración,
--        cuentas, visitas, premios, tarjeta, pases y mensajes) vive en el
--        programa de la dueña. Quitar la fila separa: la sucursal vuelve a
--        su programa propio, que quedó guardado tal cual.
--        Sin cadenas: una dueña no se une a otra y una sucursal unida no es
--        dueña de nadie (lo cuida el disparador, además del servidor).
--        Se une y se separa SOLO desde Superadmin, con su auditoría.
--
--   rewards_movements.sucursal_id
--        Dónde pasó cada movimiento (el negocio de la venta o de quien lo
--        hizo). Con un programa compartido, `tenant_id` es el programa y esta
--        columna dice en qué sucursal se sumó la visita o se cobró el premio.
--        NULL en los movimientos de antes: ahí la sucursal es `tenant_id`.
--
-- Aditiva: una tabla nueva que nace vacía y una columna que nace en NULL.
-- Ningún negocio cambia de comportamiento hasta que se una desde Superadmin.

CREATE TABLE IF NOT EXISTS rewards_programa_sucursales (
  negocio_id uuid PRIMARY KEY REFERENCES negocios(id) ON DELETE CASCADE,
  programa_negocio_id uuid NOT NULL REFERENCES negocios(id) ON DELETE CASCADE,
  unido_at timestamptz NOT NULL DEFAULT NOW(),
  unido_por text,
  resumen_union jsonb,
  CONSTRAINT rewards_programa_sucursales_distinta CHECK (negocio_id <> programa_negocio_id)
);
CREATE INDEX IF NOT EXISTS rewards_programa_sucursales_programa
  ON rewards_programa_sucursales (programa_negocio_id);

CREATE OR REPLACE FUNCTION rewards_programa_sin_cadenas() RETURNS trigger AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM rewards_programa_sucursales WHERE negocio_id = NEW.programa_negocio_id) THEN
    RAISE EXCEPTION 'La dueña del programa ya usa el programa de otra sucursal'
      USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM rewards_programa_sucursales
              WHERE programa_negocio_id = NEW.negocio_id AND negocio_id <> NEW.negocio_id) THEN
    RAISE EXCEPTION 'Esa sucursal es dueña de un programa compartido: no se une a otro'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS rewards_programa_sin_cadenas ON rewards_programa_sucursales;
CREATE TRIGGER rewards_programa_sin_cadenas
  BEFORE INSERT OR UPDATE ON rewards_programa_sucursales
  FOR EACH ROW EXECUTE FUNCTION rewards_programa_sin_cadenas();

ALTER TABLE rewards_movements ADD COLUMN IF NOT EXISTS sucursal_id text;
CREATE INDEX IF NOT EXISTS idx_rewards_movements_sucursal
  ON rewards_movements (sucursal_id, created_at DESC) WHERE sucursal_id IS NOT NULL;
