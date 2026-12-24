import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluarEscena, pistaDeClases, suavizarCaras, RETENCION_CARA_MS, recortes, fundirCajas, buscarCaras } from '../js/escena.js';

const cuadro = { ancho: 1000, alto: 1000 };

test('una cara avisa de que se difumina, pero no bloquea el disparador', () => {
  const r = evaluarEscena({ ...cuadro, caras: [{ x: 10, y: 10, w: 20, h: 20, score: 0.8 }] });
  assert.equal(r.bloqueo, null);
  assert.match(r.mensaje, /tapada/);
});

test('una cara dudosa (confianza baja) no se anuncia', () => {
  assert.doesNotMatch(evaluarEscena({ ...cuadro, caras: [{ x: 0, y: 0, w: 50, h: 50, score: 0.2 }] }).mensaje, /tapada/);
});

test('una persona nunca bloquea; avisa de que hay gente', () => {
  const grande = evaluarEscena({ ...cuadro, objetos: [{ categoria: 'person', score: 0.9, x: 0, y: 0, w: 500, h: 500 }] });
  assert.equal(grande.bloqueo, null);
  const lejos = evaluarEscena({ ...cuadro, objetos: [{ categoria: 'person', score: 0.9, x: 0, y: 0, w: 100, h: 200 }] });
  assert.equal(lejos.bloqueo, null);
  assert.equal(lejos.estado, 'mirando');
  assert.match(lejos.avisos[0], /gente/);
});

test('vehículos avisan de la matrícula y escena vacía está despejada', () => {
  const v = evaluarEscena({ ...cuadro, objetos: [{ categoria: 'car', score: 0.8, x: 0, y: 0, w: 400, h: 300 }] });
  assert.equal(v.bloqueo, null);
  assert.match(v.avisos[0], /matrícula/);
  const vacia = evaluarEscena({ ...cuadro });
  assert.equal(vacia.estado, 'feliz');
  assert.equal(vacia.bloqueo, null);
});

test('pistaDeClases: elige la mejor clase conocida por encima de su mínimo', () => {
  assert.equal(pistaDeClases([{ categoria: 'menu', score: 0.6 }, { categoria: 'pole', score: 0.2 }]).modulo, 'carta.restaurante');
  assert.equal(pistaDeClases([{ categoria: 'manhole cover', score: 0.4 }]).modulo, 'urbano.desperfecto');
  assert.equal(pistaDeClases([{ categoria: 'menu', score: 0.05 }]), null);
  assert.equal(pistaDeClases([{ categoria: 'web site', score: 0.66 }, { categoria: 'menu', score: 0.14 }]).modulo, 'carta.restaurante');
  assert.equal(pistaDeClases([{ categoria: 'goldfish', score: 0.99 }]), null);
  assert.equal(pistaDeClases([]), null);
});

test('suavizarCaras: una cara perdida se retiene un rato y luego se descarta', () => {
  const c = { x: 100, y: 100, w: 80, h: 80, score: 0.6 };
  let p = suavizarCaras([], [c], 1000);
  assert.equal(p.length, 1);
  p = suavizarCaras(p, [], 1000 + RETENCION_CARA_MS - 1);
  assert.equal(p.length, 1);
  p = suavizarCaras(p, [], 1000 + RETENCION_CARA_MS + 1);
  assert.equal(p.length, 0);
});

test('suavizarCaras: una detección que solapa sustituye a la pista (sin duplicar) y las muy dudosas se ignoran', () => {
  const a = { x: 100, y: 100, w: 80, h: 80, score: 0.6 };
  let p = suavizarCaras([], [a], 0);
  p = suavizarCaras(p, [{ ...a, x: 110 }], 100);
  assert.equal(p.length, 1);
  assert.equal(p[0].x, 110);
  assert.equal(suavizarCaras([], [{ ...a, score: 0.1 }], 0).length, 0);
});

test('recortes: cubren toda la imagen, dentro de ella y con solape', () => {
  for (const [w, h] of [[1280, 960], [960, 1280], [1280, 300], [700, 700], [1280, 1280]]) for (const lado of [640, 320]) {
    const rs = recortes(w, h, lado);
    assert.ok(rs.length <= 25, `${w}x${h}: ${rs.length}`);
    assert.ok(rs.every((r) => r.x >= 0 && r.y >= 0 && r.x + r.w <= w && r.y + r.h <= h));
    for (let x = 5; x < w; x += 37) for (let y = 5; y < h; y += 37) assert.ok(rs.some((r) => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h), `${x},${y}`);
  }
  assert.deepEqual([recortes(1280, 960, 640).length, recortes(1280, 960, 320).length], [6, 20]);
  assert.deepEqual(recortes(300, 200, 320), [], 'una imagen pequeña no se recorta');
});

test('buscarCaras: suma las de los recortes en coordenadas de la imagen, sin repetir y sin las dudosas', async () => {
  const cara = { x: 700, y: 500, w: 50, h: 50 };
  const mirar = (z) => {
    if (z.w === 1280) return [{ x: 10, y: 10, w: 200, h: 200, score: 0.35 }]; // en la imagen entera basta 0,3
    const dentro = cara.x >= z.x && cara.y >= z.y && cara.x + 50 <= z.x + z.w && cara.y + 50 <= z.y + z.h;
    return [...(dentro ? [{ ...cara, x: cara.x - z.x, y: cara.y - z.y, score: 0.9 }] : []), { x: 0, y: 0, w: 30, h: 30, score: 0.5 }];
  };
  const { cajas, completo } = await buscarCaras(mirar, 1280, 960);
  assert.ok(completo);
  assert.deepEqual(cajas.map((c) => [c.x, c.y, c.w]), [[700, 500, 50], [10, 10, 200]]);
});

test('buscarCaras: sin tiempo o con un recorte roto queda lo de la imagen entera; sin detector, falla', async () => {
  const una = [{ x: 1, y: 1, w: 9, h: 9, score: 0.4 }];
  let t = 0;
  const lento = await buscarCaras(() => { t += 4000; return una; }, 1280, 960, { reloj: () => t });
  assert.equal(lento.completo, false);
  assert.ok(lento.cajas.length >= 1 && t <= 16000);
  const roto = await buscarCaras((z) => { if (z.w < 1280) throw new Error('x'); return una; }, 1280, 960);
  assert.deepEqual([roto.cajas.length, roto.completo], [1, false]);
  await assert.rejects(buscarCaras(() => { throw new Error('sin detector'); }, 1280, 960));
});

test('fundirCajas: la contenida en otra más segura sobra; dos caras vecinas no', () => {
  assert.equal(fundirCajas([{ x: 0, y: 0, w: 100, h: 100, score: 0.9 }, { x: 10, y: 10, w: 20, h: 20, score: 0.8 }]).length, 1);
  assert.equal(fundirCajas([{ x: 0, y: 0, w: 50, h: 50, score: 0.9 }, { x: 55, y: 0, w: 50, h: 50, score: 0.8 }]).length, 2);
});
