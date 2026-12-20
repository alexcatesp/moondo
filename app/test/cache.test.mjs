import { test } from 'node:test';
import assert from 'node:assert/strict';
import { recortar, MAX_EDAD_S, guardarEnCache, leerDeCache } from '../js/cache.js';

const AHORA = 1_800_000_000;
const ev = (id, t, kind = 7771) => ({ id, created_at: t, kind });

test('recortar: sin repetidos, más recientes primero, descarta viejos y malformados, respeta el máximo', () => {
  const r = recortar([ev('a', AHORA - 10), ev('b', AHORA - 5), ev('a', AHORA - 10), ev('viejo', AHORA - MAX_EDAD_S - 1), null, { id: 7, created_at: AHORA }, { id: 'sin-fecha' }, ev('c', AHORA - 1)], AHORA);
  assert.deepEqual(r.map((e) => e.id), ['c', 'b', 'a']);
  assert.deepEqual(recortar([ev('a', AHORA - 3), ev('b', AHORA - 2), ev('c', AHORA - 1)], AHORA, 2).map((e) => e.id), ['c', 'b']);
  assert.deepEqual(recortar(undefined, AHORA), []);
});

test('sin IndexedDB (Node) la caché no rompe nada', async () => {
  assert.equal(await guardarEnCache([ev('a', AHORA)]), 0);
  assert.deepEqual(await leerDeCache([7771]), []);
});
