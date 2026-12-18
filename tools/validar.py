#!/usr/bin/env python3
"""Valida esquemas, módulos y ejemplos, y las referencias cruzadas entre ellos.

Uso: python3 tools/validar.py
     python3 tools/validar.py --ids   (muestra el 'id' de cada evidencia de ejemplo)
"""
import hashlib
import json
import sys
from datetime import datetime, timedelta
from pathlib import Path

try:
    from jsonschema import Draft202012Validator, FormatChecker
except ImportError:
    sys.exit("Falta el paquete 'jsonschema' (pip install jsonschema).")

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")

RAIZ = Path(__file__).resolve().parent.parent
PRECISION_POR_DEFECTO_M = 100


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


def canonico(obj):
    """JSON canónico (aproximación de RFC 8785 válida para los ejemplos: claves
    ordenadas, sin espacios, UTF-8)."""
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def id_registro(registro, excluir="firma"):
    """'id' del registro: SHA-256 del JSON canónico sin el campo de firma."""
    sin = {k: v for k, v in registro.items() if k != excluir}
    return hashlib.sha256(canonico(sin).encode("utf-8")).hexdigest()


def fecha(texto):
    return datetime.fromisoformat(texto.replace("Z", "+00:00"))


def jsonlogic(expr, datos):
    """Subconjunto mínimo de JSONLogic: var, all, <=, >=, <, >, ==, and, or, !."""
    if not isinstance(expr, dict):
        return expr
    (op, args), = expr.items()
    if op == "var":
        actual = datos
        for parte in str(args).split("."):
            if parte == "":
                continue
            actual = actual[parte] if isinstance(actual, dict) and parte in actual else None
        return actual
    if op == "all":
        coleccion = jsonlogic(args[0], datos) or []
        return all(jsonlogic(args[1], x) for x in coleccion)
    vals = [jsonlogic(a, datos) for a in (args if isinstance(args, list) else [args])]
    if op == "and":
        return all(vals)
    if op == "or":
        return any(vals)
    if op == "!":
        return not vals[0]
    cmp = {"<=": lambda a, b: a <= b, ">=": lambda a, b: a >= b,
           "<": lambda a, b: a < b, ">": lambda a, b: a > b, "==": lambda a, b: a == b}
    if op in cmp:
        return cmp[op](vals[0], vals[1])
    raise ValueError(f"operador JSONLogic no soportado: {op}")


