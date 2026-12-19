// Red de nodos: el móvil descubre los nodos disponibles y elige uno según su carga y su latencia, sin coordinador
// central. Ver docs/NODOS.md. Las funciones puras se prueban en app/test/red.test.mjs.
import { firmaValida } from './nucleo.js';

// Raíz de confianza de la lista de semillas. DE DESARROLLO (clave determinista de los ejemplos): en producción
// hay que sustituirla (tools/firmar_semillas.py). Debe coincidir con nucleo.pub_ejemplo('semillas') de Python.
export const CLAVE_SEMILLAS = '5e116c53e373f6fe189a0bd4b4e37f97be1c71eb1c90ecc10e7fe99f48d57305';
const CAMPOS = ['v', 'clave', 'url', 'relay', 'blossom', 'carga', 'vecinos', 'fecha', 'caduca', 'firma'];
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
      && Number.isInteger(a.fecha) && Number.isInteger(a.caduca) && a.fecha <= ahora + 60 && a.caduca > ahora && a.caduca - a.fecha <= 600
      && /^[a-f0-9]{128}$/.test(a.firma) && firmaValida(a, a.clave, a.firma);
  } catch {
    return false;
  }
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

const describir = (m, candidatos) => ({
  url: m.url, relay: m.url.replace(/^http/, 'ws') + m.a.relay, blossom: m.url + m.a.blossom,
  puntuacion: Math.round(puntuar(m.a, m.rtt) * 1000) / 1000, rtt: Math.round(m.rtt), carga: m.a.carga, candidatos,
});

export async function elegirNodo({ semillas, k = 3, azar = Math.random, pedir = pedirJson, ahora = () => Date.now() / 1000 }) {
  const cand = await candidatos(semillas, pedir, ahora);
  const vivos = await sondear(barajar([...cand], azar).slice(0, Math.max(1, k)), pedir, ahora);
  return vivos.length ? describir(vivos[0], cand.size) : null;
}

/** Todos los nodos que responden bien (hasta `max`), del más libre al más cargado. Para repartir trozos entre N nodos distintos. */
export async function descubrirNodos({ semillas, max = 40, azar = Math.random, pedir = pedirJson, ahora = () => Date.now() / 1000 }) {
  const cand = await candidatos(semillas, pedir, ahora);
  const vivos = await sondear(barajar([...cand], azar).slice(0, max), pedir, ahora);
  return vivos.map((m) => describir(m, cand.size));
}
