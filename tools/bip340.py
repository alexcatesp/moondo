#!/usr/bin/env python3
"""Firmas Schnorr BIP-340 (secp256k1) en Python puro, solo para ejemplos y validación.

Adaptado de la implementación de referencia del BIP-340. NO usar para claves reales:
no es de tiempo constante.
"""
import hashlib

P = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEFFFFFC2F
N = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141
G = (0x79BE667EF9DCBBAC55A06295CE870B07029BFCDB2DCE28D959F2815B16F81798,
     0x483ADA7726A3C4655DA4FBFC0E1108A8FD17B448A68554199C47D08FFB10D4B8)


def _suma(p1, p2):
    if p1 is None:
        return p2
    if p2 is None:
        return p1
    if p1[0] == p2[0] and p1[1] != p2[1]:
        return None
    if p1 == p2:
        lam = 3 * p1[0] * p1[0] * pow(2 * p1[1], P - 2, P) % P
    else:
        lam = (p2[1] - p1[1]) * pow(p2[0] - p1[0], P - 2, P) % P
    x3 = (lam * lam - p1[0] - p2[0]) % P
    return x3, (lam * (p1[0] - x3) - p1[1]) % P


def _mul(punto, k):
    r = None
    for i in range(256):
        if (k >> i) & 1:
            r = _suma(r, punto)
        punto = _suma(punto, punto)
    return r


def _hash_etiquetado(etiqueta, datos):
    h = hashlib.sha256(etiqueta.encode()).digest()
    return hashlib.sha256(h + h + datos).digest()


def _lift_x(x):
    if x >= P:
        return None
    y2 = (pow(x, 3, P) + 7) % P
    y = pow(y2, (P + 1) // 4, P)
    if pow(y, 2, P) != y2:
        return None
    return x, y if y % 2 == 0 else P - y


def clave_publica(sk: bytes) -> bytes:
    if len(sk) != 32:
        raise ValueError("la clave secreta debe tener 32 bytes")
    d = int.from_bytes(sk, "big")
    if not 1 <= d < N:
        raise ValueError("clave secreta fuera de rango")
    return _mul(G, d)[0].to_bytes(32, "big")


def firmar(msg: bytes, sk: bytes, aux: bytes = bytes(32)) -> bytes:
    if len(sk) != 32 or len(aux) != 32:
        raise ValueError("clave secreta y aux deben tener 32 bytes")
    d0 = int.from_bytes(sk, "big")
    if not 1 <= d0 < N:
        raise ValueError("clave secreta fuera de rango")
    punto = _mul(G, d0)
    d = d0 if punto[1] % 2 == 0 else N - d0
    t = (d ^ int.from_bytes(_hash_etiquetado("BIP0340/aux", aux), "big")).to_bytes(32, "big")
    px = punto[0].to_bytes(32, "big")
    k0 = int.from_bytes(_hash_etiquetado("BIP0340/nonce", t + px + msg), "big") % N
    if k0 == 0:
        raise RuntimeError("nonce nulo")
    r = _mul(G, k0)
    k = k0 if r[1] % 2 == 0 else N - k0
    rx = r[0].to_bytes(32, "big")
    e = int.from_bytes(_hash_etiquetado("BIP0340/challenge", rx + px + msg), "big") % N
    return rx + ((k + e * d) % N).to_bytes(32, "big")


def verificar(msg: bytes, pub: bytes, sig: bytes) -> bool:
    if len(pub) != 32 or len(sig) != 64:
        return False
    punto = _lift_x(int.from_bytes(pub, "big"))
    r = int.from_bytes(sig[:32], "big")
    s = int.from_bytes(sig[32:], "big")
    if punto is None or r >= P or s >= N:
        return False
    e = int.from_bytes(_hash_etiquetado("BIP0340/challenge", sig[:32] + pub + msg), "big") % N
    res = _suma(_mul(G, s), _mul(punto, N - e))
    return res is not None and res[1] % 2 == 0 and res[0] == r


def autotest() -> bool:
    """Vector de prueba 0 del BIP-340."""
    sk = (3).to_bytes(32, "big")
    pub = bytes.fromhex("F9308A019258C31049344F85F89D5229B531C845836F99B08601F113BCE036F9")
    sig = bytes.fromhex("E907831F80848D1069A5371B402410364BDF1C5F8307B0084C55F1CE2DCA8215"
                        "25F66A4A85EA8B71E482A74F382D2CE5EBEEE8FDB2172F477DF4900D310536C0")
    if not (clave_publica(sk) == pub and firmar(bytes(32), sk) == sig and verificar(bytes(32), pub, sig)):
        return False
    # Rechazos obligatorios (construidos a partir del vector 0)
    r, s = sig[:32], sig[32:]
    malos = [
        sig[:-1],                                              # longitud 63
        sig + b"\x00",                                         # longitud 65
        bytes(32) + s,                                         # r = 0
        P.to_bytes(32, "big") + s,                             # r >= p
        r + N.to_bytes(32, "big"),                             # s >= n
        bytes([sig[0] ^ 1]) + sig[1:],                         # un bit alterado
    ]
    if any(verificar(bytes(32), pub, m) for m in malos):
        return False
    if verificar(bytes(32), bytes(32), sig) or verificar(b"\x01" * 32, pub, sig):  # x=0 y otro mensaje
        return False
    return True


if __name__ == "__main__":
    print("OK" if autotest() else "FALLA")
