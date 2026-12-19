import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { dividir, unir, sellar, abrir, crearEnlace, leerEnlace, recuperar } from '../js/privado.js';

const bytesAleatorios = (n) => crypto.getRandomValues(new Uint8Array(n));
const sha = (b) => createHash('sha256').update(b).digest('hex');

test('dividir/unir: cualesquiera k de n trozos recomponen el original (todas las combinaciones de 4 de 7)', () => {
  const datos = bytesAleatorios(1003); // no múltiplo de k: comprueba el relleno
  const trozos = dividir(datos, 4, 7);
  assert.equal(trozos.length, 7);
  const comb = (a, k) => (k === 0 ? [[]] : a.flatMap((x, i) => comb(a.slice(i + 1), k - 1).map((r) => [x, ...r])));
  let n = 0;
  for (const c of comb([0, 1, 2, 3, 4, 5, 6], 4)) {
    assert.deepEqual(unir(c.map((i) => ({ i, datos: trozos[i] })), 4, datos.length), datos);
    n++;
  }
  assert.equal(n, 35);
});

test('con menos de k trozos no se puede, y un solo trozo no se parece al original', () => {
  const datos = bytesAleatorios(400);
  const trozos = dividir(datos, 4, 7);
  assert.throws(() => unir([0, 1, 2].map((i) => ({ i, datos: trozos[i] })), 4, 400), /hacen falta 4/);
  assert.notDeepEqual(trozos[0].slice(0, 50), datos.slice(0, 50));
  assert.ok(trozos[0].length <= Math.ceil(400 / 4), 'cada trozo pesa ~1/k');
});

test('sellar/abrir: ida y vuelta; sin clave, con trozos manipulados o con otra clave falla', async () => {
  const img = bytesAleatorios(5000);
  const { meta, trozos } = await sellar(img, 'image/webp');
  const sub = [6, 2, 0, 4].map((i) => ({ i, datos: trozos[i] }));
  assert.deepEqual(await abrir(meta, sub), img);
  const roto = sub.map((t, j) => (j === 1 ? { ...t, datos: t.datos.map((b, x) => (x === 10 ? b ^ 1 : b)) } : t));
  await assert.rejects(abrir(meta, roto), /no se pudo descifrar/);
  const otra = await sellar(img, 'image/webp');
  await assert.rejects(abrir({ ...meta, clave: otra.meta.clave }, sub), /no se pudo descifrar/);
  // el texto cifrado no contiene el original
  const todo = unir(trozos.slice(0, 4).map((datos, i) => ({ i, datos })), 4, meta.len);
  assert.equal(Buffer.from(todo).includes(Buffer.from(img.slice(100, 140))), false);
});

test('enlace: ida y vuelta y validación estricta de lo que viene de fuera', async () => {
  const { meta, trozos } = await sellar(bytesAleatorios(300), 'image/jpeg');
  const ubic = trozos.map((t, i) => ({ i, hash: sha(t), url: `https://nodo${i}.test/blossom` }));
  const enlace = crearEnlace(meta, ubic);
  assert.ok(enlace.startsWith('#privado='));
  const l = leerEnlace('https://app.test/' + enlace);
  assert.deepEqual(l.meta, meta);
  assert.equal(l.trozos.length, 7);
  assert.throws(() => leerEnlace('#privado=!!!'), /no válido/);
  const mal = (f) => { const d = JSON.parse(Buffer.from(enlace.slice(9), 'base64url').toString()); f(d); return '#privado=' + Buffer.from(JSON.stringify(d)).toString('base64url'); };
  assert.throws(() => leerEnlace(mal((d) => { d.t[0].u = 'javascript:alert(1)'; })), /trozo/);
  assert.throws(() => leerEnlace(mal((d) => { d.t[1].i = d.t[0].i; })), /trozo/);
  assert.throws(() => leerEnlace(mal((d) => { d.mime = 'image/svg+xml'; })), /no válidos/);
  assert.throws(() => leerEnlace(mal((d) => { d.k = 1; })), /no válidos/);
});

test('recuperar: tolera nodos caídos (n-k), descarta trozos con hash falso y avisa si no llega', async () => {
  const img = bytesAleatorios(2048);
  const { meta, trozos } = await sellar(img, 'image/png');
  const ubic = trozos.map((t, i) => ({ i, hash: sha(t), url: `https://nodo${i}.test/blossom` }));
  const l = leerEnlace(crearEnlace(meta, ubic));
  const almacen = new Map(ubic.map((u, i) => [`${u.url}/${u.hash}`, trozos[i]]));
  const caidos = new Set([0, 3, 5]); // 3 caídos de 7: aún quedan 4
  const pedir = async (url) => { const i = ubic.findIndex((u) => url.startsWith(u.url)); return caidos.has(i) ? null : almacen.get(url); };
  assert.deepEqual(await recuperar(l, pedir), img);
  caidos.add(1); // 4 caídos: quedan 3
  await assert.rejects(recuperar(l, pedir), /solo he podido recuperar 3/);
  caidos.clear();
  const falso = async (url) => (url.includes('nodo2') ? bytesAleatorios(trozos[2].length) : pedir(url)); // nodo 2 sirve basura
  assert.deepEqual(await recuperar(l, falso), img);
});
