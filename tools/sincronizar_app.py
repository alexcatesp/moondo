#!/usr/bin/env python3
"""Copia módulos y esquemas a app/data/ para que la PWA sea autocontenida.

    python3 tools/sincronizar_app.py          # escribe
    python3 tools/sincronizar_app.py --check  # solo comprueba (lo usa validar.py)
"""
import json
import shutil
import sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
DESTINO = RAIZ / "app" / "data"
ESQUEMAS = ["evidencia", "verificacion", "estado", "revision", "denuncia", "acceso", "punto", "fusion", "denunciapunto", "movimientopunto"]


def esperado():
    """{ruta relativa en app/data: bytes}"""
    archivos = {}
    indice = []
    for ruta in sorted((RAIZ / "modulos").glob("*.json")):
        if ruta.name.startswith("_"):
            continue
        m = json.loads(ruta.read_text(encoding="utf-8"))
        archivos[f"modulos/{ruta.name}"] = ruta.read_bytes()
        indice.append({"id": m["id"], "version": m["version"], "titulo": m["titulo"], "archivo": ruta.name})
    for nombre in ESQUEMAS:
        archivos[f"schemas/{nombre}.schema.json"] = (RAIZ / "schemas" / f"{nombre}.schema.json").read_bytes()
    archivos["indice.json"] = (json.dumps({"modulos": indice}, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
    return archivos


def main():
    esp = esperado()
    if "--check" in sys.argv:
        mal = [r for r, b in esp.items() if not (DESTINO / r).exists() or (DESTINO / r).read_bytes() != b]
        extra = [str(p.relative_to(DESTINO)).replace("\\", "/") for p in DESTINO.rglob("*.json") if str(p.relative_to(DESTINO)).replace("\\", "/") not in esp] if DESTINO.exists() else []
        if mal or extra:
            print("app/data desincronizado (ejecuta python3 tools/sincronizar_app.py):", mal + extra)
            sys.exit(1)
        print("OK    app/data sincronizado con modulos/ y schemas/")
        return
    if DESTINO.exists():
        shutil.rmtree(DESTINO)
    for r, b in esp.items():
        d = DESTINO / r
        d.parent.mkdir(parents=True, exist_ok=True)
        d.write_bytes(b)
    print(f"app/data actualizado ({len(esp)} archivos)")


if __name__ == "__main__":
    main()
