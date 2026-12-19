// Cámara en directo con análisis en el dispositivo (MediaPipe): caras y personas (se difuminan en directo; no bloquean),
// vehículos (aviso) y una pista de tipo (clasificador ImageNet). Nada sale del móvil.
import { mediapipe } from './imagen.js';
import { evaluarEscena, pistaDeClases } from './escena.js';

const INTERVALO_MS = 90;     // ~11 análisis por segundo
const CADA_OBJETOS = 3;      // el detector de objetos va cada 3 análisis
const CADA_CLASES = 10;      // el clasificador, cada 10
const LIMPIOS_PARA_LIBERAR = 4; // análisis seguidos sin nada antes de desbloquear (evita parpadeos)

let modelos = null;
async function cargarModelos() {
  modelos ||= (async () => {
    const { FaceDetector, ObjectDetector, ImageClassifier, base, fileset } = await mediapipe();
    const opts = (modelo) => ({ baseOptions: { modelAssetPath: base + modelo, delegate: 'CPU' }, runningMode: 'VIDEO' });
    const [caras, objetos, clases] = await Promise.all([
      FaceDetector.createFromOptions(fileset, { ...opts('blaze_face_short_range.tflite'), minDetectionConfidence: 0.4 }),
      ObjectDetector.createFromOptions(fileset, { ...opts('efficientdet_lite0.tflite'), maxResults: 8, scoreThreshold: 0.4 }),
      ImageClassifier.createFromOptions(fileset, { ...opts('efficientnet_lite0.tflite'), maxResults: 5 }),
    ]);
    return { caras, objetos, clases };
  })().catch((e) => { modelos = null; throw e; });
  return modelos;
}

export const camaraDisponible = () => !!navigator.mediaDevices?.getUserMedia;

/**
 * Abre la cámara trasera sobre `video`, analiza en bucle y llama a `alCambiar(estado)` en cada análisis con
 * {bloqueo, estado, mensaje, avisos, pista, caras, objetos, ancho, alto}. Devuelve {foto(), detener()}.
 */
export async function abrirCamara(video, alCambiar) {
  const flujo = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
  video.srcObject = flujo;
  video.muted = true;
  video.playsInline = true;
  await video.play();

  let vivo = true;
  let m = null;
  let n = 0, limpios = 0, bloqueoActual = null;
  let objetos = [], pista = null, ultimaTs = 0;

  const bucle = async () => {
    while (vivo) {
      await new Promise((r) => setTimeout(r, INTERVALO_MS));
      if (!vivo || video.readyState < 2 || !video.videoWidth) continue;
      if (!m) { try { m = await cargarModelos(); } catch (e) { alCambiar({ error: e.message }); return; } if (!vivo) return; }
      const ts = Math.max(performance.now(), ultimaTs + 1);
      ultimaTs = ts;
      try {
        const caras = m.caras.detectForVideo(video, ts).detections.map((d) => ({ x: d.boundingBox.originX, y: d.boundingBox.originY, w: d.boundingBox.width, h: d.boundingBox.height, score: d.categories[0]?.score ?? 0 }));
        if (n % CADA_OBJETOS === 0) {
          objetos = m.objetos.detectForVideo(video, ts + 0.1).detections.map((d) => ({ categoria: d.categories[0]?.categoryName, score: d.categories[0]?.score ?? 0, x: d.boundingBox.originX, y: d.boundingBox.originY, w: d.boundingBox.width, h: d.boundingBox.height }));
        }
        if (n % CADA_CLASES === 0) {
          const r = m.clases.classifyForVideo(video, ts + 0.2).classifications[0]?.categories || [];
          pista = pistaDeClases(r.map((c) => ({ categoria: c.categoryName, score: c.score })));
        }
        n++;
        const ev = evaluarEscena({ caras, objetos, ancho: video.videoWidth, alto: video.videoHeight });
        // Histéresis: bloquea al instante, pero solo libera tras varios análisis limpios seguidos.
        if (ev.bloqueo) { limpios = 0; bloqueoActual = ev; } else if (bloqueoActual && ++limpios < LIMPIOS_PARA_LIBERAR) Object.assign(ev, { bloqueo: bloqueoActual.bloqueo, estado: 'alerta', mensaje: bloqueoActual.mensaje }); else bloqueoActual = null;
        alCambiar({ ...ev, pista, caras: caras.filter((c) => c.score >= 0.5), objetos, ancho: video.videoWidth, alto: video.videoHeight });
      } catch (e) {
        alCambiar({ error: e.message });
        return;
      }
    }
  };
  bucle();

  return {
    /** Fotograma actual como File JPEG (sin metadatos: sale de un canvas). */
    foto() {
      const k = Math.min(1, 1920 / Math.max(video.videoWidth, video.videoHeight));
      const c = document.createElement('canvas');
      c.width = Math.round(video.videoWidth * k);
      c.height = Math.round(video.videoHeight * k);
      c.getContext('2d').drawImage(video, 0, 0, c.width, c.height);
      return new Promise((ok, ko) => c.toBlob((b) => (b ? ok(new File([b], 'camara.jpg', { type: 'image/jpeg' })) : ko(new Error('no se pudo capturar'))), 'image/jpeg', 0.92));
    },
    detener() {
      vivo = false;
      flujo.getTracks().forEach((t) => t.stop());
      video.srcObject = null;
    },
  };
}
