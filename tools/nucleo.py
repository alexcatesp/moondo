"""Funciones comunes del núcleo: JSON canónico, id de registro y firmas."""
import hashlib
import json
from datetime import datetime

import bip340


def _normalizar(obj):
    """Un decimal entero (3.0) se escribe como entero (3), igual que RFC 8785."""
    if isinstance(obj, float):
        if obj != obj or obj in (float("inf"), float("-inf")):
            raise ValueError("NaN e infinitos no son JSON válido")
        return int(obj) if obj == int(obj) and abs(obj) < 1e21 else obj
    if isinstance(obj, dict):
        return {k: _normalizar(v) for k, v in obj.items()}
    if isinstance(obj, list):
        return [_normalizar(v) for v in obj]
    return obj


def canonico(obj):
    """JSON canónico: claves ordenadas, sin espacios, UTF-8 y enteros sin '.0'.
    Aproximación de RFC 8785 válida mientras los números sean enteros o decimales
    de magnitud ordinaria (sin notación exponencial); ver docs/ARQUITECTURA.md."""
    return json.dumps(_normalizar(obj), sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def id_registro(registro, excluir="firma"):
    """'id': SHA-256 del JSON canónico del registro sin el campo de firma
    (en 'retirada', sin 'emisores')."""
    sin = {k: v for k, v in registro.items() if k != excluir}
    return hashlib.sha256(canonico(sin).encode("utf-8")).hexdigest()


def firmar_registro(registro, sk: bytes, excluir="firma"):
    return bip340.firmar(bytes.fromhex(id_registro(registro, excluir)), sk).hex()


def firma_valida(registro, clave_hex, firma_hex, excluir="firma"):
    try:
        return bip340.verificar(bytes.fromhex(id_registro(registro, excluir)),
                                bytes.fromhex(clave_hex), bytes.fromhex(firma_hex))
    except ValueError:
        return False


def fecha(texto):
    return datetime.fromisoformat(texto.replace("Z", "+00:00"))


def clave_ejemplo(nombre):
    """Clave secreta determinista SOLO para los ejemplos públicos del repositorio."""
    return hashlib.sha256(f"evidencia-ejemplo:{nombre}".encode()).digest()


def pub_ejemplo(nombre):
    return bip340.clave_publica(clave_ejemplo(nombre)).hex()
