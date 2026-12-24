// Anonimización en el móvil: reduce, detecta caras, tapa regiones y exporta sin metadatos.
// Todo ocurre en el navegador: el original no se sube nunca.

import { buscarCaras } from './escena.js';

const LADO_MAX = 1280;
const PRIMER_PLANO = 0.04; // cara con más de este % del área => se rechaza la foto
export const DETECTOR_VERSION = 'mediapipe-blaze-face-short-range-1.5.0+recortes+manual';
export const DETECTOR_MANUAL = 'manual';

let mpPromesa = null;
/** Módulo de MediaPipe y fileset WASM, una sola carga compartida por la anonimización y la cámara en directo. */
export function mediapipe() {
  mpPromesa ||= (async () => {
    const mod = await import('../vendor/mediapipe/vision_bundle.mjs');
    const base = new URL('../vendor/mediapipe/', import.meta.url).href;
    return { ...mod, base, fileset: await mod.FilesetResolver.forVisionTasks(base + 'wasm') };
  })().catch((e) => { mpPromesa = null; throw e; });
  return mpPromesa;
}

let detectorPromesa = null;

function cargarDetector() {
  // Una sola carga aunque haya varias fotos seguidas; si falla, se podrá reintentar.
  detectorPromesa ||= (async () => {
    const { FaceDetector, base, fileset } = await mediapipe();
    return FaceDetector.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: base + 'blaze_face_short_range.tflite', delegate: 'CPU' },
      runningMode: 'IMAGE',
      minDetectionConfidence: 0.3,
    });
  })().catch((e) => { detectorPromesa = null; throw e; });
  return detectorPromesa;
}

/** Carga el archivo, reduce y re-codifica (esto elimina EXIF y GPS). */
export async function cargarImagen(archivo, ladoMax = LADO_MAX) {
  const bmp = await createImageBitmap(archivo, { imageOrientation: 'from-image' });
  const k = Math.min(1, ladoMax / Math.max(bmp.width, bmp.height));
  const base = document.createElement('canvas');
  base.width = Math.round(bmp.width * k);
  base.height = Math.round(bmp.height * k);
  base.getContext('2d').drawImage(bmp, 0, 0, base.width, base.height);
  bmp.close?.();
  return base;
}

/** Devuelve regiones de caras [{x,y,w,h,tipo:'cara'}] en píxeles del canvas, si hay primer plano y si dio tiempo a mirar todos los recortes. */
export async function detectarCaras(base) {
  const det = await cargarDetector();
  const zona = document.createElement('canvas');
  const mirar = async ({ x, y, w, h }) => {
    let img = base;
    if (w !== base.width || h !== base.height) {
      await new Promise((ok) => setTimeout(ok, 0)); // deja respirar a la interfaz entre recortes
      zona.width = w; zona.height = h;
      zona.getContext('2d').drawImage(base, x, y, w, h, 0, 0, w, h);
      img = zona;
    }
    return det.detect(img).detections.map((d) => ({ x: d.boundingBox.originX, y: d.boundingBox.originY, w: d.boundingBox.width, h: d.boundingBox.height, score: d.categories[0]?.score ?? 0 }));
  };
  const { cajas, completo } = await buscarCaras(mirar, base.width, base.height);
  const regiones = [];
  let primerPlano = false;
  for (const b of cajas) {
    const m = 0.25; // margen para cubrir frente y barbilla
    const x = Math.max(0, b.x - b.w * m);
    const y = Math.max(0, b.y - b.h * m);
    const w = Math.min(base.width - x, b.w * (1 + 2 * m));
    const h = Math.min(base.height - y, b.h * (1 + 2 * m));
    regiones.push({ x, y, w, h, tipo: 'cara', auto: true });
    if ((b.w * b.h) / (base.width * base.height) > PRIMER_PLANO) primerPlano = true;
  }
  return { regiones, primerPlano, completo };
}

/** Aplica las regiones sobre una copia: caras con mosaico grueso, matrículas y textos con recuadro opaco. */
export function renderizar(base, regiones) {
  const out = document.createElement('canvas');
  out.width = base.width;
  out.height = base.height;
  const ctx = out.getContext('2d');
  ctx.drawImage(base, 0, 0);
  for (const r of regiones) {
    const x = Math.round(r.x), y = Math.round(r.y), w = Math.max(1, Math.round(r.w)), h = Math.max(1, Math.round(r.h));
    if (r.tipo === 'cara') {
      // Mosaico de como mucho 6 celdas de ancho: no es reversible.
      const celda = Math.max(8, Math.ceil(Math.max(w, h) / 6));
      const mini = document.createElement('canvas');
      mini.width = Math.max(1, Math.ceil(w / celda));
      mini.height = Math.max(1, Math.ceil(h / celda));
      mini.getContext('2d').drawImage(base, x, y, w, h, 0, 0, mini.width, mini.height);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(mini, 0, 0, mini.width, mini.height, x, y, mini.width * celda, mini.height * celda);
      ctx.imageSmoothingEnabled = true;
    } else {
      ctx.fillStyle = '#111';
      ctx.fillRect(x, y, w, h);
    }
  }
  return out;
}

export function resumenPii(regiones) {
  return {
    caras: regiones.filter((r) => r.tipo === 'cara').length,
    matriculas: regiones.filter((r) => r.tipo === 'matricula').length,
    texto_personal: regiones.some((r) => r.tipo === 'texto'),
  };
}

export function exportar(canvas) {
  return new Promise((resolve, reject) => {
    const intentar = (mime, calidad, siguiente) =>
      canvas.toBlob((b) => {
        if (b && b.type === mime) resolve(b);
        else if (siguiente) siguiente();
        else reject(new Error('no se pudo codificar la imagen'));
      }, mime, calidad);
    intentar('image/webp', 0.78, () => intentar('image/jpeg', 0.8));
  });
}
