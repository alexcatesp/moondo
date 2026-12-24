// «Trabajitos» por cercanía: una lista de puntos de interés (negocios, comercios…) y, EN EL MÓVIL, qué sitios
// cercanos necesitan que alguien actualice sus datos (carta, precios, horario…). Nada de esto envía tu posición
// exacta: la app pide al nodo los puntos de una zona gruesa (geohash de 6 ≈ 1 km) y calcula la cercanía aquí. Ver docs/TRABAJOS.md.
import { codificar } from './geohash.js';
import { normalizarNombre } from './lugar.js';

export const RADIO_DENUNCIA_M = 300; // para denunciar un sitio hay que estar a menos de esto (lo mismo que exige el nodo)
export const RADIO_M = 150;          // a cuánto de un punto se propone el trabajito
export const MARGEN_PUNTO_M = 250;   // un dato cuenta para un punto si está a menos de esto (la ubicación publicada va redondeada)
export const LARGO_ZONA = 5;
export const SNOOZE_MS = 24 * 3600 * 1000;

// Qué tarea cubre qué evidencia y cuánto tarda un dato en quedar viejo (días).
export const TAREAS = {
  contacto: { vigencia: 365, cubre: (r) => r.tipo === 'negocio.contacto' },
  carta: { vigencia: 90, cubre: (r) => r.tipo === 'carta.restaurante' },
  ticket: { vigencia: 60, cubre: (r) => r.tipo === 'restaurante.ticket' },
  precio: { vigencia: 30, cubre: (r) => r.tipo === 'supermercado.precios' },
  oferta: { vigencia: 14, cubre: (r) => r.tipo === 'supermercado.precios' && ((r.etiquetas || []).includes('oferta') || (r.datos?.items || []).some((i) => i.oferta)) },
  horario: { vigencia: 90, cubre: (r) => r.tipo === 'horario' || (r.tipo === 'incidencia' && r.datos?.categoria === 'horario') }, // la nota libre antigua también vale
};
/** «Cerrado por un tiempo» (vacaciones, motivos personales): un aviso que dura una semana, no un dato del semáforo. «Abierto» no se pregunta: lo normal es estarlo. */
export const CIERRE_DIAS = 7;
export function cierreVigente(tarjetas, ahora = Date.now()) {
  const f = (t) => Date.parse(t.registro.fecha_observacion) || 0;
  return (tarjetas || []).filter((t) => t.registro?.tipo === 'incidencia' && t.registro.datos?.categoria === 'cerrado' && ahora - f(t) <= CIERRE_DIAS * 86400000 && f(t) <= ahora)
    .sort((a, b) => f(b) - f(a))[0] ?? null;
}

const rad = (g) => (g * Math.PI) / 180;
/** Distancia en metros entre dos puntos {lat, lon} (haversine). */
export function distanciaM(a, b) {
  const dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Celdas de geohash (1 a 4) que cubren un círculo de `radioM` alrededor de un punto: lo mínimo que hay que pedir sin dar la posición exacta. */
export function celdasParaRadio(lat, lon, radioM = RADIO_M, largo = LARGO_ZONA) {
  const dLat = radioM / 111320, dLon = radioM / (111320 * Math.max(0.01, Math.cos(rad(lat))));
  const cs = new Set();
  for (const a of [-1, 0, 1]) for (const b of [-1, 0, 1]) cs.add(codificar(Math.max(-89.9999, Math.min(89.9999, lat + a * dLat)), Math.max(-179.9999, Math.min(179.9999, lon + b * dLon)), largo));
  return [...cs];
}

/** ¿Esta evidencia (registro) es un dato de este punto? Mismo nombre normalizado y cerca (no por celda: la ubicación publicada va redondeada). */
export function esDelPunto(poi, registro) {
  const u = registro?.ubicacion;
  return !!u && Number.isFinite(u.lat) && Number.isFinite(u.lon) && normalizarNombre(u.nombre) === normalizarNombre(poi.nombre) && distanciaM(poi, u) <= MARGEN_PUNTO_M;
}

export const claveTarea = (poi, tarea) => `${codificar(poi.lat, poi.lon, 8)}:${normalizarNombre(poi.nombre)}|${tarea}`;

// ---- Freno al abuso (docs/TRABAJOS.md): cuánto se te puede pedir, decidido y guardado SOLO en este móvil. Ningún nodo lo sabe.
export const MAX_AVISOS_DIA = 5;         // trabajitos por persona y día
export const MAX_SIN_VALIDAR_DIA = 1;    // de ellos, sobre sitios que solo ha propuesto una persona (podrían ser inventados)
export const ESPERAS_DIAS = [1, 3, 7, 30, 90]; // si tras avisar no llega ningún dato, el mismo sitio espera cada vez más
const FUTURO_MS = 10 * 60000;            // un dato fechado más allá de esto no vale: haría pasar por vigente un sitio para siempre
const CLAVE_AVISOS = 'moondo.trabajos-avisos', MAX_SITIOS = 300;
const diaLocal = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; };
const numero = (x) => (Number.isFinite(x) && x > 0 ? x : 0);
export const claveSitio = (poi) => claveTarea(poi, '').slice(0, -1);
export const sinValidar = (poi) => poi?.validado === false;

