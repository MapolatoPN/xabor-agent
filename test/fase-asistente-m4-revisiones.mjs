// ASISTENTE DEL RESTAURANTE, Mejora 4: «qué revisé» (sin base).
//
// Con ventas INVENTADAS (el molde de fase-asistente-f1-reglas; nada de una
// sucursal real) se comprueba:
//   · la lista de revisiones cubre cada tipo de aviso una sola vez y los
//     semanales son justo los del lunes;
//   · anotar lo revisado NO cambia los avisos: con las mismas ventas, las
//     reglas de esta rama dan exactamente lo mismo que las del commit
//     anterior (499779f6), con las reglas de siempre y con las de la Mejora 2;
//   · cada revisión que corre deja su nota (ninguna queda «sin nota»);
//   · los mínimos: 29/30 ventas en la semana, 999/1,000 tickets en 90 días,
//     un día que no es lunes, una sucursal sin horario, una sin ventas;
//   · los textos: porqué de cada aviso que no sale (de la lista cerrada que
//     escribe priorizar), el título del botón, la nota del orden y los cuatro
//     grupos;
//   · lo que se guarda son solo claves de una lista cerrada y números.
import assert from 'assert';
import { execFileSync } from 'child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join, dirname } from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import {
  buscarHallazgos, sumarDias, periodosDe, TIPOS_HALLAZGO, TIPOS_SEMANALES, TIPOS_CONTROL,
} from '../src/asistenteRestaurante/reglas.js';
import { priorizar } from '../src/asistenteRestaurante/priorizar.js';
import { concretarHallazgos } from '../src/asistenteRestaurante/recomendaciones.js';
import {
  REVISIONES, REVISION_DE_TIPO, ESTADOS, FALTAS, MAXIMO_NO_MOSTRADOS, BANDERA_REVISADO,
  armarRevisiones, revisionesDeCorrida, porqueSinDatos, detalleSinNovedad, textoDeMotivo,
  tituloRevisado, armarRevisado, notaDeOrden,
} from '../src/asistenteRestaurante/revisiones.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const raiz = (r) => join(__dirname, '..', r);
const COMMIT_BASE = '499779f6';

let pasadas = 0, fallidas = 0; const fallos = [];
async function t(nombre, fn) {
  if (process.env.CASOS && !new RegExp(process.env.CASOS).test(nombre)) return;
  try { await fn(); console.log(`  OK  ${nombre}`); pasadas++; }
  catch (e) { console.log(`FALLO ${nombre}: ${e.message}`); fallidas++; fallos.push(`${nombre}: ${e.message}`); }
}

const LUNES = '2026-11-23';
const MARTES = '2026-11-24';
const HORARIO = { horarios: Object.fromEntries(['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado']
  .map((d) => [d, { abierto: true, apertura: '08:00', cierre: '22:00' }])) };

// El molde de fase-asistente-f1-reglas: 120 días con `porDia` ventas
// inventadas; el chilaquil (p1) se vende la mitad en las últimas 4 semanas,
// descuentos altos en la última, 3 ventas sin forma de pago, 1 fuera de
// horario, 1 pedido grande y un cliente frecuente que dejó de pedir.
function sucursal({ hoy = LUNES, porDia = 40, conGrande = true, menuTickets } = {}) {
  const ayer = sumarDias(hoy, -1);
  const { P, A } = periodosDe(ayer);
  let n = 0;
  const ventas = [];
  const tickets = { actual: [], anterior: [] };
  const franjaDe = (h) => (h < 12 ? 'manana' : h < 17 ? 'tarde' : 'noche');
  for (let d = 119; d >= 0; d--) {
    const fecha = sumarDias(ayer, -d);
    const dow = new Date(`${fecha}T12:00:00Z`).getUTCDay();
    for (let k = 0; k < porDia; k++) {
      n++;
      const hora = 8 + (k % 12);
      const utc = new Date(Date.parse(`${fecha}T${String(hora).padStart(2, '0')}:10:00-06:00`)).toISOString();
      const enP = fecha >= P.desde, enA = fecha >= A.desde && fecha <= A.hasta;
      const conP1 = enP ? k % 4 === 0 : k % 2 === 0;
      const grande = conGrande && k === 39 && d === 2;
      const neta = grande ? 9000 : 300 + (k % 5) * 40;
      const cliente = k === 0 && fecha < sumarDias(ayer, -30) ? 'c-frecuente' : (k === 1 ? `c-nuevo-${fecha}` : null);
      ventas.push({
        folio: `XAB-${n}`, clase: 'venta',
        instante: k === 7 && d === 1 ? new Date(Date.parse(`${fecha}T23:40:00-06:00`)).toISOString() : utc,
        fecha, hora: `${hora}:10`, neta,
        canal: k % 3 === 0 ? 'whatsapp' : 'mostrador', canal_etiqueta: k % 3 === 0 ? 'WhatsApp' : 'Mostrador',
        forma_pago: k === 5 && d < 3 ? null : 'efectivo', n_items: 2,
        items: [{ nombre: conP1 ? 'Chilaquiles' : 'Enchiladas' }, { nombre: 'Café' }],
        cortesia: false, cortesia_monto: 0,
        descuento: d < 7 && k < 8 ? 120 : (k === 0 ? 20 : 0), descuento_motivo: 'cliente frecuente', descuento_autorizo: 'Ana',
        cancelacion_motivo: null, cancelacion_autorizo: null,
        cliente_id: cliente, cliente_nombre: cliente === 'c-frecuente' ? 'MARÍA PÉREZ' : (cliente ? 'Cliente nuevo' : null),
        cliente_primera: cliente === 'c-frecuente' ? sumarDias(ayer, -119) : (cliente ? fecha : null), nombre_en_venta: null,
      });
      const tk = { negocio: 'n1', modalidad: 'recoger', neta: neta * 100, fecha, fecha_venta: fecha, dia: dow, franja: franjaDe(hora), desglose: true,
        lineas: [[conP1 ? 'p1' : 'p2', 'c1', 1, (neta - 60) * 100], ['p3', 'c2', 1, 6000]] };
      if (enP) tickets.actual.push(tk); else if (enA) tickets.anterior.push(tk);
    }
  }
  return {
    negocio: { id: 'n1', nombre: 'Sucursal de prueba' }, tz: 'America/Matamoros', hoy, ayer, ventas, eventosMesa: [],
    productos: { ...tickets, nombres: { productos: { p1: 'Chilaquiles', p2: 'Enchiladas', p3: 'Café' }, categorias: { c1: 'Desayunos', c2: 'Bebidas' } } },
    menu90: { tickets: menuTickets ?? porDia * 90, sinMovimiento: [{ nombre: 'Pozole', categoria: 'Caldos', unidades: 2 }] },
    reglasAtencion: HORARIO,
  };
}

