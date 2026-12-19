import { test } from 'node:test';
import assert from 'node:assert/strict';
import { schnorr, bytesToHex, hexToBytes } from '../vendor/noble.js';
import { ecdhX, repartirSecreto, recomponerSecreto, cerrarSobre, abrirSobre, sellarImagen, abrirImagen } from '../js/sellado.js';

const clave = () => { const sk = bytesToHex(schnorr.utils.randomPrivateKey()); return { sk, pub: bytesToHex(schnorr.getPublicKey(hexToBytes(sk))) }; };
const combos = (a, k) => (k === 0 ? [[]] : a.flatMap((x, i) => combos(a.slice(i + 1), k - 1).map((c) => [x, ...c])));

test('ECDH: los dos lados llegan a la misma x, sea cual sea la paridad de las claves', () => {
  for (let i = 0; i < 20; i++) {
    const a = clave(), b = clave();
    assert.equal(bytesToHex(ecdhX(a.sk, b.pub)), bytesToHex(ecdhX(b.sk, a.pub)));
  }
});

test('Shamir: cualesquiera k de n recomponen; k-1 no dan el secreto', () => {
  const secreto = crypto.getRandomValues(new Uint8Array(32));
  const partes = repartirSecreto(secreto, 3, 5);
  for (const c of combos(partes, 3)) assert.deepEqual(recomponerSecreto(c, 3), secreto);
  assert.notDeepEqual(recomponerSecreto(partes.slice(0, 2).concat({ x: 9, y: new Uint8Array(32) }), 3), secreto);
  assert.throws(() => recomponerSecreto(partes.slice(0, 2), 3));
  assert.throws(() => recomponerSecreto([partes[0], partes[0], partes[1]], 3)); // partes repetidas no cuentan
  // con 2 partes, cada valor posible del secreto es igual de compatible: la primera mitad no filtra el byte 0
  const dos = partes.slice(0, 2);
  const ceros = new Set();
  for (let v = 0; v < 256; v++) { const falsa = { x: 3, y: Uint8Array.from({ length: 32 }, () => v) }; ceros.add(recomponerSecreto([...dos, falsa], 3)[0]); }
  assert.equal(ceros.size, 256);
});

test('sobre: solo el custodio destinatario lo abre', async () => {
  const c1 = clave(), c2 = clave();
  const parte = repartirSecreto(new Uint8Array(32).fill(7), 2, 3)[1];
  const s = await cerrarSobre(parte, c1.pub);
  const abierta = await abrirSobre(s, c1.sk);
  assert.equal(abierta.x, parte.x); assert.deepEqual(abierta.y, parte.y);
  await assert.rejects(() => abrirSobre(s, c2.sk));
  await assert.rejects(() => abrirSobre({ ...s, ct: s.ct.slice(0, -2) + (s.ct.endsWith('00') ? '01' : '00') }, c1.sk)); // manipulado
  await assert.rejects(() => abrirSobre({ ...s, custodio: c2.pub }, c1.sk)); // sobre redirigido a otro custodio
});

test('imagen sellada: se abre con umbral de custodios + k trozos y no con menos', async () => {
  const custodios = Array.from({ length: 5 }, clave);
  const img = crypto.getRandomValues(new Uint8Array(3000));
  const { sellada, trozos } = await sellarImagen(img, 'image/webp', custodios.map((c) => c.pub), 3, { k: 4, n: 7 });
  assert.equal(JSON.stringify(sellada).includes('clave'), false);
  assert.equal(sellada.sobres.length, 5);
  const partes = await Promise.all([0, 2, 4].map((i) => abrirSobre(sellada.sobres[i], custodios[i].sk)));
  const tr = [1, 3, 5, 6].map((i) => ({ i, datos: trozos[i] }));
  assert.deepEqual(await abrirImagen(sellada, 'image/webp', partes, tr), img);
  await assert.rejects(() => abrirImagen(sellada, 'image/webp', partes.slice(0, 2), tr));      // 2 custodios no bastan
  await assert.rejects(() => abrirImagen(sellada, 'image/webp', partes, tr.slice(0, 3)));       // 3 trozos no bastan
  const otras = await Promise.all([0, 1, 3].map((i) => abrirSobre(sellada.sobres[i], custodios[i].sk)));
  assert.deepEqual(await abrirImagen(sellada, 'image/webp', otras, tr), img);                   // cualquier trío de custodios
});

