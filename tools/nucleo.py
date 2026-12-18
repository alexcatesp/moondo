"""Funciones comunes del núcleo: JSON canónico, id de registro y firmas."""
import hashlib
import json
from datetime import datetime

import bip340


def canonico(obj):
    """JSON canónico (aproximación de RFC 8785 válida para los ejemplos: claves
    ordenadas, sin espacios, UTF-8; sin números exóticos)."""
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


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
