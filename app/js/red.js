// Red de nodos: el móvil descubre los nodos disponibles y elige uno según su carga y su latencia, sin coordinador
// central. Ver docs/NODOS.md. Las funciones puras se prueban en app/test/red.test.mjs.
import { firmaValida } from './nucleo.js';

// Raíz de confianza de la lista de semillas. DE DESARROLLO (clave determinista de los ejemplos): en producción
// hay que sustituirla (tools/firmar_semillas.py). Debe coincidir con nucleo.pub_ejemplo('semillas') de Python.
export const CLAVE_SEMILLAS = '5e116c53e373f6fe189a0bd4b4e37f97be1c71eb1c90ecc10e7fe99f48d57305';
const CAMPOS = ['v', 'clave', 'url', 'relay', 'blossom', 'carga', 'vecinos', 'certificado', 'zonas', 'tipo', 'fecha', 'caduca', 'firma'];
const PREFIJO_G = /^[0-9bcdefghjkmnpqrstuvwxyz]{1,8}$/;
export const zonasValidas = (z) => Array.isArray(z) && z.length <= 16 && new Set(z).size === z.length && z.every((x) => typeof x === 'string' && PREFIJO_G.test(x));
const NUMEROS = ['peticiones_min', 'conexiones', 'eventos', 'imagenes', 'capacidad', 'puntuacion'];
const urlOk = (u) => typeof u === 'string' && u.length <= 200 && /^https?:\/\/[^\s/?#]+(:\d+)?$/.test(u);
const num = (x) => typeof x === 'number' && Number.isFinite(x) && x >= 0;

/** Mismas reglas que tools/nodo.py: forma exacta, vigencia y firma BIP-340. La URL se comprueba aparte. */
export function anuncioValido(a, ahora = Date.now() / 1000) {
  try {
    if (!a || typeof a !== 'object' || Array.isArray(a)) return false;
    const claves = Object.keys(a);
    if (claves.length !== CAMPOS.length || !CAMPOS.every((c) => claves.includes(c))) return false;
    const c = a.carga;
    return a.v === 1 && /^[a-f0-9]{64}$/.test(a.clave) && urlOk(a.url) && typeof a.relay === 'string' && a.relay.startsWith('/')
      && typeof a.blossom === 'string' && a.blossom.startsWith('/') && c && typeof c === 'object' && NUMEROS.every((k) => num(c[k])) && c.capacidad > 0
      && Array.isArray(a.vecinos) && a.vecinos.length <= 20 && a.vecinos.every(urlOk)
      && zonasValidas(a.zonas) && (a.tipo === 'fijo' || a.tipo === 'movil')
      && (a.certificado === null || certificadoValido(a.certificado, a.clave, ahora))
      && Number.isInteger(a.fecha) && Number.isInteger(a.caduca) && a.fecha <= ahora + 60 && a.caduca > ahora && a.caduca - a.fecha <= 600
      && /^[a-f0-9]{128}$/.test(a.firma) && firmaValida(a, a.clave, a.firma);
  } catch {
    return false;
  }
}

// ---- operadores (ver tools/operadores.py): quién está detrás de cada nodo, sin cuentas de usuario
const HEX64 = /^[a-f0-9]{64}$/, HEX128 = /^[a-f0-9]{128}$/;
const AVALES_NECESARIOS = 2;

export function avalValido(a) {
  try {
    return !!a && typeof a === 'object' && Object.keys(a).sort().join() === 'avalado,avalista,fecha,firma,v' && a.v === 1
      && HEX64.test(a.avalista) && HEX64.test(a.avalado) && a.avalista !== a.avalado && Number.isInteger(a.fecha)
      && HEX128.test(a.firma) && firmaValida(a, a.avalista, a.firma);
  } catch { return false; }
}

/** Forma, vigencia, firma del operador y que es de ESTE nodo. No dice si el operador es de fiar (`operadorConfiable`). */
export function certificadoValido(c, nodoPub, ahora = Date.now() / 1000) {
  try {
    return !!c && typeof c === 'object' && Object.keys(c).sort().join() === 'avales,caduca,fecha,firma,nodo,operador,pais,proveedor,v' && c.v === 1
      && HEX64.test(c.operador) && c.nodo === nodoPub && typeof c.pais === 'string' && /^[A-Z]{2}$/.test(c.pais)
      && typeof c.proveedor === 'string' && /^[a-z0-9._-]{1,40}$/.test(c.proveedor)
      && Number.isInteger(c.fecha) && Number.isInteger(c.caduca) && c.fecha <= ahora + 60 && c.caduca > ahora && c.caduca - c.fecha <= 400 * 86400
      && Array.isArray(c.avales) && c.avales.length <= 8 && c.avales.every(avalValido)
      && HEX128.test(c.firma) && firmaValida(c, c.operador, c.firma);
  } catch { return false; }
}

/** Fundador, o avalado por al menos 2 fundadores distintos. */
export function operadorConfiable(c, fundadores) {
  if (fundadores.includes(c.operador)) return true;
  return new Set(c.avales.filter((a) => a.avalado === c.operador && fundadores.includes(a.avalista)).map((a) => a.avalista)).size >= AVALES_NECESARIOS;
}

/** Operadores fundadores de la lista firmada del proyecto (app/semillas.json). */
export function operadoresRaiz(d) {
  try {
    if (!d || d.clave !== CLAVE_SEMILLAS || !Array.isArray(d.operadores) || !firmaValida(d, d.clave, d.firma)) return [];
    return d.operadores.filter((x) => HEX64.test(x));
  } catch { return []; }
}

/** Custodios de las imágenes selladas y su umbral, de la lista firmada del proyecto. Sin lista válida: ninguno (no se puede sellar). */
export function custodiosRaiz(d) {
  try {
    if (!d || d.clave !== CLAVE_SEMILLAS || !Array.isArray(d.custodios) || !firmaValida(d, d.clave, d.firma)) return { claves: [], umbral: 0 };
    const claves = [...new Set(d.custodios.filter((x) => HEX64.test(x)))];
    return Number.isInteger(d.umbral_custodios) && d.umbral_custodios >= 2 && d.umbral_custodios <= claves.length ? { claves, umbral: d.umbral_custodios } : { claves: [], umbral: 0 };
  } catch { return { claves: [], umbral: 0 }; }
}

/** {operador, pais, proveedor, confiable} de un anuncio ya validado, o null si el nodo no declara operador. */
export function infoOperador(a, fundadores) {
  const c = a.certificado;
  return c ? { operador: c.operador, pais: c.pais, proveedor: c.proveedor, confiable: operadorConfiable(c, fundadores) } : null;
}

/** ¿Se puede añadir este nodo a los ya usados? Un operador y un proveedor, una sola vez; un país, como mucho `maxPorPais`. */
export function compatible(usados, nodo, maxPorPais = 2) {
  const o = nodo.operador;
  if (!o || !o.confiable) return false;
  return !usados.some((u) => u.operador.operador === o.operador || u.operador.proveedor === o.proveedor)
    && usados.filter((u) => u.operador.pais === o.pais).length < maxPorPais;
}

/** Hasta `n` nodos de operadores de fiar sin repetir operador ni proveedor (y con tope por país). El orden de entrada manda (más libres primero). */
export function elegirDiversos(nodos, { n, maxPorPais = 2 } = {}) {
  const elegidos = [];
  for (const x of nodos) if (elegidos.length < n && compatible(elegidos, x, maxPorPais)) elegidos.push(x);
  return elegidos;
}

/** Lista de semillas firmada (app/semillas.json): solo vale si la firma es de la clave del proyecto. */
export function semillasValidas(d) {
  try {
    if (!d || d.clave !== CLAVE_SEMILLAS || !Array.isArray(d.semillas) || !firmaValida(d, d.clave, d.firma)) return [];
    return d.semillas.map((u) => u.replace(/\/$/, '')).filter(urlOk);
  } catch {
    return [];
  }
}

/** Menor = mejor: la carga declarada (0 = libre, 1 = a su capacidad) más 1 punto por cada 200 ms de latencia. */
export const puntuar = (a, rttMs) => a.carga.puntuacion + rttMs / 200;

function barajar(lista, azar) {
  const l = [...lista];
  for (let i = l.length - 1; i > 0; i--) { const j = Math.floor(azar() * (i + 1)); [l[i], l[j]] = [l[j], l[i]]; }
  return l;
}

export async function pedirJson(url, ms = 2500, f = fetch, reloj = () => performance.now()) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  const ini = reloj();
  try {
    const r = await f(url, { signal: ctl.signal, credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const json = await r.json();
    return { json, rtt: Math.max(1, reloj() - ini) };
  } finally {
    clearTimeout(t);
  }
}

/**
 * Elige nodo: 1) pide el directorio a las semillas (y al origen que sirve la app), 2) toma `k` candidatos al azar,
 * 3) los sondea ELLA MISMA (nunca se fía de lo que cuente el directorio sobre su carga o su vida) y 4) se queda con
 * el de menor puntuación. El azar reparte a los móviles entre nodos parecidos; sondear k=3 evita apilarse en el «mejor».
 * Devuelve {url, relay, blossom, puntuacion, rtt, carga, candidatos} o null si ninguno responde.
 */
async function candidatos(semillas, pedir, ahora) {
  const cand = new Set(semillas.map((u) => u.replace(/\/$/, '')).filter(urlOk));
  const dirs = await Promise.allSettled([...cand].map((u) => pedir(u + '/nodo/directorio')));
  for (const d of dirs) {
    if (d.status !== 'fulfilled' || !Array.isArray(d.value.json?.nodos)) continue;
    for (const a of d.value.json.nodos.slice(0, 100)) if (anuncioValido(a, ahora())) cand.add(a.url.replace(/\/$/, ''));
  }
  return cand;
}

async function sondear(urls, pedir, ahora) {
  const s = await Promise.allSettled(urls.map(async (u) => {
    const { json: a, rtt } = await pedir(u + '/nodo');
    if (!anuncioValido(a, ahora()) || a.url.replace(/\/$/, '') !== u) throw new Error('anuncio inválido');
    return { url: u, a, rtt };
  }));
  return s.filter((x) => x.status === 'fulfilled').map((x) => x.value).sort((x, y) => puntuar(x.a, x.rtt) - puntuar(y.a, y.rtt));
}

const describir = (m, candidatos, raiz = []) => ({
  clave: m.a.clave, operador: infoOperador(m.a, raiz), url: m.url, relay: m.url.replace(/^http/, 'ws') + m.a.relay, blossom: m.url + m.a.blossom,
  puntuacion: Math.round(puntuar(m.a, m.rtt) * 1000) / 1000, rtt: Math.round(m.rtt), carga: m.a.carga, candidatos, zonas: m.a.zonas, tipo: m.a.tipo,
});

/** ¿Cubre este nodo (o anuncio) un geohash? Zonas vacías = todo; si no, zona y geohash deben ser uno prefijo del otro. */
export const cubre = (n, geohash) => !n.zonas?.length || n.zonas.some((z) => geohash.startsWith(z) || z.startsWith(geohash));

/** Nodos que sirven una zona, los fijos antes que los móviles (que duermen) y, dentro de cada tipo, del menos cargado al más. */
export function nodosQueCubren(nodos, geohash) {
  return nodos.filter((n) => cubre(n, geohash)).sort((a, b) => (a.tipo === 'movil') - (b.tipo === 'movil') || a.puntuacion - b.puntuacion);
}

export async function elegirNodo({ semillas, k = 3, azar = Math.random, pedir = pedirJson, ahora = () => Date.now() / 1000 }) {
  const cand = await candidatos(semillas, pedir, ahora);
  const vivos = await sondear(barajar([...cand], azar).slice(0, Math.max(1, k)), pedir, ahora);
  return vivos.length ? describir(vivos[0], cand.size) : null;
}

/** Todos los nodos que responden bien (hasta `max`), del más libre al más cargado. Para repartir trozos entre N nodos distintos. */
export async function descubrirNodos({ semillas, raiz = [], max = 40, azar = Math.random, pedir = pedirJson, ahora = () => Date.now() / 1000 }) {
  const cand = await candidatos(semillas, pedir, ahora);
  const vivos = await sondear(barajar([...cand], azar).slice(0, max), pedir, ahora);
  return vivos.map((m) => describir(m, cand.size, raiz));
}
