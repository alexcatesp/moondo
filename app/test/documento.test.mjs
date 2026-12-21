import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tipoDeDocumento, escalaPagina, MAX_BYTES, LADO_DIGITAL } from '../js/documento.js';

const blob = (bytes) => new Blob([Uint8Array.from(bytes)]);
const texto = (s, resto = []) => blob([...Buffer.from(s, 'latin1'), ...resto]);

test('reconoce un PDF por su cabecera, no por el nombre', async () => {
  assert.equal(await tipoDeDocumento(texto('%PDF-1.7\n')), 'pdf');
  assert.equal(await tipoDeDocumento(new File([texto('%PDF-1.4')], 'ticket.png')), 'pdf');
});

test('reconoce PNG, JPEG, WebP y GIF como imagen', async () => {
  assert.equal(await tipoDeDocumento(blob([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), 'imagen');
  assert.equal(await tipoDeDocumento(blob([0xff, 0xd8, 0xff, 0xe0, 0, 0x10])), 'imagen');
  assert.equal(await tipoDeDocumento(texto('RIFF', [0, 0, 0, 0, ...Buffer.from('WEBP')])), 'imagen');
  assert.equal(await tipoDeDocumento(texto('GIF89a')), 'imagen');
});

test('rechaza lo que no es un ticket: otros formatos, vacío o enorme', async () => {
  assert.equal(await tipoDeDocumento(texto('PK\x03\x04 un zip')), null);
  assert.equal(await tipoDeDocumento(texto('<html>')), null);
  assert.equal(await tipoDeDocumento(texto('RIFF', [0, 0, 0, 0, ...Buffer.from('WAVE')])), null); // RIFF pero no WebP
  assert.equal(await tipoDeDocumento(new Blob([])), 'vacio');
  assert.equal(await tipoDeDocumento(null), 'vacio');
  assert.equal(await tipoDeDocumento({ size: MAX_BYTES + 1 }), 'grande');
});

test('la escala de página llega al lado deseado sin pasar de 4×', () => {
  assert.equal(escalaPagina(595, 842), LADO_DIGITAL / 842); // A4 en puntos
  assert.equal(escalaPagina(226, 800), 4);                  // ticket de 80 mm: se tope en 4×
  assert.equal(escalaPagina(5000, 6000), 1);                // páginas ya enormes no se reducen por debajo de 1
});
