// Fase 2 de usuarios (177): entrar con PIN en un aparato dado de alta.
//
// Un solo archivo para tres lugares:
//   1. /login (login-negocio.html): «¿Quién eres?» cuando este navegador es un
//      aparato dado de alta y no hay sesión. Queda «Entrar con correo».
//   2. Panel (/app): el botón «Cambiar de usuario» de la cabecera, solo en un
//      aparato dado de alta de ESTA sucursal. La sesión de quien estaba sigue
//      viva mientras la siguiente persona teclea su PIN (el panel no deja de
//      sonar ni de imprimir); el servidor la cierra al validar el PIN nuevo y
//      el panel se recarga. Las otras pestañas de este navegador también se
//      recargan: comparten la cookie.
//   3. Configuración › Usuarios: «Aparatos para entrar con PIN» y, por persona,
//      «Dar acceso al panel», «Quitar acceso al panel» y «Cambiar PIN».
//
// Mostrar o esconder es comodidad: el servidor decide todo
// (src/services/aparatosPin.js y aparatosPinRutas.js).
(function (global) {
  'use strict';

  const doc = global.document;
  const CANAL = 'xabor-usuario';
  const CLAVE_LOCAL = 'xabor_usuario_cambio';
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // Argumento de un onclick="..." escrito en HTML: JSON y luego escapado.
  const arg = (v) => esc(JSON.stringify(String(v ?? '')));

  async function pedir(url, { method = 'GET', body } = {}) {
    // En el panel, las rutas de administrador van con apiFetch (manda la
    // sucursal con la que se cargó). Las de /api/auth, con fetch simple.
    const usarApiFetch = url.startsWith('/api/admin/') && typeof global.apiFetch === 'function';
    const opciones = { method, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) };
    const r = usarApiFetch
      ? await global.apiFetch(url, opciones)
      : await fetch(url, { credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, ...opciones });
    let datos = {};
    try { datos = await r.json(); } catch (e) { /* sin cuerpo */ }
    return { ok: r.ok, status: r.status, datos };
  }

  // ─── Estilos (prefijo ep-, no tocan nada del panel) ──────────────────────
  function estilos() {
    if (doc.getElementById('ep-estilos')) return;
    const s = doc.createElement('style');
    s.id = 'ep-estilos';
    s.textContent = `
      .ep-caja { font-family: inherit; color: #1c1c1c; text-align: center; }
      .ep-titulo { font-size: 1.35rem; font-weight: 800; margin: 4px 0 2px; }
      .ep-sub { color: #6b7280; font-size: 0.86rem; margin-bottom: 16px; }
      .ep-personas { display: grid; grid-template-columns: repeat(auto-fill, minmax(130px, 1fr)); gap: 10px; }
      .ep-caja button.ep-persona { width: 100%; margin: 0; padding: 18px 10px; border-radius: 12px; border: 1px solid #dee2e6;
        background: #fff; color: #1c1c1c; font-size: 1rem; font-weight: 700; cursor: pointer; }
      .ep-caja button.ep-persona:hover, .ep-caja button.ep-persona:focus { border-color: #FF6B35; background: #FFF4EF; outline: none; }
      .ep-vacio { color: #6b7280; font-size: 0.9rem; line-height: 1.5; padding: 10px 0; }
      .ep-pin { width: 100%; max-width: 220px; text-align: center; letter-spacing: 0.5em; font-size: 1.6rem; padding: 10px 12px;
        border: 1px solid #dee2e6; border-radius: 10px; outline: none; font-family: inherit; }
      .ep-pin:focus { border-color: #FF6B35; box-shadow: 0 0 0 3px #FFF4EF; }
      .ep-teclas { display: grid; grid-template-columns: repeat(3, 72px); gap: 10px; justify-content: center; margin: 16px 0 6px; }
      .ep-caja button.ep-tecla { width: 72px; height: 58px; margin: 0; padding: 0; border-radius: 12px; border: 1px solid #dee2e6;
        background: #f8f9fa; color: #1c1c1c; font-size: 1.35rem; font-weight: 700; cursor: pointer; }
      .ep-caja button.ep-tecla:active { background: #FFF4EF; border-color: #FF6B35; }
      .ep-caja button.ep-tecla.ep-vacia { visibility: hidden; }
      .ep-error { color: #dc2626; font-size: 0.86rem; min-height: 20px; margin-top: 6px; }
      .ep-caja button.ep-entrar { width: 100%; max-width: 236px; margin: 8px auto 0; display: block; padding: 13px; border: none; border-radius: 10px;
        background: #FF6B35; color: #fff; font-size: 1rem; font-weight: 700; cursor: pointer; }
      .ep-caja button.ep-entrar:disabled { background: #dee2e6; color: #9ca3af; cursor: default; }
      .ep-caja button.ep-enlace { width: auto; margin: 14px auto 0; display: block; padding: 6px 8px; border: none; background: none;
        color: #6b7280; font-size: 0.86rem; text-decoration: underline; cursor: pointer; }
      .ep-velo { position: fixed; inset: 0; background: rgba(15, 15, 15, 0.55); z-index: 100000; display: flex;
        align-items: center; justify-content: center; padding: 16px; }
      .ep-tarjeta { background: #fff; border-radius: 16px; padding: 24px 22px; width: 100%; max-width: 460px; max-height: 92vh; overflow-y: auto; }
      .ep-linea { color: #1d4ed8; font-size: 0.78rem; font-weight: 700; margin-top: 2px; }
      .ep-linea.ep-gris { color: #6b7280; font-weight: 500; }
      .ep-btn { padding: 6px 12px; border-radius: 8px; border: 1px solid #d6d3cc; background: #fff; color: #1c1c1c;
        cursor: pointer; font-size: 0.8rem; font-weight: 700; }
      .ep-btn.ep-verde { border-color: #16a34a; color: #15803d; }
      .ep-btn.ep-ambar { color: #b45309; }
      .ep-seccion { background: #fff; border: 1px solid #e5e2da; border-radius: 12px; padding: 16px; margin-top: 16px; }
      .ep-seccion-titulo { font-weight: 800; font-size: 0.98rem; margin-bottom: 6px; }
      .ep-nota { color: #6b7280; font-size: 0.82rem; line-height: 1.45; margin: 6px 0; }
      .ep-estado { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;
        background: #f8f9fa; border-radius: 10px; padding: 10px 12px; margin: 10px 0; font-size: 0.86rem; font-weight: 600; }
      .ep-aparato { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;
        padding: 10px 0; border-top: 1px solid #f0ede6; font-size: 0.86rem; }
      .ep-aparato small { display: block; color: #888; font-weight: 400; }
      .ep-etiqueta { background: #dcfce7; color: #15803d; border-radius: 6px; padding: 1px 6px; font-size: 0.72rem; font-weight: 700; margin-left: 4px; }
    `;
    doc.head.appendChild(s);
  }

  // ─── «¿Quién eres?» + teclado de PIN ─────────────────────────────────────
  // datos = respuesta de GET /api/auth/aparato. pie(el) pinta lo de abajo
  // (en /login, «Entrar con correo»; en el panel, «Cancelar»).
  function montarQuienEres(cont, { datos, alEntrar, pie }) {
    estilos();
    cont.classList.add('ep-caja');
    const personas = Array.isArray(datos.personas) ? datos.personas : [];
    const encabezado = `${esc(datos.negocio?.nombre || '')} · ${esc(datos.aparato?.nombre || '')}`;
    let elegida = null;

    function pintarPie() {
      const el = cont.querySelector('.ep-pie');
      if (el && typeof pie === 'function') pie(el);
    }

    function lista() {
      elegida = null;
      cont.innerHTML = `
        <div class="ep-titulo">¿Quién eres?</div>
        <div class="ep-sub">${encabezado}</div>
        ${personas.length
          ? `<div class="ep-personas">${personas.map((p, i) => `<button type="button" class="ep-persona" data-i="${i}">${esc(p.nombre)}</button>`).join('')}</div>`
          : '<div class="ep-vacio">Nadie puede entrar con PIN todavía en esta sucursal. El administrador lo da en Configuración › Usuarios.</div>'}
        <div class="ep-pie"></div>`;
      cont.querySelectorAll('.ep-persona').forEach((b) => {
        b.onclick = () => { elegida = personas[Number(b.dataset.i)]; teclado(); };
      });
      pintarPie();
    }

    function teclado() {
      const teclas = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', '⌫'];
      cont.innerHTML = `
        <div class="ep-titulo">${esc(elegida.nombre)}</div>
        <div class="ep-sub">Escribe tu PIN</div>
        <input class="ep-pin" type="password" inputmode="numeric" autocomplete="off" maxlength="6" aria-label="PIN">
        <div class="ep-teclas">${teclas.map((t) => `<button type="button" class="ep-tecla${t ? '' : ' ep-vacia'}" data-t="${esc(t)}"${t === '⌫' ? ' aria-label="Borrar"' : ''}>${esc(t)}</button>`).join('')}</div>
        <div class="ep-error" role="alert"></div>
        <button type="button" class="ep-entrar">Entrar</button>
        <button type="button" class="ep-enlace ep-volver">← No soy ${esc(elegida.nombre)}</button>
        <div class="ep-pie"></div>`;
      const pin = cont.querySelector('.ep-pin');
      pin.addEventListener('input', () => { pin.value = pin.value.replace(/\D/g, '').slice(0, 6); });
      pin.addEventListener('keydown', (e) => { if (e.key === 'Enter') entrar(); });
      cont.querySelectorAll('.ep-tecla').forEach((b) => {
        b.onclick = () => {
          const t = b.dataset.t;
          if (t === '⌫') pin.value = pin.value.slice(0, -1);
          else if (t && pin.value.length < 6) pin.value += t;
          pin.focus();
        };
      });
      cont.querySelector('.ep-entrar').onclick = entrar;
      cont.querySelector('.ep-volver').onclick = lista;
      pintarPie();
      pin.focus();
    }

    async function entrar() {
      const pin = cont.querySelector('.ep-pin');
      const error = cont.querySelector('.ep-error');
      const boton = cont.querySelector('.ep-entrar');
      if (!pin || !elegida || boton.disabled) return;
      error.textContent = '';
      if (!/^[0-9]{4,6}$/.test(pin.value)) { error.textContent = 'El PIN tiene de 4 a 6 números'; return; }
      boton.disabled = true;
      boton.textContent = 'Entrando…';
      let r;
      try {
        r = await pedir('/api/auth/aparato/entrar', { method: 'POST', body: { usuarioId: elegida.id, pin: pin.value } });
      } catch (e) {
        r = { ok: false, datos: { error: 'Sin conexión. Inténtalo de nuevo.' } };
      }
      if (r.ok) { avisarOtrasPestanas(); alEntrar(r.datos); return; }
      pin.value = '';
      error.textContent = r.datos?.error || 'No se pudo entrar';
      boton.disabled = false;
      boton.textContent = 'Entrar';
      pin.focus();
    }

    lista();
  }

  // ─── Otras pestañas de este navegador ────────────────────────────────────
  // La sesión es UNA cookie por navegador: al cambiar de usuario, una pestaña
  // vieja seguiría pintando a la persona anterior. Se le avisa y se recarga.
  let canal = null;
  function avisarOtrasPestanas() {
    const msg = { tipo: 'cambio', t: Date.now() };
    try { if (canal) canal.postMessage(msg); else new global.BroadcastChannel(CANAL).postMessage(msg); } catch (e) {}
    try { global.localStorage.setItem(CLAVE_LOCAL, JSON.stringify(msg)); } catch (e) {}
  }
  function escucharOtrasPestanas() {
    try {
      canal = new global.BroadcastChannel(CANAL);
      canal.onmessage = (ev) => { if (ev.data && ev.data.tipo === 'cambio') global.location.reload(); };
    } catch (e) { canal = null; }
    global.addEventListener('storage', (ev) => {
      if (ev.key === CLAVE_LOCAL && ev.newValue) global.location.reload();
    });
  }

  // ─── 1. Pantalla de inicio de sesión ─────────────────────────────────────
  async function iniciarLogin() {
    const caja = doc.getElementById('paso-pin');
    const login = doc.getElementById('paso-login');
    if (!caja || !login) return;
    let me, q;
    try {
      me = await pedir('/api/auth/me');
      if (me.ok) return; // ya hay sesión: la página muestra «Sesión activa»
      q = await pedir('/api/auth/aparato');
    } catch (e) { return; }
    if (!q.ok || !q.datos.aparato) return; // no es un aparato dado de alta
    const volverAPin = doc.getElementById('btn-con-pin');
    const mostrarPin = () => {
      for (const id of ['paso-login', 'paso-olvide', 'paso-olvide-enviado']) doc.getElementById(id)?.classList.add('hidden');
      caja.classList.remove('hidden');
      caja.querySelector('.ep-persona')?.focus();
    };
    if (volverAPin) { volverAPin.classList.remove('hidden'); volverAPin.onclick = mostrarPin; }
    montarQuienEres(caja, {
      datos: q.datos,
      alEntrar: () => {
        if (typeof global.irAlPanel === 'function') global.irAlPanel();
        else global.location.href = '/app';
      },
      pie: (el) => {
        el.innerHTML = '<button type="button" class="ep-enlace">Entrar con correo</button>';
        el.querySelector('button').onclick = () => {
          caja.classList.add('hidden');
          login.classList.remove('hidden');
          doc.getElementById('email')?.focus();
        };
      },
    });
    mostrarPin();
  }

  // ─── 2. «Cambiar de usuario» en el panel ─────────────────────────────────
  async function iniciarPanel() {
    const btn = doc.getElementById('btn-cambiar-usuario');
    if (!btn) return;
    if (!canal) escucharOtrasPestanas();
    let me;
    try { me = await pedir('/api/auth/me'); } catch (e) { return; }
    if (!me.ok || !me.datos.aparato) { btn.hidden = true; return; }
    // En la caja compartida se ve quién está dentro (solo la sesión con PIN
    // trae el nombre): así nadie cobra a nombre de otra persona sin notarlo.
    const quien = me.datos.entroConPin && me.datos.nombre ? `${esc(me.datos.nombre)} · ` : '';
    btn.innerHTML = `👥<span class="btn-label"> ${quien}Cambiar de usuario</span>`;
    btn.title = `Cambiar de usuario (aparato «${me.datos.aparato.nombre}»)`;
    btn.onclick = abrirCambio;
    btn.hidden = false;
  }

  async function abrirCambio() {
    if (doc.querySelector('.ep-velo')) return;
    let q;
    try { q = await pedir('/api/auth/aparato'); } catch (e) { q = { ok: false, datos: {} }; }
    if (!q.ok || !q.datos.aparato) {
      global.alert('Este aparato ya no está dado de alta para entrar con PIN. El administrador lo da de alta en Configuración › Usuarios.');
      return;
    }
    estilos();
    const velo = doc.createElement('div');
    velo.className = 'ep-velo';
    velo.setAttribute('role', 'dialog');
    velo.setAttribute('aria-modal', 'true');
    velo.innerHTML = '<div class="ep-tarjeta"></div>';
    const cerrar = () => { velo.remove(); doc.removeEventListener('keydown', alEscape); };
    const alEscape = (e) => { if (e.key === 'Escape') cerrar(); };
    doc.addEventListener('keydown', alEscape);
    doc.body.appendChild(velo);
    montarQuienEres(velo.firstElementChild, {
      datos: q.datos,
      // La sesión ya es la de la persona nueva: recargar todo el panel con
      // sus permisos. panelListo evita reimprimir lo que ya estaba.
      alEntrar: () => global.location.reload(),
      pie: (el) => {
        el.innerHTML = '<button type="button" class="ep-enlace">Cancelar: sigue quien estaba</button>';
        el.querySelector('button').onclick = cerrar;
      },
    });
  }

  // ─── 3. Configuración › Usuarios ─────────────────────────────────────────
  function recargarUsuarios() {
    if (typeof global.cargarUsuarios === 'function') global.cargarUsuarios();
  }
  function boton(texto, onclick, clase = '') {
    return `<button type="button" class="ep-btn ${clase}" onclick="${onclick}">${esc(texto)}</button>`;
  }

  function linea(u) {
    estilos();
    if (!u || !u.activo) return '';
    if (u.rol === 'staff' && u.tiene_pin) return '<div class="ep-linea">🔢 Entra con su PIN en los aparatos dados de alta</div>';
    if (u.rol === 'mesero') return '<div class="ep-linea ep-gris">Solo Mesas. Con «Dar acceso al panel» entra a la caja con su PIN.</div>';
    return '';
  }

  function botones(u) {
    if (!u || !u.activo || (u.rol !== 'staff' && u.rol !== 'mesero')) return '';
    const b = [];
    if (u.rol === 'mesero') b.push(boton('Dar acceso al panel', `XaborEntrarConPin.darAcceso(${arg(u.id)}, ${arg(u.nombre)})`, 'ep-verde'));
    if (u.rol === 'staff' && !u.email) b.push(boton('Quitar acceso al panel', `XaborEntrarConPin.quitarAcceso(${arg(u.id)}, ${arg(u.nombre)})`, 'ep-ambar'));
    b.push(boton(u.tiene_pin ? 'Cambiar PIN de entrada' : 'Poner PIN de entrada', `XaborEntrarConPin.cambiarPin(${arg(u.id)}, ${arg(u.nombre)})`));
    return b.join('');
  }

  async function darAcceso(usuarioId, nombre) {
    if (!global.confirm(`¿Dar acceso al panel a ${nombre}?\n\nEntrará a la caja con su mismo PIN, con el perfil Cajera (lo cambias en «Permisos»), y solo en los aparatos dados de alta. Ya no saldrá en la estación de meseros.`)) return;
    const r = await pedir(`/api/admin/usuarios/${encodeURIComponent(usuarioId)}/acceso-panel`, { method: 'PUT', body: { acceso: true } });
    if (!r.ok) { global.alert(r.datos.error || 'No se pudo dar el acceso'); return; }
    recargarUsuarios();
  }

  async function quitarAcceso(usuarioId, nombre) {
    if (!global.confirm(`¿Quitar el acceso al panel a ${nombre}?\n\nVuelve a ser «Mesero o cajera»: solo Mesas, con su mismo PIN. Si está dentro del panel, sale en ese momento.`)) return;
    const r = await pedir(`/api/admin/usuarios/${encodeURIComponent(usuarioId)}/acceso-panel`, { method: 'PUT', body: { acceso: false } });
    if (!r.ok) { global.alert(r.datos.error || 'No se pudo quitar el acceso'); return; }
    recargarUsuarios();
  }

  function cambiarPin(usuarioId, nombre) {
    estilos();
    const velo = doc.createElement('div');
    velo.className = 'ep-velo';
    velo.setAttribute('role', 'dialog');
    velo.setAttribute('aria-modal', 'true');
    velo.innerHTML = `
      <div class="ep-tarjeta ep-caja">
        <div class="ep-titulo">PIN de entrada de ${esc(nombre)}</div>
        <div class="ep-sub">De 4 a 6 números. Con él entra a Mesas y a la caja, y firma en la bitácora. No es la clave para autorizar. Cambiarlo saca a esta persona de donde haya entrado.</div>
        <input class="ep-pin" data-c="1" type="password" inputmode="numeric" autocomplete="new-password" maxlength="6" placeholder="PIN nuevo" aria-label="PIN nuevo">
        <div style="height:10px"></div>
        <input class="ep-pin" data-c="2" type="password" inputmode="numeric" autocomplete="new-password" maxlength="6" placeholder="Otra vez" aria-label="Repite el PIN">
        <div class="ep-error" role="alert"></div>
        <button type="button" class="ep-entrar">Guardar PIN</button>
        <button type="button" class="ep-enlace">Cancelar</button>
      </div>`;
    doc.body.appendChild(velo);
    const [p1, p2] = velo.querySelectorAll('.ep-pin');
    const error = velo.querySelector('.ep-error');
    const guardar = velo.querySelector('.ep-entrar');
    const cerrar = () => velo.remove();
    for (const p of [p1, p2]) {
      p.addEventListener('input', () => { p.value = p.value.replace(/\D/g, '').slice(0, 6); });
      p.addEventListener('keydown', (e) => { if (e.key === 'Enter') guardar.click(); if (e.key === 'Escape') cerrar(); });
    }
    velo.querySelector('.ep-enlace').onclick = cerrar;
    guardar.onclick = async () => {
      error.textContent = '';
      if (!/^[0-9]{4,6}$/.test(p1.value)) { error.textContent = 'El PIN tiene de 4 a 6 números'; return; }
      if (p1.value !== p2.value) { error.textContent = 'Los dos PIN no coinciden'; return; }
      guardar.disabled = true;
      const r = await pedir(`/api/admin/usuarios/${encodeURIComponent(usuarioId)}/pin`, { method: 'PUT', body: { pin: p1.value } });
      if (!r.ok) { error.textContent = r.datos.error || 'No se pudo guardar'; guardar.disabled = false; return; }
      cerrar();
      recargarUsuarios();
    };
    p1.focus();
  }

  const fecha = (v) => (v ? new Date(v).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' }) : '');

  async function pintarAparatos() {
    const cont = doc.getElementById('usr-aparatos');
    if (!cont) return;
    estilos();
    let r;
    try { r = await pedir('/api/admin/aparatos'); } catch (e) { r = { ok: false }; }
    if (!r.ok) { cont.innerHTML = ''; return; }
    const { aparatos = [], esteAparato = null, otraSucursal = null, personas = [] } = r.datos;
    const estado = esteAparato
      ? `Este aparato está dado de alta como «${esc(esteAparato.nombre)}».`
      : otraSucursal
        ? `Este aparato está dado de alta en ${esc(otraSucursal)}.`
        : 'Este aparato no está dado de alta.';
    cont.innerHTML = `
      <div class="ep-seccion">
        <div class="ep-seccion-titulo">📟 Aparatos para entrar con PIN</div>
        <div class="ep-nota">En estos aparatos el personal entra con su nombre y su PIN, sin correo, y cambia de usuario sin cerrar el panel. En cualquier otro aparato el PIN no sirve. Los administradores siempre entran con correo y contraseña.</div>
        <div class="ep-estado"><span>${estado}</span>${!esteAparato && !otraSucursal ? boton('Dar de alta este aparato', 'XaborEntrarConPin.darDeAlta()', 'ep-verde') : ''}</div>
        ${aparatos.map((a) => `
          <div class="ep-aparato">
            <div><b>${esc(a.nombre)}</b>${a.esteAparato ? '<span class="ep-etiqueta">este aparato</span>' : ''}
              <small>Alta ${esc(fecha(a.creado_at))}${a.creado_por_nombre ? ` por ${esc(a.creado_por_nombre)}` : ''} · ${a.ultimo_uso_at ? `último uso ${esc(fecha(a.ultimo_uso_at))}` : 'sin uso todavía'}</small></div>
            ${boton('Dar de baja', `XaborEntrarConPin.darDeBaja(${arg(a.id)}, ${arg(a.nombre)})`, 'ep-ambar')}
          </div>`).join('')}
        <div class="ep-nota">${personas.length
          ? `Pueden entrar con PIN: ${personas.map((p) => esc(p.nombre)).join(', ')}.`
          : 'Nadie puede entrar con PIN todavía: dale «Dar acceso al panel» a un «Mesero o cajera», o «Poner PIN de entrada» a un operador.'}</div>
      </div>`;
  }

  async function darDeAlta() {
    const nombre = global.prompt('Nombre de este aparato (por ejemplo, «Caja» o «Tablet de la barra»):', 'Caja');
    if (nombre === null) return;
    const r = await pedir('/api/admin/aparatos', { method: 'POST', body: { nombre } });
    if (!r.ok) { global.alert(r.datos.error || 'No se pudo dar de alta'); return; }
    global.alert(`Listo: «${r.datos.aparato?.nombre || nombre}» quedó dado de alta. Cuando alguien salga del panel en este aparato verá «¿Quién eres?», y arriba aparece «Cambiar de usuario».`);
    pintarAparatos();
    iniciarPanel();
  }

  async function darDeBaja(aparatoId, nombre) {
    if (!global.confirm(`¿Dar de baja «${nombre}»?\n\nAhí ya no se podrá entrar con PIN, y quien haya entrado con PIN en ese aparato sale en ese momento.`)) return;
    const r = await pedir(`/api/admin/aparatos/${encodeURIComponent(aparatoId)}`, { method: 'DELETE' });
    if (!r.ok) { global.alert(r.datos.error || 'No se pudo dar de baja'); return; }
    pintarAparatos();
    iniciarPanel();
  }

  global.XaborEntrarConPin = {
    linea, boton: botones, pintarAparatos, darDeAlta, darDeBaja, darAcceso, quitarAcceso, cambiarPin,
    // Para las pruebas del navegador.
    _montarQuienEres: montarQuienEres,
  };

  function arrancar() {
    if (doc.getElementById('paso-pin')) iniciarLogin();
    if (doc.getElementById('btn-cambiar-usuario')) iniciarPanel();
  }
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', arrancar);
  else arrancar();
})(window);
