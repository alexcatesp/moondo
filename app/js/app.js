// Moondo MVP: captura anonimizada + lector de evidencias sobre Nostr y Blossom.
import { idRegistro, firmarRegistro, firmaValida, nuevaClave, publicaDe, fecha, redondearUbicacion, riesgoEfectivo, sha256Hex } from './nucleo.js';
import { validar } from './esquema.js';
import { formularioDatos } from './formulario.js';
import { detectarVision, extraerConVision, extraerConOcr, clasificarConVision } from './extraer.js';
import { cargarImagen, detectarCaras, renderizar, resumenPii, exportar, DETECTOR_VERSION, DETECTOR_MANUAL } from './imagen.js';
import { KIND, crearEvento, publicar, consultar, subirBlob, descargarBlob, esLocal } from './nostr.js';

const VERSION_APP = 'moondo-mvp-0.1.0';
const VERSION_NUCLEO = '0.2';
const MODULOS_MVP = ['carta.restaurante', 'urbano.desperfecto', 'otro'];
// En local: relay y Blossom en sus puertos de desarrollo. Servida desde otro origen (p. ej. un túnel HTTPS
// hacia tools/dev_servidor.py), la app usa el relay y Blossom de ese mismo origen (/relay y /blossom).
const ES_LOCAL = ['localhost', '127.0.0.1', '[::1]', ''].includes(location.hostname);
const AJUSTES_DEFECTO = ES_LOCAL
  ? { relays: ['ws://localhost:7777'], blossom: ['http://localhost:7778'], licencia: 'CC0-1.0' }
  : { relays: [`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/relay`], blossom: [`${location.origin}/blossom`], licencia: 'CC0-1.0' };

// ------------------------------------------------------------ utilidades de DOM (nunca innerHTML con datos remotos)
const $ = (s, r = document) => r.querySelector(s);
const el = (tag, attrs = {}, ...hijos) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) e.setAttribute(k, v === true ? '' : v);
  }
  for (const h of hijos.flat()) if (h != null) e.append(h.nodeType ? h : document.createTextNode(String(h)));
  return e;
};
const vaciar = (n) => { while (n.firstChild) n.firstChild.remove(); };
const aviso = (texto, tipo = 'info') => {
  const a = $('#avisos');
  const n = el('div', { class: 'aviso ' + tipo, role: tipo === 'error' ? 'alert' : 'status' }, texto);
  a.append(n);
  setTimeout(() => n.remove(), tipo === 'error' ? 12000 : 5000);
};

// ------------------------------------------------------------ estado persistente
function ajustes() {
  try { return { ...AJUSTES_DEFECTO, ...JSON.parse(localStorage.getItem('moondo.ajustes') || '{}') }; } catch { return { ...AJUSTES_DEFECTO }; }
}
function guardarAjustes(a) { localStorage.setItem('moondo.ajustes', JSON.stringify(a)); }
function clave() {
  let sk = localStorage.getItem('moondo.sk');
  try {
    if (!sk || !/^[a-f0-9]{64}$/.test(sk)) throw new Error('clave ausente o mal formada');
    return { sk, pub: publicaDe(sk) }; // publicaDe lanza si la clave está fuera de rango
  } catch {
    sk = nuevaClave().sk;
    localStorage.setItem('moondo.sk', sk);
    return { sk, pub: publicaDe(sk) };
  }
}

const cache = { indice: null, modulos: {}, esquemas: {} };
async function json(ruta) {
  const r = await fetch(new URL('../data/' + ruta, import.meta.url));
  if (!r.ok) throw new Error('No se pudo cargar ' + ruta);
  return r.json();
}
async function indice() { return (cache.indice ||= await json('indice.json')); }
async function modulo(ref) { // ref: 'carta.restaurante/v1'
  const [id, v] = ref.split('/v');
  const ind = (await indice()).modulos.find((m) => m.id === id && String(m.version) === v);
  if (!ind) return null;
  return (cache.modulos[ref] ||= await json('modulos/' + ind.archivo));
}
async function esquema(nombre) { return (cache.esquemas[nombre] ||= await json(`schemas/${nombre}.schema.json`)); }

// ------------------------------------------------------------ navegación
function ir(pestana) {
  for (const s of document.querySelectorAll('main > section')) s.hidden = s.id !== pestana;
  for (const b of document.querySelectorAll('nav button')) b.setAttribute('aria-current', String(b.dataset.ir === pestana));
  if (pestana === 'explorar') cargarExplorar();
  if (pestana === 'ajustes') pintarAjustes();
}

// ------------------------------------------------------------ CAPTURAR
const cap = { modulo: null, base: null, regiones: [], tipoHerramienta: 'matricula', form: null, ubicacion: null, ocupado: false, primerPlano: false, detectando: false, detector: 'auto', token: 0 };

