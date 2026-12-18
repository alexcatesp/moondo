#!/usr/bin/env python3
"""Valida esquemas, ejemplos y módulos."""
import json
import sys
from pathlib import Path

try:
    from jsonschema import Draft202012Validator, FormatChecker
except ImportError:
    sys.exit("Falta el paquete 'jsonschema' (pip install jsonschema).")

RAIZ = Path(__file__).resolve().parent.parent


def cargar(ruta):
    with open(ruta, encoding="utf-8") as f:
        return json.load(f)


def errores(esquema, instancia):
    v = Draft202012Validator(esquema, format_checker=FormatChecker())
    return sorted(v.iter_errors(instancia), key=lambda e: list(e.path))


def informe(nombre, errs):
    for e in errs:
        print(f"  ERROR {nombre}: {'/'.join(map(str, e.path))}: {e.message}")
    print(f"{'OK   ' if not errs else 'FALLA'} {nombre}")
    return not errs


def main():
    ok = True

    # Todos los esquemas deben ser JSON Schema válidos
    for ruta in sorted((RAIZ / "schemas").glob("*.schema.json")):
        Draft202012Validator.check_schema(cargar(ruta))
        print(f"OK    {ruta.relative_to(RAIZ)} (esquema válido)")

    # Ejemplos del núcleo
    pares = {
        "evidencia-": "evidencia",
        "verificacion-": "verificacion",
        "estado-": "estado",
    }
    for ruta in sorted((RAIZ / "examples").glob("*.json")):
        for prefijo, esq in pares.items():
            if ruta.name.startswith(prefijo):
                esquema = cargar(RAIZ / f"schemas/{esq}.schema.json")
                ok &= informe(str(ruta.relative_to(RAIZ)), errores(esquema, cargar(ruta)))

    # Módulos: contra modulo.schema.json y sus ejemplos contra su propio esquema_datos
    esquema_modulo = cargar(RAIZ / "schemas/modulo.schema.json")
    modulos = {}
    for ruta in sorted((RAIZ / "modulos").glob("*.json")):
        m = cargar(ruta)
        nombre = str(ruta.relative_to(RAIZ))
        ok &= informe(nombre, errores(esquema_modulo, m))
        if ruta.name.startswith("_"):
            continue
        modulos[f"{m['id']}/v{m['version']}"] = m
        if ruta.name != f"{m['id']}.v{m['version']}.json":
            print(f"FALLA {nombre}: el nombre del archivo debe ser <id>.v<N>.json")
            ok = False
        Draft202012Validator.check_schema(m["esquema_datos"])
        if not m.get("ejemplos"):
            print(f"FALLA {nombre}: falta al menos un ejemplo en 'ejemplos'")
            ok = False
        for i, ej in enumerate(m.get("ejemplos", [])):
            ok &= informe(f"{nombre} ejemplo {i}", errores(m["esquema_datos"], ej))

    # 'datos' de cada evidencia de ejemplo frente a su módulo
    for ruta in sorted((RAIZ / "examples").glob("evidencia-*.json")):
        ev = cargar(ruta)
        m = modulos.get(ev["esquema_ref"])
        if not m:
            print(f"FALLA {ruta.name}: módulo {ev['esquema_ref']} no encontrado en modulos/")
            ok = False
            continue
        ok &= informe(f"{ruta.name}: datos frente a {ev['esquema_ref']}", errores(m["esquema_datos"], ev["datos"]))

    # El estado de ejemplo debe existir en el vocabulario de algún módulo con estados
    for ruta in sorted((RAIZ / "examples").glob("estado-*.json")):
        est = cargar(ruta)["estado"]
        if not any(est in m.get("estados", []) for m in modulos.values()):
            print(f"FALLA {ruta.name}: estado '{est}' no está en el vocabulario de ningún módulo")
            ok = False

    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
