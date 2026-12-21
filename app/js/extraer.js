// Extracción de platos y precios de la foto de una carta. SIEMPRE rellena el formulario para que
// la persona revise: nunca publica nada por sí sola.
//   1) Modelo de visión de Ollama (si el servidor de desarrollo lo ofrece en /ollama): mejor lectura.
//   2) OCR Tesseract en el propio móvil (vendorizado): sin servidor, la imagen no sale del dispositivo.

const MAX_ITEMS = 200;

// ------------------------------------------------------------ análisis del texto (puro, probado en Node)
// Un precio: con decimales (hasta 3 dígitos enteros) o entero de 1-2 dígitos. Un entero de 3 dígitos
// (teléfonos, años, direcciones) nunca cuenta como precio, salvo "480€" cuando la carta usa decimales en
// el resto: el OCR suele perder la coma ("4,80 €" -> "480€") y se interpreta como 4,80.
function regexes(conComaPerdida) {
  const token = String.raw`(?:\d{1,3}\s?[.,]\s?\d{1,2}${conComaPerdida ? String.raw`|\d{3}\s*€` : ''}|\d{1,2})\s*(?:€|eur(?:os?)?)?`;
  return {
    fin: new RegExp(String.raw`((?:[\s/|·-]+${token})+)\s*$`, 'iu'),
    solo: new RegExp(String.raw`^\s*(?:€\s*)?${token}(?:[\s/|·-]+${token})*\s*$`, 'iu'),
  };
}

function numeros(cola) {
  return [...cola.matchAll(/(\d{1,3})\s?[.,]\s?(\d{1,2})|(\d{3})\s*€|(\d{1,2})(?!\d)/g)]
    .map((m) => (m[4] != null ? Number(m[4]) : m[3] != null ? Number(m[3]) / 100 : Number(m[1] + '.' + m[2])));
}
const precioValido = (p) => Number.isFinite(p) && p > 0 && p <= 500;
const titulo = (s) => s.toLowerCase().replace(/^./u, (c) => c.toUpperCase());

/** Texto de OCR (o de un modelo) -> {moneda, items:[{nombre, categoria?, precio}], descartadas}. */
export function parsearCarta(texto) {
  const moneda = /€|\beur(?:os?)?\b/i.test(texto) || !/[$£]/.test(texto) ? 'EUR' : /£/.test(texto) ? 'GBP' : 'USD';
  const { fin: PRECIO_FIN, solo: SOLO_PRECIO } = regexes(/\d\s?[.,]\s?\d{2}\b/.test(texto));
  const lineas = texto.split(/\r?\n/)
    .map((l) => l.replace(/[.·…_]{2,}|\.\s\.\s\./g, ' ').replace(/€\s*(\d)/g, '$1 €').replace(/[\t|]+/g, ' ').replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  const items = [];
  let categoria;
  let descartadas = 0;
  let nombrePendiente = null;
  const anadir = (nombre, precios) => {
    nombre = nombre.replace(/^\s*\d+\s*[.)-]\s+/, '').replace(/[\s:;,\-–—./|]+$/u, '').replace(/^[\s\-–—.*•]+/u, '').trim();
    if (!/\p{L}{2}/u.test(nombre) || nombre.length > 100) { descartadas++; return; }
    precios.filter(precioValido).forEach((p, i) => {
      if (items.length >= MAX_ITEMS) return;
      const it = { nombre: i ? `${nombre} (precio ${i + 1})` : nombre, precio: Math.round(p * 100) / 100 };
      if (categoria) it.categoria = categoria;
      items.push(it);
    });
  };
  for (const l of lineas) {
    if (SOLO_PRECIO.test(l)) {
      if (nombrePendiente) { anadir(nombrePendiente, numeros(l)); nombrePendiente = null; } else descartadas++;
      continue;
    }
    const m = PRECIO_FIN.exec(l);
    if (m && l.slice(0, m.index).trim()) {
      nombrePendiente = null;
      anadir(l.slice(0, m.index), numeros(m[1]));
      continue;
    }
    // Sin precio: ¿título de sección o nombre cuyo precio viene en la línea siguiente?
    const letras = l.replace(/[^\p{L}]/gu, '');
    const mayus = letras.length >= 3 && letras === letras.toUpperCase();
    if (mayus && l.length <= 40) { categoria = titulo(l.replace(/[:\s]+$/, '')); nombrePendiente = null; }
    else if (/:$/.test(l) && l.length <= 40) { categoria = titulo(l.replace(/:$/, '')); nombrePendiente = null; }
    else { nombrePendiente = l.length <= 100 ? l : null; if (!nombrePendiente) descartadas++; }
  }
  return { moneda, items, descartadas };
}

