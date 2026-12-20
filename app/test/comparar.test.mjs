import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compararDatos } from '../js/comparar.js';

const it = (nombre, precio) => ({ nombre, precio });
test('carta: coincidencia alta confirma, precios distintos contradicen, sin solapamiento no concluye', () => {
  const a = { items: [it('Helado de vainilla', 3.5), it('Café', 1.5), it('Tarta', 4)] };
  assert.equal(compararDatos('carta.restaurante', a, { items: [it('helado de vainilla', 3.5), it('CAFÉ', 1.5), it('Tarta', 4), it('Extra', 9)] }).resultado, 'confirma');
  assert.equal(compararDatos('carta.restaurante', a, { items: [it('Helado de vainilla', 4.5), it('Café', 2.5), it('Tarta', 4)] }).resultado, 'contradice');
  assert.equal(compararDatos('carta.restaurante', a, { items: [it('Pizza', 9)] }).resultado, 'no_concluyente');
  assert.equal(compararDatos('carta.restaurante', a, { items: [] }).resultado, 'no_concluyente');
  assert.equal(compararDatos('carta.restaurante', a, { items: [it('Helado de vainilla', 3.5), it('Pizza', 9), it('Pasta', 8), it('Flan', 3)] }).resultado, 'no_concluyente', 'solo 1 de 4 coincide');
  const r = compararDatos('supermercado.precios', { items: [it('Leche', 0.89)] }, { items: [it('leche', 0.89)] });
  assert.deepEqual([r.resultado, r.similitud], ['confirma', 1]);
});
test('incidencia: misma categoría confirma; abierto frente a cerrado contradice; horario compara la nota', () => {
  assert.equal(compararDatos('incidencia', { categoria: 'obras' }, { categoria: 'obras' }).resultado, 'confirma');
  assert.equal(compararDatos('incidencia', { categoria: 'abierto' }, { categoria: 'cerrado' }).resultado, 'contradice');
  assert.equal(compararDatos('incidencia', { categoria: 'abierto' }, { categoria: 'cerrado_def' }).resultado, 'contradice');
  assert.equal(compararDatos('incidencia', { categoria: 'obras' }, { categoria: 'roto' }).resultado, 'no_concluyente');
  assert.equal(compararDatos('incidencia', { categoria: 'horario', nota: 'L-V 9:00-14:00' }, { categoria: 'horario', nota: 'l v 9 00 14 00' }).resultado, 'confirma');
  assert.equal(compararDatos('incidencia', { categoria: 'horario', nota: 'L-V 9-14' }, { categoria: 'horario', nota: 'L-D 10-22' }).resultado, 'contradice');
  assert.equal(compararDatos('incidencia', {}, { categoria: 'obras' }).resultado, 'no_concluyente');
});
test('contacto: teléfono por dígitos, web por dominio; un campo distinto contradice', () => {
  assert.equal(compararDatos('negocio.contacto', { telefono: '+34 983 000 000', web: 'https://www.example.org/' }, { telefono: '34983000000', web: 'http://example.org/inicio' }).resultado, 'confirma');
  assert.equal(compararDatos('negocio.contacto', { telefono: '983000000', web: 'https://a.org' }, { telefono: '983000001', web: 'https://a.org' }).resultado, 'contradice');
  assert.equal(compararDatos('negocio.contacto', { telefono: '983000000' }, { web: 'https://a.org' }).resultado, 'no_concluyente');
});
test('tipos sin comparador: no se decide nada', () => { assert.equal(compararDatos('urbano.desperfecto', {}, {}).resultado, 'no_concluyente'); });

test('horario: mismas franjas confirman; muy distintas contradicen; vacío no concluye', () => {
  const a = { franjas: [{ dia: 'lun', desde: '09:00', hasta: '14:00' }, { dia: 'mar', desde: '09:00', hasta: '14:00' }] };
  assert.equal(compararDatos('horario', a, { franjas: [...a.franjas] }).resultado, 'confirma');
  assert.equal(compararDatos('horario', a, { franjas: [{ dia: 'sab', desde: '10:00', hasta: '12:00' }] }).resultado, 'contradice');
  assert.equal(compararDatos('horario', a, { franjas: [] }).resultado, 'no_concluyente');
});

test('horario: un tramo «lun a vie» equivale a cinco filas sueltas', () => {
  const tramo = { franjas: [{ dia: 'lun', hasta_dia: 'vie', desde: '09:00', hasta: '14:00' }] };
  const filas = { franjas: ['lun', 'mar', 'mie', 'jue', 'vie'].map((dia) => ({ dia, desde: '09:00', hasta: '14:00' })) };
  assert.equal(compararDatos('horario', tramo, filas).resultado, 'confirma');
});
