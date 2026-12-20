import { test } from 'node:test';
import assert from 'node:assert/strict';
import { proyectar, desproyectar, limitesVista, teselasVisibles, agrupar, zoomPara, TAM } from '../js/mapa.js';
import { codificar, celdasQueCubren, etiquetasG, prefijoComun } from '../js/geohash.js';

test('proyección: ida y vuelta y puntos conocidos', () => {
  const p = proyectar(0, 0, 0);
  assert.ok(Math.abs(p.x - 128) < 1e-9 && Math.abs(p.y - 128) < 1e-9);
  for (const [lat, lon, z] of [[40.4168, -3.7038, 12], [-33.9, 151.2, 7], [64.1, -21.9, 15]]) {
    const q = proyectar(lat, lon, z), r = desproyectar(q.x, q.y, z);
    assert.ok(Math.abs(r.lat - lat) < 1e-7 && Math.abs(r.lon - lon) < 1e-7);
  }
  // Madrid a zoom 10: tesela 501/386 (Madrid: x = (180-3.7038)/360·1024, y por Mercator)
  const m = proyectar(40.4168, -3.7038, 10);
  assert.deepEqual([Math.floor(m.x / TAM), Math.floor(m.y / TAM)], [501, 386]);
});

test('teselas visibles cubren el lienzo y se envuelven al cruzar el antimeridiano', () => {
  const t = teselasVisibles({ lat: 40, lon: -3 }, 10, 390, 600);
  assert.ok(t.length >= 4 && t.length <= 9);
  assert.ok(t.every((x) => x.z === 10 && x.x >= 0 && x.x < 1024 && x.y >= 0 && x.y < 1024));
  assert.ok(Math.min(...t.map((x) => x.left)) <= 0 && Math.max(...t.map((x) => x.left + x.tam)) >= 390);
  assert.ok(Math.min(...t.map((x) => x.top)) <= 0 && Math.max(...t.map((x) => x.top + x.tam)) >= 600);
  const w = teselasVisibles({ lat: 0, lon: 179.9 }, 4, 800, 400);
  assert.ok(w.some((x) => x.x === 15) && w.some((x) => x.x === 0), 'pasa de la tesela 15 a la 0');
});

test('límites de la vista contienen el centro y se estrechan con el zoom', () => {
  const a = limitesVista({ lat: 40, lon: -3 }, 8, 390, 600), b = limitesVista({ lat: 40, lon: -3 }, 12, 390, 600);
  assert.ok(a.sur < 40 && 40 < a.norte && a.oeste < -3 && -3 < a.este);
  assert.ok(b.norte - b.sur < a.norte - a.sur);
  assert.ok(zoomPara(a, 390, 600) >= 7 && zoomPara(a, 390, 600) <= 9);
});

test('agrupar junta puntos cercanos y separa los lejanos', () => {
  const pts = [{ lat: 40.4, lon: -3.7 }, { lat: 40.4001, lon: -3.7001 }, { lat: 41.4, lon: -2.7 }];
  assert.deepEqual(agrupar(pts, 10).map((g) => g.items.length).sort(), [1, 2]);
  assert.equal(agrupar(pts, 3).length, 1);
});

test('geohash: valores conocidos y etiquetas con todos los prefijos', () => {
  assert.equal(codificar(57.64911, 10.40744, 11), 'u4pruydqqvj');
  assert.equal(codificar(42.6, -5.6, 5), 'ezs42');
  const g = etiquetasG(40.4168, -3.7038);
  assert.equal(g.length, 8);
  assert.ok(g.every(([k, v], i) => k === 'g' && v.length === i + 1 && g[7][1].startsWith(v)));
});

test('celdasQueCubren: pocas celdas, y cada punto visible cae en una de ellas', () => {
  for (const z of [4, 8, 12, 16]) {
    const b = limitesVista({ lat: 40.4168, lon: -3.7038 }, z, 390, 600);
    const { largo, celdas } = celdasQueCubren(b);
    assert.ok(celdas.length <= 12 || largo === 1, `z${z}: ${celdas.length}`);
    for (const [lat, lon] of [[b.sur + 1e-4, b.oeste + 1e-4], [b.norte - 1e-4, b.este - 1e-4], [40.4168, -3.7038]]) {
      assert.ok(celdas.includes(codificar(lat, lon, largo)), `z${z} ${lat},${lon}`);
    }
  }
  assert.ok(celdasQueCubren({ sur: -80, norte: 80, oeste: -170, este: 170 }).largo <= 2);
});

test('prefijoComun: la zona mínima que contiene varias celdas', () => {
  assert.equal(prefijoComun(['ezksuw', 'ezksuv', 'ezksuy']), 'ezksu');
  assert.equal(prefijoComun(['ezk', 'u4p']), '');
  assert.equal(prefijoComun(['ezk']), 'ezk');
  assert.equal(prefijoComun([]), '');
});

import { sectorComun } from '../js/mapa.js';
test('sectorComun: el del grupo, o mixto si hay varios', () => {
  assert.equal(sectorComun([{ sector: 'negocios' }, { sector: 'negocios' }]), 'negocios');
  assert.equal(sectorComun([{ sector: 'negocios' }, { sector: 'urbanismo' }]), 'mixto');
});
