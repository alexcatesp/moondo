// Moondo MVP: captura anonimizada + lector de evidencias sobre Nostr y Blossom.
import { idRegistro, firmarRegistro, firmaValida, nuevaClave, publicaDe, fecha, redondearUbicacion, riesgoEfectivo, sha256Hex } from './nucleo.js';
import { validar } from './esquema.js';
import { formularioDatos } from './formulario.js';
import { idiomasDeZona } from './idiomas.js';
import { tipoDeDocumento, pdfAImagen, LADO_DIGITAL } from './documento.js';
import { detectarVision, extraerConVision, extraerHorarioConOcr, extraerConOcr, clasificarConVision, parsearTicket } from './extraer.js';
import { cargarImagen, detectarCaras, renderizar, resumenPii, exportar, DETECTOR_VERSION, DETECTOR_MANUAL } from './imagen.js';
import { crearMascota, ponerEstado } from './mascota.js';
import { abrirCamara as abrirCam, camaraDisponible } from './camara.js';
import { elegirNodo, descubrirNodos, semillasValidas, operadoresRaiz, elegirDiversos, cubre, nodosQueCubren } from './red.js';
import { KIND, crearEvento, publicarMinando, consultar, descargarBlob, esLocal } from './nostr.js';
import { crearMapa, zoomPara, peorEstado } from './mapa.js';
import { estadoCompletud, fichaLugar } from './completud.js';
import { compararDatos } from './comparar.js';
import { guardarEnCache, leerDeCache } from './cache.js';
import { crearReto, estadoReto, leerReto, guardarReto, registrar as registrarLogro } from './retos.js';
import { etiquetasG, celdasQueCubren, prefijoComun, codificar } from './geohash.js';
import { idLugar, lugarDe, celdasDeLugar, esIdLugar, fusionar, mismoLugar, normalizarNombre } from './lugar.js';
import { RADIO_M, cierreVigente, RADIO_DENUNCIA_M, RADIO_PUZZLE_M, MARGEN_PUNTO_M, TAREAS, esDelPunto, progresoZona, distanciaM, celdasParaRadio, tareasCercanas, claveTarea, leerPospuestas, posponer, leerAvisos, registrarAviso, registrarPropio, ordenarPuntos, TEXTO_TAREA } from './trabajos.js';
import { categoriaDeEvidencia, CATEGORIAS, SECTORES, COLORES, ordenar, leerUso, registrarUso, porId, sectorPorId, TIPOS_SITIO, tipoSitioPorId } from './categorias.js';
import { almacenIDB, programar, procesar, emitirSenuelos, VENTANAS } from './envio.js';
import { claveParaEvidencia, miClave, claveVerificacion, claveDenuncia, secretoLocal } from './anonimato.js';

const VERSION_APP = 'moondo-mvp-0.1.0';
const VERSION_NUCLEO = '0.2';
const MODULOS_MVP = ['carta.restaurante', 'urbano.desperfecto', 'otro'];
// En local: relay y Blossom en sus puertos de desarrollo. Servida desde otro origen (p. ej. un túnel HTTPS
// hacia tools/dev_servidor.py), la app usa el relay y Blossom de ese mismo origen (/relay y /blossom).
const ES_LOCAL = ['localhost', '127.0.0.1', '[::1]', ''].includes(location.hostname);
const AJUSTES_DEFECTO = ES_LOCAL
  ? { relays: ['ws://localhost:7777'], blossom: ['http://localhost:7778'], licencia: 'CC0-1.0', pruebas: true }
  : { relays: [`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/relay`], blossom: [`${location.origin}/blossom`], licencia: 'CC0-1.0', pruebas: false, retraso: '10 min' };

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
function ajustesGuardados() {
  try { return { ...AJUSTES_DEFECTO, ...JSON.parse(localStorage.getItem('moondo.ajustes') || '{}') }; } catch { return { ...AJUSTES_DEFECTO }; }
}
// Con «nodo automático» (por defecto) los servidores son los del nodo asignado al arrancar; si no hay red de nodos
// (p. ej. un servidor de desarrollo suelto) se usan los de los ajustes.
let nodoActual = null;
function ajustes() {
  const a = ajustesGuardados();
  return a.auto !== false && nodoActual ? { ...a, relays: [nodoActual.relay], blossom: [nodoActual.blossom] } : a;
}
async function cargarRed() {
  const semillas = [];
  let raiz = [];
  try {
    const r = await fetch(new URL('../semillas.json', import.meta.url), { cache: 'no-store' });
    if (r.ok) { const d = await r.json(); semillas.push(...semillasValidas(d)); raiz = operadoresRaiz(d); }
  } catch { /* sin lista: basta con el nodo que sirve la app */ }
  if (/^https?:$/.test(location.protocol)) semillas.push(location.origin);
  return { semillas, raiz };
}
async function buscarNodo() {
  const { semillas } = await cargarRed();
  nodoActual = semillas.length ? await elegirNodo({ semillas }).catch(() => null) : null;
  return nodoActual;
}
function guardarAjustes(a) { localStorage.setItem('moondo.ajustes', JSON.stringify(a)); }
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
  for (const b of document.querySelectorAll('.tabs button')) b.setAttribute('aria-current', String(b.dataset.ir === pestana));
  if (pestana !== 'capturar') cerrarCamara();
  if (pestana !== 'explorar') vigilarYo(false);
  if (pestana !== 'ajustes') $('#clave-visible').value = ''; // el secreto del dispositivo no se queda escrito en pantalla
  if (pestana === 'explorar') cargarExplorar();
  if (pestana === 'ajustes') pintarAjustes();
}

// ------------------------------------------------------------ CAPTURAR
// Una publicación puede tener varias páginas (si el módulo lo admite): cada una con su base, sus zonas tapadas y su detección.
const cap = { digital: false, paso: 'foto', mensajeTipo: '', modulo: null, paginas: [], idx: 0, tipoHerramienta: 'matricula', form: null, ubicacion: null, ocupado: false, token: 0 };
const pag = () => cap.paginas[cap.idx];
const detectandoAlguna = () => cap.paginas.some((p) => p.detectando);
const maxImagenes = () => cap.modulo?.captura?.max_imagenes ?? 1;

// La mascota guía la captura: una frase corta y una expresión según lo que pasa.
let mascotaGrande = null;
function decir(texto, estado) {
  if (texto != null) $('#burbuja').textContent = texto;
  if (estado && mascotaGrande) ponerEstado(mascotaGrande, estado);
}

// ---- pasos: una pantalla por paso, sin desplazamiento
const PASOS = ['foto', 'revisar', 'tipo', 'donde', 'datos', 'publicar'];
const MENSAJE_PASO = {
  tipo: '¿Qué has fotografiado? Elige una opción o descríbelo tú.',
  donde: '¿Dónde estás? Tomo tu ubicación del GPS; si no es buena, pulsa «Actualizar ubicación».',
  datos: 'Cuéntame los detalles.',
  publicar: 'Último vistazo. Si todo está bien, publica.',
};
function irPaso(nombre) {
  cap.paso = nombre;
  for (const p of PASOS) $('#p-' + p).hidden = p !== nombre;
  const i = PASOS.indexOf(nombre);
  $('#puntos').replaceChildren(...PASOS.map((_, k) => el('i', { class: k === i ? 'on' : k < i ? 'hecho' : '' })));
  $('#puntos').hidden = nombre === 'foto' && $('#camara').hidden; // el indicador de pasos solo existe dentro del asistente (no en la rejilla de inicio)
  actualizarBarra();
  $('#confirmo').closest('.campo').hidden = !cap.paginas.length || pruebas(); // en modo de pruebas no se pide (quien prueba no miente) // sin foto no hay imagen que revisar
  if (nombre === 'revisar') requestAnimationFrame(() => { ajustarLienzo(); pintar(); });
  if (nombre === 'tipo' && cap.mensajeTipo) decir(cap.mensajeTipo, 'contento');
  else if (nombre === 'datos' && cap.modulo?.id === 'carta.restaurante') decir('Puedo leer la carta de la foto: pulsa «Rellenar desde la foto». Luego revísala.', 'feliz');
  else if (MENSAJE_PASO[nombre]) decir(MENSAJE_PASO[nombre], 'feliz');
}

/** ¿Hace falta la pantalla final? Solo para marcar que se ha revisado la imagen (con foto y fuera del modo de pruebas); si no, estaría vacía. */
const hayRevisionFinal = () => cap.paginas.length > 0 && !pruebas();
/** El paso desde el que se publica directamente: el último del recorrido cuando no hay pantalla final. */
const publicaDesde = (n) => !hayRevisionFinal() && (n === 'datos' || (n === 'revisar' && cap.preelegido?.id === 'nuevo_sitio'));
function actualizarBarra() {
  const n = cap.paso;
  const directo = publicaDesde(n);
  $('#atras').hidden = n === 'foto';
  $('#siguiente').hidden = directo || n === 'publicar' || (n === 'foto' && (!cap.paginas.length || !!camara));
  $('#publicar').hidden = !(n === 'publicar' || directo);
}

async function avanzar() {
  const fallo = (t) => decir(t, 'alerta');
  switch (cap.paso) {
    case 'foto': if (!cap.paginas.length) return fallo('Primero haz una foto con la cámara.'); break;
    case 'revisar':
      if (detectandoAlguna() || cap.paginas.some((p) => !p.base)) return decir('Un momento: sigo buscando caras…', 'pensando');
      break;
    case 'tipo':
      if (!cap.modulo) return fallo('Elige qué has fotografiado.');
      if (cap.modulo.id === 'otro' && !$('#otro-etiqueta').value.trim()) return fallo('Dime en pocas palabras qué es.');
      if (cap.paginas.length > maxImagenes()) return fallo(`Este tipo admite ${maxImagenes()} imagen(es) y hay ${cap.paginas.length}: vuelve atrás y quita las que sobren.`);
      break;
    case 'donde':
      ubicacionManual();
      if (!cap.ubicacion) return fallo('Necesito la ubicación del GPS: pulsa «Actualizar ubicación».');
      if (cap.preelegido?.id === 'nuevo_sitio' && !cap.ubicacion.nombre) return fallo('Escribe el nombre del sitio tal como sale en el rótulo.');
      break;
    case 'datos': {
      if (cap.digital && !cap.extractor) return fallo('Pulsa «Rellenar desde la foto» para extraer los datos del ticket digital.');
      if (cap.extractor && !pruebas() && !$('#revisado-ext').checked) return fallo('Marca que has comprobado los datos con la foto.');
      const err = validar(cap.modulo.esquema_datos, cap.form.obtener());
      if (err.length) return fallo('Faltan datos: ' + err[0]);
      break;
    }
  }
  if (publicaDesde(cap.paso)) { // sin pantalla final: se publica desde aquí
    if (cap.paso === 'revisar') { await elegirTipo({ id: cap.preelegido.modulo }); datosEtiqueta(); const campoTipo = cap.altaTipo ? $('#datos').querySelector('[data-campo="tipo"]') : null; if (campoTipo) campoTipo.value = cap.altaTipo; $('#sitio').value = cap.nombreLugar || ''; }
    return publicarEvidencia();
  }
  let sig = PASOS[PASOS.indexOf(cap.paso) + 1];
  if (sig === 'tipo' && cap.preelegido) { // la categoría ya dice el tipo: no se pregunta
    await elegirTipo({ id: cap.preelegido.modulo });
    datosEtiqueta();
    const campoTipo = cap.preelegido.id === 'nuevo_sitio' && cap.altaTipo ? $('#datos').querySelector('[data-campo="tipo"]') : null;
    if (campoTipo) campoTipo.value = cap.altaTipo; // ya lo dijo en la pantalla previa
    sig = 'donde';
    if (cap.preelegido.id === 'nuevo_sitio') { // el alta ya tiene tipo, nombre y GPS (pantalla previa): de la foto se pasa a publicar
      $('#sitio').value = cap.nombreLugar || '';
      sig = 'publicar';
    }
  }
  irPaso(sig);
}

function retroceder() {
  if ((cap.paso === 'donde' || (cap.paso === 'datos' && cap.nombreLugar)) && cap.sinFoto) return volverACategorias();
  if ((cap.paso === 'donde' || cap.paso === 'publicar') && cap.preelegido) return irPaso('revisar');
  const i = PASOS.indexOf(cap.paso);
  if (i > 0) irPaso(PASOS[i - 1]);
}

function ajustarLienzo() {
  const c = $('#lienzo'), w = $('#editor');
  if (!c.width || !w.clientWidth || !w.clientHeight) return;
  const k = Math.min(w.clientWidth / c.width, w.clientHeight / c.height);
  c.style.width = Math.floor(c.width * k) + 'px';
  c.style.height = Math.floor(c.height * k) + 'px';
}

// ---- cámara en directo (análisis en el dispositivo)
let camara = null, camaraExtra = false, ultimoAnalisis = null;
function cerrarCamara() {
  camara?.detener();
  camara = null;
  ultimoAnalisis = null;
  $('#camara').hidden = true;
  $('#pista').hidden = true;
  // la rejilla vuelve solo si no hay otra pantalla de captura abierta (alta de sitio, toque rápido, asistente con fotos)
  $('#inicio-captura').hidden = !$('#nuevo-sitio').hidden || !$('#rapida').hidden || cap.paginas.length > 0 || cap.sinFoto || cap.paso !== 'foto';
  actualizarBarra();
}

async function abrirCamara(extra) {
  if (camara) return;
  if (!camaraDisponible()) return decir('Este navegador no me deja usar la cámara (hace falta HTTPS y darle permiso). Sin cámara no se puede capturar.', 'alerta');
  if (extra && cap.paginas.length >= maxImagenes()) return aviso(`Este tipo admite como máximo ${maxImagenes()} imagen(es).`, 'error');
  // Sin ubicación no hay captura: se pide antes de abrir la cámara (y se refresca al disparar).
  decir('Un momento: busco tu ubicación…', 'pensando');
  try { await ubicar(); } catch (e) { return decir(`Necesito tu ubicación para capturar (${e.message}). Actívala en el navegador y vuelve a intentarlo.`, 'alerta'); }
  camaraExtra = extra;
  $('#camara').hidden = false;
  $('#inicio-captura').hidden = true;
  $('#disparar').disabled = true;
  decir('Preparando mis ojos… un momento.', 'pensando');
  irPaso('foto');
  try {
    camara = await abrirCam($('#video'), alAnalizar);
    $('#disparar').disabled = false; // el disparador no espera al análisis en directo: la anonimización final se hace sobre la foto
    actualizarBarra();
  } catch (e) {
    cerrarCamara();
    decir(`No pude abrir la cámara (${e.message}). Revisa el permiso de cámara del navegador.`, 'alerta');
  }
}

function alAnalizar(s) {
  if (!camara) return;
  if (s.error) return decir('El análisis en directo no está disponible (' + s.error + '). Puedes seguir igualmente: las caras se tapan después.', 'alerta');
  ultimoAnalisis = s;
  $('#disparar').disabled = false; // nunca se bloquea: las caras se tapan después, en la foto
  decir(s.mensaje, s.estado);
  const pista = $('#pista');
  pista.hidden = !(s.pista && !camaraExtra && !cap.preelegido); // con categoría elegida no se sugiere tipo
  if (s.pista) pista.textContent = s.pista.motivo;
  const c = $('#overlay');
  if (c.width !== s.ancho) { c.width = s.ancho; c.height = s.alto; }
  const g = c.getContext('2d');
  g.clearRect(0, 0, c.width, c.height);
  g.lineWidth = Math.max(3, s.ancho / 250);
  const caja = (b, color, texto) => { g.strokeStyle = color; g.strokeRect(b.x, b.y, b.w, b.h); g.fillStyle = color; g.font = `${Math.round(s.ancho / 38)}px system-ui`; g.fillText(texto, b.x + 4, Math.max(14, b.y - 6)); };
  for (const o of s.objetos) if (o.categoria === 'person') caja(o, '#ffb020', 'persona'); else if (['car', 'truck', 'bus', 'motorcycle'].includes(o.categoria)) caja(o, '#ffe14d', 'vehículo');
  // Sin pixelar en directo (molestaba): las caras se tapan al revisar la foto, antes de publicar.
}

async function disparar() {
  if (!camara) return;
  const pista = camaraExtra ? null : ultimoAnalisis?.pista;
  try {
    const archivo = await camara.foto();
    try { await ubicar(); } catch (e) { return decir(`Se me ha perdido la ubicación (${e.message}). Inténtalo de nuevo.`, 'alerta'); }
    if (!camaraExtra) fijarFecha();
    cerrarCamara();
    await procesarArchivo(archivo, camaraExtra, pista);
  } catch (e) { decir('No pude capturar: ' + e.message, 'alerta'); }
}

async function iniciarCaptura() {
  cap.catalogo = (await indice()).modulos.filter((m) => MODULOS_MVP.includes(m.id) && m.id !== 'otro');
  pintarTipos([]);
  $('#otro-etiqueta').addEventListener('input', () => { if (cap.modulo?.id === 'otro') sincronizarOtro(); });
  mascotaGrande = crearMascota(86);
  $('#mascota-grande').append(mascotaGrande);
  $('#rapida-publicar').addEventListener('click', publicarRapida);
  $('#rapida-cancelar').addEventListener('click', () => cerrarRapida(false));
  gestosAlta();
  $('#nivel-atras').addEventListener('click', atrasNivel);
  $('#sitio').addEventListener('input', ubicacionManual);
  $('#como-foto').addEventListener('click', iniciarConFoto);
  $('#como-mano').addEventListener('click', iniciarManual);
  $('#como-digital').addEventListener('click', () => $('#archivo-digital').click()); // el selector debe abrirse dentro del gesto del toque
  $('#archivo-digital').addEventListener('change', alElegirDocumento);
  pintarCategorias();
  $('#cerrar-camara').addEventListener('click', () => { cerrarCamara(); decir('Vale. Cuando quieras, abre la cámara.', 'feliz'); });
  $('#disparar').addEventListener('click', disparar);
  document.addEventListener('visibilitychange', () => { if (document.hidden) cerrarCamara(); });
  $('#anadir-pagina').addEventListener('click', () => abrirCamara(true));
  $('#quitar-pagina').addEventListener('click', quitarPagina);
  $('#usar-gps').addEventListener('click', () => ubicar().catch((e) => decir('No pude obtener la ubicación: ' + e.message, 'alerta')));
  $('#deshacer').addEventListener('click', () => {
    if (!pag()) return;
    const i = pag().regiones.map((r) => !r.auto).lastIndexOf(true);
    if (i < 0) return aviso('Las caras detectadas automáticamente no se pueden destapar.', 'error');
    pag().regiones.splice(i, 1);
    pintar();
  });
  for (const b of document.querySelectorAll('[data-herr]')) b.addEventListener('click', () => {
    cap.tipoHerramienta = b.dataset.herr;
    for (const o of document.querySelectorAll('[data-herr]')) o.setAttribute('aria-pressed', String(o === b));
  });
  $('#publicar').addEventListener('click', () => (cap.paso === 'publicar' ? publicarEvidencia() : avanzar()));
  $('#siguiente').addEventListener('click', avanzar);
  $('#atras').addEventListener('click', retroceder);
  new ResizeObserver(ajustarLienzo).observe($('#editor'));
  irPaso('foto');
  $('#btn-extraer').addEventListener('click', extraerDatos);
  $('#cancelar-extraccion').addEventListener('click', () => { extId++; $('#leyendo').hidden = true; $('#datos').inert = false; $('#extraer').inert = false; document.querySelector('.barra-pasos').inert = false; $('#btn-extraer').disabled = false; $('#estado-extraer').textContent = 'Lectura cancelada.'; decir('Vale, lo dejamos. Puedes rellenarlo a mano.', 'feliz'); });
  fijarFecha();
  prepararLienzo();
}

/** Lista de tipos: primero lo que sugiere el modelo (si lo hay), luego el resto y «otra cosa». */
function pintarTipos(sugerencias, descripcion = '') {
  const grupo = $('#tipos');
  vaciar(grupo);
  if (!sugerencias.length && cap.pista) sugerencias = [{ modulo: cap.pista.modulo, motivo: cap.pista.motivo + ' · lo vi con la cámara' }];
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
  cap.form = formularioDatos(m.esquema_datos);
  $('#extraer').hidden = cap.sinFoto || !['carta.restaurante', 'supermercado.precios', 'restaurante.ticket', 'horario'].includes(m.id); // extractor de productos, precios y horarios, solo con foto
  $('#estado-extraer').textContent = '';
  $('#datos').replaceChildren(cap.form.nodo);
  const prec = m.perfil_privacidad.precision_ubicacion_m ?? 100;
  $('#precision').textContent = `Se publicará tu posición redondeada a ${prec} m.`;
  pintarPaginas();
  if (cap.ubicacion) ubicacionManual();
}

