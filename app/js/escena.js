// Lógica pura (sin DOM) del análisis en directo de la cámara: qué avisar (las caras se difuminan, no se bloquea) y qué pista
// de tipo da lo que se ve. Se prueba en Node (app/test/escena.test.mjs).

export const UMBRAL_CARA = 0.3;       // confianza mínima de una cara en la vista previa (igual que el detector de la foto final)
export const RETENCION_CARA_MS = 600; // una cara perdida un instante se sigue difuminando este tiempo (evita parpadeos)
export const UMBRAL_PERSONA = 0.5;    // idem para una persona de cuerpo entero (COCO)
const VEHICULOS = new Set(['car', 'truck', 'bus', 'motorcycle']);

/**
 * caras:   [{x,y,w,h,score}]  (px del fotograma)
 * objetos: [{categoria,score,x,y,w,h}] (COCO)
 * Nunca bloquea: las caras se difuminan en directo y se tapan al hacer la foto (bloqueo queda siempre null).
 * Devuelve {bloqueo: null, estado: 'feliz'|'mirando', mensaje, avisos[]}.
 */
export function evaluarEscena({ caras = [], objetos = [] }) {
  const cs = caras.filter((c) => c.score >= UMBRAL_CARA);
  const personas = objetos.filter((o) => o.categoria === 'person' && o.score >= UMBRAL_PERSONA);
  const avisos = [];
  if (objetos.some((o) => VEHICULOS.has(o.categoria) && o.score >= 0.4)) avisos.push('Hay un vehículo: tapa la matrícula a mano después.');
  if (cs.length) return { bloqueo: null, estado: 'mirando', mensaje: cs.length === 1 ? 'Veo una cara: la difumino y saldrá tapada en la foto.' : `Veo ${cs.length} caras: las difumino y saldrán tapadas en la foto.`, avisos };
  if (personas.length) avisos.unshift('Se ve gente al fondo: intenta encuadrar sin personas.');
  return { bloqueo: null, estado: avisos.length ? 'mirando' : 'feliz', mensaje: avisos[0] || 'Todo despejado. Cuando quieras, haz la foto.', avisos };
}

/**
 * Suaviza las caras entre análisis: una detección nueva sustituye a la pista que solape (IoU > 0,15) y una cara
 * no vista se conserva `RETENCION_CARA_MS`. Pura. pistas: [{x,y,w,h,score,visto}], nuevas: [{x,y,w,h,score}].
 */
export function suavizarCaras(pistas, nuevas, ahora) {
  const iou = (a, b) => {
    const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
    if (w <= 0 || h <= 0) return 0;
    return (w * h) / (a.w * a.h + b.w * b.h - w * h);
  };
  const resto = pistas.filter((p) => ahora - p.visto <= RETENCION_CARA_MS);
  const salida = [];
  for (const n of nuevas.filter((c) => c.score >= UMBRAL_CARA)) {
    const k = resto.findIndex((p) => iou(p, n) > 0.15);
    if (k >= 0) resto.splice(k, 1);
    salida.push({ ...n, visto: ahora });
  }
  return [...salida, ...resto];
}

// Pistas de tipo a partir de las clases de ImageNet (EfficientNet-Lite0). Son solo eso: pistas.
// «minimos»: confianza mínima por clase. Una carta impresa suele salir como «menu», pero un documento con mucho
// texto también sale como «web site» (lo medimos con una carta de prueba: web site 0,66, menu 0,14).
const PISTAS = [
  { modulo: 'carta.restaurante', minimos: { 'menu': 0.10, 'restaurant': 0.2, 'web site': 0.3, 'book jacket': 0.2, 'comic book': 0.2 }, motivo: 'Parece una carta o un documento con precios' },
  { modulo: 'urbano.desperfecto', minimos: { 'manhole cover': 0.15, 'stone wall': 0.15, 'park bench': 0.15, 'pole': 0.15, 'street sign': 0.15, 'traffic light': 0.15, 'chainlink fence': 0.15, 'picket fence': 0.15, 'fountain': 0.15, 'flagpole': 0.15 }, motivo: 'Parece mobiliario o suelo de la calle' },
];

/** clases: [{categoria, score}] -> {modulo, motivo, clase, score} | null (la mejor pista por encima de su mínimo). */
export function pistaDeClases(clases = []) {
  let mejor = null;
  for (const p of PISTAS) {
    for (const c of clases) {
      const minimo = p.minimos[c.categoria];
      if (minimo !== undefined && c.score >= minimo && (!mejor || c.score > mejor.score)) mejor = { modulo: p.modulo, motivo: `${p.motivo} («${c.categoria}», ${Math.round(c.score * 100)} %)`, clase: c.categoria, score: c.score };
    }
  }
  return mejor;
}
