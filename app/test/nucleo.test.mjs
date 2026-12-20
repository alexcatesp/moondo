// Interoperabilidad JS <-> Python: ids y firmas de los ejemplos deben coincidir.
// Ejecutar: node --test app/test/
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { canonico, idRegistro, firmaValida, firmarRegistro, nuevaClave, redondearUbicacion, riesgoEfectivo, fechaReal } from '../js/nucleo.js';
import { validar } from '../js/esquema.js';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const leer = (r) => JSON.parse(readFileSync(join(RAIZ, r), 'utf8'));
const ejemplos = readdirSync(join(RAIZ, 'examples')).filter((f) => f.endsWith('.json'));

test('las firmas Python de todos los ejemplos verifican en JS', () => {
  const campo = { evidencia: 'autor', verificacion: 'verificador', estado: 'emisor', denuncia: 'denunciante', extraccion: 'extractor', revision: 'revisor', perfil: 'clave', reconocimiento: 'emisor' };
  let n = 0;
  for (const f of ejemplos) {
    const tipo = f.split('-')[0];
    if (!campo[tipo]) continue;
    const r = leer('examples/' + f);
    assert.ok(firmaValida(r, r[campo[tipo]], r.firma), f);
    n++;
  }
  assert.ok(n >= 15);
});

test('retirada: firmas de moderadores sobre el registro sin emisores', () => {
  const r = leer('examples/retirada-ejemplo.json');
  for (const e of r.emisores) assert.ok(firmaValida(r, e.clave, e.firma, 'emisores'));
});

test('JS firma y Python (vía ejemplo) comparten id: una firma JS verifica en JS y falla si se altera', () => {
  const { sk, pub } = nuevaClave();
  const r = { version_nucleo: '0.2', x: 3.0, y: [0.00001, 'á', { b: 1, a: 2 }], autor: pub };
  r.firma = firmarRegistro(r, sk);
  assert.ok(firmaValida(r, pub, r.firma));
  assert.equal(canonico({ b: 3.0, a: [1, 0.5] }), '{"a":[1,0.5],"b":3}');
  assert.equal(canonico({ x: 0.00001, y: 1e-7 }), '{"x":0.00001,"y":1e-7}');
  r.x = 4;
  assert.ok(!firmaValida(r, pub, r.firma));
});

test('canonización rechaza lo que no tiene forma única', () => {
  assert.throws(() => canonico({ x: 2 ** 53 + 2 }));
  assert.throws(() => canonico({ x: NaN }));
  assert.throws(() => canonico({ x: '\ud800' }));
});

test('esquemas: los ejemplos de evidencia y verificación validan en JS', () => {
  const ev = leer('schemas/evidencia.schema.json');
  const ve = leer('schemas/verificacion.schema.json');
  for (const f of ejemplos.filter((x) => x.startsWith('evidencia-'))) assert.deepEqual(validar(ev, leer('examples/' + f)), [], f);
  for (const f of ejemplos.filter((x) => x.startsWith('verificacion-'))) assert.deepEqual(validar(ve, leer('examples/' + f)), [], f);
  // casos negativos
  const malo = leer('examples/evidencia-carta.json');
  malo.imagen.anonimizada = false;
  assert.ok(validar(ev, malo).length > 0);
  const v = leer('examples/verificacion-corroboracion.json');
  delete v.evidencia_corroborante_sha256;
  assert.ok(validar(ve, v).length > 0, 'la corroboración exige evidencia corroborante (if/then)');
});

test('módulos: los ejemplos validan contra su esquema_datos', () => {
  for (const f of readdirSync(join(RAIZ, 'modulos')).filter((x) => !x.startsWith('_'))) {
    const m = leer('modulos/' + f);
    for (const ej of m.ejemplos) assert.deepEqual(validar(m.esquema_datos, ej), [], f);
  }
});

test('redondeo de ubicación y riesgo efectivo', () => {
  const u = redondearUbicacion(41.65012345, -4.72087654, 100);
  assert.equal(u.precision_m, 100);
  assert.ok(Math.abs(u.lat - 41.65012345) < 0.001 && Math.abs(u.lon + 4.72087654) < 0.002);
  assert.equal(riesgoEfectivo('bajo', 'bajo', { caras: 1 }), 'medio');
  assert.equal(riesgoEfectivo('bajo', 'medio', {}), 'medio');
  assert.equal(riesgoEfectivo('alto', 'bajo', {}), 'alto');
});

test('__proto__ es una clave más: cambia el id y no se cuela en la validación', () => {
  const con = JSON.parse('{"a":1,"__proto__":{"x":1}}');
  assert.equal(canonico(con), '{"__proto__":{"x":1},"a":1}');
  assert.notEqual(idRegistro(con), idRegistro({ a: 1 }));
  const ev = leer('schemas/evidencia.schema.json');
  const r = leer('examples/evidencia-carta.json');
  const hostil = JSON.parse(JSON.stringify(r).replace('{"version_nucleo"', '{"__proto__":{"y":1},"version_nucleo"'));
  assert.ok(validar(ev, hostil).some((e) => e.includes('__proto__')), 'additionalProperties:false debe rechazarlo');
});

test('fechas: solo existentes, con segundo intercalar permitido', () => {
  for (const ok of ['2026-12-19T00:00:00Z', '2024-02-29T10:00:00+01:00', '2016-12-31T23:59:60Z']) assert.ok(fechaReal(ok), ok);
  for (const mal of ['2026-02-30T00:00:00Z', '2026-12-19T24:00:00Z', '2026-13-01T00:00:00Z', '2026-12-19', 'ayer', '2026-12-19T00:00:00+25:00']) assert.ok(!fechaReal(mal), mal);
});

test('el validador falla en cerrado con palabras clave no soportadas', () => {
  assert.ok(validar({ oneOf: [{ type: 'string' }] }, 'x')[0].includes('oneOf'));
});

test('validador: minProperties (módulo de contacto)', async () => {
  const { validar } = await import('../js/esquema.js');
  const esq = { type: 'object', minProperties: 1, properties: { a: { type: 'string' } } };
  assert.equal(validar(esq, {}).length, 1);
  assert.equal(validar(esq, { a: 'x' }).length, 0);
});
