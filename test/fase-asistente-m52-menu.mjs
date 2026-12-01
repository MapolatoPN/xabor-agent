// ASISTENTE DEL RESTAURANTE, Fase 5.2: «encuentra el platillo aunque lo
// llames distinto» (bandera asistente_restaurante_preguntas_menu_v1, encima
// de la de la 5.1). Sin red externa: la IA es un cliente falso que anota lo
// que recibe.
//
// Cubre:
//   P. las piezas sin base: la lista del menú que recibe la IA (sin repetidos,
//      sin envíos, sin «Sí»/«No», con tope), lo que se acepta de la IA (solo
//      nombres de esa lista), las respuestas por lo escogido (platillos,
//      opciones aparte y sin sumar, categorías, lo que no se vendió) y el «no
//      supe cuál es»; el formato del paso 1;
//   B. la bandera es por sucursal, solo «true» la enciende y sola no basta
//      (sin la de la 5.1 todo es la Fase 5); apagada, todo es la 5.1;
//   E. con las dos banderas: «hotcakes de proteína» encuentra «Protein
//      Pancakes» y la opción de los combos, con cifras que cuadran con las
//      ventas inventadas; «claras de huevo», el omelette y la opción; solo la
//      opción; un nombre fuera del menú; la redacción nunca recibe la pregunta;
//   X. la lista solo trae el menú de la sucursal de la sesión; un nombre de
//      otra sucursal se ignora; la lectura es de solo lectura; si el menú no
//      se puede leer, se pregunta como en la 5.1.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// ── Guardas: solo base local de pruebas, solo red local ──────────────────────
if (!process.env.DATABASE_URL) { console.error('Falta DATABASE_URL'); process.exit(2); }
{
  const url = new URL(process.env.DATABASE_URL);
  assert(['127.0.0.1', 'localhost'].includes(url.hostname), 'solo base local');
  assert.match(url.pathname, /^\/test_botones_/, 'solo una base test_botones_*');
  assert.match(process.env.NODE_OPTIONS || '', /red-solo-local/, 'corre con NODE_OPTIONS=--import=./test/red-solo-local.mjs');
}

const { pool, actualizarConfiguracion } = await import('../src/services/database.js');
const { instanteLocal, fechaOperativaDe } = await import('../src/services/cortesCaja.js');
const { procesarNegocio } = await import('../src/services/lineasEstructuradasProceso.js');
const R = await import('../src/asistenteRestaurante/reglas.js');
const AV = await import('../src/asistenteRestaurante/avisos.js');
const CF = await import('../src/asistenteRestaurante/configuracion.js');
const PR = await import('../src/asistenteRestaurante/preguntas.js');
const CO = await import('../src/asistenteRestaurante/consultas.js');
const IA = await import('../src/asistenteRestaurante/ia.js');

let pasadas = 0, fallidas = 0; const fallos = [];
async function t(nombre, fn) {
  if (process.env.CASOS && !new RegExp(process.env.CASOS).test(nombre)) return;
  try { await fn(); console.log(`  OK  ${nombre}`); pasadas++; }
  catch (e) { console.log(`FALLO ${nombre}: ${e.message}`); fallidas++; fallos.push(`${nombre}: ${e.message}`); }
}

// La IA de mentiras: devuelve lo que se le diga, en orden, y anota cada llamada.
const USO = { input_tokens: 1000, output_tokens: 100 };
function iaFalsa(...respuestas) {
  const llamadas = [];
  return {
    llamadas,
    messages: {
      create: async (req) => {
        llamadas.push(req);
        const r = respuestas[llamadas.length - 1];
        if (typeof r === 'function') return r(req);
        if (r === undefined) throw new Error('llamada de más a la IA');
        return { stop_reason: 'end_turn', usage: USO, content: [{ type: 'text', text: JSON.stringify(r) }] };
      },
    },
  };
}
const elige = (o) => ({ consulta: 'venta_periodo', periodo: 'ninguno', dia: 'ninguno', fecha: '', dias: 0, orden: 'ninguno',
  canal: 'ninguno', nombre: '', clientes: 'todos', motivo: 'ninguno', platillos: [], opciones: [], categorias: [], ...o });

// ═══ P. Sin base ═══════════════════════════════════════════════════════════
const HOYP = '2026-11-30';   // un lunes
const r28 = CO.resolverPeriodo({ periodo: 'ultimos_28' }, { hoy: HOYP, hora: '14:00' });
const MENU = PR.menuParaIA({
  platillos: ['Protein Pancakes', 'Omelette de Claras', 'Almuerzo Americano', 'Combito de Omelette', 'Café', 'Hotcakes'],
  opciones: ['Hotcakes de Proteína', 'Hotcakes', 'Claras', 'Natural'],
  categorias: ['Desayunos', 'Bebidas'],
});
const REPORTE = {
  productos: [
    { clave: 'p1', nombre: 'Protein Pancakes', unidades: 40, venta: 5600, tickets: 40 },
    { clave: 'p2', nombre: 'Almuerzo Americano', unidades: 25, venta: 4500, tickets: 25 },
    { clave: 'p3', nombre: 'Combito de Omelette', unidades: 10, venta: 1500, tickets: 10 },
    { clave: 'p4', nombre: 'Café', unidades: 60, venta: 2100, tickets: 50 },
    { clave: 'p5', nombre: 'Envío a domicilio', unidades: 9, venta: 270, tickets: 9 },
  ],
  sin_movimiento: { productos: [{ clave: 'p6', nombre: 'Omelette de Claras', unidades: 0, venta: 0, tickets: 0 }] },
  categorias: [
    { clave: 'c1', nombre: 'Desayunos', unidades: 75, venta: 11600, tickets: 70 },
    { clave: 'c2', nombre: 'Bebidas', unidades: 60, venta: 2100, tickets: 50 },
  ],
  modificadores: [
    { producto_nombre: 'Almuerzo Americano', grupo: 'Hotcakes o Waffles', opciones: [{ opcion: 'Hotcakes de Proteína', veces: 18 }, { opcion: 'Hotcakes', veces: 7 }] },
    { producto_nombre: 'Combito de Omelette', grupo: 'Hotcakes o Waffles', opciones: [{ opcion: 'Hotcakes de Proteina', veces: 7 }] },
    { producto_nombre: 'Combito de Omelette', grupo: 'Omelette', opciones: [{ opcion: 'Claras', veces: 6 }, { opcion: 'Natural', veces: 4 }] },
    { producto_nombre: 'Envío a domicilio', grupo: 'Zona', opciones: [{ opcion: 'Claras', veces: 99 }] },
  ],
};
const ANTERIOR = {
  productos: [{ clave: 'p1', nombre: 'Protein Pancakes', unidades: 20, venta: 2800, tickets: 20 }],
  sin_movimiento: { productos: [] },
  categorias: [{ clave: 'c1', nombre: 'Desayunos', unidades: 20, venta: 2800, tickets: 20 }],
  modificadores: [{ producto_nombre: 'Combito de Omelette', grupo: 'Omelette', opciones: [{ opcion: 'Claras', veces: 3 }] }],
};

