import { test } from 'node:test';
import assert from 'node:assert/strict';
import { estadoCompletud, fichaLugar } from '../js/completud.js';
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

test('ficha del lugar: semáforo por dato, el más reciente manda, con «x de y» y «falta» si no hay nada', () => {
  const carta = (dias, confirman, fecha = null) => ({ ...t({ confirman }), registro: { tipo: 'carta.restaurante', fecha_observacion: new Date(AHORA - dias * DIA).toISOString(), valido_hasta: new Date(AHORA + 30 * DIA).toISOString() } });
  const horario = (dias) => ({ ...t({ confirman: 0 }), registro: { tipo: 'incidencia', datos: { categoria: 'horario' }, fecha_observacion: new Date(AHORA - dias * DIA).toISOString(), valido_hasta: new Date(AHORA - DIA).toISOString() } });
  const f = fichaLugar(['carta', 'horario', 'contacto', 'noexiste'], [carta(10, 2), carta(40, 0), horario(30)], AHORA);
  assert.deepEqual(f.map((x) => [x.tarea, x.estado]), [['carta', 'ok'], ['horario', 'cad'], ['contacto', 'falta']], 'tarea desconocida ignorada; la carta reciente (2 de 2) gana a la vieja');
  assert.deepEqual([f[0].confirman, f[0].minimo], [2, 2]);
  const g = fichaLugar(['carta'], [carta(5, 1)], AHORA);
  assert.deepEqual([g[0].estado, g[0].confirman, g[0].minimo], ['pend', 1, 2]);
  assert.deepEqual(fichaLugar(undefined, undefined), []);
});

test('ficha: la corroboración cuelga de la evidencia corroborada, así que manda la vigente con más confirmaciones', () => {
  const mk = (dias, confirman) => ({ ...t({ confirman }), registro: { tipo: 'carta.restaurante', fecha_observacion: new Date(AHORA - dias * DIA).toISOString(), valido_hasta: new Date(AHORA + 30 * DIA).toISOString() } });
  const f = fichaLugar(['carta'], [mk(0, 0), mk(1, 1)], AHORA);
  assert.deepEqual([f[0].estado, f[0].confirman], ['pend', 1], 'la nueva (0) no tapa a la corroborada (1)');
  const caducada = { ...mk(2, 5), registro: { tipo: 'carta.restaurante', fecha_observacion: new Date(AHORA - 200 * DIA).toISOString(), valido_hasta: new Date(AHORA - DIA).toISOString() } };
  assert.equal(fichaLugar(['carta'], [caducada, mk(0, 0)], AHORA)[0].estado, 'pend', 'una caducada con muchas confirmaciones no gana a una vigente');
});