async function procesarArchivo(archivo, extra, pista) {
  if (extra && cap.paginas.length >= maxImagenes()) return aviso(`Este tipo admite como máximo ${maxImagenes()} imagen(es).`, 'error');
  const nombre = extra ? `página ${cap.paginas.length + 1}` : 'foto';
  if (!extra) {
    // Foto nueva: se empieza de cero (las detecciones de las anteriores quedan invalidadas).
    cap.token++;
    cap.pista = pista;
    cap.paginas = [];
    cap.modulo = null;
    cap.form = null;
    cap.mensajeTipo = '';
    $('#otro-campo').hidden = true;
    pintarTipos([]);
  }
  const p = { base: null, regiones: [], primerPlano: false, detectando: true, detector: 'auto' };
  cap.paginas.push(p);
  cap.idx = cap.paginas.length - 1;
  const viva = () => cap.paginas.includes(p); // si se quitó o se reinició, se abandona
  pintarPaginas();
  $('#estado-foto').textContent = `Preparando la ${nombre}…`;
  decir('Mirando con calma…', 'pensando');
  try {
    const base = await cargarImagen(archivo, cap.digital ? LADO_DIGITAL : undefined);
    if (!viva()) return;
    p.base = base;
    irPaso('revisar');
    if (!extra) $('#estado-tipo').textContent = 'Si hay un modelo de visión, te propondrá opciones cuando acabe de buscar caras.';
    pintar();
    if (cap.digital) {
      // Un documento digital (ticket en PDF o captura) no es una foto de gente: el detector confunde columnas de cifras con caras y las pixela sin poder destaparlas.
      // Solo revisión manual, y así se declara en el registro (`detector_version: manual`).
      p.detector = 'manual';
      $('#estado-foto').textContent = 'Es un documento digital: no busco caras (el detector confunde las cifras con caras). Tapa a mano tu nombre, el número de tarjeta, el CIF o cualquier dato personal.';
      decir('Revisa el ticket y tapa a mano lo personal: nombre, tarjeta, CIF…', 'feliz');
      p.detectando = false;
      pintar();
      return;
    }
    $('#estado-foto').textContent = `Buscando caras en tu móvil (nada se envía)… no se puede publicar hasta que acabe.`;
    try {
      const { regiones, primerPlano, completo } = await detectarCaras(base);
      if (!viva()) return;
      p.regiones.push(...regiones);
      p.primerPlano = primerPlano;
      $('#estado-foto').textContent = regiones.length
          ? `Se taparon ${regiones.length} cara(s). Revisa el resultado: el detector no ve caras pequeñas, de perfil o tapadas. Tapa a mano esas, y las matrículas, carteles o nombres.`
          : 'No se detectaron caras, pero el detector puede fallar (caras pequeñas, de perfil o tapadas). Revisa la imagen y tapa a mano lo que haga falta, incluidas matrículas, carteles y nombres.';
      if (!completo) $('#estado-foto').textContent += ' No me ha dado tiempo a buscar las caras más pequeñas: míralas tú con más cuidado.';
      decir(regiones.length ? `He tapado ${regiones.length} cara(s). Revisa y tapa a mano lo que falte.` : 'Listo. Revisa que no se vea nada personal (matrículas, nombres…).', 'feliz');
    } catch (e) {
      if (!viva()) return;
      p.detector = 'manual'; // se declarará tal cual en el registro
      decir('No he podido cargar el detector de caras: tapa tú a mano cualquier cara.', 'alerta');
      $('#estado-foto').textContent = 'No se pudo cargar el detector de caras (' + e.message + '). Solo revisión manual: tapa a mano cualquier cara.';
      aviso('Sin detector automático: la revisión manual es obligatoria y así se declarará.', 'error');
    }
    if (viva()) pintar();
    if (!extra) {
      if (viva()) sugerirTipo(cap.token); // sin await: no bloquea nada
      else $('#estado-tipo').textContent = '';
    }
  } catch (e) {
    if (viva()) {
      $('#estado-foto').textContent = 'No se pudo leer la imagen: ' + e.message;
      if (!p.base) cap.paginas.splice(cap.paginas.indexOf(p), 1), (cap.idx = Math.max(0, cap.paginas.length - 1));
    }
  } finally {
    p.detectando = false;
    pintarPaginas();
  }
}

/** Botones de página, «añadir» (si el tipo admite más imágenes) y «quitar». */
function pintarPaginas() {
  const n = cap.paginas.length;
  const puedeMas = !!cap.modulo && n > 0 && n < maxImagenes();
  $('#paginas').hidden = !(n > 1 || puedeMas);
  const lista = $('#lista-paginas');
  vaciar(lista);
  if (n > 1) cap.paginas.forEach((q, i) => lista.append(el('button', { type: 'button', class: 'secundario', 'aria-pressed': String(i === cap.idx), onclick: () => { cap.idx = i; pintarPaginas(); pintar(); } }, `Página ${i + 1}` + (q.primerPlano ? ' ⚠' : ''))));
  $('#anadir-pagina').hidden = !puedeMas;
  $('#quitar-pagina').hidden = n < 2;
  if (cap.modulo && n > maxImagenes()) $('#estado-foto').textContent = `Este tipo admite ${maxImagenes()} imagen(es) y hay ${n}: quita las que sobren.`;
}

function quitarPagina() {
  if (cap.paginas.length < 2) return;
  cap.paginas.splice(cap.idx, 1);
  cap.idx = Math.min(cap.idx, cap.paginas.length - 1);
  pintarPaginas();
  pintar();
}

function pintar() {
  const p = pag();
  if (!p?.base) return;
  const out = renderizar(p.base, p.regiones);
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
  c.addEventListener('pointerdown', (e) => { if (!pag()?.base) return; c.setPointerCapture(e.pointerId); ini = punto(e); });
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
    if (r.w > 6 && r.h > 6 && pag()) pag().regiones.push(r);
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
    if (cap.paso === 'tipo') decir('Pensando qué puede ser esto… ya puedes elegir tú mientras tanto.', 'pensando');
    const r = await clasificarConVision(vision, renderizar(cap.paginas[0].base, cap.paginas[0].regiones), cap.catalogo);
    if (miToken !== cap.token) return;
    const elegido = document.querySelector('#tipos input:checked');
    if (elegido) { estado.textContent = ''; return; } // la persona ya eligió: no se le cambia la lista
    pintarTipos(r.sugerencias, r.descripcion);
    cap.mensajeTipo = r.sugerencias.length ? 'Creo que puede ser una de estas. ¿Cuál es?' : 'No lo tengo claro. Elige qué has fotografiado.';
    if (cap.paso === 'tipo') decir(cap.mensajeTipo, 'contento');
    estado.textContent = r.sugerencias.length
      ? `${r.descripcion ? r.descripcion + ' ' : ''}Opciones propuestas arriba; elige una o describe otra cosa.`
      : 'No hay una propuesta clara. Elige qué has fotografiado.';
  } catch (e) {
    if (miToken === cap.token) estado.textContent = 'No se pudo analizar la foto (' + e.message + '). Elige qué has fotografiado.';
  }
}

let extId = 0;
async function extraerDatos() {
  if (cap.modulo?.id === 'horario') return extraerHorario();
  const real = $('#estado-extraer'), boton = $('#btn-extraer');
  // El texto de progreso se ve también sobre la animación de «leyendo».
  const estado = { set textContent(t) { real.textContent = t; $('#leyendo-texto').textContent = t; }, get textContent() { return real.textContent; } };
  const miExt = ++extId;
  const caducada = () => miToken !== cap.token || miExt !== extId;
  if (!cap.paginas.length || cap.paginas.some((p) => !p.base)) return (estado.textContent = 'Primero haz o elige la foto de la carta.');
  if (detectandoAlguna()) return (estado.textContent = 'Espera a que termine la búsqueda de caras.');
  if (cap.form.tieneDatos('items') && !confirm('Ya has escrito productos. ¿Reemplazarlos por lo que se lea de la foto?')) return;
  const miToken = cap.token;
  boton.disabled = true;
  $('#datos').inert = true; $('#extraer').inert = true; document.querySelector('.barra-pasos').inert = true;
  $('#leyendo').hidden = false;
  estado.textContent = 'Leyendo la carta…';
  decir('Leyendo la carta… esto puede tardar un poco.', 'pensando');
  try {
    // Siempre sobre las imágenes YA anonimizadas (las mismas que se publicarían), página a página.
    const lienzos = cap.paginas.map((p) => renderizar(p.base, p.regiones));
    const cfg = ajustes().vision || {};
    estado.textContent = 'Buscando un modelo de visión…';
    const vision = await detectarVision(cfg);
    if (caducada()) return;
    if (vision && !esLocal(vision.url) && !confirm(`Las imágenes anonimizadas se enviarán a ${vision.url} para leerlas. ¿Continuar?`)) return;
    const todos = [];
    let moneda = null, motor = '', totalLeido = null, servicioLeido = null;
    const esTicket = cap.modulo?.id === 'restaurante.ticket';
    for (const [i, lienzo] of lienzos.entries()) {
      const donde = lienzos.length > 1 ? ` (página ${i + 1} de ${lienzos.length})` : '';
      let r = null;
      if (vision) {
        estado.textContent = `Leyendo la carta${donde} con ${vision.modelo}… (puede tardar un minuto)`;
        try { r = await extraerConVision(vision, lienzo); } catch (e) { estado.textContent = 'El modelo de visión falló (' + e.message + '). Probando OCR en el móvil…'; }
      }
      if (!r || !r.items.length) {
        estado.textContent = `Leyendo la carta${donde} en tu móvil (la primera vez descarga unos 10 MB)…`;
        r = await extraerConOcr(lienzo, (m) => { if (m.status === 'recognizing text') estado.textContent = `Leyendo ${esTicket ? 'el ticket' : 'la carta'}${donde} en tu móvil… ${Math.round(m.progress * 100)} %`; }, esTicket ? parsearTicket : undefined, { digital: cap.digital });
        if (r.totalLeido) totalLeido = r.total;
        if (r.servicio != null) servicioLeido = r.servicio;
      }
      if (caducada()) return;
      moneda ||= r.moneda;
      motor = motor || r.motor;
      // Una misma línea puede salir en dos páginas (solapadas): no se repite.
      for (const it of r.items) if (!todos.some((x) => x.nombre.toLowerCase() === it.nombre.toLowerCase() && x.precio === it.precio)) todos.push(it);
    }
    if (!todos.length) return (estado.textContent = 'No se pudo leer ningún producto con precio. Hazla más de cerca y recta, o escribe los datos a mano.');
    // El extractor lee «carta»; cada módulo admite solo sus campos (supermercado y ticket no tienen categoría ni descripción).
    const props = cap.modulo?.esquema_datos?.properties ?? {};
    const permitidos = Object.keys(props.items?.items?.properties ?? { nombre: 1, precio: 1 });
    const lineas = todos.map((it) => Object.fromEntries(Object.entries(it).filter(([k]) => permitidos.includes(k))));
    cap.form.rellenar({ moneda: moneda || 'EUR', items: lineas, ...('total' in props ? { total: totalLeido ?? Math.round(todos.reduce((t, i) => t + i.precio, 0) * 100) / 100 } : {}), ...(servicioLeido != null && 'propina_o_servicio' in props ? { propina_o_servicio: servicioLeido } : {}) });
    cap.extractor = motor || 'extractor desconocido'; // se anota en metodo_obtencion.version_extractor
    $('#revision-extraccion').hidden = false; $('#revisado-ext').checked = false;
    decir(`Listo: he leído ${todos.length} producto(s). Revísalos antes de publicar.`, 'contento');
    estado.textContent = `${todos.length} producto(s) leídos de ${lienzos.length} imagen(es) con ${motor}. REVÍSALOS: la lectura automática se equivoca (precios, nombres, productos que faltan).`;
  } catch (e) {
    estado.textContent = 'No se pudo leer la carta: ' + e.message;
  } finally {
    if (miExt === extId) { // si se canceló o empezó otra lectura, la interfaz ya la gestiona esa otra
      boton.disabled = false;
      $('#leyendo').hidden = true;
      $('#datos').inert = false; $('#extraer').inert = false; document.querySelector('.barra-pasos').inert = false;
    }
  }
}

/** Lee el horario de la foto del cartel EN EL MÓVIL (OCR + reglas); siempre se revisa y la persona lo confirma. */
async function extraerHorario() {
  const real = $('#estado-extraer'), boton = $('#btn-extraer');
  const estado = { set textContent(t) { real.textContent = t; $('#leyendo-texto').textContent = t; }, get textContent() { return real.textContent; } };
  const miExt = ++extId, miToken = cap.token;
  const caducada = () => miToken !== cap.token || miExt !== extId;
  if (!cap.paginas.length || cap.paginas.some((p) => !p.base)) return (estado.textContent = 'Primero haz la foto del cartel del horario.');
  if (detectandoAlguna()) return (estado.textContent = 'Espera a que termine la búsqueda de caras.');
  boton.disabled = true;
  $('#revision-extraccion').hidden = true; $('#revisado-ext').checked = false;
  $('#datos').inert = true; $('#extraer').inert = true; document.querySelector('.barra-pasos').inert = true;
  $('#leyendo').hidden = false;
  estado.textContent = 'Leyendo el horario en tu móvil (la primera vez descarga unos 10 MB)…';
  decir('Leyendo el horario… nada sale de tu móvil.', 'pensando');
  try {
    // Todo en el dispositivo (OCR + reglas): la imagen anonimizada no se envía a ningún servidor.
    const lienzo = renderizar(cap.paginas[0].base, cap.paginas[0].regiones);
    const idiomas = idiomasDeZona(cap.ubicacion?.lat, cap.ubicacion?.lon); // solo se cargan los modelos de tu zona (la posición no sale del móvil)
    estado.textContent = `Leyendo el horario en tu móvil (idiomas: ${idiomas.join(', ')}; la primera vez descarga los modelos)…`;
    const r = await extraerHorarioConOcr(lienzo, (m) => { if (m.status === 'recognizing text') estado.textContent = `Leyendo el horario en tu móvil… ${Math.round(m.progress * 100)} %`; }, idiomas);
    if (caducada()) return;
    if (!r.franjas.length) return (estado.textContent = 'No pude entender el horario de la foto. Hazla más de cerca, recta y con buena luz, o escríbelo a mano.');
    cap.form.rellenar({ franjas: r.franjas, ...(r.nota ? { nota: r.nota } : {}) });
    cap.extractor = r.motor;
    $('#revision-extraccion').hidden = false;
    decir(`Listo: ${r.franjas.length} franja(s). Compruébalas con el cartel antes de seguir.`, 'contento');
    estado.textContent = `${r.franjas.length} franja(s) leídas con ${r.motor}. COMPRUÉBALAS: la lectura automática se equivoca (días, horas, tramos que faltan).`;
  } catch (e) {
    estado.textContent = 'No se pudo leer el horario: ' + e.message;
  } finally {
    if (miExt === extId) { boton.disabled = false; $('#leyendo').hidden = true; $('#datos').inert = false; $('#extraer').inert = false; document.querySelector('.barra-pasos').inert = false; }
  }
}

function reiniciarCaptura() {
  cap.token++; // invalida cualquier detección en curso
  vaciar($('#resultado'));
  cap.paginas = [];
  cap.idx = 0;
  $('#paginas').hidden = true;
  cap.mensajeTipo = '';
  cap.extractor = null;
  $('#revision-extraccion').hidden = true; $('#revisado-ext').checked = false;
  cap.modulo = null;
  cap.form = null;
  cap.sinFoto = false;
  cap.digital = false;
  cap.preelegido = null;
  cap.nombreLugar = null;
  cap.corroborar = null;
  cap.validando = null;
  cap.altaTipo = null; cap.altaSubtipo = null; ns.activo = false;
  $('#sitio').value = '';
  $('#nuevo-nombre').value = ''; // el nombre del sitio anterior no debe quedar en el siguiente alta
  nav.categoria = null;
  $('#rapida').hidden = true;
  $('#nuevo-sitio').hidden = true;
  $('#inicio-captura').hidden = !!camara;
  pintarNivel();
  $('#confirmo').checked = false;
  $('#estado-foto').textContent = 'Publicada. Para otra evidencia, abre la cámara.';
  const c = $('#lienzo');
  c.getContext('2d').clearRect(0, 0, c.width, c.height);
  irPaso('foto');
}

function fijarFecha() {
  $('#fecha-obs').value = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

/** Posición actual del GPS (obligatoria: la ubicación no se escribe a mano). */
/** GPS: el primer dato suele ser malo (antena/wifi), así que se vigila la posición y se queda con la MEJOR. Se da por buena a ≤ 20 m o a los 8 s
 * (lo que haya), y se sigue afinando hasta 40 s mientras no se publique: la ubicación se actualiza sola si mejora. */
let gpsVigia = null, gpsMejor = Infinity, ultimaPos = null; // ultimaPos: la última posición válida y cuándo se tomó
let alPosicion = null; // quien quiera ver la posición del GPS afinándose (el minimapa de un elemento)
let gpsRelevo = null; // cierra la petición anterior cuando empieza otra (si no, quedaba sin resolver y su temporizador paraba la nueva)
function ubicar() {
  const anterior = gpsRelevo;
  const promesa = new Promise((ok, ko) => {
    if (!navigator.geolocation) return ko(new Error('este navegador no ofrece geolocalización'));
    gpsMejor = Infinity;
    $('#estado-gps').textContent = 'Obteniendo posición…';
    let resuelto = false, miVigia = null;
    const fin = () => { if (miVigia != null) { navigator.geolocation.clearWatch(miVigia); if (gpsVigia === miVigia) gpsVigia = null; miVigia = null; } }; // solo el vigía de ESTA petición
    const dar = () => { if (!resuelto) { resuelto = true; ok(); } };
    const cerca = setTimeout(() => { if (gpsMejor < Infinity) dar(); }, 8000);
    const parar = setTimeout(() => { fin(); if (!resuelto) { resuelto = true; ko(new Error('no hay señal de GPS')); } }, 40000);
    gpsRelevo = (nueva) => { // la sustituye otra: se para y termina igual que la nueva (que sigue afinando la misma ubicación)
      clearTimeout(cerca); clearTimeout(parar); fin();
      if (!resuelto) { resuelto = true; nueva.then(ok, ko); }
    };
    miVigia = gpsVigia = navigator.geolocation.watchPosition(
      (p) => {
        const prec = p.coords.accuracy;
        if (prec >= gpsMejor) return;
        gpsMejor = prec;
        ultimaPos = { lat: p.coords.latitude, lon: p.coords.longitude, t: Date.now(), precision: prec };
        alPosicion?.({ lat: p.coords.latitude, lon: p.coords.longitude, precision: prec });
        $('#lat').value = p.coords.latitude.toFixed(6);
        $('#lon').value = p.coords.longitude.toFixed(6);
        $('#estado-gps').textContent = `Precisión del GPS: ${Math.round(prec)} m` + (prec > 20 ? ' (afinando…)' : '');
        ubicacionManual();
        if (prec <= 20) dar();
        if (prec <= 8) { clearTimeout(cerca); clearTimeout(parar); fin(); }
      },
      (e) => { if (e.code === 1 || !resuelto) { clearTimeout(cerca); clearTimeout(parar); fin(); $('#estado-gps').textContent = 'No se pudo obtener la posición: ' + e.message; if (!resuelto) { resuelto = true; ko(e); } } },
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 },
    );
  });
  anterior?.(promesa);
  return promesa;
}

