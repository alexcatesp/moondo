// Imágenes SIEMPRE selladas: la foto anonimizada se cifra en el móvil, el texto cifrado se trocea entre nodos
// (privado.js) y la CLAVE se reparte entre custodios con umbral (Shamir sobre GF(256)); cada parte de la clave viaja
// cifrada (ECIES sobre secp256k1) para UN custodio y va dentro del propio registro público. Nadie ve la foto salvo que
// un umbral de custodios colabore (orden judicial o auditoría), y cada acceso deja un registro público firmado
// (schemas/acceso.schema.json). Ver docs/PRIVACIDAD.md.
import { schnorr, sha256, bytesToHex, hexToBytes } from '../vendor/noble.js';
import { sellar, abrir, gfMul, gfInv } from './privado.js';

const enc = new TextEncoder();
const aleatorio = (n) => crypto.getRandomValues(new Uint8Array(n));
const concat = (...a) => { const o = new Uint8Array(a.reduce((s, x) => s + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };

// ---------------------------------------------------------------- secp256k1 (solo ECDH con una clave EFÍMERA de un solo uso)
const P = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEFFFFFC2Fn;
const N = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141n;
const mod = (a) => ((a % P) + P) % P;
function inv(a) { let [r0, r1, s0, s1] = [P, mod(a), 0n, 1n]; while (r1) { const q = r0 / r1; [r0, r1] = [r1, r0 - q * r1]; [s0, s1] = [s1, s0 - q * s1]; } return mod(s0); }
function pot(b, e) { let r = 1n; b = mod(b); while (e) { if (e & 1n) r = mod(r * b); b = mod(b * b); e >>= 1n; } return r; }
function suma(p, q) {
  if (!p) return q; if (!q) return p;
  if (p[0] === q[0] && mod(p[1] + q[1]) === 0n) return null;
  const l = p[0] === q[0] ? mod(3n * p[0] * p[0] * inv(2n * p[1])) : mod((q[1] - p[1]) * inv(q[0] - p[0]));
  const x = mod(l * l - p[0] - q[0]);
  return [x, mod(l * (p[0] - x) - p[1])];
}
function mulPunto(p, k) { let r = null; while (k) { if (k & 1n) r = suma(r, p); p = suma(p, p); k >>= 1n; } return r; }
function liftX(x) {
  const y2 = mod(x * x * x + 7n), y = pot(y2, (P + 1n) / 4n);
  if (x >= P || mod(y * y) !== y2) throw new Error('clave pública no válida');
  return [x, y % 2n === 0n ? y : P - y];
}
const aNum = (b) => BigInt('0x' + bytesToHex(b));
const a32 = (n) => hexToBytes(n.toString(16).padStart(64, '0'));

/** x de (sk · punto con esa x). Da lo mismo con cualquiera de los dos signos: la clave compartida no depende de la paridad. */
export function ecdhX(skHex, pubXHex) {
  const k = aNum(hexToBytes(skHex)) % N;
  if (!k) throw new Error('clave secreta no válida');
  const s = mulPunto(liftX(aNum(hexToBytes(pubXHex))), k);
  if (!s) throw new Error('punto en el infinito');
  return a32(s[0]);
}

// ---------------------------------------------------------------- Shamir sobre GF(256)
/** Reparte `secreto` en n partes {x, y}; con k cualesquiera se recompone y con menos no se sabe nada. */
export function repartirSecreto(secreto, k, n) {
  if (!(k >= 2 && n >= k && n <= 255)) throw new Error('k y n no válidos');
  const partes = Array.from({ length: n }, (_, i) => ({ x: i + 1, y: new Uint8Array(secreto.length) }));
  for (let b = 0; b < secreto.length; b++) {
    const c = [secreto[b], ...aleatorio(k - 1)];
    for (const p of partes) { let v = 0, xp = 1; for (let t = 0; t < k; t++) { v ^= gfMul(c[t], xp); xp = gfMul(xp, p.x); } p.y[b] = v; }
  }
  return partes;
}

export function recomponerSecreto(partes, k) {
  const u = [...new Map(partes.map((p) => [p.x, p])).values()].slice(0, k);
  if (u.length < k) throw new Error(`hacen falta ${k} partes distintas y hay ${u.length}`);
  const out = new Uint8Array(u[0].y.length);
  for (let b = 0; b < out.length; b++) {
    let v = 0;
    for (let j = 0; j < k; j++) {
      let l = 1;
      for (let m = 0; m < k; m++) if (m !== j) l = gfMul(l, gfMul(u[m].x, gfInv(u[m].x ^ u[j].x)));
      v ^= gfMul(u[j].y[b], l);
    }
    out[b] = v;
  }
  return out;
}

// ---------------------------------------------------------------- sobres (ECIES para un custodio)
const AAD = (custodio) => enc.encode('moondo-sobre-v1:' + custodio);
const claveSobre = (xs, efimera, custodio) => sha256(concat(enc.encode('moondo/sobre/v1'), xs, hexToBytes(efimera), hexToBytes(custodio)));

export async function cerrarSobre(parte, custodio) {
  const e = bytesToHex(schnorr.utils.randomPrivateKey());
  const efimera = bytesToHex(schnorr.getPublicKey(hexToBytes(e)));
  const kk = await crypto.subtle.importKey('raw', claveSobre(ecdhX(e, custodio), efimera, custodio), 'AES-GCM', false, ['encrypt']);
  const nonce = aleatorio(12);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce, additionalData: AAD(custodio) }, kk, concat(Uint8Array.of(parte.x), parte.y)));
  return { custodio, efimera, nonce: bytesToHex(nonce), ct: bytesToHex(ct) };
}

