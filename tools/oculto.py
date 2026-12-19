"""Relé cifrado (estilo Oblivious HTTP) para ocultar a los nodos QUIÉN sube y desde qué IP.

El móvil cifra la petición para el nodo DESTINO (ECIES sobre secp256k1 con la clave del nodo, la misma de su anuncio) y
se la entrega a OTRO nodo, el RELÉ, que solo la reenvía:
    móvil ──(IP, sobre cifrado, dirección del destino)──> relé ──(sobre cifrado, IP del relé)──> destino
  * el relé ve la IP del móvil y a qué nodo va, pero no ve qué contiene;
  * el destino ve el contenido (evento o trozo ya sellado), pero la IP que ve es la del relé.
La respuesta vuelve cifrada con una clave derivada del mismo secreto compartido: el relé tampoco la lee.
Todos los sobres se rellenan a tamaños fijos (potencias de 2 desde 1 KiB) para que la longitud cuente poco.

Formato binario del sobre:   efímera (32) ‖ nonce (12) ‖ AES-256-GCM(relleno(longitud(4) ‖ cabecera_len(2) ‖ cabecera JSON ‖ cuerpo))
Formato de la respuesta:     nonce (12) ‖ AES-256-GCM(igual estructura)

Límites (ver docs/PRIVACIDAD.md): si relé y destino colaboran, se unen; por eso la app elige pares de operadores
distintos. No frena a quien vigile toda la red (correlación de tamaños y tiempos); los retrasos y el tráfico señuelo
de la app lo dificultan, no lo impiden. Es el mismo diseño que app/js/oculto.js: cambiar uno exige cambiar el otro.
"""
import hashlib
import json
import os

import bip340
import sellado

MAX_SOBRE = 6 * 1024 * 1024
_ETIQUETA = b"moondo/oculto/v1"
_ETIQUETA_RESP = b"moondo/oculto/resp/v1"
_AAD = "moondo-oculto-v1:"
_AAD_RESP = "moondo-oculto-resp-v1:"


def relleno(n):
    """Tamaño al que se rellena un texto de n bytes: la menor potencia de 2 ≥ n, con mínimo de 1 KiB."""
    t = 1024
    while t < n:
        t *= 2
    return t


def _claves(xs, efimera, destino):
    base = xs + bytes.fromhex(efimera) + bytes.fromhex(destino)
    return hashlib.sha256(_ETIQUETA + base).digest(), hashlib.sha256(_ETIQUETA_RESP + base).digest()


def _empaquetar(cabecera, cuerpo):
    h = json.dumps(cabecera, ensure_ascii=False, separators=(",", ":")).encode()
    if len(h) > 65535:
        raise ValueError("cabecera demasiado grande")
    dentro = len(h).to_bytes(2, "big") + h + cuerpo
    plano = len(dentro).to_bytes(4, "big") + dentro
    return plano + b"\0" * (relleno(len(plano)) - len(plano))


def _desempaquetar(plano):
    n = int.from_bytes(plano[:4], "big")
    dentro = plano[4:4 + n]
    if len(dentro) != n or n < 2:
        raise ValueError("sobre mal formado")
    hl = int.from_bytes(dentro[:2], "big")
    if 2 + hl > n:
        raise ValueError("sobre mal formado")
    return json.loads(dentro[2:2 + hl]), dentro[2 + hl:]


def cerrar(destino, cabecera, cuerpo=b"", e=None):
    """Cierra una petición para el nodo `destino` (clave x-only en hex). Devuelve (bytes del sobre, clave de respuesta)."""
    e = e or os.urandom(32)
    efimera = bip340.clave_publica(e).hex()
    k, kr = _claves(sellado.ecdh_x(e, bytes.fromhex(destino)), efimera, destino)
    nonce = os.urandom(12)
    ct = sellado.AESGCM(k).encrypt(nonce, _empaquetar(cabecera, cuerpo), (_AAD + destino).encode())
    return bytes.fromhex(efimera) + nonce + ct, kr


def abrir(sk_nodo, sobre):
    """Lo que hace el nodo destino. Devuelve (cabecera, cuerpo, clave de respuesta). Lanza ValueError si no es para él."""
    if len(sobre) < 32 + 12 + 16 or len(sobre) > MAX_SOBRE:
        raise ValueError("tamaño de sobre no válido")
    destino = bip340.clave_publica(sk_nodo).hex()
    efimera, nonce, ct = sobre[:32].hex(), sobre[32:44], sobre[44:]
    k, kr = _claves(sellado.ecdh_x(sk_nodo, bytes.fromhex(efimera)), efimera, destino)
    try:
        plano = sellado.AESGCM(k).decrypt(nonce, ct, (_AAD + destino).encode())
    except Exception as ex:  # InvalidTag y similares: no es para este nodo o está alterado
        raise ValueError("sobre no válido") from ex
    cab, cuerpo = _desempaquetar(plano)
    return cab, cuerpo, kr


def cerrar_respuesta(clave_resp, cabecera, cuerpo=b""):
    nonce = os.urandom(12)
    return nonce + sellado.AESGCM(clave_resp).encrypt(nonce, _empaquetar(cabecera, cuerpo), _AAD_RESP.encode())


def abrir_respuesta(clave_resp, datos):
    try:
        plano = sellado.AESGCM(clave_resp).decrypt(datos[:12], datos[12:], _AAD_RESP.encode())
    except Exception as ex:
        raise ValueError("respuesta no válida") from ex
    return _desempaquetar(plano)