// ------------------------------------------------------------ captura rápida por categorías (issue #6)
function tileCategoria(c) {
  const t = el('div', { class: `cat-ico fam-${COLORES[c.familia] ? c.familia : 'azul'}` }); // el color va en clases: la CSP no admite estilos en línea
  t.innerHTML = c.icono; // SVG propio de esta app (constante), nunca texto remoto
  return t;
}
const nav = { sector: null, categoria: null }; // en qué nivel de la rejilla está la captura: sectores → categorías → cómo aportar los datos
function pintarCategorias() { pintarNivel(); }
function pintarNivel() {
  const cont = $('#categorias');
  vaciar(cont);
  cont.classList.remove('raiz');
  const sector = nav.sector && sectorPorId(nav.sector), c = nav.categoria && porId(nav.categoria);
  $('#nivel-cab').hidden = !sector;
  $('#como').hidden = !c;
  $('#como-digital').hidden = $('#como-digital-nota').hidden = !c?.digital;
  cont.hidden = !!c;
  if (sector) $('#nivel-titulo').textContent = c ? c.etiqueta : sector.etiqueta;
  if (c) return decir(`${c.etiqueta}: ¿escribes los datos o los lees de una foto?`, 'feliz');
  if (sector) {
    for (const x of ordenar(sector.categorias.filter((z) => !z.fuera_captura), sumarUso(leerUso(), usoZona))) cont.append(el('button', { type: 'button', 'aria-label': x.etiqueta, onclick: () => elegirCategoria(x) }, tileCategoria(x), el('span', {}, x.etiqueta)));
    return decir(`${sector.etiqueta}: elige qué pasa.`, 'feliz');
  }
  for (const x of SECTORES.filter((z) => !z.oculto)) cont.append(el('button', { type: 'button', 'aria-label': x.etiqueta, onclick: () => { registrarUso(x.id); nav.sector = x.id; pintarNivel(); } }, tileCategoria(x), el('span', {}, x.etiqueta)));
  // Nivel raíz: primero lo que se ve en la calle y, debajo, los tipos de sitio que se pueden dar de alta
  cont.classList.add('raiz');
  const tit = (t) => el('h4', { class: 'grupo-tit' }, t);
  cont.prepend(tit('En la calle'));
  cont.append(tit('Añadir un sitio nuevo'));
  for (const t of TIPOS_SITIO) cont.append(el('button', { type: 'button', 'aria-label': `Añadir ${t.etiqueta}`, onclick: () => iniciarAlta(t) }, tileCategoria(t), el('span', {}, t.corta || t.etiqueta)));
  decir('¡Hola! ¿Qué quieres señalar? Un toque basta.', 'feliz');
}
const sumarUso = (a, b) => Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].map((k) => [k, (a[k] || 0) * 3 + (b[k] || 0)])); // lo mío pesa más que lo de la zona
function atrasNivel() {
  if (nav.categoria) nav.categoria = null; else nav.sector = null;
  pintarNivel();
}
function volverACategorias() { // cancela una aportación con datos (a mano o con foto) y vuelve a la rejilla
  nav.categoria = null;
  reiniciarCaptura();
}
// Con datos (carta, precios): la foto es una opción de tercer plano; escribirlos a mano es la otra.
function datosEtiqueta() { if (cap.preelegido?.etiqueta_dato && !$('#etiquetas').value) $('#etiquetas').value = cap.preelegido.etiqueta_dato; }
/** «Añadir un sitio»: sin foto (la prueba es que nadie lo denuncie); el nombre sale de la pantalla «dónde». */
const ALTA = { id: 'nuevo_sitio', etiqueta: 'Añadir un sitio', modulo: 'sitio.alta', aporte: 'datos', sector: null };
// Alta de un sitio, sin foto: (turismo y servicio público: primero la subcategoría), el nombre y el GPS afinándose en segundo plano.
// Dos botones abajo: ✕ cancela y ✓ confirma (solo activo con nombre y GPS <10 m).
const ns = { gpsListo: false, t0: 0, activo: false };
const PRECISION_ALTA_M = 10;
const PRECISION_PIN_M = 10; // el pin de un sitio nuevo va donde está el GPS (≤10–20 m): redondearlo a 50–100 m lo desplazaba hasta ~70 m
function iniciarAlta(tipo, subtipo = null) {
  tipo ||= tipoSitioPorId('comercio'); // (la ficha de un sitio sin tipo conocido)
  cap.preelegido = ALTA;
  cap.sinFoto = false;
  cap.altaTipo = tipo.id;
  cap.altaSubtipo = subtipo?.id ?? null;
  const primera = !ns.activo;
  Object.assign(ns, { activo: true });
  $('#inicio-captura').hidden = true;
  $('#nuevo-sitio').hidden = false;
  if (tipo.subtipos && !subtipo) { // pantalla de subcategorías antes del nombre
    $('#ns-b').hidden = true; $('#ns-sub').hidden = false;
    const rej = $('#ns-sub-rejilla'); vaciar(rej);
    for (const x of tipo.subtipos) rej.append(el('button', { type: 'button', 'aria-label': x.etiqueta, onclick: () => iniciarAlta(tipo, x) }, tileCategoria(x), el('span', {}, x.etiqueta)));
    $('#ns-ok').hidden = true;
    decir(`${tipo.corta || tipo.etiqueta}: ¿de qué tipo?`, 'feliz');
    arrancarGpsAlta();
    return;
  }
  $('#ns-sub').hidden = true; $('#ns-b').hidden = false; $('#ns-ok').hidden = false;
  $('#ns-ico').replaceWith(Object.assign(tileCategoria(subtipo || tipo), { id: 'ns-ico' }));
  if (primera || !cap.nombreLugar) $('#nuevo-nombre').value = cap.nombreLugar || $('#nuevo-nombre').value;
  decir('¿Cómo se llama?', 'feliz');
  arrancarGpsAlta();
  actualizarAlta();
}
function arrancarGpsAlta() {
  if (alPosicion) { actualizarAlta(); return; } // ya está en marcha
  ns.gpsListo = false; ns.t0 = Date.now();
  $('#ns-gps').textContent = 'Buscando GPS…'; $('#ns-gps').classList.remove('bien');
  alPosicion = (p) => {
    ns.gpsListo = p.precision < PRECISION_ALTA_M || (Date.now() - ns.t0 > 30000 && p.precision <= 20); // si no baja de 10 m en 30 s, se admite ≤20 m
    $('#ns-gps').textContent = `GPS ±${Math.round(p.precision)} m`;
    $('#ns-gps').classList.toggle('bien', ns.gpsListo);
    actualizarAlta();
  };
  if (ultimaPos && Date.now() - ultimaPos.t < 20000 && ultimaPos.precision) alPosicion(ultimaPos);
  ubicar().catch((e) => { $('#ns-gps').textContent = `Sin GPS (${e.message})`; });
}
const nombreAlta = () => $('#nuevo-nombre').value.trim().replace(/\s+/g, ' ').slice(0, 80);
const puedeConfirmarAlta = () => ns.gpsListo && nombreAlta().length >= 2 && !!cap.ubicacion;
function actualizarAlta() { $('#ns-ok').disabled = !puedeConfirmarAlta(); }
function cancelarAlta() {
  ns.activo = false; alPosicion = null;
  nav.sector = null; reiniciarCaptura();
}
async function confirmarAlta() {
  const nombre = nombreAlta();
  const t = tipoSitioPorId(cap.altaTipo);
  cap.nombreLugar = nombre;
  rapidaCat = { id: 'nuevo_sitio', etiqueta: t.corta || t.etiqueta, modulo: 'sitio.alta', aporte: 'toque', familia: t.familia, icono: t.icono, sector: null, esAlta: true };
  cap.modulo = await modulo('sitio.alta/v1');
  $('#rapida-sitio').value = nombre; $('#rapida-nota').value = '';
  vaciar($('#rapida-resultado'));
  await publicarRapida(); // si sale bien, cierra y vuelve al principio; si no, el error queda en #rapida-resultado
  const err = $('#rapida-resultado').textContent.trim();
  if (err && !$('#nuevo-sitio').hidden) aviso(err, 'error');
  else ns.activo = false;
}
function gestosAlta() {
  $('#ns-cancelar').addEventListener('click', cancelarAlta);
  $('#ns-ok').addEventListener('click', () => { if (puedeConfirmarAlta()) confirmarAlta(); });
  $('#nuevo-nombre').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('#nuevo-nombre').blur(); } });
  $('#nuevo-nombre').addEventListener('input', actualizarAlta);
  const sinSalto = () => { for (const t of [50, 250, 600]) setTimeout(() => window.scrollTo(0, 0), t); }; // iOS desplaza la página al abrir el teclado: el nombre está arriba y se vuelve al origen
  $('#nuevo-nombre').addEventListener('focus', sinSalto);
  window.visualViewport?.addEventListener('resize', () => { if (!$('#nuevo-sitio').hidden) window.scrollTo(0, 0); });
}
/** Qué datos se podrán pedir en el sitio que propone esta aportación: según su sector, o según el tipo elegido en el alta. */
const tareasDePunto = (registro) => registro.tipo === 'sitio.alta' ? (tipoSitioPorId(registro.datos?.tipo)?.tareas ?? []) : cap.preelegido?.sector;
async function iniciarConFoto() {
  cap.preelegido = porId(nav.categoria);
  cap.sinFoto = false;
  cap.digital = false;
  await abrirCamara(false);
}
/** Ticket digital (PDF o captura de pantalla): es el único caso en que se admite un archivo en vez de la cámara en directo.
 * Sigue exigiendo el GPS, pasa por el mismo anonimizado y lectura, y queda marcado como `origen: digital` (pesa menos). */
async function alElegirDocumento(e) {
  const archivo = e.target.files?.[0];
  e.target.value = ''; // permite volver a elegir el mismo archivo
  const c = porId(nav.categoria);
  if (!archivo || !c?.digital) return;
  const tipo = await tipoDeDocumento(archivo);
  if (tipo !== 'pdf' && tipo !== 'imagen') return aviso(tipo === 'grande' ? 'El archivo es demasiado grande para un ticket.' : tipo === 'vacio' ? 'El archivo está vacío.' : 'Solo se admite un PDF o una imagen (captura de pantalla).', 'error');
  cap.preelegido = c; cap.sinFoto = false; cap.digital = true;
  decir('Un momento: busco tu ubicación…', 'pensando');
  try { await ubicar(); } catch (err) { cap.digital = false; return decir(`Necesito tu ubicación (${err.message}). Actívala y vuelve a intentarlo.`, 'alerta'); }
  fijarFecha();
  let imagen = archivo;
  if (tipo === 'pdf') {
    decir('Abriendo el PDF en tu móvil…', 'pensando');
    try {
      const r = await pdfAImagen(archivo);
      imagen = r.blob;
      if (r.paginas > 1) aviso(`El PDF tiene ${r.paginas} páginas: solo se lee la primera.`);
    } catch (err) { cap.digital = false; decir('No pude leer el PDF: ' + err.message + '.', 'alerta'); return aviso('No pude leer el PDF: ' + err.message, 'error'); }
  }
  await procesarArchivo(imagen, false, null);
  if (!cap.paginas.length) cap.digital = false; // no se pudo leer la imagen: se vuelve a empezar
}
async function iniciarManual() {
  const c = porId(nav.categoria);
  cap.preelegido = c; cap.sinFoto = true; cap.digital = false;
  $('#inicio-captura').hidden = true;
  await elegirTipo({ id: c.modulo });
  datosEtiqueta();
  fijarFecha();
  if (cap.nombreLugar) { // viene de la ficha de un sitio: ya se sabe cuál es; solo hace falta el GPS y los datos
    try { await ubicar(); $('#sitio').value = cap.nombreLugar; return irPaso('datos'); } catch (e) { decir(`Necesito tu ubicación (${e.message}). Actívala y pulsa «Actualizar ubicación».`, 'alerta'); }
    return irPaso('donde');
  }
  ubicar().catch((e) => decir(`Necesito tu ubicación (${e.message}). Actívala y pulsa «Actualizar ubicación».`, 'alerta'));
  irPaso('donde');
}
/** ¿Qué tipo de sitio es un punto de la lista? Sale de sus tareas (con precios = supermercado; con carta o ticket = restaurante; el resto, negocio). */
const sectorDePunto = (p) => (p.tareas || []).includes('precio') ? 'supermercado' : (p.tareas || []).some((t) => t === 'carta' || t === 'ticket') ? 'restaurantes' : 'negocios';
const ETIQUETA_SECTOR = { supermercado: 'un supermercado', restaurantes: 'un bar o restaurante', negocios: 'un negocio' };
/** Comprueba que estás en un sitio conocido del tipo de la categoría (lista de puntos del nodo, a ≤75 m). Devuelve {poi} (al elegirlo ya sabes cuál es),
 * {error} (aquí no hay uno así) o {} si no se puede comprobar (sin lista o sin conexión: no se bloquea). Urbanismo no se comprueba: vale en cualquier sitio. */
