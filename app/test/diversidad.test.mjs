// 5 nodos reales con certificados de operador: el móvil elige uno por operador y proveedor (el tope por país lo cubre red.test.mjs).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { descubrirNodos, elegirDiversos } from '../js/red.js';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const BASE = 18400;
const tmp = mkdtempSync(path.join(tmpdir(), 'moondo-div-'));
const procs = [];
after(() => procs.forEach((p) => p.kill()));

// nodo i -> [operador, país, proveedor]. El nodo 4 es del MISMO operador que el 0 (solo cambia el proveedor).
const PLAN = [['op0', 'ES', 'a'], ['op1', 'ES', 'b'], ['op2', 'BE', 'c'], ['op3', 'FR', 'd'], ['op0', 'NL', 'e']];
const esperar = async (url, ms = 25000) => {
  const fin = Date.now() + ms;
  while (Date.now() < fin) { try { if ((await fetch(url)).ok) return; } catch { /* aún no */ } await new Promise((r) => setTimeout(r, 300)); }
  throw new Error('no arrancó ' + url);
};

test('elegirDiversos sobre nodos reales: un operador una vez y ≤2 por país', async () => {
  const fundadores = new Set();
  PLAN.forEach(([operador, pais, proveedor], i) => {
    const datos = path.join(tmp, 'n' + i);
    const cert = execFileSync('python', [path.join(RAIZ, 'tools', 'operadores.py'), 'certificar', '--ejemplo', operador, '--datos', datos, '--pais', pais, '--proveedor', proveedor], { encoding: 'utf8' });
    const f = path.join(tmp, `c${i}.json`);
    writeFileSync(f, cert);
    fundadores.add(JSON.parse(cert).operador);
    const p = BASE + i * 10;
    const semilla = i ? ['--semilla', `http://127.0.0.1:${BASE}`] : [];
    procs.push(spawn('python', [path.join(RAIZ, 'tools', 'nodo.py'), '--datos', datos, '--certificado', f, '--puerto-app', p, '--puerto-relay', p + 1, '--puerto-blossom', p + 2,
      '--intervalo', '8', '--permitir-red-local', '--url-publica', `http://127.0.0.1:${p}`, ...semilla], { stdio: 'ignore' }));
  });
  for (let i = 0; i < PLAN.length; i++) await esperar(`http://127.0.0.1:${BASE + i * 10}/nodo`);
  // gossip: verificar firmas en Python puro es lento; se espera hasta que todos aparezcan (o 60 s)
  let conocidos = [];
  for (const fin = Date.now() + 60000; Date.now() < fin && conocidos.length < PLAN.length;) {
    await new Promise((r) => setTimeout(r, 4000));
    conocidos = await descubrirNodos({ semillas: [`http://127.0.0.1:${BASE}`], raiz: [...fundadores] });
  }
  assert.equal(conocidos.length, 5);
  assert.ok(conocidos.every((n) => n.operador?.confiable));
  const elegidos = elegirDiversos(conocidos, { n: 5 });
  assert.equal(elegidos.length, 4, 'el 5.º es del mismo operador que otro y se descarta');
  assert.equal(new Set(elegidos.map((n) => n.operador.operador)).size, 4);
  assert.equal(new Set(elegidos.map((n) => n.operador.proveedor)).size, 4);
  for (const pais of new Set(elegidos.map((n) => n.operador.pais))) assert.ok(elegidos.filter((n) => n.operador.pais === pais).length <= 2);

  // sin fundadores reconocidos, nadie es de fiar: no se reparte nada
  const sinRaiz = await descubrirNodos({ semillas: [`http://127.0.0.1:${BASE}`], raiz: [] });
  assert.equal(elegirDiversos(sinRaiz, { n: 5 }).length, 0);
});
