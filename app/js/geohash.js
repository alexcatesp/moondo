// Geohash para consultar evidencias por zona: cada evidencia lleva etiquetas ['g', prefijo] de longitud 1 a 6, y el mapa
// pide al relay solo las celdas que cubren lo que se ve (`#g`). Un geohash de 6 caracteres ≈ 1,2 × 0,6 km.
const B32 = '0123456789bcdefghjkmnpqrstuvwxyz';
export const LARGO_MAX = 6;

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

/** Etiquetas Nostr para una posición: todos los prefijos de longitud 1 a 6. */
export const etiquetasG = (lat, lon) => { const g = codificar(lat, lon); return Array.from({ length: g.length }, (_, i) => ['g', g.slice(0, i + 1)]); };

const tamCelda = (largo) => { const bits = 5 * largo, lonB = Math.ceil(bits / 2), latB = Math.floor(bits / 2); return [180 / 2 ** latB, 360 / 2 ** lonB]; };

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