// ------------------------------------------------------------ tickets (restaurante.ticket)
// Líneas de un ticket que llevan un número pero no son un producto: mesa, fecha, teléfono, impuestos, forma de pago…
const NO_ES_PRODUCTO = /^(mesa|cubiertos?|comensales|camarero|atendido|cajero|caja|fecha|hora|tel|tlf|telefono|cp|c\.p|cif|nif|n[ºo°.]\s|num|factura|ticket|simplificada|sub\s*-?total|base|iva|i\.v\.a|igic|cuota|entregad|efectivo|cambio|tarjeta|visa|mastercard|pagad|devol|descuent|dto|redondeo)/;
const ES_TOTAL = /^(total|importe|a pagar|neto)/;
const ES_SERVICIO = /^(servicio|propina|tasa de servicio)/;

/** Texto de OCR (o de un modelo) de UN ticket -> {moneda, items:[{nombre, cantidad?, precio}], total, servicio, descartadas}.
 * `precio` es el de la línea (la última cifra: «2 x 1,30  2,60» -> 2,60); `total` es el de la línea «TOTAL» (si no sale, la suma). */
export function parsearTicket(texto) {
  const moneda = /€|\beur(?:os?)?\b/i.test(texto) || !/[$£]/.test(texto) ? 'EUR' : /£/.test(texto) ? 'GBP' : 'USD';
  const { fin: PRECIO_FIN } = regexes(/\d\s?[.,]\s?\d{2}\b/.test(texto));
  const items = [];
  let total = null, servicio = null, descartadas = 0;
  for (const l of texto.split(/\r?\n/).map((x) => x.replace(/[.·…_]{2,}/g, ' ').replace(/€\s*(\d)/g, '$1 €').replace(/[\t|]+/g, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean)) {
    const m = PRECIO_FIN.exec(l);
    const nombreCrudo = m ? l.slice(0, m.index).trim() : '';
    if (!m || !nombreCrudo) { descartadas++; continue; }
    const importe = numeros(m[1]).at(-1);
    if (!precioValido(importe) && !(importe === 0)) { descartadas++; continue; }
    const clave = sinTildes(nombreCrudo);
    if (ES_TOTAL.test(clave) && !/\b(iva|base|cuota)\b/.test(clave)) { total = Math.round(importe * 100) / 100; continue; }
    if (ES_SERVICIO.test(clave)) { servicio = Math.round(importe * 100) / 100; continue; }
    if (NO_ES_PRODUCTO.test(clave) || !precioValido(importe)) { descartadas++; continue; }
    let nombre = nombreCrudo, cantidad;
    const q = /^(\d{1,2})\s*[xX×]?\s+(?=\p{L})/u.exec(nombre);
    if (q && Number(q[1]) >= 1) { cantidad = Number(q[1]); nombre = nombre.slice(q[0].length); }
    nombre = nombre.replace(/[\s:;,\-–—./|]+$/u, '').replace(/^[\s\-–—.*•]+/u, '').trim();
    if (!/\p{L}{2}/u.test(nombre) || nombre.length > 100 || items.length >= MAX_ITEMS) { descartadas++; continue; }
    items.push({ nombre, ...(cantidad ? { cantidad } : {}), precio: Math.round(importe * 100) / 100 });
  }
  const suma = Math.round(items.reduce((t, i) => t + i.precio, 0) * 100) / 100;
  return { moneda, items, total: total ?? suma, totalLeido: total != null, servicio, descartadas };
}

/** Limpia lo que devuelva cualquier motor para que cumpla el módulo; lo dudoso se descarta. */
export function sanearExtraccion(crudo) {
  const r = { moneda: /^[A-Z]{3}$/.test(crudo?.moneda) ? crudo.moneda : 'EUR', items: [] };
  for (const it of Array.isArray(crudo?.items) ? crudo.items : []) {
    const nombre = typeof it?.nombre === 'string' ? it.nombre.trim().slice(0, 100) : '';
    const precio = typeof it?.precio === 'number' ? it.precio : Number(String(it?.precio ?? '').replace(',', '.'));
    if (!nombre || !precioValido(precio) || r.items.length >= MAX_ITEMS) continue;
    const o = { nombre, precio: Math.round(precio * 100) / 100 };
    if (typeof it.categoria === 'string' && it.categoria.trim()) {
      const c = it.categoria.trim().slice(0, 60);
      o.categoria = c === c.toUpperCase() ? titulo(c) : c;
    }
    if (typeof it.descripcion === 'string' && it.descripcion.trim()) o.descripcion = it.descripcion.trim().replace(/\s+/g, ' ').slice(0, 300);
    r.items.push(o);
  }
  return r;
}

// ------------------------------------------------------------ OCR en el móvil
const ocrPromesas = new Map(); // combinación de idiomas -> trabajador
function cargarOcr(progreso, idiomas = ['spa']) {
  const lang = idiomas.join('+');
  if (!ocrPromesas.has(lang)) ocrPromesas.set(lang, (async () => {
    if (!window.Tesseract) {
      await new Promise((ok, ko) => {
        const s = document.createElement('script');
        s.src = new URL('../vendor/tesseract/tesseract.min.js', import.meta.url).href;
        s.onload = ok;
        s.onerror = () => ko(new Error('no se pudo cargar el OCR'));
        document.head.append(s);
      });
    }
    const base = new URL('../vendor/tesseract/', import.meta.url).href;
    return window.Tesseract.createWorker(lang, 1, {
      workerPath: base + 'worker.min.js', corePath: base, langPath: base, gzip: true, workerBlobURL: false,
      logger: (m) => progreso?.(m),
    });
  })().catch((e) => { ocrPromesas.delete(lang); throw e; }));
  return ocrPromesas.get(lang);
}

function paraOcr(canvas, digital = false) {
  // Una foto (≤1280 px) se amplía hasta 1800 (como mucho 1,5×). Un documento digital (un ticket en PDF o captura) llega pequeño y nítido:
  // se amplía hasta 3× para que el OCR no pierda las cifras, y uno grande (un ticket largo, hasta 3200 px) se lee tal cual.
  const mayor = Math.max(canvas.width, canvas.height);
  const k = Math.min(digital ? 3 : 1.5, Math.min(3200, Math.max(1800, mayor)) / mayor);
  const c = document.createElement('canvas');
  c.width = Math.round(canvas.width * k);
  c.height = Math.round(canvas.height * k);
  const ctx = c.getContext('2d');
  ctx.filter = 'grayscale(1) contrast(1.35)';
  ctx.drawImage(canvas, 0, 0, c.width, c.height);
  return c;
}

/** `analizar` convierte el texto en datos: `parsearCarta` (por defecto) o `parsearTicket`. */
export async function extraerConOcr(canvas, progreso, analizar = parsearCarta, { digital = false } = {}) {
  const w = await cargarOcr(progreso);
  await w.setParameters({ preserve_interword_spaces: '1' });
  const { data } = await w.recognize(paraOcr(canvas, digital));
  return { ...analizar(data.text), texto: data.text, motor: 'OCR en el móvil (Tesseract)' };
}

// ------------------------------------------------------------ modelo de visión (Ollama, opcional)
const ESQUEMA = {
  type: 'object',
  properties: {
    moneda: { type: 'string' },
    items: { type: 'array', items: { type: 'object', properties: { nombre: { type: 'string' }, categoria: { type: 'string' }, descripcion: { type: 'string' }, precio: { type: 'number' } }, required: ['nombre', 'precio'] } },
  },
  required: ['moneda', 'items'],
};
const PROMPT = 'Esta imagen es la carta o lista de precios de un establecimiento. Transcribe cada producto con su precio. ' +
  'Copia los nombres tal como están escritos, sin traducir ni inventar nada. El precio es un número con punto decimal (3.5). ' +
  'Si un producto no tiene un precio visible, omítelo. "categoria" es el título de la sección donde aparece (p. ej. "Bocadillos"), si lo hay. ' +
  '"descripcion" son los ingredientes o la descripción que la carta escribe bajo o junto al nombre del producto (cópialos tal cual; déjala vacía si no hay). ' +
  '"moneda" es el código ISO de 3 letras (EUR para €).';

async function conTiempo(url, opciones, ms) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try { return await fetch(url, { ...opciones, signal: ctl.signal, credentials: 'omit', referrerPolicy: 'no-referrer' }); } finally { clearTimeout(t); }
}

