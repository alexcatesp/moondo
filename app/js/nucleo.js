// Núcleo de Moondo en el navegador: JSON canónico, id de registro y firmas BIP-340.
// Debe producir EXACTAMENTE los mismos ids y firmas que tools/nucleo.py (ver app/test/).
import { schnorr, sha256, bytesToHex, hexToBytes } from '../vendor/noble.js';

const AISLADO = /\p{Surrogate}/u; // con la marca u, una pareja bien formada es UN carácter: solo casa el sustituto suelto
const HEX64 = /^[a-f0-9]{64}$/;
const HEX128 = /^[a-f0-9]{128}$/;
const enc = new TextEncoder();

function normalizado(v) {
  if (v === null || typeof v === 'boolean') return v;
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) throw new Error('NaN e infinitos no son JSON válido');
    if (Number.isInteger(v) && !Number.isSafeInteger(v)) throw new Error('entero fuera de ±(2^53-1)');
    return v;
  }
  if (typeof v === 'string') {
    if (AISLADO.test(v)) throw new Error('cadena con sustituto UTF-16 aislado');
    return v;
  }
  if (Array.isArray(v)) return v.map(normalizado);
  if (typeof v === 'object') {
    const o = Object.create(null); // sin prototipo: '__proto__' es una clave más, no un setter
    for (const k of Object.keys(v)) {
      if (v[k] === undefined) continue; // como JSON.stringify: sin clave
      if (AISLADO.test(k)) throw new Error('clave con sustituto UTF-16 aislado');
      Object.defineProperty(o, k, { value: normalizado(v[k]), enumerable: true, writable: true, configurable: true });
    }
    return o;
  }
  throw new Error('tipo no JSON: ' + typeof v);
}

function serializar(v) {
  if (Array.isArray(v)) return '[' + v.map(serializar).join(',') + ']';
  if (v !== null && typeof v === 'object') {
    // El orden por defecto de sort() es por unidades UTF-16, como pide RFC 8785.
    return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + serializar(v[k])).join(',') + '}';
  }
  return JSON.stringify(v); // números como Number::toString de ECMAScript
}

export function canonico(registro) {
  return serializar(normalizado(registro));
}

export function idBytes(registro, excluir = 'firma') {
  const sin = { ...registro };
  delete sin[excluir];
  return sha256(enc.encode(canonico(sin)));
}

export function idRegistro(registro, excluir = 'firma') {
  return bytesToHex(idBytes(registro, excluir));
}

export function firmarRegistro(registro, skHex, excluir = 'firma') {
  return bytesToHex(schnorr.sign(idBytes(registro, excluir), hexToBytes(skHex)));
}

export function firmaValida(registro, claveHex, firmaHex, excluir = 'firma') {
  if (typeof claveHex !== 'string' || typeof firmaHex !== 'string') return false;
  if (!HEX64.test(claveHex) || !HEX128.test(firmaHex)) return false;
  try {
    return schnorr.verify(hexToBytes(firmaHex), idBytes(registro, excluir), hexToBytes(claveHex));
  } catch {
    return false;
  }
}

export function nuevaClave() {
  const sk = schnorr.utils.randomPrivateKey();
  return { sk: bytesToHex(sk), pub: bytesToHex(schnorr.getPublicKey(sk)) };
}

export function publicaDe(skHex) {
  return bytesToHex(schnorr.getPublicKey(hexToBytes(skHex)));
}

export function sha256Hex(bytes) {
  return bytesToHex(sha256(bytes));
}

/** Fecha RFC 3339 con zona horaria; lanza si no lo es. */
export function fecha(texto) {
  if (typeof texto !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/.test(texto)) {
    throw new Error('fecha date-time inválida: ' + texto);
  }
  if (!fechaReal(texto)) throw new Error('fecha date-time inválida: ' + texto);
  return new Date(texto.replace(/T(\d{2}:\d{2}):60/, 'T$1:59'));
}

/** Comprueba que día, hora y zona existen (p. ej. rechaza 2026-02-30 y T24:00). Admite el segundo intercalar :60. */
export function fechaReal(texto) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:Z|([+-])(\d{2}):(\d{2}))$/.exec(texto);
  if (!m) return false;
  const [y, mo, d, h, mi, s] = m.slice(1, 7).map(Number);
  const dias = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  if (mo < 1 || mo > 12 || d < 1 || d > dias || h > 23 || mi > 59 || s > 60) return false;
  return !m[7] || (Number(m[8]) <= 23 && Number(m[9]) <= 59);
}

/** Redondea una posición a una rejilla de 'precisionM' metros (precisión publicada). */
export function redondearUbicacion(lat, lon, precisionM) {
  const pasoLat = precisionM / 111320;
  const pasoLon = precisionM / (111320 * Math.max(Math.cos((lat * Math.PI) / 180), 0.01));
  const r6 = (x) => Math.round(x * 1e6) / 1e6;
  return {
    lat: r6(Math.max(-90, Math.min(90, Math.round(lat / pasoLat) * pasoLat))),
    lon: r6(Math.max(-180, Math.min(180, Math.round(lon / pasoLon) * pasoLon))),
    precision_m: precisionM,
  };
}

const ORDEN = { bajo: 0, medio: 1, alto: 2 };
/** Riesgo efectivo: máx(declarado, base del módulo, 'medio' si hay PII), como tools/privacidad.py. */
export function riesgoEfectivo(declarado, riesgoBase, pii) {
  const c = [declarado, riesgoBase];
  if (pii && (pii.caras || pii.matriculas || pii.texto_personal)) c.push('medio');
  return c.reduce((a, b) => (ORDEN[b] > ORDEN[a] ? b : a));
}
