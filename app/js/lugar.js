// Identificador de lugar (issue #2, docs/LUGARES.md): `geohash de 8 caracteres : nombre normalizado`.
// Vive en la capa de consulta, no en el esquema: cualquiera lo calcula sin red y dos personas que fotografían el mismo
// sitio llegan al mismo identificador sin coordinarse. Los duplicados se unen a posteriori con registros `fusion`
// firmados y corroborados. Mismo algoritmo y mismos vectores que tools/lugar.py (tools/lugar_vectores.json).
import { codificar, vecinas, LARGO_LUGAR } from './geohash.js';

/** Minúsculas, sin tildes ni signos y sin espacios sobrantes. Determinista y sin IA. */
export function normalizarNombre(s) {
  return String(s ?? '').normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

export function idLugar(lat, lon, nombre) {
  return `${codificar(lat, lon, LARGO_LUGAR)}:${normalizarNombre(nombre)}`;
}

/** Identificador de lugar de un registro de evidencia (null si no tiene ubicación). */
export function lugarDe(registro) {
  const u = registro?.ubicacion;
  return u && Number.isFinite(u.lat) && Number.isFinite(u.lon) ? idLugar(u.lat, u.lon, u.nombre) : null;
}

/** Celdas (id de geohash) que se consultan para ver un lugar: la suya y las 8 vecinas (un local en el borde no se parte). */
export const celdasDeLugar = (id) => vecinas(id.split(':')[0]);

const PATRON = /^[0-9bcdefghjkmnpqrstuvwxyz]{8}:[^:]*$/;
export const esIdLugar = (x) => typeof x === 'string' && PATRON.test(x);

/**
 * Fusiones vigentes: una fusión (`{autor, lugares:[a,b]}`) cuenta solo si al menos `umbral` autores distintos
 * declaran el mismo par (corroboración, como cualquier otro dato). Devuelve una función `canonico(id)` que da el
 * identificador representante (el menor en orden alfabético de su grupo), sin reescribir nada.
 */
export function fusionar(fusiones, umbral = 2) {
  const porPar = new Map();
  for (const f of fusiones || []) {
    const [a, b] = f?.lugares || [];
    if (!esIdLugar(a) || !esIdLugar(b) || a === b || f.lugares.length !== 2) continue;
    const k = [a, b].sort().join('|');
    if (!porPar.has(k)) porPar.set(k, new Set());
    porPar.get(k).add(f.autor);
  }
  const padre = new Map();
  const raiz = (x) => { while ((padre.get(x) ?? x) !== x) x = padre.get(x); return x; };
  for (const [k, autores] of porPar) {
    if (autores.size < umbral) continue;
    const [a, b] = k.split('|');
    const ra = raiz(a), rb = raiz(b);
    if (ra !== rb) padre.set(ra < rb ? rb : ra, ra < rb ? ra : rb);
  }
  return (id) => raiz(id);
}

/** Agrupa tarjetas por lugar (con las fusiones vigentes). Devuelve Map(idCanónico → tarjetas). */
export function agruparPorLugar(tarjetas, fusiones = [], umbral = 2) {
  const canon = fusionar(fusiones, umbral);
  const out = new Map();
  for (const t of tarjetas) {
    const l = lugarDe(t.registro);
    if (!l) continue;
    const c = canon(l);
    if (!out.has(c)) out.set(c, []);
    out.get(c).push(t);
  }
  return out;
}

/**
 * ¿Son el mismo lugar? Sí si las fusiones vigentes los unen, o si tienen el mismo nombre normalizado (no vacío) y sus
 * celdas son vecinas: así un local en el borde de una celda no se parte en dos.
 */
export function mismoLugar(a, b, canonico = (x) => x) {
  if (!a || !b) return false;
  if (a === b || canonico(a) === canonico(b)) return true;
  const [ga, na] = [a.slice(0, 8), a.slice(9)], [gb, nb] = [b.slice(0, 8), b.slice(9)];
  return na !== '' && na === nb && vecinas(ga).includes(gb);
}

/** Issue #3: testigos distintos por lugar (Map lugar → nº). Misma clave de sesión = un solo testigo. */
export function testigosPorLugar(tarjetas, canonico = (x) => x) {
  const por = new Map();
  for (const t of tarjetas) {
    const l = lugarDe(t.registro);
    if (!l || !t.registro.autor) continue;
    const c = canonico(l);
    if (!por.has(c)) por.set(c, new Set());
    por.get(c).add(t.registro.autor);
  }
  return new Map([...por].map(([k, v]) => [k, v.size]));
}
