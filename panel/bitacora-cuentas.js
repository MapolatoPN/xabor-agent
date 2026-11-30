// ─── Bitácora de cuentas: cambios después de la precuenta (175) ─────────────
//
// Pedido del dueño (30-nov-2026): saber si se modifican las cuentas de mesa
// después de imprimir la precuenta, qué tipo de cambio y quién lo hace, y
// verlo en el momento, no hasta el corte.
//
// Un solo dibujo para dos lugares:
//   · /bitacora-cuentas (bitacora-cuentas.html): en vivo, desde el celular.
//   · El Corte de caja del panel (#corte-bitacora-precuenta): resumen del día
//     con la liga a la vista en vivo. El panel solo llama a
//     cargarBitacoraCorte(fecha, tz); todo lo demás vive aquí.
//
// Los datos los da GET /api/restaurante/bitacora-precuenta (solo admin). Todo
// texto que viene de la base (nombres, platillos, motivos) se escapa: un
// motivo escrito en la caja nunca se interpreta como HTML.
(function () {
  'use strict';

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = (n) => '$' + (Math.round(Number(n || 0) * 100) / 100).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const hora = (iso, tz) => {
    if (!iso) return '';
    try { return new Date(iso).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit', ...(tz ? { timeZone: tz } : {}) }); }
    catch { return new Date(iso).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' }); }
  };
  const pl = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;

  function estilos() {
    if (document.getElementById('bc-estilos')) return;
    const s = document.createElement('style');
    s.id = 'bc-estilos';
    // Colores por variables: el Corte (claro) usa los de aquí y la página en
    // vivo (oscura) los cambia en su .bc.
    s.textContent = `
      .bc { --bc-texto:#1f2937; --bc-sub:#6b7280; --bc-linea:#e5e7eb; --bc-card:#fff; --bc-fondo:#f9fafb;
            --bc-rojo:#dc2626; --bc-rojo-fondo:#fef2f2; --bc-ambar:#b45309; --bc-ambar-fondo:#fffbeb;
            --bc-verde:#047857; --bc-azul:#1d4ed8; color:var(--bc-texto); }
      .bc .bc-titulo { font-size:0.78rem; font-weight:800; text-transform:uppercase; letter-spacing:.5px; color:var(--bc-sub); margin-bottom:12px;
                       display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap; }
      .bc .bc-titulo a { text-transform:none; letter-spacing:0; font-size:0.85rem; color:var(--bc-azul); font-weight:700; text-decoration:none; }
      .bc .bc-fichas { display:flex; gap:10px; flex-wrap:wrap; margin-bottom:12px; }
      .bc .bc-ficha { flex:1; min-width:150px; border-left:4px solid var(--bc-linea); background:var(--bc-fondo); border-radius:8px; padding:9px 12px; }
      .bc .bc-ficha .n { font-size:1.2rem; font-weight:800; }
      .bc .bc-ficha .t { font-size:0.74rem; font-weight:700; color:var(--bc-sub); }
      .bc .bc-ficha .d { font-size:0.76rem; color:var(--bc-sub); }
      .bc .bc-ficha.rojo { border-left-color:var(--bc-rojo); background:var(--bc-rojo-fondo); }
      .bc .bc-ficha.rojo .t, .bc .bc-ficha.rojo .n { color:var(--bc-rojo); }
      .bc .bc-ficha.ambar { border-left-color:var(--bc-ambar); background:var(--bc-ambar-fondo); }
      .bc .bc-ficha.ambar .t, .bc .bc-ficha.ambar .n { color:var(--bc-ambar); }
      .bc .bc-nota { font-size:0.8rem; color:var(--bc-sub); line-height:1.4; margin:0 0 12px; }
      .bc .bc-nota.ambar { color:var(--bc-ambar); background:var(--bc-ambar-fondo); border-radius:8px; padding:8px 10px; }
      .bc .bc-grupo { margin-bottom:12px; }
      .bc .bc-grupo .t { font-size:0.74rem; color:var(--bc-sub); margin-bottom:4px; }
      .bc .bc-grupo .f { display:flex; justify-content:space-between; gap:10px; font-size:0.84rem; padding:2px 0; }
      .bc .bc-cuenta { border:1px solid var(--bc-linea); background:var(--bc-card); border-radius:10px; padding:10px 12px; margin-top:10px; }
      .bc .bc-cuenta.alerta { border-color:var(--bc-rojo); }
      .bc .bc-cab { display:flex; justify-content:space-between; gap:8px; flex-wrap:wrap; align-items:baseline; }
      .bc .bc-mesa { font-weight:900; font-size:1rem; }
      .bc .bc-res { font-size:0.82rem; color:var(--bc-sub); }
      .bc .bc-etq { display:inline-block; font-size:0.7rem; font-weight:800; border-radius:999px; padding:1px 8px; margin:2px 4px 0 0; }
      .bc .bc-etq.rojo { background:var(--bc-rojo-fondo); color:var(--bc-rojo); }
      .bc .bc-etq.ambar { background:var(--bc-ambar-fondo); color:var(--bc-ambar); }
      .bc .bc-etq.gris { background:var(--bc-fondo); color:var(--bc-sub); }
      .bc .bc-pcs { font-size:0.76rem; color:var(--bc-sub); margin-top:4px; }
      .bc .bc-cambio { display:grid; grid-template-columns:auto 1fr auto; gap:2px 10px; padding:7px 0; border-top:1px dashed var(--bc-linea); font-size:0.84rem; margin-top:6px; }
      .bc .bc-cambio .h { color:var(--bc-sub); white-space:nowrap; }
      .bc .bc-cambio .i { font-weight:800; white-space:nowrap; text-align:right; }
      .bc .bc-cambio.baja .i { color:var(--bc-rojo); }
      .bc .bc-cambio.sube .i { color:var(--bc-verde); }
      .bc .bc-cambio .q { grid-column:2 / 4; font-size:0.78rem; color:var(--bc-sub); }
      .bc .bc-cambio .q b { color:var(--bc-texto); }
      .bc .bc-pin { font-size:0.68rem; font-weight:800; color:var(--bc-verde); border:1px solid currentColor; border-radius:4px; padding:0 4px; margin-left:4px; }
      .bc .bc-sinpin { font-size:0.68rem; font-weight:700; color:var(--bc-ambar); margin-left:4px; }
      .bc .bc-mas { margin-top:10px; font-size:0.82rem; }
      .bc .bc-mas button { background:none; border:0; color:var(--bc-azul); font-weight:700; cursor:pointer; padding:4px 0; font-size:0.82rem; }
      .bc .bc-vacio { color:var(--bc-sub); font-size:0.85rem; padding:6px 0; }
    `;
    document.head.appendChild(s);
  }

  function relevante(c) {
    const a = c.alertas || {};
    return a.bajas > 0 || a.cerradaPorMenos != null || a.liberada || a.sinCerrarMin != null || a.cierreTardioMin != null;
  }

  function etiquetas(c) {
    const a = c.alertas || {};
    const e = [];
    if (a.cerradaPorMenos != null) e.push(`<span class="bc-etq rojo">Cerrada ${money(-a.cerradaPorMenos)} abajo de su precuenta</span>`);
    if (a.liberada) e.push('<span class="bc-etq rojo">Liberada sin cobrar</span>');
    if (a.sinCerrarMin != null) e.push(`<span class="bc-etq ambar">Sin cerrar · precuenta hace ${a.sinCerrarMin} min</span>`);
    if (a.cierreTardioMin != null) e.push(`<span class="bc-etq ambar">Se cerró ${a.cierreTardioMin} min después de la precuenta</span>`);
    if (a.bajas > 0 && a.cerradaPorMenos == null && !a.liberada) e.push(`<span class="bc-etq gris">${pl(a.bajas, 'cambio que baja', 'cambios que bajan')}</span>`);
    return e.join('');
  }

  function quienTexto(x) {
    const quien = x.quien ? `<b>${esc(x.quien)}</b>` : '<b>Sin registro</b>';
    const sesion = x.sesion ? ` en la sesión de ${esc(x.sesion)}` : '';
    const pin = x.identificado ? '<span class="bc-pin" title="Dio su nombre y su PIN">PIN</span>'
      : (x.efecto === 'baja' ? '<span class="bc-sinpin" title="Quedó a nombre de la sesión abierta: no dio PIN">sin PIN</span>' : '');
    const autorizo = x.autorizo && x.autorizo !== x.quien ? ` · autorizó ${esc(x.autorizo)}` : '';
    return `${quien}${sesion}${pin}${autorizo}`;
  }

  function cambioHTML(x, tz) {
    const signo = x.efecto === 'baja' ? '−' : (x.efecto === 'sube' ? '+' : '');
    const importe = x.importe != null && x.importe !== 0 ? `${signo}${money(x.importe)}` : '';
    const cant = x.cantidad != null && x.tipo !== 'descuento_aplicado' && x.tipo !== 'descuento_quitado' ? `${esc(x.cantidad)}× ` : '';
    const que = x.que ? ` · ${cant}${esc(x.que)}` : '';
    const motivo = x.motivo ? ` · ${esc(x.motivo)}` : '';
    return `<div class="bc-cambio ${esc(x.efecto)}">
      <span class="h">${esc(hora(x.at, tz))} <small>(+${esc(x.minutosTrasPrecuenta)} min)</small></span>
      <span>${esc(x.texto)}${que}</span>
      <span class="i">${importe}</span>
      <span class="q">${quienTexto(x)}${motivo}</span>
    </div>`;
  }

  function cuentaHTML(c, tz, { soloBajas = false } = {}) {
    const a = c.alertas || {};
    const pcs = (c.precuentas || []).map(p =>
      `${esc(p.folio)} ${esc(hora(p.at, tz))} ${money(p.total)}${p.tipo === 'division' ? ' (por persona)' : ''}${p.por ? ` · ${esc(p.por)}` : ''}`).join(' · ');
    let estado;
    if (c.estado === 'cerrada') {
      estado = `Cerrada ${esc(hora(c.cerradaAt, tz))} en ${money(c.totalCerrado)}${c.cerro ? ` · ${esc(c.cerro)}` : ''}${c.cerroSesion ? ` (sesión de ${esc(c.cerroSesion)})` : ''}`;
    } else if (c.estado === 'abierta') {
      estado = 'Abierta';
    } else {
      estado = `Liberada ${esc(hora(c.cerradaAt, tz))}${c.cerro ? ` · ${esc(c.cerro)}` : ''}`;
    }
    const precuenta = c.maxPrecuenta != null ? ` · precuenta ${money(c.maxPrecuenta)}` : '';
    const cambios = (c.cambios || []).filter(x => !soloBajas || x.efecto === 'baja');
    const alerta = a.cerradaPorMenos != null || a.liberada;
    return `<div class="bc-cuenta${alerta ? ' alerta' : ''}">
      <div class="bc-cab"><span class="bc-mesa">Mesa ${esc(c.mesa)}</span><span class="bc-res">${estado}${precuenta}</span></div>
      <div>${etiquetas(c)}</div>
      ${pcs ? `<div class="bc-pcs">Precuentas: ${pcs}${c.mesero ? ` · Mesero: ${esc(c.mesero)}` : ''}</div>` : ''}
      ${cambios.length ? cambios.map(x => cambioHTML(x, tz)).join('') : '<div class="bc-vacio">Sin cambios después de la precuenta.</div>'}
    </div>`;
  }

  /**
   * Dibuja la bitácora en `cont`.
   *   compacto  → el bloque del Corte: resumen, por persona y solo las
   *               cuentas con algo que revisar (sus cambios que bajan).
   *   enlace    → URL de la vista en vivo (título con liga).
   */
  function pintar(cont, d, { tz = null, compacto = false, enlace = null, verTodas = false } = {}) {
    estilos();
    cont.classList.add('bc');
    const r = d.resumen || {};
    const cuentas = Array.isArray(d.cuentas) ? d.cuentas : [];
    const zona = tz || d.timezone || null;
    const titulo = `<div class="bc-titulo"><span>Cambios después de la precuenta</span>${enlace ? `<a href="${esc(enlace)}" target="_blank" rel="noopener">Ver en vivo ↗</a>` : ''}</div>`;
    if (!cuentas.length) {
      cont.innerHTML = titulo + '<div class="bc-vacio">Ninguna precuenta impresa este día.</div>';
      return;
    }
    const porMenos = r.cerradasPorMenos || { num: 0, importe: 0 };
    const bajas = r.bajas || { num: 0, importe: 0 };
    const fichas = `<div class="bc-fichas">
      <div class="bc-ficha${porMenos.num ? ' rojo' : ''}"><div class="t">Cerradas por menos que su precuenta</div>
        <div class="n">${porMenos.num ? money(-porMenos.importe) : '0'}</div><div class="d">${pl(porMenos.num, 'cuenta', 'cuentas')}</div></div>
      <div class="bc-ficha${bajas.num ? ' rojo' : ''}"><div class="t">Cambios que bajan la cuenta</div>
        <div class="n">${bajas.num ? money(bajas.importe) : '0'}</div><div class="d">${pl(bajas.num, 'cambio', 'cambios')} en ${pl(r.cuentasConBajas || 0, 'cuenta', 'cuentas')}</div></div>
      <div class="bc-ficha${r.sinCerrar ? ' ambar' : ''}"><div class="t">Sin cerrar tras la precuenta</div>
        <div class="n">${r.sinCerrar || 0}</div><div class="d">${pl(r.abiertasConPrecuenta || 0, 'abierta', 'abiertas')} con precuenta · ${pl(r.cierresTardios || 0, 'cerrada', 'cerradas')} tarde</div></div>
      <div class="bc-ficha"><div class="t">Cuentas con precuenta</div><div class="n">${r.cuentasConPrecuenta || 0}</div>
        <div class="d">${r.liberadas ? `${pl(r.liberadas, 'liberada', 'liberadas')} sin cobrar` : 'ninguna liberada'}</div></div>
    </div>`;
    const sinPin = (bajas.num || 0) - (r.identificados || 0);
    const nota = !d.identificarActivo
      ? `<p class="bc-nota ambar">Por ahora cada cambio queda a nombre de la sesión abierta en la caja${sinPin > 0 ? ` (${pl(sinPin, 'cambio', 'cambios')} sin PIN)` : ''}. Para saber quién fue: crea un usuario con PIN para cada cajera (Configuración › Usuarios › «Mesero o cajera») y pide que se encienda «quién hace el cambio» en esta sucursal.</p>`
      : (sinPin > 0 ? `<p class="bc-nota">${pl(sinPin, 'cambio quedó', 'cambios quedaron')} sin PIN: se hicieron antes de encender «quién hace el cambio» o sobre algo que no salió en la precuenta.</p>` : '');
    const grupo = (lista, etiqueta) => (Array.isArray(lista) && lista.length) ? `<div class="bc-grupo"><div class="t">${etiqueta}</div>
      ${lista.map(g => `<div class="f"><span>${esc(g.clave)} <span style="color:var(--bc-sub);">· ${g.num}</span></span><b>${money(g.importe)}</b></div>`).join('')}</div>` : '';
    const grupos = `<div style="display:flex;gap:18px;flex-wrap:wrap;">
      <div style="flex:1;min-width:220px;">${grupo(r.porPersona, 'Quién bajó cuentas (cambios · importe)')}</div>
      <div style="flex:1;min-width:220px;">${grupo(r.porTipo, 'Por tipo de cambio')}</div></div>`;
    const conAlgo = cuentas.filter(relevante)
      // Lo más grave primero: cerradas por menos y liberadas, luego sin cerrar.
      .sort((a, b) => (Number(b.alertas.cerradaPorMenos != null || b.alertas.liberada) - Number(a.alertas.cerradaPorMenos != null || a.alertas.liberada))
        || (Number(b.alertas.sinCerrarMin != null) - Number(a.alertas.sinCerrarMin != null))
        || (new Date(b.primeraPrecuentaAt) - new Date(a.primeraPrecuentaAt)));
    const lista = verTodas ? [...cuentas].sort((a, b) => new Date(b.primeraPrecuentaAt) - new Date(a.primeraPrecuentaAt)) : conAlgo;
    const cuerpo = lista.length
      ? lista.map(c => cuentaHTML(c, zona, { soloBajas: compacto })).join('')
      : '<div class="bc-vacio">Ninguna cuenta cambió después de su precuenta. 👍</div>';
    const resto = cuentas.length - conAlgo.length;
    const mas = compacto ? ''
      : `<div class="bc-mas"><button type="button" data-bc-ver-todas="${verTodas ? '0' : '1'}">${verTodas ? 'Ver solo las que cambiaron' : (resto === 1 ? 'Ver también la que no cambió' : `Ver también las ${resto} sin cambios`)}</button></div>`;
    cont.innerHTML = titulo + fichas + nota + grupos + cuerpo + (resto > 0 || verTodas ? mas : '');
  }

  // ─── Corte de caja del panel ───────────────────────────────────────────────
  // El panel llama esto al pintar el corte del día. Si la sesión no es de
  // administrador o el negocio no tiene Mesas, el bloque no se muestra.
  async function cargarBitacoraCorte(fecha, tz) {
    const cont = document.getElementById('corte-bitacora-precuenta');
    if (!cont) return;
    let d = null;
    try {
      const r = await fetch(`/api/restaurante/bitacora-precuenta?fecha=${encodeURIComponent(fecha || '')}`, { credentials: 'same-origin' });
      d = r.ok ? await r.json() : null;
    } catch { d = null; }
    if (!d) { cont.style.display = 'none'; cont.innerHTML = ''; return; }
    // Cambiaron de día mientras cargaba: este resultado ya no es el que se ve.
    if (typeof CORTE_FECHA !== 'undefined' && fecha && CORTE_FECHA !== fecha) return;
    cont.style.display = '';
    pintar(cont, d, { tz, compacto: true, enlace: `/bitacora-cuentas?fecha=${encodeURIComponent(d.fecha)}` });
  }

  window.BitacoraCuentas = { pintar, money, hora, esc };
  window.cargarBitacoraCorte = cargarBitacoraCorte;
})();
