"""Imagen sellada (lado Python): lo mismo que app/js/sellado.js y app/js/privado.js, para los custodios y las pruebas.

La app cifra la foto (AES-256-GCM), reparte el texto cifrado en trozos Reed-Solomon 4-de-7 (uno por nodo) y reparte la
clave entre custodios con Shamir (umbral); cada parte viaja cifrada (ECIES secp256k1) para un custodio.
Necesita el paquete `cryptography` (AES-GCM). Sin tiempo constante (bip340.py): herramienta de custodios, no de claves de producción
a gran escala.
"""
import hashlib
import os

import bip340


def AESGCM(clave):  # import perezoso: validar.py usa este módulo y no necesita el paquete
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM as _A
    return _A(clave)

# ---------------------------------------------------------------- GF(256), polinomio 0x11d
EXP = [0] * 512
LOG = [0] * 256
_x = 1
for _i in range(255):
    EXP[_i] = _x
    LOG[_x] = _i
    _x <<= 1
    if _x & 0x100:
        _x ^= 0x11D
for _i in range(255, 512):
    EXP[_i] = EXP[_i - 255]


def gmul(a, b):
    return EXP[LOG[a] + LOG[b]] if a and b else 0


def ginv(a):
    if not a:
        raise ZeroDivisionError("división por cero")
    return EXP[255 - LOG[a]]