/** {dia, n, sinValidar, sitios: {clave: {n, t} | {propio}}}. Los contadores del día vuelven a cero al cambiar la fecha del móvil. */
export function leerAvisos(almacen = globalThis.localStorage, ahora = Date.now()) {
  let o = {};
  try { o = JSON.parse(almacen.getItem(CLAVE_AVISOS) || '{}') ?? {}; } catch { /* datos rotos: se empieza de cero */ }
  const hoy = o.dia === diaLocal(ahora), limite = ahora - 2 * ESPERAS_DIAS.at(-1) * 86400000;
  const sitios = Object.entries(o.sitios && typeof o.sitios === 'object' ? o.sitios : {})
    .map(([k, v]) => [k, { n: numero(v?.n), t: Math.min(numero(v?.t), ahora), propio: numero(v?.propio) }])
    .filter(([, v]) => Math.max(v.t, v.propio) > limite).sort((a, b) => Math.max(b[1].t, b[1].propio) - Math.max(a[1].t, a[1].propio)).slice(0, MAX_SITIOS);
  return { dia: diaLocal(ahora), n: hoy ? numero(o.n) : 0, sinValidar: hoy ? numero(o.sinValidar) : 0, sitios: Object.fromEntries(sitios) };
}
function guardarAvisos(a, almacen) { try { almacen.setItem(CLAVE_AVISOS, JSON.stringify(a)); } catch { /* sin almacenamiento */ } return a; }

/** Apunta que se ha avisado de un trabajito (gasta presupuesto del día y alarga la espera de ese sitio). */
export function registrarAviso(t, almacen = globalThis.localStorage, ahora = Date.now()) {
  const a = leerAvisos(almacen, ahora), k = claveSitio(t.poi), previo = a.sitios[k];
  a.n++;
  if (sinValidar(t.poi)) a.sinValidar++;
  a.sitios[k] = { n: (t.atendido ? 0 : previo?.n ?? 0) + 1, t: ahora, propio: previo?.propio ?? 0 };
  return guardarAvisos(a, almacen);
}
/** Apunta un sitio que ha propuesto este móvil: no se le pide a la misma persona que lo valide. */
export function registrarPropio(poi, almacen = globalThis.localStorage, ahora = Date.now()) {
  const a = leerAvisos(almacen, ahora), k = claveSitio(poi);
  a.sitios[k] = { n: 0, t: 0, ...a.sitios[k], propio: ahora };
  return guardarAvisos(a, almacen);
}

/** Primero los sitios validados y, dentro de cada grupo, los más cercanos: una nube de sitios falsos no tapa a los de verdad. */
export const ordenarPuntos = (puntos, pos) => [...(puntos || [])].sort((a, b) => sinValidar(a) - sinValidar(b) || distanciaM(pos, a) - distanciaM(pos, b));

const instantes = (registros, ahora) => registros.map((r) => Date.parse(r.fecha_observacion) || 0).filter((f) => f <= ahora + FUTURO_MS);

/**
 * Trabajitos cercanos: para cada punto a menos de `radioM`, la primera tarea suya sin dato o con el dato caducado. De un sitio sin
 * validar solo se pide UNA cosa: comprobar que existe (tarea «validar»: confirmarlo o denunciarlo en su ficha).
 * `registros` son los registros de evidencia ya verificados que se conocen de la zona. `avisos` (leerAvisos) aplica el presupuesto
 * del día y las esperas. Validados primero y, después, más cercanos.
 */
