// Sin cuentas: cada registro lleva una clave distinta, derivada de un secreto que no sale del móvil.
// Quien lea la red no puede enlazar dos registros por su firma; el móvil sí puede reproducir la clave
// de cada uno (para retirarlo o cambiar su verificación) sin guardar nada por registro.
import { sha256, bytesToHex, hexToBytes } from '../vendor/noble.js';
import { nuevaClave, publicaDe } from './nucleo.js';

const enc = new TextEncoder();
const CLAVE_LOCAL = 'moondo.sk'; // el secreto del dispositivo (antes era la «identidad»: ya no se publica nunca)

/** Secreto del dispositivo (64 hex). Se crea la primera vez. */
export function secretoLocal() {
  let s = localStorage.getItem(CLAVE_LOCAL);
  try {
    if (!s || !/^[a-f0-9]{64}$/.test(s)) throw new Error('ausente o mal formado');
    publicaDe(s);
    return s;
  } catch {
    s = nuevaClave().sk;
    localStorage.setItem(CLAVE_LOCAL, s);
    return s;
  }
}

/** Clave de un solo uso derivada: misma (secreto, dominio, etiqueta) => misma clave; distinta etiqueta => no enlazables. */
export function claveDerivada(secretoHex, dominio, etiqueta) {
  for (let i = 0; i < 16; i++) { // la rama i>0 solo ocurre si el hash cae fuera del rango de la curva (probabilidad ~2^-128)
    const sk = bytesToHex(sha256(new Uint8Array([...enc.encode(`moondo/clave-unica/v1\0${dominio}\0${etiqueta}\0${i}\0`), ...hexToBytes(secretoHex)])));
    try { return { sk, pub: publicaDe(sk) }; } catch { /* siguiente */ }
  }
  throw new Error('no se pudo derivar la clave');
}

/** Clave con la que se firma (y se retira) la evidencia cuya imagen principal tiene este hash. */
export const claveEvidencia = (hashImagen) => claveDerivada(secretoLocal(), 'evidencia', hashImagen);
/** Clave con la que este móvil verifica una evidencia: siempre la misma para ella, así rectificar sustituye (no suma). */
/** Clave de este móvil para denunciar UN sitio (una por sitio: dos denuncias del mismo móvil sobre el mismo sitio son la misma persona). */
export const claveDenuncia = (idLugar) => claveDerivada(secretoLocal(), 'denuncia-punto', idLugar);
export const claveVerificacion = (idEvidencia) => claveDerivada(secretoLocal(), 'verificacion', idEvidencia);
// ---- Clave de sesión (issue #3): varias fotos de una misma persona en un rato cuentan como UN testigo.
// La sesión dura 1 hora contada desde la primera foto (la hora de captura, que ya es pública en la evidencia) y NO se
// renueva: si no, alguien podría mantener la misma clave todo el día. Pasada la hora se abre otra distinta, sin
// relación visible con la anterior. Solo el móvil sabe qué sesiones tuvo (para reconocer y retirar lo suyo).
export const VENTANA_SESION_MS = 3600000;
const CLAVE_SESIONES = 'moondo.sesiones';

/** ¿En qué sesión cae el instante `t` (ms)? Devuelve el inicio de la sesión y si hay que abrirla. Pura. */
export function sesionPara(sesiones, t) {
  const d = sesiones.find((x) => t >= x && t < x + VENTANA_SESION_MS);
  return d !== undefined ? { desde: d, nueva: false } : { desde: t, nueva: true };
}
// Memoria de claves de sesión ya derivadas: `miClave` recorre TODAS las sesiones por cada tarjeta que se pinta, y derivar una
// clave pública es una multiplicación en la curva. Con cientos de sesiones, Explorar se volvía lento. Solo vive en memoria.
const memoSesion = new Map();
export function claveSesion(secretoHex, desde) {
  const k = secretoHex + '|' + desde;
  let c = memoSesion.get(k);
  if (!c) {
    if (memoSesion.size > 4000) memoSesion.clear();
    c = claveDerivada(secretoHex, 'sesion', String(desde));
    memoSesion.set(k, c);
  }
  return c;
}

function leerSesiones() {
  try { const a = JSON.parse(localStorage.getItem(CLAVE_SESIONES) || '[]'); return Array.isArray(a) ? a.filter(Number.isFinite) : []; } catch { return []; }
}
/** Clave con la que se firma una evidencia hecha en el instante `t` (ms): la de su sesión de una hora. */
export function claveParaEvidencia(t) {
  const sesiones = leerSesiones();
  const { desde, nueva } = sesionPara(sesiones, t);
  if (nueva) localStorage.setItem(CLAVE_SESIONES, JSON.stringify([...sesiones, desde].sort((a, b) => a - b).slice(-1000)));
  return claveSesion(secretoLocal(), desde);
}
/** Clave de este móvil con la que se firmó un registro (de sesión, o la antigua por evidencia), o null si no es suyo. */
export function miClave(registro) {
  const autor = registro?.autor;
  if (!autor) return null;
  const secreto = secretoLocal();
  for (const d of leerSesiones()) { const c = claveSesion(secreto, d); if (c.pub === autor) return c; }
  const hash = registro.imagen?.hash_sha256;
  if (hash) { const c = claveEvidencia(hash); if (c.pub === autor) return c; } // evidencias anteriores a las sesiones
  return null;
}

/** Clave desechable (autorizaciones de subida): nueva cada vez. */
export const claveDesechable = () => nuevaClave();
