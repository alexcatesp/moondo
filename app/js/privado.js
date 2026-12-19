// Modo privado: la imagen se cifra EN EL MÓVIL (AES-256-GCM) y el texto cifrado se reparte en N trozos con un código
// Reed-Solomon (cualesquiera K bastan para recomponerlo). Cada trozo va a un nodo DISTINTO: ningún nodo tiene ni la clave
// ni la imagen completa, ni siquiera el texto cifrado completo. La clave y la lista de trozos viajan solo en el
// fragmento (#) del enlace, que el navegador nunca envía a ningún servidor. Ver docs/PRIVACIDAD.md.
//
// Qué NO da: no oculta que alguien subió algo ni cuándo (los nodos ven la subida y la IP), y quien tenga el enlace
// puede verla y reenviarla. Con K nodos en connivencia se junta el texto cifrado, pero sin la clave no sirve de nada.
import { sha256Hex } from './nucleo.js';

export const N_DEFECTO = 7;
export const K_DEFECTO = 4;
export const MAX_BYTES = 6 * 1024 * 1024;
const AAD = new TextEncoder().encode('moondo-privado-v1');
const MIMES = ['image/webp', 'image/jpeg', 'image/png', 'image/avif'];

// ---------------------------------------------------------------- GF(256), polinomio 0x11d
const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 0x100) x ^= 0x11d; }
for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
const mul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);
const inv = (a) => { if (!a) throw new Error('división por cero'); return EXP[255 - LOG[a]]; };

export const gfMul = mul, gfInv = inv; // para el reparto de la clave entre custodios (sellado.js)

/** Reparte `datos` en n trozos; con cualesquiera k se recompone. El trozo i evalúa el polinomio en x = i + 1. */
export function dividir(datos, k, n) {
  if (!(k >= 2 && n >= k && n <= 32)) throw new Error('k y n no válidos');
  const grupos = Math.ceil(datos.length / k);
  const trozos = Array.from({ length: n }, () => new Uint8Array(grupos));
  const pot = Array.from({ length: n }, (_, i) => { const p = [1]; for (let t = 1; t < k; t++) p.push(mul(p[t - 1], i + 1)); return p; });
  for (let g = 0; g < grupos; g++) {
    for (let i = 0; i < n; i++) {
      let v = 0;
      for (let t = 0; t < k; t++) { const c = datos[g * k + t]; if (c) v ^= mul(c, pot[i][t]); } // lo que pasa de la longitud es 0
      trozos[i][g] = v;
    }
  }
  return trozos;
}

/** Recompone con k trozos {i, datos}. `longitud` es la del original (se recorta el relleno). */
export function unir(trozos, k, longitud) {
  const t = [...new Map(trozos.map((x) => [x.i, x])).values()].slice(0, k);
  if (t.length < k) throw new Error(`hacen falta ${k} trozos y hay ${t.length}`);
  const grupos = t[0].datos.length;
  if (t.some((x) => x.datos.length !== grupos)) throw new Error('trozos de distinto tamaño');
  // matriz de Vandermonde k×k invertida por Gauss-Jordan
  const m = t.map((x) => { const fila = [1]; for (let c = 1; c < k; c++) fila.push(mul(fila[c - 1], x.i + 1)); return [...fila, ...Array.from({ length: k }, (_, c) => (c === 0 ? 0 : 0))]; });
  for (let r = 0; r < k; r++) for (let c = 0; c < k; c++) m[r][k + c] = r === c ? 1 : 0;
  for (let col = 0; col < k; col++) {
    let p = col; while (p < k && !m[p][col]) p++;
    if (p === k) throw new Error('trozos repetidos o inválidos');
    [m[col], m[p]] = [m[p], m[col]];
    const iv = inv(m[col][col]);
    m[col] = m[col].map((v) => mul(v, iv));
    for (let r = 0; r < k; r++) if (r !== col && m[r][col]) { const f = m[r][col]; m[r] = m[r].map((v, c) => v ^ mul(f, m[col][c])); }
  }
  const out = new Uint8Array(grupos * k);
  for (let g = 0; g < grupos; g++) {
    for (let c = 0; c < k; c++) {
      let v = 0;
      for (let r = 0; r < k; r++) v ^= mul(m[c][k + r], t[r].datos[g]);
      out[g * k + c] = v;
    }
  }
  if (longitud > out.length) throw new Error('longitud incoherente');
  return out.slice(0, longitud);
}

// ---------------------------------------------------------------- cifrado
const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
const deHex = (s) => Uint8Array.from(s.match(/../g).map((x) => parseInt(x, 16)));
const aleatorio = (n) => crypto.getRandomValues(new Uint8Array(n));

