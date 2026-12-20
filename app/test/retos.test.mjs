import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crearReto, estadoReto, nuevasInsignias, statsVacias, registrar, leerStats, leerReto, guardarReto, VENTANA_RETO_MS } from '../js/retos.js';

const mem = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
const AHORA = Date.UTC(2026, 11, 20, 12);
const poi = { nombre: 'Bar Sol', lat: 41.65, lon: -4.72 };
const f = (...pares) => pares.map(([tarea, estado]) => ({ tarea, estado }));

test('crearReto: solo tareas que faltan o caducaron, máx. 3, y nada si no hay nada que hacer', () => {
  const r = crearReto(poi, f(['carta', 'falta'], ['horario', 'cad'], ['abierto', 'ok'], ['contacto', 'falta'], ['ticket', 'falta']), AHORA);
  assert.deepEqual(r.tareas, ['carta', 'horario', 'contacto']);
  assert.equal(r.hasta - r.desde, VENTANA_RETO_MS);
  assert.equal(crearReto(poi, f(['carta', 'ok'], ['horario', 'pend']), AHORA), null);
  assert.equal(crearReto(null, f(['carta', 'falta']), AHORA), null);
  assert.equal(crearReto(poi, [], AHORA), null);
});

test('estadoReto: una tarea cuenta cuando ya tiene dato vigente (naranja o verde); no cuenta aportar cantidad', () => {
  const r = crearReto(poi, f(['carta', 'falta'], ['horario', 'falta']), AHORA);
  assert.deepEqual(estadoReto(r, f(['carta', 'falta'], ['horario', 'falta']), AHORA + 1000), { hechas: 0, total: 2, pendientes: ['carta', 'horario'], completo: false, vencido: false, quedaMs: VENTANA_RETO_MS - 1000 });
  const e = estadoReto(r, f(['carta', 'pend'], ['horario', 'falta']), AHORA);
  assert.deepEqual([e.hechas, e.pendientes], [1, ['horario']]);
  assert.equal(estadoReto(r, f(['carta', 'ok'], ['horario', 'pend']), AHORA).completo, true);
  assert.equal(estadoReto(r, f(['carta', 'cad']), AHORA).hechas, 0, 'caducado no cuenta');
  const v = estadoReto(r, f(['carta', 'falta']), AHORA + VENTANA_RETO_MS + 1);
  assert.deepEqual([v.vencido, v.quedaMs], [true, 0]);
  assert.equal(estadoReto(null, []), null);
});

test('insignias: se ganan una vez y solo localmente', () => {
  const a = mem();
  assert.deepEqual(registrar('reto', a).map((i) => i.id), ['primer_reto']);
  assert.deepEqual(registrar('zona', a).map((i) => i.id), ['zona_completa']);
  assert.deepEqual(registrar('reto', a), [], 'la primera no se repite');
  const antes = [registrar('reto', a), registrar('reto', a)].flat(); // retos 3 y 4
  assert.deepEqual(antes, []);
  assert.deepEqual(registrar('reto', a).map((i) => i.id), ['cinco_retos']); // reto 5
  for (let i = 0; i < 9; i++) assert.deepEqual(registrar({ sitio: 's' + i }, a), []);
  assert.deepEqual(registrar({ sitio: 's9' }, a).map((i) => i.id), ['vecino_atento']);
  assert.deepEqual(registrar({ sitio: 's9' }, a), [], 'el mismo sitio no suma dos veces');
  assert.equal(leerStats(a).sitios.length, 10);
  assert.deepEqual(nuevasInsignias(statsVacias()), []);
});

test('almacenamiento tolerante: datos rotos, reto vencido hace tiempo y sin almacenamiento', () => {
  const a = mem();
  a.setItem('moondo.insignias', 'no json'); assert.deepEqual(leerStats(a), statsVacias());
  a.setItem('moondo.insignias', JSON.stringify({ retos: -3, ganadas: ['inventada', 'primer_reto'], sitios: [1, 'x'] }));
  assert.deepEqual(leerStats(a), { retos: 0, zonas: 0, validaciones: 0, sitios: ['x'], ganadas: ['primer_reto'] });
  const r = crearReto(poi, f(['carta', 'falta']), AHORA);
  guardarReto(r, a);
  assert.equal(leerReto(a, AHORA + 1000).poi.nombre, 'Bar Sol');
  assert.equal(leerReto(a, AHORA + VENTANA_RETO_MS + 10 * 60000), null, 'desaparece 5 min después de vencer');
  guardarReto(null, a); assert.equal(leerReto(a, AHORA), null);
  a.setItem('moondo.reto', '{"poi":{}}'); assert.equal(leerReto(a, AHORA), null);
  assert.doesNotThrow(() => registrar('reto', { getItem: () => null, setItem: () => { throw new Error('lleno'); } }));
});

test('validar un lugar nuevo da la insignia «Validador de nuevos lugares» y a la quinta, la de guardián', () => {
  const a = mem();
  assert.deepEqual(registrar('validacion', a).map((i) => i.id), ['validador']);
  for (let i = 0; i < 3; i++) assert.deepEqual(registrar('validacion', a), []);
  assert.deepEqual(registrar('validacion', a).map((i) => i.id), ['validador_5']);
  assert.equal(leerStats(a).validaciones, 5);
});
