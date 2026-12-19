import { test } from 'node:test';
import assert from 'node:assert/strict';
import { claveDerivada } from '../js/anonimato.js';
import { crearEvento, eventoValido, ceroBits, dificultadPedida } from '../js/nostr.js';

const S = 'ab'.repeat(32);

test('la clave derivada es estable para lo mismo y distinta para todo lo demás', () => {
  const a = claveDerivada(S, 'evidencia', 'h1');
  assert.equal(claveDerivada(S, 'evidencia', 'h1').pub, a.pub);
  assert.notEqual(claveDerivada(S, 'evidencia', 'h2').pub, a.pub);
  assert.notEqual(claveDerivada(S, 'verificacion', 'h1').pub, a.pub);
  assert.notEqual(claveDerivada('cd'.repeat(32), 'evidencia', 'h1').pub, a.pub);
  assert.match(a.sk, /^[a-f0-9]{64}$/);
});

test('sin el secreto no se puede enlazar dos claves del mismo móvil (no hay relación visible)', () => {
  const pubs = new Set(Array.from({ length: 200 }, (_, i) => claveDerivada(S, 'evidencia', 'h' + i).pub));
  assert.equal(pubs.size, 200);
});

test('prueba de trabajo NIP-13: el id tiene los ceros pedidos y el evento sigue siendo válido', () => {
  const { sk } = claveDerivada(S, 'evidencia', 'x');
  const ev = crearEvento({ kind: 7771, content: '{}', tags: [['t', 'otro']], skHex: sk, dificultad: 10 });
  assert.ok(ceroBits(ev.id) >= 10);
  assert.ok(eventoValido(ev));
  assert.deepEqual(ev.tags.filter((t) => t[0] === 'nonce').length, 1);
  assert.equal(ceroBits('00ff'), 8); assert.equal(ceroBits('0fff'), 4); assert.equal(ceroBits('8000'), 0); assert.equal(ceroBits('1000'), 3);
});

test('dificultadPedida lee «pow: N» y acota lo absurdo', () => {
  assert.equal(dificultadPedida('pow: 14'), 14);
  assert.equal(dificultadPedida('{"error":"pow: 18"}'), 18);
  assert.equal(dificultadPedida('pow: 99'), 20);
  assert.equal(dificultadPedida('otra cosa'), 0);
});
