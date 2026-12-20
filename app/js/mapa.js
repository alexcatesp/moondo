// Mapa deslizable sin librerías (teselas de 256 px en proyección Web Mercator) para explorar las evidencias del mundo.
// Las teselas las sirve el NODO (/tiles/z/x/y.png, con caché): el móvil nunca habla con la fuente. Lo que sí ve tu nodo es
// qué zona miras y tu IP (docs/PRIVACIDAD.md). Atribución obligatoria de OpenStreetMap incluida. Texto remoto: solo textContent.
export const TAM = 256;
export const Z_MIN = 2, Z_MAX = 18;

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const MAX_LAT = 85.0511287798;

/** Píxel global (x, y) de un punto a zoom z (z puede ser fraccionario). */
export function proyectar(lat, lon, z) {
  const n = TAM * 2 ** z, la = clamp(lat, -MAX_LAT, MAX_LAT) * Math.PI / 180;
  return { x: (lon + 180) / 360 * n, y: (1 - Math.log(Math.tan(la) + 1 / Math.cos(la)) / Math.PI) / 2 * n };
}
export function desproyectar(x, y, z) {
  const n = TAM * 2 ** z;
  return { lat: Math.atan(Math.sinh(Math.PI * (1 - 2 * y / n))) * 180 / Math.PI, lon: x / n * 360 - 180 };
}

/** Rectángulo geográfico visible con el centro en `c` {lat, lon}, zoom z y un lienzo de w × h píxeles. */
export function limitesVista(c, z, w, h) {
  const p = proyectar(c.lat, c.lon, z);
  const no = desproyectar(p.x - w / 2, p.y - h / 2, z), se = desproyectar(p.x + w / 2, p.y + h / 2, z);
  return { sur: se.lat, norte: no.lat, oeste: no.lon, este: se.lon };
}

/** Teselas enteras que cubren el lienzo: [{z, x, y, left, top}] con left/top en píxeles del lienzo. x se envuelve en el eje este-oeste. */
export function teselasVisibles(c, z, w, h) {
  const zi = Math.round(z), esc = 2 ** (z - zi); // las teselas se piden al zoom entero y se escalan
  const p = proyectar(c.lat, c.lon, zi);
  const n = 2 ** zi, out = [];
  const ox = p.x - w / 2 / esc, oy = p.y - h / 2 / esc;
  for (let ty = Math.floor(oy / TAM); ty <= Math.floor((oy + h / esc) / TAM); ty++) {
    if (ty < 0 || ty >= n) continue;
    for (let tx = Math.floor(ox / TAM); tx <= Math.floor((ox + w / esc) / TAM); tx++) {
      out.push({ z: zi, tx, x: ((tx % n) + n) % n, y: ty, left: (tx * TAM - ox) * esc, top: (ty * TAM - oy) * esc, tam: TAM * esc });
    }
  }
  return out;
}

/** Agrupa puntos {lat, lon, …} en celdas de `px` píxeles a zoom z. Devuelve [{lat, lon, items}] (centroide). */
/** Estado de compleción de un grupo de marcadores: el más urgente manda (caducado > pendiente > completo). Cada item lleva `estado`: 'cad' | 'pend' | 'ok'. */
export function peorEstado(items) {
  for (const e of ['cad', 'pend']) if (items.some((i) => i.estado === e)) return e;
  return items.some((i) => i.estado === 'ok') ? 'ok' : 'pend';
}

/** Sector común de un grupo de marcadores (el relleno del pin); si hay varios, 'mixto'. Cada item lleva `sector`. */
export function sectorComun(items) {
  const s = new Set(items.map((i) => i.sector).filter(Boolean));
  return s.size === 1 ? [...s][0] : 'mixto';
}

/** Metros que mide un píxel a la latitud y el zoom dados (teselas de 256 px). */
export const metrosPorPixel = (lat, z) => (156543.03392 * Math.cos((lat * Math.PI) / 180)) / 2 ** z;

export function agrupar(puntos, z, px = 44) {
  const celdas = new Map();
  for (const it of puntos) {
    const p = proyectar(it.lat, it.lon, z);
    const k = Math.floor(p.x / px) + ',' + Math.floor(p.y / px);
    (celdas.get(k) || celdas.set(k, []).get(k)).push(it);
  }
  return [...celdas.values()].map((items) => ({ lat: items.reduce((s, i) => s + i.lat, 0) / items.length, lon: items.reduce((s, i) => s + i.lon, 0) / items.length, items }));
}

/** Zoom que deja a la vista el rectángulo `b` en un lienzo w × h. */
export function zoomPara(b, w, h) {
  for (let z = Z_MAX; z >= Z_MIN; z--) {
    const a = proyectar(b.norte, b.oeste, z), d = proyectar(b.sur, b.este, z);
    if (d.x - a.x <= w * 0.85 && d.y - a.y <= h * 0.85) return z;
  }
  return Z_MIN;
}