/** Cifra y reparte. Devuelve {meta, trozos: Uint8Array[]}; `meta` (con la clave) va solo en el enlace. */
export async function sellar(bytes, mime, { k = K_DEFECTO, n = N_DEFECTO } = {}) {
  if (!MIMES.includes(mime)) throw new Error('tipo de imagen no admitido');
  if (bytes.length > MAX_BYTES) throw new Error('imagen demasiado grande');
  const clave = aleatorio(32), nonce = aleatorio(12);
  const kk = await crypto.subtle.importKey('raw', clave, 'AES-GCM', false, ['encrypt']);
  const cifrado = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce, additionalData: AAD }, kk, bytes));
  const trozos = dividir(cifrado, k, n);
  return { meta: { v: 1, k, n, len: cifrado.length, mime, nonce: hex(nonce), clave: hex(clave) }, trozos };
}

/** Descifra con k trozos {i, datos}. Falla si falta la clave, algún trozo está manipulado o no hay suficientes. */
export async function abrir(meta, trozos) {
  const cifrado = unir(trozos, meta.k, meta.len);
  const kk = await crypto.subtle.importKey('raw', deHex(meta.clave), 'AES-GCM', false, ['decrypt']);
  try {
    return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: deHex(meta.nonce), additionalData: AAD }, kk, cifrado));
  } catch {
    throw new Error('no se pudo descifrar: enlace incorrecto o trozos manipulados');
  }
}

// ---------------------------------------------------------------- enlace
const b64 = (s) => btoa(String.fromCharCode(...new TextEncoder().encode(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const deB64 = (s) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)));
const urlOk = (u) => typeof u === 'string' && u.length <= 200 && /^https?:\/\/[^\s/?#]+(:\d+)?(\/[A-Za-z0-9._~-]*)*$/.test(u);

/** meta + [{i, hash, url}] -> «#privado=…» (el fragmento no se envía a ningún servidor). */
export function crearEnlace(meta, ubicaciones) {
  return '#privado=' + b64(JSON.stringify({ ...meta, t: ubicaciones.map(({ i, hash, url }) => ({ i, h: hash, u: url })) }));
}

/** Lee y valida un enlace (viene de fuera: nada se da por bueno). Devuelve {meta, trozos:[{i,hash,url}]}. */
export function leerEnlace(texto) {
  const m = /#?privado=([A-Za-z0-9_-]+)$/.exec(String(texto).trim());
  if (!m || m[1].length > 8000) throw new Error('enlace privado no válido');
  let d;
  try { d = JSON.parse(deB64(m[1])); } catch { throw new Error('enlace privado ilegible'); }
  const ok = d && d.v === 1 && Number.isInteger(d.k) && Number.isInteger(d.n) && d.k >= 2 && d.n >= d.k && d.n <= 32
    && Number.isInteger(d.len) && d.len > 0 && d.len <= MAX_BYTES + 64 && MIMES.includes(d.mime)
    && /^[a-f0-9]{24}$/.test(d.nonce) && /^[a-f0-9]{64}$/.test(d.clave) && Array.isArray(d.t) && d.t.length >= d.k && d.t.length <= d.n;
  if (!ok) throw new Error('enlace privado con datos no válidos');
  const vistos = new Set();
  const trozos = d.t.map((x) => {
    if (!x || !Number.isInteger(x.i) || x.i < 0 || x.i >= d.n || vistos.has(x.i) || !/^[a-f0-9]{64}$/.test(x.h) || !urlOk(x.u)) throw new Error('trozo del enlace no válido');
    vistos.add(x.i);
    return { i: x.i, hash: x.h, url: x.u.replace(/\/$/, '') };
  });
  const { v, k, n, len, mime, nonce, clave } = d;
  return { meta: { v, k, n, len, mime, nonce, clave }, trozos };
}

/** Pide los trozos (de uno en uno hasta tener k válidos), comprueba cada hash y descifra. `pedir(url)` -> Uint8Array|null. */
export async function recuperar(enlace, pedir) {
  const { meta, trozos } = enlace;
  const buenos = [];
  const res = await Promise.allSettled(trozos.map(async (t) => {
    const datos = await pedir(`${t.url}/${t.hash}`);
    if (!datos || sha256Hex(datos) !== t.hash) throw new Error('trozo ausente o manipulado');
    return { i: t.i, datos };
  }));
  for (const r of res) if (r.status === 'fulfilled') buenos.push(r.value);
  if (buenos.length < meta.k) throw new Error(`solo he podido recuperar ${buenos.length} de los ${meta.k} trozos necesarios (¿algún nodo caído?)`);
  return abrir(meta, buenos);
}