async function iniciarCaptura() {
  cap.catalogo = (await indice()).modulos.filter((m) => MODULOS_MVP.includes(m.id) && m.id !== 'otro');
  pintarTipos([]);
  $('#otro-etiqueta').addEventListener('input', () => { if (cap.modulo?.id === 'otro') sincronizarOtro(); });
  $('#foto').addEventListener('change', procesarFoto);
  $('#usar-gps').addEventListener('click', usarGps);
  $('#lat').addEventListener('input', ubicacionManual);
  $('#lon').addEventListener('input', ubicacionManual);
  $('#deshacer').addEventListener('click', () => {
    const i = cap.regiones.map((r) => !r.auto).lastIndexOf(true);
    if (i < 0) return aviso('Las caras detectadas automáticamente no se pueden destapar.', 'error');
    cap.regiones.splice(i, 1);
    pintar();
  });
  for (const b of document.querySelectorAll('[data-herr]')) b.addEventListener('click', () => {
    cap.tipoHerramienta = b.dataset.herr;
    for (const o of document.querySelectorAll('[data-herr]')) o.setAttribute('aria-pressed', String(o === b));
  });
  $('#publicar').addEventListener('click', publicarEvidencia);
  $('#btn-extraer').addEventListener('click', extraerDatos);
  $('#fecha-obs').value = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  prepararLienzo();
}

/** Lista de tipos: primero lo que sugiere el modelo (si lo hay), luego el resto y «otra cosa». */
function pintarTipos(sugerencias, descripcion = '') {
  const grupo = $('#tipos');
  vaciar(grupo);
  const opciones = [];
  for (const s of sugerencias) {
    const m = cap.catalogo.find((x) => x.id === s.modulo);
    opciones.push({ id: s.modulo, etiqueta: s.etiqueta, titulo: s.modulo === 'otro' ? `Otra cosa: ${s.etiqueta}` : m.titulo, nota: s.motivo, sugerida: true, descripcion });
  }
  for (const m of cap.catalogo) if (!opciones.some((o) => o.id === m.id)) opciones.push({ id: m.id, titulo: m.titulo });
  if (!opciones.some((o) => o.id === 'otro' && o.sugerida && o.etiqueta === '')) opciones.push({ id: 'otro', etiqueta: '', titulo: 'Otra cosa (la describo yo)', descripcion });
  opciones.forEach((o, i) => {
    const id = 'tipo_' + i;
    const radio = el('input', { type: 'radio', name: 'tipo', id });
    radio.addEventListener('change', () => elegirTipo(o));
    grupo.append(el('label', { class: 'tipo', for: id }, radio, el('span', {}, o.titulo, o.sugerida ? el('em', {}, ' · sugerido') : null, o.nota ? el('small', {}, o.nota) : null)));
  });
}

function sincronizarOtro() {
  const e = $('#otro-etiqueta').value.trim();
  const campo = $('#datos').querySelector('[data-campo="descripcion"]');
  if (campo && !campo.dataset.tocado) campo.value = [e, cap.descripcionIA].filter(Boolean).join(': ').slice(0, 1000);
}

async function elegirTipo(o) {
  const id = o.id;
  const ind = (await indice()).modulos.find((m) => m.id === id);
  cap.modulo = await modulo(`${id}/v${ind.version}`);
  cap.descripcionIA = o.descripcion || '';
  $('#otro-campo').hidden = id !== 'otro';
  if (id === 'otro') $('#otro-etiqueta').value = o.etiqueta || '';
  await elegirModulo();
  if (id === 'otro') {
    const campo = $('#datos').querySelector('[data-campo="descripcion"]');
    campo?.addEventListener('input', () => { campo.dataset.tocado = '1'; });
    sincronizarOtro();
  }
}

async function elegirModulo() {
  const m = cap.modulo;
  $('#pasos').replaceChildren(...(m.captura?.pasos || []).map((p) => el('li', {}, p)));
  cap.form = formularioDatos(m.esquema_datos);
  $('#extraer').hidden = m.id !== 'carta.restaurante'; // por ahora solo las cartas tienen extractor
  $('#estado-extraer').textContent = '';
  $('#datos').replaceChildren(cap.form.nodo);
  const prec = m.perfil_privacidad.precision_ubicacion_m ?? 100;
  $('#precision').textContent = `Se publicará tu posición redondeada a ${prec} m.`;
  $('#paso-datos').hidden = false;
  if (cap.ubicacion) ubicacionManual();
}

