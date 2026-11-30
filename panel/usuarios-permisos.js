// Permisos por persona (Fase 1, migración 176) — Configuración › Usuarios.
//
// A cada operador (rol staff) se le elige un perfil (Cajera o Encargado) y,
// encima, casillas sueltas. El administrador tiene todo y no se edita; el
// mesero entra solo a Mesas con su PIN. El catálogo (qué permisos existen y
// qué trae cada perfil) lo da el servidor: GET /api/admin/permisos/catalogo.
// Guardar: PUT /api/admin/usuarios/:id/permisos. Lo que cada permiso abre lo
// decide el servidor en cada ruta (src/services/permisos.js); esta pantalla
// solo muestra y manda la decisión.
(function () {
  'use strict';
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  let catalogo = null;
  let cargando = null;

  function pedirCatalogo() {
    if (catalogo) return Promise.resolve(catalogo);
    if (cargando) return cargando;
    cargando = fetch('/api/admin/permisos/catalogo', { credentials: 'same-origin' })
      .then(r => (r.ok ? r.json() : null))
      .then(d => { catalogo = d && Array.isArray(d.permisos) ? d : null; cargando = null; return catalogo; })
      .catch(() => { cargando = null; return null; });
    return cargando;
  }

  function textoPerfil(clave) {
    const p = catalogo?.perfiles?.find(x => x.clave === clave);
    return p ? p.texto : (clave === 'encargado' ? 'Encargado' : 'Cajera');
  }

  // Lo que se ve bajo el nombre: el perfil y en qué se aparta de él. Si la
  // persona tiene justo lo de su perfil, un resumen corto en vez de la lista.
  const RESUMEN_PERFIL = { cajera: 'Pedidos, cobro y mesas', encargado: 'Todo menos menú, configuración y usuarios' };
  function linea(u) {
    if (!u || u.rol !== 'staff') return '';
    const tiene = new Set(Array.isArray(u.permisos) ? u.permisos : []);
    const base = new Set(catalogo?.perfiles?.find(x => x.clave === u.perfil)?.permisos || []);
    const nombre = (p) => catalogo?.permisos?.find(x => x.clave === p)?.texto || p;
    const mas = [...tiene].filter(p => !base.has(p)).map(nombre);
    const menos = [...base].filter(p => !tiene.has(p)).map(nombre);
    const resumen = mas.length || menos.length
      ? [mas.length ? `Además: ${mas.join(', ')}` : '', menos.length ? `Sin: ${menos.join(', ')}` : ''].filter(Boolean).join(' · ')
      : (RESUMEN_PERFIL[u.perfil] || RESUMEN_PERFIL.cajera);
    return `<div class="usr-permisos-linea" style="font-size:0.78rem;color:#6b7280;margin-top:3px;">
      <b style="color:#374151;">${esc(textoPerfil(u.perfil))}</b> · ${esc(resumen)}</div>`;
  }

  function boton(u) {
    if (!u || u.rol !== 'staff' || !u.activo) return '';
    return `<button type="button" onclick="window.XaborUsuariosPermisos.abrir('${esc(u.id)}')"
      style="padding:6px 14px;border-radius:8px;border:1px solid #1c1c1c;background:#fff;color:#1c1c1c;cursor:pointer;font-size:0.8rem;font-weight:700;">Permisos</button>`;
  }

  function cerrar() {
    const m = document.getElementById('usr-permisos-modal');
    if (m) m.remove();
  }

  function marcarPerfil(form, perfil) {
    const base = new Set(catalogo.perfiles.find(p => p.clave === perfil)?.permisos || []);
    form.querySelectorAll('input[name="permiso"]').forEach(c => { c.checked = base.has(c.value); });
    const ayuda = form.querySelector('[data-ayuda-perfil]');
    if (ayuda) ayuda.textContent = catalogo.perfiles.find(p => p.clave === perfil)?.ayuda || '';
  }

  async function abrir(usuarioId) {
    cerrar();
    const u = (window.__usrListaPermisos || []).find(x => String(x.id) === String(usuarioId));
    if (!u) return;
    if (!(await pedirCatalogo())) { alert('No se pudo cargar la lista de permisos. Intenta de nuevo.'); return; }
    const tiene = new Set(Array.isArray(u.permisos) ? u.permisos : []);
    const perfil = u.perfil || catalogo.perfilPorOmision || 'cajera';
    const grupo = (tipo, titulo) => {
      const items = catalogo.permisos.filter(p => p.tipo === tipo);
      if (!items.length) return '';
      return `<fieldset style="border:none;padding:0;margin:0 0 14px;">
        <legend style="font-size:0.8rem;font-weight:800;color:#555;margin-bottom:6px;">${esc(titulo)}</legend>
        ${items.map(p => `
          <label style="display:flex;gap:10px;align-items:flex-start;padding:8px 0;border-top:1px solid #f0ede6;cursor:pointer;">
            <input type="checkbox" name="permiso" value="${esc(p.clave)}" ${tiene.has(p.clave) ? 'checked' : ''}
              style="width:18px;height:18px;margin-top:2px;flex:0 0 auto;">
            <span><b style="font-size:0.88rem;">${esc(p.texto)}</b>
              <span style="display:block;font-size:0.76rem;color:#777;line-height:1.35;">${esc(p.ayuda || '')}</span></span>
          </label>`).join('')}
      </fieldset>`;
    };
    const fondo = document.createElement('div');
    fondo.id = 'usr-permisos-modal';
    fondo.setAttribute('role', 'dialog');
    fondo.setAttribute('aria-modal', 'true');
    fondo.setAttribute('aria-labelledby', 'usr-permisos-titulo');
    fondo.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.45);z-index:9999;display:flex;align-items:center;justify-content:center;';
    fondo.innerHTML = `
      <form style="background:#fff;border-radius:16px;padding:22px;max-width:460px;width:92%;max-height:90vh;overflow-y:auto;position:relative;">
        <button type="button" data-cerrar aria-label="Cerrar" style="position:absolute;top:12px;right:12px;border:none;background:none;font-size:1.3rem;cursor:pointer;color:#888;">✕</button>
        <div id="usr-permisos-titulo" style="font-size:1.05rem;font-weight:800;margin-bottom:2px;">Permisos de ${esc(u.nombre)}</div>
        <div style="font-size:0.8rem;color:#777;margin-bottom:14px;">Pedidos, cobro y mesas los tiene siempre. Aquí decides qué más puede ver y hacer.</div>
        <label style="font-size:0.8rem;font-weight:800;color:#555;display:block;margin-bottom:4px;" for="usr-permisos-perfil">Perfil</label>
        <select id="usr-permisos-perfil" name="perfil" style="width:100%;padding:9px 12px;border:1px solid #e5e2da;border-radius:8px;font-size:0.9rem;background:#fff;box-sizing:border-box;">
          ${catalogo.perfiles.map(p => `<option value="${esc(p.clave)}" ${p.clave === perfil ? 'selected' : ''}>${esc(p.texto)}</option>`).join('')}
        </select>
        <div data-ayuda-perfil style="font-size:0.76rem;color:#777;margin:6px 0 14px;">${esc(catalogo.perfiles.find(p => p.clave === perfil)?.ayuda || '')}</div>
        ${grupo('pantalla', 'Pantallas')}
        ${grupo('accion', 'Acciones')}
        <div style="font-size:0.76rem;color:#777;margin-bottom:12px;">Menú, configuración y usuarios son solo del administrador. Si tiene el panel abierto, los cambios se ven al recargar.</div>
        <div data-feedback role="status" style="font-size:0.85rem;margin-bottom:10px;"></div>
        <button type="submit" style="background:#1c1c1c;color:#fff;border:none;border-radius:8px;padding:11px 24px;font-size:0.9rem;font-weight:700;cursor:pointer;width:100%;">Guardar permisos</button>
      </form>`;
    document.body.appendChild(fondo);
    const form = fondo.querySelector('form');
    fondo.addEventListener('click', e => { if (e.target === fondo) cerrar(); });
    form.querySelector('[data-cerrar]').addEventListener('click', cerrar);
    form.querySelector('select[name="perfil"]').addEventListener('change', e => marcarPerfil(form, e.target.value));
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const fb = form.querySelector('[data-feedback]');
      const enviar = form.querySelector('button[type="submit"]');
      const cuerpo = {
        perfil: form.querySelector('select[name="perfil"]').value,
        permisos: [...form.querySelectorAll('input[name="permiso"]:checked')].map(c => c.value),
      };
      enviar.disabled = true;
      fb.style.color = '#555';
      fb.textContent = 'Guardando…';
      try {
        const r = await fetch(`/api/admin/usuarios/${encodeURIComponent(u.id)}/permisos`, {
          method: 'PUT', credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo),
        });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.error || 'No se pudieron guardar los permisos');
        cerrar();
        if (typeof window.cargarUsuarios === 'function') window.cargarUsuarios();
      } catch (err) {
        fb.style.color = '#ef4444';
        fb.textContent = err.message;
        enviar.disabled = false;
      }
    });
    const primero = form.querySelector('select[name="perfil"]');
    if (primero) primero.focus();
  }

  document.addEventListener('keydown', e => { if (e.key === 'Escape' && document.getElementById('usr-permisos-modal')) cerrar(); });

  window.XaborUsuariosPermisos = {
    // La lista llega de cargarUsuarios: se guarda para abrir el detalle sin
    // volver a pedirla, y el catálogo se pide una vez para nombrar permisos.
    recordar(lista) { window.__usrListaPermisos = Array.isArray(lista) ? lista : []; return pedirCatalogo(); },
    linea, boton, abrir, textoPerfil,
  };
})();
