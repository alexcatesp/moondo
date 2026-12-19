// Geohash para consultar evidencias por zona: cada evidencia lleva etiquetas ['g', prefijo] de longitud 1 a 6, y el mapa
// pide al relay solo las celdas que cubren lo que se ve (`#g`). Un geohash de 6 caracteres ≈ 1,2 × 0,6 km.
const B32 = '0123456789bcdefghjkmnpqrstuvwxyz';
export const LARGO_MAX = 6; // largo máximo de las celdas con que el mapa consulta una zona
export const LARGO_LUGAR = 8; // celdas de ≈ 40 × 20 m: identifican un lugar (docs/LUGARES.md)

export function codificar(lat, lon, largo = LARGO_MAX) {
  let [s, n, o, e] = [-90, 90, -180, 180];
  let par = true, bit = 0, ch = 0, out = '';
  while (out.length < largo) {
    if (par) { const m = (o + e) / 2; if (lon >= m) { ch = ch * 2 + 1; o = m; } else { ch *= 2; e = m; } }
    else { const m = (s + n) / 2; if (lat >= m) { ch = ch * 2 + 1; s = m; } else { ch *= 2; n = m; } }
    par = !par;
    if (++bit === 5) { out += B32[ch]; bit = 0; ch = 0; }
  }
  return out;
}

/** Etiquetas Nostr para una posición: todos los prefijos de longitud 1 a 8 (hasta 6 para zonas del mapa, 7 y 8 para lugares). */
export const etiquetasG = (lat, lon) => { const g = codificar(lat, lon, LARGO_LUGAR); return Array.from({ length: g.length }, (_, i) => ['g', g.slice(0, i + 1)]); };

const tamCelda = (largo) => { const bits = 5 * largo, lonB = Math.ceil(bits / 2), latB = Math.floor(bits / 2); return [180 / 2 ** latB, 360 / 2 ** lonB]; };

/** Centro y tamaño (en grados) de una celda de geohash. */
export function decodificar(gh) {
  let [s, n, o, e] = [-90, 90, -180, 180];
  let par = true;
  for (const c of gh) {
    const v = B32.indexOf(c);
    if (v < 0) throw new Error('geohash inválido');
    for (let b = 4; b >= 0; b--) {
      const bit = (v >> b) & 1;
      if (par) { const m = (o + e) / 2; if (bit) o = m; else e = m; }
      else { const m = (s + n) / 2; if (bit) s = m; else n = m; }
      par = !par;
    }
  }
  return { lat: (s + n) / 2, lon: (o + e) / 2, dlat: n - s, dlon: e - o };
}

/** La celda y sus 8 vecinas (sin repetir; en los polos hay menos). La longitud da la vuelta al cruzar el antimeridiano. */
export function vecinas(gh) {
  const { lat, lon, dlat, dlon } = decodificar(gh);
  const out = new Set();
  for (const a of [-1, 0, 1]) {
    const la = lat + a * dlat;
    if (la > 90 || la < -90) continue;
    for (const b of [-1, 0, 1]) {
      let lo = lon + b * dlon;
      if (lo > 180) lo -= 360; else if (lo < -180) lo += 360;
      out.add(codificar(Math.min(89.9999999, la), Math.min(179.9999999, lo), gh.length));
    }
  }
  return [...out];
}

/** Celdas (≤ `max`) que cubren el rectángulo {sur, oeste, norte, este}, con el mayor largo posible (≤ 6). */
export function celdasQueCubren(b, max = 12) {
  const sur = Math.max(-90, Math.min(90, b.sur)), norte = Math.max(-90, Math.min(90, b.norte));
  const oeste = Math.max(-180, Math.min(180, b.oeste)), este = Math.max(-180, Math.min(180, b.este));
  for (let largo = LARGO_MAX; largo >= 1; largo--) {
    const [dh, dw] = tamCelda(largo);
    const celdas = new Set();
    const eps = 1e-9;
    for (let lat = Math.floor((sur + 90) / dh) * dh - 90; lat <= norte + eps; lat += dh) {
      for (let lon = Math.floor((oeste + 180) / dw) * dw - 180; lon <= este + eps; lon += dw) {
        celdas.add(codificar(Math.min(89.999999, lat + dh / 2), Math.min(179.999999, lon + dw / 2), largo));
        if (celdas.size > max) break;
      }
      if (celdas.size > max) break;
    }
    if (celdas.size <= max || largo === 1) return { largo, celdas: [...celdas].slice(0, 32) };
  }
}

/** Prefijo común más largo de una lista de geohashes ('' si no comparten ninguno): la zona mínima que los contiene. */
export function prefijoComun(celdas) {
  if (!celdas.length) return '';
  let p = celdas[0];
  for (const c of celdas) while (!c.startsWith(p)) p = p.slice(0, -1);
  return p;
}
