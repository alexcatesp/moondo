import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parsearCarta, parsearTicket, sanearExtraccion, sanearHorario, parsearHorario } from '../js/extraer.js';

test('parsearCarta: precios con puntos de relleno, €, coma/punto y secciones', () => {
  const r = parsearCarta('BOCADILLOS\nBocadillo de lomo .......... 5,50 €\nCaña 1,80€\nPOSTRES:\nTarta de queso 4.50');
  assert.equal(r.moneda, 'EUR');
  assert.deepEqual(r.items, [
    { nombre: 'Bocadillo de lomo', precio: 5.5, categoria: 'Bocadillos' },
    { nombre: 'Caña', precio: 1.8, categoria: 'Bocadillos' },
    { nombre: 'Tarta de queso', precio: 4.5, categoria: 'Postres' },
  ]);
});

test('parsearCarta: precio en la línea siguiente, varios precios y números que no son precios', () => {
  const r = parsearCarta('Jamón ibérico\n12,00\nTortilla 4,5 / 9,00\nPizza 4 quesos 9,50\nTel. 983 123 456\nCalle Mayor 123\nLas tapas llevan pan.');
  assert.deepEqual(r.items.map((i) => [i.nombre, i.precio]), [
    ['Jamón ibérico', 12], ['Tortilla', 4.5], ['Tortilla (precio 2)', 9], ['Pizza 4 quesos', 9.5],
  ]);
});

test('parsearCarta: precios absurdos y texto vacío no generan productos', () => {
  assert.equal(parsearCarta('').items.length, 0);
  assert.equal(parsearCarta('Coche 0,00\nCasa 9999').items.length, 0);
});

test('sanearExtraccion: lo que devuelva un modelo se limpia y se acota', () => {
  const r = sanearExtraccion({ moneda: 'euros', items: [
    { nombre: ' Café ', precio: '1,5', categoria: ' Bebidas ' }, { nombre: '', precio: 3 }, { nombre: 'Gratis', precio: 0 },
    { nombre: 'X', precio: 99999 }, { nombre: 'Agua', precio: 1 }, null, 'basura',
  ] });
  assert.equal(r.moneda, 'EUR');
  assert.deepEqual(r.items, [{ nombre: 'Café', precio: 1.5, categoria: 'Bebidas' }, { nombre: 'Agua', precio: 1 }]);
  assert.equal(sanearExtraccion({ items: [{ nombre: 'Tosta', precio: 4, descripcion: '  Tomate,\n jamón   y aceite ' }] }).items[0].descripcion, 'Tomate, jamón y aceite');
  assert.deepEqual(sanearExtraccion(null), { moneda: 'EUR', items: [] });
});

test('parsearCarta: el OCR pierde la coma ("480€" -> 4,80) solo si el resto de la carta usa decimales', () => {
  const con = parsearCarta('Bocadillo 5,50 €\nTortilla 480€\nRefresco 250 €');
  assert.deepEqual(con.items.map((i) => i.precio), [5.5, 4.8, 2.5]);
  const sin = parsearCarta('Menú degustación 120€\nCafé 2€');
  assert.deepEqual(sin.items.map((i) => i.precio), [2]); // 120 sin decimales en la carta: no se adivina
});

import { sanearSugerencias } from '../js/extraer.js';
test('sanearSugerencias: solo módulos conocidos, «otro» con etiqueta, sin repetidos', () => {
  const ids = ['carta.restaurante', 'urbano.desperfecto'];
  const r = sanearSugerencias({ descripcion: ' Una carta ', sugerencias: [
    { modulo: 'carta.restaurante', motivo: 'Lista de precios' }, { modulo: 'carta.restaurante', motivo: 'repetida' },
    { modulo: 'inventado', motivo: 'x' }, { modulo: 'otro', motivo: 'm' }, { modulo: 'otro', etiqueta: ' Árbol de Navidad ', motivo: 'm' }, null,
  ] }, ids);
  assert.equal(r.descripcion, 'Una carta');
  assert.deepEqual(r.sugerencias.map((s) => [s.modulo, s.etiqueta]), [['carta.restaurante', undefined], ['otro', 'Árbol de Navidad']]);
  assert.deepEqual(sanearSugerencias(undefined, ids), { descripcion: '', sugerencias: [] });
});