def main():
    ok = True

    def falla(msg):
        nonlocal ok
        print(f"FALLA {msg}")
        ok = False

    # Todos los esquemas: válidos y con $id único
    ids_esquema = {}
    for ruta in sorted((RAIZ / "schemas").glob("*.schema.json")):
        esq = cargar(ruta)
        Draft202012Validator.check_schema(esq)
        print(f"OK    {ruta.relative_to(RAIZ)} (esquema válido)")
        if esq.get("$id") in ids_esquema:
            falla(f"{ruta.name}: $id duplicado con {ids_esquema[esq['$id']]}")
        ids_esquema[esq.get("$id")] = ruta.name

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
            falla(f"{nombre}: el nombre del archivo debe ser <id>.v<N>.json")
        Draft202012Validator.check_schema(m["esquema_datos"])
        if not m.get("ejemplos"):
            falla(f"{nombre}: falta al menos un ejemplo en 'ejemplos'")
        for i, ej in enumerate(m.get("ejemplos", [])):
            ok &= informe(f"{nombre} ejemplo {i}", errores(m["esquema_datos"], ej))
        for regla in m.get("reglas_coherencia", []):
            if "expresion" in regla:
                for i, ej in enumerate(m.get("ejemplos", [])):
                    try:
                        if not jsonlogic(regla["expresion"], ej):
                            falla(f"{nombre}: ejemplo {i} incumple la regla '{regla['id']}'")
                    except ValueError as e:
                        falla(f"{nombre}: regla '{regla['id']}': {e}")
    if "otro/v1" not in modulos:
        falla("modulos/: falta el módulo genérico otro.v1.json")

    # Evidencias de ejemplo: esquema, módulo, coherencia y registro de 'id'
    esquema_ev = cargar(RAIZ / "schemas/evidencia.schema.json")
    evidencias = {}  # id -> (registro, módulo)
    for ruta in sorted((RAIZ / "examples").glob("evidencia-*.json")):
        ev = cargar(ruta)
        ok &= informe(str(ruta.relative_to(RAIZ)), errores(esquema_ev, ev))
        m = modulos.get(ev.get("esquema_ref"))
        if not m:
            falla(f"{ruta.name}: módulo {ev.get('esquema_ref')} no encontrado en modulos/")
            continue
        ok &= informe(f"{ruta.name}: datos frente a {ev['esquema_ref']}", errores(m["esquema_datos"], ev["datos"]))
        if ev["tipo"] != ev["esquema_ref"].split("/")[0]:
            falla(f"{ruta.name}: 'tipo' ({ev['tipo']}) no coincide con 'esquema_ref' ({ev['esquema_ref']})")
        minimo = m["perfil_privacidad"].get("precision_ubicacion_m", PRECISION_POR_DEFECTO_M)
        if ev["ubicacion"]["precision_m"] < minimo:
            falla(f"{ruta.name}: precision_m ({ev['ubicacion']['precision_m']}) menor que la del módulo ({minimo})")
        if "caducidad_dias" in m and "valido_hasta" in ev:
            tope = fecha(ev["fecha_observacion"]) + timedelta(days=m["caducidad_dias"])
            if fecha(ev["valido_hasta"]) > tope:
                falla(f"{ruta.name}: valido_hasta supera fecha_observacion + {m['caducidad_dias']} días")
        for regla in m.get("reglas_coherencia", []):
            if "expresion" in regla and not jsonlogic(regla["expresion"], ev["datos"]):
                msg = f"{ruta.name}: incumple la regla '{regla['id']}'"
                if regla.get("severidad") == "error":
                    falla(msg)
                else:
                    print(f"AVISO {msg}")
        evidencias[id_registro(ev)] = (ev, m)

    if "--ids" in sys.argv:
        for ruta in sorted((RAIZ / "examples").glob("evidencia-*.json")):
            print(f"{ruta.name}: {id_registro(cargar(ruta))}")

    # Verificaciones: referencias a evidencias existentes y corroboración independiente
    esquema_ver = cargar(RAIZ / "schemas/verificacion.schema.json")
    for ruta in sorted((RAIZ / "examples").glob("verificacion-*.json")):
        v = cargar(ruta)
        ok &= informe(str(ruta.relative_to(RAIZ)), errores(esquema_ver, v))
        if v["evidencia_sha256"] not in evidencias:
            falla(f"{ruta.name}: evidencia_sha256 no es el id de ninguna evidencia de examples/")
            continue
        corr = v.get("evidencia_corroborante_sha256")
        if corr:
            if corr not in evidencias:
                falla(f"{ruta.name}: evidencia_corroborante_sha256 no es el id de ninguna evidencia de examples/")
            elif evidencias[corr][0]["autor"] == evidencias[v["evidencia_sha256"]][0]["autor"]:
                falla(f"{ruta.name}: la corroboración no es independiente (mismo autor)")

    # Estados: evidencia existente y estado dentro del vocabulario de SU módulo
    esquema_est = cargar(RAIZ / "schemas/estado.schema.json")
    for ruta in sorted((RAIZ / "examples").glob("estado-*.json")):
        e = cargar(ruta)
        ok &= informe(str(ruta.relative_to(RAIZ)), errores(esquema_est, e))
        if e["evidencia_sha256"] not in evidencias:
            falla(f"{ruta.name}: evidencia_sha256 no es el id de ninguna evidencia de examples/")
            continue
        vocab = evidencias[e["evidencia_sha256"]][1].get("estados", [])
        if e["estado"] not in vocab:
            falla(f"{ruta.name}: estado '{e['estado']}' no está en el vocabulario del módulo de la evidencia {vocab}")

    # Retiradas: umbral alcanzable y referencia existente
    esquema_ret = cargar(RAIZ / "schemas/retirada.schema.json")
    for ruta in sorted((RAIZ / "examples").glob("retirada-*.json")):
        r = cargar(ruta)
        ok &= informe(str(ruta.relative_to(RAIZ)), errores(esquema_ret, r))
        if r["umbral"] > len(r["emisores"]):
            falla(f"{ruta.name}: umbral ({r['umbral']}) mayor que el número de emisores ({len(r['emisores'])})")
        if r["objetivo_sha256"] not in evidencias:
            falla(f"{ruta.name}: objetivo_sha256 no es el id de ninguna evidencia de examples/")

    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
