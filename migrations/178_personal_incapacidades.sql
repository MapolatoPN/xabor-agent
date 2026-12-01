-- 178: incapacidades del IMSS en Personal (1-dic-2026).
--
-- Una incapacidad ya se podía guardar como ausencia (categoria 'incapacidad'
-- de la 168), pero solo con fechas y un motivo libre. El administrador la
-- registra ahora como lo dice el certificado del IMSS: tipo (ramo), si es
-- inicial, subsecuente o recaída, folio y días autorizados. Ese detalle vive
-- aquí, una fila por ausencia; la ausencia y su decisión siguen en las tablas
-- de la 168, igual que antes.
--
-- Aditiva: una tabla nueva que nace vacía. No toca las ausencias que ya
-- existen (las incapacidades viejas se quedan sin detalle) ni las semanas
-- cerradas: la huella de una semana no lee esta tabla.
--
-- Solo inserción, como el resto del historial de Personal: un certificado
-- capturado no se corrige encima; si estaba mal, se cancela la ausencia y se
-- registra de nuevo.

CREATE TABLE IF NOT EXISTS xecador_incapacidades (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 negocio_id uuid NOT NULL REFERENCES negocios(id) ON DELETE RESTRICT,
 ausencia_id uuid NOT NULL,
 ramo text NOT NULL CHECK (ramo IN ('enfermedad_general','riesgo_trabajo','maternidad')),
 certificado text NOT NULL CHECK (certificado IN ('inicial','subsecuente','recaida')),
 folio text CHECK (folio IS NULL OR folio ~ '^[A-Z0-9-]{4,20}$'),
 dias_autorizados integer NOT NULL CHECK (dias_autorizados BETWEEN 1 AND 366),
 creado_por uuid NOT NULL REFERENCES usuarios(id) ON DELETE RESTRICT,
 created_at timestamptz NOT NULL DEFAULT NOW(),
 UNIQUE(negocio_id,ausencia_id),
 FOREIGN KEY(negocio_id,ausencia_id) REFERENCES xecador_ausencias(negocio_id,id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS xecador_incapacidades_folio ON xecador_incapacidades(negocio_id,folio) WHERE folio IS NOT NULL;

-- La función es la de la 168 (en producción desde el 30-nov).
DROP TRIGGER IF EXISTS historial_inmutable ON xecador_incapacidades;
CREATE TRIGGER historial_inmutable BEFORE UPDATE OR DELETE OR TRUNCATE ON xecador_incapacidades
 FOR EACH STATEMENT EXECUTE FUNCTION xecador_operacion_inmutable();
