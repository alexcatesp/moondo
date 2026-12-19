import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { normalizarNombre, idLugar, lugarDe, celdasDeLugar, esIdLugar, fusionar, agruparPorLugar, mismoLugar, testigosPorLugar } from '../js/lugar.js';
import { vecinas, codificar } from '../js/geohash.js';

const V = JSON.parse(readFileSync(new URL('../../tools/lugar_vectores.json', import.meta.url), 'utf8'));

test('vectores compartidos con tools/lugar.py: normalización, identificadores, vecinas y fusiones', () => {
  for (const [n, esperado] of V.normalizar) assert.equal(normalizarNombre(n), esperado);
  for (const x of V.ids) assert.equal(idLugar(x.lat, x.lon, x.nombre), x.id);
  for (const [g, celdas] of V.vecinas) assert.deepEqual(celdasDeLugar(g + ':'), celdas);
  for (const c of V.fusiones) { const canon = fusionar(c.fusiones, c.umbral); for (const [k, v] of Object.entries(c.esperado)) assert.equal(canon(k), v); }
});

test('dos personas que fotografían el mismo local con otra escritura obtienen el mismo identificador', () => {
  assert.equal(idLugar(41.652, -4.724, 'Bar Sol'), idLugar(41.652, -4.724, '  BAR   sol '));
  assert.equal(idLugar(41.652, -4.724, 'Café El Rincón'), idLugar(41.652, -4.724, 'CAFE, el rincon!'));
  assert.notEqual(idLugar(41.652, -4.724, 'Bar Sol'), idLugar(41.652, -4.724, 'Bar Luna'));
  assert.match(idLugar(41.652, -4.724, 'Bar Sol'), /^[0-9a-z]{8}:bar sol$/);
});

test('celdas límite: un punto junto al borde cae en una vecina, y las 9 celdas lo reúnen', () => {
  const g = codificar(41.652, -4.724, 8);
  const v = vecinas(g);
  assert.equal(v.length, 9);
  assert.ok(v.includes(g));
  // un punto a ~25 m (más que una celda en latitud) está en otra celda, pero dentro de las vecinas
  const otro = codificar(41.652 + 0.00022, -4.724, 8);
  assert.notEqual(otro, g);
  assert.ok(v.includes(otro));
  assert.equal(new Set(vecinas('zzzzzzzz')).size <= 9, true);
  assert.equal(vecinas('bpbpbpbp').every((c) => c.length === 8), true);
});

test('lugarDe y esIdLugar', () => {
  assert.equal(lugarDe({ ubicacion: { lat: 41.652, lon: -4.724, nombre: 'Bar Sol' } }), 'ezksuw80:bar sol');
  assert.equal(lugarDe({}), null);
  assert.ok(esIdLugar('ezksuw80:bar sol') && esIdLugar('ezksuw80:'));
  assert.ok(!esIdLugar('ezksuw8:bar') && !esIdLugar('EZKSUW80:bar') && !esIdLugar('ezksuw80:a:b') && !esIdLugar(5));
});

test('fusiones: solo valen corroboradas por autores distintos; el representante es estable y no hay ciclos', () => {
  const A = 'ezksuw80:bar sol', B = 'ezksuw81:bar sol', C = 'ezksuw82:bar sol';
  const f = (autor, a, b) => ({ autor, lugares: [a, b] });
  assert.equal(fusionar([f('x', A, B)], 2)(B), B, 'una sola persona no basta');
  assert.equal(fusionar([f('x', A, B), f('x', B, A)], 2)(B), B, 'la misma clave dos veces no suma');
  assert.equal(fusionar([f('x', A, B), f('y', B, A)], 2)(B), A);
  assert.equal(fusionar([f('x', A, B)], 1)(B), A);
  const cadena = fusionar([f('x', A, B), f('y', A, B), f('x', C, B), f('y', B, C)], 2);
  assert.deepEqual([A, B, C].map(cadena), [A, A, A]);
  const ciclo = fusionar([f('x', A, B), f('y', A, B), f('x', B, C), f('y', B, C), f('x', C, A), f('y', C, A)], 2);
  assert.deepEqual([A, B, C].map(ciclo), [A, A, A]);
  assert.equal(fusionar([{ autor: 'x', lugares: [A, A] }, { autor: 'y', lugares: [A, A] }], 2)(A), A);
  assert.equal(fusionar([{ autor: 'x', lugares: [A] }, null, { autor: 'y', lugares: [A, B, C] }], 1)(A), A);
});

test('agruparPorLugar: junta evidencias del mismo sitio y respeta las fusiones', () => {
  const t = (id, lat, lon, nombre) => ({ id, registro: { ubicacion: { lat, lon, nombre } } });
  const ts = [t('1', 41.652, -4.724, 'Bar Sol'), t('2', 41.652, -4.724, 'bar  SOL'), t('3', 41.652, -4.724, 'Bar Sol 2'), { id: '4', registro: {} }];
  const g = agruparPorLugar(ts);
  assert.deepEqual([...g.values()].map((x) => x.map((y) => y.id)).sort(), [['1', '2'], ['3']]);
  const [a, b] = [idLugar(41.652, -4.724, 'Bar Sol'), idLugar(41.652, -4.724, 'Bar Sol 2')];
  const fus = [{ autor: 'x', lugares: [a, b] }, { autor: 'y', lugares: [b, a] }];
  assert.equal(agruparPorLugar(ts, fus).size, 1);
});

test('mismoLugar: mismo nombre en celdas vecinas sí; otro nombre, celdas lejanas o sin nombre no; una fusión sí', () => {
  const g = codificar(41.652, -4.724, 8), v = codificar(41.652 + 0.00022, -4.724, 8), lejos = codificar(41.7, -4.724, 8);
  assert.ok(mismoLugar(`${g}:bar sol`, `${v}:bar sol`));
  assert.ok(!mismoLugar(`${g}:bar sol`, `${v}:bar luna`));
  assert.ok(!mismoLugar(`${g}:bar sol`, `${lejos}:bar sol`));
  assert.ok(!mismoLugar(`${g}:`, `${v}:`), 'sin nombre no se funde por vecindad');
  assert.ok(!mismoLugar(null, `${g}:x`));
  const canon = fusionar([{ autor: 'x', lugares: [`${g}:bar sol`, `${lejos}:sol`].sort() }, { autor: 'y', lugares: [`${g}:bar sol`, `${lejos}:sol`].sort() }], 2);
  assert.ok(mismoLugar(`${g}:bar sol`, `${lejos}:sol`, canon));
});

test('testigosPorLugar: la misma clave de sesión cuenta como un solo testigo', () => {
  const t = (id, autor, nombre = 'Bar Sol') => ({ id, registro: { autor, ubicacion: { lat: 41.652, lon: -4.724, nombre } } });
  const r = testigosPorLugar([t('1', 'a'), t('2', 'a'), t('3', 'a'), t('4', 'b'), { id: '5', registro: {} }]);
  assert.deepEqual([...r.values()], [2]);
});