async function procesarFoto(ev) {
  const archivo = ev.target.files[0];
  if (!archivo) return;
  const miToken = ++cap.token; // una foto nueva invalida los resultados de la anterior
  cap.base = null;
  cap.regiones = [];
  cap.primerPlano = false;
  cap.detectando = true;
  cap.detector = 'auto';
  cap.modulo = null;
  cap.form = null;
  $('#paso-datos').hidden = true;
  $('#paso-tipo').hidden = true;
  $('#otro-campo').hidden = true;
  pintarTipos([]);
  $('#publicar').disabled = true;
  $('#estado-foto').textContent = 'Preparando la imagen…';
  try {
    const base = await cargarImagen(archivo);
    if (miToken !== cap.token) return;
    cap.base = base;
    $('#editor').hidden = false;
    $('#paso-tipo').hidden = false;
    $('#estado-tipo').textContent = 'Elige qué has fotografiado' + (cap.token === miToken ? ' (si hay un modelo de visión, te propondrá opciones cuando acabe de buscar caras).' : '.');
    pintar();
    $('#estado-foto').textContent = 'Buscando caras en tu móvil (nada se envía)… no se puede publicar hasta que acabe.';
    try {
      const { regiones, primerPlano } = await detectarCaras(base);
      if (miToken !== cap.token) return;
      cap.regiones.push(...regiones);
      cap.primerPlano = primerPlano;
      $('#estado-foto').textContent = primerPlano
        ? 'Hay una persona en primer plano: no se puede publicar. Haz otra foto sin gente cerca.'
        : regiones.length
          ? `Se taparon ${regiones.length} cara(s). Revisa el resultado: el detector no ve caras pequeñas, de perfil o tapadas. Tapa a mano esas, y las matrículas, carteles o nombres.`
          : 'No se detectaron caras, pero el detector puede fallar (caras pequeñas, de perfil o tapadas). Revisa la imagen y tapa a mano lo que haga falta, incluidas matrículas, carteles y nombres.';
    } catch (e) {
      if (miToken !== cap.token) return;
      cap.detector = 'manual'; // se declarará tal cual en el registro
      $('#estado-foto').textContent = 'No se pudo cargar el detector de caras (' + e.message + '). Solo revisión manual: tapa a mano cualquier cara.';
      aviso('Sin detector automático: la revisión manual es obligatoria y así se declarará.', 'error');
    }
    pintar();
    if (!cap.primerPlano) sugerirTipo(miToken); // sin await: no bloquea nada
    else $('#estado-tipo').textContent = '';
  } catch (e) {
    if (miToken === cap.token) $('#estado-foto').textContent = 'No se pudo leer la imagen: ' + e.message;
  } finally {
    if (miToken === cap.token) {
      cap.detectando = false;
      $('#publicar').disabled = cap.ocupado;
    }
  }
}

function pintar() {
  if (!cap.base) return;
  const out = renderizar(cap.base, cap.regiones);
  const c = $('#lienzo');
  c.width = out.width;
  c.height = out.height;
  c.getContext('2d').drawImage(out, 0, 0);
}

function prepararLienzo() {
  const c = $('#lienzo');
  let ini = null;
  const punto = (e) => {
    const r = c.getBoundingClientRect();
    return { x: ((e.clientX - r.left) * c.width) / r.width, y: ((e.clientY - r.top) * c.height) / r.height };
  };
  c.addEventListener('pointerdown', (e) => { if (!cap.base) return; c.setPointerCapture(e.pointerId); ini = punto(e); });
  c.addEventListener('pointermove', (e) => {
    if (!ini) return;
    pintar();
    const p = punto(e);
    const ctx = c.getContext('2d');
    ctx.strokeStyle = '#ff3b30';
    ctx.lineWidth = 3;
    ctx.strokeRect(Math.min(ini.x, p.x), Math.min(ini.y, p.y), Math.abs(p.x - ini.x), Math.abs(p.y - ini.y));
  });
  c.addEventListener('pointerup', (e) => {
    if (!ini) return;
    const p = punto(e);
    const r = { x: Math.min(ini.x, p.x), y: Math.min(ini.y, p.y), w: Math.abs(p.x - ini.x), h: Math.abs(p.y - ini.y), tipo: cap.tipoHerramienta };
    ini = null;
    if (r.w > 6 && r.h > 6) cap.regiones.push(r);
    pintar();
  });
}