test('interoperabilidad: lo que sella la app lo abren los custodios con la herramienta en Python (y al revés)', async () => {
  const { execFileSync } = await import('node:child_process');
  const path = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  const custodios = Array.from({ length: 4 }, clave);
  const img = crypto.getRandomValues(new Uint8Array(2500));
  const { sellada, trozos } = await sellarImagen(img, 'image/webp', custodios.map((c) => c.pub), 2, { k: 3, n: 5 });
  const entrada = JSON.stringify({ sellada, sks: [custodios[1].sk, custodios[3].sk], idx: [1, 3], trozos: Object.fromEntries([0, 2, 4].map((i) => [i, bytesToHex(trozos[i])])) });
  const guion = `import sys,json; sys.path.insert(0, ${JSON.stringify(path.join(raiz, 'tools'))}); import sellado as s
d=json.loads(sys.stdin.read())
partes=[s.abrir_sobre(d['sellada']['sobres'][i], bytes.fromhex(sk)) for i,sk in zip(d['idx'], d['sks'])]
print(s.abrir_imagen(d['sellada'], partes, {int(i): bytes.fromhex(h) for i,h in d['trozos'].items()}).hex())`;
  const salida = execFileSync('python', ['-c', guion], { input: entrada, encoding: 'utf8' }).trim();
  assert.equal(salida, bytesToHex(img));
  // y al revés: Python sella, la app abre
  const pubs = custodios.map((c) => c.pub);
  const guion2 = `import sys,json; sys.path.insert(0, ${JSON.stringify(path.join(raiz, 'tools'))}); import sellado as s
pubs=json.loads(sys.stdin.read()); img=bytes(range(200))*5
sel,tr=s.sellar_imagen(img,pubs,2,k=3,n=5)
print(json.dumps({'sellada':sel,'trozos':{str(i):tr[i].hex() for i in range(5)}}))`;
  const r = JSON.parse(execFileSync('python', ['-c', guion2], { input: JSON.stringify(pubs), encoding: 'utf8' }));
  const partes = await Promise.all([0, 2].map((i) => abrirSobre(r.sellada.sobres[i], custodios[i].sk)));
  const abierta = await abrirImagen(r.sellada, 'image/webp', partes, [0, 1, 4].map((i) => ({ i, datos: hexToBytes(r.trozos[i]) })));
  assert.deepEqual([...abierta], [...Uint8Array.from({ length: 1000 }, (_, i) => i % 200)]);
});

test('el validador de la app acepta una evidencia con imagen sellada y rechaza una incoherente', async () => {
  const { readFileSync, readdirSync } = await import('node:fs');
  const path = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const { validar } = await import('../js/esquema.js');
  const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  const esquema = JSON.parse(readFileSync(path.join(raiz, 'app', 'data', 'schemas', 'evidencia.schema.json'), 'utf8'));
  const nombre = readdirSync(path.join(raiz, 'examples')).find((f) => f.startsWith('evidencia-'));
  const ev = JSON.parse(readFileSync(path.join(raiz, 'examples', nombre), 'utf8'));
  const custodios = Array.from({ length: 3 }, clave);
  const { sellada } = await sellarImagen(crypto.getRandomValues(new Uint8Array(500)), 'image/webp', custodios.map((c) => c.pub), 2, { k: 3, n: 5 });
  sellada.trozos = [0, 1, 2, 3, 4].map((i) => ({ i, hash: bytesToHex(crypto.getRandomValues(new Uint8Array(32))), url: 'http://127.0.0.1:7778' }));
  const bueno = { ...ev, imagen: { hash_sha256: ev.imagen.hash_sha256, mime: 'image/webp', bytes: 500, anonimizada: true, sellada } };
  assert.deepEqual(validar(esquema, bueno), []);
  assert.notDeepEqual(validar(esquema, { ...bueno, imagen: { ...bueno.imagen, sellada: { ...sellada, umbral: 1 } } }), []);
  assert.notDeepEqual(validar(esquema, { ...bueno, imagen: { ...bueno.imagen, sellada: { ...sellada, sobres: [{ ...sellada.sobres[0], ct: 'zz' }, sellada.sobres[1]] } } }), []);
  assert.notDeepEqual(validar(esquema, { ...bueno, imagen: { ...bueno.imagen, sellada: { ...sellada, extra: 1 } } }), []);
});
