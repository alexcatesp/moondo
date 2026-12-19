import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { anuncioValido, semillasValidas, puntuar, elegirNodo, pedirJson, certificadoValido, operadorConfiable, elegirDiversos, infoOperador } from '../js/red.js';
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { firmarRegistro, publicaDe } from '../js/nucleo.js';

const sk = '22'.repeat(32);
const pub = publicaDe(sk);
const AHORA = 1_800_000_000;
function anuncio(url, puntuacion, extra = {}) {
  const a = { v: 1, clave: pub, url, relay: '/relay', blossom: '/blossom', carga: { peticiones_min: 0, conexiones: 0, eventos: 0, imagenes: 0, capacidad: 100, puntuacion }, vecinos: [], certificado: null, zonas: [], tipo: 'fijo', fecha: AHORA, caduca: AHORA + 90, ...extra };
  a.firma = firmarRegistro(a, sk);
  return a;
}
// «Red» simulada: url -> anuncio (o undefined = caído). rtt fijo por nodo.
function redFalsa(nodos, rtts = {}) {
  return async (url) => {
    const [, base, ruta] = url.match(/^(https?:\/\/[^/]+)(\/.*)$/);
    const a = nodos[base];
    if (!a) throw new Error('caído');
    if (ruta === '/nodo') return { json: a, rtt: rtts[base] ?? 10 };
    if (ruta === '/nodo/directorio') return { json: { nodos: Object.values(nodos) }, rtt: 5 };
    throw new Error('404');
  };
}

test('un anuncio firmado vale; cualquier cambio, caducidad o campo extra lo invalida', () => {
  const a = anuncio('http://a.test', 0.1);
  assert.equal(anuncioValido(a, AHORA), true);
  assert.equal(anuncioValido({ ...a, carga: { ...a.carga, puntuacion: 0 } }, AHORA), false);
  assert.equal(anuncioValido(a, AHORA + 1000), false);
  assert.equal(anuncioValido({ ...a, extra: 1 }, AHORA), false);
  assert.equal(anuncioValido({ ...a, url: 'javascript:alert(1)' }, AHORA), false);
  assert.equal(anuncioValido(null, AHORA), false);
});

test('elegirNodo se queda con el de menor carga entre los sondeados', async () => {
  const nodos = { 'http://a.test': anuncio('http://a.test', 0.9), 'http://b.test': anuncio('http://b.test', 0.1), 'http://c.test': anuncio('http://c.test', 0.5) };
  const r = await elegirNodo({ semillas: ['http://a.test'], pedir: redFalsa(nodos), ahora: () => AHORA, k: 3 });
  assert.equal(r.url, 'http://b.test');
  assert.equal(r.relay, 'ws://b.test/relay');
  assert.equal(r.blossom, 'http://b.test/blossom');
  assert.equal(r.candidatos, 3);
});

test('la latencia también cuenta: un nodo libre pero lejano puede perder', async () => {
  const nodos = { 'http://cerca.test': anuncio('http://cerca.test', 0.3), 'http://lejos.test': anuncio('http://lejos.test', 0.1) };
  const r = await elegirNodo({ semillas: ['http://cerca.test'], pedir: redFalsa(nodos, { 'http://cerca.test': 20, 'http://lejos.test': 400 }), ahora: () => AHORA });
  assert.equal(r.url, 'http://cerca.test');
  assert.ok(puntuar(nodos['http://lejos.test'], 400) > puntuar(nodos['http://cerca.test'], 20));
});

test('los móviles se reparten: con carga parecida, el azar da nodos distintos', async () => {
  const nodos = {}; for (const n of 'abcd') nodos[`http://${n}.test`] = anuncio(`http://${n}.test`, 0.2);
  const elegidos = new Set();
  let semilla = 1; const azar = () => { semilla = (semilla * 16807) % 2147483647; return semilla / 2147483647; };
  for (let i = 0; i < 30; i++) elegidos.add((await elegirNodo({ semillas: ['http://a.test'], pedir: redFalsa(nodos), ahora: () => AHORA, k: 1, azar })).url);
  assert.ok(elegidos.size >= 3, `se usaron ${elegidos.size} nodos`);
});

