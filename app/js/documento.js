// Documentos digitales (un ticket en PDF o una captura de pantalla) -> imagen para el mismo flujo de anonimizado y lectura.
// Solo se usa en los módulos que declaran `captura.admite_digital` (hoy, el ticket). Todo ocurre en el móvil: el archivo no sale de él.
// El resultado se marca como `metodo_obtencion.origen = 'digital'`: no se pudo comprobar con la cámara en directo.

export const MAX_BYTES = 15 * 1024 * 1024; // un ticket pesa unos KB; más que esto no es un ticket
export const LADO_DIGITAL = 3200;         // un ticket es largo y estrecho: con 1280 px de alto las letras quedarían ilegibles para el OCR

const ascii = (bytes, desde, hasta) => String.fromCharCode(...bytes.slice(desde, hasta));

/** Qué es el archivo, mirando su cabecera y no su nombre: 'pdf' | 'imagen' | 'grande' | 'vacio' | null (no admitido). Pura. */
export async function tipoDeDocumento(archivo) {
  if (!archivo || !(archivo.size > 0)) return 'vacio';
  if (archivo.size > MAX_BYTES) return 'grande';
  const b = new Uint8Array(await archivo.slice(0, 12).arrayBuffer());
  if (ascii(b, 0, 5) === '%PDF-') return 'pdf';
  if (b[0] === 0x89 && ascii(b, 1, 4) === 'PNG') return 'imagen';
  if (b[0] === 0xff && b[1] === 0xd8) return 'imagen';                   // JPEG
  if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 12) === 'WEBP') return 'imagen';
  if (ascii(b, 0, 4) === 'GIF8') return 'imagen';
  return null;
}

/** Tamaño al que pintar una página: el lado mayor llega a `LADO_DIGITAL` como mucho, sin ampliar más de 4× (≈ 288 ppp). Pura. */
export function escalaPagina(ancho, alto, lado = LADO_DIGITAL) {
  const k = lado / Math.max(ancho, alto);
  return Math.max(1, Math.min(4, k));
}

let pdfjs = null;
async function cargarPdfjs() {
  pdfjs ||= (async () => {
    const m = await import('../vendor/pdfjs/pdf.min.mjs');
    m.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;
    return m;
  })().catch((e) => { pdfjs = null; throw e; });
  return pdfjs;
}

/** Pinta la PRIMERA página de un PDF y devuelve un PNG. {blob, paginas}: si hay más de una, se avisa y solo se lee la primera. */
export async function pdfAImagen(archivo) {
  const { getDocument } = await cargarPdfjs();
  const datos = new Uint8Array(await archivo.arrayBuffer());
  // Sin scripts, sin evaluación de código, sin descargas externas: solo pintar.
  const tarea = getDocument({ data: datos, isEvalSupported: false, enableScripting: false, disableAutoFetch: true, disableStream: true });
  let doc;
  try { doc = await tarea.promise; } catch (e) {
    if (e?.name === 'PasswordException') throw new Error('el PDF está protegido con contraseña');
    throw new Error('no se pudo abrir el PDF');
  }
  try {
    const pagina = await doc.getPage(1);
    const v1 = pagina.getViewport({ scale: 1 });
    const viewport = pagina.getViewport({ scale: escalaPagina(v1.width, v1.height) });
    const lienzo = document.createElement('canvas');
    lienzo.width = Math.ceil(viewport.width);
    lienzo.height = Math.ceil(viewport.height);
    const ctx = lienzo.getContext('2d');
    ctx.fillStyle = '#fff'; // los PDF suelen ser transparentes: sin fondo blanco el OCR ve negro sobre negro
    ctx.fillRect(0, 0, lienzo.width, lienzo.height);
    await pagina.render({ canvasContext: ctx, canvas: lienzo, viewport }).promise;
    const blob = await new Promise((ok, ko) => lienzo.toBlob((b) => (b ? ok(b) : ko(new Error('no se pudo pintar el PDF'))), 'image/png'));
    return { blob, paginas: doc.numPages };
  } finally {
    doc.destroy?.();
  }
}
