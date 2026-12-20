import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CATEGORIAS, SECTORES, COLORES, FIJAS, ordenar, leerUso, registrarUso, sectorPorId, TIPOS_SITIO, tipoSitioPorId } from '../js/categorias.js';

const mem = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)) }; };

test('dos niveles: 8 sectores con sus categorías, ids estables y únicos, etiquetas cortas, iconos y colores', () => {
  assert.deepEqual(SECTORES.map((s) => s.id), ['urbanismo', 'mobiliario', 'naturaleza', 'servicios', 'movilidad', 'negocios', 'restaurantes', 'supermercado']);
  assert.deepEqual(SECTORES.filter((s) => s.oculto).map((s) => s.id), ['negocios', 'restaurantes', 'supermercado']); // fuera de Capturar: se opera desde la ficha del sitio
  assert.deepEqual(sectorPorId('urbanismo').categorias.map((c) => c.id), ['obras', 'calle_cortada', 'roto', 'iluminacion', 'peligro', 'obstaculo', 'contenedor', 'semaforo', 'accesibilidad']);
  assert.deepEqual(sectorPorId('naturaleza').categorias.map((c) => c.id), ['arbol', 'planta', 'sendero', 'huerto']);
  assert.deepEqual(sectorPorId('mobiliario').categorias.map((c) => c.id), ['banco', 'farola', 'semaforo_elemento', 'fuente', 'papelera', 'contenedores', 'parque_infantil']);
  assert.deepEqual(sectorPorId('servicios').categorias.map((c) => c.id), ['bano', 'desfibrilador', 'punto_limpio', 'wifi']);
  assert.deepEqual(sectorPorId('movilidad').categorias.map((c) => c.id), ['cargador', 'aparcabicis', 'parada_bus', 'plaza_pmr']);
  assert.deepEqual(sectorPorId('negocios').categorias.map((c) => c.id), ['cerrado', 'horario', 'contacto']);
  assert.deepEqual(sectorPorId('restaurantes').categorias.map((c) => c.id), ['carta', 'ticket']);
  assert.deepEqual(sectorPorId('supermercado').categorias.map((c) => c.id), ['precio', 'oferta']);
  assert.equal(new Set(CATEGORIAS.map((c) => c.id)).size, CATEGORIAS.length);
  for (const s of SECTORES) { assert.ok(COLORES[s.familia]); assert.match(s.icono, /^<svg /); assert.ok(s.etiqueta.length <= 18); }
  for (const c of CATEGORIAS) {
    assert.match(c.id, /^[a-z_]+$/);
    assert.ok(c.etiqueta.length <= 24, c.etiqueta);
    assert.match(c.icono, /^<svg [^>]*>.*<\/svg>$/);
    assert.ok(COLORES[c.familia], c.familia);
    assert.ok(['toque', 'datos'].includes(c.aporte));
  }
});

test('la foto es de tercer plano: solo las categorías con datos (carta, precios) la ofrecen, y sus módulos la admiten opcional', () => {
  const m = (f) => JSON.parse(readFileSync(new URL(`../data/modulos/${f}.v1.json`, import.meta.url), 'utf8'));
  const inc = m('incidencia');
  // cada categoría de un toque usa valores que su módulo admite (el módulo publicado conserva valores ya sin botón, p. ej. «abierto»)
  for (const c of CATEGORIAS.filter((x) => x.aporte === 'toque')) {
    const permitidas = m(c.modulo).esquema_datos.properties.categoria.enum;
    for (const v of c.opciones ? c.opciones.map((o) => o[0]) : [c.id]) assert.ok(permitidas.includes(v), `${c.modulo}: ${v}`);
    assert.equal(m(c.modulo).captura.imagen, 'ausente');
  }
  assert.equal(inc.captura.imagen, 'ausente');
  for (const c of CATEGORIAS.filter((x) => x.aporte === 'datos')) assert.equal(m(c.modulo).captura.imagen, c.solo_manual ? 'ausente' : 'opcional', c.modulo);
});

test('ordenar: las 8 primeras no se mueven; el resto va por uso en este móvil', () => {
  const extra = ['a', 'b', 'c'].map((id) => ({ id, etiqueta: id }));
  const todas = [...CATEGORIAS.slice(0, FIJAS), ...extra];
  const base = CATEGORIAS.slice(0, FIJAS);
  const r = ordenar([...base, ...extra], { c: 5, a: 1, obras: 99 });
  assert.deepEqual(r.slice(0, FIJAS).map((c) => c.id), base.map((c) => c.id), 'por mucho que se use «obras», no se reordena');
  assert.deepEqual(r.slice(FIJAS).map((c) => c.id), ['c', 'a', 'b']);
  assert.deepEqual(ordenar(todas, {}).slice(FIJAS).map((c) => c.id), ['a', 'b', 'c'], 'sin datos, orden original');
  assert.equal(ordenar(CATEGORIAS, { x: 1 }).length, CATEGORIAS.length);
});

test('uso: se cuenta solo en el almacén local y tolera datos rotos', () => {
  const a = mem();
  assert.deepEqual(leerUso(a), {});
  registrarUso('obras', a); registrarUso('obras', a); registrarUso('roto', a);
  assert.deepEqual(leerUso(a), { obras: 2, roto: 1 });
  a.setItem('moondo.uso-categorias', '[1,2]'); assert.deepEqual(leerUso(a), {});
  a.setItem('moondo.uso-categorias', 'no json'); assert.deepEqual(leerUso(a), {});
  assert.doesNotThrow(() => registrarUso('x', { getItem: () => null, setItem: () => { throw new Error('lleno'); } }));
});

test('«Añadir un sitio»: tipos con tareas válidas para el registro punto y que la app sabe pedir', () => {
  assert.ok(TIPOS_SITIO.length >= 5);
  const conocidas = new Set(['carta', 'ticket', 'precio', 'oferta', 'horario', 'contacto']);
  for (const t of TIPOS_SITIO) {
    assert.match(t.id, /^[a-z_]+$/);
    assert.ok(t.tareas.length >= 1 && t.tareas.length <= 6, t.id);
    assert.equal(new Set(t.tareas).size, t.tareas.length);
    for (const x of t.tareas) assert.ok(conocidas.has(x), `${t.id}: tarea ${x}`);
  }
  assert.equal(tipoSitioPorId('turismo').tareas[0], 'horario');
  assert.equal(tipoSitioPorId('nada'), undefined);
});
