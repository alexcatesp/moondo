"""Funciones comunes del núcleo: JSON canónico, id de registro y firmas."""
import hashlib
import json
import re
from decimal import Decimal
from datetime import datetime, timezone

import bip340


MAX_ENTERO_SEGURO = 2 ** 53 - 1  # con 2^53 incluido, JS lee 2^53+1 como 2^53 y lo daría por bueno; aquí se rechazaría


def _normalizar(obj):
    """Un decimal entero (3.0) se escribe como entero (3), igual que RFC 8785.

    Los números se serializan como ECMAScript (Number::toString), que es lo que exige
    RFC 8785. Se RECHAZA (ValueError) lo que no tiene una forma única: enteros que no caben
    exactos en un double (más allá de ±(2^53-1)), NaN/infinitos y cadenas con sustitutos UTF-16 aislados.
    """
    if isinstance(obj, bool) or obj is None:
        return obj
    if isinstance(obj, int):
        if abs(obj) > MAX_ENTERO_SEGURO:
            raise ValueError(f"entero fuera de ±(2^53-1), no canonizable: {obj}")
        return obj
    if isinstance(obj, float):
        if obj != obj or obj in (float("inf"), float("-inf")):
            raise ValueError("NaN e infinitos no son JSON válido")
        if obj == int(obj) and abs(obj) > MAX_ENTERO_SEGURO:
            raise ValueError(f"valor entero fuera de ±(2^53-1), no canonizable: {obj!r}")  # JS no distingue 1e21 de un entero
        return obj
    if isinstance(obj, str):
        try:
            obj.encode("utf-8")
        except UnicodeEncodeError as e:
            raise ValueError("cadena con sustituto UTF-16 aislado") from e
        return obj
    if isinstance(obj, dict):
        return {_normalizar(k): _normalizar(v) for k, v in obj.items()}
    if isinstance(obj, list):
        return [_normalizar(v) for v in obj]
    raise ValueError(f"tipo no JSON: {type(obj)}")


def sin_claves_duplicadas(pares):
    """object_pairs_hook para json.load: un cliente conforme rechaza claves repetidas."""
    d = {}
    for k, v in pares:
        if k in d:
            raise ValueError(f"clave duplicada: {k}")
        d[k] = v
    return d


def canonico(obj):
    """JSON canónico: RFC 8785, menos lo que se rechaza por no tener forma única (ver `_normalizar` y vectores/README.md)."""
    norm = _normalizar(obj)
    return _serializar(norm)


def _serializar(obj):
    # Claves ordenadas por unidades UTF-16 (RFC 8785), no por puntos de código.
    if isinstance(obj, dict):
        claves = sorted(obj, key=lambda k: k.encode("utf-16-be"))
        return "{" + ",".join(json.dumps(k, ensure_ascii=False) + ":" + _serializar(obj[k]) for k in claves) + "}"
    if isinstance(obj, list):
        return "[" + ",".join(_serializar(v) for v in obj) + "]"
    if isinstance(obj, bool) or obj is None or isinstance(obj, str):
        return json.dumps(obj, ensure_ascii=False)
    if isinstance(obj, int):
        return str(obj)
    return numero_es6(obj)


def numero_es6(x):
    """Number::toString de ECMAScript para un double finito (RFC 8785, apartado 3.2.2.3)."""
    if x == 0:
        return "0"
    signo = "-" if x < 0 else ""
    d = Decimal(repr(abs(x)))  # repr da los dígitos más cortos que reproducen el double
    digitos = "".join(map(str, d.as_tuple().digits)).rstrip("0") or "0"
    n = len(d.as_tuple().digits) + d.as_tuple().exponent  # posición de la coma decimal
    k = len(digitos)
    if k <= n <= 21:
        return signo + digitos + "0" * (n - k)
    if 0 < n <= 21:
        return signo + digitos[:n] + "." + digitos[n:]
    if -6 < n <= 0:
        return signo + "0." + "0" * (-n) + digitos
    e = n - 1
    mantisa = digitos[0] + ("." + digitos[1:] if k > 1 else "")
    return f"{signo}{mantisa}e{'+' if e >= 0 else '-'}{abs(e)}"


def id_registro(registro, excluir="firma"):
    """'id': SHA-256 del JSON canónico del registro sin el campo de firma
    (en 'retirada', sin 'emisores')."""
    sin = {k: v for k, v in registro.items() if k != excluir}
    return hashlib.sha256(canonico(sin).encode("utf-8")).hexdigest()


def firmar_registro(registro, sk: bytes, excluir="firma"):
    return bip340.firmar(bytes.fromhex(id_registro(registro, excluir)), sk).hex()


_HEX64 = re.compile(r"^[a-f0-9]{64}\Z")  # \Z y no $: en Python, $ también casa antes de un salto de línea final
_HEX128 = re.compile(r"^[a-f0-9]{128}\Z")


def firma_valida(registro, clave_hex, firma_hex, excluir="firma"):
    # Solo hex en minúsculas y longitud exacta: una codificación única por clave y firma.
    if not (isinstance(clave_hex, str) and isinstance(firma_hex, str)
            and _HEX64.match(clave_hex) and _HEX128.match(firma_hex)):
        return False
    try:
        return bip340.verificar(bytes.fromhex(id_registro(registro, excluir)),
                                bytes.fromhex(clave_hex), bytes.fromhex(firma_hex))
    except ValueError:
        return False


def fecha(texto):
    """Fecha RFC 3339 con zona horaria; ValueError si no lo es."""
    if not isinstance(texto, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})", texto, re.ASCII):
        raise ValueError(f"fecha date-time inválida: {texto!r}")
    texto = re.sub(r"T(\d{2}:\d{2}):60", r"T\1:59", texto)  # segundo intercalar
    d = datetime.fromisoformat(texto.replace("Z", "+00:00"))
    return d if d.tzinfo else d.replace(tzinfo=timezone.utc)


def clave_ejemplo(nombre):
    """Clave secreta determinista SOLO para los ejemplos públicos del repositorio."""
    return hashlib.sha256(f"evidencia-ejemplo:{nombre}".encode()).digest()


def pub_ejemplo(nombre):
    return bip340.clave_publica(clave_ejemplo(nombre)).hex()
