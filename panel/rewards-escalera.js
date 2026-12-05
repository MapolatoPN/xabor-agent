// Escalera de premios de la tarjeta de visitas (migración 188, 5-dic-2026).
//
// Mario (5-dic): «no había manera de combinar, por ejemplo, a la quinta
// visita recibe X, a la décima recibe Y», y un cupón solo podía ser un
// platillo. Aquí viven, aparte de panel/index.html:
//   · Rewards › Config: hasta 3 premios ANTES del cupón final (cada uno en
//     pesos, porcentaje con tope o platillos gratis, con nombre opcional) y
//     hasta 5 platillos en el cupón final.
//   · La caja: la lista de cupones listos para que la cajera elija cuál usar
//     (uno por venta). El monto lo vuelve a calcular el servidor al cobrar.
// Sin escalones ni cupones guardados, la caja y la configuración se ven como
// siempre: index.html solo llama a estas funciones si existen.
// Ver docs/rewards-escalera-premios.md.

const RW_ESC_MAX = 3;
const RW_ESC_PLATILLOS = 5;
let rwEscFilas = [];          // los escalones que se editan en Config
let rwEscCuponesCaja = [];    // los cupones de la última consulta de la caja

function rwEscH(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function rwEscPesos(n) {
  const v = Math.round((Number(n) || 0) * 100) / 100;
  return '$' + (Number.isInteger(v) ? v.toLocaleString('es-MX') : v.toFixed(2));
}
/** «A», «A o B», «A, B o C» (igual que el servidor). */
function rwEscListaO(nombres) {
  if (nombres.length <= 1) return nombres[0] || '';
  return `${nombres.slice(0, -1).join(', ')} o ${nombres[nombres.length - 1]}`;
}
const RW_ESC_CAMPO = 'padding:8px 12px;border:1px solid #e5e2da;border-radius:8px;font-size:0.9rem;';
const RW_ESC_ETQ = 'font-size:0.78rem;font-weight:700;color:#555;display:block;margin-bottom:4px;';
const RW_ESC_NOTA = 'font-size:0.74rem;color:#888;line-height:1.45;';

// ─── Config: platillos extra del cupón final ────────────────────────────────
// Van debajo del platillo de siempre (rw-cfg-premio_producto), que sigue
// siendo el primero. Con uno solo, todo queda como antes.
function rwEscPlatillosExtra(cfg) {
  const lista = Array.isArray(cfg?.visitas_premio_productos) ? cfg.visitas_premio_productos : [];
  const extras = lista.slice(1);
  return `
              <div id="rw-cfg-premio-extras" style="display:flex;flex-direction:column;gap:6px;margin-top:6px;">
                ${extras.map((p) => rwEscInputExtra(p)).join('')}
              </div>
              <button type="button" id="rw-cfg-premio-otro" onclick="rwEscOtroPlatilloFinal()" style="margin-top:6px;background:none;border:none;color:#7c3aed;font-size:0.8rem;font-weight:700;cursor:pointer;padding:0;${extras.length + 1 >= RW_ESC_PLATILLOS ? 'display:none;' : ''}">+ Otro platillo (el cliente elige uno)</button>`;
}
function rwEscInputExtra(valor) {
  return `<input class="rw-cfg-premio-extra" type="text" maxlength="150" list="rw-cfg-premio-menu" value="${rwEscH(valor || '')}" oninput="rwCfgPremioVista();rwEscVista()" placeholder="Otro platillo (opcional)" style="width:100%;max-width:320px;box-sizing:border-box;${RW_ESC_CAMPO}">`;
}
function rwEscOtroPlatilloFinal() {
  const caja = document.getElementById('rw-cfg-premio-extras');
  if (!caja) return;
  const n = caja.querySelectorAll('.rw-cfg-premio-extra').length;
  if (n + 1 >= RW_ESC_PLATILLOS) return;
  caja.insertAdjacentHTML('beforeend', rwEscInputExtra(''));
  if (n + 2 >= RW_ESC_PLATILLOS) document.getElementById('rw-cfg-premio-otro').style.display = 'none';
  caja.lastElementChild?.focus();
}
/** Los platillos del cupón final: el de siempre y los extra, sin vacíos. */
function rwEscPlatillosFinal() {
  const primero = (document.getElementById('rw-cfg-premio_producto')?.value || '').trim();
  const extras = [...document.querySelectorAll('#rw-cfg-premio-extras .rw-cfg-premio-extra')].map((i) => i.value.trim());
  return [primero, ...extras].filter(Boolean);
}

// ─── Config: los escalones ──────────────────────────────────────────────────
function rwEscBloqueConfig(cfg) {
  rwEscFilas = (Array.isArray(cfg?.visitas_escalones) ? cfg.visitas_escalones : []).map((s) => ({
    visitas: s.visitas, tipo: s.tipo, monto: s.monto, porcentaje: s.porcentaje, tope: s.tope,
    productos: Array.isArray(s.productos) ? s.productos.slice() : [], nombre: s.nombre || '',
  }));
  return `
            <div id="rw-esc" style="padding:10px 12px;border:1px dashed #d6d3cb;border-radius:8px;">
              <div style="${RW_ESC_ETQ}margin-bottom:2px;">Premios antes del cupón final (opcional)</div>
              <div style="${RW_ESC_NOTA}margin-bottom:8px;">Por ejemplo: en la 5ª visita un café gratis y en la última el cupón de arriba. Hasta ${RW_ESC_MAX}. Cada premio se le guarda al cliente hasta que lo use (uno por compra). Después del cupón final, la tarjeta vuelve a empezar.</div>
              <div id="rw-esc-filas"></div>
              <button type="button" id="rw-esc-agregar" onclick="rwEscAgregar()" style="padding:6px 12px;background:#fff;border:1px solid #7c3aed;color:#7c3aed;border-radius:8px;font-size:0.8rem;font-weight:700;cursor:pointer;">+ Agregar premio</button>
              <div id="rw-esc-vista" style="font-size:0.78rem;color:#374151;margin-top:8px;line-height:1.45;"></div>
            </div>`;
}

function rwEscFilaHtml(s, i) {
  const tipo = ['pesos', 'porcentaje', 'producto'].includes(s.tipo) ? s.tipo : 'producto';
  const vis = (t) => (t === tipo ? '' : 'display:none;');
  const val = (v) => (v == null ? '' : rwEscH(String(v)));
  const productos = s.productos.length ? s.productos : [''];
  return `
              <div class="rw-esc-fila" style="border:1px solid #e5e2da;border-radius:8px;padding:8px 10px;margin-bottom:8px;background:#fff;display:flex;flex-direction:column;gap:8px;">
                <div style="display:flex;gap:10px;align-items:flex-end;flex-wrap:wrap;">
                  <div>
                    <label for="rw-esc-${i}-visitas" style="${RW_ESC_ETQ}">En la visita</label>
                    <input id="rw-esc-${i}-visitas" type="number" min="1" max="49" step="1" value="${val(s.visitas)}" oninput="rwEscVista()" style="width:90px;${RW_ESC_CAMPO}">
                  </div>
                  <div>
                    <label for="rw-esc-${i}-tipo" style="${RW_ESC_ETQ}">Premio</label>
                    <select id="rw-esc-${i}-tipo" onchange="rwEscTipo(${i})" style="${RW_ESC_CAMPO}background:#fff;">
                      <option value="producto" ${tipo === 'producto' ? 'selected' : ''}>Platillo gratis</option>
                      <option value="pesos" ${tipo === 'pesos' ? 'selected' : ''}>Descuento en pesos</option>
                      <option value="porcentaje" ${tipo === 'porcentaje' ? 'selected' : ''}>Porcentaje, con tope</option>
                    </select>
                  </div>
                  <button type="button" onclick="rwEscQuitar(${i})" style="margin-left:auto;background:none;border:none;color:#ef4444;font-size:0.8rem;font-weight:700;cursor:pointer;">Quitar</button>
                </div>
                <div id="rw-esc-${i}-b-pesos" style="${vis('pesos')}">
                  <label for="rw-esc-${i}-monto" style="${RW_ESC_ETQ}">Descuento en pesos</label>
                  <input id="rw-esc-${i}-monto" type="number" min="1" step="1" value="${val(s.monto)}" oninput="rwEscVista()" style="width:120px;${RW_ESC_CAMPO}">
                </div>
                <div id="rw-esc-${i}-b-porcentaje" style="${tipo === 'porcentaje' ? 'display:flex;' : 'display:none;'}gap:12px;flex-wrap:wrap;">
                  <div>
                    <label for="rw-esc-${i}-porcentaje" style="${RW_ESC_ETQ}">Porcentaje (%)</label>
                    <input id="rw-esc-${i}-porcentaje" type="number" min="1" max="100" step="1" value="${val(s.porcentaje)}" oninput="rwEscVista()" style="width:100px;${RW_ESC_CAMPO}">
                  </div>
                  <div>
                    <label for="rw-esc-${i}-tope" style="${RW_ESC_ETQ}">Descuento máximo (pesos)</label>
                    <input id="rw-esc-${i}-tope" type="number" min="1" step="1" value="${val(s.tope)}" oninput="rwEscVista()" style="width:120px;${RW_ESC_CAMPO}">
                  </div>
                </div>
                <div id="rw-esc-${i}-b-producto" style="${vis('producto')}">
                  <label style="${RW_ESC_ETQ}">Platillo que sale gratis</label>
                  <div style="display:flex;flex-direction:column;gap:6px;">
                    ${productos.map((p, j) => `<input id="rw-esc-${i}-prod-${j}" type="text" maxlength="150" list="rw-cfg-premio-menu" value="${val(p)}" oninput="rwEscVista()" placeholder="${j === 0 ? 'Escribe o elige del menú' : 'Otro platillo (opcional)'}" style="width:100%;max-width:320px;box-sizing:border-box;${RW_ESC_CAMPO}">`).join('')}
                  </div>
                  ${productos.length < RW_ESC_PLATILLOS ? `<button type="button" onclick="rwEscOtroPlatillo(${i})" style="margin-top:6px;background:none;border:none;color:#7c3aed;font-size:0.8rem;font-weight:700;cursor:pointer;padding:0;">+ Otro platillo (el cliente elige uno)</button>` : ''}
                  <div style="${RW_ESC_NOTA}margin-top:4px;">Si en la venta van varios de la lista, se descuenta el más barato (una pieza, a precio de menú).</div>
                </div>
                <div>
                  <label for="rw-esc-${i}-nombre" style="${RW_ESC_ETQ}">Nombre en la tarjeta (opcional)</label>
                  <input id="rw-esc-${i}-nombre" type="text" maxlength="40" value="${val(s.nombre)}" oninput="rwEscVista()" style="width:100%;max-width:320px;box-sizing:border-box;${RW_ESC_CAMPO}">
                </div>
              </div>`;
}

function rwEscPintar() {
  const cont = document.getElementById('rw-esc-filas');
  if (!cont) return;
  cont.innerHTML = rwEscFilas.map(rwEscFilaHtml).join('');
  const agregar = document.getElementById('rw-esc-agregar');
  if (agregar) agregar.style.display = rwEscFilas.length >= RW_ESC_MAX ? 'none' : '';
  if (rwEscFilas.some((s) => (s.tipo || 'producto') === 'producto') && typeof rwCfgPremioLlenarMenu === 'function') rwCfgPremioLlenarMenu();
  rwEscVista();
}

/** Lo que dice la pantalla ahora (sin validar: eso lo hace el servidor). */
function rwEscLeerFilas() {
  return rwEscFilas.map((_, i) => {
    const v = (id) => (document.getElementById(`rw-esc-${i}-${id}`)?.value || '').trim();
    const productos = [];
    for (let j = 0; j < RW_ESC_PLATILLOS; j++) {
      const el = document.getElementById(`rw-esc-${i}-prod-${j}`);
      if (el) productos.push(el.value.trim());
    }
    return { visitas: v('visitas'), tipo: v('tipo') || 'producto', monto: v('monto'), porcentaje: v('porcentaje'), tope: v('tope'), productos, nombre: v('nombre') };
  });
}

function rwEscAgregar() {
  rwEscFilas = rwEscLeerFilas();
  if (rwEscFilas.length >= RW_ESC_MAX) return;
  const meta = Number(document.getElementById('rw-cfg-visitas_meta')?.value) || 10;
  const usadas = new Set(rwEscFilas.map((s) => Number(s.visitas)));
  let sugerida = Math.max(1, Math.round(meta / 2));
  while (usadas.has(sugerida) && sugerida < meta - 1) sugerida++;
  rwEscFilas.push({ visitas: sugerida < meta ? sugerida : '', tipo: 'producto', productos: [], nombre: '' });
  rwEscPintar();
}
function rwEscQuitar(i) {
  rwEscFilas = rwEscLeerFilas();
  rwEscFilas.splice(i, 1);
  rwEscPintar();
}
function rwEscTipo(i) {
  rwEscFilas = rwEscLeerFilas();
  rwEscPintar();
  if (rwEscFilas[i]?.tipo === 'producto') document.getElementById(`rw-esc-${i}-prod-0`)?.focus();
}
function rwEscOtroPlatillo(i) {
  rwEscFilas = rwEscLeerFilas();
  const s = rwEscFilas[i];
  if (!s || s.productos.length >= RW_ESC_PLATILLOS) return;
  if (!s.productos.length) s.productos.push('');
  s.productos.push('');
  rwEscPintar();
  document.getElementById(`rw-esc-${i}-prod-${s.productos.length - 1}`)?.focus();
}

/** El nombre que verá el cliente (mismas reglas que el servidor, armarPremio). */
function rwEscNombre(s) {
  if (s.nombre) return s.nombre;
  if (s.tipo === 'pesos') return Number(s.monto) > 0 ? `${rwEscPesos(s.monto)} de descuento` : '';
  if (s.tipo === 'porcentaje') return Number(s.porcentaje) > 0 ? `${Math.round(Number(s.porcentaje) * 100) / 100}% de descuento` : '';
  const prods = (s.productos || []).filter(Boolean);
  return prods.length ? `${rwEscListaO(prods)} gratis` : '';
}

function rwEscVista() {
  const el = document.getElementById('rw-esc-vista');
  if (!el) return;
  const filas = rwEscLeerFilas();
  if (!filas.length) { el.textContent = ''; return; }
  const meta = Number(document.getElementById('rw-cfg-visitas_meta')?.value) || 10;
  const propio = (document.getElementById('rw-cfg-premio_nombre')?.value || '').trim();
  const final = propio || (typeof rwCfgPremioNombreAuto === 'function' ? rwCfgPremioNombreAuto() : '');
  const fuera = filas.find((s) => Number(s.visitas) >= meta);
  const orden = [...filas].sort((a, b) => Number(a.visitas) - Number(b.visitas));
  const partes = orden.map((s) => `${Number(s.visitas) || '?'} visitas: ${rwEscNombre(s) || '…'}`);
  partes.push(`${meta} visitas: ${final || '…'}`);
  el.innerHTML = `Así lo verá el cliente: ${rwEscH(partes.join(' · '))}. Luego la tarjeta vuelve a empezar.`
    + (fuera ? `<div style="color:#b91c1c;margin-top:4px;">Cada premio debe quedar antes de la visita ${meta} (la del cupón final).</div>` : '');
}

/**
 * Lo que se manda al guardar. Las filas vacías (sin visitas) no se mandan.
 * Cada escalón lleva solo lo que su tipo usa; el servidor lo valida todo.
 */
function rwEscLeerConfig() {
  if (!document.getElementById('rw-esc')) return {};
  const escalones = rwEscLeerFilas()
    .filter((s) => String(s.visitas).trim() !== '')
    .map((s) => {
      const e = { visitas: Number(s.visitas), tipo: s.tipo };
      if (s.tipo === 'pesos') e.monto = s.monto === '' ? null : Number(s.monto);
      else if (s.tipo === 'porcentaje') { e.porcentaje = s.porcentaje === '' ? null : Number(s.porcentaje); e.tope = s.tope === '' ? null : Number(s.tope); }
      else e.productos = s.productos.filter(Boolean);
      if (s.nombre) e.nombre = s.nombre;
      return e;
    });
  return {
    visitas_escalones: escalones.length ? escalones : null,
    visitas_premio_productos: rwEscPlatillosFinal(),
  };
}

// ─── Caja: elegir el cupón ──────────────────────────────────────────────────
// `d` es lo de /canje-disponible con `cupones` (solo llega con escalera o con
// un cupón de escalón guardado). Cada cupón: { id, final, escalon, nombre,
// monto, cabe, motivo }. Uno por venta.
function rwEscPintarCuponesCaja(d) {
  const el = document.getElementById('rw-pos-puntos');
  const partes = [`Visitas ${d.sellos} de ${d.meta}`];
  if (d.ya_visito_hoy) partes.push('ya sumó la de hoy');
  else if (d.suma_visita) partes.push('esta compra suma 1');
  else partes.push(`suma con compra de ${rwEscPesos(d.compra_minima)} o más`);
  if (d.siguiente) partes.push(`siguiente: ${d.siguiente.nombre} en ${d.siguiente.faltan === 1 ? '1 visita' : `${d.siguiente.faltan} visitas`}`);
  if (el) el.textContent = partes.join(' · ');

  const cupones = Array.isArray(d.cupones) ? d.cupones : [];
  rwEscCuponesCaja = cupones;
  const canjeWrap = document.getElementById('rw-canje-wrap');
  const canjeInfo = document.getElementById('rw-canje-disponible');
  const btn = document.getElementById('rw-btn-canjear');
  const avisar = (t) => { if (typeof posAviso === 'function') posAviso(t); };

  // Un cupón ya aplicado sigue al carrito: si dejó de caber (o ya no está),
  // se retira; si cambió su monto (porcentaje, platillo), se ajusta.
  const aplicado = rwCanjeAplicado?.tipo === 'premio' ? rwCanjeAplicado : null;
  if (aplicado) {
    const c = cupones.find((x) => x.id === String(aplicado.cupon || ''));
    if (!c || !c.cabe) {
      rwQuitarCanje();
      avisar(`Se retiró el cupón «${aplicado.nombre || 'Rewards'}»: ${c?.motivo || 'ya no aplica a esta venta'}.`);
      return;
    }
    if (Math.abs((Number(c.monto) || 0) - aplicado.monto) > 0.009) {
      aplicado.monto = Number(c.monto) || 0;
      const info = document.getElementById('rw-canje-aplicado-info');
      if (info) info.textContent = `✓ Cupón aplicado («${c.nombre}»): -${rwEscPesos(aplicado.monto)}`;
      renderCarrito();
    }
    return;
  }
  if (rwCanjeAplicado) return;

  document.getElementById('rw-btn-quitar-canje').style.display = 'none';
  document.getElementById('rw-canje-aplicado-info').style.display = 'none';
  if (!cupones.length) { canjeWrap.style.display = 'none'; return; }
  canjeWrap.style.display = '';
  canjeWrap.dataset.tipo = 'cupones';
  const previo = document.getElementById('rw-esc-cupon')?.value;
  const elegido = cupones.find((c) => c.id === previo) || cupones.find((c) => c.id === d.premio?.cupon) || cupones[0];
  const etiqueta = (c) => `${c.nombre}${c.final ? '' : ` (premio de la visita ${c.visitas})`}${c.cantidad > 1 ? ` ×${c.cantidad}` : ''}${c.cabe ? ` · -${rwEscPesos(c.monto)}` : ' · no aplica'}`;
  canjeInfo.innerHTML = `🎉 ${cupones.length === 1 ? '¡Cupón listo!' : `¡${cupones.length} cupones listos! Elige uno:`}`
    + (cupones.length > 1
      ? `<select id="rw-esc-cupon" onchange="rwEscCuponCambio()" style="display:block;width:100%;margin-top:6px;padding:5px 8px;border:1px solid #e5e2da;border-radius:7px;font-size:0.8rem;background:#fff;">
          ${cupones.map((c) => `<option value="${rwEscH(c.id)}" ${c.id === elegido.id ? 'selected' : ''}>${rwEscH(etiqueta(c))}</option>`).join('')}
        </select>`
      : `<input type="hidden" id="rw-esc-cupon" value="${rwEscH(elegido.id)}"> ${rwEscH(etiqueta(elegido))}`)
    + '<div id="rw-esc-cupon-motivo" style="margin-top:4px;color:#b45309;"></div>';
  btn.textContent = 'Usar cupón';
  rwEscCuponCambio();
}

function rwEscCuponElegido() {
  const id = document.getElementById('rw-esc-cupon')?.value;
  return rwEscCuponesCaja.find((c) => c.id === id) || null;
}

function rwEscCuponCambio() {
  const c = rwEscCuponElegido();
  const btn = document.getElementById('rw-btn-canjear');
  const motivo = document.getElementById('rw-esc-cupon-motivo');
  if (btn) btn.style.display = c && c.cabe ? '' : 'none';
  if (motivo) motivo.textContent = c && !c.cabe ? (c.motivo || 'No aplica a esta venta') : '';
}

function rwEscAplicarCupon() {
  const c = rwEscCuponElegido();
  if (!c || !c.cabe || !(Number(c.monto) > 0)) return;
  const pregunta = c.final
    ? `¿Usar el cupón «${c.nombre}»? Son ${rwEscPesos(c.monto)} de descuento en esta venta. Se usan ${c.visitas} visitas de su tarjeta.`
    : `¿Usar el cupón «${c.nombre}»? Son ${rwEscPesos(c.monto)} de descuento en esta venta.`;
  if (!confirm(pregunta)) return;
  // `puntos` solo marca que hay canje (el servidor no lo usa para un cupón).
  rwCanjeAplicado = { puntos: Number(c.visitas) || 1, monto: Number(c.monto) || 0, tipo: 'premio', cupon: c.id, nombre: c.nombre };
  document.getElementById('rw-btn-canjear').style.display = 'none';
  document.getElementById('rw-btn-quitar-canje').style.display = '';
  const info = document.getElementById('rw-canje-aplicado-info');
  info.textContent = `✓ Cupón aplicado («${c.nombre}»): -${rwEscPesos(c.monto)}`;
  info.style.display = '';
  renderCarrito();
}
