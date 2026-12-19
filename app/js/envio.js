// Subida diferida y anónima: nada sale del móvil en el momento de publicar. Cada trozo sellado y cada evento se guarda
// en una cola local (IndexedDB) con una hora de envío ALEATORIA dentro de una ventana, y se entrega por el relé cifrado
// (oculto.js): el nodo destino no ve tu IP ni el momento real de la captura, y cada nodo recibe sus piezas a horas
// distintas. Los eventos se programan DESPUÉS de todos los trozos. Con la app abierta se envían también sobres señuelo
// de tamaño verosímil. Límites: no frena a quien vigile toda la red y la cola solo avanza con la app abierta.
import { crearEvento, DIFICULTAD, dificultadPedida } from './nostr.js';
import { elegirPar, publicarOculto, subirTrozoOculto, senuelo, aleatorioEntre } from './oculto.js';

export const VENTANAS = { ninguna: 0, '10 min': 10 * 60e3, '1 h': 3600e3, '6 h': 6 * 3600e3 };
export const MAX_INTENTOS = 30;

export function almacenMemoria() {
  const m = new Map();
  return { async poner(t) { m.set(t.id, structuredClone(t)); }, async todos() { return [...m.values()].map((t) => structuredClone(t)); }, async quitar(id) { m.delete(id); } };
}

export function almacenIDB(nombre = 'moondo-cola') {
  const abrir = () => new Promise((res, rej) => {
    const r = indexedDB.open(nombre, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('tareas', { keyPath: 'id' });
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  const op = async (modo, f) => {
    const db = await abrir();
    try {
      return await new Promise((res, rej) => {
        const t = db.transaction('tareas', modo);
        const rq = f(t.objectStore('tareas'));
        t.oncomplete = () => res(rq?.result);
        t.onerror = t.onabort = () => rej(t.error);
      });
    } finally { db.close(); }
  };
  return { poner: (t) => op('readwrite', (s) => s.put(t)), todos: () => op('readonly', (s) => s.getAll()), quitar: (id) => op('readwrite', (s) => s.delete(id)) };
}

const idNuevo = () => [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, '0')).join('');

/**
 * Programa un lote. `trozos`: [{destino:{url,clave}, bytes}], `eventos`: [{destino, params}] (params para crearEvento sin dificultad).
 * Los trozos se reparten al azar en [0, ventana]; los eventos, al azar entre la ventana y 1,25 × la ventana.
 * Con ventana 0 todo queda debido ya (se envía en cuanto se procese la cola, siempre por el relé).
 */
export async function programar(almacen, { trozos = [], eventos = [] }, { ventanaMs = 0, azar = Math.random, ahora = Date.now() } = {}) {
  const cuando = (a, b) => ahora + aleatorioEntre(a, Math.max(a + 1, b), azar);
  const ids = [];
  for (const t of trozos) { const id = idNuevo(); ids.push(id); await almacen.poner({ id, tipo: 'trozo', destino: t.destino, bytes: t.bytes, cuando: ventanaMs ? cuando(0, ventanaMs) : ahora, intentos: 0 }); }
  for (const e of eventos) { const id = idNuevo(); ids.push(id); await almacen.poner({ id, tipo: 'evento', destino: e.destino, params: e.params, cuando: ventanaMs ? cuando(ventanaMs, ventanaMs * 1.25) : ahora + 1, intentos: 0 }); }
  return ids;
}

async function enviarTarea(t, par, opts) {
  if (t.tipo === 'trozo') { await subirTrozoOculto(par, t.bytes, opts); return true; }
  let ev = crearEvento({ ...t.params, dificultad: DIFICULTAD });
  let r = await publicarOculto(par, ev, opts);
  const pide = dificultadPedida(r.mensaje);
  if (!r.ok && pide > DIFICULTAD) { ev = crearEvento({ ...t.params, dificultad: pide }); r = await publicarOculto(par, ev, opts); }
  return r.ok || /^duplicate/.test(r.mensaje);
}

/**
 * Envía lo que ya toca. `descubrir()` devuelve los nodos vivos [{url, clave, operador, …}]. Devuelve {enviadas, pendientes, fallidas}.
 * Un fallo reprograma con espera exponencial (1 min, 2, 4… hasta 1 h) y se abandona tras MAX_INTENTOS.
 */
export async function procesar(almacen, { descubrir, ahora = Date.now(), azar = Math.random, enviar = enviarTarea, opts } = {}) {
  const todas = await almacen.todos();
  const debidas = todas.filter((t) => t.cuando <= ahora).sort((a, b) => a.cuando - b.cuando);
  let enviadas = 0, fallidas = 0;
  if (debidas.length) {
    const nodos = await descubrir();
    for (const t of debidas) {
      let ok = false;
      try {
        const destino = nodos.find((n) => n.url === t.destino.url && n.clave === t.destino.clave);
        const par = destino && elegirPar(nodos, { destino, azar });
        if (par) ok = await enviar(t, par, opts);
      } catch { /* se reintenta */ }
      if (ok) { await almacen.quitar(t.id); enviadas++; continue; }
      if (t.intentos + 1 >= MAX_INTENTOS) { await almacen.quitar(t.id); fallidas++; continue; }
      await almacen.poner({ ...t, intentos: t.intentos + 1, cuando: ahora + Math.min(3600e3, 60e3 * 2 ** t.intentos) });
    }
  }
  return { enviadas, pendientes: (await almacen.todos()).length, fallidas };
}

/** Un par de sobres señuelo hacia nodos al azar (si hay pares posibles). Se llama de vez en cuando con la app abierta. */
export async function emitirSenuelos(nodos, { cuantos = 1 + Math.floor(Math.random() * 2), azar = Math.random, opts } = {}) {
  let n = 0;
  for (let i = 0; i < cuantos; i++) {
    const par = elegirPar(nodos, { azar });
    if (par && await senuelo(par, opts)) n++;
  }
  return n;
}
