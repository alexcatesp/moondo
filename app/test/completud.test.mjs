import { test } from 'node:test';
import assert from 'node:assert/strict';
import { estadoCompletud } from '../js/completud.js';
import { peorEstado } from '../js/mapa.js';

const AHORA = Date.UTC(2026, 11, 20), DIA = 86400000;
const t = (extra = {}, reg = {}) => ({ registro: { fecha_observacion: new Date(AHORA - 5 * DIA).toISOString(), valido_hasta: new Date(AHORA + 30 * DIA).toISOString(), ...reg }, modulo: { caducidad_dias: 90, verificacion: { corroboraciones_minimas: 2 } }, confirman: 0, contradicen: 0, ...extra });

test('rojo: caducada por valido_hasta o por caducidad_dias del módulo', () => {
  assert.equal(estadoCompletud(t({}, { valido_hasta: new Date(AHORA - DIA).toISOString() }), AHORA), 'cad');
  assert.equal(estadoCompletud({ ...t({ confirman: 5 }), registro: { fecha_observacion: new Date(AHORA - 100 * DIA).toISOString() } }, AHORA), 'cad');
});
test('naranja: vigente pero con menos confirmaciones que el mínimo del módulo, o más contradicciones', () => {
  assert.equal(estadoCompletud(t(), AHORA), 'pend');
  assert.equal(estadoCompletud(t({ confirman: 1 }), AHORA), 'pend');
  assert.equal(estadoCompletud(t({ confirman: 3, contradicen: 4 }), AHORA), 'pend');
});
test('verde: vigente y con las confirmaciones que pide el módulo (por defecto 2)', () => {
  assert.equal(estadoCompletud(t({ confirman: 2 }), AHORA), 'ok');
  assert.equal(estadoCompletud({ ...t({ confirman: 2 }), modulo: {} }, AHORA), 'ok');
  assert.equal(estadoCompletud({ ...t({ confirman: 1 }), modulo: { verificacion: { corroboraciones_minimas: 1 } } }, AHORA), 'ok');
});
test('sin registro no revienta', () => { assert.equal(estadoCompletud(null), 'pend'); assert.equal(estadoCompletud({}), 'pend'); });
test('un grupo de marcadores muestra lo más urgente: caducado > pendiente > completo', () => {
  assert.equal(peorEstado([{ estado: 'ok' }, { estado: 'pend' }, { estado: 'cad' }]), 'cad');
  assert.equal(peorEstado([{ estado: 'ok' }, { estado: 'pend' }]), 'pend');
  assert.equal(peorEstado([{ estado: 'ok' }, { estado: 'ok' }]), 'ok');
  assert.equal(peorEstado([{}]), 'pend', 'sin estado: pendiente');
});
