-- 177 · Aparatos dados de alta para entrar con PIN (30-nov-2026, Fase 2 de
-- usuarios y permisos).
--
-- El personal de caja (rol 'staff', perfil Cajera o Encargado) entra al
-- panel con su nombre y su PIN en vez de correo y contraseña, pero SOLO en un
-- aparato que el administrador dio de alta (la computadora o la tablet de la
-- caja). Cada aparato guarda aquí la huella sha256 de una llave aleatoria
-- que vive en una cookie httpOnly de ese navegador; la llave en claro nunca
-- se guarda. Darlo de baja (revocado_at) cierra al instante las sesiones
-- abiertas con PIN en él: el servidor lo revisa en cada petición.
--
-- Aditiva: una tabla nueva. No toca usuarios, membresías, roles ni PINs. La
-- reversa es 177_aparatos_pin_down.sql.

CREATE TABLE IF NOT EXISTS aparatos_pin (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  negocio_id    uuid NOT NULL REFERENCES negocios(id) ON DELETE CASCADE,
  nombre        text NOT NULL,
  token_hash    text NOT NULL,
  creado_por    uuid REFERENCES usuarios(id) ON DELETE SET NULL,
  creado_at     timestamptz NOT NULL DEFAULT now(),
  ultimo_uso_at timestamptz,
  revocado_at   timestamptz,
  revocado_por  uuid REFERENCES usuarios(id) ON DELETE SET NULL,
  CONSTRAINT aparatos_pin_nombre_check CHECK (char_length(btrim(nombre)) BETWEEN 1 AND 60),
  CONSTRAINT aparatos_pin_token_hash_check CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT aparatos_pin_token_hash_key UNIQUE (token_hash)
);

CREATE INDEX IF NOT EXISTS aparatos_pin_negocio_vigentes_idx
  ON aparatos_pin (negocio_id) WHERE revocado_at IS NULL;

COMMENT ON TABLE aparatos_pin IS
  'Aparatos donde el personal entra al panel con PIN (177). La llave vive en la cookie xabor_aparato; aquí solo su sha256.';
COMMENT ON COLUMN aparatos_pin.token_hash IS
  'sha256 (hex) de la llave del aparato. La llave en claro nunca se guarda ni se registra.';
COMMENT ON COLUMN aparatos_pin.revocado_at IS
  'Baja del aparato. Desde ese momento la llave no abre nada y las sesiones con PIN abiertas en él se rechazan.';
