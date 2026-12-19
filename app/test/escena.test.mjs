import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluarEscena, pistaDeClases } from '../js/escena.js';

const cuadro = { ancho: 1000, alto: 1000 };

test('una cara avisa de que se difumina, pero no bloquea el disparador', () => {
  const r = evaluarEscena({ ...cuadro, caras: [{ x: 10, y: 10, w: 20, h: 20, score: 0.8 }] });
  assert.equal(r.bloqueo, null);
  assert.match(r.mensaje, /difumino/);
});

test('una cara dudosa (confianza baja) no se anuncia', () => {
  assert.doesNotMatch(evaluarEscena({ ...cuadro, caras: [{ x: 0, y: 0, w: 50, h: 50, score: 0.3 }] }).mensaje, /difumino/);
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