/** Pide a un modelo de visión (si lo hay) que proponga el tipo, sobre la imagen YA anonimizada. */
async function sugerirTipo(miToken) {
  const estado = $('#estado-tipo');
  try {
    const vision = await detectarVision(ajustes().vision || {});
    if (miToken !== cap.token) return;
    if (!vision) { estado.textContent = 'Elige qué has fotografiado.'; return; }
    if (!esLocal(vision.url)) { estado.textContent = 'Elige qué has fotografiado.'; return; } // no se envía a servidores no locales sin pedirlo
    estado.textContent = `Analizando la foto con ${vision.modelo} para proponerte opciones… ya puedes elegir tú.`;
    const r = await clasificarConVision(vision, renderizar(cap.base, cap.regiones), cap.catalogo);
    if (miToken !== cap.token) return;
    const elegido = document.querySelector('#tipos input:checked');
    if (elegido) { estado.textContent = ''; return; } // la persona ya eligió: no se le cambia la lista
    pintarTipos(r.sugerencias, r.descripcion);
    estado.textContent = r.sugerencias.length
      ? `${r.descripcion ? r.descripcion + ' ' : ''}Opciones propuestas arriba; elige una o describe otra cosa.`
      : 'No hay una propuesta clara. Elige qué has fotografiado.';
  } catch (e) {
    if (miToken === cap.token) estado.textContent = 'No se pudo analizar la foto (' + e.message + '). Elige qué has fotografiado.';
  }
}

async function extraerDatos() {
  const estado = $('#estado-extraer'), boton = $('#btn-extraer');
  if (!cap.base) return (estado.textContent = 'Primero haz o elige la foto de la carta.');
  if (cap.detectando) return (estado.textContent = 'Espera a que termine la búsqueda de caras.');
  if (cap.primerPlano) return (estado.textContent = 'Esta foto no se puede usar (persona en primer plano).');
  if (cap.form.tieneDatos('items') && !confirm('Ya has escrito productos. ¿Reemplazarlos por lo que se lea de la foto?')) return;
  const miToken = cap.token;
  boton.disabled = true;
  try {
    // Siempre sobre la imagen YA anonimizada (la misma que se publicaría).
    const lienzo = renderizar(cap.base, cap.regiones);
    const cfg = ajustes().vision || {};
    let r = null;
    estado.textContent = 'Buscando un modelo de visión…';
    const vision = await detectarVision(cfg);
    if (miToken !== cap.token) return;
    if (vision) {
      if (!esLocal(vision.url) && !confirm(`La imagen anonimizada se enviará a ${vision.url} para leerla. ¿Continuar?`)) return;
      estado.textContent = `Leyendo la carta con ${vision.modelo}… (puede tardar un minuto)`;
      try { r = await extraerConVision(vision, lienzo); } catch (e) { estado.textContent = 'El modelo de visión falló (' + e.message + '). Probando OCR en el móvil…'; }
    }
    if (!r || !r.items.length) {
      estado.textContent = 'Leyendo la carta en tu móvil (la primera vez descarga unos 10 MB)…';
      r = await extraerConOcr(lienzo, (m) => { if (m.status === 'recognizing text') estado.textContent = `Leyendo la carta en tu móvil… ${Math.round(m.progress * 100)} %`; });
    }
    if (miToken !== cap.token) return;
    if (!r.items.length) return (estado.textContent = 'No se pudo leer ningún producto con precio. Hazla más de cerca y recta, o escribe los datos a mano.');
    cap.form.rellenar({ moneda: r.moneda, items: r.items });
    estado.textContent = `${r.items.length} producto(s) leídos con ${r.motor}. REVÍSALOS: la lectura automática se equivoca (precios, nombres, productos que faltan).`;
  } catch (e) {
    estado.textContent = 'No se pudo leer la carta: ' + e.message;
  } finally {
    boton.disabled = false;
  }
}

function reiniciarCaptura() {
  cap.token++; // invalida cualquier detección en curso
  cap.base = null;
  cap.regiones = [];
  cap.primerPlano = false;
  cap.detectando = false;
  $('#foto').value = '';
  $('#editor').hidden = true;
  $('#paso-tipo').hidden = true;
  $('#paso-datos').hidden = true;
  cap.modulo = null;
  cap.form = null;
  $('#confirmo').checked = false;
  $('#estado-foto').textContent = 'Publicada. Para otra evidencia, elige una foto nueva.';
  const c = $('#lienzo');
  c.getContext('2d').clearRect(0, 0, c.width, c.height);
}

function usarGps() {
  if (!navigator.geolocation) return aviso('Este navegador no ofrece geolocalización. Escribe las coordenadas.', 'error');
  $('#estado-gps').textContent = 'Obteniendo posición…';
  navigator.geolocation.getCurrentPosition(
    (p) => {
      $('#lat').value = p.coords.latitude.toFixed(6);
      $('#lon').value = p.coords.longitude.toFixed(6);
      $('#estado-gps').textContent = `Precisión del GPS: ${Math.round(p.coords.accuracy)} m`;
      ubicacionManual();
    },
    (e) => { $('#estado-gps').textContent = 'No se pudo obtener la posición: ' + e.message; },
    { enableHighAccuracy: true, timeout: 15000 },
  );
}