# ---------------------------------------------------------------- trozos Reed-Solomon (igual que privado.js)
def dividir(datos, k, n):
    grupos = -(-len(datos) // k)
    pot = [[1] for _ in range(n)]
    for i in range(n):
        for t in range(1, k):
            pot[i].append(gmul(pot[i][t - 1], i + 1))
    trozos = [bytearray(grupos) for _ in range(n)]
    for g in range(grupos):
        for i in range(n):
            v = 0
            for t in range(k):
                idx = g * k + t
                c = datos[idx] if idx < len(datos) else 0
                if c:
                    v ^= gmul(c, pot[i][t])
            trozos[i][g] = v
    return [bytes(t) for t in trozos]


def unir(trozos, k, longitud):
    """trozos: dict {i: bytes}."""
    t = list(dict(trozos).items())[:k]
    if len(t) < k:
        raise ValueError(f"hacen falta {k} trozos y hay {len(t)}")
    grupos = len(t[0][1])
    if any(len(d) != grupos for _, d in t):
        raise ValueError("trozos de distinto tamaño")
    m = []
    for i, _ in t:
        fila = [1]
        for _c in range(1, k):
            fila.append(gmul(fila[-1], i + 1))
        m.append(fila + [1 if r == len(m) else 0 for r in range(k)])
    for col in range(k):
        p = col
        while p < k and not m[p][col]:
            p += 1
        if p == k:
            raise ValueError("trozos repetidos o inválidos")
        m[col], m[p] = m[p], m[col]
        iv = ginv(m[col][col])
        m[col] = [gmul(v, iv) for v in m[col]]
        for r in range(k):
            if r != col and m[r][col]:
                f = m[r][col]
                m[r] = [v ^ gmul(f, m[col][c]) for c, v in enumerate(m[r])]
    out = bytearray(grupos * k)
    for g in range(grupos):
        for c in range(k):
            v = 0
            for r in range(k):
                v ^= gmul(m[c][k + r], t[r][1][g])
            out[g * k + c] = v
    if longitud > len(out):
        raise ValueError("longitud incoherente")
    return bytes(out[:longitud])


# ---------------------------------------------------------------- Shamir
def repartir_secreto(secreto, k, n, azar=os.urandom):
    partes = [(i + 1, bytearray(len(secreto))) for i in range(n)]
    for b, s in enumerate(secreto):
        c = [s, *azar(k - 1)]
        for x, y in partes:
            v, xp = 0, 1
            for t in range(k):
                v ^= gmul(c[t], xp)
                xp = gmul(xp, x)
            y[b] = v
    return [(x, bytes(y)) for x, y in partes]


def recomponer_secreto(partes, k):
    u = list(dict(partes).items())[:k]
    if len(u) < k:
        raise ValueError(f"hacen falta {k} partes distintas y hay {len(u)}")
    out = bytearray(len(u[0][1]))
    for b in range(len(out)):
        v = 0
        for j in range(k):
            lj = 1
            for m in range(k):
                if m != j:
                    lj = gmul(lj, gmul(u[m][0], ginv(u[m][0] ^ u[j][0])))
            v ^= gmul(u[j][1][b], lj)
        out[b] = v
    return bytes(out)


# ---------------------------------------------------------------- sobres ECIES
def ecdh_x(sk, pub_x):
    p = bip340._lift_x(int.from_bytes(pub_x, "big"))
    if p is None:
        raise ValueError("clave pública no válida")
    s = bip340._mul(p, int.from_bytes(sk, "big") % bip340.N)
    if s is None:
        raise ValueError("punto en el infinito")
    return s[0].to_bytes(32, "big")


def _clave_sobre(xs, efimera, custodio):
    return hashlib.sha256(b"moondo/sobre/v1" + xs + bytes.fromhex(efimera) + bytes.fromhex(custodio)).digest()


def _aad(custodio):
    return ("moondo-sobre-v1:" + custodio).encode()


def cerrar_sobre(parte, custodio, e=None):
    x, y = parte
    e = e or os.urandom(32)
    efimera = bip340.clave_publica(e).hex()
    nonce = os.urandom(12)
    ct = AESGCM(_clave_sobre(ecdh_x(e, bytes.fromhex(custodio)), efimera, custodio)).encrypt(nonce, bytes([x]) + y, _aad(custodio))
    return {"custodio": custodio, "efimera": efimera, "nonce": nonce.hex(), "ct": ct.hex()}


def abrir_sobre(sobre, sk_custodio):
    clave = _clave_sobre(ecdh_x(sk_custodio, bytes.fromhex(sobre["efimera"])), sobre["efimera"], sobre["custodio"])
    pt = AESGCM(clave).decrypt(bytes.fromhex(sobre["nonce"]), bytes.fromhex(sobre["ct"]), _aad(sobre["custodio"]))
    return pt[0], pt[1:]


# ---------------------------------------------------------------- imagen sellada
_AAD_IMAGEN = b"moondo-privado-v1"


def sellar_imagen(datos, custodios, umbral, k=4, n=7):
    """Devuelve (sellada sin trozos, [trozos bytes]). Igual que app/js/sellado.js `sellarImagen`."""
    clave, nonce = os.urandom(32), os.urandom(12)
    cifrado = AESGCM(clave).encrypt(nonce, datos, _AAD_IMAGEN)
    trozos = dividir(cifrado, k, n)
    partes = repartir_secreto(clave, umbral, len(custodios))
    sobres = [cerrar_sobre(partes[i], custodios[i]) for i in range(len(custodios))]
    return {"v": 1, "k": k, "n": n, "len": len(cifrado), "nonce": nonce.hex(), "umbral": umbral, "trozos": [], "sobres": sobres}, trozos


def abrir_imagen(sellada, partes, trozos):
    """partes: [(x, y)]; trozos: {i: bytes}."""
    clave = recomponer_secreto(partes, sellada["umbral"])
    cifrado = unir(trozos, sellada["k"], sellada["len"])
    return AESGCM(clave).decrypt(bytes.fromhex(sellada["nonce"]), cifrado, _AAD_IMAGEN)


def sellada_errores(s):
    """Coherencia que el esquema no puede expresar. Lista vacía = coherente."""
    e = []
    if s["k"] > s["n"]:
        e.append(f"k ({s['k']}) mayor que n ({s['n']})")
    idx = [t["i"] for t in s["trozos"]]
    if len(set(idx)) != len(idx) or any(i >= s["n"] for i in idx):
        e.append("índices de trozo repetidos o fuera de rango")
    if len({t["hash"] for t in s["trozos"]}) != len(s["trozos"]):
        e.append("trozos con el mismo hash")
    custodios = [o["custodio"] for o in s["sobres"]]
    if len(set(custodios)) != len(custodios):
        e.append("un custodio aparece en más de un sobre")
    if s["umbral"] > len(s["sobres"]):
        e.append(f"umbral ({s['umbral']}) mayor que el número de custodios ({len(s['sobres'])})")
    return e