const RADIO_COMPROBAR_M = 60, VENTAJA_M = 20; // el sitio compatible debe ser el más cercano (o estar a ≤20 m de él): en un centro comercial, el de al lado no vale
async function comprobarSitio(c) {
  const sector = sectorPorId(c.sector);
  if (!sector?.tareas?.length || cap.nombreLugar || pruebas()) return {};
  try {
    const pos = ultimaPos && Date.now() - ultimaPos.t < 180000 ? ultimaPos : await posicionActual(); // la última posición válida (si es reciente) o una nueva
    const base = (nodoActual?.url || (/^https?:$/.test(location.protocol) ? location.origin : '')).replace(/\/$/, '');
    if (!pos || !base) return {};
    const r = await fetch(`${base}/puntos?g=${celdasParaRadio(pos.lat, pos.lon, RADIO_COMPROBAR_M, 6).join(',')}`, { credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' });
    if (!r.ok) return {};
    const cerca = (await r.json()).puntos.map((p) => ({ ...p, d: distanciaM(pos, p) })).filter((p) => p.d <= RADIO_COMPROBAR_M).sort((a, b) => a.d - b.d);
    const vale = (p) => c.sector === 'negocios' || sectorDePunto(p) === c.sector; // un horario o un contacto valen para cualquier negocio
    const buenos = cerca.filter((p) => vale(p) && p.d - cerca[0].d <= VENTAJA_M);
    if (buenos.length) return { candidatos: buenos };
    if (cerca.length) return { error: `Aquí está «${cerca[0].nombre}», ${ETIQUETA_SECTOR[sectorDePunto(cerca[0])]}: no encaja con «${sector.etiqueta}». Elige la categoría que corresponde.` };
    return { error: `No conozco ${ETIQUETA_SECTOR[c.sector] ?? 'un sitio'} a menos de ${RADIO_COMPROBAR_M} m. Si estás en uno nuevo, añádelo primero con «Añadir un sitio».` };
  } catch { return {}; }
}
let rapidaCat = null;
async function elegirCategoria(c) {
  const lugar = await comprobarSitio(c);
  if (lugar.error) { decir(lugar.error, 'alerta'); return aviso(lugar.error, 'error'); }
  if (lugar.candidatos) { // se pregunta SIEMPRE: «¿estás en X?» (los más cercanos primero); si no es ninguno, hay que añadir el sitio
    const si = lugar.candidatos.find((p) => confirm(`¿Estás en «${p.nombre}» (a ${Math.round(p.d)} m de tu última posición)?`));
    if (!si) { const t = 'Entonces no es un sitio que conozca aquí. Si estás en uno nuevo, añádelo primero con «Añadir un sitio».'; decir(t, 'alerta'); return aviso(t, 'error'); }
    cap.nombreLugar = si.nombre; $('#sitio').value = si.nombre; decir(`Perfecto: «${si.nombre}».`, 'feliz');
  }
  registrarUso(c.id);
  if (c.solo_manual) { nav.categoria = c.id; return iniciarManual(); } // datos que no se leen de una foto (contacto): directo al formulario
  if (c.aporte !== 'toque') { nav.categoria = c.id; return pintarNivel(); } // con datos: preguntar cómo (a mano o con foto)
  return abrirRapida(c);
}
async function abrirRapida(c) {
  rapidaCat = c;
  cap.modulo = await modulo(`${c.modulo}/v1`); // la precisión de la ubicación sale del módulo
  $('#inicio-captura').hidden = true;
  $('#rapida').hidden = false;
  vaciar($('#rapida-ico')); $('#rapida-ico').replaceWith(Object.assign(tileCategoria(c), { id: 'rapida-ico' }));
  $('#rapida-etiqueta').textContent = c.etiqueta;
  $('#rapida-nota').value = '';
  const selTipo = $('#rapida-tipo');
  vaciar(selTipo);
  selTipo.hidden = !c.opciones;
  for (const [v, t] of c.opciones || []) selTipo.append(el('option', { value: v }, t));
  // Un elemento (banco, fuente, farola, contenedor…) se crea con un solo gesto: minimapa con la posición y su precisión, y «Confirmar» cuando baja de 20 m. Sin nombre ni nota: eso se añade después, dentro del elemento.
  const elemento = ((c.modulo === 'lugar.publico' || c.modulo === 'contenedor') && !c.aviso_temporal) || !!c.esAlta; // una calle cortada es un aviso, no un elemento
  $('#rapida-sitio').value = cap.nombreLugar || ''; // desde la ficha de un sitio ya se sabe cuál es
  $('#rapida-sitio').hidden = elemento || !!cap.nombreLugar;
  $('#rapida-etiqueta').textContent = c.etiqueta;
  $('#rapida-nota').hidden = elemento;
  $('#rapida-nota').placeholder = c.nota_obligatoria ? 'Describe qué pasa (obligatorio)' : 'Nota (opcional)';
  $('#rapida-publicar').textContent = elemento ? 'Confirmar' : 'Publicar';
  $('#rapida-mapa').hidden = !elemento;
  alPosicion = null; vis.miniMapa?.destruir(); vis.miniMapa = null;
  $('#rapida-etiqueta').textContent = c.etiqueta + (cap.nombreLugar ? ` · ${cap.nombreLugar}` : '');
  vaciar($('#rapida-resultado'));
  $('#rapida-publicar').disabled = true;
  decir(c.esAlta ? 'Ponte en la puerta del sitio y confirma cuando el GPS afine: no hace falta nada más.' : `${c.etiqueta}: te ubico y publicas con un toque.`, 'feliz');
  if (elemento) {
    $('#rapida-mapa-lienzo').dataset.clave = '';
    const mapa = crearMapa($('#rapida-mapa-lienzo'), { urlTesela, centro: { lat: 41.41, lon: -4.59 }, z: 18 });
    vis.miniMapa = mapa; let centrado = false;
    alPosicion = (p) => {
      if (!centrado || p.precision <= 20) { mapa.centrar(p.lat, p.lon, p.precision > 60 ? 17 : 19); centrado = true; }
      mapa.ponerYo(p);
      const bien = p.precision <= 20;
      $('#rapida-publicar').disabled = !bien;
      $('#rapida-gps').textContent = bien ? `Precisión ${Math.round(p.precision)} m: ya puedes confirmar.` : `Precisión ${Math.round(p.precision)} m: espera a que baje de 20 m…`;
    };
    if (ultimaPos && Date.now() - ultimaPos.t < 20000 && ultimaPos.precision) alPosicion(ultimaPos);
  }
  ubicar().then(() => { if (!elemento) $('#rapida-publicar').disabled = !cap.ubicacion; if (!elemento) $('#rapida-gps').textContent = $('#estado-gps').textContent; })
    .catch((e) => { $('#rapida-gps').textContent = `Necesito tu ubicación (${e.message}). Actívala y vuelve a intentarlo.`; });
  $('#rapida-gps').textContent = 'Obteniendo posición…';
}
/** Avería de un elemento ya creado (contenedor, banco, fuente, papelera, parque…): hay que estar junto a él; se publica como «Desperfecto» con una nota que lo nombra. */
async function marcarAveria(r, titulo, incidencia = 'roto', detalle = '') {
  const pos = miPosicion();
  if (!pos || !r.ubicacion || distanciaM(pos, r.ubicacion) > 100) return aviso(`Tienes que estar junto a «${titulo}» (a menos de 100 m) para marcar una avería.`, 'error');
  ir('capturar');
  await elegirCategoria(porId(incidencia));
  $('#rapida-nota').value = `Avería: ${titulo}${detalle ? ` · ${detalle}` : ''}`.slice(0, 200);
}
/** Qué averías se pueden marcar en cada elemento: [incidencia, texto del botón]. */
const AVERIAS = { contenedores: [['contenedor', 'Lleno'], ['roto', 'Roto']], farola: [['iluminacion', 'No alumbra'], ['roto', 'Rota']], semaforo_elemento: [['semaforo', 'No funciona'], ['roto', 'Dañado']] };
function cerrarRapida(publicada) {
  rapidaCat = null; alPosicion = null; vis.miniMapa?.destruir(); vis.miniMapa = null;
  if (publicada) nav.sector = null; // tras publicar se vuelve al principio; al cancelar, a las categorías del sector
  reiniciarCaptura();
}
async function publicarRapida() {
  if (cap.ocupado || !rapidaCat || !cap.ubicacion) return;
  const out = $('#rapida-resultado');
  vaciar(out);
  cap.ocupado = true; $('#rapida-publicar').disabled = true;
  try {
    const cfg = ajustes();
    const m = cap.modulo;
    if (!cfg.relays.length) throw new Error('Configura al menos un relay en Ajustes.');
    const ahora = new Date();
    const { sk, pub } = claveParaEvidencia(ahora.getTime());
    const nota = $('#rapida-nota').value.trim();
    if (rapidaCat.nota_obligatoria && nota.length < 5) throw new Error('Describe el desperfecto en pocas palabras (obligatorio).');
    const registro = {
      version_nucleo: VERSION_NUCLEO, tipo: m.id, esquema_ref: `${m.id}/v${m.version}`, autor: pub,
      creado: ahora.toISOString(), fecha_observacion: ahora.toISOString(),
      valido_hasta: new Date(ahora.getTime() + (rapidaCat.caducidad_dias ?? m.caducidad_dias) * 86400000).toISOString(),
      ubicacion: { ...cap.ubicacion, ...($('#rapida-sitio').value.trim() ? { nombre: $('#rapida-sitio').value.trim().slice(0, 80) } : {}) },
      privacidad: { riesgo: 'bajo', pii_detectado: { caras: 0, matriculas: 0, texto_personal: false }, detector_version: 'ninguno', revision_humana: 'no_necesaria' },
      licencia: cfg.licencia, metodo_obtencion: { metodo: 'manual' },
      datos: rapidaCat.esAlta ? { tipo: cap.altaTipo, ...(cap.altaSubtipo ? { subtipo: cap.altaSubtipo } : {}) } : { categoria: rapidaCat.opciones ? $('#rapida-tipo').value : rapidaCat.id, ...(nota ? { nota } : {}) }, etiquetas: [m.id],
    };
    const errDatos = validar(m.esquema_datos, registro.datos);
    if (errDatos.length) throw new Error('Datos no válidos: ' + errDatos.join('; '));
    registro.firma = firmarRegistro(registro, sk);
    const errReg = validar(await esquema('evidencia'), registro);
    if (errReg.length) throw new Error('El registro no cumple el esquema: ' + errReg.join('; '));
    const params = { kind: KIND.evidencia, content: JSON.stringify(registro), tags: [['t', registro.tipo], ...etiquetasG(registro.ubicacion.lat, registro.ubicacion.lon), ['moondo', VERSION_NUCLEO]], skHex: sk };
    const esElemento = (m.id === 'lugar.publico' || m.id === 'contenedor') && !rapidaCat.aviso_temporal; // (el alta de un sitio no abre ficha de elemento)
    const sectorPunto = rapidaCat.esAlta ? (tipoSitioPorId(cap.altaTipo)?.tareas ?? []) : rapidaCat.sector;
    const tLocal = (esElemento || rapidaCat.esAlta) ? await analizar(crearEvento(params), [], cfg) : null; // para abrir su ficha al instante, aunque el envío sea diferido
    if (!pruebas()) {
      const destinos = elegirDiversos(await nodosVivos(), { n: 3 });
      if (!destinos.length) throw new Error('No hay nodos de operadores de confianza a los que enviar de forma anónima.');
      const pp = await paramsPunto(registro.ubicacion, sectorPunto, sk, pub);
      await programarEnvio({ eventos: destinos.flatMap((n) => [params, ...(pp ? [pp] : [])].map((p) => ({ destino: { url: n.url, clave: n.clave }, params: p }))) });
      aviso('Programada: saldrá de forma anónima.');
    } else {
      const { resultados: res } = await publicarMinando(cfg.relays, params);
      const ok = res.filter((r) => r.ok).length;
      if (!ok) throw new Error('No se pudo publicar en ningún relay.');
      const pp = await paramsPunto(registro.ubicacion, sectorPunto, sk, pub);
      if (pp) publicarMinando(cfg.relays, pp).catch(() => {});
      aviso(`Publicada en ${ok} de ${res.length} relay(s).`);
    }
    await corroborarSiProcede(registro);
    decir('¡Gracias! Otras personas la confirmarán o dirán que ya no está.', 'contento');
    cap.ocupado = false;
    const poiNuevo = rapidaCat.esAlta ? { nombre: registro.ubicacion.nombre, lat: registro.ubicacion.lat, lon: registro.ubicacion.lon, tareas: sectorPunto } : null;
    cerrarRapida(true);
    if (poiNuevo && tLocal?.id) { vis.extra = [tLocal]; vis.modoElegido = true; verFichaPoi(poiNuevo); return; } // un sitio recién creado lleva a su ficha: ahí se añaden horario, contacto, carta…
    if (tLocal?.id) { vis.extra = [tLocal]; vis.abrirId = tLocal.id; vis.modoElegido = true; ir('explorar'); mostrarModo('tarjetas'); } // un elemento recién creado lleva a su ficha: ahí se marca una avería, se confirma, etc.
  } catch (e) {
    out.append(el('p', { class: 'error' }, e.message));
    $('#rapida-publicar').disabled = false;
  } finally { cap.ocupado = false; }
}

function ubicacionManual() {
  const num = (s) => (/^\s*-?\d+([.,]\d+)?\s*$/.test(s) ? parseFloat(s.replace(',', '.')) : NaN);
  const lat = num($('#lat').value), lon = num($('#lon').value);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) { cap.ubicacion = null; return; }
  const prec = cap.preelegido?.id === 'nuevo_sitio' ? PRECISION_PIN_M : (cap.modulo?.perfil_privacidad.precision_ubicacion_m ?? 100);
  const sitio = ($('#sitio').value.trim() || cap.nombreLugar || '').slice(0, 80);
  cap.ubicacion = { ...redondearUbicacion(lat, lon, prec), ...(sitio ? { nombre: sitio } : {}) };
  $('#publicada').textContent = `Posición publicada: ${cap.ubicacion.lat}, ${cap.ubicacion.lon} (±${prec} m)`;
}

async function publicarEvidencia() {
  if (cap.ocupado) return;
  const out = $('#resultado');
  vaciar(out);
  const fallo = (t) => { out.append(el('p', { class: 'error' }, t)); decir(t, 'alerta'); aviso(t, 'error'); }; // la pantalla final puede no existir: el aviso se ve siempre
  const m = cap.modulo;
  if (!m) return fallo('Elige qué has fotografiado.');
  if (detectandoAlguna()) return fallo('Espera: aún se está buscando caras en la foto.');
  if ((!cap.paginas.length && !cap.sinFoto) || cap.paginas.some((p) => !p.base)) return fallo('Falta la foto.');
  if (!cap.paginas.length && (m.captura?.imagen ?? 'obligatoria') === 'obligatoria') return fallo('Este tipo exige foto.');
  if (cap.paginas.length > maxImagenes()) return fallo(`Este tipo admite ${maxImagenes()} imagen(es) y hay ${cap.paginas.length}: quita las que sobren.`);
  if (!cap.ubicacion) return fallo('Falta la ubicación.');
  if (cap.digital && !cap.extractor) return fallo('Con un ticket digital hay que pulsar «Rellenar desde la foto» para extraer sus datos (se marca como digital); si prefieres escribirlos a mano, usa «Escribir los datos».');
  if (cap.paginas.length && !pruebas() && !$('#confirmo').checked) return fallo('Marca que has revisado la imagen.');
  const cfg = ajustes();
  if (!cfg.relays.length) return fallo('Configura al menos un relay en Ajustes.');
  const externos = cfg.relays.filter((u) => !esLocal(u));
  if (externos.length && !pruebas() && !confirm(`Vas a publicar en servidores públicos:\n\n${externos.join('\n')}\n\nLos datos serán públicos y no se podrán borrar de forma fiable. La foto NO se sube: se descarta en tu móvil y solo se publica su huella (hash). ¿Continuar?`)) return;

  cap.ocupado = true;
  $('#publicar').disabled = true;
  try {
    const piis = cap.paginas.map((p) => resumenPii(p.regiones));
    const pii = { caras: piis.reduce((s, x) => s + x.caras, 0), matriculas: piis.reduce((s, x) => s + x.matriculas, 0), texto_personal: piis.some((x) => x.texto_personal) };
    const blobs = [];
    for (const p of cap.paginas) {
      const b = await exportar(renderizar(p.base, p.regiones));
      blobs.push({ blob: b, hash: sha256Hex(new Uint8Array(await b.arrayBuffer())) });
    }
    if (new Set(blobs.map((b) => b.hash)).size !== blobs.length) throw new Error('Hay dos páginas idénticas: quita la repetida.');
    const { sk, pub } = claveParaEvidencia(new Date($('#fecha-obs').value || Date.now()).getTime()); // clave de sesión: 1 h desde la primera foto (issue #3)
    // Minimización de datos (issue #1): la foto sirvió para leer los datos en este móvil y aquí termina; no se sube a ningún nodo.
    // Solo se publica su huella (hash), que prueba qué firmó la persona sin poder reconstruirla.
    const refImagen = (b) => ({ hash_sha256: b.hash, mime: b.blob.type, bytes: b.blob.size, anonimizada: true, descartada: true });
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
      ...(blobs.length ? { imagen: refImagen(blobs[0]) } : {}),
      captura: { ediciones_declaradas: [...(cap.paginas.length && cap.paginas.every((p) => p.detector === 'auto') ? ['difuminado_automatico'] : []), ...(cap.paginas.some((p) => p.regiones.some((r) => !r.auto)) ? ['difuminado_manual'] : [])], app_version: VERSION_APP },
      privacidad: {
        riesgo: riesgoEfectivo('bajo', m.perfil_privacidad.riesgo_base, pii),
        pii_detectado: pii,
        detector_version: !cap.paginas.length ? 'ninguno' : cap.paginas.every((p) => p.detector === 'auto') ? DETECTOR_VERSION : DETECTOR_MANUAL,
        revision_humana: riesgoEfectivo('bajo', m.perfil_privacidad.riesgo_base, pii) === 'bajo' ? 'no_necesaria' : 'pendiente',
      },
      licencia: cfg.licencia,
      metodo_obtencion: cap.extractor ? { metodo: 'extraccion_ia', version_extractor: cap.extractor.slice(0, 120), ...(cap.digital ? { origen: 'digital' } : {}) } : { metodo: 'manual' },
      datos,
    };
    if (m.caducidad_dias) registro.valido_hasta = new Date(obs.getTime() + m.caducidad_dias * 86400000).toISOString();
    if (etiquetas.length) registro.etiquetas = etiquetas;
    if (blobs.length > 1) registro.imagenes_adicionales = blobs.slice(1).map((b) => refImagen(b));
    registro.firma = firmarRegistro(registro, sk);

    const errReg = validar(await esquema('evidencia'), registro);
    if (errReg.length) throw new Error('El registro no cumple el esquema: ' + errReg.join('; '));

    const paramsEv = { kind: KIND.evidencia, content: JSON.stringify(registro), tags: [['t', registro.tipo], ...etiquetasG(registro.ubicacion.lat, registro.ubicacion.lon), ['moondo', VERSION_NUCLEO]], skHex: sk };
    if (!pruebas()) { // producción: se encola y sale por el relé cifrado, a una hora aleatoria
      const destinos = elegirDiversos(await nodosVivos(), { n: 3 });
      if (!destinos.length) throw new Error('No hay nodos de operadores de confianza a los que enviar de forma anónima.');
      const pp = await paramsPunto(registro.ubicacion, tareasDePunto(registro), sk, pub);
      await programarEnvio({ eventos: destinos.flatMap((n) => [paramsEv, ...(pp ? [pp] : [])].map((p) => ({ destino: { url: n.url, clave: n.clave }, params: p }))) });
      vaciar(out);
      out.append(el('p', { class: 'bien' }, `Programada: se enviará de forma anónima en ${ajustesGuardados().retraso ?? '10 min'} como mucho. Mantén la app abierta o vuelve a abrirla.`), el('p', { class: 'mono' }, 'id: ' + idRegistro(registro)));
      await corroborarSiProcede(registro);
      nav.sector = null; reiniciarCaptura(); decir('¡Programada! Saldrá sin tu IP ni la hora real.', 'contento'); aviso('Publicación programada.');
      return;
    }
    const { resultados: res } = await publicarMinando(cfg.relays, paramsEv);
    const pp = await paramsPunto(registro.ubicacion, tareasDePunto(registro), sk, pub);
    if (pp) publicarMinando(cfg.relays, pp).catch(() => {});
    vaciar(out);
    const ok = res.filter((r) => r.ok);
    out.append(
      el('p', { class: ok.length ? 'bien' : 'error' }, ok.length ? `Publicada en ${ok.length} de ${res.length} relay(s).` : 'No se pudo publicar en ningún relay.'),
      el('ul', {}, res.map((r) => el('li', {}, `${r.relay}: ${r.ok ? 'correcto' : 'falló — ' + r.mensaje}`))),
      el('p', { class: 'mono' }, 'id: ' + idRegistro(registro)),
    );
    if (ok.length) { await corroborarSiProcede(registro); nav.sector = null; reiniciarCaptura(); decir('¡Publicada! Gracias por ayudar a documentar el mundo.', 'contento'); aviso(`Publicada en ${ok.length} de ${res.length} relay(s).`); }
    else decir('No he podido publicarla en ningún relay.', 'alerta');
  } catch (e) {
    vaciar(out);
    out.append(el('p', { class: 'error' }, e.message));
  } finally {
    cap.ocupado = false;
    $('#publicar').disabled = false;
  }
}

// ------------------------------------------------------------ EXPLORAR
const urls = new Set();
const imgCache = new Map(); // hash -> URL del blob ya descargado y verificado (no se vuelve a pedir al cambiar de tarjeta)
let cargaActual = 0;
const vis = { lista: [], todas: [], descartadas: [], i: 0, cfg: null, modo: 'tarjetas', modoElegido: false, ver: null, filtroLista: null, mapa: null, vista: null };

async function cargarExplorar(reintento = false) {
  const estado = $('#estado-lista');
  const cfg = ajustes();
  estado.textContent = 'Consultando…';
  const idActual = vis.lista[vis.i]?.id;
  for (const u of urls) URL.revokeObjectURL(u);
  urls.clear();
  imgCache.clear();
  const miCarga = ++cargaActual;
  let ev = await consultar(cfg.relays, { kinds: [KIND.evidencia], limit: 100 });
  if (vis.vista || vis.celdasExtra) { // el mapa se ha movido o se mira un lugar: además, lo que haya en esas celdas (geohash), aunque no esté entre las 100 más recientes
    const celdas = [...(vis.vista ? celdasQueCubren(vis.vista.limites).celdas : []), ...(vis.celdasExtra || [])];
    const z = await consultar(await relaysDeZona(cfg, celdas), { kinds: [KIND.evidencia], '#g': celdas, limit: 300 });
    const ids = new Set(ev.eventos.map((e) => e.id));
    ev = { ...ev, eventos: [...ev.eventos, ...z.eventos.filter((e) => !ids.has(e.id))] };
  }
  if (!reintento && ev.errores.length >= cfg.relays.length && ajustesGuardados().auto !== false && await buscarNodo()) {
    return cargarExplorar(true); // el nodo asignado no responde: se elige otro
  }
  // Sin ningún nodo (sin conexión o caídos): lo último que vio este móvil, que se vuelve a comprobar entero al mostrarse.
  let sinConexion = false;
  if (!ev.eventos.length && ev.errores.length >= cfg.relays.length) {
    const guardados = await leerDeCache([KIND.evidencia, KIND.verificacion]);
    if (guardados.length) { sinConexion = true; ev = { ...ev, eventos: guardados.filter((e) => e.kind === KIND.evidencia) }; }
  }
  // Las verificaciones se piden solo de las evidencias mostradas (etiqueta #e), para que el spam no las expulse.
  const ve = sinConexion
    ? { eventos: (await leerDeCache([KIND.verificacion])), errores: [] }
    : ev.eventos.length
      ? await consultar(cfg.relays, { kinds: [KIND.verificacion], '#e': ev.eventos.map((e) => e.id), limit: 2000 })
      : { eventos: [] };
  if (!sinConexion && ev.eventos.length) guardarEnCache([...ev.eventos, ...ve.eventos]); // sin esperar: la caché no retrasa la pantalla
  if (miCarga !== cargaActual) return; // llegó una consulta más reciente
  const tarjetas = [];
  const vistos = new Set(); // un mismo registro republicado no se muestra dos veces
  for (const e of ev.eventos.sort((a, b) => a.created_at - b.created_at)) {
    const t = await analizar(e, ve.eventos, cfg);
    if (t.id) { if (vistos.has(t.id)) continue; vistos.add(t.id); }
    tarjetas.push(t);
  }
  tarjetas.reverse();
  const esValida = (t) => t.registro && t.chips.every(([, ok]) => ok);
  const visibles = tarjetas.filter((t) => esValida(t));
  const descartadas = tarjetas.filter((t) => !esValida(t));
  for (const x of vis.extra || []) if (!visibles.some((v) => v.id === x.id)) visibles.unshift(x); // lo que acabas de crear aún puede no estar en el nodo
  vis.todas = visibles;
  vis.canon = await cargarFusiones(visibles, cfg);
  vis.descartadas = descartadas;
  vis.cfg = cfg;
  vis.sinRespuesta = ev.errores.map((x) => x.relay);
  vis.sinConexion = sinConexion;
  const k = vis.lista.findIndex((t) => t.id && t.id === idActual);
  vis.i = k >= 0 ? k : 0;
  $('#vacio').hidden = visibles.length > 0 || vis.modo === 'mapa';
  aplicarFiltroLista();
  marcarMapa();
  if (!vis.modoElegido && !vis.lugarActual) { vis.modoElegido = true; mostrarModo('mapa'); } // Explorar abre el mapa; las tarjetas, con el botón ☰
  if (vis.lugarActual) pintarLugar(); // la ficha del sitio se rehace con los datos recién cargados
  if (vis.abrirId) { const k2 = vis.lista.findIndex((t) => t.id === vis.abrirId); vis.abrirId = null; if (k2 >= 0) { vis.modo = 'tarjetas'; vis.detalle = true; vis.i = k2; mostrarTarjeta(); } }
}

/** Issues #4/#5: cada nodo guarda solo ciertas zonas. Si el nodo asignado no cubre lo que se mira, se consultan los que sí. */
async function relaysDeZona(cfg, celdas) {
  try {
    if (ajustesGuardados().auto === false || !nodoActual) return cfg.relays;
    const gh = prefijoComun(celdas);
    if (cubre(nodoActual, gh)) return cfg.relays;
    const otros = nodosQueCubren(await nodosVivos(), gh).slice(0, 2);
    return otros.length ? otros.map((n) => n.relay) : cfg.relays;
  } catch { return cfg.relays; }
}

// Un sitio con nombre en un sector con tareas (negocio, restaurante, supermercado) se propone para la lista de «trabajitos»:
// registro `punto` firmado con la misma clave de sesión; se lista con una persona y queda validado cuando lo propone otra (docs/TRABAJOS.md).
async function paramsPunto(ubic, sectorOTareas, sk, pub) {
  const tareas = Array.isArray(sectorOTareas) ? sectorOTareas : sectorPorId(sectorOTareas)?.tareas ?? []; // un sector (al publicar una aportación) o una lista de tareas («Añadir un sitio»)
  if (!tareas.length || !ubic?.nombre) return null;
  const r = { version_nucleo: VERSION_NUCLEO, nombre: ubic.nombre, lat: ubic.lat, lon: ubic.lon, tareas, autor: pub, fecha: new Date().toISOString() };
  r.firma = firmarRegistro(r, sk);
  if (validar(await esquema('punto'), r).length) return null;
  registrarPropio(r); // solo en este móvil: que no se nos pida validar lo que hemos propuesto
  return { kind: KIND.punto, content: JSON.stringify(r), tags: [['t', 'punto'], ...etiquetasG(r.lat, r.lon), ['moondo', VERSION_NUCLEO]], skHex: sk };
}

