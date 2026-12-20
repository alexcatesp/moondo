// «Trabajitos» por cercanía (fase 1, local): una lista de puntos de interés (negocios, comercios…) y, EN EL MÓVIL, qué sitios
// cercanos necesitan que alguien actualice sus datos (carta, precios, si siguen abiertos…). Nada de esto envía tu posición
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

/**
 * Trabajitos cercanos: para cada punto a menos de `radioM`, la primera tarea suya sin dato o con el dato caducado.
 * `registros` son los registros de evidencia ya verificados que se conocen de la zona. Más cercanos primero.
 */
export function tareasCercanas(puntos, pos, registros, { ahora = Date.now(), radioM = RADIO_M, max = 3, ignoradas = {} } = {}) {
  const out = [];
  for (const poi of puntos || []) {
    const d = distanciaM(pos, poi);
    if (!(d <= radioM)) continue;
    for (const tarea of poi.tareas || []) {
      const def = TAREAS[tarea];
      if (!def || (ignoradas[claveTarea(poi, tarea)] ?? 0) > ahora) continue;
      const ultimos = registros.filter((r) => esDelPunto(poi, r) && def.cubre(r)).map((r) => Date.parse(r.fecha_observacion) || 0);
      const ultimo = ultimos.length ? Math.max(...ultimos) : null;
      if (ultimo === null) out.push({ poi, tarea, distancia: Math.round(d), motivo: 'sin datos' });
      else if (ahora - ultimo > def.vigencia * 86400000) out.push({ poi, tarea, distancia: Math.round(d), motivo: 'caducado' });
      else continue;
      break; // una tarea por punto: no abrumar
    }
  }
  return out.sort((a, b) => a.distancia - b.distancia).slice(0, max);
}

export const RADIO_PUZZLE_M = 500; // «tu zona»: el puzzle cuenta los sitios a esta distancia

/**
 * El puzzle de tu zona: de todos los datos que se pueden tener de los sitios cercanos (cada tarea de cada punto), cuántos están
 * al día. Cuenta sitios con dato VIGENTE, no aportes: así no hay incentivo a inflar números. Todo se calcula en el móvil.
 */
export function progresoZona(puntos, pos, registros, { ahora = Date.now(), radioM = RADIO_PUZZLE_M } = {}) {
  let total = 0, alDia = 0;
  const sitios = new Set();
  for (const poi of puntos || []) {
    if (!(distanciaM(pos, poi) <= radioM)) continue;
    for (const tarea of poi.tareas || []) {
      const def = TAREAS[tarea];
      if (!def) continue;
      total++;
      sitios.add(claveTarea(poi, '').split('|')[0]);
      const ult = Math.max(0, ...registros.filter((r) => esDelPunto(poi, r) && def.cubre(r)).map((r) => Date.parse(r.fecha_observacion) || 0));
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
  contacto: (n) => `¿Puedes anotar el teléfono o la web de «${n}»?`,
  carta: (n) => `¿Puedes fotografiar o escribir la carta de «${n}»?`,
  precio: (n) => `¿Puedes actualizar los precios de «${n}»?`,
  ticket: (n) => `¿Has comido en «${n}»? Un ticket ayuda a conocer los precios reales.`,
  oferta: (n) => `¿Hay ofertas hoy en «${n}»?`,
  horario: (n) => `¿Puedes confirmar el horario de «${n}»?`,
};
