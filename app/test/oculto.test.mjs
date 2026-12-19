// Relé cifrado: JS ↔ nodos reales (Python). Un evento y un trozo entregados a R llegan a D y no quedan en R.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { schnorr, bytesToHex, sha256 } from '../vendor/noble.js';
import { cerrar, abrirRespuesta, elegirPar, publicarOculto, subirTrozoOculto, senuelo, relleno } from '../js/oculto.js';
import { crearEvento, consultarEn, DIFICULTAD } from '../js/nostr.js';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const BASE = 18950;
const tmp = mkdtempSync(path.join(tmpdir(), 'moondo-ocu-'));
const procs = [];
after(() => procs.forEach((p) => p.kill()));
const nodo = (i) => ({ url: `http://127.0.0.1:${BASE + i * 10}`, relay: `ws://127.0.0.1:${BASE + i * 10 + 1}`, blossom: `http://127.0.0.1:${BASE + i * 10 + 2}` });
const esperar = async (url, ms = 25000) => {
  const fin = Date.now() + ms;
  while (Date.now() < fin) { try { const r = await fetch(url); if (r.ok) return r.json(); } catch { /* aún no */ } await new Promise((r) => setTimeout(r, 300)); }
  throw new Error('no arrancó ' + url);
};

test('relleno a potencias de 2 desde 1 KiB', () => {
  assert.equal(relleno(1), 1024);
  assert.equal(relleno(1024), 1024);
  assert.equal(relleno(1025), 2048);
  assert.equal(relleno(300000), 524288);
});

test('elegirPar: relé distinto del destino, de otro operador y proveedor', () => {
  const mk = (url, op, prov) => ({ url, clave: url, operador: { operador: op, proveedor: prov, pais: 'ES', confiable: true } });
  const nodos = [mk('a', 'o1', 'p1'), mk('b', 'o1', 'p2'), mk('c', 'o2', 'p1'), mk('d', 'o3', 'p3')];
  for (let i = 0; i < 20; i++) {
    const par = elegirPar(nodos, { destino: nodos[0] });
    assert.equal(par.rele.url, 'd', 'solo d no comparte operador ni proveedor con a');
  }
  assert.equal(elegirPar([nodos[0], nodos[1]], { destino: nodos[0] }), null);
});

test('evento y trozo por el relé: llegan al destino y el relé no guarda nada', async () => {
  const R = nodo(0), D = nodo(1);
  [R, D].forEach((n, i) => procs.push(spawn('python', [path.join(RAIZ, 'tools', 'nodo.py'), '--datos', path.join(tmp, 'n' + i), '--puerto-app', BASE + i * 10, '--puerto-relay', BASE + i * 10 + 1,
    '--puerto-blossom', BASE + i * 10 + 2, '--intervalo', '60', '--permitir-red-local', '--url-publica', n.url], { stdio: 'ignore' })));
  const [aR, aD] = await Promise.all([esperar(R.url + '/nodo'), esperar(D.url + '/nodo')]);
  R.clave = aR.clave; D.clave = aD.clave;
  const par = { rele: R, destino: D };

  const ev = crearEvento({ kind: 7771, content: 'evento de prueba oculto', tags: [['t', 'otro']], skHex: bytesToHex(schnorr.utils.randomPrivateKey()), dificultad: DIFICULTAD });
  const r = await publicarOculto(par, ev);
  assert.equal(r.ok, true, r.mensaje);
  assert.deepEqual((await consultarEn(D.relay, { kinds: [7771] })).map((e) => e.id), [ev.id]);
  assert.deepEqual(await consultarEn(R.relay, { kinds: [7771] }), []);

  const trozo = crypto.getRandomValues(new Uint8Array(5000));
  const hash = await subirTrozoOculto(par, trozo);
  assert.equal(hash, bytesToHex(sha256(trozo)));
  const bajado = new Uint8Array(await (await fetch(`${D.blossom}/${hash}`)).arrayBuffer());
  assert.deepEqual(bajado, trozo);
  assert.equal((await fetch(`${R.blossom}/${hash}`)).status, 404);

  assert.equal(await senuelo(par, { bytes: 3000 }), true);

  // sin trabajo suficiente el destino lo rechaza y lo dice dentro del sobre
  const flojo = crearEvento({ kind: 7771, content: 'flojo', tags: [], skHex: bytesToHex(schnorr.utils.randomPrivateKey()), dificultad: 0 });
  const rf = await publicarOculto(par, flojo);
  assert.equal(rf.ok, false);
  assert.match(rf.mensaje, /^pow/);

  // un sobre cerrado para otro nodo no lo abre D (400) y el relé responde lo que D responda
  const { sobre } = await cerrar(bytesToHex(schnorr.getPublicKey(schnorr.utils.randomPrivateKey())), { t: 'senuelo' });
  const x = await fetch(`${R.url}/nodo/retransmitir?a=${encodeURIComponent(D.url)}`, { method: 'POST', body: sobre });
  assert.equal(x.status, 400);
  // respuesta con otra clave: no se abre
  const { claveResp } = await cerrar(D.clave, { t: 'senuelo' });
  await assert.rejects(abrirRespuesta(claveResp, new Uint8Array(40)));
});