function ubicacionManual() {
  const num = (s) => (/^\s*-?\d+([.,]\d+)?\s*$/.test(s) ? parseFloat(s.replace(',', '.')) : NaN);
  const lat = num($('#lat').value), lon = num($('#lon').value);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) { cap.ubicacion = null; return; }
  const prec = cap.modulo?.perfil_privacidad.precision_ubicacion_m ?? 100;
  cap.ubicacion = redondearUbicacion(lat, lon, prec);
  $('#publicada').textContent = `Posición publicada: ${cap.ubicacion.lat}, ${cap.ubicacion.lon} (±${prec} m)`;
}

async function publicarEvidencia() {
  if (cap.ocupado) return;
  const out = $('#resultado');
  vaciar(out);
  const fallo = (t) => { out.append(el('p', { class: 'error' }, t)); };
  const m = cap.modulo;
  if (!m) return fallo('Elige qué has fotografiado.');
  if (cap.detectando) return fallo('Espera: aún se está buscando caras en la foto.');
  if (!cap.base) return fallo('Falta la foto.');
  if (cap.primerPlano) return fallo('Hay una persona en primer plano: no se puede publicar esta foto.');
  if (!cap.ubicacion) return fallo('Falta la ubicación.');
  if (!$('#confirmo').checked) return fallo('Marca que has revisado la imagen.');
  const cfg = ajustes();
  if (!cfg.relays.length || !cfg.blossom.length) return fallo('Configura al menos un relay y un servidor de imágenes en Ajustes.');
  const externos = [...cfg.relays, ...cfg.blossom].filter((u) => !esLocal(u));
  if (externos.length && !confirm(`Vas a publicar en servidores públicos:\n\n${externos.join('\n')}\n\nLa imagen anonimizada y los datos serán públicos y no se podrán borrar de forma fiable. ¿Continuar?`)) return;

  cap.ocupado = true;
  $('#publicar').disabled = true;
  try {
    const { sk, pub } = clave();
    const pii = resumenPii(cap.regiones);
    const blob = await exportar(renderizar(cap.base, cap.regiones));
    const hash = sha256Hex(new Uint8Array(await blob.arrayBuffer()));
    const obs = new Date($('#fecha-obs').value || Date.now());
    const ahora = new Date();
    const datos = cap.form.obtener();
    const etiquetas = $('#etiquetas').value.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 20);
    const libre = m.id === 'otro' ? $('#otro-etiqueta').value.trim() : '';
    if (libre && !etiquetas.some((e) => e.toLowerCase() === libre.toLowerCase())) etiquetas.unshift(libre);

    const errDatos = validar(m.esquema_datos, datos);
    if (errDatos.length) throw new Error('Datos incompletos: ' + errDatos.join('; '));

    const registro = {
      version_nucleo: VERSION_NUCLEO,
      tipo: m.id,
      esquema_ref: `${m.id}/v${m.version}`,
      autor: pub,
      creado: ahora.toISOString(),
      fecha_observacion: obs.toISOString(),
      ubicacion: cap.ubicacion,
      imagen: { hash_sha256: hash, mime: blob.type, bytes: blob.size, anonimizada: true, mirrors: cfg.blossom.map((u) => u.replace(/\/$/, '')) },
      captura: { ediciones_declaradas: [...(cap.detector === 'auto' ? ['difuminado_automatico'] : []), ...(cap.regiones.some((r) => !r.auto) ? ['difuminado_manual'] : [])], app_version: VERSION_APP },
      privacidad: {
        riesgo: riesgoEfectivo('bajo', m.perfil_privacidad.riesgo_base, pii),
        pii_detectado: pii,
        detector_version: cap.detector === 'auto' ? DETECTOR_VERSION : DETECTOR_MANUAL,
        revision_humana: riesgoEfectivo('bajo', m.perfil_privacidad.riesgo_base, pii) === 'bajo' ? 'no_necesaria' : 'pendiente',
      },
      licencia: cfg.licencia,
      metodo_obtencion: { metodo: 'manual' },
      datos,
    };
    if (m.caducidad_dias) registro.valido_hasta = new Date(obs.getTime() + m.caducidad_dias * 86400000).toISOString();
    if (etiquetas.length) registro.etiquetas = etiquetas;
    if (!registro.imagen.mirrors.length) delete registro.imagen.mirrors;
    registro.firma = firmarRegistro(registro, sk);

    const errReg = validar(await esquema('evidencia'), registro);
    if (errReg.length) throw new Error('El registro no cumple el esquema: ' + errReg.join('; '));

    out.append(el('p', {}, 'Subiendo imagen…'));
    for (const s of cfg.blossom) await subirBlob(s, blob, sk);
    const evento = crearEvento({
      kind: KIND.evidencia,
      content: JSON.stringify(registro),
      tags: [['t', registro.tipo], ['x', hash], ['moondo', VERSION_NUCLEO]],
      skHex: sk,
    });
    const res = await publicar(cfg.relays, evento);
    vaciar(out);
    const ok = res.filter((r) => r.ok);
    out.append(
      el('p', { class: ok.length ? 'bien' : 'error' }, ok.length ? `Publicada en ${ok.length} de ${res.length} relay(s).` : 'No se pudo publicar en ningún relay.'),
      el('ul', {}, res.map((r) => el('li', {}, `${r.relay}: ${r.ok ? 'correcto' : 'falló — ' + r.mensaje}`))),
      el('p', { class: 'mono' }, 'id: ' + idRegistro(registro)),
    );
    if (ok.length) reiniciarCaptura();
  } catch (e) {
    vaciar(out);
    out.append(el('p', { class: 'error' }, e.message));
  } finally {
    cap.ocupado = false;
    $('#publicar').disabled = cap.detectando;
  }
}