export function tareasCercanas(puntos, pos, registros, { ahora = Date.now(), radioM = RADIO_M, max = 3, ignoradas = {}, avisos = null } = {}) {
  const out = [];
  max = Math.min(max, avisos ? MAX_AVISOS_DIA - avisos.n : max);
  if (max <= 0) return out;
  for (const poi of puntos || []) {
    const d = distanciaM(pos, poi);
    if (!(d <= radioM)) continue;
    const previo = avisos?.sitios[claveSitio(poi)];
    if (sinValidar(poi)) {
      if ((avisos?.sinValidar ?? 0) < MAX_SIN_VALIDAR_DIA && !previo && !((ignoradas[claveTarea(poi, 'validar')] ?? 0) > ahora)) out.push({ poi, tarea: 'validar', distancia: Math.round(d), motivo: 'sin validar', atendido: false });
      continue;
    }
    // ¿alguien aportó algo del sitio después del último aviso? Entonces la espera vuelve a empezar por la más corta
    const atendido = !!previo?.t && instantes(registros.filter((r) => esDelPunto(poi, r)), ahora).some((f) => f > previo.t);
    const espera = previo?.n ? ESPERAS_DIAS[atendido ? 0 : Math.min(previo.n, ESPERAS_DIAS.length) - 1] : 0;
    if (previo?.t && ahora < previo.t + espera * 86400000) continue;
    for (const tarea of poi.tareas || []) {
      const def = TAREAS[tarea];
      if (!def || (ignoradas[claveTarea(poi, tarea)] ?? 0) > ahora) continue;
      const ultimos = instantes(registros.filter((r) => esDelPunto(poi, r) && def.cubre(r)), ahora);
      const ultimo = ultimos.length ? Math.max(...ultimos) : null;
      if (ultimo === null) out.push({ poi, tarea, distancia: Math.round(d), motivo: 'sin datos', atendido });
      else if (ahora - ultimo > def.vigencia * 86400000) out.push({ poi, tarea, distancia: Math.round(d), motivo: 'caducado', atendido });
      else continue;
      break; // una tarea por punto: no abrumar
    }
  }
  return out.sort((a, b) => sinValidar(a.poi) - sinValidar(b.poi) || a.distancia - b.distancia).slice(0, max);
}

export const RADIO_PUZZLE_M = 500; // «tu zona»: el puzzle cuenta los sitios a esta distancia

/**
 * El puzzle de tu zona: de todos los datos que se pueden tener de los sitios cercanos (cada tarea de cada punto), cuántos están
 * al día. Cuenta sitios con dato VIGENTE, no aportes: así no hay incentivo a inflar números. Los sitios sin validar no cuentan:
 * un sitio inventado haría imposible completar la zona. Todo se calcula en el móvil.
 */
export function progresoZona(puntos, pos, registros, { ahora = Date.now(), radioM = RADIO_PUZZLE_M } = {}) {
  let total = 0, alDia = 0;
  const sitios = new Set();
  for (const poi of puntos || []) {
    if (sinValidar(poi) || !(distanciaM(pos, poi) <= radioM)) continue;
    for (const tarea of poi.tareas || []) {
      const def = TAREAS[tarea];
      if (!def) continue;
      total++;
      sitios.add(claveTarea(poi, '').split('|')[0]);
      const ult = Math.max(0, ...instantes(registros.filter((r) => esDelPunto(poi, r) && def.cubre(r)), ahora));
      if (ult && ahora - ult <= def.vigencia * 86400000) alDia++;
    }
  }
  return { total, alDia, sitios: sitios.size, completo: total > 0 && alDia === total };
}

// Lo que se pospone, solo en este móvil.
const CLAVE = 'moondo.trabajos-pospuestos';
export function leerPospuestas(almacen = globalThis.localStorage, ahora = Date.now()) {
  try { const o = JSON.parse(almacen.getItem(CLAVE) || '{}'); return Object.fromEntries(Object.entries(o && typeof o === 'object' ? o : {}).filter(([, v]) => Number(v) > ahora)); } catch { return {}; }
}
export function posponer(clave, almacen = globalThis.localStorage, ahora = Date.now(), ms = SNOOZE_MS) {
  const o = leerPospuestas(almacen, ahora);
  o[clave] = ahora + ms;
  try { almacen.setItem(CLAVE, JSON.stringify(o)); } catch { /* sin almacenamiento */ }
  return o;
}

export const TEXTO_TAREA = {
  validar: (n) => `¿Existe «${n}»? Solo lo ha propuesto una persona: abre su ficha para confirmarlo o denunciarlo.`,
  contacto: (n) => `¿Puedes anotar el teléfono o la web de «${n}»?`,
  carta: (n) => `¿Puedes fotografiar o escribir la carta de «${n}»?`,
  precio: (n) => `¿Puedes actualizar los precios de «${n}»?`,
  ticket: (n) => `¿Has comido en «${n}»? Un ticket ayuda a conocer los precios reales.`,
  oferta: (n) => `¿Hay ofertas hoy en «${n}»?`,
  horario: (n) => `¿Puedes confirmar el horario de «${n}»?`,
};
