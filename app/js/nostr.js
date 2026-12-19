// Transporte: eventos Nostr (NIP-01) para los registros y Blossom para las imágenes.
// Los kinds son PROVISIONALES (ver docs/NOSTR.md); no son un NIP.
import { schnorr, sha256, bytesToHex, hexToBytes } from '../vendor/noble.js';
import { sha256Hex } from './nucleo.js';

export const KIND = { evidencia: 7771, verificacion: 7772, borrado: 5 }; // 5 = NIP-09: la autora o el autor retira lo suyo
const enc = new TextEncoder();

export function idEvento(ev) {
  const s = JSON.stringify([0, ev.pubkey, ev.created_at, ev.kind, ev.tags, ev.content]);
  return bytesToHex(sha256(enc.encode(s)));
}

export function crearEvento({ kind, content, tags = [], skHex, ahora = Math.floor(Date.now() / 1000) }) {
  const ev = { pubkey: bytesToHex(schnorr.getPublicKey(hexToBytes(skHex))), created_at: ahora, kind, tags, content };
  ev.id = idEvento(ev);
  ev.sig = bytesToHex(schnorr.sign(hexToBytes(ev.id), hexToBytes(skHex)));
  return ev;
}

export function eventoValido(ev) {
  try {
    if (ev.id !== idEvento(ev)) return false;
    return schnorr.verify(hexToBytes(ev.sig), hexToBytes(ev.id), hexToBytes(ev.pubkey));
  } catch {
    return false;
  }
}

export function esLocal(url) {
  try {
    const h = new URL(url).hostname;
    return h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || new URL(url).host === location.host; // mismo origen que la app
  } catch {
    return false;
  }
}

/** Abre un relay, ejecuta 'fn(ws)' y lo cierra. */
function conRelay(url, fn, timeoutMs) {
  return new Promise((resolve, reject) => {
    let ws;
    try {
      ws = new WebSocket(url);
    } catch (e) {
      return reject(e);
    }
    const t = setTimeout(() => {
      try { ws.close(); } catch { /* nada */ }
      reject(new Error('tiempo agotado'));
    }, timeoutMs);
    const fin = (v, err) => {
      clearTimeout(t);
      try { ws.close(); } catch { /* nada */ }
      err ? reject(err) : resolve(v);
    };
    ws.onerror = () => fin(null, new Error('no se pudo conectar'));
    ws.onopen = () => fn(ws, fin);
  });
}

/** Publica un evento en un relay. Resuelve {ok, mensaje}. */
export function publicarEn(url, ev, timeoutMs = 8000) {
  return conRelay(url, (ws, fin) => {
    ws.onmessage = (m) => {
      try {
        const d = JSON.parse(m.data);
        if (d[0] === 'OK' && d[1] === ev.id) fin({ ok: d[2] === true, mensaje: d[3] || '' });
      } catch { /* ignora */ }
    };
    ws.send(JSON.stringify(['EVENT', ev]));
  }, timeoutMs);
}

/** Pide eventos a un relay hasta EOSE. */
export function consultarEn(url, filtro, timeoutMs = 8000) {
  return conRelay(url, (ws, fin) => {
    const eventos = [];
    const sub = 'm' + Math.random().toString(36).slice(2, 8);
    ws.onmessage = (m) => {
      try {
        const d = JSON.parse(m.data);
        if (d[0] === 'EVENT' && d[1] === sub) eventos.push(d[2]);
        else if (d[0] === 'EOSE' && d[1] === sub) fin(eventos);
      } catch { /* ignora */ }
    };
    ws.send(JSON.stringify(['REQ', sub, filtro]));
  }, timeoutMs);
}

export async function publicar(relays, ev) {
  const res = await Promise.allSettled(relays.map((r) => publicarEn(r, ev)));
  return res.map((r, i) => ({ relay: relays[i], ok: r.status === 'fulfilled' && r.value.ok, mensaje: r.status === 'fulfilled' ? r.value.mensaje : String(r.reason?.message || r.reason) }));
}

/** Consulta varios relays; devuelve eventos únicos con firma de Nostr válida. */
export async function consultar(relays, filtro) {
  const res = await Promise.allSettled(relays.map((r) => consultarEn(r, filtro)));
  const vistos = new Map();
  const errores = [];
  res.forEach((r, i) => {
    if (r.status !== 'fulfilled') return errores.push({ relay: relays[i], error: String(r.reason?.message || r.reason) });
    for (const ev of r.value) if (!vistos.has(ev.id) && eventoValido(ev)) vistos.set(ev.id, ev);
  });
  return { eventos: [...vistos.values()], errores };
}

// ---------------------------------------------------------------- Blossom
export async function subirBlob(servidor, blob, skHex) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const hash = sha256Hex(bytes);
  const auth = crearEvento({
    kind: 24242,
    content: 'Subir imagen anonimizada',
    tags: [['t', 'upload'], ['x', hash], ['expiration', String(Math.floor(Date.now() / 1000) + 600)]],
    skHex,
  });
  const r = await fetch(servidor.replace(/\/$/, '') + '/upload', {
    method: 'PUT',
    headers: { Authorization: 'Nostr ' + btoa(JSON.stringify(auth)), 'Content-Type': blob.type || 'application/octet-stream', 'X-SHA-256': hash },
    body: blob,
  });
  if (!r.ok) throw new Error(`Blossom ${r.status}: ${(await r.text()).slice(0, 120)}`);
  return hash;
}

const MAX_IMAGEN = 5 * 1024 * 1024;

/** Descarga un blob por hash de los servidores indicados y comprueba tamaño, tipo y hash. */
export async function descargarBlob(servidores, hash) {
  for (const s of servidores) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 10000);
    try {
      const r = await fetch(`${s.replace(/\/$/, '')}/${hash}`, { signal: ctl.signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
      if (!r.ok || Number(r.headers.get('Content-Length') || 0) > MAX_IMAGEN) continue;
      const bytes = new Uint8Array(await r.arrayBuffer());
      if (bytes.length > MAX_IMAGEN) continue;
      const tipo = (r.headers.get('Content-Type') || '').split(';')[0].trim();
      if (!/^image\/(webp|jpeg|png|avif)$/.test(tipo)) continue; // nada de SVG ni HTML
      return { blob: new Blob([bytes], { type: tipo }), hashCoincide: sha256Hex(bytes) === hash, servidor: s };
    } catch { /* siguiente */ } finally { clearTimeout(t); }
  }
  return null;
}