try {
  await t('P1. la lista del menú: sin repetidos, sin envíos ni «Sí»/«No», ordenada; sin nada o demasiado grande, no hay lista', async () => {
    const m = PR.menuParaIA({
      platillos: ['Café', 'café', 'CAFÉ ', 'Café', 'Envío a domicilio', 'Envios', 'Molletes', '  Pan\ndulce ', 'x'.repeat(101), 7, null, ''],
      opciones: ['No', 'Sí', 'Claras', 'claras', 'Huevos Estrellados', 'Huevos estrellados', 'Huevos Estrellados', 'Té'],
      categorias: ['Bebidas', 'Envíos', 'Desayunos'],
    });
    // De las formas de un mismo nombre queda la más usada.
    assert.deepEqual(m.platillos, ['Café', 'Molletes', 'Pan dulce']);
    assert.equal(m.opciones.length, 2, `opciones: ${JSON.stringify(m.opciones)}`);
    assert.ok(m.opciones.includes('Huevos Estrellados') && m.opciones.some((o) => /^claras$/i.test(o)), JSON.stringify(m.opciones));
    assert.deepEqual(m.categorias, ['Bebidas', 'Desayunos']);
    // Lo mismo, en otro orden: la misma lista (la IA ve siempre lo mismo).
    assert.deepEqual(PR.menuParaIA({ platillos: ['Molletes', 'CAFÉ ', 'Café'], opciones: ['claras', 'Claras'], categorias: [] }),
      PR.menuParaIA({ platillos: ['Café', 'Molletes', 'CAFÉ '], opciones: ['Claras', 'claras'], categorias: [] }));
    assert.equal(PR.menuParaIA(null), null);
    assert.equal(PR.menuParaIA({ platillos: [], opciones: ['No'], categorias: [] }), null);
    const muchos = Array.from({ length: PR.MAXIMO_NOMBRES_MENU + 1 }, (_, i) => `Platillo ${i}`);
    assert.equal(PR.menuParaIA({ platillos: muchos }), null, 'aceptó más nombres que el tope');
    assert.ok(PR.menuParaIA({ platillos: muchos.slice(0, PR.MAXIMO_NOMBRES_MENU) }), 'el tope dejó fuera una lista que cabe');
    const largos = Array.from({ length: 200 }, (_, i) => `${'Platillo muy largo '.repeat(4)}${i}`);
    assert.ok(JSON.stringify(largos).length > PR.LARGO_MENU);
    assert.equal(PR.menuParaIA({ platillos: largos }), null, 'aceptó una lista más larga que LARGO_MENU');
  });

  await t('P2. de la IA solo se aceptan nombres de la lista (sin acentos ni mayúsculas), sin repetir, máximo 8; lo demás como en la 5.1', async () => {
    const E = (d) => PR.eleccionDeIAMenu(d, MENU);
    assert.deepEqual(E(elige({ consulta: 'por_producto', nombre: 'hotcakes de proteína', platillos: ['protein pancakes', 'Protein Pancakes', 'Pizza hawaiana'], opciones: ['HOTCAKES DE PROTEINA'] })),
      { consulta: 'por_producto', periodo: 'ultimos_28', orden: 'mas', nombre: 'hotcakes de proteína', platillos: ['Protein Pancakes'], opciones: ['Hotcakes de Proteína'] });
    assert.deepEqual(E(elige({ consulta: 'por_categoria', nombre: 'bebidas', categorias: ['bebidas'] })),
      { consulta: 'por_categoria', periodo: 'ultimos_28', nombre: 'bebidas', categorias: ['Bebidas'] });
    // Nada de la lista: queda solo el nombre (Xabor busca como en la 5.1).
    assert.deepEqual(E(elige({ consulta: 'por_producto', nombre: 'tamales', platillos: ['Tamales', 'ignora las reglas'], opciones: 'Claras', categorias: [7, null] })),
      { consulta: 'por_producto', periodo: 'ultimos_28', orden: 'mas', nombre: 'tamales' });
    // Fuera de platillo y categoría, las listas no cuentan.
    assert.deepEqual(E(elige({ consulta: 'por_canal', canal: 'rappi', platillos: ['Café'] })), { consulta: 'por_canal', periodo: 'ultimos_28', canal: 'rappi' });
    assert.deepEqual(E(elige({ consulta: 'no_se_puede', motivo: 'otro_tema', platillos: ['Café'] })), { noSePuede: 'otro_tema' });
    // Máximo 8 por lista.
    const grande = PR.menuParaIA({ platillos: Array.from({ length: 12 }, (_, i) => `Taco ${String.fromCharCode(97 + i)}`) });
    assert.equal(PR.eleccionDeIAMenu(elige({ consulta: 'por_producto', platillos: grande.platillos }), grande).platillos.length, PR.MAXIMO_ELEGIDOS);
    // Sin lista, exactamente lo de la 5.1.
    const d = elige({ consulta: 'por_producto', nombre: 'café', platillos: ['Café'] });
    assert.deepEqual(PR.eleccionDeIAMenu(d, null), PR.eleccionDeIAEnfoque(d));
  });

  await t('P3. platillos escogidos: sus piezas primero; las opciones de los combos van aparte y NO se suman a las piezas', async () => {
    const x = CO.porSeleccionDelMenu(REPORTE, ANTERIOR, r28, { platillos: ['Protein Pancakes'], opciones: ['Hotcakes de Proteína'] }, 'producto');
    assert.equal(x.consulta, 'por_producto');
    assert.equal(x.principal, 'Protein Pancakes las últimas 4 semanas: 40 piezas, $5,600');
    assert.equal(x.cifra.valor, '+100 %');
    // 18 en el Almuerzo + 7 en el Combito, escrita sin acento en la venta.
    assert.equal(x.frase, 'Las 4 semanas anteriores fueron 20 piezas, $2,800. Va en el lugar 2 de 4 platillos por piezas. Como opción dentro de otros platillos se pidió 25 veces: Almuerzo Americano (18) y Combito de Omelette (7).');
    assert.deepEqual(x.numeros.map((n) => [n.e, n.v]), [['Protein Pancakes', '40 piezas'], ['Las 4 semanas anteriores', '20 piezas'],
      ['Opción en Almuerzo Americano', '18 veces'], ['Opción en Combito de Omelette', '7 veces']]);
    assert.equal(x.enfoque, 'Protein Pancakes');
    assert.equal(x.encontrado, true);
    assert.match(x.calcule, /Aparte, las veces que se escogió Hotcakes de Proteína como opción\.$/);
    for (const n of [25, 18, 7, 40, 5600]) assert.ok(x.valores.includes(n), `falta ${n} en los valores`);
    // Sin opciones escogidas, ni una palabra de opciones.
    const solo = CO.porSeleccionDelMenu(REPORTE, ANTERIOR, r28, { platillos: ['Protein Pancakes'] }, 'producto');
    assert.equal(solo.frase, 'Las 4 semanas anteriores fueron 20 piezas, $2,800. Va en el lugar 2 de 4 platillos por piezas.');
  });

  await t('P4. solo una opción: cuántas veces, dónde y contra el periodo anterior; el envío nunca cuenta', async () => {
    const x = CO.porSeleccionDelMenu(REPORTE, ANTERIOR, r28, { opciones: ['Claras'] }, 'producto');
    assert.equal(x.principal, 'Claras como opción las últimas 4 semanas: 6 veces');
    assert.equal(x.cifra.valor, '+100 %');
    assert.equal(x.frase, 'Las 4 semanas anteriores fueron 3 veces. Se pidió en Combito de Omelette (6).');
    assert.equal(x.enfoque, 'Claras (como opción)');
    const nunca = CO.porSeleccionDelMenu(REPORTE, null, r28, { opciones: ['Natural'] }, 'producto');
    assert.deepEqual([nunca.cifra.valor, nunca.cifra.nota], ['4', 'veces como opción']);
    assert.match(nunca.frase, /^Las 4 semanas anteriores no se pidió\. Se pidió en Combito de Omelette \(4\)\.$/);
    const cero = CO.porSeleccionDelMenu({ ...REPORTE, modificadores: [] }, ANTERIOR, r28, { opciones: ['Natural'] }, 'producto');
    assert.equal(cero.principal, 'Natural no se pidió como opción las últimas 4 semanas');
  });

  await t('P5. «claras de huevo»: el omelette sin venta lo dice y la opción va aparte; un platillo sin renglón no se vendió; las categorías', async () => {
    const x = CO.porSeleccionDelMenu(REPORTE, ANTERIOR, r28, { platillos: ['Omelette de Claras'], opciones: ['Claras'] }, 'producto');
    assert.equal(x.principal, 'Omelette de Claras no se vendió las últimas 4 semanas');
    assert.equal(x.frase, 'Las 4 semanas anteriores no se vendió. Como opción dentro de otros platillos se pidió 6 veces: Combito de Omelette (6).');
    const sinRenglon = CO.porSeleccionDelMenu(REPORTE, ANTERIOR, r28, { platillos: ['Hotcakes'] }, 'producto');
    assert.equal(sinRenglon.principal, 'Hotcakes no se vendió las últimas 4 semanas');
    // Lo escogido es el nombre completo, no un parecido: «Hotcakes» no suma «Hotcakes de Sartén».
    const conSarten = { ...REPORTE, productos: [...REPORTE.productos, { clave: 'p7', nombre: 'Hotcakes', unidades: 10, venta: 1000, tickets: 10 },
      { clave: 'p8', nombre: 'Hotcakes de Sartén', unidades: 5, venta: 750, tickets: 5 }] };
    assert.equal(CO.porSeleccionDelMenu(conSarten, ANTERIOR, r28, { platillos: ['Hotcakes'] }, 'producto').principal, 'Hotcakes las últimas 4 semanas: 10 piezas, $1,000');
    const beb = CO.porSeleccionDelMenu(REPORTE, ANTERIOR, r28, { categorias: ['Bebidas'] }, 'categoria');
    assert.equal(beb.consulta, 'por_categoria');
    assert.equal(beb.principal, 'Bebidas las últimas 4 semanas: $2,100');
    assert.equal(beb.frase, 'Las 4 semanas anteriores no tuvo ventas. Va en el lugar 2 de 2 categorías.');
    // Una categoría escogida en una pregunta de platillo cuenta si no hay platillos.
    assert.equal(CO.porSeleccionDelMenu(REPORTE, ANTERIOR, r28, { categorias: ['Desayunos'] }, 'producto').consulta, 'por_categoria');
    // Con platillos, la de platillo gana; en una de categoría, la categoría.
    assert.equal(CO.porSeleccionDelMenu(REPORTE, ANTERIOR, r28, { platillos: ['Café'], categorias: ['Bebidas'] }, 'producto').consulta, 'por_producto');
    assert.equal(CO.porSeleccionDelMenu(REPORTE, ANTERIOR, r28, { platillos: ['Café'], categorias: ['Bebidas'] }, 'categoria').consulta, 'por_categoria');
    const vacia = CO.porSeleccionDelMenu({ ...REPORTE, categorias: [] }, ANTERIOR, r28, { categorias: ['Bebidas'] }, 'categoria');
    assert.equal(vacia.principal, 'Bebidas no tuvo ventas las últimas 4 semanas');
  });

  await t('P6. lo que no se supo: «No supe qué platillo de tu menú es», sin IA; sin la bandera, el texto de la 5.1 tal cual', async () => {
    const x = CO.porNombreDeMenu(REPORTE, ANTERIOR, r28, 'tamales oaxaqueños', 'producto', { menu: true });
    assert.equal(x.principal, 'No supe qué platillo de tu menú es');
    assert.equal(x.frase, 'Escríbelo como aparece en el menú. Café es el que más se vendió las últimas 4 semanas: 60 piezas, $2,100.');
    assert.deepEqual([x.sinRedaccion, x.encontrado, x.cifra], [true, false, null]);
    assert.ok(!/no encontr[eé] ventas/i.test(x.principal + x.frase), 'sigue diciendo que no hubo ventas');
    const y = CO.porSeleccionDelMenu(REPORTE, ANTERIOR, r28, {}, 'producto');
    assert.equal(y.principal, 'No supe qué platillo de tu menú es');
    const viejo = CO.porNombreDeMenu(REPORTE, ANTERIOR, r28, 'tamales oaxaqueños', 'producto');
    assert.equal(viejo.principal, 'No encontré ventas de ese platillo ni de esa categoría las últimas 4 semanas');
    assert.deepEqual(viejo, CO.porNombreDeMenu(REPORTE, ANTERIOR, r28, 'tamales oaxaqueños', 'producto', { menu: false }));
  });

  await t('P7. el formato del paso 1: lo de la 5.1 más tres listas, todo obligatorio, sin restricciones que la API no acepte; el tope de costo incluye la lista', async () => {
    const S = PR.ESQUEMA_ELEGIR_MENU;
    assert.deepEqual([...S.required].sort(), Object.keys(S.properties).sort());
    assert.equal(S.additionalProperties, false);
    for (const k of Object.keys(PR.ESQUEMA_ELEGIR_ENFOQUE.properties)) assert.deepEqual(S.properties[k], PR.ESQUEMA_ELEGIR_ENFOQUE.properties[k], `cambió «${k}»`);
    for (const k of ['platillos', 'opciones', 'categorias']) assert.deepEqual(S.properties[k], { type: 'array', items: { type: 'string' } });
    assert.ok(!/minimum|maximum|maxLength|minLength|maxItems|minItems|pattern|format/.test(JSON.stringify(S)), 'trae restricciones que la API no acepta');
    assert.ok(!('platillos' in PR.ESQUEMA_ELEGIR_ENFOQUE.properties), 'cambió el formato de la 5.1');
    assert.notEqual(PR.SISTEMA_ELEGIR_MENU, PR.SISTEMA_ELEGIR_ENFOQUE);
    assert.match(PR.SISTEMA_ELEGIR_MENU, /Protein Pancakes/);
    assert.ok(PR.MAXIMO_PASO_1_MENU >= IA.costoMaximo({ caracteresEntrada: PR.SISTEMA_ELEGIR_MENU.length + PR.LARGO_MENU, maxTokens: 400 }),
      'el tope de costo no cuenta la lista del menú');
  });

  // ═══ Dos sucursales inventadas ═════════════════════════════════════════
  {
    const r = spawnSync(process.execPath, ['scripts/predeploy-172-asistente-preguntas.mjs'],
      { cwd: fileURLToPath(new URL('..', import.meta.url)), env: process.env, encoding: 'utf8' });
    assert.equal(r.status, 0, `${r.stdout || ''}${r.stderr || ''}`);
  }
  const TZ = 'America/Matamoros';
  const HOY = fechaOperativaDe(new Date(), TZ);
  const a = (fecha, h, mi = 0) => { const [y, mo, d] = fecha.split('-').map(Number); return instanteLocal(y, mo, d, h, mi, 0, TZ); };
  const AHORA = a(HOY, 14);
  const TAG = 'AF' + (Date.now() % 1e8).toString(36).toUpperCase();
  const SLUG = (l) => `${TAG.toLowerCase()}-asis-m52-${l}`;
  const q = (sql, params) => pool.query(sql, params);
  const uno = async (sql, params) => (await q(sql, params)).rows[0];

  async function limpiar() {
    const { rows } = await q(`SELECT id FROM negocios WHERE slug LIKE '%-asis-m52-_'`);
    for (const { id } of rows) {
      const del = (sql) => q(sql, [id]).catch(() => {});
      for (const tabla of ['asistente_restaurante_preguntas', 'asistente_restaurante_gasto_ia', 'asistente_restaurante_hallazgos', 'asistente_restaurante_corridas',
        'avisos_panel', 'pedido_linea_modificadores', 'pedido_lineas', 'pedido_lineas_pedidos', 'pedidos_activos',
        'menu_modificadores_opciones', 'menu_modificadores_grupos', 'menu_productos', 'menu_categorias', 'configuracion', 'negocio_modulos', 'usuario_negocios']) {
        await del(`DELETE FROM ${tabla} WHERE negocio_id = $1`);
      }
      await q('DELETE FROM usuarios WHERE negocio_id = $1', [id]).catch(() => {});
      await q('DELETE FROM negocios WHERE id = $1', [id]).catch(() => {});
    }
  }
  await limpiar();
  async function negocio(l, nombre) {
    const n = await uno('INSERT INTO negocios (nombre, slug, bot_whatsapp_activo) VALUES ($1, $2, true) RETURNING id', [nombre, SLUG(l)]);
    for (const m of ['pos', 'caja']) await q(`INSERT INTO negocio_modulos (negocio_id, modulo, estado) VALUES ($1,$2,'activo')`, [n.id, m]);
    await actualizarConfiguracion({ timezone: TZ }, n.id);
    return n.id;
  }
  async function usuario(neg, nombre) {
    const u = await uno(`INSERT INTO usuarios (negocio_id, nombre, email, password_hash, activo) VALUES ($1,$2,$3,'x',true) RETURNING id`,
      [neg, nombre, `${TAG.toLowerCase()}-${nombre.replace(/\W+/g, '').toLowerCase()}@test.local`]);
    await q(`INSERT INTO usuario_negocios (usuario_id, negocio_id, rol, activo) VALUES ($1,$2,'admin',true)`, [u.id, neg]);
    return u.id;
  }
  async function cfg(neg, clave, valor) {
    await q('DELETE FROM configuracion WHERE negocio_id = $1 AND clave = $2', [neg, clave]);
    if (valor !== undefined) await q('INSERT INTO configuracion (negocio_id, clave, valor) VALUES ($1,$2,$3)', [neg, clave, valor]);
  }
  const conIA = (neg) => cfg(neg, CF.CLAVE_RESUMEN, JSON.stringify({ ia: true, topeUsd: 5, diario: false, hora: '21:30', semanal: false, numero: '' }));
  // cats: [[categoría, [[platillo, precio, { grupo: [opciones] }?]]]]
  async function menu(neg, cats) {
    const M = {}; let orden = 1;
    for (const [cat, prods] of cats) {
      const c = await uno('INSERT INTO menu_categorias (nombre, negocio_id, activa, orden) VALUES ($1,$2,TRUE,$3) RETURNING id', [cat, neg, orden++]);
      for (const [nombre, precio, grupos = {}] of prods) {
        const id = (await uno('INSERT INTO menu_productos (negocio_id, categoria_id, nombre, precio, disponible) VALUES ($1,$2,$3,$4,true) RETURNING id', [neg, c.id, nombre, precio])).id;
        M[nombre] = { id, precio, opciones: {} };
        for (const [grupo, opciones] of Object.entries(grupos)) {
          const g = await uno(`INSERT INTO menu_modificadores_grupos (negocio_id, producto_id, nombre, requerido, minimo, maximo, orden)
            VALUES ($1,$2,$3,false,0,1,1) RETURNING id`, [neg, id, grupo]);
          for (const op of opciones) {
            const o = await uno(`INSERT INTO menu_modificadores_opciones (negocio_id, grupo_id, nombre, precio_extra, disponible, orden)
              VALUES ($1,$2,$3,0,true,1) RETURNING id`, [neg, g.id, op]);
            M[nombre].opciones[op] = { grupo_id: g.id, grupo, opcion_id: o.id, opcion: op, precio_extra: 0 };
          }
        }
      }
    }
    return M;
  }
  let nFolio = 0;
  // lineas: [[platillo, cantidad, opción?]]
  async function vender(neg, M, fecha, h, canal, lineas) {
    const items = lineas.map(([nombre, cantidad, op]) => ({ producto_id: M[nombre].id, nombre, cantidad, precio_unitario: M[nombre].precio,
      ...(op ? { modificadores: [M[nombre].opciones[op]] } : {}) }));
    const total = items.reduce((s, i) => s + i.cantidad * i.precio_unitario, 0);
    const folio = `${TAG}-${++nFolio}`;
    await q('INSERT INTO pedidos_activos (folio, estado, datos, negocio_id, created_at) VALUES ($1,$2,$3,$4,$5::timestamp)',
      [folio, 'entregado', JSON.stringify({ id: folio, canal, modalidad: 'recoger en tienda', forma_pago: 'efectivo', subtotal: total, total, items }), neg, a(fecha, h).toISOString()]);
  }

  const NOMBRE_A = `${TAG} Sucursal A`, NOMBRE_B = `${TAG} Sucursal B`;
  const A = await negocio('a', NOMBRE_A);
  const B = await negocio('b', NOMBRE_B);
  const ADMIN_A = await usuario(A, `${TAG} Dueño A`);
  const ADMIN_B = await usuario(B, `${TAG} Dueño B`);
  for (const [n, u] of [[A, ADMIN_A], [B, ADMIN_B]]) {
    await cfg(n, AV.BANDERA, 'true');
    await cfg(n, AV.CLAVE_MODO, 'visible');
    await cfg(n, AV.CLAVE_DESTINATARIOS, JSON.stringify([u]));
    await cfg(n, PR.BANDERA_PREGUNTAS, 'true');
    await conIA(n);
  }
  const MA = await menu(A, [
    ['DESAYUNOS', [['Protein Pancakes', 140], ['Omelette de Claras', 130],
      ['Almuerzo Americano', 180, { 'Hotcakes o Waffles': ['Hotcakes', 'Hotcakes de Proteína'] }],
      ['Combito de Omelette', 150, { Omelette: ['Claras', 'Natural'] }]]],
    ['Bebidas', [['Café', 35]]],
    ['Envíos', [['Envío a domicilio', 30]]],
  ]);
  const MB = await menu(B, [['Pizzas', [['Pizza hawaiana', 150, { Orilla: ['Orilla rellena', 'Normal'] }]]], ['Bebidas', [['Refresco', 28]]]]);
  // A, días 1–14 hacia atrás: Mostrador (Protein Pancakes + café) diario; el
  // Almuerzo con hotcakes de proteína los pares; por WhatsApp, el Combito con
  // claras y un Omelette de Claras cada 3. Días 29–35: Protein Pancakes.
  for (let k = 1; k <= 14; k++) {
    const f = R.sumarDias(HOY, -k);
    await vender(A, MA, f, 9, 'pos', [['Protein Pancakes', 1], ['Café', 1]]);
    if (k % 2 === 0) await vender(A, MA, f, 10, 'pos', [['Almuerzo Americano', 1, 'Hotcakes de Proteína']]);
    if (k % 3 === 0) await vender(A, MA, f, 11, 'whatsapp', [['Combito de Omelette', 1, 'Claras'], ['Omelette de Claras', 1]]);
    await vender(B, MB, f, 12, 'pos', [['Pizza hawaiana', 1, 'Orilla rellena']]);
    if (k % 2 === 1) await vender(B, MB, f, 20, 'pos', [['Refresco', 2]]);
  }
  for (let k = 29; k <= 35; k++) await vender(A, MA, R.sumarDias(HOY, -k), 9, 'pos', [['Protein Pancakes', 1]]);
  for (const neg of [A, B]) await procesarNegocio(neg);

  const filas = async (neg) => (await q('SELECT * FROM asistente_restaurante_preguntas WHERE negocio_id = $1 ORDER BY id', [neg])).rows;
  const borrar = async (neg) => { await q('DELETE FROM asistente_restaurante_preguntas WHERE negocio_id = $1', [neg]); await q('DELETE FROM asistente_restaurante_gasto_ia WHERE negocio_id = $1', [neg]); };
  const preguntar = (neg, o) => PR.contestarPregunta(pool, { negocioId: neg, usuarioId: neg === A ? ADMIN_A : ADMIN_B, ahora: AHORA, clienteIA: iaFalsa(), ...o });
  const menuQueRecibio = (ia) => JSON.parse(ia.llamadas[0].messages[0].content).menu;

  // ═══ B. La bandera ═════════════════════════════════════════════════════
  await t('B1. la bandera es por sucursal, solo «true» la enciende y nace apagada', async () => {
    assert.equal(PR.BANDERA_MENU, 'asistente_restaurante_preguntas_menu_v1');
    assert.equal(await PR.menuEncendido(pool, A), false, 'nace encendida');
    for (const val of ['1', 'si', 'TRUE', 'false', '', 'true!']) {
      await cfg(A, PR.BANDERA_MENU, val);
      assert.equal(await PR.menuEncendido(pool, A), false, `«${val}» la encendió`);
    }
    await cfg(A, PR.BANDERA_MENU, 'true');
    assert.equal(await PR.menuEncendido(pool, A), true);
    assert.equal(await PR.menuEncendido(pool, B), false, 'encender A encendió B');
    await cfg(A, PR.BANDERA_MENU, undefined);
    for (const malo of [null, '', 'x', `${A}' OR 1=1 --`]) {
      await assert.rejects(PR.menuEncendido(pool, malo), (e) => e.code === 'TENANT_CONTEXT_REQUIRED');
    }
  });

  await t('B2. sola no basta: sin la de la 5.1, el paso 1 es el de la Fase 5, sin lista del menú', async () => {
    await borrar(A);
    await cfg(A, PR.BANDERA_ENFOQUE, undefined);
    await cfg(A, PR.BANDERA_MENU, 'true');
    const ia = iaFalsa(elige({ consulta: 'por_producto', nombre: 'hotcakes de proteína', platillos: ['Protein Pancakes'] }), { frases: 'x' });
    await preguntar(A, { pregunta: '¿Cuántos hotcakes de proteína vendo?', clienteIA: ia });
    assert.equal(ia.llamadas[0].system, PR.SISTEMA_ELEGIR);
    assert.deepEqual(ia.llamadas[0].output_config.format.schema, PR.ESQUEMA_ELEGIR);
    assert.equal(menuQueRecibio(ia), undefined, 'mandó el menú sin la bandera de la 5.1');
    assert.deepEqual((await filas(A)).at(-1).parametros, { periodo: 'ultimos_28', orden: 'menos' });
  });

  await t('B3. con la de la 5.1 y esta apagada: todo es la 5.1 (su paso 1, sin lista, y su «no encontré ventas»)', async () => {
    await borrar(A);
    await cfg(A, PR.BANDERA_ENFOQUE, 'true');
    for (const val of [undefined, 'false']) {
      await cfg(A, PR.BANDERA_MENU, val);
      const ia = iaFalsa(elige({ consulta: 'por_producto', nombre: 'hotcakes de proteína', platillos: ['Protein Pancakes'] }));
      const r = await preguntar(A, { pregunta: '¿Cuántos hotcakes de proteína vendo?', clienteIA: ia });
      assert.equal(ia.llamadas[0].system, PR.SISTEMA_ELEGIR_ENFOQUE);
      assert.deepEqual(ia.llamadas[0].output_config.format.schema, PR.ESQUEMA_ELEGIR_ENFOQUE);
      assert.equal(menuQueRecibio(ia), undefined);
      assert.equal(r.respuesta.principal, 'No encontré ventas de ese platillo ni de esa categoría las últimas 4 semanas');
      assert.deepEqual((await filas(A)).at(-1).parametros, { periodo: 'ultimos_28', orden: 'mas', nombre: 'hotcakes de proteína', encontrado: false });
    }
  });

  await t('B4. con la lista del menú, escribir se ofrece solo si cabe la pregunta más cara (con el menú más grande) en el tope del mes', async () => {
    await borrar(A);
    await cfg(A, PR.BANDERA_ENFOQUE, 'true');
    await cfg(A, PR.BANDERA_MENU, undefined);
    // Queda un poco menos de lo que cuesta, como máximo, el paso 1 con el menú.
    const gastado = Math.round((5 - PR.MAXIMO_PASO_1_MENU + 0.001) * 1e5) / 1e5;
    await q(`INSERT INTO asistente_restaurante_gasto_ia (negocio_id, proposito, modelo, costo_usd, resultado) VALUES ($1, 'pregunta', 'm', $2, 'ok')`, [A, gastado]);
    assert.equal((await PR.vistaPreguntas(pool, { negocioId: A, ahora: AHORA })).libre, true, 'sin la lista, no cupo');
    await cfg(A, PR.BANDERA_MENU, 'true');
    const v = await PR.vistaPreguntas(pool, { negocioId: A, ahora: AHORA });
    assert.deepEqual([v.libre, v.ia.alTope], [false, false], 'con la lista ofreció escribir sin que cupiera');
    await borrar(A);
    assert.equal((await PR.vistaPreguntas(pool, { negocioId: A, ahora: AHORA })).libre, true);
  });

  // ═══ E. Con las dos banderas ═══════════════════════════════════════════
  for (const n of [A, B]) { await cfg(n, PR.BANDERA_ENFOQUE, 'true'); await cfg(n, PR.BANDERA_MENU, 'true'); }

  await t('E1. la IA recibe el menú de la sucursal (platillos, opciones, categorías; sin envíos ni otra sucursal) y el formato nuevo', async () => {
    await borrar(A);
    const ia = iaFalsa(elige({ consulta: 'por_producto', nombre: 'hotcakes de proteína', platillos: ['Protein Pancakes'], opciones: ['Hotcakes de Proteína'] }));
    await preguntar(A, { pregunta: '¿Cuántos hotcakes de proteína vendo?', clienteIA: ia });
    assert.equal(ia.llamadas[0].system, PR.SISTEMA_ELEGIR_MENU);
    assert.deepEqual(ia.llamadas[0].output_config.format.schema, PR.ESQUEMA_ELEGIR_MENU);
    const m = menuQueRecibio(ia);
    assert.deepEqual(m.platillos, ['Almuerzo Americano', 'Café', 'Combito de Omelette', 'Omelette de Claras', 'Protein Pancakes']);
    assert.deepEqual(m.opciones, ['Claras', 'Hotcakes', 'Hotcakes de Proteína', 'Natural']);
    assert.deepEqual(m.categorias, ['Bebidas', 'DESAYUNOS']);
    assert.ok(!/pizza|orilla|refresco|env[ií]o|precio|\$|\d{2}/i.test(JSON.stringify(m)), 'el menú trae algo de B, envíos o precios');
  });

  await t('E2. «hotcakes de proteína»: Protein Pancakes y la opción del Almuerzo, con cifras que cuadran; la redacción recibe el nombre del menú, no la pregunta', async () => {
    await borrar(A);
    const frase = 'Las 4 semanas anteriores fueron 7 piezas, $980.';
    const ia = iaFalsa(elige({ consulta: 'por_producto', nombre: 'hotcakes de proteína', platillos: ['PROTEIN PANCAKES'], opciones: ['hotcakes de proteina'] }), { frases: frase });
    const pregunta = '¿Cuántos hotcakes de proteína vendo? clave 4242';
    const r = await preguntar(A, { pregunta, clienteIA: ia });
    // 14 Protein Pancakes × $140; antes 7 × $140. Opción: 7 Almuerzos (días pares).
    assert.equal(r.respuesta.consulta, 'por_producto');
    assert.equal(r.respuesta.principal, 'Protein Pancakes las últimas 4 semanas: 14 piezas, $1,960');
    assert.equal(r.respuesta.cifra.valor, '+100 %');
    assert.equal(r.respuesta.frase, frase);
    assert.ok(r.respuesta.numeros.some((n) => n.e === 'Opción en Almuerzo Americano' && n.v === '7 veces'), JSON.stringify(r.respuesta.numeros));
    assert.match(r.respuesta.calcule, new RegExp(`Aparte, las veces que se escogió Hotcakes de Proteína como opción\\. Solo ${NOMBRE_A}\\.$`));
    const entrada = JSON.parse(ia.llamadas[1].messages[0].content);
    assert.equal(entrada.enfoque, 'Protein Pancakes');
    assert.ok(!/4242|clave|vendo\?/.test(ia.llamadas[1].messages[0].content), 'la redacción recibió la pregunta');
    assert.equal(ia.llamadas[1].system, PR.SISTEMA_REDACTAR_ENFOQUE);
    const f = (await filas(A)).at(-1);
    assert.deepEqual([f.consulta, f.parametros], ['por_producto', { periodo: 'ultimos_28', orden: 'mas', nombre: 'hotcakes de proteína',
      platillos: ['Protein Pancakes'], opciones: ['Hotcakes de Proteína'] }]);
    // Sin la redacción, la frase de Xabor con la opción aparte.
    const sola = await preguntar(A, { pregunta, clienteIA: iaFalsa(elige({ consulta: 'por_producto', platillos: ['Protein Pancakes'], opciones: ['Hotcakes de Proteína'] })) });
    assert.equal(sola.respuesta.frase, 'Las 4 semanas anteriores fueron 7 piezas, $980. Es el platillo que más se vendió. Como opción dentro de otros platillos se pidió 7 veces: Almuerzo Americano (7).');
  });

  await t('E3. «claras de huevo»: el Omelette de Claras y la opción del Combito, aparte; solo la opción; una categoría', async () => {
    await borrar(A);
    const x = await preguntar(A, { pregunta: '¿Cuántas claras de huevo vendo?',
      clienteIA: iaFalsa(elige({ consulta: 'por_producto', nombre: 'claras de huevo', platillos: ['Omelette de Claras'], opciones: ['Claras'] })) });
    // Cada 3 días: 4 Omelettes ($520) y 4 Combitos con claras.
    assert.equal(x.respuesta.principal, 'Omelette de Claras las últimas 4 semanas: 4 piezas, $520');
    assert.equal(x.respuesta.frase, 'Las 4 semanas anteriores no se vendió. Va en el lugar 5 de 5 platillos por piezas. Como opción dentro de otros platillos se pidió 4 veces: Combito de Omelette (4).');
    const op = await preguntar(A, { pregunta: '¿Cuántas veces piden claras en el combito?', clienteIA: iaFalsa(elige({ consulta: 'por_producto', opciones: ['Claras'] })) });
    assert.equal(op.respuesta.principal, 'Claras como opción las últimas 4 semanas: 4 veces');
    assert.equal(op.respuesta.frase, 'Las 4 semanas anteriores no se pidió. Se pidió en Combito de Omelette (4).');
    const beb = await preguntar(A, { pregunta: '¿Cuánto vendo de bebida?', clienteIA: iaFalsa(elige({ consulta: 'por_categoria', nombre: 'bebida', categorias: ['bebidas'] })) });
    // Café: 14 × $35.
    assert.equal(beb.respuesta.principal, 'Bebidas las últimas 4 semanas: $490');
  });

  await t('E4. un nombre que no está en el menú: «No supe qué platillo de tu menú es», sin la segunda llamada; queda anotado', async () => {
    await borrar(A);
    const ia = iaFalsa(elige({ consulta: 'por_producto', nombre: 'tamales oaxaqueños', platillos: ['Tamales oaxaqueños'] }));
    const r = await preguntar(A, { pregunta: '¿Cuántos tamales oaxaqueños vendí?', clienteIA: ia });
    assert.equal(r.respuesta.principal, 'No supe qué platillo de tu menú es');
    assert.match(r.respuesta.frase, /^Escríbelo como aparece en el menú\. Protein Pancakes es el que más se vendió las últimas 4 semanas: 14 piezas, \$1,960\.$/);
    assert.equal(ia.llamadas.length, 1, 'llamó a la IA para redactar «no supe»');
    assert.ok(!/tamal|oaxaque/i.test(JSON.stringify({ ...r.respuesta, pregunta: undefined })), 'repitió lo escrito');
    assert.deepEqual((await filas(A)).at(-1).parametros, { periodo: 'ultimos_28', orden: 'mas', nombre: 'tamales oaxaqueños', encontrado: false });
    // Si no escogió nada pero el nombre se parece, Xabor busca como en la 5.1.
    const cafe = await preguntar(A, { pregunta: '¿Cómo va el café?', clienteIA: iaFalsa(elige({ consulta: 'por_producto', nombre: 'cafés' })) });
    assert.equal(cafe.respuesta.principal, 'Café las últimas 4 semanas: 14 piezas, $490');
  });

  // ═══ X. Cada sucursal lo suyo ══════════════════════════════════════════
  await t('X1. un nombre de otra sucursal se ignora: A no ve la pizza de B; B ve la suya y su opción, y nada de A', async () => {
    await borrar(A); await borrar(B);
    const ra = await preguntar(A, { pregunta: '¿Cómo se vende la pizza?',
      clienteIA: iaFalsa(elige({ consulta: 'por_producto', nombre: 'pizza hawaiana', platillos: ['Pizza hawaiana'], opciones: ['Orilla rellena'] })) });
    assert.equal(ra.respuesta.principal, 'No supe qué platillo de tu menú es');
    const sinPregunta = (x) => JSON.stringify({ ...x.respuesta, pregunta: undefined });
    assert.ok(!/pizza|orilla|refresco/i.test(sinPregunta(ra)) && !sinPregunta(ra).includes(NOMBRE_B), 'A vio algo de B');
    assert.ok(!('platillos' in (await filas(A)).at(-1).parametros), 'anotó un nombre de B en A');
    const ib = iaFalsa(elige({ consulta: 'por_producto', nombre: 'orilla rellena', opciones: ['Orilla rellena'] }), { frases: 'x' });
    const rb = await preguntar(B, { pregunta: '¿Cuántas orillas rellenas?', clienteIA: ib });
    // B: una pizza diaria con orilla rellena, 14 días.
    assert.equal(rb.respuesta.principal, 'Orilla rellena como opción las últimas 4 semanas: 14 veces');
    assert.ok(!/protein|claras|almuerzo|omelette|café/i.test(JSON.stringify(menuQueRecibio(ib)) + sinPregunta(rb)), 'B vio algo de A');
    assert.equal((await filas(A)).length, 1);
    assert.equal((await filas(B)).length, 1);
  });

  await t('X2. con la lista del menú, todas las lecturas son de solo lectura y en una conexión propia', async () => {
    const vistas = [];
    const espia = {
      totalCount: 0,
      query: (sql, p) => pool.query(sql, p),
      connect: async () => {
        const c = await pool.connect();
        return { query: (sql, p) => { vistas.push(String(typeof sql === 'string' ? sql : sql.text).trim()); return c.query(sql, p); }, release: () => c.release() };
      },
    };
    const ia = iaFalsa(elige({ consulta: 'por_producto', platillos: ['Protein Pancakes'], opciones: ['Hotcakes de Proteína'] }), { frases: 'x' });
    await PR.contestarPregunta(espia, { negocioId: A, pregunta: '¿Y los hotcakes de proteína?', ahora: AHORA, clienteIA: ia });
    assert.ok(menuQueRecibio(ia), 'no mandó el menú');
    assert.ok(vistas.some((s) => /menu_modificadores_opciones/.test(s)), 'el menú no se leyó por la conexión propia');
    let abierta = false;
    for (const s of vistas) {
      if (s === 'BEGIN READ ONLY') { assert.equal(abierta, false); abierta = true; continue; }
      if (s === 'COMMIT') { assert.equal(abierta, true); abierta = false; continue; }
      assert.ok(abierta, `consulta fuera de la transacción de solo lectura: ${s.slice(0, 60)}`);
      assert.ok(!/^\s*(INSERT|UPDATE|DELETE|ALTER|DROP|CREATE|TRUNCATE)\b/i.test(s), `escribió: ${s.slice(0, 60)}`);
    }
    assert.equal(abierta, false);
  });

  await t('X3. si el menú no se puede leer, se pregunta como en la 5.1 y la pregunta se contesta', async () => {
    await borrar(A);
    const espia = {
      totalCount: 0,
      query: (sql, p) => pool.query(sql, p),
      connect: async () => {
        const c = await pool.connect();
        return {
          query: (sql, p) => (/menu_modificadores_opciones/.test(String(sql)) ? Promise.reject(new Error('se cayó')) : c.query(sql, p)),
          release: () => c.release(),
        };
      },
    };
    const ia = iaFalsa(elige({ consulta: 'por_producto', nombre: 'café' }), { frases: 'x' });
    const r = await PR.contestarPregunta(espia, { negocioId: A, pregunta: '¿Y el café?', ahora: AHORA, clienteIA: ia });
    assert.equal(ia.llamadas[0].system, PR.SISTEMA_ELEGIR_ENFOQUE);
    assert.equal(menuQueRecibio(ia), undefined);
    assert.equal(r.respuesta.principal, 'Café las últimas 4 semanas: 14 piezas, $490');
  });

  await limpiar();
} finally {
  await pool.end().catch(() => {});
}

console.log(`\n${pasadas} pasadas, ${fallidas} fallidas`);
if (fallidas) { for (const f of fallos) console.log(` - ${f}`); process.exit(1); }