test('ignora nodos caídos, anuncios falsos y mentiras sobre la URL', async () => {
  const falso = anuncio('http://b.test', 0); // dice ser b pero lo sirve c
  const nodos = { 'http://a.test': anuncio('http://a.test', 0.5), 'http://c.test': falso };
  const pedir = async (u) => {
    if (u.startsWith('http://b.test')) throw new Error('caído');
    return redFalsa(nodos)(u);
  };
  const r = await elegirNodo({ semillas: ['http://a.test', 'http://c.test'], pedir, ahora: () => AHORA, k: 5 });
  assert.equal(r.url, 'http://a.test'); // c responde con un anuncio de otra URL: se descarta
  assert.equal(await elegirNodo({ semillas: ['http://z.test'], pedir: redFalsa({}), ahora: () => AHORA }), null);
});

test('semillasValidas exige la firma del proyecto', async () => {
  const fs = await import('node:fs');
  const d = JSON.parse(fs.readFileSync(fileURLToPath(new URL('../semillas.json', import.meta.url)), 'utf8'));
  assert.deepEqual(semillasValidas(d), d.semillas);
  assert.deepEqual(semillasValidas({ ...d, semillas: ['http://intruso.test'] }), []);
});

test('integración: dos nodos reales (Python) se descubren y el cliente elige entre ellos', { timeout: 60000 }, async () => {
  const raiz = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
  const puertos = [19100, 19110];
  const url = (i) => `http://127.0.0.1:${puertos[i]}`;
  const procs = puertos.map((p, i) => spawn(process.env.PYTHON || 'python', [path.join(raiz, 'tools', 'nodo.py'), '--puerto-app', String(p), '--puerto-relay', String(p + 1), '--puerto-blossom', String(p + 2), '--intervalo', '1', '--permitir-red-local', '--url-publica', url(i), ...(i ? ['--semilla', url(0)] : [])], { stdio: 'ignore' }));
  try {
    const hasta = Date.now() + 30000;
    let r = null;
    while (Date.now() < hasta && !(r && r.candidatos === 2)) {
      await new Promise((ok) => setTimeout(ok, 700));
      r = await elegirNodo({ semillas: [url(1)], k: 2 }).catch(() => null);
    }
    assert.ok(r, 'ningún nodo respondió');
    assert.equal(r.candidatos, 2, 'el cliente descubre los dos nodos con solo conocer uno');
    assert.ok([url(0), url(1)].includes(r.url));
    assert.match(r.relay, /^ws:\/\/127\.0\.0\.1:\d+\/relay$/);
    assert.ok((await pedirJson(url(0) + '/nodo')).json.carga);
  } finally {
    procs.forEach((p) => p.kill());
  }
});


// ---- operadores
const skOp = (n) => String(n).repeat(64).slice(0, 64);
const cert = (op, nodoPub, pais, proveedor, avales = [], extra = {}) => {
  const c = { v: 1, operador: publicaDe(skOp(op)), nodo: nodoPub, pais, proveedor, fecha: AHORA, caduca: AHORA + 86400, avales, ...extra };
  c.firma = firmarRegistro(c, skOp(op));
  return c;
};
const aval = (avalista, avalado) => { const a = { v: 1, avalista: publicaDe(skOp(avalista)), avalado: publicaDe(skOp(avalado)), fecha: AHORA }; a.firma = firmarRegistro(a, skOp(avalista)); return a; };

test('certificado: firma del operador, nodo concreto, vigencia y forma', () => {
  const c = cert(3, pub, 'ES', 'casa');
  assert.equal(certificadoValido(c, pub, AHORA), true);
  assert.equal(certificadoValido(c, publicaDe('44'.repeat(32)), AHORA), false); // de otro nodo
  assert.equal(certificadoValido({ ...c, pais: 'FR' }, pub, AHORA), false);       // manipulado
  assert.equal(certificadoValido(c, pub, AHORA + 86401), false);                  // caducado
  assert.equal(certificadoValido({ ...c, pais: 'es' }, pub, AHORA), false);
  assert.equal(certificadoValido({ ...c, extra: 1 }, pub, AHORA), false);
  assert.equal(anuncioValido(anuncio('http://a:1', 0, { certificado: c }), AHORA), true);
  assert.equal(anuncioValido(anuncio('http://a:1', 0, { certificado: { ...c, pais: 'FR' } }), AHORA), false);
});

