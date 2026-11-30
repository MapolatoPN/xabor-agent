// Asistente del restaurante, Fase 4: la pestaña «Asistente» de Reportes.
//
// Pedido del dueño del 27-nov-2026: las recomendaciones en pantalla, «no
// cuadros grandes de texto, sino algo más estético», y dentro de Reportes,
// «ya que la información viene de ahí». La maqueta aprobada es la v7.
//
// Arriba, «Cómo va el día»: la venta de hoy hasta esta hora contra el mismo
// día de la semana pasada, y la venta por hora de los dos días. Abajo, lo que
// eligió la revisión de la mañana, una tarjeta por aviso: su título corto, la
// cifra grande, una gráfica pequeña y «qué hacer». El texto largo, los
// números y la tabla van detrás de «Ver números».
//
// Mejora 3 (28-nov-2026): con su bandera, «Cómo va el día» cambia con la
// hora: antes de abrir enseña el cierre de ayer y lo que se espera hoy;
// después del cierre, el resumen del día; un día que no abre, el cierre de
// ayer. Con ventas en curso, igual que siempre (pintarDia).
//
// Mejora 4 (29-nov-2026): con su bandera, la línea «3 de 14 cosas revisadas»
// pasa a ser el botón «Revisé 12 cosas · 3 avisos», que abre (nace cerrada)
// la lista de lo que revisó: lo que muestra, lo que encontró y no muestra con
// su porqué, lo que salió sin novedad y lo que no pudo revisar. La nota del
// orden la calcula el servidor con las tarjetas que de verdad salieron.
//
// Fase 5 (30-nov-2026): con su bandera, debajo de las tarjetas, la caja
// «Pregúntale al asistente»: un campo y 3 o 4 preguntas sugeridas. La IA solo
// elige una consulta de una lista cerrada; los números los cuenta Xabor con
// las ventas de esta sucursal (src/asistenteRestaurante/preguntas.js). Sin IA
// o con la IA en su tope, solo funcionan las sugeridas.
//
// Los datos los arma el servidor (src/asistenteRestaurante/pantalla.js) y
// solo para quien puede verlos: administrador de la sucursal, con el asistente
// encendido, «Mostrar en Reportes» y en la lista de quién lo ve. Si no,
// responde { activo: false } y la pestaña no aparece. Todo se pinta con
// textContent: ningún texto de la base se interpreta como HTML.
(function (global) {
  'use strict';

  const RUTA = '/api/admin/asistente-restaurante/pantalla';
  const RUTA_PREGUNTAS = '/api/admin/asistente-restaurante/preguntas';
  const MINUTOS_ESTADO = 10;       // cada cuánto se vuelve a preguntar si se ve la pestaña
  const MINUTOS_REFRESCO = 5;      // «Cómo va el día» se actualiza solo mientras se ve
  const MINUTOS_SUGERIDAS = 30;    // las preguntas sugeridas cambian poco en el día
  const LARGO_PREGUNTA = 200;      // el mismo tope que el servidor
  const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  const MESES_CORTOS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
  const SVG = 'http://www.w3.org/2000/svg';

  // Íconos de trazo (24×24). Son constantes: nunca llevan datos de la base.
  const ICONOS = {
    reloj: ['M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0 -18', 'M12 7v5l3 3'],
    chispa: ['M16 18a2 2 0 0 1 2 2a2 2 0 0 1 2 -2a2 2 0 0 1 -2 -2a2 2 0 0 1 -2 2zm0 -12a2 2 0 0 1 2 2a2 2 0 0 1 2 -2a2 2 0 0 1 -2 -2a2 2 0 0 1 -2 2zm-7 12a6 6 0 0 1 6 -6a6 6 0 0 1 -6 -6a6 6 0 0 1 -6 6a6 6 0 0 1 6 6z'],
    sube: ['M12 19V5', 'M18 11l-6 -6l-6 6'],
    baja: ['M12 5v14', 'M18 13l-6 6l-6 -6'],
    control: ['M5 21v-16a2 2 0 0 1 2 -2h10a2 2 0 0 1 2 2v16l-3 -2l-2 2l-2 -2l-2 2l-2 -2l-3 2', 'M9 7h6', 'M9 11h6', 'M13 15h2'],
    ventas: ['M3 17l6 -6l4 4l8 -8', 'M14 7h7v7'],
    clientes: ['M9 3a4 4 0 1 0 0 8a4 4 0 1 0 0 -8', 'M3 21v-2a4 4 0 0 1 4 -4h4a4 4 0 0 1 4 4v2', 'M16 3.13a4 4 0 0 1 0 7.75', 'M21 21v-2a4 4 0 0 0 -3 -3.85'],
    menu: ['M4 19h16', 'M4 15c0 -4.4 3.6 -8 8 -8s8 3.6 8 8', 'M12 4v3'],
    flecha: ['M5 12h14', 'M13 18l6 -6', 'M13 6l6 6'],
    util: ['M7 11v8a1 1 0 0 1 -1 1h-2a1 1 0 0 1 -1 -1v-7a1 1 0 0 1 1 -1h3a4 4 0 0 0 4 -4v-1a2 2 0 0 1 4 0v5h3a2 2 0 0 1 2 2l-1 5a2 3 0 0 1 -2 2h-7a3 3 0 0 1 -3 -3'],
    noUtil: ['M7 13v-8a1 1 0 0 0 -1 -1h-2a1 1 0 0 0 -1 1v7a1 1 0 0 0 1 1h3a4 4 0 0 1 4 4v1a2 2 0 0 0 4 0v-5h3a2 2 0 0 0 2 -2l-1 -5a2 3 0 0 0 -2 -2h-7a3 3 0 0 0 -3 3'],
    abajo: ['M6 9l6 6l6 -6'],
  };

  const E = {
    estado: null, estadoEn: 0, pidiendoEstado: null,
    cont: null, datos: null, cargando: false, error: '', temporizador: null,
    abiertos: new Set(), quitados: new Set(), errores: new Map(),
    revisadoAbierto: false, // Mejora 4: la lista «qué revisé» nace cerrada
    // Fase 5: «Pregúntale al asistente». `vista` es lo que manda el servidor
    // al abrir (sugeridas y si se puede escribir); `respuesta`, la última.
    preg: { vista: null, en: 0, apagada: false, fallo: '', pidiendo: null, preguntando: false, pendiente: '', respuesta: null, error: '', borrador: '', abierto: false },
  };

  // Quien entra directo a #reportes/asistente llega antes de saber si puede
  // ver la pestaña (nace oculta): el panel le diría «No tienes acceso». Este
  // archivo corre antes del arranque, así que la dirección pasa a Ventas
  // (#reportes) y, ya confirmada la pestaña, se le lleva a donde iba.
  let destinoInicial = global.location && global.location.hash === '#reportes/asistente';
  if (destinoInicial) { try { global.history.replaceState(null, '', '#reportes'); } catch { destinoInicial = false; } }

  const $ = (id) => global.document.getElementById(id);

  // ─── Formato ────────────────────────────────────────────────────────────
  const dinero = (n) => `$${Math.round(Number(n) || 0).toLocaleString('es-MX')}`;
  const entero = (n) => Math.round(Number(n) || 0).toLocaleString('es-MX');
  function valor(v, formato) {
    if (v === null || v === undefined || v === '') return '—';
    if (formato === 'texto') return String(v);
    const n = Number(v);
    if (!Number.isFinite(n)) return String(v);
    if (formato === 'dinero') return dinero(n);
    if (formato === 'pct') return `${(Math.round(n * 10) / 10).toLocaleString('es-MX')} %`;
    if (formato === 'decimal') return (Math.round(n * 100) / 100).toLocaleString('es-MX');
    // Mejora 2: un cambio en pesos con su signo.
    if (formato === 'cambio') return `${n < 0 ? '−' : '+'}${dinero(Math.abs(n))}`;
    return entero(n);
  }
  function partes(f) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(f || ''));
    return m ? { a: Number(m[1]), m: Number(m[2]), d: Number(m[3]) } : null;
  }
  const fechaCorta = (f) => { const p = partes(f); return p ? `${p.d} ${MESES_CORTOS[p.m - 1]}` : ''; };
  function fechaLarga(f) {
    const p = partes(f);
    if (!p) return '';
    const dia = DIAS[new Date(Date.UTC(p.a, p.m - 1, p.d, 12)).getUTCDay()];
    return `${dia[0].toUpperCase()}${dia.slice(1)} ${p.d} de ${MESES[p.m - 1]}`;
  }
  // «$6 mil», «$850»: la escala de la gráfica de horas.
  const escala = (n) => (n >= 1000 ? `$${(Math.round(n / 100) / 10).toLocaleString('es-MX')} mil` : dinero(n));
  function textoRevisar(r) {
    if (!r || !r.numero) return '';
    const cuando = fechaCorta(r.el);
    const hoy = r.valor === null || r.valor === undefined ? '' : ` (hoy: ${valor(r.valor, r.formato)})`;
    return `Para revisar${cuando ? ` el ${cuando}` : ''}: ${r.numero}${hoy}.`;
  }

  // ─── DOM ────────────────────────────────────────────────────────────────
  function el(tag, clase, texto) {
    const n = global.document.createElement(tag);
    if (clase) n.className = clase;
    if (texto !== undefined && texto !== null) n.textContent = String(texto);
    return n;
  }
  function icono(nombre, tam = 18) {
    const s = global.document.createElementNS(SVG, 'svg');
    s.setAttribute('width', String(tam)); s.setAttribute('height', String(tam));
    s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('fill', 'none'); s.setAttribute('stroke', 'currentColor');
    s.setAttribute('stroke-width', '2'); s.setAttribute('stroke-linecap', 'round'); s.setAttribute('stroke-linejoin', 'round');
    s.setAttribute('aria-hidden', 'true');
    for (const d of ICONOS[nombre] || []) { const p = global.document.createElementNS(SVG, 'path'); p.setAttribute('d', d); s.appendChild(p); }
    return s;
  }
  function boton(clase, contenido, alClic, etiqueta) {
    const b = el('button', clase);
    b.type = 'button';
    for (const c of [].concat(contenido)) b.appendChild(typeof c === 'string' ? global.document.createTextNode(c) : c);
    if (etiqueta) { b.setAttribute('aria-label', etiqueta); b.title = etiqueta; }
    b.addEventListener('click', alClic);
    return b;
  }

  function estilos() {
    if ($('asp-estilos')) return;
    const s = el('style');
    s.id = 'asp-estilos';
    s.textContent = `
.asp { display:flex; flex-direction:column; gap:16px; max-width:1040px; color:#1A1D23; }
.asp-cabeza { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:10px; }
.asp-fecha { font-size:0.9rem; font-weight:600; color:#374151; }
.asp-chips { display:flex; flex-wrap:wrap; gap:8px; }
.asp-chip { display:inline-flex; align-items:center; gap:6px; background:#fff; border:1px solid #E9ECEF; border-radius:9999px; padding:5px 11px; font-size:0.75rem; color:#374151; }
.asp-chip svg { color:#6B7280; } .asp-chip.ia svg { color:#C2410C; }
.asp-caja { background:#fff; border:1px solid #E9ECEF; border-radius:16px; }
.asp-dia { padding:20px; display:flex; flex-wrap:wrap; gap:24px; }
.asp-dia-num { flex:1 1 230px; min-width:0; display:flex; flex-direction:column; gap:10px; }
.asp-rotulo { font-size:0.8rem; font-weight:600; color:#6B7280; }
.asp-venta { display:flex; flex-wrap:wrap; align-items:center; gap:10px; }
.asp-venta-num { font-size:2.2rem; font-weight:800; letter-spacing:-0.03em; line-height:1; font-variant-numeric:tabular-nums; }
.asp-pildora { display:inline-flex; align-items:center; gap:4px; border-radius:9999px; padding:5px 10px; font-size:0.8rem; font-weight:700; }
.asp-pildora.sube { background:#ECFDF5; color:#047857; } .asp-pildora.baja { background:#FEF2F2; color:#B91C1C; } .asp-pildora.igual { background:#F3F4F6; color:#374151; }
.asp-antes { font-size:0.82rem; color:#374151; }
.asp-mini { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:8px; }
.asp-mini > div { background:#F8F9FA; border-radius:12px; padding:10px 12px; display:flex; flex-direction:column; gap:2px; min-width:0; }
.asp-mini span { font-size:0.75rem; color:#6B7280; } .asp-mini b { font-size:1.15rem; font-weight:700; font-variant-numeric:tabular-nums; }
.asp-nota { font-size:0.75rem; color:#6B7280; }
.asp-sub { font-size:0.75rem; font-weight:700; letter-spacing:0.06em; text-transform:uppercase; color:#1D4ED8; }
.asp-espera { display:flex; flex-wrap:wrap; align-items:baseline; gap:4px 10px; }
.asp-espera-num { font-size:1.65rem; font-weight:800; letter-spacing:-0.02em; line-height:1; font-variant-numeric:tabular-nums; }
.asp-horas { flex:1.3 1 300px; min-width:0; margin:0; display:flex; flex-direction:column; gap:8px; }
.asp-horas-cab { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:8px; }
.asp-leyenda { display:flex; gap:12px; font-size:0.75rem; color:#374151; }
.asp-leyenda span { display:inline-flex; align-items:center; gap:6px; }
.asp-leyenda i { width:10px; height:10px; border-radius:3px; display:inline-block; }
.asp-graf-horas { position:relative; height:150px; border-bottom:1px solid #DEE2E6; }
.asp-graf-horas .asp-guia { position:absolute; left:0; right:0; border-top:1px dashed #EEF0F2; }
.asp-graf-horas .asp-eje { position:absolute; left:0; font-size:0.68rem; color:#6B7280; }
.asp-barras { position:absolute; left:44px; right:0; bottom:0; top:14px; display:flex; align-items:flex-end; gap:4px; }
.asp-par { flex:1 1 0; height:100%; display:flex; align-items:flex-end; justify-content:center; gap:2px; min-width:0; }
.asp-par i { display:block; width:42%; max-width:14px; border-radius:4px 4px 0 0; }
.asp-etiquetas-horas { display:flex; gap:4px; padding-left:44px; }
.asp-etiquetas-horas span { flex:1 1 0; text-align:center; font-size:0.68rem; color:#6B7280; min-width:0; }
.asp-titulo { display:flex; flex-wrap:wrap; align-items:baseline; justify-content:space-between; gap:8px; }
.asp-titulo h2 { margin:0; font-size:1.05rem; font-weight:800; }
.asp-tarjeta { padding:16px 18px; display:flex; flex-direction:column; gap:10px; }
.asp-fila { display:flex; flex-wrap:wrap; align-items:center; gap:14px; }
.asp-icono { flex:none; width:40px; height:40px; border-radius:12px; display:inline-flex; align-items:center; justify-content:center; }
.asp-que { flex:1 1 180px; min-width:0; display:flex; flex-direction:column; gap:3px; }
.asp-etiqueta { font-size:0.68rem; font-weight:700; letter-spacing:0.06em; text-transform:uppercase; }
.asp-que h3 { margin:0; font-size:1rem; font-weight:700; overflow-wrap:anywhere; }
.asp-cifra { display:flex; flex-direction:column; align-items:flex-end; gap:2px; text-align:right; }
.asp-cifra b { font-size:1.5rem; font-weight:800; letter-spacing:-0.02em; font-variant-numeric:tabular-nums; }
.asp-cifra span { font-size:0.75rem; color:#6B7280; }
.asp-serie { display:flex; align-items:flex-end; gap:3px; height:46px; }
.asp-serie i { display:block; width:8px; border-radius:3px 3px 0 0; background:#D1D5DB; }
.asp-aa { width:120px; display:flex; flex-direction:column; gap:6px; }
.asp-aa > div { height:10px; background:#F1F3F5; border-radius:9999px; }
.asp-aa > div > i { display:block; height:10px; border-radius:9999px; }
.asp-aa span { font-size:0.68rem; color:#6B7280; }
.asp-caras { display:flex; align-items:center; padding-right:6px; }
.asp-caras span { width:30px; height:30px; margin-right:-6px; border-radius:9999px; border:2px solid #fff; font-size:0.68rem; font-weight:700; display:inline-flex; align-items:center; justify-content:center; }
.asp-caras span.mas { background:#F3F4F6; color:#374151; }
.asp-datos { display:flex; flex-wrap:wrap; gap:6px; margin:0; padding:0; list-style:none; }
.asp-datos li { background:#F8F9FA; border-radius:9999px; padding:3px 10px; font-size:0.75rem; color:#374151; font-variant-numeric:tabular-nums; overflow-wrap:anywhere; }
.asp-accion { display:flex; flex-wrap:wrap; align-items:center; gap:6px; border-top:1px solid #F1F3F5; padding-top:6px; }
.asp-accion > svg { flex:none; color:#C2410C; }
.asp-hacer { flex:1 1 220px; min-width:0; font-size:0.82rem; color:#374151; }
.asp-op { width:44px; height:44px; border:0; background:transparent; border-radius:10px; color:#6B7280; display:inline-flex; align-items:center; justify-content:center; cursor:pointer; }
.asp-op:hover { background:#F3F4F6; }
.asp-op[aria-pressed="true"] { background:#FFF4EF; color:#C2410C; }
.asp-ir { min-height:44px; border:1px solid #FED7C3; background:#FFF4EF; color:#C2410C; border-radius:10px; font:inherit; font-size:0.82rem; font-weight:700; display:inline-flex; align-items:center; gap:4px; cursor:pointer; padding:0 12px; }
.asp-ir:hover { background:#FFE8DC; }
.asp-ver { min-height:44px; border:0; background:transparent; color:#C2410C; font:inherit; font-size:0.82rem; font-weight:600; display:inline-flex; align-items:center; gap:2px; cursor:pointer; padding:0 6px; }
.asp-ver svg { transition:transform .15s; } .asp-ver[aria-expanded="true"] svg { transform:rotate(180deg); }
.asp-detalle { border-top:1px solid #F1F3F5; padding-top:10px; display:flex; flex-direction:column; gap:10px; font-size:0.82rem; color:#374151; }
.asp-detalle p { margin:0; line-height:1.45; }
.asp-numeros { display:grid; grid-template-columns:repeat(auto-fill,minmax(150px,1fr)); gap:8px; }
.asp-numeros > div { background:#F8F9FA; border-radius:10px; padding:8px 10px; display:flex; flex-direction:column; gap:2px; min-width:0; }
.asp-numeros span { font-size:0.72rem; color:#6B7280; } .asp-numeros b { font-size:0.95rem; font-variant-numeric:tabular-nums; }
.asp-tabla-env { overflow-x:auto; }
.asp-tabla { width:100%; border-collapse:collapse; font-size:0.8rem; }
.asp-tabla th { text-align:left; font-size:0.72rem; color:#6B7280; font-weight:700; padding:6px 8px; border-bottom:1px solid #F1F3F5; }
.asp-tabla td { padding:6px 8px; border-bottom:1px solid #F8F9FA; vertical-align:top; overflow-wrap:anywhere; }
.asp-tabla .n { text-align:right; white-space:nowrap; font-variant-numeric:tabular-nums; }
.asp-callar { align-self:flex-start; min-height:44px; background:#fff; border:1px solid #E9ECEF; border-radius:10px; padding:0 14px; font:inherit; font-size:0.8rem; color:#374151; cursor:pointer; }
.asp-error { color:#B91C1C; font-size:0.78rem; }
.asp-vacio { padding:22px; text-align:center; color:#6B7280; font-size:0.88rem; display:flex; flex-direction:column; align-items:center; gap:10px; }
.asp-reintentar { min-height:44px; background:#fff; border:1px solid #DEE2E6; border-radius:10px; padding:0 16px; font:inherit; font-weight:600; cursor:pointer; }
.asp-tope { background:#FFFBEB; border:1px solid #FDE68A; color:#92400E; border-radius:12px; padding:10px 14px; font-size:0.8rem; }
.asp-pie { font-size:0.75rem; color:#6B7280; }
.asp-g-control .asp-icono { background:#FEF3C7; color:#92400E; } .asp-g-control .asp-etiqueta { color:#92400E; }
.asp-g-ventas .asp-icono { background:#EFF6FF; color:#1D4ED8; } .asp-g-ventas .asp-etiqueta { color:#1D4ED8; }
.asp-g-clientes .asp-icono { background:#F3E8FF; color:#6B21A8; } .asp-g-clientes .asp-etiqueta { color:#6B21A8; }
.asp-g-menu .asp-icono { background:#ECFDF5; color:#047857; } .asp-g-menu .asp-etiqueta { color:#047857; }
.asp-titulo.con-lista { align-items:center; justify-content:flex-start; gap:8px 12px; }
.asp-revise { min-height:44px; box-sizing:border-box; background:#fff; border:1px solid #CED4DA; border-radius:9999px; padding:0 14px; font:inherit; font-size:0.8rem; font-weight:600; color:#1A1D23; display:inline-flex; align-items:center; gap:6px; cursor:pointer; }
.asp-revise:hover { border-color:#9CA3AF; }
.asp-revise svg { transition:transform .15s; } .asp-revise[aria-expanded="true"] svg { transform:rotate(180deg); }
.asp-revisado { padding:20px; display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:20px 32px; }
.asp-revisado[hidden] { display:none; }
.asp-col { display:flex; flex-direction:column; gap:20px; min-width:0; }
.asp-rv-grupo { display:flex; flex-direction:column; gap:8px; min-width:0; }
.asp-rv-grupo h3 { margin:0; display:flex; align-items:center; gap:8px; font-size:0.85rem; font-weight:700; }
.asp-cuenta { background:#F1F3F5; border-radius:9999px; padding:1px 8px; font-size:0.75rem; font-weight:700; color:#374151; font-variant-numeric:tabular-nums; }
.asp-lista { list-style:none; margin:0; padding:0; display:flex; flex-direction:column; gap:7px; }
.asp-lista li { display:flex; gap:8px; align-items:flex-start; font-size:0.82rem; line-height:1.4; overflow-wrap:anywhere; }
.asp-lista li svg { flex:none; margin-top:2px; }
.asp-por { color:#6B7280; }
.asp-nada { margin:0; font-size:0.82rem; color:#6B7280; }
.asp-pie-lista { grid-column:1 / -1; margin:0; font-size:0.75rem; line-height:1.5; color:#6B7280; border-top:1px solid #F1F3F5; padding-top:12px; }
.asp-oculto { position:absolute; width:1px; height:1px; overflow:hidden; clip:rect(0 0 0 0); white-space:nowrap; }
.asp-preg { padding:16px 18px; display:flex; flex-direction:column; gap:12px; }
.asp-preg-cab { display:flex; align-items:center; gap:12px; }
.asp-preg-cab .asp-icono { background:#FFF4EF; color:#C2410C; }
.asp-preg-cab > div { display:flex; flex-direction:column; gap:2px; min-width:0; }
.asp-preg-cab h2 { margin:0; font-size:1.05rem; font-weight:800; }
.asp-campo { display:flex; gap:8px; margin:0; }
.asp-campo input { flex:1 1 auto; min-width:0; min-height:44px; box-sizing:border-box; border:1px solid #CED4DA; border-radius:12px; padding:0 14px; font:inherit; font-size:0.9rem; color:#1A1D23; background:#fff; }
.asp-campo input:focus { outline:2px solid #FDBA74; outline-offset:1px; border-color:#C2410C; }
.asp-campo input:disabled { background:#F8F9FA; color:#6B7280; }
.asp-preguntar { flex:none; min-height:44px; border:0; border-radius:12px; background:#C2410C; color:#fff; font:inherit; font-size:0.88rem; font-weight:700; padding:0 18px; cursor:pointer; }
.asp-preguntar:hover { background:#9A3412; } .asp-preguntar:disabled { opacity:.55; cursor:default; }
.asp-sug { display:flex; flex-wrap:wrap; align-items:center; gap:8px; }
.asp-sug > span { font-size:0.75rem; color:#6B7280; }
.asp-sug button { min-height:44px; box-sizing:border-box; background:#fff; border:1px solid #E9ECEF; border-radius:9999px; padding:0 14px; font:inherit; font-size:0.8rem; color:#374151; cursor:pointer; text-align:left; }
.asp-sug button:hover { border-color:#FED7C3; background:#FFF4EF; color:#9A3412; } .asp-sug button:disabled { opacity:.55; cursor:default; }
.asp-pregunto { margin:0; font-size:0.78rem; color:#6B7280; overflow-wrap:anywhere; }
.asp-respuesta h3:focus { outline:none; }
.asp-frase { margin:0; font-size:0.88rem; line-height:1.45; color:#374151; overflow-wrap:anywhere; }
.asp-cifra b.baja { color:#B91C1C; } .asp-cifra b.sube { color:#047857; }
.asp-calcule { flex:1 1 220px; min-width:0; font-size:0.75rem; color:#6B7280; }
.asp-numeros small { font-size:0.72rem; color:#6B7280; }
.asp-hgraf { display:flex; align-items:flex-end; gap:3px; height:78px; }
.asp-hgraf > div { flex:1 1 0; min-width:0; height:100%; display:flex; flex-direction:column; align-items:center; justify-content:flex-end; gap:3px; }
.asp-hgraf i { display:block; width:70%; max-width:18px; border-radius:4px 4px 0 0; background:#D1D5DB; }
.asp-hgraf i.top { background:var(--color-brand, #FF6B35); }
.asp-hgraf span { font-size:0.65rem; color:#6B7280; }
.asp-pensando { padding:16px 18px; font-size:0.85rem; color:#6B7280; }
@media (max-width: 600px) {
  .asp-dia { padding:16px; gap:18px; } .asp-venta-num { font-size:1.9rem; }
  .asp-tarjeta { padding:14px; } .asp-cifra { align-items:flex-start; text-align:left; }
  .asp-revisado { padding:16px; display:flex; flex-direction:column; gap:18px; }
  .asp-col { display:contents; }
  .asp-preg { padding:14px; } .asp-preguntar { padding:0 14px; }
}
`;
    global.document.head.appendChild(s);
  }

  // ─── ¿Se ve la pestaña? ─────────────────────────────────────────────────
  function puedePreguntar() {
    // ROL y MODULOS son del panel (index.html); el permiso de verdad es del servidor.
    try { return ROL === 'admin' && Array.isArray(MODULOS) && MODULOS.includes('pos'); } catch { return false; }
  }

  function vistaActiva() {
    for (const v of ['asistente', 'ventas', 'productos', 'transacciones', 'ajustes']) {
      const n = $('vista-' + v);
      if (n && n.style.display === 'block') return v;
    }
    return null;
  }

  function aplicarEstado(activo) {
    const b = $('pest-asistente');
    if (!b) return;
    const antes = b.style.display !== 'none';
    b.style.display = activo ? '' : 'none';
    const tab = vistaActiva();
    if (antes !== activo && tab && typeof global.navColocarPestanas === 'function') global.navColocarPestanas(tab);
    // Si se apagó mientras se veía, se vuelve a Ventas.
    if (!activo && tab === 'asistente' && typeof global.bnavTab === 'function') global.bnavTab('ventas');
    const destino = destinoInicial;
    destinoInicial = false;
    if (activo && destino && tab === 'ventas' && typeof global.bnavTab === 'function') global.bnavTab('asistente');
  }

  // `forzar`: sin la memoria de 10 minutos (al guardar la configuración).
  async function revisarPestana({ forzar = false } = {}) {
    if (!puedePreguntar()) { aplicarEstado(false); return false; }
    const fresco = !forzar && E.estado !== null && Date.now() - E.estadoEn < MINUTOS_ESTADO * 60000;
    if (fresco) { aplicarEstado(E.estado); return E.estado; }
    if (E.pidiendoEstado) return E.pidiendoEstado;
    E.pidiendoEstado = (async () => {
      let activo = false;
      try {
        const r = await apiFetch(`${RUTA}?solo=estado`);
        const d = await r.json().catch(() => null);
        activo = !!(r.ok && d && d.activo === true);
        E.estado = activo; E.estadoEn = Date.now();
      } catch {
        activo = E.estado === true; // sin red se conserva lo último que se supo
      } finally {
        E.pidiendoEstado = null;
      }
      aplicarEstado(activo);
      return activo;
    })();
    return E.pidiendoEstado;
  }

  // ─── «Cómo va el día» ───────────────────────────────────────────────────
  function pintarDia(c) {
    // Mejora 3: antes de abrir, después del cierre o en un día que no abre.
    // Con ventas en curso (o sin la bandera) se pinta como siempre.
    if (c && c.version === 2 && (c.momento === 'antes' || c.momento === 'no_abre' || (c.momento === 'cerrado' && c.resumen))) return pintarMomento(c);
    const caja = el('section', 'asp-caja asp-dia');
    caja.setAttribute('aria-label', 'Cómo va el día');
    if (!c) {
      const v = el('div', 'asp-vacio', 'No se pudo leer cómo va el día. Las recomendaciones de abajo sí están al día.');
      v.appendChild(boton('asp-reintentar', 'Reintentar', () => cargar()));
      caja.appendChild(v);
      return caja;
    }
    const izq = el('div', 'asp-dia-num');
    izq.appendChild(el('span', 'asp-rotulo', `Cómo va el día · hasta las ${c.horaCorte}`));
    const venta = el('div', 'asp-venta');
    venta.appendChild(el('span', 'asp-venta-num', dinero(c.actual.venta)));
    if (c.cambioPct !== null && c.cambioPct !== undefined) {
      const tono = c.cambioPct > 0 ? 'sube' : c.cambioPct < 0 ? 'baja' : 'igual';
      const p = el('span', `asp-pildora ${tono}`);
      if (tono !== 'igual') p.appendChild(icono(tono, 14));
      p.appendChild(global.document.createTextNode(`${Math.abs(c.cambioPct).toLocaleString('es-MX')} %`));
      p.setAttribute('aria-label', `${tono === 'sube' ? 'Sube' : tono === 'baja' ? 'Baja' : 'Igual'} ${Math.abs(c.cambioPct).toLocaleString('es-MX')} % contra el ${c.comparadoCon} pasado`);
      venta.appendChild(p);
    }
    izq.appendChild(venta);
    const antes = el('span', 'asp-antes');
    if (c.antes.tickets) {
      antes.appendChild(global.document.createTextNode(`El ${c.comparadoCon} pasado a esta hora: `));
      antes.appendChild(el('b', null, dinero(c.antes.venta)));
    } else antes.textContent = `El ${c.comparadoCon} pasado no hubo ventas a esta hora para comparar.`;
    izq.appendChild(antes);
    const mini = el('div', 'asp-mini');
    const cuadro = (rotulo, ahora, antesTxt) => {
      const d = el('div');
      d.appendChild(el('span', null, rotulo)); d.appendChild(el('b', null, ahora)); d.appendChild(el('span', null, antesTxt));
      return d;
    };
    mini.appendChild(cuadro('Tickets', entero(c.actual.tickets), `antes ${entero(c.antes.tickets)}`));
    mini.appendChild(cuadro('Ticket promedio', c.actual.tickets ? dinero(c.actual.promedio) : '—', `antes ${c.antes.tickets ? dinero(c.antes.promedio) : '—'}`));
    izq.appendChild(mini);
    if (c.actual.grandes) {
      izq.appendChild(el('span', 'asp-nota',
        `Aparte, ${c.actual.grandes === 1 ? '1 pedido grande' : `${entero(c.actual.grandes)} pedidos grandes`} por ${dinero(c.actual.grandesVenta)}: no entra${c.actual.grandes === 1 ? '' : 'n'} en la comparación.`));
    }
    caja.appendChild(izq);
    caja.appendChild(pintarHoras(c));
    return caja;
  }

  // `t` (Mejora 3): otros rótulos para la misma gráfica (el cierre de ayer).
  function pintarHoras(c, t = {}) {
    const fig = el('figure', 'asp-horas');
    const cab = el('div', 'asp-horas-cab');
    cab.appendChild(el('figcaption', 'asp-rotulo', t.titulo || 'Venta por hora'));
    const ley = el('div', 'asp-leyenda');
    const muestra = (color, txt) => { const s = el('span'); const i = el('i'); i.style.background = color; s.appendChild(i); s.appendChild(global.document.createTextNode(txt)); return s; };
    ley.appendChild(muestra('var(--color-brand, #FF6B35)', t.hoy || 'Hoy'));
    ley.appendChild(muestra('#CBD5E1', t.antes || `${c.comparadoCon[0].toUpperCase()}${c.comparadoCon.slice(1)} pasado`));
    cab.appendChild(ley);
    fig.appendChild(cab);
    const horas = Array.isArray(c.porHora) ? c.porHora : [];
    if (!horas.length) { fig.appendChild(el('div', 'asp-vacio', t.vacio || 'Todavía no hay ventas hoy ni el mismo día de la semana pasada.')); return fig; }
    const max = Math.max(1, ...horas.map((h) => Math.max(Number(h.hoy) || 0, Number(h.antes) || 0)));
    const nombreHoy = t.hoy ? t.hoy.toLowerCase() : 'hoy';
    const nombreAntes = t.antes ? t.antes.toLowerCase() : `${c.comparadoCon} pasado`;
    const graf = el('div', 'asp-graf-horas');
    graf.setAttribute('role', 'img');
    graf.setAttribute('aria-label', `Venta por hora de las ${horas[0].hora} a las ${horas[horas.length - 1].hora}: ${nombreHoy} contra el ${nombreAntes}`);
    const g1 = el('div', 'asp-guia'); g1.style.top = '14px'; graf.appendChild(g1);
    const g2 = el('div', 'asp-guia'); g2.style.top = 'calc(14px + (100% - 14px) / 2)'; graf.appendChild(g2);
    const e1 = el('span', 'asp-eje', escala(max)); e1.style.top = '0'; graf.appendChild(e1);
    const e2 = el('span', 'asp-eje', escala(max / 2)); e2.style.top = 'calc((100% - 14px) / 2)'; graf.appendChild(e2);
    const barras = el('div', 'asp-barras');
    const etiquetas = el('div', 'asp-etiquetas-horas');
    const cada = horas.length > 10 ? 2 : 1;
    horas.forEach((h, i) => {
      const par = el('div', 'asp-par');
      par.title = `${h.hora}:00 · ${nombreHoy} ${h.hoy === null ? 'todavía no' : dinero(h.hoy)} · ${nombreAntes} ${dinero(h.antes)}`;
      const a = el('i'); a.style.background = '#CBD5E1'; a.style.height = `${Math.max(h.antes > 0 ? 2 : 0, (h.antes / max) * 100)}%`;
      const b = el('i'); b.style.background = 'var(--color-brand, #FF6B35)'; b.style.height = h.hoy === null ? '0' : `${Math.max(h.hoy > 0 ? 2 : 0, (h.hoy / max) * 100)}%`;
      par.appendChild(a); par.appendChild(b);
      barras.appendChild(par);
      etiquetas.appendChild(el('span', null, i % cada === 0 ? String(h.hora) : ''));
    });
    graf.appendChild(barras);
    fig.appendChild(graf);
    fig.appendChild(etiquetas);
    return fig;
  }

  // ─── Mejora 3: los otros momentos del día ───────────────────────────────
  // Antes de abrir (o abierto sin ventas), después del cierre y un día que
  // no abre. Las cifras las arma el servidor (encabezado.js); aquí solo se
  // pintan, con textContent.
  const txt = (s) => global.document.createTextNode(s);
  const mayus = (s) => (s ? `${String(s)[0].toUpperCase()}${String(s).slice(1)}` : '');
  const agregar = (padre, ...hijos) => { for (const h of hijos) if (h) padre.appendChild(h); return padre; };
  const pctLegible = (p) => `${Math.abs(p).toLocaleString('es-MX')} %`;

  function pildora(pct, contra) {
    if (pct === null || pct === undefined) return null;
    const tono = pct > 0 ? 'sube' : pct < 0 ? 'baja' : 'igual';
    const p = el('span', `asp-pildora ${tono}`);
    if (tono !== 'igual') p.appendChild(icono(tono, 14));
    p.appendChild(txt(pctLegible(pct)));
    p.setAttribute('aria-label', `${tono === 'sube' ? 'Sube' : tono === 'baja' ? 'Baja' : 'Igual'} ${pctLegible(pct)} contra ${contra}`);
    return p;
  }

  function miniCifras(actual, antes) {
    const mini = el('div', 'asp-mini');
    const cuadro = (rotulo, ahora, antesTxt) => {
      const d = el('div');
      d.appendChild(el('span', null, rotulo)); d.appendChild(el('b', null, ahora)); d.appendChild(el('span', null, antesTxt));
      return d;
    };
    mini.appendChild(cuadro('Tickets', entero(actual.tickets), `antes ${entero(antes.tickets)}`));
    mini.appendChild(cuadro('Ticket promedio', actual.tickets ? dinero(actual.promedio) : '—', `antes ${antes.tickets ? dinero(antes.promedio) : '—'}`));
    return mini;
  }

  function notaGrandes(x) {
    if (!x || !x.grandes) return null;
    return el('span', 'asp-nota',
      `Aparte, ${x.grandes === 1 ? '1 pedido grande' : `${entero(x.grandes)} pedidos grandes`} por ${dinero(x.grandesVenta)}: no entra${x.grandes === 1 ? '' : 'n'} en la comparación.`);
  }

  // El cierre de ayer (o del último día con ventas) contra el mismo día de la semana anterior.
  function bloqueAyer(izq, a) {
    if (!a) { izq.appendChild(el('span', 'asp-antes', 'No hubo ventas en los últimos 7 días.')); return; }
    izq.appendChild(el('span', 'asp-sub', a.esAyer ? `Ayer cerró · ${a.dia}` : `Último día con ventas · ${a.dia} ${fechaCorta(a.fecha)}`));
    const venta = el('div', 'asp-venta');
    venta.appendChild(el('span', 'asp-venta-num', dinero(a.actual.venta)));
    agregar(venta, pildora(a.cambioPct, `el ${a.comparadoCon} anterior`));
    izq.appendChild(venta);
    const antes = el('span', 'asp-antes');
    if (a.antes.tickets) { antes.appendChild(txt(`El ${a.comparadoCon} anterior: `)); antes.appendChild(el('b', null, dinero(a.antes.venta))); }
    else antes.textContent = `El ${a.comparadoCon} anterior no hubo ventas para comparar.`;
    izq.appendChild(antes);
    izq.appendChild(miniCifras(a.actual, a.antes));
    agregar(izq, notaGrandes(a.actual));
  }

  // Lo que se espera hoy: el promedio de los últimos días iguales, su rango y las horas pico.
  function bloqueEsperado(c) {
    const e = c.esperado;
    const fig = el('figure', 'asp-horas');
    const cab = el('div', 'asp-horas-cab');
    cab.appendChild(el('figcaption', 'asp-rotulo', `Hoy se espera · ${c.dia}`));
    fig.appendChild(cab);
    if (!e) { fig.appendChild(el('div', 'asp-vacio', `Todavía no hay suficientes ${c.plural || 'días iguales'} con ventas para estimar.`)); return fig; }
    const marca = 'var(--color-brand, #FF6B35)';
    if (e.pico) {
      const ley = el('div', 'asp-leyenda');
      const muestra = (color, t) => { const s = el('span'); const i = el('i'); i.style.background = color; s.appendChild(i); s.appendChild(txt(t)); return s; };
      ley.appendChild(muestra(marca, 'Horas pico'));
      ley.appendChild(muestra('#CBD5E1', 'Resto del día'));
      cab.appendChild(ley);
    }
    const fila = el('div', 'asp-espera');
    fila.appendChild(el('span', 'asp-espera-num', dinero(e.venta)));
    fila.appendChild(el('span', 'asp-antes',
      `promedio de ${e.dias >= 4 ? 'los últimos 4' : `${entero(e.dias)} de los últimos 4`} ${e.plural} · de ${dinero(e.min)} a ${dinero(e.max)}`));
    fig.appendChild(fila);
    const datos = el('ul', 'asp-datos');
    datos.appendChild(el('li', null, `≈ ${entero(e.tickets)} tickets`));
    if (e.pico) datos.appendChild(el('li', null, `Más venta de ${e.pico.desde} a ${e.pico.hasta}`));
    fig.appendChild(datos);
    const horas = Array.isArray(e.porHora) ? e.porHora : [];
    if (!horas.length) return fig;
    const max = Math.max(1, ...horas.map((h) => Number(h.venta) || 0));
    const graf = el('div', 'asp-graf-horas');
    graf.style.height = '112px';
    graf.setAttribute('role', 'img');
    graf.setAttribute('aria-label', `Venta esperada por hora de las ${horas[0].hora} a las ${horas[horas.length - 1].hora}${e.pico ? `, más alta de ${e.pico.desde} a ${e.pico.hasta}` : ''}`);
    const g1 = el('div', 'asp-guia'); g1.style.top = '14px'; graf.appendChild(g1);
    const g2 = el('div', 'asp-guia'); g2.style.top = 'calc(14px + (100% - 14px) / 2)'; graf.appendChild(g2);
    const e1 = el('span', 'asp-eje', escala(max)); e1.style.top = '0'; graf.appendChild(e1);
    const e2 = el('span', 'asp-eje', escala(max / 2)); e2.style.top = 'calc((100% - 14px) / 2)'; graf.appendChild(e2);
    const barras = el('div', 'asp-barras');
    const etiquetas = el('div', 'asp-etiquetas-horas');
    const cada = horas.length > 10 ? 2 : 1;
    horas.forEach((h, i) => {
      const par = el('div', 'asp-par');
      par.title = `${h.hora}:00 · se esperan ${dinero(h.venta)}${h.pico ? ' · hora pico' : ''}`;
      const b = el('i');
      b.style.width = '60%'; b.style.maxWidth = '22px';
      b.style.background = h.pico ? marca : '#CBD5E1';
      b.style.height = `${Math.max(h.venta > 0 ? 2 : 0, (h.venta / max) * 100)}%`;
      par.appendChild(b);
      barras.appendChild(par);
      etiquetas.appendChild(el('span', null, i % cada === 0 ? String(h.hora) : ''));
    });
    graf.appendChild(barras);
    fig.appendChild(graf);
    fig.appendChild(etiquetas);
    return fig;
  }

  function pintarMomento(c) {
    const caja = el('section', 'asp-caja asp-dia');
    caja.dataset.momento = c.momento;
    const izq = el('div', 'asp-dia-num');
    const s = c.estado || {};
    if (c.momento === 'antes') {
      caja.setAttribute('aria-label', 'Antes de abrir');
      const rotulo = s.tipo === 'antes_de_abrir' ? `Antes de abrir${s.abre ? ` · abre a las ${s.abre}` : ''}`
        : s.tipo === 'abierto_sin_ventas' ? `${s.desde ? `Abierto desde las ${s.desde}` : 'Abierto'} · todavía sin ventas`
          : 'Todavía no hay ventas hoy';
      izq.appendChild(el('span', 'asp-rotulo', rotulo));
      bloqueAyer(izq, c.ayer);
      caja.appendChild(izq);
      caja.appendChild(bloqueEsperado(c));
      return caja;
    }
    if (c.momento === 'no_abre') {
      caja.setAttribute('aria-label', 'Hoy no abre');
      const p = s.proximo;
      izq.appendChild(el('span', 'asp-rotulo', `Hoy no abre${p ? ` · ${p.esManana ? 'mañana' : `el ${p.dia}`} abre a las ${p.apertura}` : ''}`));
      bloqueAyer(izq, c.ayer);
      caja.appendChild(izq);
      if (c.ayer) {
        caja.appendChild(pintarHoras({ porHora: c.ayer.porHora, comparadoCon: c.ayer.comparadoCon }, {
          titulo: c.ayer.esAyer ? 'Venta por hora de ayer' : `Venta por hora del ${c.ayer.dia}`,
          hoy: c.ayer.esAyer ? 'Ayer' : mayus(c.ayer.dia),
          antes: `${mayus(c.ayer.comparadoCon)} anterior`,
          vacio: 'No hubo ventas ese día ni el de la semana anterior.',
        }));
      }
      return caja;
    }
    // Después del cierre: el resumen del día completo.
    const r = c.resumen;
    caja.setAttribute('aria-label', 'Resumen del día');
    izq.appendChild(el('span', 'asp-rotulo', `Resumen del día${s.cerro ? ` · cerró a las ${s.cerro}` : ''}`));
    const venta = el('div', 'asp-venta');
    venta.appendChild(el('span', 'asp-venta-num', dinero(r.actual.venta)));
    agregar(venta, pildora(r.cambioPct, `el ${r.comparadoCon} pasado`));
    izq.appendChild(venta);
    if (!r.actual.tickets && !r.actual.grandes) izq.appendChild(el('span', 'asp-antes', 'Hoy no hubo ventas.'));
    const antes = el('span', 'asp-antes');
    if (r.antes.tickets) { antes.appendChild(txt(`El ${r.comparadoCon} pasado: `)); antes.appendChild(el('b', null, dinero(r.antes.venta))); }
    else antes.textContent = `El ${r.comparadoCon} pasado no hubo ventas para comparar.`;
    izq.appendChild(antes);
    if (c.esperado) {
      const esp = el('span', 'asp-antes');
      esp.appendChild(txt('Lo esperado: '));
      esp.appendChild(el('b', null, dinero(c.esperado.venta)));
      const p = r.contraEsperadoPct;
      if (p !== null && p !== undefined) esp.appendChild(txt(` · ${p === 0 ? 'igual' : `${pctLegible(p)} ${p > 0 ? 'arriba' : 'abajo'}`}`));
      izq.appendChild(esp);
    }
    izq.appendChild(miniCifras(r.actual, r.antes));
    agregar(izq, notaGrandes(r.actual));
    caja.appendChild(izq);
    caja.appendChild(pintarHoras({ porHora: r.porHora, comparadoCon: r.comparadoCon }));
    return caja;
  }

  // ─── Las tarjetas ───────────────────────────────────────────────────────
  function pintarGrafica(t) {
    const g = t.grafica;
    if (!g) return null;
    if (g.tipo === 'serie' && Array.isArray(g.valores) && g.valores.length) {
      const max = Math.max(1, ...g.valores.map((x) => Number(x) || 0));
      const d = el('div', 'asp-serie');
      d.setAttribute('role', 'img');
      d.setAttribute('aria-label', `${g.etiqueta || 'Por semana'}: ${g.valores.map((x) => valor(x, g.formato)).join(', ')}; la última es esta semana`);
      d.title = `${g.etiqueta || 'Por semana'} (la última es esta semana)`;
      g.valores.forEach((x, i) => {
        const b = el('i');
        b.style.height = `${Math.max(2, Math.round(((Number(x) || 0) / max) * 46))}px`;
        if (i === g.valores.length - 1) b.style.background = 'currentColor';
        d.appendChild(b);
      });
      // La última barra va del color de la tarjeta.
      d.style.color = t.grupo === 'control' ? '#92400E' : '#1D4ED8';
      return d;
    }
    if (g.tipo === 'antesAhora') {
      const max = Math.max(Number(g.antes) || 0, Number(g.ahora) || 0, 1);
      const [ea, eb] = Array.isArray(g.etiquetas) ? g.etiquetas : ['Antes', 'Ahora'];
      const d = el('div', 'asp-aa');
      d.setAttribute('role', 'img');
      d.setAttribute('aria-label', `${ea}: ${valor(g.antes, g.formato)}; ${eb}: ${valor(g.ahora, g.formato)}`);
      d.title = `${ea}: ${valor(g.antes, g.formato)} · ${eb}: ${valor(g.ahora, g.formato)}`;
      const barra = (v, color) => { const f = el('div'); const i = el('i'); i.style.width = `${Math.max(2, Math.round(((Number(v) || 0) / max) * 100))}%`; i.style.background = color; f.appendChild(i); return f; };
      d.appendChild(barra(g.antes, '#CBD5E1'));
      d.appendChild(barra(g.ahora, 'var(--color-brand, #FF6B35)'));
      d.appendChild(el('span', null, 'antes · ahora'));
      return d;
    }
    if (g.tipo === 'iniciales' && Array.isArray(g.iniciales) && g.iniciales.length) {
      const d = el('div', 'asp-caras');
      d.setAttribute('role', 'img');
      d.setAttribute('aria-label', `${g.iniciales.length + (Number(g.mas) || 0)} clientes`);
      const tintas = t.grupo === 'clientes' ? ['#F3E8FF', '#6B21A8'] : ['#EFF6FF', '#1D4ED8'];
      for (const ini of g.iniciales) {
        const s = el('span', null, String(ini).slice(0, 2));
        s.style.background = tintas[0]; s.style.color = tintas[1];
        d.appendChild(s);
      }
      if (Number(g.mas) > 0) d.appendChild(el('span', 'mas', `+${entero(g.mas)}`));
      return d;
    }
    return null;
  }

  function pintarDetalle(t) {
    const d = el('div', 'asp-detalle');
    d.id = `asp-det-${t.id}`;
    if (t.titulo) d.appendChild(el('p', null, t.titulo));
    if (t.explicacion) d.appendChild(el('p', null, t.explicacion));
    const det = t.detalle || {};
    if (Array.isArray(det.numeros) && det.numeros.length) {
      const g = el('div', 'asp-numeros');
      for (const n of det.numeros) {
        const c = el('div');
        c.appendChild(el('span', null, n.etiqueta || ''));
        c.appendChild(el('b', null, valor(n.valor, n.formato)));
        g.appendChild(c);
      }
      d.appendChild(g);
    }
    const tab = det.tabla;
    if (tab && Array.isArray(tab.columnas) && Array.isArray(tab.filas) && tab.filas.length) {
      const env = el('div', 'asp-tabla-env');
      const tabla = el('table', 'asp-tabla');
      const cab = el('tr');
      tab.columnas.forEach((c, i) => { const th = el('th', (tab.formatos || [])[i] && tab.formatos[i] !== 'texto' ? 'n' : null, c); cab.appendChild(th); });
      const thead = el('thead'); thead.appendChild(cab); tabla.appendChild(thead);
      const tbody = el('tbody');
      for (const f of tab.filas) {
        const tr = el('tr');
        (Array.isArray(f) ? f : []).forEach((x, i) => {
          const formato = (tab.formatos || [])[i] || (typeof x === 'number' ? 'entero' : 'texto');
          tr.appendChild(el('td', formato !== 'texto' ? 'n' : null, valor(x, formato)));
        });
        tbody.appendChild(tr);
      }
      tabla.appendChild(tbody);
      env.appendChild(tabla);
      d.appendChild(env);
    }
    if (det.nota) d.appendChild(el('p', 'asp-nota', det.nota));
    const rev = textoRevisar(t.revisar);
    if (rev) d.appendChild(el('p', 'asp-nota', rev));
    if (t.redactadoConIA) d.appendChild(el('p', 'asp-nota', 'El texto lo redactó la IA; los números son los de Xabor.'));
    d.appendChild(boton('asp-callar', 'No avisar de esto', () => opinar(t, 'no_avisar')));
    return d;
  }

  function pintarTarjeta(t) {
    if (E.quitados.has(t.id)) {
      const q = el('div', 'asp-caja asp-vacio', 'Listo: no te volveré a avisar de esto. Si cambias de idea, lo vuelves a encender en Configuración › Asistente.');
      q.setAttribute('role', 'status');
      return q;
    }
    const a = el('article', `asp-caja asp-tarjeta asp-g-${t.grupo || 'ventas'}`);
    a.dataset.aviso = t.id;
    const fila = el('div', 'asp-fila');
    const ic = el('span', 'asp-icono'); ic.appendChild(icono(t.grupo || 'ventas', 20)); fila.appendChild(ic);
    const que = el('div', 'asp-que');
    que.appendChild(el('span', 'asp-etiqueta', t.etiqueta || ''));
    que.appendChild(el('h3', null, t.encabezado));
    fila.appendChild(que);
    if (t.cifra) {
      const c = el('div', 'asp-cifra');
      c.appendChild(el('b', null, t.cifra));
      if (t.sub) c.appendChild(el('span', null, t.sub));
      fila.appendChild(c);
    }
    const g = pintarGrafica(t);
    if (g) fila.appendChild(g);
    a.appendChild(fila);
    // Mejora 2: hasta 3 cifras chicas (el total del negocio, el día o la hora
    // donde se concentra, si es venta nueva o de otro canal).
    if (Array.isArray(t.datos) && t.datos.length) {
      const ul = el('ul', 'asp-datos');
      ul.setAttribute('aria-label', 'Datos del aviso');
      for (const x of t.datos.slice(0, 3)) ul.appendChild(el('li', null, String(x)));
      a.appendChild(ul);
    }

    const acc = el('div', 'asp-accion');
    // Sin recomendación (no hubo datos para una concreta): sin flecha ni texto.
    if (t.sugerencia) acc.appendChild(icono('flecha', 16));
    acc.appendChild(el('span', 'asp-hacer', t.sugerencia || ''));
    // Mejora 1: el botón que abre la pantalla con los datos del aviso.
    if (t.accion && t.accion.etiqueta && ABRIR[t.accion.destino]) {
      const ir = boton('asp-ir', [String(t.accion.etiqueta), icono('flecha', 14)], () => abrirAccion(t));
      ir.dataset.accion = String(t.accion.clave || '');
      acc.appendChild(ir);
    }
    const op = (opinion, nombreIcono, etiqueta) => {
      const b = boton('asp-op', icono(nombreIcono), () => opinar(t, opinion), etiqueta);
      b.setAttribute('aria-pressed', t.opinion === opinion ? 'true' : 'false');
      return b;
    };
    acc.appendChild(op('util', 'util', 'Útil'));
    acc.appendChild(op('no_util', 'noUtil', 'No útil'));
    const abierto = E.abiertos.has(t.id);
    const ver = boton('asp-ver', [t.grupo === 'clientes' ? 'Ver quiénes' : 'Ver números', icono('abajo', 16)], () => {
      if (E.abiertos.has(t.id)) E.abiertos.delete(t.id); else E.abiertos.add(t.id);
      pintar();
    });
    ver.setAttribute('aria-expanded', abierto ? 'true' : 'false');
    ver.setAttribute('aria-controls', `asp-det-${t.id}`);
    acc.appendChild(ver);
    a.appendChild(acc);
    const err = E.errores.get(t.id);
    if (err) { const p = el('p', 'asp-error', err); p.setAttribute('role', 'alert'); a.appendChild(p); }
    if (abierto) a.appendChild(pintarDetalle(t));
    return a;
  }

  async function opinar(t, opinion) {
    E.errores.delete(t.id);
    try {
      const r = await apiFetch(`${RUTA}/avisos/${encodeURIComponent(t.id)}/opinion`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ opinion }),
      });
      const d = await r.json().catch(() => null);
      if (!r.ok) throw new Error((d && d.error) || 'No se pudo guardar.');
      t.opinion = opinion;
      if (opinion === 'no_avisar') { E.quitados.add(t.id); E.abiertos.delete(t.id); }
    } catch (e) {
      E.errores.set(t.id, `No se guardó: ${e.message || 'intenta de nuevo'}`);
    }
    pintar();
  }

  // ─── Mejora 1: el botón de cada tarjeta ─────────────────────────────────
  // Solo ABRE una pantalla que ya existe, con los datos del aviso puestos; ahí
  // la persona revisa y confirma. Nada se manda ni se guarda desde aquí, salvo
  // la nota de que se pulsó (para saber qué botones sirven). Las variables que
  // se tocan (HIST, AJ_FECHA, TND) son del panel (index.html).
  const PANTALLAS = { campanas: 'Campañas', menu: 'Menú', productos: 'Reportes › Productos', tienda: 'Promociones', ajustes: 'Correcciones', historial: 'Historial' };
  const fechaValida = (f) => typeof f === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(f);
  const ir = (tab) => { global.bnavTab(tab); return true; };

  const ABRIR = {
    campanas(t, d) {
      const C = global.XaborCampanasWa;
      if (!C || typeof C.prepararDesdeAviso !== 'function') return false;
      C.prepararDesdeAviso(d.segmento
        ? { segmento: d.segmento, nombre: d.nombre, sugerencia: d.sugerencia }
        : { aviso: t.id, cuantos: d.cuantos, nombre: d.nombre, sugerencia: d.sugerencia });
      return ir('campanas');
    },
    menu(t, d) {
      if (Number.isSafeInteger(d.producto) && typeof global.tndEditarEnMenu === 'function') { global.tndEditarEnMenu(d.producto); return true; }
      return ir('menu');
    },
    productos(t, d) {
      const R = global.XaborReportes;
      if (!R || typeof R.preparar !== 'function' || !R.preparar(d)) return false;
      const fd = $('fecha-desde'); const fh = $('fecha-hasta');
      if (fd) fd.value = d.desde;
      if (fh) fh.value = d.hasta;
      global.document.querySelectorAll('.btn-periodo').forEach((b) => b.classList.remove('activo'));
      return ir('productos');
    },
    ajustes(t, d) {
      if (!fechaValida(d.fecha)) return false;
      AJ_FECHA = d.fecha;
      return ir('ajustes');
    },
    historial(t, d) {
      if (!fechaValida(d.desde) || !fechaValida(d.hasta)) return false;
      HIST.periodo = 'rango'; HIST.desde = d.desde; HIST.hasta = d.hasta;
      HIST.filtro = ['todas', 'no_venta'].includes(d.filtro) ? d.filtro : 'todas';
      const hd = $('hist-desde'); const hh = $('hist-hasta');
      if (hd) hd.value = d.desde;
      if (hh) hh.value = d.hasta;
      global.document.querySelectorAll('.hist-periodo').forEach((b) => b.classList.remove('activo'));
      return ir('historial');
    },
    tienda(t, d) {
      if (typeof global.tndEditarPromo !== 'function') return false;
      TND.seccion = 'promociones';
      const viejo = $('tnd-form-promo');
      ir('tienda');
      nuevaPromocion(viejo, d);
      return true;
    },
  };

  // Promociones se pinta cuando llega su lista: se espera el formulario nuevo
  // (no el de una visita anterior), se abre «+ Nueva promoción» y se marcan
  // los días, las categorías o el horario del aviso. Si tarda, se queda en
  // Promociones y la persona la crea a mano.
  async function nuevaPromocion(viejo, d) {
    const hasta = Date.now() + 10000;
    let cont = null;
    while (Date.now() < hasta) {
      const c = $('tnd-form-promo');
      if (c && c !== viejo && c.isConnected) { cont = c; break; }
      await new Promise((r) => global.setTimeout(r, 100));
    }
    if (!cont) return;
    await global.tndEditarPromo(null);
    if (!$('pr-participa')) return;
    const dias = Array.isArray(d.dias) ? d.dias.filter((x) => Number.isInteger(x) && x >= 0 && x <= 6) : [];
    if (dias.length) cont.querySelectorAll('.pr-dia').forEach((x) => { x.checked = dias.includes(Number(x.value)); });
    const cats = Array.isArray(d.categorias) ? d.categorias.filter((x) => Number.isSafeInteger(x)) : [];
    if (cats.length) {
      $('pr-participa').value = 'categorias';
      if (typeof global.tndPromoParticipa === 'function') global.tndPromoParticipa();
      cont.querySelectorAll('.pr-cat').forEach((x) => { x.checked = cats.includes(Number(x.value)); });
    }
    const hora = (h) => typeof h === 'string' && /^\d{2}:\d{2}$/.test(h);
    if (hora(d.horaInicio) && hora(d.horaFin) && $('pr-hini') && $('pr-hfin')) { $('pr-hini').value = d.horaInicio; $('pr-hfin').value = d.horaFin; }
    try { cont.scrollIntoView({ block: 'start', behavior: 'smooth' }); } catch { /* sin desplazamiento */ }
  }

  function abrirAccion(t) {
    const a = t.accion || {};
    const destino = a.destino;
    E.errores.delete(t.id);
    const disponible = typeof global.navTabDisponible === 'function' && global.navTabDisponible(destino);
    if (!ABRIR[destino] || !disponible) {
      E.errores.set(t.id, `No tienes acceso a ${PANTALLAS[destino] || 'esa pantalla'} en esta sucursal.`);
      pintar();
      return;
    }
    // La nota de que se pulsó: sin esperarla. Si falla, la pantalla se abre igual.
    try {
      apiFetch(`${RUTA}/avisos/${encodeURIComponent(t.id)}/accion`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accion: a.clave }),
      }).catch(() => {});
    } catch { /* sin red */ }
    let abierta = false;
    try { abierta = ABRIR[destino](t, a.datos && typeof a.datos === 'object' ? a.datos : {}); } catch { abierta = false; }
    if (!abierta) {
      E.errores.set(t.id, `No se pudo abrir ${PANTALLAS[destino]}. Recarga la página e intenta otra vez.`);
      pintar();
    }
  }

  // ─── Mejora 4: qué revisé ───────────────────────────────────────────────
  // Íconos de cada grupo, como en la maqueta: punto azul (te muestro), raya
  // gris (no te muestro), palomita verde (sin novedad) y aviso ámbar (no pude).
  function marca(tipo) {
    const s = global.document.createElementNS(SVG, 'svg');
    s.setAttribute('width', '14'); s.setAttribute('height', '14'); s.setAttribute('viewBox', '0 0 24 24');
    s.setAttribute('aria-hidden', 'true');
    const p = (d) => { const n = global.document.createElementNS(SVG, 'path'); n.setAttribute('d', d); s.appendChild(n); };
    if (tipo === 'muestro') {
      s.setAttribute('fill', '#1D4ED8');
      const c = global.document.createElementNS(SVG, 'circle');
      c.setAttribute('cx', '12'); c.setAttribute('cy', '12'); c.setAttribute('r', '5');
      s.appendChild(c);
      return s;
    }
    s.setAttribute('fill', 'none'); s.setAttribute('stroke-linecap', 'round'); s.setAttribute('stroke-linejoin', 'round');
    if (tipo === 'noMuestro') { s.setAttribute('stroke', '#6B7280'); s.setAttribute('stroke-width', '2.5'); p('M7 12h10'); }
    else if (tipo === 'sinNovedad') { s.setAttribute('stroke', '#047857'); s.setAttribute('stroke-width', '2.5'); p('M5 12l5 5l9 -10'); }
    else { s.setAttribute('stroke', '#B45309'); s.setAttribute('stroke-width', '2.2'); p('M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0 -18'); p('M12 8v5'); p('M12 16.5v.01'); }
    return s;
  }

  const lista = (x) => (Array.isArray(x) ? x.filter((i) => i && typeof i === 'object') : []);

  // La lista que abre «Revisé 12 cosas · 3 avisos». En la computadora, dos
  // columnas: el grupo más largo solo a la derecha y los demás a la izquierda;
  // en el celular, una sola columna en el orden de siempre.
  function pintarRevisado(R) {
    const sec = el('section', 'asp-caja asp-revisado');
    sec.id = 'asp-revisado';
    sec.setAttribute('aria-label', 'Qué revisé');
    sec.hidden = !E.revisadoAbierto;
    const mas = Number.isSafeInteger(R.noMuestroMas) && R.noMuestroMas > 0 ? R.noMuestroMas : 0;
    const grupos = [
      { tipo: 'muestro', nombre: 'Te muestro abajo', items: lista(R.muestro), extra: 0, nada: 'Nada esta vez.' },
      { tipo: 'noMuestro', nombre: 'Encontré y no te muestro', items: lista(R.noMuestro), extra: mas, nada: 'Nada: todo lo que encontré está abajo.' },
      { tipo: 'sinNovedad', nombre: 'Sin novedad', items: lista(R.sinNovedad), extra: 0, nada: 'Nada.' },
      { tipo: 'noPude', nombre: 'No pude revisar', items: lista(R.noPude), extra: 0, nada: 'Nada: hubo datos para todo.' },
    ];
    // «Te muestro abajo» siempre arriba a la izquierda; de los otros tres, el
    // más largo va solo en la columna derecha.
    let largo = 1;
    grupos.forEach((g, i) => { if (i > 1 && g.items.length + g.extra > grupos[largo].items.length + grupos[largo].extra) largo = i; });
    const izq = el('div', 'asp-col');
    const der = el('div', 'asp-col');
    grupos.forEach((g, i) => {
      const caja = el('div', 'asp-rv-grupo');
      caja.style.order = String(i + 1);
      const h = el('h3');
      h.appendChild(global.document.createTextNode(g.nombre));
      h.appendChild(el('span', 'asp-cuenta', entero(g.items.length + g.extra)));
      caja.appendChild(h);
      if (!g.items.length) {
        caja.appendChild(el('p', 'asp-nada', g.nada));
      } else {
        const ul = el('ul', 'asp-lista');
        for (const it of g.items) {
          const li = el('li');
          li.appendChild(marca(g.tipo));
          const s = el('span', null, it.texto || '');
          const por = g.tipo === 'sinNovedad' ? (it.detalle ? ` (${it.detalle})` : '') : (it.porque ? ` · ${it.porque}` : '');
          if (por) { s.appendChild(global.document.createTextNode(' ')); s.appendChild(el('span', 'asp-por', por.trim())); }
          li.appendChild(s);
          ul.appendChild(li);
        }
        caja.appendChild(ul);
        if (g.extra) caja.appendChild(el('p', 'asp-nada', `y ${entero(g.extra)} más`));
      }
      (i === largo ? der : izq).appendChild(caja);
    });
    sec.appendChild(izq);
    if (der.childNodes.length) sec.appendChild(der);
    if (R.lunes) {
      const pie = el('p', 'asp-pie-lista', R.lunes);
      pie.style.order = '5';
      sec.appendChild(pie);
    }
    return sec;
  }

  // ─── Fase 5: «Pregúntale al asistente» ──────────────────────────────────
  // Pone al día lo gastado en la IA (el pie de la pestaña) con lo que
  // devuelve el servidor después de cada pregunta.
  function ponerIA(d) {
    if (!d || !d.ia || !E.datos || !E.datos.ia) return;
    E.datos.ia = { ...E.datos.ia, gastoMesUsd: d.ia.gastoMesUsd, alTope: d.ia.alTope, topeUsd: d.ia.topeUsd };
  }

  async function cargarPreguntas() {
    if (E.preg.pidiendo) return E.preg.pidiendo;
    E.preg.pidiendo = (async () => {
      try {
        const r = await apiFetch(RUTA_PREGUNTAS);
        const d = await r.json().catch(() => null);
        if (!r.ok) throw new Error((d && d.error) || 'No se pudieron leer las preguntas sugeridas.');
        if (!d || !d.activo) { E.preg.vista = null; E.preg.apagada = true; } else {
          E.preg.vista = d; E.preg.en = Date.now(); E.preg.apagada = false;
          ponerIA(d);
        }
        E.preg.fallo = '';
      } catch (e) {
        E.preg.fallo = e instanceof TypeError ? 'Sin conexión: no se pudieron leer las preguntas sugeridas.' : (e.message || 'No se pudieron leer las preguntas sugeridas.');
      } finally {
        E.preg.pidiendo = null;
      }
      pintar();
    })();
    return E.preg.pidiendo;
  }

  // cuerpo: { pregunta } o { sugerida }. `texto` es lo que se enseña mientras piensa.
  async function preguntar(cuerpo, texto) {
    if (E.preg.preguntando) return;
    E.preg.preguntando = true; E.preg.pendiente = texto; E.preg.error = ''; E.preg.abierto = false;
    pintar();
    let ok = false;
    try {
      const r = await apiFetch(RUTA_PREGUNTAS, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo),
      });
      const d = await r.json().catch(() => null);
      if (!r.ok) {
        if (d && d.codigo === 'SUGERIDA_INVALIDA') cargarPreguntas(); // cambió el día: otras sugeridas
        throw new Error((d && d.error) || (r.status === 403 ? 'No tienes acceso al asistente en esta sucursal.' : 'No se pudo contestar. Intenta de nuevo.'));
      }
      E.preg.respuesta = d.respuesta;
      if (E.preg.vista) E.preg.vista = { ...E.preg.vista, ia: d.ia || E.preg.vista.ia, libre: !!d.libre, limite: d.limite || E.preg.vista.limite };
      ponerIA(d);
      if (cuerpo.pregunta !== undefined) E.preg.borrador = '';
      ok = true;
    } catch (e) {
      // Sin red, fetch lanza un TypeError con un texto en inglés.
      E.preg.error = e instanceof TypeError ? 'Sin conexión con el servidor. Intenta de nuevo.' : (e.message || 'No se pudo contestar. Intenta de nuevo.');
    } finally {
      E.preg.preguntando = false; E.preg.pendiente = '';
    }
    pintar();
    if (ok) {
      const t = $('asp-resp-tit');
      if (t) { t.focus({ preventScroll: true }); const a = $('asp-respuesta'); if (a && a.scrollIntoView) a.scrollIntoView({ block: 'nearest' }); }
    }
  }

  // La gráfica de «¿Qué horas…?»: pedidos promedio por hora; las 3 más
  // altas van del color de la marca. Los números exactos van en la lista.
  // (Otro nombre que pintarHoras: dos funciones con el mismo nombre en este
  // archivo y la última pisa a la de «Cómo va el día».)
  function pintarGraficaPregunta(g) {
    if (!Array.isArray(g) || !g.length) return null;
    const max = Math.max(1, ...g.map((x) => Number(x.valor) || 0));
    const d = el('div', 'asp-hgraf');
    d.setAttribute('role', 'img');
    d.setAttribute('aria-label', `Pedidos por hora, promedio por día: ${g.map((x) => `${x.hora}, ${valor(x.valor, 'decimal')}`).join('; ')}`);
    for (const x of g) {
      const c = el('div');
      const b = el('i', x.top ? 'top' : null);
      b.style.height = `${Math.max(2, Math.round(((Number(x.valor) || 0) / max) * 60))}px`;
      c.title = `${x.hora}: ${valor(x.valor, 'decimal')} pedidos`;
      c.appendChild(b);
      c.appendChild(el('span', null, String(x.hora || '').replace(/:00$/, '')));
      d.appendChild(c);
    }
    return d;
  }

  function pintarRespuesta(R) {
    const fuera = R.resultado === 'no_se_puede' || R.resultado === 'tope' || R.resultado === 'error';
    const a = el('article', `asp-caja asp-tarjeta asp-respuesta asp-g-${fuera ? 'control' : 'ventas'}`);
    a.id = 'asp-respuesta';
    a.setAttribute('aria-labelledby', 'asp-resp-tit');
    a.appendChild(el('p', 'asp-pregunto', `Preguntaste: «${R.pregunta || ''}»`));
    const fila = el('div', 'asp-fila');
    const ic = el('span', 'asp-icono'); ic.appendChild(icono(fuera ? 'control' : 'chispa', 20)); fila.appendChild(ic);
    const que = el('div', 'asp-que');
    que.appendChild(el('span', 'asp-etiqueta', fuera ? 'No lo puedo contestar' : R.resultado === 'sin_datos' ? 'Sin ventas' : 'Respuesta'));
    const h = el('h3', null, R.principal || '');
    h.id = 'asp-resp-tit'; h.tabIndex = -1;
    que.appendChild(h);
    fila.appendChild(que);
    if (R.cifra && R.cifra.valor) {
      const c = el('div', 'asp-cifra');
      c.appendChild(el('b', ['sube', 'baja'].includes(R.cifra.tono) ? R.cifra.tono : null, R.cifra.valor));
      if (R.cifra.nota) c.appendChild(el('span', null, R.cifra.nota));
      fila.appendChild(c);
    }
    a.appendChild(fila);
    const g = R.consulta === 'por_hora' ? pintarGraficaPregunta(R.grafica) : null;
    if (g) a.appendChild(g);
    if (R.frase) a.appendChild(el('p', 'asp-frase', R.frase));
    if (R.nota) a.appendChild(el('p', 'asp-nota', R.nota));

    const nums = Array.isArray(R.numeros) ? R.numeros : [];
    if (R.calcule || nums.length) {
      const acc = el('div', 'asp-accion');
      acc.appendChild(el('span', 'asp-calcule', R.calcule || ''));
      if (nums.length) {
        const ver = boton('asp-ver', ['Ver los números', icono('abajo', 16)], () => { E.preg.abierto = !E.preg.abierto; pintar(); });
        ver.setAttribute('aria-expanded', E.preg.abierto ? 'true' : 'false');
        ver.setAttribute('aria-controls', 'asp-resp-det');
        acc.appendChild(ver);
      }
      a.appendChild(acc);
    }
    if (nums.length && E.preg.abierto) {
      const det = el('div', 'asp-detalle');
      det.id = 'asp-resp-det';
      const grid = el('div', 'asp-numeros');
      for (const n of nums) {
        const c = el('div');
        c.appendChild(el('span', null, n.e || ''));
        c.appendChild(el('b', null, n.v === null || n.v === undefined ? '—' : String(n.v)));
        if (n.a) c.appendChild(el('small', null, String(n.a)));
        grid.appendChild(c);
      }
      det.appendChild(grid);
      if (R.conIA) det.appendChild(el('p', 'asp-nota', 'El texto lo redactó la IA; los números son los de Xabor.'));
      a.appendChild(det);
    }
    return a;
  }

  // La caja y, debajo, la respuesta. Devuelve los nodos a agregar (o []).
  function pintarPreguntas(D) {
    const P = E.preg;
    if (!D.preguntas || P.apagada) return [];
    const V = P.vista;
    const caja = el('section', 'asp-caja asp-preg');
    caja.setAttribute('aria-labelledby', 'asp-preg-tit');
    const cab = el('div', 'asp-preg-cab');
    const ic = el('span', 'asp-icono'); ic.appendChild(icono('chispa', 20)); cab.appendChild(ic);
    const tt = el('div');
    const h2 = el('h2', null, 'Pregúntale al asistente'); h2.id = 'asp-preg-tit';
    tt.appendChild(h2);
    tt.appendChild(el('span', 'asp-nota', `Contesto con las ventas de esta sucursal; hasta ${entero((V && V.limite) || 30)} preguntas al día.`));
    cab.appendChild(tt);
    caja.appendChild(cab);

    const libre = !!(V && V.libre);
    const form = el('form', 'asp-campo');
    form.setAttribute('role', 'search');
    const lab = el('label', 'asp-oculto', 'Tu pregunta'); lab.htmlFor = 'asp-preg-campo';
    const campo = el('input');
    campo.id = 'asp-preg-campo'; campo.type = 'text'; campo.maxLength = LARGO_PREGUNTA; campo.autocomplete = 'off';
    campo.placeholder = libre ? 'Escribe tu pregunta, por ejemplo: ¿cuánto vendí ayer?' : 'Usa una de las preguntas sugeridas';
    campo.value = P.borrador;
    campo.disabled = !libre || P.preguntando;
    campo.addEventListener('input', () => { P.borrador = campo.value; });
    const enviar = el('button', 'asp-preguntar', P.preguntando ? 'Pensando…' : 'Preguntar');
    enviar.type = 'submit';
    enviar.disabled = !libre || P.preguntando;
    form.appendChild(lab); form.appendChild(campo); form.appendChild(enviar);
    form.addEventListener('submit', (ev) => {
      ev.preventDefault();
      const t = String(campo.value || '').trim();
      if (!t) { P.error = 'Escribe tu pregunta primero.'; pintar(); return; }
      preguntar({ pregunta: t }, t);
    });
    caja.appendChild(form);

    if (V && Array.isArray(V.sugeridas) && V.sugeridas.length) {
      const sug = el('div', 'asp-sug');
      sug.appendChild(el('span', null, 'Prueba con:'));
      for (const s of V.sugeridas) {
        const b = boton(null, String(s.texto || ''), () => preguntar({ sugerida: String(s.id) }, String(s.texto || '')));
        b.dataset.sugerida = String(s.id || '');
        b.disabled = P.preguntando;
        sug.appendChild(b);
      }
      caja.appendChild(sug);
    } else if (!V && P.fallo) {
      const v = el('div', 'asp-sug');
      v.appendChild(el('span', null, P.fallo));
      v.appendChild(boton('asp-reintentar', 'Reintentar', () => cargarPreguntas()));
      caja.appendChild(v);
    } else if (!V) {
      caja.appendChild(el('p', 'asp-nota', 'Cargando las preguntas sugeridas…'));
    }
    if (V && !libre) {
      const ia = V.ia || {};
      // Con la IA encendida, si no se puede escribir es por el tope del mes.
      const p = el('div', 'asp-tope', ia.encendida
        ? `Escribir tu propia pregunta usa la IA, y ya no alcanza el tope de este mes (US$${ia.topeUsd}). Las sugeridas siguen funcionando, con el texto de Xabor y sin costo.`
        : 'Escribir tu propia pregunta necesita «Redactar con IA» (Configuración › Asistente). Las sugeridas funcionan sin ella, sin costo.');
      p.setAttribute('role', 'status');
      caja.appendChild(p);
    }
    if (P.error) { const p = el('p', 'asp-error', P.error); p.setAttribute('role', 'alert'); caja.appendChild(p); }

    const nodos = [caja];
    if (P.preguntando) {
      const w = el('div', 'asp-caja asp-pensando', `Buscando en las ventas: «${P.pendiente}»…`);
      w.setAttribute('role', 'status'); w.setAttribute('aria-busy', 'true');
      nodos.push(w);
    } else if (P.respuesta) {
      nodos.push(pintarRespuesta(P.respuesta));
    }
    return nodos;
  }

  // ─── La pestaña ─────────────────────────────────────────────────────────
  function pintar() {
    const cont = E.cont;
    if (!cont) return;
    // Fase 5: quien está escribiendo su pregunta no pierde el cursor cuando
    // la pestaña se vuelve a pintar (el refresco de cada 5 minutos).
    const activo = global.document.activeElement;
    const cursor = activo && activo.id === 'asp-preg-campo' ? { ini: activo.selectionStart, fin: activo.selectionEnd } : null;
    cont.replaceChildren();
    const raiz = el('div', 'asp');
    if (E.cargando && !E.datos) { raiz.appendChild(el('div', 'asp-caja asp-vacio', 'Cargando el asistente…')); cont.appendChild(raiz); return; }
    if (E.error && !E.datos) {
      const v = el('div', 'asp-caja asp-vacio', E.error);
      v.appendChild(boton('asp-reintentar', 'Reintentar', () => cargar()));
      raiz.appendChild(v); cont.appendChild(raiz); return;
    }
    const D = E.datos;
    if (!D || !D.activo) { raiz.appendChild(el('div', 'asp-caja asp-vacio', 'El asistente no está disponible para ti en esta sucursal.')); cont.appendChild(raiz); return; }

    const cab = el('div', 'asp-cabeza');
    cab.appendChild(el('span', 'asp-fecha', fechaLarga(D.comoVa?.hoy || D.revision?.fecha)));
    const chips = el('div', 'asp-chips');
    if (D.revision) {
      const c = el('span', 'asp-chip');
      c.appendChild(icono('reloj', 14));
      c.appendChild(global.document.createTextNode(D.revision.esHoy
        ? `Revisado hoy${D.revision.hora ? ` a las ${D.revision.hora}` : ''}`
        : `Revisado el ${fechaCorta(D.revision.fecha)}${D.revision.hora ? ` a las ${D.revision.hora}` : ''}`));
      chips.appendChild(c);
    }
    if ((D.tarjetas || []).some((t) => t.redactadoConIA)) {
      const c = el('span', 'asp-chip ia');
      c.appendChild(icono('chispa', 14));
      c.appendChild(global.document.createTextNode('Redactado con IA'));
      chips.appendChild(c);
    }
    cab.appendChild(chips);
    raiz.appendChild(cab);

    raiz.appendChild(pintarDia(D.comoVa));

    // Mejora 4: con su bandera llega `notaOrden` (y `revisado`, salvo en una
    // corrida de antes). Sin ella, la línea de siempre.
    const conLista = Object.prototype.hasOwnProperty.call(D, 'notaOrden');
    const R = conLista && D.revisado && typeof D.revisado === 'object' && D.revision ? D.revisado : null;
    const tit = el('div', R ? 'asp-titulo con-lista' : 'asp-titulo');
    tit.appendChild(el('h2', null, !D.revision || D.revision.esHoy ? 'Lo que vi para hoy' : `Lo que vi el ${fechaCorta(D.revision.fecha)}`));
    if (R) {
      const b = boton('asp-revise', [String(R.titulo || 'Qué revisé'), icono('abajo', 16)], () => {
        E.revisadoAbierto = !E.revisadoAbierto;
        b.setAttribute('aria-expanded', E.revisadoAbierto ? 'true' : 'false');
        const s = $('asp-revisado');
        if (s) s.hidden = !E.revisadoAbierto;
      });
      b.setAttribute('aria-expanded', E.revisadoAbierto ? 'true' : 'false');
      b.setAttribute('aria-controls', 'asp-revisado');
      tit.appendChild(b);
      if (D.notaOrden) tit.appendChild(el('span', 'asp-nota', D.notaOrden));
    } else if (D.revision && conLista) {
      tit.appendChild(el('span', 'asp-nota',
        `${entero((D.tarjetas || []).length)} de ${entero(D.revision.candidatos)} cosas revisadas${D.notaOrden ? ` · ${D.notaOrden}` : ''}`));
    } else if (D.revision) {
      tit.appendChild(el('span', 'asp-nota',
        `${entero((D.tarjetas || []).length)} de ${entero(D.revision.candidatos)} cosas revisadas · ${D.orden === 'decision' ? 'primero lo que pide una decisión' : 'las de control van primero'}`));
    }
    raiz.appendChild(tit);
    if (R) raiz.appendChild(pintarRevisado(R));

    if (!D.revision) {
      raiz.appendChild(el('div', 'asp-caja asp-vacio', 'Todavía no hay revisión. El asistente revisa las ventas cada mañana, entre las 6:00 y las 12:00.'));
    } else if (!(D.tarjetas || []).length) {
      raiz.appendChild(el('div', 'asp-caja asp-vacio', 'Esta vez no encontré nada fuera de lo normal que pase los mínimos.'));
    } else {
      for (const t of D.tarjetas) raiz.appendChild(pintarTarjeta(t));
    }

    for (const n of pintarPreguntas(D)) raiz.appendChild(n);

    if (D.ia && D.ia.alTope) {
      const p = el('div', 'asp-tope', `La IA llegó a su tope de este mes (US$${D.ia.topeUsd}): los textos son los de Xabor, con los mismos números. Puedes subir el tope en Configuración › Asistente.`);
      p.setAttribute('role', 'status');
      raiz.appendChild(p);
    }
    const pie = [`Solo consulta: el asistente nunca cambia nada. Qué revisa y quién lo ve, en Configuración › Asistente.`];
    if (D.ia && D.ia.encendida && D.ia.gastoMesUsd !== null && D.ia.gastoMesUsd !== undefined) {
      pie.push(`IA este mes: US$${Number(D.ia.gastoMesUsd).toFixed(2)} de US$${D.ia.topeUsd}.`);
    }
    raiz.appendChild(el('p', 'asp-pie', pie.join(' ')));
    cont.appendChild(raiz);
    if (cursor) {
      const c = $('asp-preg-campo');
      if (c && !c.disabled) { c.focus({ preventScroll: true }); try { c.setSelectionRange(cursor.ini, cursor.fin); } catch { /* sin selección */ } }
    }
  }

  async function cargar() {
    if (!E.cont || E.cargando) return;
    E.cargando = true; E.error = '';
    if (!E.datos) pintar();
    try {
      const r = await apiFetch(RUTA);
      const d = await r.json().catch(() => null);
      if (!r.ok) throw new Error((d && d.error) || 'No se pudo leer el asistente.');
      E.datos = d;
      E.errores.clear();
      if (!d || !d.activo) { E.estado = false; E.estadoEn = Date.now(); aplicarEstado(false); }
      // Fase 5: con su bandera, las sugeridas se piden aparte (no frenan la pestaña).
      if (d && d.activo && d.preguntas) {
        if (!E.preg.vista || Date.now() - E.preg.en > MINUTOS_SUGERIDAS * 60000) { E.preg.apagada = false; cargarPreguntas(); }
      } else {
        E.preg.vista = null; E.preg.respuesta = null; E.preg.apagada = false;
      }
    } catch (e) {
      E.error = e.message || 'No se pudo leer el asistente.';
      if (E.datos) E.error = '';
    } finally {
      E.cargando = false;
    }
    pintar();
  }

  // Mientras se ve la pestaña, «Cómo va el día» se pone al día solo.
  function programarRefresco() {
    if (E.temporizador) return;
    E.temporizador = global.setInterval(() => {
      if (vistaActiva() !== 'asistente' || global.document.hidden) return;
      cargar();
    }, MINUTOS_REFRESCO * 60000);
  }

  global.XaborAsistentePantalla = {
    // mostrarTab('asistente')
    abrir(cont) {
      if (!cont) return;
      estilos();
      E.cont = cont;
      cargar();
      programarRefresco();
    },
    // Al abrir cualquier pestaña de Reportes: enseña la pestaña solo si el servidor deja.
    revisarPestana,
  };
})(typeof window !== 'undefined' ? window : globalThis);
