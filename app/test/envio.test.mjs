// Cola de envío diferido: horarios aleatorios, orden (trozos antes que eventos), reintentos y abandono.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { almacenMemoria, programar, procesar, MAX_INTENTOS, VENTANAS } from '../js/envio.js';

const mk = (url, op, prov) => ({ url, clave: url.padEnd(64, '0'), operador: { operador: op, proveedor: prov, pais: 'ES', confiable: true } });
const NODOS = [mk('http://a', 'o1', 'p1'), mk('http://b', 'o2', 'p2'), mk('http://c', 'o3', 'p3')];
const dest = (n) => ({ url: n.url, clave: n.clave });
const lote = () => ({
  trozos: [0, 1, 2, 3].map((i) => ({ destino: dest(NODOS[i % 3]), bytes: new Uint8Array([i]) })),
  eventos: [{ destino: dest(NODOS[0]), params: { kind: 7771, content: 'x', tags: [], skHex: '11'.repeat(32) } }],
});

test('con ventana, los trozos caen en [0, V) y los eventos DESPUÉS, en [V, 1,25 V)', async () => {
  const a = almacenMemoria();
  const V = VENTANAS['1 h'], t0 = 1_000_000;
  await programar(a, lote(), { ventanaMs: V, ahora: t0 });
  const todas = await a.todos();
  for (const t of todas.filter((x) => x.tipo === 'trozo')) assert.ok(t.cuando >= t0 && t.cuando < t0 + V);
  for (const t of todas.filter((x) => x.tipo === 'evento')) assert.ok(t.cuando >= t0 + V && t.cuando < t0 + V * 1.25);
  assert.equal(new Set(todas.map((t) => t.cuando)).size, todas.length, 'horas distintas para cada pieza');
});

test('sin ventana todo está debido ya, los trozos primero', async () => {
  const a = almacenMemoria();
  await programar(a, lote(), { ventanaMs: 0, ahora: 5000 });
  const orden = [];
  const r = await procesar(a, { descubrir: async () => NODOS, ahora: 6000, enviar: async (t) => { orden.push(t.tipo); return true; } });
  assert.deepEqual(orden, ['trozo', 'trozo', 'trozo', 'trozo', 'evento']);
  assert.deepEqual(r, { enviadas: 5, pendientes: 0, fallidas: 0 });
});

test('solo se procesa lo que ya toca y el par relé/destino es de otro operador', async () => {
  const a = almacenMemoria();
  await programar(a, lote(), { ventanaMs: 3600e3, ahora: 0, azar: () => 0.5 });
  const pares = [];
  const r = await procesar(a, { descubrir: async () => NODOS, ahora: 1800e3 + 1, enviar: async (t, par) => { pares.push(par); return true; } });
  assert.equal(r.enviadas, 4, 'los 4 trozos a media ventana; el evento aún no');
  assert.equal(r.pendientes, 1);
  for (const p of pares) {
    assert.notEqual(p.rele.url, p.destino.url);
    assert.notEqual(p.rele.operador.operador, p.destino.operador.operador);
  }
});

test('un fallo reprograma con espera exponencial y a los MAX_INTENTOS se abandona', async () => {
  const a = almacenMemoria();
  await programar(a, { trozos: [{ destino: dest(NODOS[0]), bytes: new Uint8Array([1]) }] }, { ventanaMs: 0, ahora: 0 });
  let ahora = 0;
  let previo = 0;
  for (let i = 0; i < MAX_INTENTOS - 1; i++) {
    const r = await procesar(a, { descubrir: async () => NODOS, ahora, enviar: async () => false });
    assert.equal(r.pendientes, 1);
    const [t] = await a.todos();
    assert.ok(t.cuando - ahora <= 3600e3);
    assert.ok(t.cuando - ahora >= Math.min(3600e3, 60e3 * 2 ** i));
    assert.ok(t.cuando >= previo);
    previo = t.cuando; ahora = t.cuando;
  }
  const r = await procesar(a, { descubrir: async () => NODOS, ahora, enviar: async () => false });
  assert.deepEqual(r, { enviadas: 0, pendientes: 0, fallidas: 1 });
});

test('si el destino ya no está en el directorio no se envía (se reintenta más tarde)', async () => {
  const a = almacenMemoria();
  await programar(a, { trozos: [{ destino: dest(NODOS[0]), bytes: new Uint8Array([1]) }] }, { ahora: 0 });
  let llamadas = 0;
  const r = await procesar(a, { descubrir: async () => [NODOS[1], NODOS[2]], ahora: 10, enviar: async () => { llamadas++; return true; } });
  assert.equal(llamadas, 0);
  assert.equal(r.pendientes, 1);
});
