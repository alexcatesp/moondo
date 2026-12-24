import { test } from 'node:test';
import assert from 'node:assert/strict';
import { progresoZona, distanciaM, celdasParaRadio, esDelPunto, tareasCercanas, claveTarea, leerPospuestas, posponer, TAREAS, RADIO_M, leerAvisos, registrarAviso, registrarPropio, ordenarPuntos, MAX_AVISOS_DIA } from '../js/trabajos.js';
import { codificar } from '../js/geohash.js';

const mem = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)) }; };
const AHORA = Date.UTC(2026, 11, 20, 12, 0, 0), DIA = 86400000;
const bar = { nombre: 'Bar Sol', lat: 41.65215, lon: -4.72435, tareas: ['carta', 'horario'] };
const reg = (tipo, nombre, dias, datos = {}, lat = 41.6521, lon = -4.7243, extra = {}) => ({ tipo, fecha_observacion: new Date(AHORA - dias * DIA).toISOString(), ubicacion: { lat, lon, nombre }, datos, ...extra });

test('distanciaM: valores conocidos', () => {
  assert.equal(Math.round(distanciaM({ lat: 0, lon: 0 }, { lat: 0, lon: 1 })), 111195);
  assert.ok(distanciaM(bar, { lat: 41.6521, lon: -4.7243 }) < 20);
  assert.equal(distanciaM(bar, bar), 0);
});

test('celdasParaRadio: pocas celdas, incluida la del usuario, nunca más de 4 a esta escala', () => {
  const c = celdasParaRadio(bar.lat, bar.lon, 150, 5);
  assert.ok(c.length >= 1 && c.length <= 4);
  assert.ok(c.includes(codificar(bar.lat, bar.lon, 5)));
  assert.ok(c.every((x) => x.length === 5));
  // junto a un borde de celda salen dos
  const borde = celdasParaRadio(41.6521, -4.7243, 5_000_000 / 1000, 5);
  assert.ok(borde.length >= 1);
});

test('esDelPunto: mismo nombre normalizado y cerca; otro nombre o lejos no', () => {
  assert.ok(esDelPunto(bar, reg('carta.restaurante', '  BAR sol', 1)));
  assert.ok(!esDelPunto(bar, reg('carta.restaurante', 'Bar Luna', 1)));
  assert.ok(!esDelPunto(bar, reg('carta.restaurante', 'Bar Sol', 1, {}, 41.7, -4.7)));
  assert.ok(!esDelPunto(bar, { ubicacion: { lat: 41.6521, lon: -4.7243 } }), 'sin nombre no vale');
  assert.ok(!esDelPunto(bar, null));
});

test('tareasCercanas: sin datos, caducado, vigente, lejos, aplazadas y orden', () => {
  const pos = { lat: 41.6522, lon: -4.7244 };
  const mot = (t) => t.map((x) => [x.tarea, x.motivo]);
  assert.deepEqual(mot(tareasCercanas([bar], pos, [], { ahora: AHORA })), [['carta', 'sin datos']], 'una tarea por punto: la primera que falta');
  assert.deepEqual(mot(tareasCercanas([bar], pos, [reg('carta.restaurante', 'Bar Sol', 100)], { ahora: AHORA })), [['carta', 'caducado']], '100 días > 90');
  assert.deepEqual(mot(tareasCercanas([bar], pos, [reg('carta.restaurante', 'Bar Sol', 10)], { ahora: AHORA })), [['horario', 'sin datos']], 'la carta vale; falta el horario');
  const todas = [reg('carta.restaurante', 'Bar Sol', 10), reg('incidencia', 'Bar Sol', 40, { categoria: 'horario' }), reg('incidencia', 'Bar Sol', 2, { categoria: 'cerrado' })];
  assert.deepEqual(tareasCercanas([bar], pos, todas, { ahora: AHORA }), [], 'todo vigente (el cierre temporal no es una tarea)');
  assert.deepEqual(tareasCercanas([bar], { lat: 41.7, lon: -4.7 }, [], { ahora: AHORA }), [], 'lejos');
  assert.equal(RADIO_M, 150);
  // aplazada: no vuelve a salir hasta que pase el plazo
  const ign = { [claveTarea(bar, 'carta')]: AHORA + 1000 };
  assert.deepEqual(mot(tareasCercanas([bar], pos, [], { ahora: AHORA, ignoradas: ign })), [['horario', 'sin datos']]);
  // varios puntos: más cercano primero y tope
  const otros = [{ nombre: 'Lejos', lat: 41.6535, lon: -4.7244, tareas: ['carta'] }, { nombre: 'Cerca', lat: 41.65221, lon: -4.72441, tareas: ['carta'] }, bar];
  const r = tareasCercanas(otros, pos, [], { ahora: AHORA, max: 2 });
  assert.deepEqual(r.map((x) => x.poi.nombre), ['Cerca', 'Bar Sol']);
  assert.ok(r[0].distancia < r[1].distancia);
});