test('sanearHorario: días con alias, horas válidas, sin repetidos ni franjas vacías, ordenado', () => {
  const r = sanearHorario({ franjas: [
    { dia: 'Sábado', desde: '10', hasta: '14:00' }, { dia: 'lunes', desde: '17.00', hasta: '20:30' }, { dia: 'lun', desde: '9:00', hasta: '14:00' },
    { dia: 'lun', desde: '09:00', hasta: '14:00' }, { dia: 'festivo', desde: '09:00', hasta: '10:00' }, { dia: 'mar', desde: '25:00', hasta: '10:00' }, { dia: 'mar', desde: '08:00', hasta: '08:00' },
  ], nota: '  Agosto   cerrado ' });
  assert.deepEqual(r.franjas, [
    { dia: 'lun', desde: '09:00', hasta: '14:00' }, { dia: 'lun', desde: '17:00', hasta: '20:30' }, { dia: 'sab', desde: '10:00', hasta: '14:00' },
  ]);
  assert.equal(r.nota, 'Agosto cerrado');
  assert.deepEqual(sanearHorario(null), { franjas: [] });
});

test('sanearHorario: tramo de días con hasta_dia', () => {
  assert.deepEqual(sanearHorario({ franjas: [{ dia: 'lunes', hasta_dia: 'Sábado', desde: '9:00', hasta: '21:30' }, { dia: 'dom', hasta_dia: 'dom', desde: '10', hasta: '14' }] }).franjas,
    [{ dia: 'lun', hasta_dia: 'sab', desde: '09:00', hasta: '21:30' }, { dia: 'dom', desde: '10:00', hasta: '14:00' }]);
});

test('parsearHorario: rangos de días, varios tramos, cerrado, teléfonos y notas', () => {
  const f = (txt) => parsearHorario(txt).franjas;
  assert.deepEqual(f('HORARIO\nLunes a Sábado: 9:00 - 21:30\nDomingos cerrado'), [{ dia: 'lun', hasta_dia: 'sab', desde: '09:00', hasta: '21:30' }]);
  assert.deepEqual(f('L-V 9:00-14:00 y 17:00-20:30\nS 10-13'), [
    { dia: 'lun', hasta_dia: 'vie', desde: '09:00', hasta: '14:00' }, { dia: 'lun', hasta_dia: 'vie', desde: '17:00', hasta: '20:30' }, { dia: 'sab', desde: '10:00', hasta: '13:00' }]);
  assert.deepEqual(f('de lunes a viernes\nde 8h a 15h'), [{ dia: 'lun', hasta_dia: 'vie', desde: '08:00', hasta: '15:00' }]);
  assert.deepEqual(f('Sábados y domingos 10.00 a 14.00'), [{ dia: 'sab', desde: '10:00', hasta: '14:00' }, { dia: 'dom', desde: '10:00', hasta: '14:00' }]);
  assert.deepEqual(f('Todos los días 9-22'), [{ dia: 'lun', hasta_dia: 'dom', desde: '09:00', hasta: '22:00' }]);
  assert.deepEqual(f('Tel. 983 123 456\nlunes 9-14'), [{ dia: 'lun', desde: '09:00', hasta: '14:00' }]);
  assert.deepEqual(f('Cerrado\nSin horas'), []);
  assert.equal(parsearHorario('L-V 9-14\nDomingos y festivos cerrado\nAgosto cerrado').nota, 'domingos y festivos cerrado · agosto cerrado');
});

