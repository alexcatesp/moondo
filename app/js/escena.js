// Lógica pura (sin DOM) del análisis en directo de la cámara: cuándo se bloquea el disparador y qué pista
// de tipo da lo que se ve. Se prueba en Node (app/test/escena.test.mjs).

export const UMBRAL_CARA = 0.5;       // confianza mínima para considerar que hay una cara
export const UMBRAL_PERSONA = 0.5;    // idem para una persona de cuerpo entero (COCO)
export const AREA_PERSONA_BLOQUEO = 0.10; // una persona que ocupe más de este % del cuadro bloquea
const VEHICULOS = new Set(['car', 'truck', 'bus', 'motorcycle']);

/**
 * caras:   [{x,y,w,h,score}]  (px del fotograma)
 * objetos: [{categoria,score,x,y,w,h}] (COCO)
 * Devuelve {bloqueo: null|'cara'|'persona', estado: 'feliz'|'alerta'|'mirando', mensaje, avisos[]}.
 */
export function evaluarEscena({ caras = [], objetos = [], ancho = 1, alto = 1 }) {
  const area = ancho * alto;
  const cs = caras.filter((c) => c.score >= UMBRAL_CARA);
  const personas = objetos.filter((o) => o.categoria === 'person' && o.score >= UMBRAL_PERSONA);
  const grandes = personas.filter((o) => (o.w * o.h) / area >= AREA_PERSONA_BLOQUEO);
  const avisos = [];
  if (objetos.some((o) => VEHICULOS.has(o.categoria) && o.score >= 0.4)) avisos.push('Hay un vehículo: tapa la matrícula a mano después.');
  if (cs.length) return { bloqueo: 'cara', estado: 'alerta', mensaje: cs.length === 1 ? 'Veo una cara. Apunta a otro sitio: no se puede hacer la foto.' : `Veo ${cs.length} caras. Apunta a otro sitio: no se puede hacer la foto.`, avisos };
  if (grandes.length) return { bloqueo: 'persona', estado: 'alerta', mensaje: 'Hay una persona muy cerca. Encuádrala fuera para poder hacer la foto.', avisos };
  if (personas.length) avisos.unshift('Se ve gente al fondo: intenta encuadrar sin personas.');
  return { bloqueo: null, estado: avisos.length ? 'mirando' : 'feliz', mensaje: avisos[0] || 'Todo despejado. Cuando quieras, haz la foto.', avisos };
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