test('oferta: solo la cubren precios marcados como oferta; precio y oferta son tareas distintas', () => {
  const sup = { nombre: 'Súper', lat: 41.6522, lon: -4.7244, tareas: ['oferta'] };
  const normal = reg('supermercado.precios', 'Súper', 1, { items: [{ nombre: 'x', precio: 1 }] }, 41.6522, -4.7244);
  const conOferta = reg('supermercado.precios', 'Super', 1, { items: [{ nombre: 'x', precio: 1, oferta: true }] }, 41.6522, -4.7244);
  assert.equal(tareasCercanas([sup], sup, [normal], { ahora: AHORA }).length, 1);
  assert.equal(tareasCercanas([sup], sup, [conOferta], { ahora: AHORA }).length, 0);
  assert.ok(TAREAS.precio.cubre(normal) && !TAREAS.oferta.cubre(normal));
});

test('pospuestas: se guardan solo en este móvil, caducan y toleran datos rotos', () => {
  const a = mem();
  posponer('k1', a, AHORA, 1000);
  assert.deepEqual(Object.keys(leerPospuestas(a, AHORA)), ['k1']);
  assert.deepEqual(leerPospuestas(a, AHORA + 2000), {});
  a.setItem('moondo.trabajos-pospuestas', 'x'); a.setItem('moondo.trabajos-pospuestos', '[1]');
  assert.deepEqual(leerPospuestas(a, AHORA), {});
  a.setItem('moondo.trabajos-pospuestos', 'no json'); assert.deepEqual(leerPospuestas(a, AHORA), {});
  assert.doesNotThrow(() => posponer('x', { getItem: () => null, setItem: () => { throw new Error('lleno'); } }));
});

test('progresoZona: cuenta datos al día (no aportes), por sitio y tarea, y avisa de zona completa', () => {
  const pos = { lat: 41.6522, lon: -4.7244 };
  const bar2 = { nombre: 'Bar Sol', lat: 41.65215, lon: -4.72435, tareas: ['carta', 'horario'] };
  const lejos = { nombre: 'Lejos', lat: 41.7, lon: -4.7, tareas: ['carta'] };
  assert.deepEqual(progresoZona([bar2, lejos], pos, [], { ahora: AHORA }), { total: 2, alDia: 0, sitios: 1, completo: false });
  const una = [reg('carta.restaurante', 'Bar Sol', 5)];
  assert.equal(progresoZona([bar2], pos, una, { ahora: AHORA }).alDia, 1);
  const muchas = Array.from({ length: 10 }, () => reg('carta.restaurante', 'Bar Sol', 5));
  assert.equal(progresoZona([bar2], pos, muchas, { ahora: AHORA }).alDia, 1, 'diez aportes de lo mismo no suben el progreso');
  const todo = [...una, reg('incidencia', 'Bar Sol', 3, { categoria: 'horario' })];
  assert.deepEqual(progresoZona([bar2], pos, todo, { ahora: AHORA }), { total: 2, alDia: 2, sitios: 1, completo: true });
  assert.equal(progresoZona([bar2], pos, [reg('carta.restaurante', 'Bar Sol', 200)], { ahora: AHORA }).alDia, 0, 'caducado no cuenta');
  assert.equal(progresoZona([], pos, [], { ahora: AHORA }).total, 0);
});

// ---- freno al abuso (docs/TRABAJOS.md)
const pos0 = { lat: 41.6522, lon: -4.7244 };
const sitio = (nombre, extra = {}) => ({ nombre, lat: 41.65215, lon: -4.72435, tareas: ['carta', 'horario'], ...extra });
const pedir = (puntos, registros, a, ahora, max = 1) => tareasCercanas(puntos, pos0, registros, { ahora, max, avisos: leerAvisos(a, ahora) });

test('presupuesto: no más de MAX_AVISOS_DIA al día, y al día siguiente vuelve a haber', () => {
  const a = mem(), muchos = Array.from({ length: 12 }, (_, i) => sitio(`Bar ${i}`));
  let n = 0;
  for (let i = 0; i < 12; i++) { const [t] = pedir(muchos, [], a, AHORA + i * 1000); if (t) { n++; registrarAviso(t, a, AHORA + i * 1000); } }
  assert.equal(n, MAX_AVISOS_DIA);
  assert.equal(pedir(muchos, [], a, AHORA + 1.01 * DIA).length, 1);
});

