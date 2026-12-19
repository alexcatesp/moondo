#!/usr/bin/env python3
"""Firma la lista de semillas (nodos de entrada a la red) que viaja con la app: app/semillas.json.

    python3 tools/firmar_semillas.py https://nodo1.ejemplo.org https://nodo2.ejemplo.org
    python3 tools/firmar_semillas.py            # lista vacía (solo el nodo que sirve la app)
    python3 tools/firmar_semillas.py --operador HEX ... URL ...   # operadores FUNDADORES (ver tools/operadores.py)

La clave es la DETERMINISTA DE EJEMPLOS (pub_ejemplo('semillas')): una raíz de confianza de desarrollo.
En producción hay que sustituirla por una clave del proyecto custodiada aparte y cambiar CLAVE_SEMILLAS
en app/js/red.js y en tools/nodo.py.
"""
import json
import sys
import time
from pathlib import Path

AQUI = Path(__file__).resolve().parent
sys.path.insert(0, str(AQUI))
import nucleo  # noqa: E402

RAIZ = AQUI.parent


def main(args):
    operadores, urls = [], []
    it = iter(args)
    for x in it:
        if x == "--operador":
            operadores.append(next(it).lower())
        else:
            urls.append(x)
    d = {"v": 1, "clave": nucleo.pub_ejemplo("semillas"), "fecha": int(time.time()), "semillas": sorted({u.rstrip("/") for u in urls}), "operadores": sorted(set(operadores))}
    d["firma"] = nucleo.firmar_registro(d, nucleo.clave_ejemplo("semillas"))
    (RAIZ / "app" / "semillas.json").write_text(json.dumps(d, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"app/semillas.json firmado con {len(d['semillas'])} semilla(s) y {len(d['operadores'])} operador(es) fundador(es); clave {d['clave'][:12]}…")


if __name__ == "__main__":
    main(sys.argv[1:])
