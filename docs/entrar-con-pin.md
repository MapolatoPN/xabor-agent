# Entrar con PIN en los aparatos de la caja (Fase 2 de usuarios)

Migración **177** (`aparatos_pin`, aditiva: una tabla nueva que nace vacía).
Va después de la 176 en el runner del predeploy.

## Qué resuelve

Hasta la Fase 1, el panel solo se abría con correo y contraseña. Por eso las
cajas usaban cuentas compartidas y la bitácora no sabía quién cobró. Ahora
cada persona de la caja entra con **su nombre y su PIN**, y el panel le abre
lo que dicen su perfil y sus casillas (Fase 1, migración 176).

## Decisiones del dueño (30-nov-2026)

1. Con PIN entran **cajeras y encargados** (rol `staff`). El administrador
   sigue entrando con correo y contraseña: su cuenta abre todo el negocio.
2. Solo en **aparatos dados de alta** (la computadora o la tablet de la
   caja). Desde cualquier otro navegador, el login pide correo.
3. **Sin bloqueo por tiempo.** El panel se cambia de persona solo con el botón
   «Cambiar de usuario».
4. Un «Mesero o cajera» al que se le da acceso al panel pasa a `staff` y **sale
   de la estación de meseros** (`/mesero`). Sigue firmando la bitácora de
   cuentas con su mismo PIN.

## Cómo se usa

1. **Dar de alta la caja.** El administrador abre el panel EN la caja, con su
   correo, y va a Configuración › Usuarios › «Aparatos para entrar con PIN» ›
   «Dar de alta este aparato». Le pone un nombre («Caja», «Tablet barra»).
   Hay un tope de 20 aparatos vigentes por negocio.
2. **Dar acceso a las personas.**
   - A un «Mesero o cajera» con PIN: botón «Dar acceso al panel». Entra con su
     mismo PIN y el perfil Cajera, que se cambia en «Permisos».
   - A un operador sin PIN: «Poner PIN de entrada».
   - «Quitar acceso al panel» regresa a «Mesero o cajera» a quien no tiene
     correo. Una cuenta con correo no se degrada: se desactiva.
3. **En la caja.** Al salir del panel, `/login` muestra «¿Quién eres?»: se
   toca el nombre y se teclea el PIN. «Entrar con correo» sigue a la mano
   para el administrador.
4. **Cambiar de usuario.** En la cabecera del panel, solo en un aparato dado
   de alta. Mientras se teclea el PIN, la sesión de quien estaba sigue viva: el
   panel no deja de sonar ni de imprimir. Con el PIN bueno, la sesión anterior
   se cierra y el panel se recarga con la persona nueva (también las otras
   pestañas de ese navegador). «Cancelar» deja todo como estaba.
5. **Retirar las cuentas compartidas.** Cuando todas las personas de la caja
   entren con PIN, el administrador desactiva las cuentas compartidas en
   Usuarios. Esto no lo hace el sistema solo.

## Modelo de seguridad

- **La llave del aparato** son 32 bytes aleatorios en la cookie
  `xabor_aparato`: `HttpOnly`, `SameSite=Strict`, `Path=/`, 400 días, y
  `Secure` en producción. En la base solo vive su sha256 (`token_hash`, con un
  CHECK de forma). Strict impide que una página ajena use la cookie para
  tantear PINs.
- **«¿Quién eres?»** (`GET /api/auth/aparato`) no devuelve a nadie sin la
  cookie de un aparato vigente. Con ella devuelve solo el id y el nombre del
  staff activo de ESA sucursal que tiene PIN, sin superadmins y sin hashes.
- **Entrar** (`POST /api/auth/aparato/entrar`):
  - Sin aparato, ni siquiera se intenta (401 `APARATO_NO_REGISTRADO`).
  - Persona inexistente, de otra sucursal, administrador, mesero, inactiva,
    superadmin, sin PIN o PIN equivocado reciben el mismo 401.
  - Hay tres límites de intentos:
    - por **persona**: 10 en 15 min, en la MISMA llave que la estación de
      meseros, así que los intentos se suman vengan de donde vengan;
    - por **aparato**: 20 en 15 min;
    - por **conexión**: 20 en 5 min, en memoria.

    Los dos primeros se guardan en la base y sobreviven a un despliegue. El
    lugar se toma ANTES de mirar el PIN.
- **La sesión queda atada al aparato.** El token firmado lleva `apa` (el id
  del aparato). `sesionDeAparatoValida()` la acepta solo con la cookie de ESE
  aparato, sin baja, del mismo negocio, y con la persona todavía `staff`. Lo
  revisan todos los puntos que leen la membresía de una sesión del panel: los
  dos middlewares HTTP, el upgrade de `/ws/panel` y la revalidación de cada
  envío por WebSocket. Una prueba estática exige que haya tantas revisiones
  como lecturas de membresía.
- **En vivo.** Dar de baja un aparato, quitar el acceso al panel o cambiar un
  PIN revalida en ese momento los sockets del negocio. El que perdió el acceso
  se cierra con 1008, sin esperar al reloj de 30 s. Esto hace falta porque los
  eventos de Chats no le llegan a una cajera y no sirven para despertar su
  socket.
- **Lo que una sesión con PIN no puede hacer:** cambiar de sucursal
  (`APARATO_NO_CAMBIA`) ni abrir Superadmin (HTTP, segundo factor ni
  `/ws/superadmin`). Tampoco se reemite a otra sucursal (`reemitirTokenSesion`).
- **Soporte** no da de alta aparatos (`SOPORTE_NO_REGISTRA`) y no ve el
  aparato de la caja.
- **Cambiar el PIN** pone `sesiones_invalidas_antes`: quien conocía el PIN
  viejo sale. La auditoría (`usuario_pin_cambiado`) no lleva el PIN.
- **Auditoría:** `aparato_pin_alta`, `aparato_pin_baja`,
  `usuario_acceso_panel` (rol antes y después) y `usuario_pin_cambiado`.

## Reversa

- **Sin tocar código:** dar de baja los aparatos en Usuarios. Nadie vuelve a
  entrar con PIN y las sesiones con PIN abiertas se cierran. El correo sigue
  igual.
- **Revertir el código:** la tabla se queda (es aditiva). El código viejo no
  conoce `apa`, así que una sesión con PIN que siga en un navegador valdría
  hasta su vencimiento (12 h) como una sesión de staff normal de esa misma
  persona, ya sin atarse al aparato. Dar de baja el aparato no basta: solo el
  código nuevo rechaza el token. Para cortarlas hay que cerrar las sesiones de
  esas personas (`usuarios.sesiones_invalidas_antes = now()`). Es una
  escritura en producción: la ordena y la corre el dueño.
- **La tabla:** `migrations/177_aparatos_pin_down.sql`, a mano con `psql`.
  Nadie la corre en automático.

## Pruebas

- `test/fase-entrar-con-pin.mjs`: servidor y Postgres reales, más un
  navegador para el login, «Cambiar de usuario» y Usuarios. Se prueban todas
  las garantías de arriba.
- `test/fase-permisos-por-persona.mjs` barre las rutas de administrador como
  Encargado: las de aparatos, acceso al panel y PIN tienen que dar 403.

## Lo que sigue (Fase 3)

Un solo PIN por persona, unificado con el del Xecador.