test('un sitio que nunca se resuelve pide cada vez menos: 6 avisos en 131 días, no uno cada 5 minutos', () => {
  const a = mem(), dias = [];
  for (let d = 0; d <= 200; d += 0.25) { const [t] = pedir([sitio('Fantasma')], [], a, AHORA + d * DIA); if (t) { dias.push(d); registrarAviso(t, a, AHORA + d * DIA); } }
  assert.deepEqual(dias, [0, 1, 4, 11, 41, 131]);
});

test('si alguien aporta algo tras el aviso, la espera vuelve a la más corta', () => {
  const a = mem();
  for (const d of [0, 1, 4]) registrarAviso(pedir([bar], [], a, AHORA + d * DIA)[0], a, AHORA + d * DIA);
  const regs = [reg('carta.restaurante', 'Bar Sol', -4.5)]; // medio día después del último aviso
  assert.equal(pedir([bar], [], a, AHORA + 5.1 * DIA).length, 0, 'sin respuesta: toca esperar 7 días');
  const [t] = pedir([bar], regs, a, AHORA + 5.1 * DIA);
  assert.deepEqual([t.tarea, t.atendido], ['horario', true]);
  assert.equal(registrarAviso(t, a, AHORA + 5.1 * DIA).sitios[claveTarea(bar, '').slice(0, -1)].n, 1);
});

test('sitio sin validar: solo se pide comprobar que existe, una vez, uno al día y nunca a quien lo propuso', () => {
  const a = mem(), falsos = Array.from({ length: 5 }, (_, i) => sitio(`Falso ${i}`, { validado: false }));
  const [t] = pedir(falsos, [], a, AHORA, 3);
  assert.equal(t.tarea, 'validar');
  registrarAviso(t, a, AHORA);
  assert.deepEqual(pedir(falsos, [], a, AHORA + 1000, 3), [], 'el segundo del día no');
  assert.deepEqual(pedir([t.poi], [], a, AHORA + 20 * DIA), [], 'por el mismo no se insiste');
  registrarPropio(falsos[1], a, AHORA);
  assert.deepEqual(pedir([falsos[1]], [], a, AHORA + 2 * DIA), [], 'lo propuse yo');
  assert.equal(pedir([{ ...falsos[1], validado: true }], [], a, AHORA + 2 * DIA)[0].tarea, 'carta', 'ya validado, sus datos sí se piden');
});

test('una nube de sitios falsos no tapa a los de verdad ni bloquea el puzzle', () => {
  const falsos = Array.from({ length: 60 }, (_, i) => ({ ...sitio(`Falso ${i}`, { validado: false }), lat: pos0.lat, lon: pos0.lon }));
  assert.equal(ordenarPuntos([...falsos, bar], pos0)[0].nombre, 'Bar Sol');
  assert.equal(tareasCercanas([...falsos, bar], pos0, [], { ahora: AHORA, max: 1 })[0].poi.nombre, 'Bar Sol');
  assert.equal(progresoZona([...falsos, bar], pos0, [], { ahora: AHORA }).total, 2);
});

test('un dato fechado en el futuro no hace pasar el sitio por vigente', () => {
  assert.equal(tareasCercanas([bar], pos0, [reg('carta.restaurante', 'Bar Sol', -400)], { ahora: AHORA })[0].tarea, 'carta');
  assert.equal(progresoZona([bar], pos0, [reg('carta.restaurante', 'Bar Sol', -400)], { ahora: AHORA }).alDia, 0);
});

test('avisos: datos rotos, reloj atrasado y almacenamiento lleno no rompen nada', () => {
  const a = mem();
  for (const roto of ['no json', 'null', '[]', '{"sitios":[1],"n":"x"}', '{"sitios":{"k":null}}']) { a.setItem('moondo.trabajos-avisos', roto); assert.equal(leerAvisos(a, AHORA).n, 0, roto); }
  registrarAviso({ poi: bar, tarea: 'carta' }, a, AHORA + 1000 * DIA); // el reloj estaba adelantado y se corrige
  assert.equal(pedir([bar], [], a, AHORA + 2 * DIA).length, 0);
  assert.ok(leerAvisos(a, AHORA).sitios[claveTarea(bar, '').slice(0, -1)].t <= AHORA, 'la espera se cuenta desde ahora, no desde el futuro');
  assert.doesNotThrow(() => registrarAviso({ poi: bar, tarea: 'carta' }, { getItem: () => null, setItem: () => { throw new Error('lleno'); } }, AHORA));
});
