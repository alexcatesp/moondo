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

// ---- clave de sesión (issue #3)
import { sesionPara, claveSesion, VENTANA_SESION_MS, claveParaEvidencia, miClave, claveEvidencia } from '../js/anonimato.js';

test('sesión: 1 hora desde la primera foto, sin renovarse con cada foto', () => {
  const H = VENTANA_SESION_MS, t0 = Date.UTC(2026, 11, 19, 10, 0, 0);
  assert.deepEqual(sesionPara([], t0), { desde: t0, nueva: true });
  assert.deepEqual(sesionPara([t0], t0 + 59 * 60000), { desde: t0, nueva: false });
  assert.deepEqual(sesionPara([t0], t0 + H - 1), { desde: t0, nueva: false });
  assert.deepEqual(sesionPara([t0], t0 + H), { desde: t0 + H, nueva: true }, 'a la hora exacta empieza otra');
  // fotos cada 50 min: NO se renueva, así que la tercera ya es otra sesión
  const ss = [t0];
  const a = sesionPara(ss, t0 + 50 * 60000); assert.equal(a.desde, t0);
  const b = sesionPara(ss, t0 + 100 * 60000); assert.equal(b.nueva, true);
});

test('claveSesion: la misma sesión da la misma clave; otra sesión u otro móvil, otra distinta', () => {
  const t0 = 1766138400000;
  assert.equal(claveSesion(S, t0).pub, claveSesion(S, t0).pub);
  assert.notEqual(claveSesion(S, t0).pub, claveSesion(S, t0 + VENTANA_SESION_MS).pub);
  assert.notEqual(claveSesion('cd'.repeat(32), t0).pub, claveSesion(S, t0).pub);
  assert.notEqual(claveSesion(S, t0).pub, claveDerivada(S, 'evidencia', String(t0)).pub);
});

test('claveParaEvidencia y miClave: tres fotos en una hora comparten autor; la siguiente hora, otro; y todo sigue siendo mío', () => {
  const mem = new Map();
  globalThis.localStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)) };
  const t0 = Date.UTC(2026, 11, 19, 10, 0, 0), min = 60000;
  const a = claveParaEvidencia(t0), b = claveParaEvidencia(t0 + 20 * min), c = claveParaEvidencia(t0 + 59 * min), d = claveParaEvidencia(t0 + 61 * min);
  assert.equal(a.pub, b.pub); assert.equal(a.pub, c.pub);
  assert.notEqual(a.pub, d.pub);
  assert.equal(JSON.parse(mem.get('moondo.sesiones')).length, 2);
  assert.equal(miClave({ autor: a.pub, imagen: { hash_sha256: 'x' } }).sk, a.sk);
  assert.equal(miClave({ autor: d.pub }).sk, d.sk);
  assert.equal(miClave({ autor: 'ab'.repeat(32) }), null, 'lo de otro no es mío');
  const vieja = claveEvidencia('h-antiguo'); // evidencias publicadas antes de las sesiones
  assert.equal(miClave({ autor: vieja.pub, imagen: { hash_sha256: 'h-antiguo' } }).pub, vieja.pub);
  delete globalThis.localStorage;
});