// ------------------------------------------------------------ EXPLORAR
const urls = new Set();
let cargaActual = 0;
async function cargarExplorar() {
  const lista = $('#lista');
  const estado = $('#estado-lista');
  const cfg = ajustes();
  estado.textContent = 'Consultando relays…';
  for (const u of urls) URL.revokeObjectURL(u);
  urls.clear();
  const miCarga = ++cargaActual;
  const ev = await consultar(cfg.relays, { kinds: [KIND.evidencia], limit: 100 });
  // Las verificaciones se piden solo de las evidencias mostradas (etiqueta #e), para que el spam no las expulse.
  const ve = ev.eventos.length
    ? await consultar(cfg.relays, { kinds: [KIND.verificacion], '#e': ev.eventos.map((e) => e.id), limit: 2000 })
    : { eventos: [] };
  if (miCarga !== cargaActual) return; // llegó una consulta más reciente
  vaciar(lista);
  const errores = ev.errores;
  const tarjetas = [];
  const vistos = new Set(); // un mismo registro republicado no se muestra dos veces
  for (const e of ev.eventos.sort((a, b) => a.created_at - b.created_at)) {
    const t = await analizar(e, ve.eventos, cfg);
    if (t.id) { if (vistos.has(t.id)) continue; vistos.add(t.id); }
    tarjetas.push(t);
  }
  tarjetas.reverse();
  const filtro = $('#filtro').value;
  const esValida = (t) => t.registro && t.chips.every(([, ok]) => ok);
  const visibles = tarjetas.filter((t) => esValida(t) && (!filtro || t.registro.tipo === filtro));
  const descartadas = tarjetas.filter((t) => !esValida(t));
  estado.textContent = `${visibles.length} evidencia(s) válida(s)` + (errores.length ? ` — sin respuesta: ${errores.map((x) => x.relay).join(', ')}` : '');
  for (const t of visibles) lista.append(await pintarTarjeta(t, cfg));
  if (descartadas.length) {
    lista.append(el('details', { class: 'tarjeta' },
      el('summary', {}, `Descartadas (${descartadas.length}): firma o esquema inválidos`),
      el('ul', {}, descartadas.map((t) => el('li', {}, `${t.evento.id.slice(0, 12)}… de ${t.evento.pubkey.slice(0, 12)}…: ${t.errores.slice(0, 2).join('; ') || 'firma del registro inválida'}`)))));
  }
}

async function analizar(evento, eventosVerif, cfg) {
  const t = { evento, registro: null, chips: [], errores: [] };
  try {
    const r = JSON.parse(evento.content);
    t.registro = r;
    const firmaOk = r.autor === evento.pubkey && firmaValida(r, r.autor, r.firma);
    t.chips.push(['firma', firmaOk]);
    const errEv = validar(await esquema('evidencia'), r);
    const mod = await modulo(r.esquema_ref).catch(() => null);
    const errMod = mod ? validar(mod.esquema_datos, r.datos) : ['módulo desconocido'];
    t.modulo = mod;
    t.errores.push(...errEv, ...errMod);
    const errRegla = mod ? reglasDeModulo(r, mod) : [];
    t.errores.push(...errRegla);
    t.chips.push(['esquema', !errEv.length && !errMod.length]);
    t.chips.push(['reglas', !errRegla.length]);
    t.id = idRegistro(r);
    // verificaciones
    const ultimas = new Map();
    const esqVer = await esquema('verificacion');
    for (const ve of eventosVerif) {
      try {
        const v = JSON.parse(ve.content);
        if (v.evidencia_sha256 !== t.id || v.verificador !== ve.pubkey || v.verificador === r.autor) continue;
        if (validar(esqVer, v).length || !firmaValida(v, v.verificador, v.firma)) continue;
        const prev = ultimas.get(v.verificador);
        if (!prev || fecha(v.fecha) > fecha(prev.fecha)) ultimas.set(v.verificador, v);
      } catch { /* evento ajeno o malformado */ }
    }
    t.confirman = [...ultimas.values()].filter((v) => v.resultado === 'confirma').length;
    t.contradicen = [...ultimas.values()].filter((v) => v.resultado === 'contradice').length;
    t.suya = [...ultimas.values()].find((v) => v.verificador === clave().pub)?.resultado;
    // Solo los servidores de TUS ajustes: los 'mirrors' de un registro ajeno no se consultan
    // (evitan que un autor haga pedir a tu navegador URLs arbitrarias y le filtre tu IP).
    t.servidores = cfg.blossom;
  } catch (e) {
    t.errores.push('No es una evidencia legible: ' + e.message);
    t.chips.push(['firma', false]);
  }
  return t;
}

