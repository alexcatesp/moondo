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
export const claveVerificacion = (idEvidencia) => claveDerivada(secretoLocal(), 'verificacion', idEvidencia);
/** Clave desechable (autorizaciones de subida): nueva cada vez. */
export const claveDesechable = () => nuevaClave();
