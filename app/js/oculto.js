// Relé cifrado (estilo Oblivious HTTP) para que los nodos no vean QUIÉN sube ni desde qué IP. Espejo de tools/oculto.py.
//
// La petición (un evento o un trozo ya sellado) se cifra para el nodo DESTINO y se entrega a OTRO nodo, el RELÉ, que solo
// la reenvía (POST /nodo/retransmitir?a=<destino>): el relé ve tu IP y a qué nodo va, pero no el contenido; el destino
// ve el contenido, pero la IP que le llega es la del relé. La respuesta vuelve cifrada con una clave del mismo secreto.
// Los sobres se rellenan a potencias de 2 (mínimo 1 KiB). Relé y destino deben ser de operadores y proveedores
// distintos (si se ponen de acuerdo, se unen: por eso `elegirPar`). Ver docs/PRIVACIDAD.md.
import { schnorr, sha256, bytesToHex, hexToBytes } from '../vendor/noble.js';
import { ecdhX } from './sellado.js';
import { crearEvento, dificultadPedida, DIFICULTAD } from './nostr.js';

const enc = new TextEncoder();
const dec = new TextDecoder();
const aleatorio = (n) => crypto.getRandomValues(new Uint8Array(n));
const concat = (...a) => { const o = new Uint8Array(a.reduce((s, x) => s + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
export const MAX_SOBRE = 6 * 1024 * 1024;

export function relleno(n) { let t = 1024; while (t < n) t *= 2; return t; }

function claves(xs, efimera, destino) {
  const base = concat(xs, hexToBytes(efimera), hexToBytes(destino));
  return [sha256(concat(enc.encode('moondo/oculto/v1'), base)), sha256(concat(enc.encode('moondo/oculto/resp/v1'), base))];
}

function empaquetar(cabecera, cuerpo) {
  const h = enc.encode(JSON.stringify(cabecera));
  if (h.length > 65535) throw new Error('cabecera demasiado grande');
  const dentro = concat(Uint8Array.of(h.length >> 8, h.length & 255), h, cuerpo);
  const plano = new Uint8Array(relleno(4 + dentro.length));
  new DataView(plano.buffer).setUint32(0, dentro.length);
  plano.set(dentro, 4);
  return plano;
}

function desempaquetar(plano) {
  const n = new DataView(plano.buffer, plano.byteOffset).getUint32(0);
  const dentro = plano.slice(4, 4 + n);
  if (dentro.length !== n || n < 2) throw new Error('respuesta mal formada');
  const hl = (dentro[0] << 8) | dentro[1];
  if (2 + hl > n) throw new Error('respuesta mal formada');
  return { cabecera: JSON.parse(dec.decode(dentro.slice(2, 2 + hl))), cuerpo: dentro.slice(2 + hl) };
}

const aes = (k, uso) => crypto.subtle.importKey('raw', k, 'AES-GCM', false, [uso]);

/** Cierra una petición para el nodo `destino` (clave x-only hex). Devuelve {sobre, claveResp}. */
export async function cerrar(destino, cabecera, cuerpo = new Uint8Array()) {
  const e = bytesToHex(schnorr.utils.randomPrivateKey());
  const efimera = bytesToHex(schnorr.getPublicKey(hexToBytes(e)));
  const [k, claveResp] = claves(ecdhX(e, destino), efimera, destino);
  const nonce = aleatorio(12);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce, additionalData: enc.encode('moondo-oculto-v1:' + destino) }, await aes(k, 'encrypt'), empaquetar(cabecera, cuerpo)));
  const sobre = concat(hexToBytes(efimera), nonce, ct);
  if (sobre.length > MAX_SOBRE) throw new Error('sobre demasiado grande');
  return { sobre, claveResp };
}

export async function abrirRespuesta(claveResp, datos) {
  try {
    const plano = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: datos.slice(0, 12), additionalData: enc.encode('moondo-oculto-resp-v1:') }, await aes(claveResp, 'decrypt'), datos.slice(12)));
    return desempaquetar(plano);
  } catch { throw new Error('respuesta no válida'); }
}

