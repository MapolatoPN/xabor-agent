# Tarjeta de Rewards con QR — Fase 1

Fecha: 1-dic-2026. Migración: **179** (`rewards_tarjetas`).

## Qué es

Una página por cliente, `https://xabor.mx/tarjeta/XR…`, con su nombre de pila,
su saldo, su nivel y un QR. En caja se escanea el QR (o se teclea el código)
y la persona queda asignada a la venta, igual que si la hubieran buscado por
nombre o teléfono. Acumular y canjear siguen exactamente como hoy.

La tarjeta **no guarda puntos**: el saldo sigue en `rewards_accounts`. La tarjeta
solo dice de quién es.

## Lo que garantiza

- **El QR no lleva el teléfono.** Lleva un código al azar: `XR` + 10 caracteres
  (letras y dígitos, sin I, L, O ni U). Solo letras y dígitos para que un lector
  USB lo escriba bien con cualquier distribución de teclado.
- **Solo personas inscritas** en Rewards, y nunca un teléfono del negocio ni un
  cliente interno.
- **Una tarjeta vigente por persona y negocio.** Reemitir da de baja la anterior
  (deja de abrir y la caja ya no la reconoce). Los puntos no cambian.
- **Aislamiento:** la caja de un negocio no reconoce tarjetas de otro.
- **Apagada por omisión**, por negocio.

## Por dónde llega al cliente

- **Mi cuenta de la tienda** (`/t/<slug>#mi-cuenta` → Rewards): botón «Ver mi
  tarjeta con QR». La persona ya entró con su teléfono verificado por código.
- **Perfil de Rewards en el panel** (solo administrador): «Crear tarjeta»,
  «Copiar liga», «Abrir» y «Reemitir».

## En caja

En «Asignar cliente» del punto de venta:

- Con un **lector de QR por USB** (tiene que ser 2D; los láser de código de
  barras no leen QR), configurado como teclado y con Enter al final: se escanea
  y la persona queda asignada sola.
- Sin lector: se teclea el código que aparece bajo el QR (`XR12 3456 7890`). Da
  igual mayúsculas, minúsculas, espacios o guiones.

Si en la caja había texto o resultados de otra búsqueda, escanear encima los
borra y asigna a la persona de la tarjeta, nunca al primer resultado viejo.

## Cómo se enciende (por negocio)

Requisitos: el módulo Rewards contratado y el programa activo (Rewards →
Config → «Programa activo»). Para la tienda, además, «Mi cuenta» encendida.

```sql
INSERT INTO configuracion (negocio_id, clave, valor)
VALUES ('<negocio_id>', 'rewards_tarjeta_qr_v1', 'true')
ON CONFLICT (negocio_id, clave) DO UPDATE SET valor = 'true';
```

Para apagarla: `DELETE FROM configuracion WHERE negocio_id = '<negocio_id>' AND
clave = 'rewards_tarjeta_qr_v1';`. Las tarjetas emitidas se conservan, pero
dejan de abrir y la caja no las reconoce hasta que se vuelva a encender.

Con el programa en pausa, la página muestra «en pausa» sin QR ni saldo, y no se
emiten tarjetas nuevas.

## Archivos

- `migrations/179_rewards_tarjetas.sql` (+ `_down`, que se niega a borrar si ya
  hay tarjetas emitidas) y `scripts/predeploy-179-rewards-tarjetas.mjs`.
- `src/services/rewardsTarjeta.js`: emitir, resolver en caja y datos públicos.
- `src/services/rewardsTarjetaRutas.js`: `/tarjeta/:codigo`,
  `/api/tarjeta/:codigo` y `/api/rewards/cliente/:telefono/tarjeta`.
- `panel/tarjeta.html`: la página pública. El QR se dibuja ahí mismo, sin red.
- La caja no tiene ruta nueva: el código entra por
  `/api/rewards/clientes/buscar`, que el cajero ya usa.
- Suite: `test/fase-rewards-tarjeta-qr.mjs`.

## Fases 2 y 3

Google Wallet (Fase 2) está en `docs/rewards-google-wallet.md`. Apple Wallet
(Fase 3) usará también el mismo código como contenido del QR, así que una
tarjeta emitida hoy sirve igual en las dos.