/** Reglas que tools/validar.py aplica y el esquema solo no puede expresar. */
function reglasDeModulo(r, mod) {
  const e = [];
  if (r.tipo !== r.esquema_ref.split('/')[0]) e.push(`'tipo' (${r.tipo}) no coincide con 'esquema_ref' (${r.esquema_ref})`);
  const minimo = mod.perfil_privacidad?.precision_ubicacion_m ?? 100;
  if (r.ubicacion.precision_m < minimo) e.push(`precision_m (${r.ubicacion.precision_m}) menor que la del módulo (${minimo}): ubicación demasiado exacta`);
  if (mod.caducidad_dias && r.valido_hasta && fecha(r.valido_hasta) > new Date(fecha(r.fecha_observacion).getTime() + mod.caducidad_dias * 86400000)) e.push('valido_hasta supera la caducidad del módulo');
  if (riesgoEfectivo(r.privacidad.riesgo, mod.perfil_privacidad?.riesgo_base ?? 'bajo', r.privacidad.pii_detectado) !== r.privacidad.riesgo) e.push('el riesgo declarado es menor que el efectivo');
  return e;
}

async function pintarTarjeta(t, cfg) {
  const r = t.registro;
  const img = el('div', { class: 'imagen' }, 'Cargando imagen…');
  const chips = el('div', { class: 'chips' }, t.chips.map(([n, ok]) => el('span', { class: 'chip ' + (ok ? 'ok' : 'mal') }, `${n} ${ok ? '✓' : '✗'}`)));
  const carta = el('article', { class: 'tarjeta' });
  if (!r) return carta.append(el('p', { class: 'error' }, t.errores.join(' '))), carta;

  descargarBlob(t.servidores, r.imagen.hash_sha256).then((d) => {
    vaciar(img);
    if (d && d.hashCoincide) {
      const u = URL.createObjectURL(d.blob);
      urls.add(u);
      img.append(el('img', { src: u, alt: 'Imagen anonimizada de la evidencia', loading: 'lazy' }));
      chips.append(el('span', { class: 'chip ok' }, 'imagen ✓'));
    } else {
      img.append(d ? 'La imagen no coincide con su hash: descartada.' : 'Imagen no disponible en los servidores.');
      chips.append(el('span', { class: 'chip mal' }, d ? 'imagen ✗' : 'imagen ?'));
    }
  });

  const datos = Object.entries(r.datos || {}).map(([k, v]) =>
    el('div', { class: 'dato' }, el('b', {}, (t.modulo?.esquema_datos?.properties?.[k]?.title || k.replace(/_/g, ' ')) + ': '),
      Array.isArray(v) ? el('ul', {}, v.map((o) => el('li', {}, typeof o === 'object' ? Object.values(o).map((x) => (typeof x === 'object' ? JSON.stringify(x) : x)).join(' · ') : String(o)))) : (typeof v === 'object' ? JSON.stringify(v) : String(v))));
  const yo = clave().pub;
  const acciones = r.autor === yo
    ? el('small', {}, 'Es tuya.')
    : el('div', { class: 'acciones' },
      el('button', { type: 'button', class: t.suya === 'confirma' ? 'activo' : '', onclick: () => verificar(t, 'confirma', cfg) }, 'Lo confirmo'),
      el('button', { type: 'button', class: t.suya === 'contradice' ? 'activo' : 'secundario', onclick: () => verificar(t, 'contradice', cfg) }, 'No es así'));
  carta.append(...[
    img,
    el('h3', {}, t.modulo?.titulo || r.tipo),
    chips,
    ...datos,
    el('p', { class: 'meta' }, `${new Date(r.fecha_observacion).toLocaleString('es-ES')} · `,
      el('a', { href: `https://www.openstreetmap.org/?mlat=${r.ubicacion.lat}&mlon=${r.ubicacion.lon}#map=18/${r.ubicacion.lat}/${r.ubicacion.lon}`, target: '_blank', rel: 'noopener noreferrer' }, `${r.ubicacion.lat}, ${r.ubicacion.lon}`),
      ` (±${r.ubicacion.precision_m} m)`),
    el('p', { class: 'meta mono' }, 'autor ' + r.autor.slice(0, 12) + '… · ' + r.licencia),
    el('p', { class: 'verifs' }, `${t.confirman} confirman · ${t.contradicen} contradicen`),
    t.errores.length ? el('details', {}, el('summary', {}, 'Problemas de validación'), el('ul', {}, t.errores.map((x) => el('li', {}, x)))) : null,
    acciones,
  ].filter(Boolean));
  return carta;
}

