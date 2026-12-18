#!/usr/bin/env python3
"""Valida esquemas, módulos y ejemplos, y las referencias cruzadas entre ellos.

Uso: python3 tools/validar.py
     python3 tools/validar.py --ids   (muestra el 'id' de cada evidencia de ejemplo)
"""
import json
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import bip340
import confianza
import nucleo
from nucleo import fecha, id_registro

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

    if not bip340.autotest():
        sys.exit("FALLA tools/bip340.py: no pasa el vector de prueba de BIP-340")
    print("OK    tools/bip340.py (vector de prueba BIP-340)")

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
        if not nucleo.firma_valida(ev, ev["autor"], ev["firma"]):
            falla(f"{ruta.name}: firma BIP-340 inválida (regenera con tools/firmar_ejemplos.py)")
        evidencias[id_registro(ev)] = (ev, m)

    if "--ids" in sys.argv:
        for ruta in sorted((RAIZ / "examples").glob("evidencia-*.json")):
            print(f"{ruta.name}: {id_registro(cargar(ruta))}")

    # Reconocimientos: firma del emisor
    esquema_rec = cargar(RAIZ / "schemas/reconocimiento.schema.json")
    reconocimientos = []
    for ruta in sorted((RAIZ / "examples").glob("reconocimiento-*.json")):
        r = cargar(ruta)
        ok &= informe(str(ruta.relative_to(RAIZ)), errores(esquema_rec, r))
        if not nucleo.firma_valida(r, r["emisor"], r["firma"]):
            falla(f"{ruta.name}: firma BIP-340 inválida")
        reconocimientos.append(r)

    # Verificaciones: referencias a evidencias existentes y corroboración independiente
    esquema_ver = cargar(RAIZ / "schemas/verificacion.schema.json")
    for ruta in sorted((RAIZ / "examples").glob("verificacion-*.json")):
        v = cargar(ruta)
        ok &= informe(str(ruta.relative_to(RAIZ)), errores(esquema_ver, v))
        if v["evidencia_sha256"] not in evidencias:
            falla(f"{ruta.name}: evidencia_sha256 no es el id de ninguna evidencia de examples/")
            continue
        if not nucleo.firma_valida(v, v["verificador"], v["firma"]):
            falla(f"{ruta.name}: firma BIP-340 inválida")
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
        if not nucleo.firma_valida(e, e["emisor"], e["firma"]):
            falla(f"{ruta.name}: firma BIP-340 inválida")
        if e["fuente"] == "oficial" and not confianza.clave_reconocida(
                e["emisor"], "oficial", evidencias[e["evidencia_sha256"]][0], reconocimientos, fecha(e["fecha"])):
            falla(f"{ruta.name}: fuente 'oficial' sin reconocimiento vigente de esa clave para esta evidencia")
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
        validas = 0
        for em in r["emisores"]:
            reconocido = any(en["clave"] == em["clave"] and en["rol"] == "moderador" for l in reconocimientos for en in l["entradas"])
            if reconocido and nucleo.firma_valida(r, em["clave"], em["firma"], excluir="emisores"):
                validas += 1
        if validas < r["umbral"]:
            falla(f"{ruta.name}: solo {validas} firmas válidas de moderadores reconocidos; el umbral es {r['umbral']}")
        if r["objetivo_sha256"] not in evidencias:
            falla(f"{ruta.name}: objetivo_sha256 no es el id de ninguna evidencia de examples/")

    # Confianza: el algoritmo de referencia debe producir una salida válida y coherente
    esquema_conf = cargar(RAIZ / "schemas/confianza.schema.json")
    verifs = [cargar(r) for r in sorted((RAIZ / "examples").glob("verificacion-*.json"))]
    ests = [cargar(r) for r in sorted((RAIZ / "examples").glob("estado-*.json"))]
    por_id = {k: v[0] for k, v in evidencias.items()}
    ahora = datetime(2027, 1, 25, tzinfo=timezone.utc)
    for ev_id, (ev, m) in evidencias.items():
        salida = confianza.calcular(ev, verifs, ests, por_id, reconocimientos, m, ahora)
        ok &= informe(f"confianza de {ev['esquema_ref']} ({ev_id[:8]})", errores(esquema_conf, salida))
        if ev["tipo"] == "urbano.desperfecto" and ev["autor"] == nucleo.pub_ejemplo("autor-desperfecto"):
            d = salida["desglose"]
            if d["corroboraciones_independientes"] != 1 or d["oficiales_confirman"] != 1 or salida["estado_vigente"] != "resuelto":
                falla(f"confianza del desperfecto de ejemplo inesperada: {salida}")
            if "--confianza" in sys.argv:
                print(json.dumps(salida, ensure_ascii=False, indent=2))

    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
