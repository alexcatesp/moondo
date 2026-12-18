// Prueba de extremo a extremo del transporte con el servidor de desarrollo (relay + Blossom).
// Ejecutar: node --test app/test/   (necesita Python y `pip install websockets`)
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { crearEvento, publicarEn, consultarEn, subirBlob, descargarBlob, KIND } from '../js/nostr.js';
import { nuevaClave, firmarRegistro, firmaValida, sha256Hex } from '../js/nucleo.js';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const P = { app: 18080, relay: 17777, blossom: 17778 };
const RELAY = `ws://127.0.0.1:${P.relay}`;
const BLOSSOM = `http://127.0.0.1:${P.blossom}`;
let srv;

before(async () => {
  srv = spawn(process.env.PYTHON || 'python', [join(RAIZ, 'tools/dev_servidor.py'), '--puerto-app', P.app, '--puerto-relay', P.relay, '--puerto-blossom', P.blossom], { stdio: ['ignore', 'pipe', 'pipe'] });
  await new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error('el servidor no arrancó')), 15000);
    srv.stdout.on('data', (d) => { if (String(d).includes('Ctrl+C')) { clearTimeout(t); res(); } });
    srv.stderr.on('data', (d) => process.stderr.write(d));
    srv.on('exit', (c) => rej(new Error('servidor terminó con ' + c)));
  });
});
after(() => srv?.kill());

const registro = (sk, pub, hash) => {
  const r = {
    version_nucleo: '0.2', tipo: 'otro', esquema_ref: 'otro/v1', autor: pub, creado: '2026-12-19T00:00:00Z', fecha_observacion: '2026-12-19T00:00:00Z',
    ubicacion: { lat: 41.65, lon: -4.72, precision_m: 100 }, imagen: { hash_sha256: hash, mime: 'image/webp', bytes: 5, anonimizada: true },
    privacidad: { riesgo: 'medio', detector_version: 'test' }, licencia: 'CC0-1.0', metodo_obtencion: { metodo: 'manual' }, datos: { descripcion: 'prueba' },
  };
  r.firma = firmarRegistro(r, sk);
  return r;
};

test('blob: subir, descargar y comprobar hash', async () => {
  const { sk } = nuevaClave();
  const blob = new Blob([new Uint8Array([1, 2, 3, 4, 5])], { type: 'image/webp' });
  const hash = await subirBlob(BLOSSOM, blob, sk);
  const d = await descargarBlob([BLOSSOM], hash);
  assert.ok(d && d.hashCoincide);
  assert.equal(sha256Hex(new Uint8Array(await d.blob.arrayBuffer())), hash);
});

test('blob: el servidor rechaza autorización de otro hash, sin autorización y no imágenes', async () => {
  const { sk } = nuevaClave();
  const cuerpo = new Uint8Array([9, 9, 9]);
  const otro = crearEvento({ kind: 24242, content: 'x', tags: [['t', 'upload'], ['x', 'f'.repeat(64)]], skHex: sk });
  const put = (h, tipo = 'image/webp') => fetch(BLOSSOM + '/upload', { method: 'PUT', headers: { 'Content-Type': tipo, ...h }, body: cuerpo });
  assert.equal((await put({ Authorization: 'Nostr ' + btoa(JSON.stringify(otro)) })).status, 401);
  assert.equal((await put({})).status, 401);
  const bueno = crearEvento({ kind: 24242, content: 'x', tags: [['t', 'upload'], ['x', sha256Hex(cuerpo)]], skHex: sk });
  assert.equal((await put({ Authorization: 'Nostr ' + btoa(JSON.stringify(bueno)) }, 'text/html')).status, 415);
});

test('relay: publicar, consultar por kind y etiqueta, y rechazar eventos alterados', async () => {
  const { sk, pub } = nuevaClave();
  const r = registro(sk, pub, 'a'.repeat(64));
  const ev = crearEvento({ kind: KIND.evidencia, content: JSON.stringify(r), tags: [['t', 'otro']], skHex: sk });
  assert.deepEqual(await publicarEn(RELAY, ev), { ok: true, mensaje: '' });
  const res = await consultarEn(RELAY, { kinds: [KIND.evidencia], '#t': ['otro'] });
  const mio = res.find((e) => e.id === ev.id);
  assert.ok(mio);
  const rec = JSON.parse(mio.content);
  assert.ok(firmaValida(rec, rec.autor, rec.firma));
  assert.equal((await consultarEn(RELAY, { kinds: [KIND.verificacion] })).length, 0);

  const malo = { ...ev, content: '{"x":1}' };
  const rechazo = await publicarEn(RELAY, malo);
  assert.equal(rechazo.ok, false);
  assert.match(rechazo.mensaje, /invalid/);
});

test('relay: un evento duplicado no se repite en las consultas', async () => {
  const { sk, pub } = nuevaClave();
  const ev = crearEvento({ kind: KIND.evidencia, content: JSON.stringify(registro(sk, pub, 'b'.repeat(64))), tags: [], skHex: sk });
  await publicarEn(RELAY, ev);
  await publicarEn(RELAY, ev);
  const res = await consultarEn(RELAY, { ids: [ev.id] });
  assert.equal(res.length, 1);
});
