// Caché local de lo que el móvil ha visto (primera fase del «nodo intermitente»): guarda en IndexedDB los últimos eventos de evidencia y
// verificación para poder leer la zona SIN conexión o con el nodo caído. No sirve a nadie: una PWA no puede escuchar conexiones, así que
// el móvil solo guarda y lee lo suyo. Lo guardado vuelve a pasar por las mismas comprobaciones (firma, esquema, reglas) al mostrarse.
export const MAX_EVENTOS = 600;
export const MAX_EDAD_S = 60 * 86400; // lo visto hace más de 60 días no se conserva

/** Se queda con los más recientes (sin repetir id), descartando los viejos y los que sobran. Pura. */
export function recortar(eventos, ahoraS = Math.floor(Date.now() / 1000), max = MAX_EVENTOS, edad = MAX_EDAD_S) {
  const vistos = new Map();
  for (const e of eventos || []) {
    if (!e || typeof e.id !== 'string' || !Number.isFinite(e.created_at) || e.created_at < ahoraS - edad) continue;
    if (!vistos.has(e.id)) vistos.set(e.id, e);
  }
  return [...vistos.values()].sort((a, b) => b.created_at - a.created_at).slice(0, max);
}

function abrir() {
  return new Promise((ok, mal) => {
    if (typeof indexedDB === 'undefined') return mal(new Error('sin IndexedDB'));
    const r = indexedDB.open('moondo-cache', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('eventos', { keyPath: 'id' });
    r.onsuccess = () => ok(r.result);
    r.onerror = () => mal(r.error);
  });
}
const pedir = (req) => new Promise((ok, mal) => { req.onsuccess = () => ok(req.result); req.onerror = () => mal(req.error); });

export async function guardarEnCache(eventos) {
  try {
    const db = await abrir();
    const todos = recortar([...(eventos || []), ...(await pedir(db.transaction('eventos').objectStore('eventos').getAll()))]);
    const tx = db.transaction('eventos', 'readwrite');
    const st = tx.objectStore('eventos');
    st.clear();
    for (const e of todos) st.put(e);
    await new Promise((ok, mal) => { tx.oncomplete = ok; tx.onerror = () => mal(tx.error); });
    db.close();
    return todos.length;
  } catch { return 0; } // la caché es opcional: sin ella la app funciona igual
}

export async function leerDeCache(kinds) {
  try {
    const db = await abrir();
    const todos = await pedir(db.transaction('eventos').objectStore('eventos').getAll());
    db.close();
    return recortar(todos).filter((e) => !kinds || kinds.includes(e.kind));
  } catch { return []; }
}
