#!/usr/bin/env python3
"""Registro de operadores de nodos: quién está detrás de cada nodo, sin cuentas de usuario.

Un OPERADOR tiene una clave BIP-340. Emite un CERTIFICADO firmado para cada nodo que opera (país y proveedor
declarados). Una lista de operadores FUNDADORES viaja firmada con la app (app/semillas.json, campo `operadores`);
un operador nuevo entra con AVALES de al menos 2 fundadores. El móvil solo reparte trozos entre operadores y
proveedores distintos y, como mucho, 2 por país (app/js/red.js: `elegirDiversos`).

Esto DIFICULTA que cuatro nodos sean de la misma persona (hay que convencer a varios fundadores o aparentar
proveedores y países distintos); no lo impide. Ver docs/PRIVACIDAD.md.

    python3 tools/operadores.py clave operador.key                         # crea la clave de un operador
    python3 tools/operadores.py certificar --clave operador.key --datos mi-nodo --pais ES --proveedor casa > cert.json
    python3 tools/operadores.py avalar --clave fundador.key --operador HEX > aval.json
    python3 nodo.py --datos mi-nodo --certificado cert.json

Con --ejemplo NOMBRE en vez de --clave se usa la clave determinista de desarrollo de ese nombre (nunca en producción).
"""
import argparse
import json
import os
import re
import sys
import time
from pathlib import Path

AQUI = Path(__file__).resolve().parent
sys.path.insert(0, str(AQUI))
import bip340  # noqa: E402
import nucleo  # noqa: E402

HEX64 = re.compile(r"^[a-f0-9]{64}\Z")
HEX128 = re.compile(r"^[a-f0-9]{128}\Z")
MAX_VIGENCIA = 400 * 86400
MAX_AVALES = 8
AVALES_NECESARIOS = 2


def _ent(x):
    return isinstance(x, int) and not isinstance(x, bool)


def aval_valido(a):
    try:
        return (isinstance(a, dict) and set(a) == {"v", "avalista", "avalado", "fecha", "firma"} and a["v"] == 1
                and HEX64.match(a["avalista"]) and HEX64.match(a["avalado"]) and a["avalista"] != a["avalado"] and _ent(a["fecha"])
                and isinstance(a["firma"], str) and HEX128.match(a["firma"]) and nucleo.firma_valida(a, a["avalista"], a["firma"]))
    except (KeyError, TypeError, ValueError):
        return False


_FIRMAS_OK = {}  # certificado (JSON canónico de la firma) -> sus firmas son válidas; verificar BIP-340 en Python puro es lento y el gossip lo repite


def _firmas_certificado_validas(c):
    clave = json.dumps(c, sort_keys=True, separators=(",", ":"))
    if clave not in _FIRMAS_OK:
        if len(_FIRMAS_OK) > 512:
            _FIRMAS_OK.clear()
        _FIRMAS_OK[clave] = all(aval_valido(a) for a in c["avales"]) and nucleo.firma_valida(c, c["operador"], c["firma"])
    return _FIRMAS_OK[clave]


def certificado_valido(c, nodo_pub, ahora=None):
    """Forma exacta, vigencia, firma del operador y que es de ESTE nodo. No dice si el operador es de fiar."""
    ahora = ahora if ahora is not None else time.time()
    try:
        return (isinstance(c, dict) and set(c) == {"v", "operador", "nodo", "pais", "proveedor", "fecha", "caduca", "avales", "firma"} and c["v"] == 1
                and HEX64.match(c["operador"]) and c["nodo"] == nodo_pub
                and isinstance(c["pais"], str) and re.fullmatch(r"[A-Z]{2}", c["pais"])
                and isinstance(c["proveedor"], str) and re.fullmatch(r"[a-z0-9._-]{1,40}", c["proveedor"])
                and _ent(c["fecha"]) and _ent(c["caduca"]) and c["fecha"] <= ahora + 60 and c["caduca"] > ahora and c["caduca"] - c["fecha"] <= MAX_VIGENCIA
                and isinstance(c["avales"], list) and len(c["avales"]) <= MAX_AVALES
                and isinstance(c["firma"], str) and HEX128.match(c["firma"]) and _firmas_certificado_validas(c))
    except (KeyError, TypeError, ValueError):
        return False


def operador_confiable(c, fundadores):
    """Fundador, o avalado por al menos 2 fundadores distintos (avales válidos y dirigidos a este operador)."""
    if c["operador"] in fundadores:
        return True
    avalistas = {a["avalista"] for a in c["avales"] if a["avalado"] == c["operador"] and a["avalista"] in fundadores}
    return len(avalistas) >= AVALES_NECESARIOS


def emitir_certificado(sk_operador, nodo_pub, pais, proveedor, dias=90, avales=(), ahora=None):
    ahora = int(ahora if ahora is not None else time.time())
    c = {"v": 1, "operador": bip340.clave_publica(sk_operador).hex(), "nodo": nodo_pub, "pais": pais.upper(), "proveedor": proveedor,
         "fecha": ahora, "caduca": ahora + dias * 86400, "avales": list(avales)}
    c["firma"] = nucleo.firmar_registro(c, sk_operador)
    return c


def emitir_aval(sk_avalista, operador_pub, ahora=None):
    a = {"v": 1, "avalista": bip340.clave_publica(sk_avalista).hex(), "avalado": operador_pub, "fecha": int(ahora if ahora is not None else time.time())}
    a["firma"] = nucleo.firmar_registro(a, sk_avalista)
    return a


def _clave(args):
    if args.ejemplo:
        return nucleo.clave_ejemplo(args.ejemplo)
    return bytes.fromhex(Path(args.clave).read_text().strip())


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("clave")
    s.add_argument("archivo")
    for nombre in ("certificar", "avalar"):
        s = sub.add_parser(nombre)
        s.add_argument("--clave")
        s.add_argument("--ejemplo", help="clave determinista de DESARROLLO con este nombre")
        if nombre == "certificar":
            s.add_argument("--datos", required=True, help="carpeta de datos del nodo (de ahí se lee su clave pública)")
            s.add_argument("--pais", required=True)
            s.add_argument("--proveedor", required=True)
            s.add_argument("--dias", type=int, default=90)
            s.add_argument("--aval", action="append", default=[], help="archivo JSON de un aval (repetible)")
        else:
            s.add_argument("--operador", required=True)
    a = ap.parse_args(argv)
    if a.cmd == "clave":
        sk = os.urandom(32)
        Path(a.archivo).write_text(sk.hex())
        print(bip340.clave_publica(sk).hex())
        return
    if not (a.clave or a.ejemplo):
        ap.error("falta --clave o --ejemplo")
    sk = _clave(a)
    if a.cmd == "avalar":
        print(json.dumps(emitir_aval(sk, a.operador), indent=2))
        return
    carpeta = Path(a.datos)
    carpeta.mkdir(exist_ok=True)
    f = carpeta / "nodo.key"
    if not f.exists():  # misma forma que tools/nodo.py: así el nodo conserva la clave que se certificó
        f.write_text(os.urandom(32).hex())
    nodo_pub = bip340.clave_publica(bytes.fromhex(f.read_text().strip())).hex()
    avales = [json.loads(Path(f).read_text()) for f in a.aval]
    print(json.dumps(emitir_certificado(sk, nodo_pub, a.pais, a.proveedor, a.dias, avales), indent=2))


if __name__ == "__main__":
    main()