// ------------------------------------------------------------ «trabajitos» por cercanía (docs/TRABAJOS.md)
let trabajito = null, ultimaBusqueda = 0, usoZona = {};
// Contador agregado por zona (sin identidad): cuánto se aporta de cada categoría cerca; ordena las categorías que no son fijas.
async function cargarUsoZona(base, pos) {
  try {
    const r = await fetch(`${base}/uso?g=${codificar(pos.lat, pos.lon, 5)}`, { credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' });
    const j = r.ok ? await r.json() : { por_categoria: {} };
    usoZona = {};
    for (const c of CATEGORIAS) usoZona[c.id] = j.por_categoria?.[c.modulo === 'incidencia' ? c.id : c.modulo] ?? 0; // (lugar.publico cuenta como un solo módulo)
  } catch { /* sin contador: solo el uso local */ }
}
function posicionActual() {
  return new Promise((ok) => {
    if (!navigator.geolocation) return ok(null);
    navigator.geolocation.getCurrentPosition((p) => ok({ lat: p.coords.latitude, lon: p.coords.longitude }), () => ok(null), { enableHighAccuracy: false, timeout: 10000, maximumAge: 120000 });
  });
}
function mostrarTrabajito(t, prog = null) {
  trabajito = t;
  const hayPuzzle = !!prog?.total;
  $('#trabajito').hidden = true; // nunca en pantalla: los trabajitos llegan solo como notificación (decisión del usuario); el puzzle se calcula para los logros locales
  if (hayPuzzle) { // el puzzle de tu zona: cuántos datos de los sitios cercanos están al día (solo en este móvil)
    $('#puzzle-relleno').className = 'p' + Math.round((8 * prog.alDia) / prog.total);
    $('#puzzle-txt').textContent = `Tu zona: ${prog.alDia} de ${prog.total} datos al día en ${prog.sitios} sitio(s)`;
    const hoy = new Date().toISOString().slice(0, 10);
    if (prog.completo && localStorage.getItem('moondo.zona-completa') !== hoy) { localStorage.setItem('moondo.zona-completa', hoy); registrarLogro('zona'); decir('¡Zona completa! Todo lo de alrededor está al día. Gracias.', 'contento'); }
  }
  if (!t) return;
  $('#trabajito-txt').textContent = `${TEXTO_TAREA[t.tarea](t.poi.nombre)} (a ${t.distancia} m${t.motivo === 'caducado' ? ', datos viejos' : ''})`;
  if (document.hidden && 'Notification' in window && Notification.permission === 'granted' && navigator.serviceWorker) {
    registrarAviso(t); // gasta presupuesto del día y alarga la espera de ese sitio: sin esto, el mismo aviso volvía cada 5 minutos
    navigator.serviceWorker.ready.then((r) => r.showNotification('Moondo: un trabajito cerca', { body: TEXTO_TAREA[t.tarea](t.poi.nombre), tag: 'trabajito', icon: './icono.svg' })).catch(() => {});
  }
}
async function buscarTrabajitos(forzar = false) {
  if (!ajustesGuardados().trabajitos) return mostrarTrabajito(null);
  if (!forzar && Date.now() - ultimaBusqueda < 120000) return;
  ultimaBusqueda = Date.now();
  try {
    const pos = await posicionActual();
    const base = (nodoActual?.url || (/^https?:$/.test(location.protocol) ? location.origin : '')).replace(/\/$/, '');
    if (!pos || !base) return mostrarTrabajito(null);
    cargarUsoZona(base, pos);
    const r = await fetch(`${base}/puntos?g=${celdasParaRadio(pos.lat, pos.lon, RADIO_PUZZLE_M, 6).join(',')}`, { credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' });
    const todos = (r.ok ? (await r.json()).puntos : []).filter((p) => distanciaM(pos, p) <= RADIO_PUZZLE_M);
    const cercanos = ordenarPuntos(todos, pos).slice(0, 40); // los 40 más cercanos, con los validados por delante
    if (!cercanos.length) return mostrarTrabajito(null);
    const celdas = [...new Set(cercanos.flatMap((p) => celdasParaRadio(p.lat, p.lon, MARGEN_PUNTO_M, 6)))];
    const ev = await consultar(ajustes().relays, { kinds: [KIND.evidencia], '#g': celdas, limit: 300 });
    const registros = [];
    for (const e of ev.eventos) { try { const x = JSON.parse(e.content); if (x.autor === e.pubkey && firmaValida(x, x.autor, x.firma)) registros.push(x); } catch { /* ajeno */ } }
    mostrarTrabajito(tareasCercanas(cercanos, pos, registros, { ignoradas: leerPospuestas(), avisos: leerAvisos(), max: 1 })[0] || null, progresoZona(cercanos, pos, registros));
  } catch { mostrarTrabajito(null); }
}
function empezarTrabajito() {
  const t = trabajito;
  if (!t) return;
  posponer(claveTarea(t.poi, t.tarea), undefined, undefined, 6 * 3600000); // si lo deja a medias, no insistimos hasta dentro de 6 h
  mostrarTrabajito(null);
  if (t.tarea === 'validar') return verFichaPoi(t.poi); // allí se confirma que existe o se denuncia
  aportarDato(t.poi.nombre, t.tarea);
}
/** Empieza a aportar un dato (carta, horario, contacto…) de un sitio: la evidencia lleva su nombre, así queda ligada a él. */
function aportarDato(nombre, tarea, corroborar = null) {
  ir('capturar');
  reiniciarCaptura();
  cap.corroborar = corroborar; // si viene una evidencia existente, la captura nueva se COMPARA con ella (corroboración independiente)
  cap.nombreLugar = nombre;
  $('#sitio').value = nombre;
  const c = porId(tarea);
  nav.sector = c.sector;
  pintarNivel();
  elegirCategoria(c);
}
/** Ficha de un punto de interés (aunque aún no tenga ninguna evidencia): sus datos con semáforo. */
async function verFichaPoi(poi) {
  ir('explorar');
  vis.fichaPoi = poi;
  vis.lugarActual = idLugar(poi.lat, poi.lon, poi.nombre);
  vis.celdasExtra = celdasDeLugar(vis.lugarActual);
  await cargarExplorar();
  vis.filtroLista = (x) => esDelPunto(poi, x.registro);
  vis.i = 0;
  aplicarFiltroLista();
  pintarLugar();
}

// ------------------------------------------------------------ lugares (issue #2: geohash de 8 + nombre normalizado; fusiones corroboradas)
/** Fusiones de lugares (kind 7775) de los sitios que se ven: solo valen con firma propia y corroboradas por ≥2 autores distintos. */
async function cargarFusiones(tarjetas, cfg) {
  const lugares = [...new Set(tarjetas.map((t) => lugarDe(t.registro)).filter(Boolean))].slice(0, 200);
  if (!lugares.length) return (x) => x;
  const r = await consultar(cfg.relays, { kinds: [KIND.fusion], '#l': lugares, limit: 500 });
  const validas = [];
  for (const e of r.eventos) {
    try {
      const f = JSON.parse(e.content);
      if (f.autor === e.pubkey && Array.isArray(f.lugares) && f.lugares.length === 2 && f.lugares.every(esIdLugar) && firmaValida(f, f.autor, f.firma)) validas.push(f);
    } catch { /* evento ajeno o mal formado */ }
  }
  return fusionar(validas, 2);
}
/** Las evidencias cargadas que son del mismo lugar que `t` (incluida ella): misma celda o vecina con el mismo nombre, o fusionadas. */
function delMismoLugar(t) {
  const l = lugarDe(t.registro);
  return l ? vis.todas.filter((x) => mismoLugar(l, lugarDe(x.registro), vis.canon)) : [t];
}
// Página de lugar: resumen del sitio (testigos, qué datos hay y cuáles faltan) y fusión con otro identificador del mismo sitio.
function sectorDeTipo(tipo, categoria) { return CATEGORIAS.find((c) => (c.modulo === 'incidencia' ? c.modulo === tipo && c.id === categoria : c.modulo === tipo))?.sector; }
function pintarLugar() {
  const l = vis.lugarActual, poi = vis.fichaPoi;
  $('#lugar-cab').hidden = !l;
  $('#explorar').classList.toggle('con-ficha', !!l); // la ficha ocupa toda la pantalla: sin tarjetas ni mapa debajo
  if (!l) return;
  const ds = vis.todas.filter((x) => (poi ? esDelPunto(poi, x.registro) : mismoLugar(l, lugarDe(x.registro), vis.canon)));
  const testigos = new Set(ds.map((x) => x.registro.autor)).size;
  $('#lugar-nombre').textContent = poi?.nombre || ds.find((x) => x.registro.ubicacion?.nombre)?.registro.ubicacion.nombre || 'Lugar sin nombre';
  $('#lugar-resumen').textContent = `${ds.length} evidencia(s) · ${testigos} ${testigos === 1 ? 'testigo' : 'testigos'}`;
  vaciar($('#lugar-huecos'));
  const sectores = [...new Set(ds.map((x) => sectorDeTipo(x.registro.tipo, x.registro.datos?.categoria)).filter(Boolean))];
  const tareas = poi?.tareas ?? [...new Set(sectores.flatMap((s) => sectorPorId(s)?.tareas ?? []))];
  const DIAS = (f) => { const d = Math.max(0, Math.round((Date.now() - Date.parse(f)) / 86400000)); return d === 0 ? 'hoy' : `hace ${d} d`; };
  const ficha = fichaLugar(tareas, ds);
  const ub = poi ?? ds.find((x) => x.registro.ubicacion)?.registro.ubicacion;
  $('#lugar-mapa').hidden = !ub;
  if (ub) { const peor = ficha.some((h) => h.estado === 'cad') ? 'cad' : ficha.some((h) => h.estado !== 'ok') ? 'pend' : 'ok'; setTimeout(() => miniMapaEn($('#lugar-mapa-lienzo'), ub, { estado: peor, sector: poi ? sectorDePunto(poi) : (sectores[0] || 'mixto') }), 0); }
  // Un botón por dato del sitio (horario, contacto, carta…): icono y borde con el color de su estado (verde está, naranja por confirmar o falta, rojo caducado)
  const cont = $('#lugar-huecos');
  cont.classList.add('datos-btn');
  for (const h of ficha) {
    const txt = { ok: 'al día', pend: `por confirmar (${h.confirman} de ${h.minimo})`, cad: 'caducado', falta: 'sin datos' }[h.estado];
    const nombre = poi?.nombre || $('#lugar-nombre').textContent;
    const c = porId(h.tarea) || { etiqueta: h.tarea, familia: 'azul', icono: '' };
    cont.append(el('button', { type: 'button', class: 'dato-btn e-' + (h.estado === 'falta' ? 'pend' : h.estado), disabled: h.estado === 'ok' ? 'disabled' : null, 'aria-label': `${c.etiqueta}: ${txt}`,
      onclick: () => aportarDato(nombre, h.tarea, h.estado === 'pend' ? h.tarjeta : null) },
      tileCategoria(c), el('span', { class: 'dt-txt' }, el('b', {}, c.etiqueta), el('span', { class: 'meta' }, txt + (h.fecha ? ` · ${DIAS(h.fecha)}` : '')))));
  }
  const cierre = cierreVigente(ds);
  $('#lugar-cierre').hidden = !cierre;
  if (cierre) $('#lugar-cierre').textContent = `Cerrado por un tiempo (vacaciones o motivos personales) · ${DIAS(cierre.registro.fecha_observacion)}`;
  $('#lugar-fusion').hidden = true;
  $('#lugar-denuncia').hidden = true;
  $('#lugar-validar').hidden = !(poi && poi.validado === false); // un sitio propuesto por una sola persona: otra puede validarlo con la foto del rótulo
  pintarReto(poi?.nombre || $('#lugar-nombre').textContent, poi ?? ds[0]?.registro.ubicacion, fichaLugar(tareas, ds));
}
/** Reto de sesión local: completar los datos que faltan de ESTE sitio antes de que acabe la hora. Solo simbólico; nada se canjea. */
function pintarReto(nombre, poi, ficha) {
  const caja = $('#lugar-reto'), btn = $('#lugar-reto-btn'), txt = $('#lugar-reto-txt');
  const reto = leerReto();
  const mio = reto && reto.poi.nombre === nombre;
  const e = mio ? estadoReto(reto, ficha) : null;
  if (mio && e.completo) {
    guardarReto(null);
    const nuevas = registrarLogro('reto');
    registrarLogro({ sitio: `${nombre}|${Math.round((reto.poi.lat ?? 0) * 1000)}|${Math.round((reto.poi.lon ?? 0) * 1000)}` });
    decir(`¡Reto cumplido en «${nombre}»!${nuevas.length ? ' Insignia: ' + nuevas.map((i) => i.titulo).join(', ') + '.' : ''}`, 'contento');
    caja.hidden = true; return;
  }
  const nuevo = !mio && crearReto({ nombre, lat: poi?.lat, lon: poi?.lon }, ficha);
  caja.hidden = !(mio || nuevo);
  if (mio) {
    btn.hidden = true;
    txt.textContent = e.vencido ? `Se acabó el tiempo: quedaban ${e.pendientes.map((t) => porId(t)?.etiqueta ?? t).join(', ')}.` : `Reto: ${e.hechas} de ${e.total} · quedan ${Math.ceil(e.quedaMs / 60000)} min · falta ${e.pendientes.map((t) => porId(t)?.etiqueta ?? t).join(', ')}`;
  } else if (nuevo) {
    btn.hidden = false;
    txt.textContent = `Reto de 1 hora: completar ${nuevo.tareas.map((t) => porId(t)?.etiqueta ?? t).join(' + ')}.`;
    btn.textContent = 'Aceptar';
    btn.onclick = () => { guardarReto(crearReto({ nombre, lat: nuevo.poi.lat, lon: nuevo.poi.lon }, ficha)); pintarReto(nombre, poi, ficha); };
  }
}
/** El sitio que se está mirando (de la lista de la red o de las evidencias de ese lugar): nombre y posición. */
function sitioActual() {
  const poi = vis.fichaPoi;
  if (poi) return { nombre: poi.nombre, lat: poi.lat, lon: poi.lon };
  const u = vis.todas?.find((x) => vis.lugarActual && mismoLugar(vis.lugarActual, lugarDe(x.registro), vis.canon) && x.registro.ubicacion?.nombre)?.registro.ubicacion;
  return u ? { nombre: u.nombre, lat: u.lat, lon: u.lon } : null;
}
function abrirDenuncia() {
  const s = sitioActual();
  $('#lugar-denuncia').hidden = false;
  vaciar($('#denuncia-resultado'));
  $('#denuncia-enviar').disabled = true;
  if (!s) { $('#denuncia-gps').textContent = 'Este lugar no tiene nombre ni posición propios: no se puede denunciar.'; return; }
  $('#denuncia-gps').textContent = 'Comprobando que estás en el lugar…';
  ubicar().then(() => {
    const d = Math.round(distanciaM(cap.ubicacion, s));
    $('#denuncia-gps').textContent = d <= RADIO_DENUNCIA_M ? `Estás a ${d} m del sitio.` : `Estás a ${d} m: acércate a menos de ${RADIO_DENUNCIA_M} m para denunciar.`;
    $('#denuncia-enviar').disabled = d > RADIO_DENUNCIA_M;
  }).catch((e) => { $('#denuncia-gps').textContent = `Necesito tu ubicación (${e.message}).`; });
}
const RADIO_MOVER_M = 50; // para proponer una nueva posición hay que estar a menos de esto de ella
/** Panel «El pin está desplazado»: mapa pequeño centrado en el sitio; se arrastra hasta poner la mira en el lugar correcto. */
let mapaMover = null;
function abrirMover() {
  const s = sitioActual();
  const panel = $('#lugar-mover-panel');
  panel.hidden = false;
  vaciar($('#mover-resultado'));
  $('#mover-enviar').disabled = true;
  if (!s) { $('#mover-gps').textContent = 'Este lugar no tiene nombre ni posición propios: no se puede mover.'; return; }
  mapaMover?.destruir();
  mapaMover = crearMapa($('#mapa-mover'), { urlTesela, centro: { lat: s.lat, lon: s.lon }, z: 18, alCambiar: comprobarMover });
  mapaMover.marcar([{ lat: s.lat, lon: s.lon, estado: 'pend', sector: 'mixto', t: null }]); // el pin actual (gris) para ver cuánto se desplaza
  if (ultimaPos) mapaMover.ponerYo({ lat: ultimaPos.lat, lon: ultimaPos.lon, precision: ultimaPos.precision || 0 });
  comprobarMover();
  vigilarYo(true); // si aún no había posición, esperamos a la primera
  const esperar = setInterval(() => { if (!mapaMover || $('#lugar-mover-panel').hidden) return clearInterval(esperar); const q = miPosicion(); if (q) { mapaMover.ponerYo({ lat: q.lat, lon: q.lon, precision: q.precision || 0 }); comprobarMover(); } }, 1500);
}
/** Tu última posición válida (la del GPS vigilado o la de la captura), si es reciente. */
const miPosicion = () => (ultimaPos && Date.now() - ultimaPos.t < 180000 ? ultimaPos : cap.ubicacion);
function comprobarMover() {
  const s = sitioActual();
  if (!s || !mapaMover) return;
  const c = mapaMover.vista().centro;
  const desp = Math.round(distanciaM(c, s));
  const pos = miPosicion();
  const yo = pos && Math.round(distanciaM(pos, c));
  let t = `La marca está a ${desp} m del pin actual.`;
  let ok = desp >= 3 && desp <= 500;
  if (desp > 500) t += ' Es demasiado: más de 500 m ya sería otro sitio.';
  else if (desp < 3) t += ' Mueve el mapa hasta el lugar correcto.';
  if (yo == null) { t += ' Comprobando tu ubicación…'; ok = false; }
  else if (yo > RADIO_MOVER_M) { t += ` Tú estás a ${yo} m de la marca: acércate a menos de ${RADIO_MOVER_M} m.`; ok = false; }
  $('#mover-gps').textContent = t;
  $('#mover-enviar').disabled = !ok;
}
async function enviarMover() {
  const s = sitioActual();
  const out = $('#mover-resultado');
  const pos = miPosicion();
  if (cap.ocupado || !s || !pos || !mapaMover) return;
  const c = mapaMover.vista().centro;
  if (distanciaM(pos, c) > RADIO_MOVER_M) return;
  vaciar(out);
  cap.ocupado = true; $('#mover-enviar').disabled = true;
  try {
    const cfg = ajustes();
    const { sk, pub } = claveDenuncia(`mover|${vis.lugarActual || ''}|${s.nombre}`); // una clave por sitio y móvil: rectificar sustituye, no suma
    const r2 = (x) => Math.round(x * 1e6) / 1e6;
    const r = { version_nucleo: VERSION_NUCLEO, nombre: String(s.nombre).slice(0, 100), lat: s.lat, lon: s.lon, nueva_lat: r2(c.lat), nueva_lon: r2(c.lon),
      ubicacion_autor: { lat: Math.round(pos.lat * 1e4) / 1e4, lon: Math.round(pos.lon * 1e4) / 1e4 }, autor: pub, fecha: new Date().toISOString() };
    r.firma = firmarRegistro(r, sk);
    const err = validar(await esquema('movimientopunto'), r);
    if (err.length) throw new Error(err.join('; '));
    const params = { kind: KIND.moverPunto, content: JSON.stringify(r), tags: [['t', 'mover-punto'], ...etiquetasG(r.nueva_lat, r.nueva_lon), ['moondo', VERSION_NUCLEO]], skHex: sk };
    if (!pruebas()) {
      const destinos = elegirDiversos(await nodosVivos(), { n: 3 });
      if (!destinos.length) throw new Error('No hay nodos de operadores de confianza a los que enviar de forma anónima.');
      await programarEnvio({ eventos: destinos.map((n) => ({ destino: { url: n.url, clave: n.clave }, params })) });
      aviso('Propuesta programada: saldrá de forma anónima.');
    } else {
      const { resultados } = await publicarMinando(cfg.relays, params);
      if (!resultados.some((x) => x.ok)) throw new Error('No se pudo publicar en ningún relay.');
      aviso('Propuesta publicada.');
    }
    $('#lugar-mover-panel').hidden = true; mapaMover?.destruir(); mapaMover = null;
    decir('Gracias. El pin se moverá cuando otra persona, en el sitio, confirme la misma posición.', 'contento');
  } catch (e) {
    out.append(el('p', { class: 'mal' }, e.message));
  } finally {
    cap.ocupado = false;
  }
}
async function enviarDenuncia() {
  const s = sitioActual();
  const out = $('#denuncia-resultado');
  if (cap.ocupado || !s || !cap.ubicacion || distanciaM(cap.ubicacion, s) > RADIO_DENUNCIA_M) return;
  vaciar(out);
  cap.ocupado = true; $('#denuncia-enviar').disabled = true;
  try {
    const cfg = ajustes();
    const { sk, pub } = claveDenuncia(`${vis.lugarActual || ''}|${s.nombre}`); // una clave por sitio y móvil: rectificar sustituye, no suma
    const r = { version_nucleo: VERSION_NUCLEO, nombre: String(s.nombre).slice(0, 100), lat: s.lat, lon: s.lon, motivo: $('#denuncia-motivo').value,
      ubicacion_autor: { lat: Math.round(cap.ubicacion.lat * 1e4) / 1e4, lon: Math.round(cap.ubicacion.lon * 1e4) / 1e4 }, autor: pub, fecha: new Date().toISOString() };
    r.firma = firmarRegistro(r, sk);
    const err = validar(await esquema('denunciapunto'), r);
    if (err.length) throw new Error(err.join('; '));
    const params = { kind: KIND.denunciaPunto, content: JSON.stringify(r), tags: [['t', 'denuncia-punto'], ...etiquetasG(r.lat, r.lon), ['moondo', VERSION_NUCLEO]], skHex: sk };
    if (!pruebas()) {
      const destinos = elegirDiversos(await nodosVivos(), { n: 3 });
      if (!destinos.length) throw new Error('No hay nodos de operadores de confianza a los que enviar de forma anónima.');
      await programarEnvio({ eventos: destinos.map((n) => ({ destino: { url: n.url, clave: n.clave }, params })) });
      aviso('Denuncia programada: saldrá de forma anónima.');
    } else {
      const { resultados } = await publicarMinando(cfg.relays, params);
      if (!resultados.some((x) => x.ok)) throw new Error('No se pudo publicar en ningún relay.');
      aviso('Denuncia publicada.');
    }
    $('#lugar-denuncia').hidden = true;
    decir('Gracias por avisar. Con dos denuncias independientes, el sitio sale de la lista.', 'contento');
  } catch (e) {
    out.append(el('p', { class: 'mal' }, e.message));
  } finally {
    cap.ocupado = false;
  }
}
function salirDelLugar() { vis.fichaPoi = null; vis.lugarActual = null; vis.filtroLista = null; vis.celdasExtra = null; vis.i = 0; pintarLugar(); cargarExplorar(); }
/** Otros lugares cercanos (≤200 m) con otro identificador: candidatos a ser el mismo sitio. */
function candidatosFusion(l) {
  const aqui = vis.todas.find((x) => mismoLugar(l, lugarDe(x.registro), vis.canon))?.registro.ubicacion;
  if (!aqui) return [];
  const otros = new Map();
  for (const x of vis.todas) {
    const id = lugarDe(x.registro);
    if (!id || mismoLugar(l, id, vis.canon) || !x.registro.ubicacion?.nombre || distanciaM(aqui, x.registro.ubicacion) > 200) continue;
    if (!otros.has(id)) otros.set(id, { id, nombre: x.registro.ubicacion.nombre, d: Math.round(distanciaM(aqui, x.registro.ubicacion)) });
  }
  return [...otros.values()].sort((a, b) => a.d - b.d).slice(0, 6);
}
function ofrecerFusion() {
  const cont = $('#lugar-fusion');
  vaciar(cont);
  const cands = candidatosFusion(vis.lugarActual);
  if (!cands.length) cont.append(el('span', { class: 'meta' }, 'No hay otros sitios con nombre cerca (200 m).'));
  for (const c of cands) cont.append(el('button', { type: 'button', class: 'secundario', onclick: () => declararFusion(vis.lugarActual, c) }, `${c.nombre} (${c.d} m)`));
  cont.hidden = false;
}
/** Registro `fusion` (kind 7775) firmado con la clave de sesión: vale cuando lo declaran ≥2 personas distintas. */
async function declararFusion(a, c) {
  try {
    const { sk, pub } = claveParaEvidencia(Date.now());
    const par = [a, c.id].sort();
    const r = { version_nucleo: VERSION_NUCLEO, lugares: par, autor: pub, fecha: new Date().toISOString() };
    r.firma = firmarRegistro(r, sk);
    if (validar(await esquema('fusion'), r).length) throw new Error('la fusión no cumple el esquema');
    const aqui = vis.todas.find((x) => lugarDe(x.registro) === a)?.registro.ubicacion;
    const params = { kind: KIND.fusion, content: JSON.stringify(r), tags: [['moondo', VERSION_NUCLEO], ...par.map((l) => ['l', l]), ...(aqui ? etiquetasG(aqui.lat, aqui.lon) : [])], skHex: sk };
    if (!pruebas()) {
      const destinos = elegirDiversos(await nodosVivos(), { n: 3 });
      if (!destinos.length) throw new Error('No hay nodos de confianza a los que enviar de forma anónima.');
      await programarEnvio({ eventos: destinos.map((n) => ({ destino: { url: n.url, clave: n.clave }, params })) });
    } else {
      const { resultados } = await publicarMinando(ajustes().relays, params);
      if (!resultados.some((x) => x.ok)) throw new Error('ningún relay la aceptó');
    }
    $('#lugar-fusion').hidden = true;
    aviso('Hecho. La unión de los dos sitios vale cuando la declaren al menos dos personas distintas.');
  } catch (e) { aviso('No se pudo declarar: ' + e.message, 'error'); }
}
async function verLugar(t) {
  const l = lugarDe(t.registro);
  vis.fichaPoi = null;
  vis.lugarActual = l;
  vis.celdasExtra = celdasDeLugar(l); // se piden también las 8 celdas vecinas: un local en el borde no se parte
  await cargarExplorar();
  vis.filtroLista = (x) => mismoLugar(l, lugarDe(x.registro), vis.canon);
  vis.i = 0;
  aplicarFiltroLista();
  pintarLugar();
}

/** Qué tarjetas se recorren con ‹ ›: todas, o solo las de un punto o de la zona que se veía en el mapa. */
function aplicarFiltroLista() {
  const idActual = vis.lista?.[vis.i]?.id;
  let base = vis.filtroLista ? vis.todas.filter(vis.filtroLista) : vis.todas;
  if (vis.lugarActual) base = base.filter((t) => t.registro?.tipo !== 'sitio.alta'); // en la ficha del sitio el alta no es un dato: se ve el semáforo
  vis.lista = [...base];
  if (vis.descartadas?.length && !vis.filtroLista) vis.lista.push({ descartadas: vis.descartadas });
  const k = vis.lista.findIndex((t) => t.id && t.id === idActual);
  vis.i = k >= 0 ? k : 0;
  if (vis.modo !== 'mapa') mostrarTarjeta();
}

// ------------------------------------------------------------ mapa (teselas del nodo; evidencias por geohash)
function urlTesela(z, x, y) {
  const base = nodoActual?.url || (/^https?:$/.test(location.protocol) ? location.origin : '');
  return `${base.replace(/\/$/, '')}/tiles/${z}/${x}/${y}.png`;
}
const TODOS_SECTORES = ['urbanismo', 'negocios', 'restaurantes', 'supermercado'], TODOS_ESTADOS = ['cad', 'pend', 'ok'];
const CATS_URBANISMO = () => CATEGORIAS.filter((c) => c.aporte === 'toque' && (c.sector === 'urbanismo' || sectorPorId(c.sector)?.agrupa === 'urbanismo')).map((c) => c.id);
const esAviso = (r) => r.tipo === 'incidencia' || r.tipo === 'contenedor' || r.tipo === 'lugar.publico';
function cargarVista() {
  const todas = { sectores: new Set(TODOS_SECTORES), estados: new Set(TODOS_ESTADOS), cats: new Set(CATS_URBANISMO()) };
  try {
    const v = JSON.parse(localStorage.getItem('moondo.mapaver') || '{}');
    const f = (x, ok) => new Set((x ?? [...ok]).filter((y) => (ok.includes ? ok.includes(y) : ok.has(y))));
    return { sectores: f(v.sectores, TODOS_SECTORES), estados: f(v.estados, TODOS_ESTADOS), cats: f(v.cats, todas.cats) };
  } catch { return todas; }
}
vis.ver = cargarVista();
function guardarVista() { try { localStorage.setItem('moondo.mapaver', JSON.stringify({ sectores: [...vis.ver.sectores], estados: [...vis.ver.estados], cats: [...vis.ver.cats] })); } catch { /* sin almacenamiento */ } }
/** ¿Pasa el filtro de Explorar (tipo, estado y, en urbanismo, categoría)? Vale igual para el mapa y la lista. */
function pasaFiltro(sector, estado, cat) {
  return vis.ver.sectores.has(sector) && (estado == null || vis.ver.estados.has(estado)) && (sector !== 'urbanismo' || !cat || vis.ver.cats.has(cat) || !CATS_URBANISMO().includes(cat));
}
/** Tipo (sector) de una evidencia, para el color de su marcador: las altas por el tipo de sitio; el resto, por su categoría (lo desconocido cuenta como urbanismo). */
function sectorDeEvidencia(r) {
  if (r.tipo === 'sitio.alta') return sectorDePunto({ tareas: tipoSitioPorId(r.datos?.tipo)?.tareas ?? [] });
  if (r.tipo === 'carta.restaurante' || r.tipo === 'restaurante.ticket') return 'restaurantes';
  if (r.tipo === 'supermercado.precios') return 'supermercado';
  if (r.tipo === 'negocio.contacto' || r.tipo === 'horario') return 'negocios';
  if (r.tipo === 'incidencia' && ['horario', 'cerrado'].includes(r.datos?.categoria)) return 'negocios';
  return 'urbanismo';
}
function marcarMapa() {
  if (!vis.mapa) return;
  if (vis.modo === 'mapa') $('#estado-lista').textContent = `${vis.todas.filter(enZona(vis.mapa.vista().limites)).length} evidencia(s) en esta zona`;
  const puntos = vis.todas.filter((t) => t.registro?.ubicacion && visibleEnExplorar(t.registro)).map((t) => ({ lat: t.registro.ubicacion.lat, lon: t.registro.ubicacion.lon, estado: estadoCompletud(t), sector: sectorDeEvidencia(t.registro), t }));
  vis.mapa.marcar(puntos.filter((p) => pasaFiltro(p.sector, p.estado, categoriaDeEvidencia(p.t.registro))));
}
function enZona(l) { return (t) => { const u = t.registro?.ubicacion; return u && u.lat >= l.sur && u.lat <= l.norte && u.lon >= l.oeste && u.lon <= l.este; }; }
let celdasPedidas = '';
/** Si todos los puntos de un marcador son del mismo sitio con nombre, su ficha (semáforo por dato) en vez de las tarjetas sueltas. */
function poiDeItems(items) {
  const rs = items.map((x) => x.t.registro).filter(Boolean);
  const nombre = rs[0]?.ubicacion?.nombre;
  if (!nombre || !rs.every((x) => normalizarNombre(x.ubicacion?.nombre) === normalizarNombre(nombre))) return null;
  const tareas = [...new Set(rs.flatMap((x) => x.tipo === 'sitio.alta' ? (tipoSitioPorId(x.datos?.tipo)?.tareas ?? []) : (sectorPorId(sectorDeTipo(x.tipo, x.datos?.categoria))?.tareas ?? [])))];
  if (!tareas.length) return null;
  return { nombre, lat: rs[0].ubicacion.lat, lon: rs[0].ubicacion.lon, tareas };
}
function mapaCambio(v) {
  vis.vista = v;
  $('#estado-lista').textContent = `${vis.todas?.filter(enZona(v.limites)).length ?? 0} evidencia(s) en esta zona`;
  const clave = celdasQueCubren(v.limites).celdas.join();
  if (clave !== celdasPedidas) { celdasPedidas = clave; cargarExplorar(); } // otra zona: pide sus evidencias
}
/** Mientras se ve el mapa de Explorar, se vigila el GPS para pintar tu posición (punto azul + incertidumbre). */
let vigiaYo = null;
function vigilarYo(si) {
  if (!si || !navigator.geolocation) { if (vigiaYo != null) { navigator.geolocation?.clearWatch(vigiaYo); vigiaYo = null; } return; }
  if (vigiaYo != null) return;
  vigiaYo = navigator.geolocation.watchPosition((p) => {
    ultimaPos = { lat: p.coords.latitude, lon: p.coords.longitude, t: Date.now(), precision: p.coords.accuracy };
    vis.mapa?.ponerYo({ lat: p.coords.latitude, lon: p.coords.longitude, precision: p.coords.accuracy });
  }, () => {}, { enableHighAccuracy: true, maximumAge: 5000 });
}
function mostrarModo(modo) {
  vis.modo = modo;
  vis.modoElegido = true;
  const m = modo === 'mapa';
  vigilarYo(true); // en el mapa, tu posición; en la lista, la distancia
  vis.detalle = false;
  $('#mapa').hidden = !m;
  $('#lista').hidden = m;
  if (!m && vis.cfg) cargarExplorar(); // la lista pide las últimas evidencias (el mapa solo las de su zona)
  $('#mi-sitio').hidden = !m;
  $('#ant').hidden = $('#sig').hidden = true;
  for (const b of document.querySelectorAll('.seg3 button')) b.setAttribute('aria-pressed', String(b.dataset.modo === modo));
  vis.refrescarFiltros?.(); // el rótulo del botón de filtros
  $('#vacio').hidden = m || (vis.todas?.length ?? 0) > 0;
  if (m) {
    const u = vis.lista?.[vis.i]?.registro?.ubicacion;
    if (!vis.mapa) {
      vis.mapa = crearMapa($('#mapa'), { urlTesela, alCambiar: mapaCambio, alElegir: (items) => { const poi = poiDeItems(items); if (poi) return verFichaPoi(poi); const ids = new Set(items.map((x) => x.t.id)); vis.filtroLista = (t) => ids.has(t.id); /* por id: al recargar Explorar las tarjetas son otros objetos */ vis.i = 0; mostrarModo('tarjetas'); aplicarFiltroLista(); } });
      // Leyenda del anillo (los filtros están en el desplegable «Filtros»)
      $('#mapa').append(el('div', { class: 'mapa-leyenda', 'aria-hidden': 'true' }, [['caducado', '#d64545'], ['por confirmar', '#e8890c'], ['completo', '#2e9e5b']].map(([t, c]) => { const x = el('span', {}, el('i'), t); x.firstChild.style.background = c; return x; })));
    }
    vis.filtroLista = null;
    const aEvidencia = () => (u ? vis.mapa?.centrar(u.lat, u.lon, 15) : vis.mapa?.redibujar());
    if (!vis.centradoEnMi && navigator.geolocation) { // la primera vez, el mapa se centra donde estás; si no hay permiso, en la evidencia que se miraba
      vis.centradoEnMi = true;
      vis.mapa.redibujar();
      navigator.geolocation.getCurrentPosition((p) => vis.mapa?.centrar(p.coords.latitude, p.coords.longitude, 16), aEvidencia, { timeout: 8000, maximumAge: 120000 });
    } else aEvidencia();
    marcarMapa();
    mapaCambio(vis.mapa.vista());
  } else {
    aplicarFiltroLista();
  }
}
function irAMiSitio() {
  if (!navigator.geolocation) return aviso('Este navegador no ofrece geolocalización.', 'error');
  navigator.geolocation.getCurrentPosition((p) => vis.mapa?.centrar(p.coords.latitude, p.coords.longitude, 15), (e) => aviso('No pude ubicarte: ' + e.message, 'error'), { timeout: 15000, maximumAge: 60000 });
}

/** Lugares y avisos de Explorar: lo mismo que los marcadores del mapa, en lista. Los datos de un mismo sitio (nombre y lugar) forman UNA entrada; las evidencias sin nombre (desperfectos, obras…) van sueltas. */
/** Qué evidencias son «cosas» de Explorar (mapa y lista): los sitios (con nombre) y los avisos de un toque (desperfectos, contenedores…). Un horario o un contacto sin sitio no es nada por sí solo: son datos de un sitio. */
const visibleEnExplorar = (r) => !!r.ubicacion?.nombre || esAviso(r);
function entradasLista() {
  const sitios = new Map(), out = [];
  for (const t of vis.lista) {
    const r = t.registro;
    if (!r || t.descartadas || !visibleEnExplorar(r)) continue;
    const nombre = r.ubicacion?.nombre;
    if (!nombre) { // avisos sin nombre: los del mismo tipo (y subtipo, p. ej. contenedor de vidrio) a ≤30 m son una sola fila
      const tipo = r.tipo + '|' + (r.datos?.categoria ?? '');
      let e = r.ubicacion && out.find((x) => !x.nombre && x.tipo === tipo && x.items[0].registro.ubicacion && distanciaM(x.items[0].registro.ubicacion, r.ubicacion) <= 30);
      if (!e) { e = { items: [], nombre: null, tipo }; out.push(e); }
      e.items.push(t);
      continue;
    }
    const k = normalizarNombre(nombre); // mismo nombre y a ≤250 m = el mismo sitio (el GPS dentro de un local se desvía)
    let e = (sitios.get(k) || []).find((x) => distanciaM(x.items[0].registro.ubicacion, r.ubicacion) <= 250);
    if (!e) { e = { items: [], nombre }; sitios.set(k, [...(sitios.get(k) || []), e]); out.push(e); }
    e.items.push(t);
  }
  for (const e of out) {
    const rs = e.items.map((x) => x.registro);
    e.pos = rs[0].ubicacion;
    e.poi = e.nombre ? poiDeItems(e.items.map((t) => ({ t }))) : null;
    e.sector = e.poi ? sectorDePunto(e.poi) : sectorDeEvidencia(rs[0]);
    e.estado = peorEstado(e.items.map((t) => ({ estado: estadoCompletud(t) })));
    e.fecha = rs.map((r) => r.fecha_observacion).sort().at(-1);
  }
  return out;
}
/** Panel «Filtros»: casillas por tipo (y categorías de urbanismo) y por estado, con «Todo» y «Nada». Vale para el mapa y la lista. */
function construirFiltros() {
  const panel = $('#filtro-panel'), btn = $('#filtro-btn');
  const casilla = (texto, conjunto, valor, clase = '') => {
    const c = el('input', { type: 'checkbox' });
    c.checked = conjunto.has(valor);
    c.addEventListener('change', () => { if (c.checked) conjunto.add(valor); else conjunto.delete(valor); aplicarVista(); });
    return el('label', { class: 'cb ' + clase }, c, texto);
  };
  const pintar = () => {
    vaciar(panel);
    const grupos = [vis.ver.sectores, vis.ver.estados, vis.ver.cats];
    const todos = [TODOS_SECTORES, TODOS_ESTADOS, CATS_URBANISMO()];
    panel.append(el('div', { class: 'cb-acciones' },
      el('button', { type: 'button', class: 'secundario', onclick: () => { grupos.forEach((g, i) => todos[i].forEach((x) => g.add(x))); aplicarVista(); pintar(); } }, 'Seleccionar todo'),
      el('button', { type: 'button', class: 'secundario', onclick: () => { grupos.forEach((g) => g.clear()); aplicarVista(); pintar(); } }, 'Deseleccionar todo')));
    panel.append(el('b', { class: 'cb-tit' }, 'Qué ver'));
    for (const x of SECTORES.filter((z) => !z.agrupa)) {
      panel.append(casilla(x.etiqueta, vis.ver.sectores, x.id, 'cb-sector s-' + x.id));
      if (x.id === 'urbanismo') panel.append(el('div', { class: 'cb-subs' }, CATEGORIAS.filter((c) => CATS_URBANISMO().includes(c.id)).map((c) => casilla(c.etiqueta, vis.ver.cats, c.id, 'cb-sub'))));
    }
    panel.append(el('b', { class: 'cb-tit' }, 'Estado de los datos'));
    for (const [k, t] of [['cad', 'Caducados'], ['pend', 'Por confirmar'], ['ok', 'Completos']]) panel.append(casilla(t, vis.ver.estados, k, 'e-' + k));
  };
  const resumen = () => {
    const n = vis.ver.sectores.size + vis.ver.estados.size;
    const tot = TODOS_SECTORES.length + TODOS_ESTADOS.length;
    btn.textContent = n === tot && vis.ver.cats.size === CATS_URBANISMO().length ? 'Filtros' : `Filtros · ${n}/${tot}`;
  };
  const aplicarVista = () => { guardarVista(); resumen(); marcarMapa(); if (vis.modo !== 'mapa') mostrarTarjeta(); };
  vis.refrescarFiltros = () => { resumen(); if (!panel.hidden) pintar(); };
  btn.addEventListener('click', () => { panel.hidden = !panel.hidden; btn.setAttribute('aria-expanded', String(!panel.hidden)); if (!panel.hidden) pintar(); });
  document.addEventListener('click', (e) => { if (!panel.hidden && !e.composedPath().some((n) => n === panel || n === btn)) /* el panel se rehace al pulsar: se mira el camino original, no el elemento */ { panel.hidden = true; btn.setAttribute('aria-expanded', 'false'); } });
  resumen();
}

/** Cuántas filas caben en el área de la lista (alto real, menos el pie de paginación). */
const filasPorPagina = () => Math.max(3, Math.floor((($('#lista').clientHeight || 420) - 70) / 64));
/** Título de un aviso sin nombre: «Contenedor: vidrio» en vez de un genérico «Contenedores». */
function tituloAviso(r, c) {
  if (r.tipo === 'contenedor') { const o = porId('contenedores')?.opciones?.find(([id]) => id === r.datos?.categoria); return o ? `Contenedor: ${o[1].toLowerCase()}` : c.etiqueta; }
  if (r.tipo === 'lugar.publico') { const o = c.opciones?.find(([id]) => id === r.datos?.categoria); return o ? o[1] : c.etiqueta; }
  return c.etiqueta;
}
/** Lista de Explorar: una fila por sitio o aviso, ordenada por distancia a tu última posición (como los marcadores del mapa). */
/** SOLO modo de pruebas: borra de verdad (kind 7779, el nodo debe arrancar con --modo-pruebas) las evidencias de un sitio o aviso y sus propuestas de punto. */
async function eliminarDeVerdad(e) {
  const cfg = ajustes();
  const quita = (l) => l.filter((t) => !e.items.includes(t));
  vis.todas = quita(vis.todas || []); vis.lista = quita(vis.lista || []); // la fila desaparece al instante, sin mensajes
  vis.extra = (vis.extra || []).filter((x) => !e.items.some((t) => t.id === x.id));
  mostrarFilas(); marcarMapa();
  const ids = new Set(e.items.map((t) => t.evento?.id).filter(Boolean));
  if (e.nombre && e.pos) { // las propuestas de punto (kind 7776) de ese sitio: mismo nombre y a ≤250 m
    const celdas = celdasParaRadio(e.pos.lat, e.pos.lon, 300, 6);
    const r = await consultar(cfg.relays, { kinds: [KIND.punto], '#g': celdas, limit: 300 }).catch(() => ({ eventos: [] }));
    for (const ev of r.eventos) { try { const p = JSON.parse(ev.content); if (normalizarNombre(p.nombre) === normalizarNombre(e.nombre) && distanciaM(p, e.pos) <= 250) ids.add(ev.id); } catch { /* ajeno */ } }
  }
  if (!ids.size) return;
  const { sk } = nuevaClave(); // cualquiera sirve: el nodo en modo de pruebas no mira quién firma
  const { resultados: res } = await publicarMinando(cfg.relays, { kind: KIND.borradoPruebas, content: 'borrado de pruebas', tags: [...ids].map((i) => ['e', i]), skHex: sk });
  const ok = res.filter((x) => x.ok).length;
  // Un nodo antiguo (o sin --modo-pruebas) puede «aceptar» el evento sin borrar nada: se comprueba que ya no estén
  let sigue = !ok;
  if (ok) { await new Promise((r) => setTimeout(r, 700)); const quedan = await consultar(cfg.relays, { ids: [...ids], limit: 50 }).catch(() => ({ eventos: [] })); sigue = quedan.eventos.some((x) => x.kind !== KIND.borradoPruebas); }
  if (sigue) { aviso('El nodo no borra en modo de pruebas: arráncalo con la versión actual y --modo-pruebas.', 'error'); cargarExplorar(); } // solo si falla: la fila vuelve
}
/** Fila que se desliza a la izquierda para eliminar (solo pruebas): detrás aparece una franja roja con una papelera. */
function filaBorrable(fila, e) {
  const caja = el('div', { class: 'fila-sw' }, el('div', { class: 'fila-borrar', 'aria-hidden': 'true' }, 'Eliminar'), fila);
  const UMBRAL = 110;
  let x0 = null, dx = 0, id = null, movida = false;
  fila.addEventListener('pointerdown', (ev) => { x0 = ev.clientX; dx = 0; id = ev.pointerId; movida = false; });
  fila.addEventListener('pointermove', (ev) => {
    if (x0 == null || ev.pointerId !== id) return;
    dx = Math.min(0, ev.clientX - x0);
    if (dx < -8) { movida = true; try { fila.setPointerCapture(id); } catch { /* sin captura */ } }
    if (movida) { fila.classList.remove('suelta'); fila.style.transform = `translateX(${dx}px)`; caja.classList.toggle('listo', dx <= -UMBRAL); }
  });
  const soltar = (ev) => {
    if (x0 == null || (ev && ev.pointerId !== id)) return;
    const d = dx; x0 = null;
    fila.classList.add('suelta');
    if (movida && d <= -UMBRAL) { fila.style.transform = 'translateX(-110%)'; setTimeout(() => eliminarDeVerdad(e), 180); } else fila.style.transform = '';
    caja.classList.remove('listo');
  };
  fila.addEventListener('pointerup', soltar); fila.addEventListener('pointercancel', soltar);
  fila.addEventListener('click', (ev) => { if (movida) { ev.stopImmediatePropagation(); ev.preventDefault(); movida = false; } }, true); // un arrastre no abre la ficha
  return caja;
}
function mostrarFilas() {
  const cont = $('#lista');
  vaciar(cont);
  const pos = miPosicion();
  let filas = entradasLista().filter((e) => pasaFiltro(e.sector, e.estado, !e.nombre ? categoriaDeEvidencia(e.items[0].registro) : null));
  filas = filas.map((e) => ({ e, d: pos && e.pos ? distanciaM(pos, e.pos) : Infinity }));
  if (pos) filas.sort((a, b) => a.d - b.d);
  const nota = vis.sinConexion ? ' · sin conexión (guardado en este móvil)' : vis.sinRespuesta?.length ? ` · sin respuesta: ${vis.sinRespuesta.length}` : '';
  $('#estado-lista').textContent = filas.length ? `${filas.length} · ${pos ? 'por distancia' : 'recientes primero (sin tu posición)'}${nota}` : `Nada por aquí${nota}`;
  const km = (d) => (d === Infinity ? '' : d < 1000 ? `${Math.round(d / 10) * 10} m` : `${(d / 1000).toFixed(1)} km`);
  const porPagina = filasPorPagina();
  cont.append(paginador(filas, porPagina, ({ e, d }) => {
    const sec = sectorPorId(e.sector) || SECTORES[0];
    const c = e.nombre ? sec : porId(categoriaDeEvidencia(e.items[0].registro)) || sec;
    const abrir = () => { if (e.poi) return verFichaPoi(e.poi); vis.detalle = true; vis.i = vis.lista.indexOf(e.items[0]); mostrarTarjeta(); };
    const fila = el('button', { type: 'button', class: 'fila-ev secundario e-' + e.estado, onclick: abrir },
      tileCategoria(c),
      el('span', { class: 'fe-txt' }, el('b', {}, e.nombre || tituloAviso(e.items[0].registro, c)), el('span', { class: 'meta' }, `${e.nombre ? sec.etiqueta + ' · ' : ''}${e.items.length > 1 ? (e.nombre ? `${e.items.length} datos` : `${e.items.length} avisos juntos`) : '1 dato'} · ${haceDias(e.fecha)}`)),
      el('span', { class: 'fe-dist' }, km(d)));
    return pruebas() ? filaBorrable(fila, e) : fila; // en modo de pruebas, deslizar a la izquierda elimina el sitio o aviso sin denunciar
  }, filas.length ? `${filas.length} ${filas.length === 1 ? 'sitio o aviso' : 'sitios y avisos'} · ${pos ? 'por distancia' : 'recientes primero'}` : 'Nada por aquí'));
}
const haceDias = (f) => { const d = Math.max(0, Math.round((Date.now() - Date.parse(f)) / 86400000)); return d === 0 ? 'hoy' : `hace ${d} d`; };
const ALTA_ICONO = '<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 21s-6-5.5-6-10a6 6 0 0 1 12 0c0 4.5-6 10-6 10z"/><circle cx="12" cy="11" r="2"/></svg>';
function mostrarTarjeta() {
  if (vis.modo !== 'mapa' && !vis.detalle) { $('#ant').hidden = $('#sig').hidden = true; return mostrarFilas(); }
  $('#ant').hidden = $('#sig').hidden = false;
  const cont = $('#lista');
  vaciar(cont);
  if (vis.detalle) cont.append(el('button', { type: 'button', class: 'secundario volver-lista', onclick: () => { vis.detalle = false; mostrarTarjeta(); } }, '‹ Lista'));
  const n = vis.lista.length;
  vis.i = Math.min(Math.max(0, vis.i), Math.max(0, n - 1));
  $('#ant').disabled = vis.i <= 0;
  $('#sig').disabled = vis.i >= n - 1;
  const nota = vis.sinConexion ? ' · sin conexión (guardado en este móvil)' : vis.sinRespuesta?.length ? ` · sin respuesta: ${vis.sinRespuesta.length}` : '';
  $('#estado-lista').textContent = n ? `${vis.i + 1} de ${n}${nota}` : `Sin evidencias${nota}`;
  if (!n) return;
  const t = vis.lista[vis.i];
  cont.append(t.descartadas ? tarjetaDescartadas(t.descartadas) : pintarTarjeta(t, vis.cfg));
}

const moverTarjeta = (d) => { vis.i += d; mostrarTarjeta(); };

function tarjetaDescartadas(lista) {
  return el('article', { class: 'tarjeta descartadas' },
    el('h3', {}, `Descartadas (${lista.length})`),
    el('p', { class: 'meta' }, 'Firma o esquema inválidos: no se muestran como evidencias.'),
    el('ul', {}, lista.slice(0, 6).map((t) => el('li', {}, `${t.evento.id.slice(0, 10)}… de ${t.evento.pubkey.slice(0, 10)}…: ${t.errores.slice(0, 1).join('; ') || 'firma del registro inválida'}`))));
}

/** Lista corta con ‹ › para no desplazarse: muestra `n` elementos por página. */
function paginador(items, n, pintarItem, resumen = '') {
  let pg = 0;
  const cuerpo = el('div', { class: 'pg-cuerpo' });
  const info = el('span', { class: 'pg-info' });
  const ant = el('button', { type: 'button', class: 'secundario redondo', 'aria-label': 'Página anterior', onclick: () => { pg--; pintar(); } }, '‹');
  const sig = el('button', { type: 'button', class: 'secundario redondo', 'aria-label': 'Página siguiente', onclick: () => { pg++; pintar(); } }, '›');
  const total = Math.max(1, Math.ceil(items.length / n));
  function pintar() {
    vaciar(cuerpo);
    items.slice(pg * n, pg * n + n).forEach((x) => cuerpo.append(pintarItem(x)));
    info.textContent = `${pg + 1} de ${total}`; // centrado entre las dos flechas
    ant.disabled = pg === 0;
    sig.disabled = pg >= total - 1;
  }
  pintar();
  // Pie de página: ‹ página / total · resumen ›, siempre pegado abajo y dentro del área (nunca bajo la barra de pestañas)
  return el('div', { class: 'pg' }, cuerpo, total > 1 ? el('div', { class: 'pager pie-pg' }, ant, info, sig) : null);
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
    t.suya = [...ultimas.values()].find((v) => v.verificador === claveVerificacion(t.id).pub)?.resultado;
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
  const imgs = [r.imagen, ...(r.imagenes_adicionales || [])].filter(Boolean);
  const modoImg = mod.captura?.imagen ?? 'obligatoria';
  if (!imgs.length && modoImg === 'obligatoria') e.push('falta la imagen que exige el módulo');
  if (imgs.length && modoImg === 'ausente') e.push('el módulo no admite imagen');
  const maxImg = mod.captura?.max_imagenes ?? 1;
  if (imgs.length > maxImg) e.push(`${imgs.length} imágenes, pero el módulo admite ${maxImg}`);
  if (new Set(imgs.map((i) => i.hash_sha256)).size !== imgs.length) e.push('imágenes con hash repetido');
  if (r.ubicacion.precision_m < minimo) e.push(`precision_m (${r.ubicacion.precision_m}) menor que la del módulo (${minimo}): ubicación demasiado exacta`);
  if (mod.caducidad_dias && r.valido_hasta && fecha(r.valido_hasta) > new Date(fecha(r.fecha_observacion).getTime() + mod.caducidad_dias * 86400000)) e.push('valido_hasta supera la caducidad del módulo');
  if (riesgoEfectivo(r.privacidad.riesgo, mod.perfil_privacidad?.riesgo_base ?? 'bajo', r.privacidad.pii_detectado) !== r.privacidad.riesgo) e.push('el riesgo declarado es menor que el efectivo');
  return e;
}

/** Mapa pequeño centrado en un lugar; el pin es un marcador del propio mapa, así que se mueve con él. */
function miniMapaEn(lienzo, u, { estado = 'pend', sector = 'mixto', z = 17 } = {}) {
  const clave = `${u.lat},${u.lon},${estado},${sector}`;
  if (lienzo.dataset.clave === clave && vis.miniMapa) return;
  lienzo.dataset.clave = clave;
  vis.miniMapa?.destruir();
  vis.miniMapa = crearMapa(lienzo, { urlTesela, centro: { lat: u.lat, lon: u.lon }, z });
  vis.miniMapa.marcar([{ lat: u.lat, lon: u.lon, estado, sector, t: null }]);
}
/** Abre la navegación hacia un punto en la app de mapas del móvil (solo el destino, al pulsar). */
function llevarme(u) {
  const ll = `${u.lat},${u.lon}`;
  const ua = navigator.userAgent;
  const url = /iPhone|iPad|iPod|Macintosh/.test(ua) && 'ontouchend' in document ? `https://maps.apple.com/?daddr=${ll}&dirflg=w`
    : /Android/.test(ua) ? `geo:${ll}?q=${ll}`
    : `https://www.openstreetmap.org/?mlat=${u.lat}&mlon=${u.lon}#map=18/${u.lat}/${u.lon}`;
  window.open(url, '_blank', 'noopener,noreferrer');
}
function pintarTarjeta(t, cfg) {
  const r = t.registro;
  const carta = el('article', { class: 'tarjeta' });
  if (!r) return carta.append(el('p', { class: 'error' }, t.errores.join(' '))), carta;

  // --- cara «Foto»: una imagen a la vez (con ‹ › si hay varias páginas)
  const imagenes = [r.imagen, ...(r.imagenes_adicionales || [])].filter(Boolean);
  let k = 0;
  const marco = el('div', { class: 'marco' });
  const posImg = el('span', { class: 'meta' });
  const chipImg = el('span', { class: 'chip' }, 'imagen …');
  chipImg.hidden = true;
  const estadoImg = new Map(); // i -> true | false (descarga y hash)
  const resumenImg = () => {
    if (estadoImg.size < imagenes.length) return;
    const mal = [...estadoImg.values()].filter((v) => !v).length;
    chipImg.hidden = false;
    chipImg.className = 'chip ' + (mal ? 'mal' : 'ok');
    chipImg.textContent = mal ? `imagen ✗ (${mal}/${imagenes.length})` : imagenes.every((x) => x.descartada) ? 'foto descartada 🗑' : imagenes.every((x) => x.sellada) ? 'sellada 🔒' : `imagen${imagenes.length > 1 ? 'es' : ''} ✓`;
  };
  const pedir = (i) => {
    const im = imagenes[i];
    if (im.descartada) { imgCache.set(im.hash_sha256, 'descartada'); estadoImg.set(i, true); resumenImg(); return; }
    if (im.sellada) { imgCache.set(im.hash_sha256, 'sellada'); estadoImg.set(i, true); resumenImg(); return; }
    if (imgCache.has(im.hash_sha256) || estadoImg.has(i)) return;
    descargarBlob(t.servidores, im.hash_sha256).then((d) => {
      if (d && d.hashCoincide) { const u = URL.createObjectURL(d.blob); urls.add(u); imgCache.set(im.hash_sha256, u); estadoImg.set(i, true); }
      else { imgCache.set(im.hash_sha256, d ? 'hash' : 'falta'); estadoImg.set(i, false); }
      resumenImg(); if (k === i) verImagen();
    });
  };
  function verImagen() {
    vaciar(marco);
    const im = imagenes[k];
    if (im.descartada) imgCache.set(im.hash_sha256, 'descartada'); else if (im.sellada) imgCache.set(im.hash_sha256, 'sellada'); // sin descarga: se pinta al momento
    const v = imgCache.get(im.hash_sha256);
    if (!v) marco.append(el('span', { class: 'meta' }, 'Cargando imagen…'));
    else if (v === 'hash') marco.append(el('span', { class: 'error' }, 'La imagen no coincide con su hash: descartada.'));
    else if (v === 'descartada') marco.append(el('div', { class: 'sellada' }, el('b', {}, '🗑 Foto descartada'), el('span', { class: 'meta' }, `La foto solo sirvió para leer los datos y no se guardó (minimización de datos). Queda su huella: ${im.hash_sha256.slice(0, 10)}… Lo confirman otras personas desde el lugar.`)))
    else if (v === 'sellada') marco.append(el('div', { class: 'sellada' }, el('b', {}, '🔒 Foto sellada'), el('span', { class: 'meta' }, `Cifrada y repartida en ${im.sellada.n} nodos; solo la abren ${im.sellada.umbral} de ${im.sellada.sobres.length} custodios (orden judicial o auditoría) y cada acceso queda registrado. Hash ${im.hash_sha256.slice(0, 10)}…`)));
    else if (v === 'falta') marco.append(el('span', { class: 'error' }, 'Imagen no disponible en los servidores.'));
    else marco.append(el('img', { src: v, alt: imagenes.length > 1 ? `Página ${k + 1} de ${imagenes.length}, anonimizada` : 'Imagen anonimizada de la evidencia' }));
    posImg.textContent = imagenes.length > 1 ? `Página ${k + 1} de ${imagenes.length}` : '';
    pedir(k);
    if (k + 1 < imagenes.length) pedir(k + 1);
    prevImg.hidden = nextImg.hidden = imagenes.length < 2;
    prevImg.disabled = k === 0;
    nextImg.disabled = k === imagenes.length - 1;
  }
  const prevImg = el('button', { type: 'button', class: 'secundario redondo', 'aria-label': 'Página anterior', onclick: () => { k--; verImagen(); } }, '‹');
  const nextImg = el('button', { type: 'button', class: 'secundario redondo', 'aria-label': 'Página siguiente', onclick: () => { k++; verImagen(); } }, '›');
  const caraFoto = el('div', { class: 'cara cara-foto' }, marco, el('div', { class: 'pager' }, prevImg, posImg, nextImg));

  // --- cara «Datos»: paginada
  const entradas = Object.entries(r.datos || {});
  const texto = (v) => (typeof v === 'object' && v !== null ? Object.values(v).map((x) => (typeof x === 'object' ? JSON.stringify(x) : x)).join(' · ') : String(v));
  const filasDatos = [];
  for (const [nombre, v] of entradas) {
    const titulo = t.modulo?.esquema_datos?.properties?.[nombre]?.title || nombre.replace(/_/g, ' ');
    if (Array.isArray(v)) { filasDatos.push({ titulo, valor: '' }); v.forEach((o) => filasDatos.push({ valor: texto(o), sub: true })); }
    else filasDatos.push({ titulo, valor: texto(v) });
  }
  const caraDatos = el('div', { class: 'cara cara-datos' }, paginador(filasDatos, 6, (f) => el('div', { class: 'dato' + (f.sub ? ' sub' : '') }, f.titulo ? el('b', {}, f.titulo + (f.valor ? ': ' : '')) : null, f.valor)),
    el('p', { class: 'meta' }, `${new Date(r.fecha_observacion).toLocaleString('es-ES')} · `,
      el('a', { href: `https://www.openstreetmap.org/?mlat=${r.ubicacion.lat}&mlon=${r.ubicacion.lon}#map=18/${r.ubicacion.lat}/${r.ubicacion.lon}`, target: '_blank', rel: 'noopener noreferrer' }, 'Ver en el mapa'),
      ` (±${r.ubicacion.precision_m} m)`),
    (() => { const ds = delMismoLugar(t), n = ds.length, m = new Set(ds.map((x) => x.registro.autor)).size; return el('p', { class: 'meta' }, n > 1 ? `${n} evidencias · ${m} ${m === 1 ? 'testigo' : 'testigos'} en este lugar · ` : 'Una evidencia en este lugar · ', el('button', { type: 'button', class: 'secundario enlace', onclick: () => verLugar(t) }, 'Ver el lugar')); })(),
    el('p', { class: 'meta mono' }, 'autor ' + r.autor.slice(0, 12) + '… · ' + r.licencia),
    t.errores.length ? el('p', { class: 'error' }, 'Problemas: ' + t.errores.slice(0, 2).join('; ')) : null);
  caraDatos.hidden = true;

  const bFoto = el('button', { type: 'button', 'aria-pressed': 'true' }, 'Foto');
  const bDatos = el('button', { type: 'button', 'aria-pressed': 'false' }, 'Datos');
  const cambiar = (datos) => {
    caraFoto.hidden = datos; caraDatos.hidden = !datos;
    bFoto.setAttribute('aria-pressed', String(!datos)); bDatos.setAttribute('aria-pressed', String(datos));
  };
  bFoto.addEventListener('click', () => cambiar(false));
  bDatos.addEventListener('click', () => cambiar(true));

  const chips = el('div', { class: 'chips' }, t.chips.map(([n, ok]) => el('span', { class: 'chip ' + (ok ? 'ok' : 'mal') }, `${n} ${ok ? '✓' : '✗'}`)), chipImg, r.metodo_obtencion?.origen === 'digital' ? el('span', { class: 'chip mal', title: 'Se leyó de un PDF o una captura subidos: no se pudo comprobar con la cámara en directo y pesa menos.' }, 'ticket digital · sin cámara') : null);
  const acciones = miClave(r) // sin cuentas: la evidencia es mía si su clave (de sesión) sale de mi secreto

    ? el('div', { class: 'acciones' }, el('small', { class: 'meta' }, 'Es tuya.'), el('button', { type: 'button', class: 'secundario', onclick: () => retirar(t, cfg) }, 'Retirar'))
    : el('div', { class: 'acciones' },
      ...(esAviso(r)
        ? [el('button', { type: 'button', class: t.suya === 'confirma' ? 'activo' : '', onclick: () => verificar(t, 'confirma', cfg) }, 'Sigue igual'),
          el('button', { type: 'button', class: t.suya === 'contradice' ? 'activo' : 'secundario', onclick: () => verificar(t, 'contradice', cfg) }, 'Ya no está')]
        // Los datos (carta, precios…) no se confirman con un clic: se vuelve a capturar y se comparan las dos lecturas.
        : [el('button', { type: 'button', onclick: () => { const tarea = Object.keys(TAREAS).find((k) => TAREAS[k].cubre(r)); tarea ? aportarDato(r.ubicacion?.nombre || '', tarea, t) : aviso('Este tipo de dato aún no se puede corroborar desde aquí.'); } }, 'Volver a capturar')]));
  carta.append(
    el('div', { class: 'cabecera-tarjeta' }, el('h3', {}, t.modulo?.titulo || r.tipo), el('div', { class: 'segmentos mini' }, bFoto, bDatos)),
    caraFoto, caraDatos, chips,
    el('div', { class: 'pie-tarjeta' }, el('span', { class: 'verifs' }, `${t.confirman} ✓ · ${t.contradicen} ✗`), acciones));
  // Sin foto que ver (nunca la hubo o se descartó tras leerla): nada de pantalla de imagen; la tarjeta es solo sus datos, compacta.
  if (imagenes.length && !imagenes.every((im) => im.descartada)) verImagen();
  else {
    carta.classList.add('compacta');
    caraFoto.hidden = true; caraDatos.hidden = false;
    bFoto.parentElement.hidden = true;
    prevImg.hidden = nextImg.hidden = true;
    if (esAviso(r)) { // un aviso de un toque: solo título, mapa pequeño y acciones (decisión del usuario)
      const cat = porId(categoriaDeEvidencia(r));
      const titulo = (r.tipo === 'contenedor' || r.tipo === 'lugar.publico' ? tituloAviso(r, cat || { etiqueta: 'Aviso' }) : cat?.etiqueta ?? t.modulo?.titulo ?? 'Aviso') + (r.ubicacion?.nombre ? ` · ${r.ubicacion.nombre}` : '');
      const mini = el('div', { class: 'mapa mapa-mini mini-aviso', role: 'img', 'aria-label': 'Mapa centrado en el lugar del aviso' });
      carta.replaceChildren(el('h3', {}, titulo), el('div', { class: 'mini-mapa mini-aviso-caja' }, mini), acciones);
      if (r.ubicacion) {
        if (r.tipo !== 'incidencia') acciones.append(el('button', { type: 'button', class: 'secundario', onclick: (ev) => {
          const ops = AVERIAS[categoriaDeEvidencia(r)] || [['roto', 'Rota o dañada']];
          if (ops.length === 1) return marcarAveria(r, titulo, ops[0][0]);
          ev.currentTarget.replaceWith(el('div', { class: 'averia-opc' }, ops.map(([id, t]) => el('button', { type: 'button', class: 'secundario', onclick: () => marcarAveria(r, titulo, id, t) }, t))));
        } }, 'Marcar avería'));
        acciones.append(el('button', { type: 'button', class: 'secundario llevarme', onclick: () => llevarme(r.ubicacion) }, 'Llevarme aquí'));
        setTimeout(() => miniMapaEn(mini, r.ubicacion, { estado: estadoCompletud(t), sector: sectorDeEvidencia(r) }), 0);
      }
      return carta;
    }
  }
  return carta;
}

/** Retira una evidencia propia: evento de borrado (NIP-09) que los nodos replican y aplican (también a la imagen). */
async function retirar(t, cfg) {
  if (!confirm('¿Retirar esta evidencia? Se pedirá a todos los nodos que la borren. No se puede deshacer, y quien ya la haya copiado puede conservarla.')) return;
  const params = { kind: KIND.borrado, content: 'Retirada por su autoría', tags: [['e', t.evento.id], ['k', String(KIND.evidencia)]], skHex: miClave(t.registro)?.sk };
  if (!pruebas()) return enviarProgramado(params, 'Retirada programada: se pedirá de forma anónima a varios nodos.');
  const { resultados: res } = await publicarMinando(cfg.relays, params);
  const ok = res.filter((r) => r.ok).length;
  aviso(ok ? `Retirada pedida a ${ok} de ${res.length} relay(s). Los nodos la irán aplicando.` : 'No se pudo pedir la retirada a ningún relay.', ok ? 'info' : 'error');
  if (ok) cargarExplorar();
}

/**
 * Si esta captura se hizo para corroborar otra («Volver a capturar»), se comparan las dos lecturas y se firma una verificación
 * `corroboracion_independiente` con el resultado (confirma / contradice). Nada de clics de «confirmar»: manda la comparación.
 */
async function corroborarSiProcede(registro) {
  if (cap.validando) { // alta hecha para validar un sitio nuevo: logro local (insignia), el nodo ya lo cuenta como segundo autor
    cap.validando = null;
    const nuevas = registrarLogro('validacion');
    if (nuevas.length) aviso('Insignia: ' + nuevas.map((i) => i.titulo).join(', ') + '.');
  }
  const obj = cap.corroborar;
  cap.corroborar = null;
  if (!obj?.registro || !obj.evento) return;
  try {
    if (registro.autor === obj.registro.autor) return aviso('Esta captura es de tu misma sesión: no cuenta como corroboración independiente.');
    const c = compararDatos(registro.tipo, obj.registro.datos, registro.datos);
    if (c.resultado === 'no_concluyente') return aviso(`No se pudo comparar con claridad (${c.detalle}). Queda como una evidencia más.`);
    const { sk, pub } = claveVerificacion(obj.id);
    const v = { version_nucleo: VERSION_NUCLEO, evidencia_sha256: obj.id, verificador: pub, metodo: 'corroboracion_independiente', resultado: c.resultado,
      evidencia_corroborante_sha256: idRegistro(registro), confianza: Math.max(0.5, c.similitud), detalle: c.detalle, fecha: new Date().toISOString(), version_verificador: VERSION_APP };
    v.firma = firmarRegistro(v, sk);
    const err = validar(await esquema('verificacion'), v);
    if (err.length) throw new Error(err.join('; '));
    const params = { kind: KIND.verificacion, content: JSON.stringify(v), tags: [['e', obj.evento.id], ['moondo', VERSION_NUCLEO]], skHex: sk };
    if (!pruebas()) await enviarProgramado(params, 'Corroboración programada.');
    else {
      const { resultados } = await publicarMinando(ajustes().relays, params);
      if (!resultados.some((x) => x.ok)) throw new Error('Ningún relay aceptó la corroboración.');
    }
    aviso(c.resultado === 'confirma' ? `Coincide con lo anterior: corroborado. ${c.detalle}` : `Difiere de lo anterior: se registra la discrepancia. ${c.detalle}`, c.resultado === 'confirma' ? 'info' : 'error');
  } catch (e) { aviso('No se pudo registrar la corroboración: ' + e.message, 'error'); }
}
async function verificar(t, resultado, cfg) {
  try {
    const { sk, pub } = claveVerificacion(t.id); // siempre la misma para esta evidencia: rectificar sustituye, no suma
    const v = { version_nucleo: VERSION_NUCLEO, evidencia_sha256: t.id, verificador: pub, metodo: 'auditoria_humana', resultado, fecha: new Date().toISOString(), version_verificador: VERSION_APP };
    v.firma = firmarRegistro(v, sk);
    const err = validar(await esquema('verificacion'), v);
    if (err.length) throw new Error(err.join('; '));
    const params = { kind: KIND.verificacion, content: JSON.stringify(v), tags: [['e', t.evento.id], ['moondo', VERSION_NUCLEO]], skHex: sk };
    if (!pruebas()) return await enviarProgramado(params, 'Verificación programada: saldrá de forma anónima.');
    const { resultados: res } = await publicarMinando(cfg.relays, params);
    if (!res.some((r) => r.ok)) throw new Error('Ningún relay aceptó la verificación.');
    aviso('Verificación publicada.');
    await cargarExplorar();
  } catch (e) {
    aviso(e.message, 'error');
  }
}

// ------------------------------------------------------------ envío anónimo (relé cifrado + cola diferida; ver envio.js y oculto.js)
const pruebas = () => ajustesGuardados().pruebas === true;
const colaEnvio = almacenIDB();
let _vivos = { t: 0, v: [] };
async function nodosVivos() {
  if (Date.now() - _vivos.t < 60000 && _vivos.v.length) return _vivos.v;
  const { semillas, raiz } = await cargarRed();
  _vivos = { t: Date.now(), v: await descubrirNodos({ semillas, raiz }) };
  return _vivos.v;
}
async function programarEnvio(lote) {
  await programar(colaEnvio, lote, { ventanaMs: VENTANAS[ajustesGuardados().retraso ?? '10 min'] ?? 0 });
  bombear();
}
/** Encola un evento para varios nodos de operadores distintos (nunca directo desde el móvil). */
async function enviarProgramado(params, texto) {
  const destinos = elegirDiversos(await nodosVivos(), { n: 3 });
  if (!destinos.length) throw new Error('No hay nodos de operadores de confianza a los que enviar de forma anónima.');
  await programarEnvio({ eventos: destinos.map((n) => ({ destino: { url: n.url, clave: n.clave }, params })) });
  aviso(texto);
}
let bombeando = false;
async function bombear() {
  if (bombeando || pruebas()) return;
  bombeando = true;
  try {
    const r = await procesar(colaEnvio, { descubrir: nodosVivos });
    if (r.enviadas) aviso(`Enviadas ${r.enviadas} pieza(s) de forma anónima${r.pendientes ? `; quedan ${r.pendientes}` : ''}.`);
    if (r.fallidas) aviso(`${r.fallidas} pieza(s) no se pudieron entregar tras muchos intentos.`, 'error');
  } catch { /* se reintenta en la siguiente ronda */ } finally { bombeando = false; }
}
function iniciarEnvio() {
  if (!('indexedDB' in window)) return;
  bombear();
  setInterval(bombear, 30000);
  // sobres señuelo a horas aleatorias mientras la app está abierta: el tráfico real se confunde con ellos
  const siguiente = () => setTimeout(async () => { if (!pruebas() && Math.random() < 0.6) { try { await emitirSenuelos(await nodosVivos()); } catch { /* nada */ } } siguiente(); }, (2 + Math.random() * 6) * 60000);
  siguiente();
}

// ------------------------------------------------------------ AJUSTES
function pintarNodo() {
  const auto = ajustesGuardados().auto !== false;
  $('#auto-nodo').checked = auto;
  $('#nodo-auto').hidden = !auto;
  $('#nodo-manual').hidden = auto;
  const n = nodoActual;
  $('#nodo-info').textContent = n
    ? `Nodo asignado: ${n.url} · carga ${Math.round(n.carga.puntuacion * 100)} % · ${n.rtt} ms · ${n.candidatos} nodo(s) conocidos`
    : 'No he encontrado una red de nodos: uso el servidor de esta misma web (o los de «manual»).';
}

function pintarAjustes() {
  const cfg = ajustesGuardados();
  pintarNodo();
  $('#pruebas').checked = cfg.pruebas === true;
  $('#trabajitos').checked = cfg.trabajitos === true;
  $('#retraso').value = cfg.retraso ?? '10 min';
  $('#relays').value = cfg.relays.join('\n');
  $('#blossom').value = cfg.blossom.join('\n');
  $('#licencia').value = cfg.licencia;
  $('#vision-url').value = cfg.vision?.url || '';
  $('#vision-modelo').value = cfg.vision?.modelo || '';
}

function iniciarAjustes() {
  // Las casillas y los desplegables se guardan al cambiarlos (antes se perdían en silencio al salir sin pulsar «Guardar»);
  // los textos (servidores, visión) siguen esperando a «Guardar», porque a medio escribir no son válidos.
  const guardar = ({ textos = true, silencioso = false } = {}) => {
    const previos = ajustesGuardados();
    const lineas = (id) => $(id).value.split('\n').map((s) => s.trim()).filter(Boolean);
    const auto = $('#auto-nodo').checked;
    const relays = auto || !textos ? previos.relays : lineas('#relays'), blossom = auto || !textos ? previos.blossom : lineas('#blossom');
    if (relays.some((u) => !/^wss?:\/\//.test(u)) || blossom.some((u) => !/^https?:\/\//.test(u))) return aviso('Los relays empiezan por ws:// o wss:// y los servidores de imágenes por http(s)://', 'error');
    const visionUrl = textos ? $('#vision-url').value.trim() : previos.vision?.url || '';
    if (visionUrl && !/^https?:\/\//.test(visionUrl)) return aviso('El servidor de visión empieza por http(s)://', 'error');
    const vision = textos ? { url: visionUrl, modelo: $('#vision-modelo').value.trim() } : previos.vision;
    guardarAjustes({ auto, trabajitos: $('#trabajitos').checked, pruebas: $('#pruebas').checked, retraso: $('#retraso').value, relays, blossom, licencia: $('#licencia').value, ...(vision ? { vision } : {}) });
    if (!silencioso) aviso('Ajustes guardados.');
    if (auto && !nodoActual) buscarNodo().then(pintarNodo);
    pintarNodo();
  };
  $('#guardar-ajustes').addEventListener('click', () => guardar());
  for (const id of ['#trabajitos', '#pruebas', '#retraso', '#licencia', '#auto-nodo']) $(id).addEventListener('change', () => guardar({ textos: false, silencioso: true }));
  $('#otro-nodo').addEventListener('click', async () => {
    $('#nodo-info').textContent = 'Buscando nodos…';
    const n = await buscarNodo();
    pintarNodo();
    aviso(n ? `Nodo asignado: ${n.url}` : 'No encontré ningún nodo.', n ? 'info' : 'error');
  });
  $('#trabajitos').addEventListener('change', () => { if ($('#trabajitos').checked && 'Notification' in window && Notification.permission === 'default') Notification.requestPermission().catch(() => {}); });
  $('#nueva-clave').addEventListener('click', () => {
    if (!confirm('Se generará un secreto nuevo. Si no guardaste el actual, ya no podrás retirar lo que publicaste desde este móvil ni cambiar tus verificaciones. ¿Continuar?')) return;
    localStorage.setItem('moondo.sk', nuevaClave().sk);
    $('#clave-visible').value = '';
    pintarAjustes();
    aviso('Secreto nuevo creado.');
  });
  $('#exportar-clave').addEventListener('click', () => { $('#clave-visible').value = secretoLocal(); });
  $('#importar-clave').addEventListener('click', () => {
    const v = $('#clave-visible').value.trim().toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(v)) return aviso('La clave son 64 caracteres hexadecimales.', 'error');
    try { publicaDe(v); } catch { return aviso('Esa clave no es válida (fuera de rango).', 'error'); }
    if (v === secretoLocal()) return aviso('Ese ya es el secreto de este dispositivo.');
    if (!confirm('Vas a sustituir el secreto de este dispositivo. Si no guardaste el actual, ya no podrás retirar lo que publicaste con él. ¿Continuar?')) return;
    localStorage.setItem('moondo.sk', v);
    $('#clave-visible').value = '';
    pintarAjustes();
    aviso('Clave importada.');
  });
}

// ------------------------------------------------------------ arranque
async function arrancar() {
  for (const b of document.querySelectorAll('.tabs button')) b.addEventListener('click', () => ir(b.dataset.ir));
  $('#logo-mascota').append(el('img', { src: 'icono.svg', width: 34, height: 34, alt: '', class: 'logo-tierra' })); // el logo es la Tierra (icono.svg) hasta tener otra propuesta; la mascota con cara solo guía en Capturar
  $('#mascota-vacio').append(crearMascota(96, 'mirando'));
  $('#ant').addEventListener('click', () => moverTarjeta(-1));
  $('#sig').addEventListener('click', () => moverTarjeta(1));
  document.addEventListener('keydown', (e) => {
    if ($('#explorar').hidden || !enTarjeta() || /INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName)) return;
    if (e.key === 'ArrowLeft') moverTarjeta(-1); else if (e.key === 'ArrowRight') moverTarjeta(1);
  });
  // Deslizar o usar las flechas solo pasa de TARJETA: en la lista de filas reiniciaba la paginación (y en modo de pruebas chocaba con deslizar para borrar)
  const enTarjeta = () => vis.modo !== 'mapa' && vis.detalle;
  let x0 = null;
  $('#lista').addEventListener('pointerdown', (e) => { x0 = e.clientX; });
  $('#lista').addEventListener('pointerup', (e) => { if (x0 !== null && enTarjeta() && Math.abs(e.clientX - x0) > 60 && !e.target.closest('button, a')) moverTarjeta(e.clientX < x0 ? 1 : -1); x0 = null; });
  const pestanasAj = [...document.querySelectorAll('[data-aj]')];
  const elegirAj = (b) => {
    for (const o of pestanasAj) { o.setAttribute('aria-selected', String(o === b)); o.tabIndex = o === b ? 0 : -1; $('#aj-' + o.dataset.aj).hidden = o !== b; }
    $('#barra-ajustes').hidden = b.dataset.aj === 'identidad';
    if (b.dataset.aj !== 'identidad') $('#clave-visible').value = ''; // el secreto no se queda a la vista al cambiar de pestaña
  };
  for (const b of pestanasAj) {
    b.addEventListener('click', () => elegirAj(b));
    b.addEventListener('keydown', (e) => { // patrón de pestañas: flechas para moverse entre ellas
      const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
      if (!d) return;
      e.preventDefault(); e.stopPropagation();
      const n = pestanasAj[(pestanasAj.indexOf(b) + d + pestanasAj.length) % pestanasAj.length];
      elegirAj(n); n.focus();
    });
  }
  $('#refrescar').addEventListener('click', () => { vis.fichaPoi = null; vis.lugarActual = null; pintarLugar(); vis.celdasExtra = null; vis.filtroLista = null; cargarExplorar(); });
  for (const b of document.querySelectorAll('.seg3 button')) b.addEventListener('click', () => { vis.fichaPoi = null; vis.lugarActual = null; pintarLugar(); mostrarModo(b.dataset.modo); });
  construirFiltros();
  $('#lugar-salir').addEventListener('click', salirDelLugar);
  $('#lugar-fusionar').addEventListener('click', ofrecerFusion);
  $('#lugar-denunciar').addEventListener('click', abrirDenuncia);
  $('#lugar-mover').addEventListener('click', abrirMover);
  $('#mover-enviar').addEventListener('click', enviarMover);
  $('#mover-cancelar').addEventListener('click', () => { $('#lugar-mover-panel').hidden = true; mapaMover?.destruir(); mapaMover = null; });
  $('#lugar-cerrado').addEventListener('click', () => { const s = sitioActual(); if (s) aportarDato(s.nombre, 'cerrado'); });
  // «Cerrado definitivamente» es la denuncia con ese motivo: con dos personas distintas cerca, el sitio se retira de la lista
  $('#lugar-cerrado-def').addEventListener('click', () => { abrirDenuncia(); $('#denuncia-motivo').value = 'cerrado_definitivo'; });
  $('#lugar-validar').addEventListener('click', () => { const poi = vis.fichaPoi; if (!poi) return; ir('capturar'); reiniciarCaptura(); cap.nombreLugar = poi.nombre; cap.validando = poi; iniciarAlta(TIPOS_SITIO.find((t) => t.tareas.length === poi.tareas?.length && t.tareas.every((x) => poi.tareas.includes(x)))); });
  $('#denuncia-cancelar').addEventListener('click', () => { $('#lugar-denuncia').hidden = true; });
  $('#denuncia-enviar').addEventListener('click', enviarDenuncia);
  $('#trabajito-si').addEventListener('click', empezarTrabajito);
  $('#trabajito-ficha').addEventListener('click', () => { if (trabajito) verFichaPoi(trabajito.poi); });
  $('#trabajito-no').addEventListener('click', () => { if (trabajito) posponer(claveTarea(trabajito.poi, trabajito.tarea)); mostrarTrabajito(null); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) buscarTrabajitos(); });
  setInterval(() => buscarTrabajitos(), 5 * 60000);
  $('#mi-sitio').addEventListener('click', irAMiSitio);
  iniciarAjustes();
  iniciarEnvio();
  const eligiendo = ajustesGuardados().auto !== false ? buscarNodo() : null; // en paralelo con el resto del arranque
  await iniciarCaptura();
  await eligiendo;
  ir('explorar');
  buscarTrabajitos(true);
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
}

arrancar().catch((e) => { document.body.prepend(el('p', { class: 'aviso error' }, 'Error al iniciar: ' + e.message)); });
