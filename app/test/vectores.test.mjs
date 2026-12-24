// Vectores compartidos (vectores/nucleo.v1.json) desde JavaScript. La misma lista la comprueba Python en tools/test_vectores.py.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { canonico, idRegistro, firmaValida, sha256Hex, publicaDe } from '../js/nucleo.js';
import { schnorr, bytesToHex, hexToBytes } from '../vendor/noble.js';

const V = JSON.parse(readFileSync(new URL('../../vectores/nucleo.v1.json', import.meta.url), 'utf8'));
const utf8 = new TextEncoder();
const doble = (hex) => new DataView(hexToBytes(hex).buffer).getFloat64(0);

test('canónico: texto, bytes UTF-8 y SHA-256', () => {
  for (const v of V.canonico) {
    const c = canonico(JSON.parse(v.json));
    assert.equal(c, v.canonico, v.nombre);
    assert.equal(bytesToHex(utf8.encode(c)), v.utf8_hex, v.nombre);
    assert.equal(sha256Hex(utf8.encode(c)), v.sha256, v.nombre);
    assert.equal(canonico(JSON.parse(c)), c, v.nombre);
  }
});

test('números: desde el texto y desde los bits del double', () => {
  for (const v of V.numeros) {
    assert.equal(canonico(JSON.parse(v.json)), v.canonico, v.json);
    assert.equal(canonico(doble(v.ieee754_hex)), v.canonico, v.json);
  }
});

test('inválidos: fallan al leer o al canonizar (salvo claves duplicadas, que JSON.parse no puede ver)', () => {
  for (const v of V.invalidos) {
    if (v.motivo === 'clave_duplicada') assert.doesNotThrow(() => JSON.parse(v.json), 'si JSON.parse empezara a detectarlas, hay que quitar esta excepción y la nota de vectores/README.md');
    else assert.throws(() => canonico(JSON.parse(v.json)), v.nombre);
  }
});

test('BIP-340: vectores publicados', () => {
  for (const v of V.bip340) {
    assert.equal(publicaDe(v.clave_secreta), v.clave_publica);
    assert.equal(bytesToHex(schnorr.sign(hexToBytes(v.mensaje), hexToBytes(v.clave_secreta), hexToBytes(v.aux))), v.firma);
    assert.ok(schnorr.verify(hexToBytes(v.firma), hexToBytes(v.mensaje), hexToBytes(v.clave_publica)));
  }
});

test('registros: canónico, id y firma', () => {
  for (const v of V.registros) {
    const r = JSON.parse(v.json);
    assert.equal(canonico(r), v.canonico, v.nombre);
    assert.equal(idRegistro(r, v.excluir), v.id, v.nombre);
    assert.equal(idRegistro(JSON.parse(v.json_firmado), v.excluir), v.id, v.nombre);
    for (const f of v.firmas) assert.equal(bytesToHex(schnorr.sign(hexToBytes(v.id), hexToBytes(v.clave_secreta), hexToBytes(f.aux))), f.firma, v.nombre);
  }
});

test('firmas válidas e inválidas', () => {
  for (const v of V.firmas) assert.equal(firmaValida(JSON.parse(v.json), v.clave_publica, v.firma), v.valida, v.nombre);
});