// Lo que hace proceso.js: reglas → priorizar → lista de revisiones.
function correr(s, { v2 = false, memoria = {} } = {}) {
  const r = buscarHallazgos(s, v2 ? { concretar: concretarHallazgos } : {});
  const p = priorizar(r.hallazgos, { ...memoria, hoy: s.hoy, v2 });
  const revisiones = armarRevisiones({ notas: r.notas, hallazgos: p.todos, esLunes: r.esLunes });
  return { ...r, ...p, revisiones };
}
const estadoDe = (revisiones, clave) => revisiones.find((x) => x.clave === clave);
// Como pantalla.js: los hallazgos con su id y su título corto.
const conId = (todos) => todos.map((h, i) => ({ id: String(i + 1), tipo: h.tipo, impacto: h.impacto, motivo: h.motivo, titulo: h.titulo, encabezado: h.pantalla?.encabezado, silenciado: false }));
const tarjetasDe = (filas) => filas.filter((h) => h.motivo === 'elegido').map((h) => ({ id: h.id, tipo: h.tipo, encabezado: h.encabezado }));

// Las reglas del commit anterior, para comparar avisos con y sin anotaciones.
async function reglasBase() {
  let fuente;
  try {
    fuente = execFileSync('git', ['show', `${COMMIT_BASE}:src/asistenteRestaurante/reglas.js`], { cwd: raiz('.'), encoding: 'utf8', maxBuffer: 8 << 20 });
  } catch (e) { throw new Error(`no se pudo leer reglas.js de ${COMMIT_BASE} con git: ${e.message}`); }
  assert.ok(!fuente.includes('anotar('), `reglas.js de ${COMMIT_BASE} ya trae anotaciones: la comparación no probaría nada`);
  const servicios = pathToFileURL(raiz('src/services/')).href;
  const local = pathToFileURL(raiz('src/asistenteRestaurante/')).href;
  const reescrita = fuente.replace(/from '\.\.\/services\//g, `from '${servicios}`).replace(/from '\.\//g, `from '${local}`);
  assert.ok(!/from '\.\.?\//.test(reescrita), 'quedó un import relativo sin reescribir');
  const dir = mkdtempSync(join(tmpdir(), 'xabor-m4-reglas-'));
  const archivo = join(dir, 'reglas-base.mjs');
  writeFileSync(archivo, reescrita);
  try { return await import(pathToFileURL(archivo).href); }
  finally { rmSync(dir, { recursive: true, force: true }); }
}

const MOLDES = [
  ['lunes', () => sucursal()],
  ['martes', () => sucursal({ hoy: MARTES })],
  ['sin pedido grande', () => sucursal({ conGrande: false })],
  ['pocas ventas', () => sucursal({ porDia: 4 })],
  ['sin ventas', () => sucursal({ porDia: 0 })],
  ['sin horario', () => ({ ...sucursal({ hoy: MARTES }), reglasAtencion: null })],
];

// ═══ Catálogo ═══════════════════════════════════════════════════════════════
await t('C1. cada tipo de aviso pertenece a exactamente una revisión, y no hay tipos inventados', () => {
  const vistos = REVISIONES.flatMap((r) => r.tipos);
  assert.deepStrictEqual([...vistos].sort(), [...TIPOS_HALLAZGO].sort(), 'la lista de revisiones no cubre los tipos tal cual');
  assert.strictEqual(new Set(vistos).size, vistos.length, 'un tipo está en dos revisiones');
  for (const tipo of TIPOS_HALLAZGO) assert.ok(REVISION_DE_TIPO[tipo], `${tipo} sin revisión`);
  assert.strictEqual(new Set(REVISIONES.map((r) => r.clave)).size, REVISIONES.length, 'clave repetida');
  assert.strictEqual(REVISIONES.length, 17);
});

await t('C2. los semanales son justo los del lunes: 12 revisiones entre semana, 17 el lunes', () => {
  const delLunes = REVISIONES.filter((r) => r.lunes).flatMap((r) => r.tipos).sort();
  assert.deepStrictEqual(delLunes, [...TIPOS_SEMANALES].sort());
  assert.strictEqual(REVISIONES.filter((r) => !r.lunes).length, 12);
  assert.strictEqual(BANDERA_REVISADO, 'asistente_restaurante_revisiones_v1');
});

// ═══ Anotar no cambia los avisos ════════════════════════════════════════════
const base = await reglasBase();
for (const [nombre, molde] of MOLDES) {
  for (const v2 of [false, true]) {
    await t(`A1. ${nombre}${v2 ? ' (Mejora 2)' : ''}: mismos avisos, mismo umbral y mismo lunes que en ${COMMIT_BASE}`, () => {
      const op = v2 ? { concretar: concretarHallazgos } : {};
      const antes = base.buscarHallazgos(molde(), op);
      const ahora = buscarHallazgos(molde(), op);
      assert.deepStrictEqual(ahora.hallazgos, antes.hallazgos);
      assert.strictEqual(ahora.umbralGrande, antes.umbralGrande);
      assert.strictEqual(ahora.esLunes, antes.esLunes);
      assert.ok(ahora.notas && typeof ahora.notas === 'object');
    });
  }
}

await t('A2. las notas no se cuelan en los avisos ni en el contexto que recibe la Mejora 2', () => {
  let visto = null;
  const r = buscarHallazgos(sucursal(), { concretar: (todos, ctx) => { visto = ctx; return todos; } });
  assert.ok(!JSON.stringify(r.hallazgos).includes('comparados'), 'una nota terminó dentro de un aviso');
  assert.strictEqual(typeof visto.anotar, 'function');
  assert.ok(!('notas' in visto), 'el contexto de la Mejora 2 trae las notas');
});

// ═══ Cada revisión deja su nota ══════════════════════════════════════════════
for (const [nombre, molde] of MOLDES) {
  await t(`N1. ${nombre}: toda revisión que corre deja nota; las del lunes no corren otro día`, () => {
    const s = molde();
    const r = buscarHallazgos(s);
    const lunes = r.esLunes;
    for (const rev of REVISIONES) {
      if (rev.lunes && !lunes) assert.ok(!(rev.clave in r.notas), `${rev.clave} anotó un día que no es lunes`);
      else assert.ok(rev.clave in r.notas, `${rev.clave} no dejó nota`);
    }
    const lista = armarRevisiones({ notas: r.notas, hallazgos: r.hallazgos, esLunes: lunes });
    assert.ok(!lista.some((x) => x.falta === 'sin_nota'), 'quedó una revisión «sin nota»');
    assert.strictEqual(lista.length, REVISIONES.length);
  });
}

// ═══ Estados con el molde ════════════════════════════════════════════════════
await t('E1. lunes: lo que encontró es «aviso»; lo que revisó sin encontrar, «sin novedad»; lo que no alcanzó, «no pude»', () => {
  const { revisiones } = correr(sucursal());
  const e = (c) => estadoDe(revisiones, c);
  for (const c of ['descuentos', 'sin_forma_pago', 'fuera_horario', 'productos', 'clientes_dejaron', 'pedidos_grandes', 'poca_venta']) {
    assert.strictEqual(e(c).estado, 'aviso', c);
  }
  for (const c of ['cancelaciones', 'cortesias', 'incompletas', 'categorias', 'canales', 'dias', 'franjas', 'clientes_cambiaron']) {
    assert.strictEqual(e(c).estado, 'sin_novedad', c);
  }
  assert.deepStrictEqual(e('nuevos_regresan'), { clave: 'nuevos_regresan', estado: 'sin_datos', falta: 'pocos_nuevos', comparados: 28, minimo: 30 });
  assert.strictEqual(e('combinaciones').falta, 'sin_comparables');
  assert.deepStrictEqual(e('dias'), { clave: 'dias', estado: 'sin_novedad', comparados: 7, total: 7, minimo: 30 });
  assert.strictEqual(e('productos').avisos, 2, 'producto_baja y producto_sube cuentan como dos avisos de la misma revisión');
});

await t('E2. martes: las 5 del lunes «no tocan» y el botón cuenta 12', () => {
  const { revisiones } = correr(sucursal({ hoy: MARTES }));
  const noToca = revisiones.filter((x) => x.estado === 'no_toca').map((x) => x.clave).sort();
  assert.deepStrictEqual(noToca, REVISIONES.filter((r) => r.lunes).map((r) => r.clave).sort());
  assert.strictEqual(tituloRevisado(revisiones, 3), 'Revisé 12 cosas · 3 avisos');
});

await t('E3. 30 ventas en la semana alcanzan y 29 no (descuentos, cancelaciones y cortesías)', () => {
  // 4 por día = 28 en la semana; 5 por día = 35.
  const pocas = correr(sucursal({ porDia: 4 })).revisiones;
  for (const c of ['descuentos', 'cancelaciones', 'cortesias']) {
    assert.deepStrictEqual(estadoDe(pocas, c), { clave: c, estado: 'sin_datos', falta: 'pocas_ventas', minimo: 30, ventas: 28 });
  }
  assert.strictEqual(porqueSinDatos(estadoDe(pocas, 'descuentos')), 'hubo 28 ventas en la semana y hacen falta 30');
  const s = sucursal({ porDia: 4 });
  // Se agregan 2 ventas en la semana: 30, justo el mínimo.
  const molde = s.ventas.find((v) => v.fecha === s.ayer);
  s.ventas.push({ ...molde, folio: 'XAB-E3a' }, { ...molde, folio: 'XAB-E3b' });
  const justas = buscarHallazgos(s).notas;
  assert.deepStrictEqual(justas.descuentos, { ventas: 30 });
  s.ventas.pop();
  assert.strictEqual(buscarHallazgos(s).notas.descuentos.falta, 'pocas_ventas');
});

await t('E4. «productos con poca venta»: 1,000 tickets en 90 días alcanzan y 999 no', () => {
  const con = (n) => estadoDe(correr(sucursal({ menuTickets: n })).revisiones, 'poca_venta');
  assert.deepStrictEqual(con(999), { clave: 'poca_venta', estado: 'sin_datos', falta: 'pocos_tickets', minimo: 1000, tickets: 999 });
  assert.strictEqual(porqueSinDatos(con(999)), 'hacen falta 1,000 tickets en 90 días');
  assert.strictEqual(con(1000).estado, 'aviso');
  const s = sucursal({ menuTickets: 1000 });
  s.menu90.sinMovimiento = [];
  assert.deepStrictEqual(estadoDe(correr(s).revisiones, 'poca_venta'), { clave: 'poca_venta', estado: 'sin_novedad', tickets: 1000 });
});

await t('E5. sin horario capturado: «fuera del horario» no se pudo revisar, y lo dice', () => {
  const { revisiones } = correr({ ...sucursal({ hoy: MARTES }), reglasAtencion: null });
  const e = estadoDe(revisiones, 'fuera_horario');
  assert.deepStrictEqual(e, { clave: 'fuera_horario', estado: 'sin_datos', falta: 'sin_horario' });
  assert.strictEqual(porqueSinDatos(e), 'la sucursal no tiene horario capturado');
  assert.strictEqual(tituloRevisado(revisiones, 3), 'Revisé 11 de 12 cosas · 3 avisos');
});

await t('E6. sin ventas: nada sale «sin novedad» (sería mentir) y cada una dice por qué', () => {
  const { revisiones } = correr(sucursal({ porDia: 0 }));
  assert.ok(revisiones.every((x) => x.estado === 'sin_datos'), revisiones.filter((x) => x.estado !== 'sin_datos').map((x) => x.clave).join(', '));
  for (const x of revisiones) assert.notStrictEqual(porqueSinDatos(x), 'no se pudo revisar', `${x.clave} sin porqué propio`);
  assert.strictEqual(porqueSinDatos(estadoDe(revisiones, 'productos')), 'ningún producto llega a 100 tickets en 4 semanas');
  assert.strictEqual(porqueSinDatos(estadoDe(revisiones, 'dias')), 'faltan ventas de las 8 semanas que compara');
  assert.strictEqual(tituloRevisado(revisiones, 0), 'Revisé 0 de 17 cosas · sin avisos');
});

await t('E7. con pocas ventas: comparó 1 de 3 productos y ningún día llegó al mínimo', () => {
  const { revisiones } = correr(sucursal({ porDia: 4 }));
  assert.strictEqual(detalleSinNovedad(estadoDe(revisiones, 'productos')), 'comparé 1 de 3 productos');
  const dias = estadoDe(revisiones, 'dias');
  assert.deepStrictEqual(dias, { clave: 'dias', estado: 'sin_datos', falta: 'sin_comparables', comparados: 0, total: 7, minimo: 30 });
  assert.strictEqual(porqueSinDatos(dias), 'ningún día llega a 30 tickets en 4 semanas');
});

await t('E8. un aviso apagado o callado sigue contando como revisado con aviso (no como «sin novedad»)', () => {
  const s = sucursal({ hoy: MARTES });
  const r = buscarHallazgos(s);
  const firma = r.hallazgos.find((h) => h.tipo === 'ventas_sin_forma_pago').firma;
  const { revisiones, todos } = correr(s, { memoria: { tiposApagados: ['descuentos_altos'], silenciados: [firma] } });
  assert.strictEqual(estadoDe(revisiones, 'descuentos').estado, 'aviso');
  assert.strictEqual(estadoDe(revisiones, 'sin_forma_pago').estado, 'aviso');
  const filas = conId(todos);
  const R = armarRevisado({ revisiones, hallazgos: filas, tarjetas: tarjetasDe(filas) });
  assert.ok(R.noMuestro.some((x) => x.texto === 'Descuentos arriba de lo normal' && x.porque === 'lo apagaste en Configuración'));
  assert.ok(R.noMuestro.some((x) => x.texto === '3 ventas sin forma de pago' && x.porque === 'pediste no avisar de esto'));
});

// ═══ Textos ═══════════════════════════════════════════════════════════════
await t('T1. cada motivo que escribe priorizar tiene su frase (ninguno cae en «no se muestra»)', () => {
  const s = sucursal();
  const r = buscarHallazgos(s);
  const firmas = r.hallazgos.map((h) => h.firma);
  const mostrados = [
    { firma: firmas[3], fecha: sumarDias(LUNES, -1), impacto: 1e9 },
    { firma: firmas[4], fecha: sumarDias(LUNES, -3), impacto: 1e9 },
    { firma: r.hallazgos.find((h) => h.tipo === 'poca_venta').firma, fecha: sumarDias(LUNES, -10), impacto: 0 },
  ];
  const vistos = new Set();
  for (const memoria of [{}, { mostrados }, { tiposApagados: ['clientes_dejaron'] }, { silenciados: [firmas[0]] },
    { noUtilPorTipo: { poca_venta: 2 } }, { minimos: { producto_baja: 1e9 } }, { maximo: 1 }]) {
    for (const v2 of [false, true]) {
      for (const h of priorizar(buscarHallazgos(s, v2 ? { concretar: concretarHallazgos } : {}).hallazgos, { ...memoria, hoy: LUNES, v2 }).todos) {
        if (h.motivo === 'elegido') continue;
        vistos.add(h.motivo);
        assert.notStrictEqual(textoDeMotivo(h.motivo), 'no se muestra', `«${h.motivo}» no tiene frase`);
      }
    }
  }
  for (const m of ['no cupo (máximo 1 al día)', 'ya se mostró hace 1 días y no empeoró', 'ya se mostró hace 3 días y no empeoró',
    'tipo apagado', 'no avisar de esto', 'no útil (informativo)', 'ya se mostró hace 10 días']) {
    assert.ok(vistos.has(m), `la prueba no llegó a ver «${m}» (vistos: ${[...vistos].join(' | ')})`);
  }
  assert.ok([...vistos].some((m) => /^menos de \$\d+ en juego$/.test(m)), 'no vio «menos de $N en juego»');
});

await t('T2. las frases de cada motivo', () => {
  assert.strictEqual(textoDeMotivo('no cupo (máximo 3 al día)'), 'no cupo (máximo 3 al día)');
  assert.strictEqual(textoDeMotivo('ya se mostró hace 0 días y no empeoró'), 'te lo mostré hoy y no empeoró');
  assert.strictEqual(textoDeMotivo('ya se mostró hace 1 días y no empeoró'), 'te lo mostré ayer y no empeoró');
  assert.strictEqual(textoDeMotivo('ya se mostró hace 2 días y no empeoró'), 'te lo mostré hace 2 días y no empeoró');
  assert.strictEqual(textoDeMotivo('ya se mostró hace 10 días'), 'te lo mostré hace 10 días');
  assert.strictEqual(textoDeMotivo('menos de $500 en juego'), 'menos de $500 en juego');
  assert.strictEqual(textoDeMotivo('menos de $1500 en juego'), 'menos de $1,500 en juego');
  assert.strictEqual(textoDeMotivo('tipo apagado'), 'lo apagaste en Configuración');
  assert.strictEqual(textoDeMotivo('no avisar de esto'), 'pediste no avisar de esto');
  assert.strictEqual(textoDeMotivo('no útil (informativo)'), 'lo marcaste como no útil');
  assert.strictEqual(textoDeMotivo('la IA eligió otro'), 'la IA eligió otros');
  assert.strictEqual(textoDeMotivo('forma: falta la acción'), 'no pasó la revisión de Xabor');
  assert.strictEqual(textoDeMotivo('elegido', { silenciado: true }), 'pediste no avisar de esto');
  // Lo que no está en la lista no llega tal cual a la pantalla.
  for (const m of ['<img src=x onerror=alert(1)>', 'no cupo (máximo 3 al día) <b>', 'MARÍA PÉREZ', '', null, undefined, 42]) {
    assert.strictEqual(textoDeMotivo(m), 'no se muestra', String(m));
  }
});

await t('T3. el título del botón', () => {
  const de = (estados) => estados.map((estado, i) => ({ clave: REVISIONES[i].clave, estado }));
  const doce = Array(12).fill('sin_novedad');
  assert.strictEqual(tituloRevisado(de([...doce, ...Array(5).fill('no_toca')]), 3), 'Revisé 12 cosas · 3 avisos');
  assert.strictEqual(tituloRevisado(de(['sin_datos', 'sin_datos', 'sin_datos', ...Array(9).fill('aviso'), ...Array(5).fill('no_toca')]), 1),
    'Revisé 9 de 12 cosas · 1 aviso');
  assert.strictEqual(tituloRevisado(de([...doce, ...Array(5).fill('sin_novedad')]), 0), 'Revisé 17 cosas · sin avisos');
  assert.strictEqual(tituloRevisado(de(['aviso']), 1), 'Revisé 1 cosa · 1 aviso');
});

await t('T4. lo que comparó cada «sin novedad»', () => {
  assert.strictEqual(detalleSinNovedad({ clave: 'dias', comparados: 7, total: 7 }), 'comparé los 7 días');
  assert.strictEqual(detalleSinNovedad({ clave: 'categorias', comparados: 2, total: 9 }), 'comparé 2 de 9 categorías');
  assert.strictEqual(detalleSinNovedad({ clave: 'franjas', comparados: 1, total: 1 }), 'comparé 1 franja');
  assert.strictEqual(detalleSinNovedad({ clave: 'combinaciones', comparados: 4, total: 4 }), 'comparé los 4 pares');
  assert.strictEqual(detalleSinNovedad({ clave: 'clientes_dejaron', comparados: 51 }), 'seguí a 51 clientes frecuentes');
  assert.strictEqual(detalleSinNovedad({ clave: 'clientes_dejaron', comparados: 1 }), 'seguí a 1 cliente frecuente');
  assert.strictEqual(detalleSinNovedad({ clave: 'clientes_cambiaron', comparados: 6 }), 'seguí a 6 clientes');
  assert.strictEqual(detalleSinNovedad({ clave: 'descuentos', ventas: 280 }), '');
  assert.strictEqual(detalleSinNovedad({ clave: 'productos', comparados: 0, total: 3 }), '');
  assert.strictEqual(detalleSinNovedad({ clave: 'productos', comparados: 1234, total: 5678 }), 'comparé 1,234 de 5,678 productos');
});

await t('T5. el porqué de cada «no pude revisar»', () => {
  assert.strictEqual(porqueSinDatos({ clave: 'descuentos', falta: 'sin_ventas' }), 'no hubo ventas en la semana');
  assert.strictEqual(porqueSinDatos({ clave: 'descuentos', falta: 'pocas_ventas', ventas: 1, minimo: 30 }), 'hubo 1 venta en la semana y hacen falta 30');
  assert.strictEqual(porqueSinDatos({ clave: 'descuentos', falta: 'pocas_ventas' }), 'hubo muy pocas ventas en la semana');
  assert.strictEqual(porqueSinDatos({ clave: 'productos', falta: 'sin_detalle' }), 'no se pudo leer el detalle de los productos');
  assert.strictEqual(porqueSinDatos({ clave: 'nuevos_regresan', falta: 'pocos_nuevos', minimo: 30 }), 'hacen falta 30 clientes nuevos al mes');
  assert.strictEqual(porqueSinDatos({ clave: 'clientes_dejaron', falta: 'sin_comparables', minimo: 4 }), 'no hay clientes con 4 visitas o más registradas');
  assert.strictEqual(porqueSinDatos({ clave: 'canales', falta: 'sin_comparables', minimo: 30 }), 'ningún canal llega a 30 tickets en 4 semanas');
  assert.strictEqual(porqueSinDatos({ clave: 'combinaciones', falta: 'sin_comparables' }), 'ninguna combinación se repite lo suficiente');
  for (const f of FALTAS) assert.ok(porqueSinDatos({ clave: 'productos', falta: f }).length > 5, f);
});

await t('T6. la nota del orden sale de las tarjetas que de verdad salieron', () => {
  const tj = (...tipos) => tipos.map((tipo, i) => ({ id: String(i), tipo }));
  assert.strictEqual(notaDeOrden({ tarjetas: [] }), null);
  assert.strictEqual(notaDeOrden({ tarjetas: tj('producto_baja') }), null, 'con una tarjeta no hay orden que explicar');
  // Mejora 2: decisión / buena noticia / informativo.
  assert.strictEqual(notaDeOrden({ tarjetas: tj('producto_baja', 'producto_sube'), v2: true }), 'primero lo que pide una decisión');
  assert.strictEqual(notaDeOrden({ tarjetas: tj('producto_sube', 'poca_venta'), v2: true }), 'primero las buenas noticias');
  assert.strictEqual(notaDeOrden({ tarjetas: tj('producto_baja', 'clientes_dejaron', 'descuentos_altos'), v2: true }), 'de más a menos pesos en juego');
  // Reglas de siempre: control primero, luego el orden de la IA o los pesos.
  assert.strictEqual(notaDeOrden({ tarjetas: tj('descuentos_altos', 'producto_baja') }), 'las de control van primero');
  assert.strictEqual(notaDeOrden({ tarjetas: tj('descuentos_altos', 'cortesias_altas') }), 'de más a menos pesos en juego');
  assert.strictEqual(notaDeOrden({ tarjetas: tj('producto_baja', 'canal_sube').map((x) => ({ ...x, redactadoConIA: true })) }), 'en el orden que propuso la IA');
  assert.ok(TIPOS_CONTROL.includes('descuentos_altos'));
});

// ═══ La lista que se pinta ═════════════════════════════════════════════════
await t('L1. martes: los cuatro grupos y el pie de los lunes', () => {
  const { revisiones, todos } = correr(sucursal({ hoy: MARTES }));
  const filas = conId(todos);
  const tarjetas = tarjetasDe(filas);
  const R = armarRevisado({ revisiones, hallazgos: filas, tarjetas });
  assert.strictEqual(R.titulo, 'Revisé 12 cosas · 3 avisos');
  assert.deepStrictEqual(R.muestro.map((x) => x.texto), ['Descuentos arriba de lo normal', '3 ventas sin forma de pago', '1 venta fuera del horario']);
  assert.deepStrictEqual(R.noMuestro, [
    { texto: '«Chilaquiles» vende menos', porque: 'no cupo (máximo 3 al día)' },
    { texto: '«Enchiladas» vende más', porque: 'no cupo (máximo 3 al día)' },
    { texto: '1 cliente frecuente no ha vuelto', porque: 'no cupo (máximo 3 al día)' },
  ]);
  assert.strictEqual(R.noMuestroMas, 0);
  assert.deepStrictEqual(R.sinNovedad.map((x) => x.texto), ['Cancelaciones', 'Cortesías', 'Ventas con datos incompletos', 'Categorías', 'Canales de venta', 'Días de la semana', 'Horas del día']);
  assert.strictEqual(R.sinNovedad.find((x) => x.texto === 'Días de la semana').detalle, 'comparé los 7 días');
  assert.deepStrictEqual(R.noPude, []);
  assert.strictEqual(R.lunes, 'Los lunes reviso además 5 cosas: clientes nuevos que regresan, pedidos grandes, platillos que se piden juntos, productos con poca venta y clientes que cambiaron su forma de pedir.');
  // Cada aviso del día está en «te muestro» o en «no te muestro», una sola vez.
  assert.strictEqual(R.muestro.length + R.noMuestro.length, todos.length);
});

await t('L2. lunes: no hay pie, y lo que no pudo revisar dice por qué', () => {
  const { revisiones, todos } = correr(sucursal());
  const filas = conId(todos);
  const R = armarRevisado({ revisiones, hallazgos: filas, tarjetas: tarjetasDe(filas) });
  assert.strictEqual(R.lunes, null);
  assert.strictEqual(R.titulo, 'Revisé 15 de 17 cosas · 3 avisos');
  assert.deepStrictEqual(R.noPude, [
    { texto: 'Clientes nuevos que regresan', porque: 'hacen falta 30 clientes nuevos al mes' },
    { texto: 'Platillos que se piden juntos', porque: 'ninguna combinación llega a 30 tickets juntos' },
  ]);
});

await t('L3. «no te muestro»: primero control, luego por pesos; tope de 50 y «y N más»', () => {
  const revisiones = armarRevisiones({ notas: {}, hallazgos: [], esLunes: false });
  const muchos = Array.from({ length: 60 }, (_, i) => ({ id: String(i + 1), tipo: i % 2 ? 'producto_baja' : 'cortesias_altas', impacto: i, motivo: 'no cupo (máximo 3 al día)', encabezado: `Aviso ${i + 1}` }));
  const R = armarRevisado({ revisiones, hallazgos: muchos, tarjetas: [{ id: '60', tipo: 'producto_baja', encabezado: 'Aviso 60' }] });
  assert.strictEqual(R.noMuestro.length, MAXIMO_NO_MOSTRADOS);
  assert.strictEqual(R.noMuestroMas, 59 - MAXIMO_NO_MOSTRADOS);
  assert.strictEqual(R.noMuestro[0].texto, 'Aviso 59', 'la cortesía de más pesos va primero');
  assert.ok(R.noMuestro.slice(0, 30).every((x) => Number(x.texto.split(' ')[1]) % 2 === 1), 'control (cortesías) antes que productos');
  assert.ok(!R.noMuestro.some((x) => x.texto === 'Aviso 60'), 'la tarjeta que se muestra también salió en «no te muestro»');
  // Con la Mejora 2, el orden de sus tres grupos: decisión, buena noticia, informativo.
  const v2 = armarRevisado({ revisiones, v2: true, hallazgos: [
    { id: '1', tipo: 'poca_venta', impacto: 0, motivo: 'no cupo (máximo 3 al día)', encabezado: 'Info' },
    { id: '2', tipo: 'producto_sube', impacto: 900, motivo: 'no cupo (máximo 3 al día)', encabezado: 'Buena' },
    { id: '3', tipo: 'producto_baja', impacto: 100, motivo: 'no cupo (máximo 3 al día)', encabezado: 'Decisión' },
  ] });
  assert.deepStrictEqual(v2.noMuestro.map((x) => x.texto), ['Decisión', 'Buena', 'Info']);
});

await t('L4. el título corto que falta se toma del nombre del tipo; nada de HTML ni de nombres de clientes', () => {
  const revisiones = armarRevisiones({ notas: {}, hallazgos: [], esLunes: false });
  const R = armarRevisado({ revisiones, hallazgos: [
    { id: '1', tipo: 'clientes_dejaron', impacto: 10, motivo: 'tipo apagado', encabezado: null, titulo: 'MARÍA PÉREZ no ha vuelto' },
    { id: '2', tipo: 'inventado', impacto: 10, motivo: 'tipo apagado', encabezado: 'no debe salir' },
    { id: '3', tipo: 'canal_baja', impacto: 10, motivo: 'tipo apagado', encabezado: `  muy   ${'largo '.repeat(30)}` },
  ] });
  assert.strictEqual(R.noMuestro.length, 2, 'un tipo que no existe se coló');
  assert.ok(!JSON.stringify(R).includes('MARÍA'), 'el nombre de un cliente llegó a la lista');
  assert.ok(R.noMuestro[0].texto.length > 3);
  const largo = R.noMuestro.find((x) => x.texto.startsWith('muy'));
  assert.ok(largo.texto.length <= 80 && largo.texto.endsWith('…'), largo.texto);
  // Con el molde real tampoco llega ningún nombre de cliente.
  const { revisiones: rv, todos } = correr(sucursal());
  const filas = conId(todos);
  const conTodo = armarRevisado({ revisiones: rv, hallazgos: filas, tarjetas: tarjetasDe(filas) });
  assert.ok(!/MARÍA|PÉREZ|Ana\b/.test(JSON.stringify(conTodo)), 'un nombre llegó a la lista');
});

await t('L5. una corrida de antes (sin lista) no tiene «qué revisé»', () => {
  assert.strictEqual(armarRevisado({ revisiones: null, hallazgos: [], tarjetas: [] }), null);
  assert.strictEqual(armarRevisado({ revisiones: [], hallazgos: [], tarjetas: [] }), null);
});

// ═══ Lo que se guarda ═════════════════════════════════════════════════════
await t('G1. solo claves de la lista cerrada y números enteros; nada de textos ni nombres', () => {
  const permitidas = new Set(['clave', 'estado', 'falta', 'comparados', 'total', 'minimo', 'ventas', 'tickets', 'avisos']);
  for (const [nombre, molde] of MOLDES) {
    for (const v2 of [false, true]) {
      const { revisiones } = correr(molde(), { v2 });
      assert.ok(revisiones.length <= 40, 'más de 40: la base lo rechazaría');
      for (const x of revisiones) {
        for (const [k, v] of Object.entries(x)) {
          assert.ok(permitidas.has(k), `${nombre}: llave ${k}`);
          if (k === 'clave') assert.ok(REVISIONES.some((r) => r.clave === v));
          else if (k === 'estado') assert.ok(ESTADOS.includes(v));
          else if (k === 'falta') assert.ok(FALTAS.includes(v));
          else assert.ok(Number.isSafeInteger(v) && v >= 0, `${nombre}: ${x.clave}.${k}=${v}`);
        }
      }
      const json = JSON.stringify(revisiones);
      assert.ok(!/Chilaquiles|Enchiladas|MARÍA|WhatsApp|Ana/.test(json), `${nombre}: un nombre se guardaría`);
      assert.deepStrictEqual(revisionesDeCorrida(JSON.parse(json)), revisiones, `${nombre}: no sobrevive a la lectura`);
    }
  }
});

await t('G2. al leer, lo que no cumple la lista cerrada se descarta', () => {
  assert.strictEqual(revisionesDeCorrida(null), null);
  assert.strictEqual(revisionesDeCorrida('[]'), null);
  assert.strictEqual(revisionesDeCorrida({ clave: 'descuentos' }), null);
  const leida = revisionesDeCorrida([
    { clave: 'descuentos', estado: 'aviso', avisos: 1, texto: '<script>alert(1)</script>', nombre: 'MARÍA' },
    { clave: 'descuentos', estado: 'sin_novedad' },               // repetida
    { clave: 'inventada', estado: 'aviso' },                       // no existe
    { clave: 'cortesias', estado: 'roto' },                        // estado fuera de la lista
    { clave: 'cancelaciones', estado: 'sin_datos', falta: 'porque_si' }, // falta fuera de la lista
    { clave: 'productos', estado: 'sin_novedad', comparados: -1, total: 1.5, minimo: '100' }, // números malos
    null, 'texto', 7,
  ]);
  assert.deepStrictEqual(leida, [{ clave: 'descuentos', estado: 'aviso', avisos: 1 }, { clave: 'productos', estado: 'sin_novedad' }]);
});

console.log(`\n${pasadas} pasadas, ${fallidas} fallidas`);
if (fallidas) { for (const f of fallos) console.log(` - ${f}`); process.exit(1); }