/** ¿Hay un modelo de visión disponible? Devuelve {url, modelo} o null. */
export async function detectarVision(cfg = {}) {
  const url = (cfg.url || `${location.origin}/ollama`).replace(/\/$/, '');
  try {
    const r = await conTiempo(`${url}/api/tags`, {}, 2500);
    if (!r.ok) return null;
    const modelos = (await r.json()).models || [];
    const m = cfg.modelo ? modelos.find((x) => x.name === cfg.modelo) : modelos.find((x) => (x.capabilities || []).includes('vision'));
    return m ? { url, modelo: m.name } : null;
  } catch { return null; }
}

export async function extraerConVision({ url, modelo }, canvas) {
  const b64 = canvas.toDataURL('image/jpeg', 0.9).split(',')[1];
  const r = await conTiempo(`${url}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: modelo, stream: false, think: false, format: ESQUEMA, options: { temperature: 0 },
      messages: [{ role: 'user', content: PROMPT, images: [b64] }] }),
  }, 180000);
  if (!r.ok) throw new Error('el modelo respondió ' + r.status);
  const cuerpo = await r.json();
  const crudo = JSON.parse(cuerpo.message?.content || '{}');
  return { ...sanearExtraccion(crudo), motor: `modelo de visión (${modelo})` };
}

// ------------------------------------------------------------ horario (cartel de la puerta)
const DIAS = ['lun', 'mar', 'mie', 'jue', 'vie', 'sab', 'dom'];
const ALIAS_DIA = { lunes: 'lun', martes: 'mar', miercoles: 'mie', miércoles: 'mie', jueves: 'jue', viernes: 'vie', sabado: 'sab', sábado: 'sab', domingo: 'dom', mon: 'lun', tue: 'mar', wed: 'mie', thu: 'jue', fri: 'vie', sat: 'sab', sun: 'dom', mi: 'mie', mie: 'mie', sa: 'sab', do: 'dom', lu: 'lun', ma: 'mar', ju: 'jue', vi: 'vie' };
const dia = (d) => { const k = String(d ?? '').trim().toLowerCase().replace(/\.$/, ''); return DIAS.includes(k) ? k : ALIAS_DIA[k] ?? null; };
const hora = (h) => { const m = /^(\d{1,2})[:.hH](\d{2})$/.exec(String(h ?? '').trim()) || /^(\d{1,2})$/.exec(String(h ?? '').trim()); if (!m) return null; const hh = Number(m[1]), mm = Number(m[2] ?? 0); return hh <= 23 && mm <= 59 ? `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}` : null; };
/** Limpia lo que devuelva un motor para que cumpla el módulo `horario`: días y horas válidos, sin repetidos; lo dudoso se descarta. */
export function sanearHorario(crudo) {
  const franjas = [];
  for (const f of Array.isArray(crudo?.franjas) ? crudo.franjas : []) {
    const d = dia(f?.dia), h2 = f?.hasta_dia ? dia(f.hasta_dia) : null, desde = hora(f?.desde), hasta = hora(f?.hasta);
    if (!d || !desde || !hasta || desde === hasta || franjas.length >= 28) continue;
    const o = { dia: d, desde, hasta };
    if (h2 && h2 !== d) o.hasta_dia = h2;
    if (!franjas.some((x) => x.dia === o.dia && x.hasta_dia === o.hasta_dia && x.desde === desde && x.hasta === hasta)) franjas.push(o);
  }
  franjas.sort((a, b) => DIAS.indexOf(a.dia) - DIAS.indexOf(b.dia) || a.desde.localeCompare(b.desde));
  const r = { franjas };
  if (typeof crudo?.nota === 'string' && crudo.nota.trim()) r.nota = crudo.nota.trim().replace(/\s+/g, ' ').slice(0, 200);
  return r;
}
// OCR + reglas, todo en el móvil: la foto no sale del dispositivo. El resultado se REVISA siempre en el formulario.
const sinTildes = (t) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
// Días en español, inglés, francés, portugués, catalán, gallego y euskera (el OCR carga los de tu zona; las reglas los entienden todos).
const DIAS_IDIOMAS = {
  lun: 'lunes lun lundi luns segunda dilluns dl astelehena monday mon',
  mar: 'martes mar mardi terca dimarts dt astearte asteartea tuesday tue tues',
  mie: 'miercoles mie mercredi mer quarta mercores dimecres dc asteazkena wednesday wed',
  jue: 'jueves jue jeudi jeu quinta xoves dijous dj osteguna ostegun thursday thu thur thurs',
  vie: 'viernes vie vendredi ven sexta venres divendres dv ostirala friday fri',
  sab: 'sabado sab samedi sam sabado dissabte ds larunbata saturday sat',
  dom: 'domingo dom dimanche dim domingo diumenge dg igandea sunday sun',
};
const CLAVE_DIA = {};
for (const [id, palabras] of Object.entries(DIAS_IDIOMAS)) for (const w of palabras.split(' ')) CLAVE_DIA[w] = id;
Object.assign(CLAVE_DIA, { l: 'lun', m: 'mar', x: 'mie', j: 'jue', v: 'vie', s: 'sab', d: 'dom' });
const NOMBRE_DIA = '(?:' + Object.keys(CLAVE_DIA).filter((w) => w.length > 1).sort((a, b) => b.length - a.length).join('|') + ')s?';
const UNE = '(?:-|a|al|hasta|to|till|until|through|thru|au|ate|fins)'; // «a» entre días u horas, en varios idiomas
const idDia = (w) => CLAVE_DIA[w] ?? CLAVE_DIA[w.replace(/s$/, '')];
const horaTxt = (h, m) => { const hh = Number(h) === 24 ? 0 : Number(h), mm = Number(m ?? 0); return hh <= 23 && mm <= 59 ? `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}` : null; };
const H = '(\\d{1,2})(?:[:.h](\\d{2}))?\\s*h?';
/** Lee el texto de un cartel de horario («L-V 9:00-14:00 y 17:00-20:30», «Lunes a sábado de 9 a 21:30», «Domingos cerrado»…). Pura y probada. */
export function parsearHorario(texto) {
  const franjas = [], notas = [];
  let pendiente = null; // los días de una línea cuyas horas van en la siguiente
  const lineas = sinTildes(String(texto ?? '')).replace(/[–—−]/g, '-')
    .replace(/(\d{1,2})(?:[:.](\d{2}))?\s*([ap])\.?m\b\.?/g, (m, h, mi, ap) => { const n = (Number(h) % 12) + (ap === 'p' ? 12 : 0); return `${String(n).padStart(2, '0')}:${mi ?? '00'}`; }) // 9am, 5:30 pm
    .split(/[\n;|]+/);
  for (let l of lineas) {
    l = l.replace(/\s+/g, ' ').trim();
    if (!l || /\d{9,}|\d{3}[ .]\d{3}[ .]\d{3}/.test(l.replace(/\s/g, ' ')) && !/-/.test(l)) continue; // teléfonos
    const cerrado = /cerrad|descanso|no abr|closed|ferme|fechad|tancat|pechad|itxita/.test(l);
    if (/festiv|agosto|verano|invierno|vacacion|navidad|semana santa|holiday|bank|ferie|jours? f|feriado|festiu|agost|estiu|ferias/.test(l)) notas.push(l);
    // días: rangos («lunes a sabado», «l-v», «lun-vie») y listas («sabados y domingos»)
    const dias = [];
    let resto = l.replace(new RegExp(`\\b(${NOMBRE_DIA}|[lmxjvsd])\\s*${UNE}\\s*(${NOMBRE_DIA}|[lmxjvsd])\\b`, 'g'), (m, x, y) => { dias.push([idDia(x), idDia(y)]); return ' '; });
    resto = resto.replace(new RegExp(`\\b${NOMBRE_DIA}\\b`, 'g'), (m) => { dias.push([idDia(m), null]); return ' '; });
    const letra = !dias.length && /^([lmxjvsd])\s*[:.]?\s*\d/.exec(l); // «S 10-13»: una letra sola solo al principio de la línea y seguida de horas
    if (letra) dias.push([idDia(letra[1]), null]);
    if (/todos los dias|diari|toda la semana|daily|every ?day|7 days|tous les jours|todos os dias|cada dia|tots els dies|todos os dias/.test(l)) dias.push(['lun', 'dom']);
    if (/laborable|weekdays?\b|jours ouvr|dias uteis|feiner/.test(l)) dias.push(['lun', 'vie']);
    if (/weekends?\b|fin de semana|cap de setmana|fins de semana/.test(l)) dias.push(['sab', 'dom']);
    // horas: «9:00-14:00», «9 a 14», «de 9h a 21.30», varios tramos separados por «y», «/» o «,»
    const horas = [];
    resto.replace(new RegExp(`(?<![\\d:.])${H}\\s*${UNE}\\s*${H}(?![\\d:.]\\d)`, 'g'), (m, h1, m1, h2, m2) => { const d = horaTxt(h1, m1), a2 = horaTxt(h2, m2); if (d && a2 && d !== a2) horas.push([d, a2]); return ' '; });
    if (cerrado && !horas.length) { pendiente = null; continue; }
    const grupo = dias.length ? dias : pendiente;
    if (horas.length && grupo) {
      for (const [d, h2] of grupo) for (const [desde, hasta] of horas) franjas.push({ dia: d, ...(h2 && h2 !== d ? { hasta_dia: h2 } : {}), desde, hasta });
      pendiente = dias.length ? dias : pendiente; // «L-V 9-14 y 17-20» o la línea siguiente con más tramos para esos días
    } else if (dias.length && !horas.length) pendiente = dias;
  }
  const r = sanearHorario({ franjas });
  if (notas.length) r.nota = [...new Set(notas)].join(' · ').slice(0, 200);
  return r;
}
export async function extraerHorarioConOcr(canvas, progreso, idiomas = ['spa']) {
  const w = await cargarOcr(progreso, idiomas);
  await w.setParameters({ preserve_interword_spaces: '1' });
  const { data } = await w.recognize(paraOcr(canvas));
  return { ...parsearHorario(data.text), texto: data.text, motor: 'OCR en el móvil (Tesseract)' };
}

// ------------------------------------------------------------ ¿qué hay en la foto? (sugerir el tipo)
/** Limpia las sugerencias de un modelo: solo módulos conocidos, etiquetas cortas, sin repetidos. */
export function sanearSugerencias(crudo, ids) {
  const vistos = new Set();
  const sugerencias = [];
  for (const s of Array.isArray(crudo?.sugerencias) ? crudo.sugerencias : []) {
    const modulo = s?.modulo;
    if (modulo !== 'otro' && !ids.includes(modulo)) continue;
    const etiqueta = modulo === 'otro' && typeof s.etiqueta === 'string' ? s.etiqueta.trim().slice(0, 60) : undefined;
    if (modulo === 'otro' && !etiqueta) continue;
    if (vistos.has(modulo) || sugerencias.length >= 4) continue; // un tipo, una sola vez (también «otro»)
    vistos.add(modulo);
    sugerencias.push({ modulo, ...(etiqueta ? { etiqueta } : {}), motivo: typeof s.motivo === 'string' ? s.motivo.trim().slice(0, 160) : '' });
  }
  return { descripcion: typeof crudo?.descripcion === 'string' ? crudo.descripcion.trim().slice(0, 300) : '', sugerencias };
}

export async function clasificarConVision({ url, modelo }, canvas, modulos) {
  const ids = modulos.map((m) => m.id);
  const esquema = {
    type: 'object',
    properties: {
      descripcion: { type: 'string' },
      sugerencias: { type: 'array', maxItems: 3, items: { type: 'object',
        properties: { modulo: { type: 'string', enum: [...ids, 'otro'] }, etiqueta: { type: 'string' }, motivo: { type: 'string' } }, required: ['modulo', 'motivo'] } },
    },
    required: ['descripcion', 'sugerencias'],
  };
  const prompt = 'Mira la imagen y di qué es lo que se ha fotografiado, para archivarlo como evidencia. ' +
    'Tipos disponibles:\n' + modulos.map((m) => `- ${m.id}: ${m.titulo}. ${m.descripcion || ''}`).join('\n') + '\n- otro: cualquier cosa que no encaje en los anteriores.\n' +
    'Responde en español con: "descripcion" (una frase sobre lo que se ve; no identifiques a personas) y "sugerencias" (de 1 a 3, de más a menos probable). ' +
    'Cada sugerencia lleva "modulo" (uno de los tipos), "motivo" (breve) y, solo si es "otro", "etiqueta" (2-4 palabras que nombren lo fotografiado). ' +
    'Si algún tipo encaja claramente, ponlo primero y NO añadas "otro". Usa "otro" solo cuando ningún tipo encaje.';
  const b64 = canvas.toDataURL('image/jpeg', 0.85).split(',')[1];
  const r = await conTiempo(`${url}/api/chat`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: modelo, stream: false, think: false, format: esquema, options: { temperature: 0 }, messages: [{ role: 'user', content: prompt, images: [b64] }] }),
  }, 120000);
  if (!r.ok) throw new Error('el modelo respondió ' + r.status);
  return sanearSugerencias(JSON.parse((await r.json()).message?.content || '{}'), ids);
}
