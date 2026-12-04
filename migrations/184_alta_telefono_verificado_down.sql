-- Reversa de la 184. Solo a mano, con psql, y a propósito.
--
-- Antes de correrla hay que volver a desplegar un binario sin la verificación
-- del celular: el de ahora lee estas columnas al pedir y al comprobar el
-- código. Se pierde la constancia de qué altas confirmaron su celular.
ALTER TABLE solicitudes_registro_basico
  DROP COLUMN IF EXISTS telefono_verificado_at,
  DROP COLUMN IF EXISTS codigo_telefono_envios,
  DROP COLUMN IF EXISTS codigo_telefono_intentos,
  DROP COLUMN IF EXISTS codigo_telefono_expira,
  DROP COLUMN IF EXISTS codigo_telefono_hash;