test('parsearHorario: carteles en inglés, francés, portugués, catalán, gallego y euskera', () => {
  const f = (txt) => parsearHorario(txt).franjas;
  assert.deepEqual(f('OPENING HOURS\nMonday to Friday 9am - 5:30pm\nSaturday 10:00-14:00\nSunday closed'), [
    { dia: 'lun', hasta_dia: 'vie', desde: '09:00', hasta: '17:30' }, { dia: 'sab', desde: '10:00', hasta: '14:00' }]);
  assert.deepEqual(f('Mon-Fri: 8-18'), [{ dia: 'lun', hasta_dia: 'vie', desde: '08:00', hasta: '18:00' }]);
  assert.deepEqual(f('Du lundi au samedi de 9h à 19h\nDimanche fermé'), [{ dia: 'lun', hasta_dia: 'sab', desde: '09:00', hasta: '19:00' }]);
  assert.deepEqual(f('Segunda a sexta 9:00-18:00\nSábado 9:00-13:00\nDomingo fechado'), [
    { dia: 'lun', hasta_dia: 'vie', desde: '09:00', hasta: '18:00' }, { dia: 'sab', desde: '09:00', hasta: '13:00' }]);
  assert.deepEqual(f('Dilluns a divendres 9.00-20.00\nDissabtes 10-14\nDiumenges tancat'), [
    { dia: 'lun', hasta_dia: 'vie', desde: '09:00', hasta: '20:00' }, { dia: 'sab', desde: '10:00', hasta: '14:00' }]);
  assert.deepEqual(f('Luns a venres 9-14 e 16-20'), [
    { dia: 'lun', hasta_dia: 'vie', desde: '09:00', hasta: '14:00' }, { dia: 'lun', hasta_dia: 'vie', desde: '16:00', hasta: '20:00' }]);
  assert.deepEqual(f('Astelehenetik ostiralera 9:00-13:00').length, 0, 'las declinaciones del euskera no se entienden (solo la forma base)');
  assert.deepEqual(f('Weekends 10-16'), [{ dia: 'sab', hasta_dia: 'dom', desde: '10:00', hasta: '16:00' }]);
});

test('idiomasDeZona: español e inglés siempre; el resto según las coordenadas', async () => {
  const { idiomasDeZona } = await import('../js/idiomas.js');
  assert.deepEqual(idiomasDeZona(40.4, -3.7), ['spa', 'eng'], 'Madrid');
  assert.deepEqual(idiomasDeZona(41.39, 2.17), ['spa', 'eng', 'cat'], 'Barcelona');
  assert.deepEqual(idiomasDeZona(42.88, -8.54), ['spa', 'eng', 'glg'], 'Santiago');
  assert.deepEqual(idiomasDeZona(43.26, -2.93), ['spa', 'eng', 'eus'], 'Bilbao');
  assert.deepEqual(idiomasDeZona(38.72, -9.14), ['spa', 'eng', 'por'], 'Lisboa');
  assert.deepEqual(idiomasDeZona(48.85, 2.35), ['spa', 'eng', 'fra'], 'París');
  assert.deepEqual(idiomasDeZona(NaN, 0), ['spa', 'eng']);
});

test('parsearTicket: cantidades, total y sin ruido (texto tal como lo lee el OCR)', () => {
  const r = parsearTicket('BAR EL PUENTE\nC/ Mayor 12 - Valladolid\nMesa 4\n\n2 Menu del dia          26,00\n1 Agua 50 cl             1,80\n1 Cafe solo               1,50\n1 Flan casero             3,20\n\nTOTAL EUR               32,50\nIVA incluido 10%');
  assert.deepEqual(r.items, [
    { nombre: 'Menu del dia', cantidad: 2, precio: 26 },
    { nombre: 'Agua 50 cl', cantidad: 1, precio: 1.8 },
    { nombre: 'Cafe solo', cantidad: 1, precio: 1.5 },
    { nombre: 'Flan casero', cantidad: 1, precio: 3.2 },
  ]);
  assert.equal(r.total, 32.5);
  assert.equal(r.totalLeido, true);
  assert.equal(r.moneda, 'EUR');
});

test('parsearTicket: servicio aparte, IVA y forma de pago no son productos, y «2 x 1,30  2,60» toma el importe de la línea', () => {
  const r = parsearTicket('Fecha: 21/12/2026 13:45\n2 x Caña 1,30  2,60\nTortilla  8,00 €\nSubtotal 10,60\nServicio 1,06\nIVA 10% 0,97\nTOTAL A PAGAR 11,66\nEfectivo 20,00\nCambio 8,34');
  assert.deepEqual(r.items.map((i) => [i.nombre, i.cantidad, i.precio]), [['Caña', 2, 2.6], ['Tortilla', undefined, 8]]);
  assert.equal(r.servicio, 1.06);
  assert.equal(r.total, 11.66);
});

test('parsearTicket: sin línea de total, se usa la suma; sin nada legible, no inventa', () => {
  const r = parsearTicket('Bocadillo 4,50\nCerveza 2,00');
  assert.equal(r.total, 6.5);
  assert.equal(r.totalLeido, false);
  const v = parsearTicket('Gracias por su visita\nVuelva pronto');
  assert.deepEqual(v.items, []);
});