/** Relé y destino distintos, de operadores y proveedores distintos. `nodos` ya ordenados (más libres primero). null si no hay par. */
export function elegirPar(nodos, { destino, azar = Math.random } = {}) {
  const base = destino ? [destino] : nodos.filter((n) => n.clave);
  const d = destino || base[Math.floor(azar() * base.length)];
  if (!d?.clave) return null;
  const distintos = (n) => n.url !== d.url && n.clave !== d.clave && n.operador?.confiable !== false
    && (!n.operador || !d.operador || (n.operador.operador !== d.operador.operador && n.operador.proveedor !== d.operador.proveedor));
  const posibles = nodos.filter(distintos);
  if (!posibles.length) return null;
  return { rele: posibles[Math.floor(azar() * posibles.length)], destino: d };
}

/** Envía la petición por el relé y devuelve {cabecera, cuerpo} ya descifrados. Sin cookies ni referrer. */
export async function enviarOculto({ rele, destino }, cabecera, cuerpo = new Uint8Array(), { f = fetch, ms = 45000 } = {}) {
  const { sobre, claveResp } = await cerrar(destino.clave, cabecera, cuerpo);
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await f(`${rele.url.replace(/\/$/, '')}/nodo/retransmitir?a=${encodeURIComponent(destino.url.replace(/\/$/, ''))}`, {
      method: 'POST', body: sobre, headers: { 'Content-Type': 'application/octet-stream' }, signal: ctl.signal, credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store',
    });
    if (!r.ok) throw new Error(`relé ${r.status}`);
    return await abrirRespuesta(claveResp, new Uint8Array(await r.arrayBuffer()));
  } finally { clearTimeout(t); }
}

/** Publica un evento en el destino a través del relé. Resuelve {ok, mensaje} (mensaje «pow: N» si pide más trabajo). */
export async function publicarOculto(par, ev, opts) {
  const { cabecera } = await enviarOculto(par, { t: 'evento' }, enc.encode(JSON.stringify(ev)), opts);
  return { ok: cabecera.ok === true, mensaje: String(cabecera.mensaje || '') };
}

/** Sube un trozo opaco al Blossom del destino a través del relé, con autorización de clave desechable. Devuelve su hash. */
export async function subirTrozoOculto(par, bytes, opts) {
  const hash = bytesToHex(sha256(bytes));
  const enviar = (dificultad) => {
    const auth = crearEvento({ kind: 24242, content: 'Subir imagen anonimizada', tags: [['t', 'upload'], ['x', hash], ['expiration', String(Math.floor(Date.now() / 1000) + 3600)]], skHex: bytesToHex(schnorr.utils.randomPrivateKey()), dificultad });
    return enviarOculto(par, { t: 'blob', auth: 'Nostr ' + btoa(JSON.stringify(auth)), mime: 'application/octet-stream' }, bytes, opts);
  };
  let { cabecera } = await enviar(DIFICULTAD);
  if (cabecera.estado === 401) {
    const pide = dificultadPedida(cabecera.respuesta || '');
    if (pide > DIFICULTAD) ({ cabecera } = await enviar(pide));
  }
  if (cabecera.estado !== 200) throw new Error(`el destino respondió ${cabecera.estado}`);
  return hash;
}

/** Tráfico falso: un sobre de tamaño verosímil que el destino descarta. Se mezcla con las subidas reales. */
export async function senuelo(par, { bytes = 1024 * (1 + Math.floor(Math.random() * 400)), ...opts } = {}) {
  try { await enviarOculto(par, { t: 'senuelo' }, aleatorio(bytes), opts); return true; } catch { return false; }
}

/** Número aleatorio uniforme en [min, max) sin sesgo apreciable. */
export function aleatorioEntre(min, max, azar = Math.random) { return Math.floor(min + azar() * (max - min)); }