async function verificar(t, resultado, cfg) {
  try {
    const { sk, pub } = clave();
    const v = { version_nucleo: VERSION_NUCLEO, evidencia_sha256: t.id, verificador: pub, metodo: 'auditoria_humana', resultado, fecha: new Date().toISOString(), version_verificador: VERSION_APP };
    v.firma = firmarRegistro(v, sk);
    const err = validar(await esquema('verificacion'), v);
    if (err.length) throw new Error(err.join('; '));
    const ev = crearEvento({ kind: KIND.verificacion, content: JSON.stringify(v), tags: [['e', t.evento.id], ['moondo', VERSION_NUCLEO]], skHex: sk });
    const res = await publicar(cfg.relays, ev);
    if (!res.some((r) => r.ok)) throw new Error('Ningún relay aceptó la verificación.');
    aviso('Verificación publicada.');
    cargarExplorar();
  } catch (e) {
    aviso(e.message, 'error');
  }
}

// ------------------------------------------------------------ AJUSTES
function pintarAjustes() {
  const cfg = ajustes();
  $('#relays').value = cfg.relays.join('\n');
  $('#blossom').value = cfg.blossom.join('\n');
  $('#licencia').value = cfg.licencia;
  $('#vision-url').value = cfg.vision?.url || '';
  $('#vision-modelo').value = cfg.vision?.modelo || '';
  $('#pub').textContent = clave().pub;
}

function iniciarAjustes() {
  $('#guardar-ajustes').addEventListener('click', () => {
    const lineas = (id) => $(id).value.split('\n').map((s) => s.trim()).filter(Boolean);
    const relays = lineas('#relays'), blossom = lineas('#blossom');
    if (relays.some((u) => !/^wss?:\/\//.test(u)) || blossom.some((u) => !/^https?:\/\//.test(u))) return aviso('Los relays empiezan por ws:// o wss:// y los servidores de imágenes por http(s)://', 'error');
    const visionUrl = $('#vision-url').value.trim();
    if (visionUrl && !/^https?:\/\//.test(visionUrl)) return aviso('El servidor de visión empieza por http(s)://', 'error');
    guardarAjustes({ relays, blossom, licencia: $('#licencia').value, vision: { url: visionUrl, modelo: $('#vision-modelo').value.trim() } });
    aviso('Ajustes guardados.');
  });
  $('#nueva-clave').addEventListener('click', () => {
    if (!confirm('Se generará una identidad nueva. Si no guardaste la clave actual, perderás la autoría de lo que publicaste. ¿Continuar?')) return;
    localStorage.setItem('moondo.sk', nuevaClave().sk);
    pintarAjustes();
  });
  $('#exportar-clave').addEventListener('click', () => { $('#clave-visible').value = clave().sk; });
  $('#importar-clave').addEventListener('click', () => {
    const v = $('#clave-visible').value.trim().toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(v)) return aviso('La clave son 64 caracteres hexadecimales.', 'error');
    try { publicaDe(v); } catch { return aviso('Esa clave no es válida (fuera de rango).', 'error'); }
    localStorage.setItem('moondo.sk', v);
    pintarAjustes();
    aviso('Clave importada.');
  });
}

// ------------------------------------------------------------ arranque
async function arrancar() {
  for (const b of document.querySelectorAll('nav button')) b.addEventListener('click', () => ir(b.dataset.ir));
  $('#filtro').addEventListener('change', cargarExplorar);
  $('#refrescar').addEventListener('click', cargarExplorar);
  const filtro = $('#filtro');
  for (const m of (await indice()).modulos.filter((m) => MODULOS_MVP.includes(m.id))) filtro.append(el('option', { value: m.id }, m.titulo));
  iniciarAjustes();
  await iniciarCaptura();
  ir('explorar');
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
}

arrancar().catch((e) => { document.body.prepend(el('p', { class: 'aviso error' }, 'Error al iniciar: ' + e.message)); });
