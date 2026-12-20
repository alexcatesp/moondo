#!/usr/bin/env python3
"""Firma una lista curada de puntos de interés (schemas/listapuntos.schema.json) para que los nodos suscritos la sirvan.

    python tools/semilla_puntos.py overpass.json -o puntos.json
    python tools/firmar_lista_puntos.py puntos.json --nombre "Comercios de Valladolid" \
        --atribucion "© colaboradores de OpenStreetMap (ODbL)" --sk-hex <clave privada del curador> -o lista.json
    python tools/nodo.py --lista-puntos lista.json --curadores <clave pública del curador>

`--curador-ejemplo` usa la clave DETERMINISTA de desarrollo (nunca para una lista real). La clave privada del curador no se
guarda en ningún sitio: tú la custodias.
"""
import argparse
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import bip340  # noqa: E402
import nucleo  # noqa: E402


def construir(puntos, nombre, atribucion, sk):
    lista = {"version_nucleo": "0.2", "nombre": nombre, "atribucion": atribucion, "curador": bip340.clave_publica(sk).hex(),
             "puntos": [{k: p[k] for k in ("nombre", "lat", "lon", "tareas", "cerrado") if k in p} for p in puntos],
             "fecha": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")}
    lista["firma"] = nucleo.firmar_registro(lista, sk)
    return lista


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("puntos", help="JSON con [{nombre, lat, lon, tareas, cerrado?}] (p. ej. de tools/semilla_puntos.py)")
    ap.add_argument("--nombre", required=True)
    ap.add_argument("--atribucion", required=True)
    g = ap.add_mutually_exclusive_group(required=True)
    g.add_argument("--sk-hex", help="clave privada del curador (64 hex)")
    g.add_argument("--curador-ejemplo", action="store_true", help="clave de DESARROLLO determinista")
    ap.add_argument("-o", "--salida", required=True)
    a = ap.parse_args()
    sk = nucleo.clave_ejemplo("curador-puntos") if a.curador_ejemplo else bytes.fromhex(a.sk_hex)
    lista = construir(json.loads(Path(a.puntos).read_text(encoding="utf-8")), a.nombre, a.atribucion, sk)
    Path(a.salida).write_text(json.dumps(lista, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"{len(lista['puntos'])} puntos firmados por {lista['curador']} -> {a.salida}", file=sys.stderr)


if __name__ == "__main__":
    main()
