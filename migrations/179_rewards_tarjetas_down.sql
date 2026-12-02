-- Reversa de la 179. Solo a mano y a propósito. Si ya se emitió alguna
-- tarjeta, no se borra: los clientes tienen el QR en su teléfono y quitar la
-- tabla los dejaría con una tarjeta que la caja ya no reconoce. Para apagar
-- la función basta quitar la clave rewards_tarjeta_qr_v1 de `configuracion`.
DO $$ BEGIN
 IF to_regclass('public.rewards_tarjetas') IS NOT NULL
    AND EXISTS (SELECT 1 FROM rewards_tarjetas) THEN
  RAISE EXCEPTION 'Ya hay tarjetas de Rewards emitidas. Conserva la tabla y apaga la clave rewards_tarjeta_qr_v1.';
 END IF;
END $$;
DROP TABLE IF EXISTS rewards_tarjetas;
