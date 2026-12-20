// Retos de sesión e insignias LOCALES: todo vive en este móvil (localStorage); ningún nodo sabe nada. Nada es canjeable a propósito:
// con cuentas anónimas, una recompensa con valor incentivaría aportes falsos. El progreso cuenta sitios con dato vigente, no cantidad.
export const VENTANA_RETO_MS = 3600000; // lo que dura la clave de sesión: un reto cabe en una sesión
export const MAX_TAREAS_RETO = 3;
const CLAVE_RETO = 'moondo.reto', CLAVE_STATS = 'moondo.insignias';

/** Un reto: completar los datos que faltan (o caducaron) de UN sitio antes de que acabe la ventana. Null si no hay nada que completar. */
export function crearReto(poi, ficha, ahora = Date.now(), ventana = VENTANA_RETO_MS) {
  const pendientes = (ficha || []).filter((h) => h.estado === 'falta' || h.estado === 'cad').map((h) => h.tarea).slice(0, MAX_TAREAS_RETO);
  if (!poi?.nombre || !pendientes.length) return null;
  return { poi: { nombre: String(poi.nombre).slice(0, 100), lat: poi.lat, lon: poi.lon }, tareas: pendientes, desde: ahora, hasta: ahora + ventana };
}

/** Estado de un reto frente a la ficha actual del sitio: una tarea se da por hecha cuando ya tiene dato vigente (naranja o verde). */
export function estadoReto(reto, ficha, ahora = Date.now()) {
  if (!reto) return null;
  const hechas = reto.tareas.filter((t) => { const h = (ficha || []).find((x) => x.tarea === t); return h && (h.estado === 'ok' || h.estado === 'pend'); });
  const completo = hechas.length === reto.tareas.length;
  return { hechas: hechas.length, total: reto.tareas.length, pendientes: reto.tareas.filter((t) => !hechas.includes(t)), completo, vencido: !completo && ahora > reto.hasta, quedaMs: Math.max(0, reto.hasta - ahora) };
}

export const INSIGNIAS = [
  { id: 'primer_reto', titulo: 'Primer reto', cumple: (s) => s.retos >= 1 },
  { id: 'cinco_retos', titulo: 'Cinco retos', cumple: (s) => s.retos >= 5 },
  { id: 'zona_completa', titulo: 'Zona completa', cumple: (s) => s.zonas >= 1 },
  { id: 'vecino_atento', titulo: 'Vecino atento', cumple: (s) => s.sitios.length >= 10 },
  { id: 'validador', titulo: 'Validador de nuevos lugares', cumple: (s) => s.validaciones >= 1 },
  { id: 'validador_5', titulo: 'Guardián del mapa (5 lugares validados)', cumple: (s) => s.validaciones >= 5 },
];
export const statsVacias = () => ({ retos: 0, zonas: 0, validaciones: 0, sitios: [], ganadas: [] });

/** Insignias que se acaban de ganar con estas estadísticas (las que ya estaban en `ganadas` no se repiten). */
export function nuevasInsignias(stats) {
  return INSIGNIAS.filter((i) => i.cumple(stats) && !stats.ganadas.includes(i.id));
}

export function leerStats(almacen = globalThis.localStorage) {
  try {
    const o = JSON.parse(almacen.getItem(CLAVE_STATS) || '{}');
    return { retos: Math.max(0, Number(o.retos) | 0), zonas: Math.max(0, Number(o.zonas) | 0), validaciones: Math.max(0, Number(o.validaciones) | 0), sitios: Array.isArray(o.sitios) ? o.sitios.filter((x) => typeof x === 'string').slice(-200) : [], ganadas: Array.isArray(o.ganadas) ? o.ganadas.filter((x) => INSIGNIAS.some((i) => i.id === x)) : [] };
  } catch { return statsVacias(); }
}
export function guardarStats(s, almacen = globalThis.localStorage) { try { almacen.setItem(CLAVE_STATS, JSON.stringify(s)); } catch { /* sin almacenamiento */ } }

/** Suma un logro y devuelve las insignias nuevas. `que`: 'reto' | 'zona' | {sitio: clave}. */
export function registrar(que, almacen = globalThis.localStorage) {
  const s = leerStats(almacen);
  if (que === 'reto') s.retos++;
  else if (que === 'zona') s.zonas++;
  else if (que === 'validacion') s.validaciones++;
  else if (que?.sitio && !s.sitios.includes(que.sitio)) s.sitios.push(que.sitio);
  const nuevas = nuevasInsignias(s);
  s.ganadas.push(...nuevas.map((i) => i.id));
  guardarStats(s, almacen);
  return nuevas;
}

export function leerReto(almacen = globalThis.localStorage, ahora = Date.now()) {
  try {
    const r = JSON.parse(almacen.getItem(CLAVE_RETO) || 'null');
    if (!r || !r.poi?.nombre || !Array.isArray(r.tareas) || !(r.hasta > ahora - 5 * 60000)) return null; // caduca 5 min después de vencer
    return r;
  } catch { return null; }
}
export function guardarReto(r, almacen = globalThis.localStorage) { try { r ? almacen.setItem(CLAVE_RETO, JSON.stringify(r)) : almacen.removeItem(CLAVE_RETO); } catch { /* sin almacenamiento */ } }