test('un operador es de fiar si es fundador o tiene 2 avales de fundadores distintos', () => {
  const F = [publicaDe(skOp(5)), publicaDe(skOp(6))];
  assert.equal(operadorConfiable(cert(5, pub, 'ES', 'x'), F), true);
  assert.equal(operadorConfiable(cert(7, pub, 'ES', 'x', [aval(5, 7)]), F), false);            // un solo aval
  assert.equal(operadorConfiable(cert(7, pub, 'ES', 'x', [aval(5, 7), aval(5, 7)]), F), false); // el mismo avalista dos veces
  assert.equal(operadorConfiable(cert(7, pub, 'ES', 'x', [aval(5, 7), aval(6, 7)]), F), true);
  assert.equal(operadorConfiable(cert(7, pub, 'ES', 'x', [aval(5, 7), aval(8, 7)]), F), false); // 8 no es fundador
  assert.equal(operadorConfiable(cert(7, pub, 'ES', 'x', [aval(5, 9), aval(6, 9)]), F), false); // avales a otro operador
});

test('elegirDiversos: un operador y un proveedor una vez, país con tope, y solo operadores de fiar', () => {
  const nodo = (op, pais, prov, confiable = true) => ({ url: `http://${op}-${pais}-${prov}`, operador: { operador: String(op), pais, proveedor: prov, confiable } });
  const lista = [nodo(1, 'ES', 'a'), nodo(1, 'FR', 'b'), nodo(2, 'ES', 'a'), nodo(3, 'ES', 'c'), nodo(4, 'ES', 'd'), nodo(5, 'DE', 'e'), nodo(6, 'IT', 'f', false), { url: 'sin-operador', operador: null }];
  const r = elegirDiversos(lista, { n: 7 });
  assert.deepEqual(r.map((x) => x.url), ['http://1-ES-a', 'http://3-ES-c', 'http://5-DE-e']); // 4-ES-d se queda fuera: ya hay 2 de ES
  assert.equal(new Set(r.map((x) => x.operador.operador)).size, r.length);
  assert.equal(elegirDiversos(lista, { n: 2 }).length, 2);
  assert.equal(infoOperador(anuncio('http://a:1', 0), []), null);
});

test('interoperabilidad: un certificado emitido por Python lo valida el móvil', () => {
  const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  const datos = mkdtempSync(path.join(tmpdir(), 'moondo-op-'));
  const salida = execFileSync('python', [path.join(raiz, 'tools', 'operadores.py'), 'certificar', '--ejemplo', 'operador-test', '--datos', datos, '--pais', 'ES', '--proveedor', 'casa'], { encoding: 'utf8' });
  const c = JSON.parse(salida);
  assert.equal(certificadoValido(c, c.nodo), true);
  assert.equal(certificadoValido({ ...c, proveedor: 'otro' }, c.nodo), false);
});

test('zonas y tipo en el anuncio: forma exacta y firma', async () => {
  const { zonasValidas, cubre, nodosQueCubren } = await import('../js/red.js');
  assert.equal(anuncioValido(anuncio('http://a:1', 0, { zonas: ['ezk', 'ezs4'], tipo: 'movil' }), AHORA), true);
  assert.equal(anuncioValido(anuncio('http://a:1', 0, { zonas: ['EZK'] }), AHORA), false, 'mayúsculas no');
  assert.equal(anuncioValido(anuncio('http://a:1', 0, { zonas: ['ezk', 'ezk'] }), AHORA), false, 'repetidos no');
  assert.equal(anuncioValido(anuncio('http://a:1', 0, { zonas: ['a'] }), AHORA), false, 'la letra a no existe en geohash');
  assert.equal(anuncioValido(anuncio('http://a:1', 0, { zonas: ['123456789'] }), AHORA), false, 'más de 8 caracteres no');
  assert.equal(anuncioValido(anuncio('http://a:1', 0, { tipo: 'otro' }), AHORA), false);
  assert.equal(zonasValidas(Array.from({ length: 17 }, (_, i) => 'e' + 'bcdefghjkmnpqrstu'[i])), false, 'máximo 16 zonas');
  assert.ok(cubre({ zonas: [] }, 'ezksuw80') && cubre({ zonas: ['ezk'] }, 'ezksuw80') && cubre({ zonas: ['ezksuw80'] }, 'ez') && !cubre({ zonas: ['u4p'] }, 'ezksuw80'));
  const n = (url, zonas, tipo, puntuacion) => ({ url, zonas, tipo, puntuacion });
  const r = nodosQueCubren([n('m', ['ezk'], 'movil', 0), n('f2', [], 'fijo', 0.5), n('lejos', ['u4p'], 'fijo', 0), n('f1', ['ez'], 'fijo', 0.1)], 'ezksuw80');
  assert.deepEqual(r.map((x) => x.url), ['f1', 'f2', 'm']);
});