// ------------------------------------------------------------------ componente
const el = (tag, attrs = {}, ...hijos) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) { if (k === 'class') e.className = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else e.setAttribute(k, v); }
  e.append(...hijos);
  return e;
};

/**
 * Monta el mapa dentro de `cont`. `urlTesela(z, x, y)` da la URL en el nodo; `alCambiar(vista)` se llama (con retraso) al terminar
 * de mover o hacer zoom con {centro, z, limites}; `alElegir(items)` al tocar un marcador o un grupo.
 */
export function crearMapa(cont, { urlTesela, alCambiar = () => {}, alElegir = () => {}, centro = { lat: 40.4, lon: -3.7 }, z = 5, f = fetch }) {
  const lienzo = el('div', { class: 'mapa-lienzo' }), capaPins = el('div', { class: 'mapa-pins' });
  const ctl = el('div', { class: 'mapa-ctl' },
    el('button', { type: 'button', 'aria-label': 'Acercar', class: 'secundario redondo', onclick: () => zoom(1) }, '+'),
    el('button', { type: 'button', 'aria-label': 'Alejar', class: 'secundario redondo', onclick: () => zoom(-1) }, '−'));
  const attr = el('a', { class: 'mapa-attr', href: 'https://www.openstreetmap.org/copyright', target: '_blank', rel: 'noopener noreferrer' }, '© OpenStreetMap');
  cont.append(lienzo, capaPins, ctl, attr);
  let c = { ...centro }, zoomAct = z, puntos = [], w = 1, h = 1, tm = null, yo = null;
  const imgs = new Map(), blobs = new Map(), fallidas = new Map(); // clave z/x/y -> <img>; url -> objectURL; url -> cuándo falló (no se repide durante 1 min)
  const dedo = new Map();

  function tam() { const r = cont.getBoundingClientRect(); w = Math.max(1, r.width); h = Math.max(1, r.height); }
  async function cargar(img, t) {
    const url = urlTesela(t.z, t.x, t.y);
    try {
      if (!blobs.has(url)) {
        if (Date.now() - (fallidas.get(url) ?? -Infinity) < 60000) return; // sin teselas (nodo sin fuente o sin red): no se insiste a cada movimiento
        const r = await f(url, { credentials: 'omit', referrerPolicy: 'no-referrer' });
        if (!r.ok || !/^image\/png/.test(r.headers.get('Content-Type') || '')) { if (fallidas.size > 2000) fallidas.clear(); fallidas.set(url, Date.now()); return; }
        if (blobs.size > 400) { URL.revokeObjectURL(blobs.get(blobs.keys().next().value)); blobs.delete(blobs.keys().next().value); }
        blobs.set(url, URL.createObjectURL(await r.blob()));
      }
      img.src = blobs.get(url);
    } catch { fallidas.set(url, Date.now()); /* sin tesela: queda el fondo */ }
  }
  function pintar() {
    tam();
    const vistas = new Set();
    for (const t of teselasVisibles(c, zoomAct, w, h)) {
      const k = `${t.z}/${t.tx}/${t.y}`; // tx sin envolver: a zoom bajo el mundo se repite
      vistas.add(k);
      let img = imgs.get(k);
      if (!img) { img = el('img', { class: 'mapa-tesela', alt: '', draggable: 'false' }); imgs.set(k, img); lienzo.append(img); cargar(img, t); }
      Object.assign(img.style, { left: t.left + 'px', top: t.top + 'px', width: t.tam + 'px', height: t.tam + 'px' });
    }
    for (const [k, img] of imgs) if (!vistas.has(k)) { img.remove(); imgs.delete(k); }
    pins();
  }
  function pins() {
    capaPins.replaceChildren();
    const p0 = proyectar(c.lat, c.lon, zoomAct);
    if (yo) { // tu posición: punto azul que parpadea y círculo con la incertidumbre del GPS
      const p = proyectar(yo.lat, yo.lon, zoomAct), x = p.x - p0.x + w / 2, y = p.y - p0.y + h / 2;
      const radio = Math.max(0, (yo.precision || 0) / metrosPorPixel(yo.lat, zoomAct));
      if (x > -radio - 30 && y > -radio - 30 && x < w + radio + 30 && y < h + radio + 30) {
        const r = el('div', { class: 'yo-radio', 'aria-hidden': 'true' }), d = el('div', { class: 'yo-punto', role: 'img', 'aria-label': `Tu posición (precisión ${Math.round(yo.precision || 0)} m)` });
        for (const [e, t] of [[r, 2 * radio], [d, 0]]) { e.style.left = x + 'px'; e.style.top = y + 'px'; if (t) { e.style.width = t + 'px'; e.style.height = t + 'px'; } }
        capaPins.append(r, d);
      }
    }
    for (const g of agrupar(puntos, zoomAct)) {
      const p = proyectar(g.lat, g.lon, zoomAct);
      const x = p.x - p0.x + w / 2, y = p.y - p0.y + h / 2;
      if (x < -30 || y < -30 || x > w + 30 || y > h + 30) continue;
      const n = g.items.length;
      const est = peorEstado(g.items), txtEst = { cad: 'datos caducados', pend: 'falta confianza', ok: 'completo' }[est];
      const b = el('button', { type: 'button', class: 'pin e-' + est + ' s-' + sectorComun(g.items) + (n > 1 ? ' grupo' : ''), 'aria-label': (n > 1 ? `${n} evidencias aquí` : 'Una evidencia') + ` (${txtEst})`, onclick: () => alElegir(g.items) }, n > 1 ? String(n) : '●');
      b.style.left = x + 'px'; b.style.top = y + 'px';
      capaPins.append(b);
    }
  }
  function avisar() { clearTimeout(tm); tm = setTimeout(() => alCambiar({ centro: { ...c }, z: zoomAct, limites: limitesVista(c, zoomAct, w, h) }), 350); }
  function mover(dx, dy) { const p = proyectar(c.lat, c.lon, zoomAct); c = desproyectar(p.x - dx, p.y - dy, zoomAct); c.lat = clamp(c.lat, -MAX_LAT, MAX_LAT); c.lon = ((c.lon + 540) % 360) - 180; pintar(); avisar(); }
  function zoom(d, px = w / 2, py = h / 2) {
    const nz = clamp(Math.round(zoomAct) + d, Z_MIN, Z_MAX);
    if (nz === zoomAct) return;
    // mantener bajo el dedo el punto en (px, py)
    const p = proyectar(c.lat, c.lon, zoomAct), bajo = desproyectar(p.x + px - w / 2, p.y + py - h / 2, zoomAct);
    const q = proyectar(bajo.lat, bajo.lon, nz);
    zoomAct = nz; c = desproyectar(q.x - (px - w / 2), q.y - (py - h / 2), nz); pintar(); avisar();
  }

  // Gestos: un dedo arrastra; dos dedos hacen zoom (se compara la distancia con la del momento de apoyar el segundo dedo: cada vez que se
  // duplica o se reduce a la mitad, un nivel; el punto entre los dedos se queda donde está); doble toque acerca un nivel.
  let base = 0, ultimoToque = 0;
  const distancia = () => { const [a, b2] = [...dedo.values()]; return Math.hypot(a.x - b2.x, a.y - b2.y); };
  cont.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button, a')) return;
    cont.setPointerCapture(e.pointerId);
    dedo.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (dedo.size === 2) base = Math.max(1, distancia());
    else if (dedo.size === 1) {
      const t = Date.now();
      if (t - ultimoToque < 300) { const r = cont.getBoundingClientRect(); zoom(1, e.clientX - r.left, e.clientY - r.top); ultimoToque = 0; } else ultimoToque = t;
    }
  });
  cont.addEventListener('pointermove', (e) => {
    const a = dedo.get(e.pointerId);
    if (!a) return;
    if (dedo.size === 2) {
      dedo.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const razon = distancia() / base;
      if (razon >= 1.6 || razon <= 0.62) {
        const [n1, n2] = [...dedo.values()], r = cont.getBoundingClientRect();
        zoom(razon > 1 ? 1 : -1, (n1.x + n2.x) / 2 - r.left, (n1.y + n2.y) / 2 - r.top);
        base = Math.max(1, distancia());
      }
      return;
    }
    if (dedo.size === 1) { mover(e.clientX - a.x, e.clientY - a.y); dedo.set(e.pointerId, { x: e.clientX, y: e.clientY }); }
  });
  for (const ev of ['pointerup', 'pointercancel']) cont.addEventListener(ev, (e) => { dedo.delete(e.pointerId); if (dedo.size === 1) { const [k, v] = [...dedo.entries()][0]; dedo.set(k, v); } });
  cont.addEventListener('wheel', (e) => { e.preventDefault(); const r = cont.getBoundingClientRect(); zoom(e.deltaY < 0 ? 1 : -1, e.clientX - r.left, e.clientY - r.top); }, { passive: false });
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => { pintar(); avisar(); }) : null;
  ro?.observe(cont);
  pintar();

  return {
    centrar(lat, lon, nz = zoomAct) { c = { lat, lon }; zoomAct = clamp(nz, Z_MIN, Z_MAX); pintar(); avisar(); },
    marcar(lista) { puntos = lista; pins(); },
    ponerYo(p) { yo = p; pins(); },
    vista: () => (tam(), { centro: { ...c }, z: zoomAct, limites: limitesVista(c, zoomAct, w, h) }),
    redibujar: () => { pintar(); avisar(); },
    destruir() { ro?.disconnect(); for (const u of blobs.values()) URL.revokeObjectURL(u); cont.replaceChildren(); },
  };
}