/** Lo que hace UN custodio con su clave secreta (la herramienta de los custodios, tools/custodio.py, hace lo mismo en Python). */
export async function abrirSobre(sobre, skCustodioHex) {
  const kk = await crypto.subtle.importKey('raw', claveSobre(ecdhX(skCustodioHex, sobre.efimera), sobre.efimera, sobre.custodio), 'AES-GCM', false, ['decrypt']);
  const pt = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: hexToBytes(sobre.nonce), additionalData: AAD(sobre.custodio) }, kk, hexToBytes(sobre.ct)));
  return { x: pt[0], y: pt.slice(1) };
}

// ---------------------------------------------------------------- imagen sellada
/**
 * Cifra y trocea la imagen y reparte su clave entre los custodios. Devuelve {sellada, trozos}: `sellada` es el
 * descriptor público (sin clave) que va en el registro; `trozos` son los bytes a subir, uno por nodo, y quien
 * llama rellena `sellada.trozos` con {i, hash, url} según dónde los haya subido.
 */
export async function sellarImagen(bytes, mime, custodios, umbral, { k, n } = {}) {
  if (custodios.length < umbral || umbral < 2) throw new Error('custodios insuficientes para el umbral');
  const { meta, trozos } = await sellar(bytes, mime, { k, n });
  const partes = repartirSecreto(hexToBytes(meta.clave), umbral, custodios.length);
  const sobres = [];
  for (let i = 0; i < custodios.length; i++) sobres.push(await cerrarSobre(partes[i], custodios[i]));
  return { sellada: { v: 1, k: meta.k, n: meta.n, len: meta.len, nonce: meta.nonce, umbral, trozos: [], sobres }, trozos };
}

/** Con ≥ umbral partes (de custodios) y ≥ k trozos {i, datos} recompone la imagen. */
export async function abrirImagen(sellada, mime, partes, trozos) {
  const clave = bytesToHex(recomponerSecreto(partes, sellada.umbral));
  return abrir({ v: 1, k: sellada.k, n: sellada.n, len: sellada.len, mime, nonce: sellada.nonce, clave }, trozos);
}
