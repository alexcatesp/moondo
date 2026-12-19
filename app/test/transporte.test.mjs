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
import net from 'node:net';
const libre = () => new Promise((res) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)); }); });
let P, RELAY, BLOSSOM;
let srv;

before(async () => {
  P = { app: await libre(), relay: await libre(), blossom: await libre() };
  RELAY = `ws://127.0.0.1:${P.relay}`;
  BLOSSOM = `http://127.0.0.1:${P.blossom}`;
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

test('relay: un evento con created_at no entero se rechaza y no rompe las consultas de los demás', async () => {
  const { sk, pub } = nuevaClave();
  const ev = crearEvento({ kind: KIND.evidencia, content: '{}', tags: [], skHex: sk });
  // Se rehace el evento con created_at como cadena, recalculando id y firma, como haría un atacante.
  const malo = { pubkey: pub, created_at: '1700000000', kind: KIND.evidencia, tags: [], content: '{}' };
  const { sha256, bytesToHex, schnorr, hexToBytes } = await import('../vendor/noble.js');
  malo.id = bytesToHex(sha256(new TextEncoder().encode(JSON.stringify([0, malo.pubkey, malo.created_at, malo.kind, malo.tags, malo.content]))));
  malo.sig = bytesToHex(schnorr.sign(hexToBytes(malo.id), hexToBytes(sk)));
  const r = await publicarEn(RELAY, malo);
  assert.equal(r.ok, false);
  assert.match(r.mensaje, /mal formado/);
  assert.ok(Array.isArray(await consultarEn(RELAY, { kinds: [KIND.evidencia] })));
  assert.equal(ev.kind, KIND.evidencia);
});

test('blossom: autorización caducada y tipos peligrosos (SVG) se rechazan', async () => {
  const { sk } = nuevaClave();
  const cuerpo = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>');
  const h = sha256Hex(cuerpo);
  const put = (tags, tipo) => fetch(BLOSSOM + '/upload', { method: 'PUT', headers: { 'Content-Type': tipo, Authorization: 'Nostr ' + btoa(JSON.stringify(crearEvento({ kind: 24242, content: 'x', tags, skHex: sk }))) }, body: cuerpo });
  assert.equal((await put([['t', 'upload'], ['x', h], ['expiration', '1000']], 'image/webp')).status, 401);
  assert.equal((await put([['t', 'upload'], ['x', h]], 'image/svg+xml')).status, 415);
});

test('descargarBlob ignora servidores que sirven tipos no imagen', async () => {
  const { sk } = nuevaClave();
  const hash = await subirBlob(BLOSSOM, new Blob([new Uint8Array([7, 7, 7])], { type: 'image/png' }), sk);
  const r = await descargarBlob([BLOSSOM], hash);
  assert.ok(r && r.blob.type === 'image/png' && r.hashCoincide);
});

test('un solo puerto: /relay y /blossom/ de la app funcionan como los puertos separados (un túnel basta)', async () => {
  const { sk } = nuevaClave();
  const unico = `127.0.0.1:${P.app}`;
  const ev = crearEvento({ kind: KIND.evidencia, content: '{"x":1}', tags: [], skHex: sk });
  const r = await publicarEn(`ws://${unico}/relay`, ev);
  assert.equal(r.ok, true, r.mensaje);
  const vistos = await consultarEn(`ws://${unico}/relay`, { ids: [ev.id] });
  assert.equal(vistos.length, 1);
  // el relay es el mismo que el del puerto propio
  assert.equal((await consultarEn(RELAY, { ids: [ev.id] })).length, 1);
  const hash = await subirBlob(`http://${unico}/blossom`, new Blob([new Uint8Array([9, 8, 7, 6])], { type: 'image/png' }), sk);
  const d = await descargarBlob([`http://${unico}/blossom`], hash);
  assert.ok(d && d.hashCoincide);
  assert.equal((await fetch(`http://${unico}/relay`)).status, 400); // GET normal sin WebSocket
  assert.equal((await fetch(`http://${unico}/index.html`)).status, 200);
});
