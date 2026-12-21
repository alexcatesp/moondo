#!/usr/bin/env python3
"""Valida esquemas, módulos y ejemplos, y las referencias cruzadas entre ellos.

Uso: python3 tools/validar.py
     python3 tools/validar.py --ids   (muestra el 'id' de cada evidencia de ejemplo)
"""
import json
import re
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import bip340
import confianza
import sellado
import nucleo
import privacidad
from nucleo import fecha, id_registro

try:
    from jsonschema import Draft202012Validator, FormatChecker
except ImportError:
    sys.exit("Falta el paquete 'jsonschema' (pip install jsonschema).")

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")

RAIZ = Path(__file__).resolve().parent.parent
PRECISION_POR_DEFECTO_M = 100


def _sin_constantes(c):
    raise ValueError(f"constante no JSON: {c}")


def cargar(ruta):
    with open(ruta, encoding="utf-8") as f:
        return json.load(f, object_pairs_hook=nucleo.sin_claves_duplicadas, parse_constant=_sin_constantes)


def _formatos():
    """FormatChecker que SÍ valida date-time y uri (jsonschema no lo hace sin paquetes extra)."""
    fc = FormatChecker()

    @fc.checks("date-time", raises=ValueError)
    def _dt(valor):
        return not isinstance(valor, str) or bool(fecha(valor))

    @fc.checks("uri", raises=ValueError)
    def _uri(valor):
        if isinstance(valor, str) and not re.match(r"^[A-Za-z][A-Za-z0-9+.-]*:\S+$", valor):
            raise ValueError("uri inválida")
        return True

    return fc


FORMATOS = _formatos()


def errores(esquema, instancia):
    v = Draft202012Validator(esquema, format_checker=FORMATOS)
    return sorted(v.iter_errors(instancia), key=lambda e: list(e.path))


def informe(nombre, errs):
    for e in errs:
        print(f"  ERROR {nombre}: {'/'.join(map(str, e.path))}: {e.message}")
    print(f"{'OK   ' if not errs else 'FALLA'} {nombre}")
    return not errs


def jsonlogic(expr, datos):
    try:
        return _jsonlogic(expr, datos)
    except (KeyError, IndexError, TypeError, AttributeError) as e:
        raise ValueError(f"regla JSONLogic mal formada o con datos ausentes: {type(e).__name__}: {e}") from e


def _jsonlogic(expr, datos):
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
        coleccion = _jsonlogic(args[0], datos) or []
        return all(_jsonlogic(args[1], x) for x in coleccion)
    vals = [_jsonlogic(a, datos) for a in (args if isinstance(args, list) else [args])]
    if op in ("<=", ">=", "<", ">") and any(not isinstance(v, (int, float)) or isinstance(v, bool) for v in vals):
        raise ValueError(f"operandos no numéricos en '{op}': {vals}")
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

    # La PWA lleva copia de módulos y esquemas (app/data): debe estar sincronizada
    import sincronizar_app
    sys.argv_original = sys.argv
    sys.argv = [sys.argv[0], "--check"]
    try:
        sincronizar_app.main()
    except SystemExit as e:
        if e.code:
            falla("app/data desincronizado: ejecuta python3 tools/sincronizar_app.py")
    sys.argv = sys.argv_original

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
        for mg in m.get("medicion", {}).get("magnitudes", []):
            if mg["campo"] not in m["esquema_datos"].get("properties", {}):
                falla(f"{nombre}: la magnitud '{mg['campo']}' no está en esquema_datos.properties")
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
        modo_img = m.get("captura", {}).get("imagen", "obligatoria")
        if "imagen" not in ev:
            if modo_img == "obligatoria":
                falla(f"{ruta.name}: el módulo {ev['esquema_ref']} exige imagen (captura.imagen = obligatoria)")
            if ev.get("imagenes_adicionales"):
                falla(f"{ruta.name}: 'imagenes_adicionales' sin 'imagen' principal")
        elif modo_img == "ausente":
            falla(f"{ruta.name}: el módulo {ev['esquema_ref']} no admite imagen (captura.imagen = ausente)")
        imagenes = ([ev["imagen"]] if "imagen" in ev else []) + ev.get("imagenes_adicionales", [])
        max_img = m.get("captura", {}).get("max_imagenes", 1)
        if len(imagenes) > max_img:
            falla(f"{ruta.name}: {len(imagenes)} imágenes, pero el módulo admite {max_img} (captura.max_imagenes)")
        for img in imagenes:
            if img.get("descartada"):
                if "sellada" in img or img.get("mirrors"):
                    falla(f"{ruta.name}: una imagen descartada no puede ser sellada ni llevar 'mirrors' (no existe en ningún nodo)")
                mo = ev["metodo_obtencion"]
                if mo["metodo"] == "extraccion_ia" and not mo.get("version_extractor"):
                    falla(f"{ruta.name}: con imagen descartada y extracción por IA, 'version_extractor' es obligatorio")
            if "sellada" in img:
                if img.get("mirrors"):
                    falla(f"{ruta.name}: una imagen sellada no lleva 'mirrors' (no se pide por hash)")
                for msg in sellado.sellada_errores(img["sellada"]):
                    falla(f"{ruta.name}: imagen sellada incoherente: {msg}")
        hashes = [i["hash_sha256"] for i in imagenes]
        if len(set(hashes)) != len(hashes):
            falla(f"{ruta.name}: imágenes con hash repetido")
        if ev["ubicacion"]["precision_m"] < minimo:
            falla(f"{ruta.name}: precision_m ({ev['ubicacion']['precision_m']}) menor que la del módulo ({minimo})")
        if "caducidad_dias" in m and "valido_hasta" in ev:
            tope = fecha(ev["fecha_observacion"]) + timedelta(days=m["caducidad_dias"])
            if fecha(ev["valido_hasta"]) > tope:
                falla(f"{ruta.name}: valido_hasta supera fecha_observacion + {m['caducidad_dias']} días")
        for regla in m.get("reglas_coherencia", []):
            if "expresion" not in regla:
                continue
            try:
                cumple = jsonlogic(regla["expresion"], ev["datos"])
            except ValueError as e:
                falla(f"{ruta.name}: regla '{regla['id']}': {e}")
                continue
            if not cumple:
                msg = f"{ruta.name}: incumple la regla '{regla['id']}'"
                if regla.get("severidad") == "error":
                    falla(msg)
                else:
                    print(f"AVISO {msg}")
        med = m.get("medicion")
        mo = ev["metodo_obtencion"]
        if mo.get("origen") == "digital":
            if not m.get("captura", {}).get("admite_digital"):
                falla(f"{ruta.name}: el módulo {ev['esquema_ref']} no admite origen digital (captura.admite_digital)")
            if mo["metodo"] != "extraccion_ia":
                falla(f"{ruta.name}: un origen digital exige metodo 'extraccion_ia' (se lee del documento)")
            if not imagenes or not all(i.get("descartada") for i in imagenes):
                falla(f"{ruta.name}: un origen digital exige imagen descartada (solo su huella)")
        if mo["metodo"] == "medicion" and not med:
            falla(f"{ruta.name}: metodo 'medicion' en un módulo sin bloque 'medicion'")
        if med:
            if mo["metodo"] != "medicion":
                falla(f"{ruta.name}: el módulo {ev['esquema_ref']} es de medición pero metodo_obtencion es '{mo['metodo']}'")
            if med.get("requiere_calibracion") and not mo.get("calibracion_id"):
                falla(f"{ruta.name}: falta calibracion_id")
            campos = {mg["campo"]: mg for mg in med["magnitudes"]}
            for campo, mg in campos.items():
                valor = ev["datos"].get(campo)
                lo, hi = mg.get("rango_valido", [float("-inf"), float("inf")])
                if isinstance(valor, bool) or not isinstance(valor, (int, float)) or not lo <= valor <= hi:
                    falla(f"{ruta.name}: '{campo}' ausente o fuera de rango {mg.get('rango_valido')}")
                if campo not in mo.get("incertidumbre", {}):
                    falla(f"{ruta.name}: falta incertidumbre para '{campo}'")
            for campo in mo.get("incertidumbre", {}):
                if campo not in campos:
                    falla(f"{ruta.name}: incertidumbre de '{campo}', que el módulo no declara como magnitud")
        if not nucleo.firma_valida(ev, ev["autor"], ev["firma"]):
            falla(f"{ruta.name}: firma BIP-340 inválida (regenera con tools/firmar_ejemplos.py)")
        evidencias[id_registro(ev)] = (ev, m)

    if "--ids" in sys.argv:
        for ruta in sorted((RAIZ / "examples").glob("evidencia-*.json")):
            print(f"{ruta.name}: {id_registro(cargar(ruta))}")

    # Suscripciones de los ejemplos: ÚNICO emisor de listas en el que se confía. Las claves de
    # ejemplo son públicas y deterministas: nunca deben usarse como raíz de confianza real.
    suscritos = {nucleo.pub_ejemplo("raiz-confianza")}
    ahora_ref = datetime(2027, 1, 25, tzinfo=timezone.utc)

    # Reconocimientos: firma del emisor
    esquema_rec = cargar(RAIZ / "schemas/reconocimiento.schema.json")
    reconocimientos = []
    for ruta in sorted((RAIZ / "examples").glob("reconocimiento-*.json")):
        r = cargar(ruta)
        ok &= informe(str(ruta.relative_to(RAIZ)), errores(esquema_rec, r))
        if not nucleo.firma_valida(r, r["emisor"], r["firma"]):
            falla(f"{ruta.name}: firma BIP-340 inválida")
        reconocimientos.append(r)
    todas_las_listas = reconocimientos
    reconocimientos = confianza.listas_vigentes(todas_las_listas, suscritos, ahora_ref)
    if len(reconocimientos) != len(todas_las_listas):
        falla("reconocimiento: alguna lista de ejemplo no es vigente (emisor no suscrito, firma inválida o sustituida)")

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
        claves = [em["clave"] for em in r["emisores"]]
        if len(set(claves)) != len(claves):
            falla(f"{ruta.name}: un moderador aparece más de una vez en 'emisores'")
        valida, validas = confianza.retirada_valida(r, reconocimientos, ahora_ref)
        if not valida:
            falla(f"{ruta.name}: la retirada no cumple la política de referencia ({validas} firmas válidas de moderadores reconocidos y distintos para el motivo '{r['motivo']}')")
        if r["objetivo_sha256"] not in evidencias:
            falla(f"{ruta.name}: objetivo_sha256 no es el id de ninguna evidencia de examples/")
        elif "imagen_sha256" in r and r["imagen_sha256"] not in [i["hash_sha256"] for i in ([evidencias[r["objetivo_sha256"]][0]["imagen"]] if "imagen" in evidencias[r["objetivo_sha256"]][0] else []) + evidencias[r["objetivo_sha256"]][0].get("imagenes_adicionales", [])]:
            falla(f"{ruta.name}: imagen_sha256 no coincide con ninguna imagen de la evidencia objetivo")

    # Registros auxiliares: perfil, extracción, denuncia y revisión de privacidad
    def cargar_tipo(prefijo, esquema):
        esq = cargar(RAIZ / f"schemas/{esquema}.schema.json")
        lista = []
        for ruta in sorted((RAIZ / "examples").glob(f"{prefijo}-*.json")):
            r = cargar(ruta)
            ok_local = informe(str(ruta.relative_to(RAIZ)), errores(esq, r))
            nonlocal_ok.append(ok_local)
            lista.append((ruta, r))
        return lista

    nonlocal_ok = []
    campo_firmante = {"perfil": "clave", "extraccion": "extractor", "denuncia": "denunciante", "revision": "revisor", "fusion": "autor", "punto": "autor"}
    registros = {}
    for prefijo in campo_firmante:
        registros[prefijo] = cargar_tipo(prefijo, prefijo)
        for ruta, r in registros[prefijo]:
            if not nucleo.firma_valida(r, r[campo_firmante[prefijo]], r["firma"]):
                falla(f"{ruta.name}: firma BIP-340 inválida")
            ref = r.get("evidencia_sha256") or r.get("objetivo_sha256")
            if prefijo not in ("perfil", "fusion", "punto") and ref not in evidencias:
                falla(f"{ruta.name}: referencia a una evidencia que no está en examples/")
    ok &= all(nonlocal_ok)

    for ruta, x in registros["extraccion"]:
        m = modulos.get(x["esquema_ref"])
        ev = evidencias.get(x["evidencia_sha256"], (None, None))[0]
        if not m:
            falla(f"{ruta.name}: módulo {x['esquema_ref']} no encontrado")
        else:
            ok &= informe(f"{ruta.name}: datos frente a {x['esquema_ref']}", errores(m["esquema_datos"], x["datos"]))
        if ev and x["esquema_ref"] != ev["esquema_ref"]:
            falla(f"{ruta.name}: esquema_ref distinto del de la evidencia")

    # Fusión de lugares: los ejemplos unen las dos celdas del desperfecto solo con dos autores distintos
    import lugar
    lugares_ev = {lugar.lugar_de(e) for e, _ in evidencias.values()}
    fus = [r for _, r in registros["fusion"]]
    canon = lugar.fusionar(fus, 2)
    for _, r in registros["fusion"]:
        if r["lugares"] != sorted(r["lugares"]):
            falla("fusion: 'lugares' debe ir ordenado alfabéticamente")
        if not set(r["lugares"]) <= lugares_ev:
            falla("fusion: un lugar no corresponde a ninguna evidencia de examples/")
    if fus:
        a, b = fus[0]["lugares"]
        if canon(a) != canon(b):
            falla("fusion: con dos autores distintos los lugares deberían quedar unidos")
        elif lugar.fusionar(fus[:1], 2)(b) == lugar.fusionar(fus[:1], 2)(a):
            falla("fusion: un solo autor no debería bastar")
        else:
            print("OK    fusión de lugares: unidos con 2 autores, no con 1")

    revisiones = [r for _, r in registros["revision"]]
    esperado = {"otro": "publicable", "carta.restaurante": "bloqueada"}
    for ev, mod in evidencias.values():
        if ev["tipo"] in esperado:
            est = privacidad.estado_revision(ev, mod, revisiones, ahora_ref)
            if est != esperado[ev["tipo"]]:
                falla(f"revisión de privacidad de {ev['tipo']}: se esperaba {esperado[ev['tipo']]} y salió {est}")
            else:
                print(f"OK    revisión de privacidad de {ev['tipo']}: {est}")

    denuncias = {id_registro(r): r for _, r in registros["denuncia"]}
    for ruta in sorted((RAIZ / "examples").glob("retirada-*.json")):
        ret = cargar(ruta)
        for dsha in ret.get("denuncias_sha256", []):
            if dsha not in denuncias:
                falla(f"{ruta.name}: denuncias_sha256 apunta a una denuncia que no está en examples/")
            elif denuncias[dsha]["objetivo_sha256"] != ret["objetivo_sha256"]:
                falla(f"{ruta.name}: una denuncia citada se refiere a otra evidencia")

    # Confianza: el algoritmo de referencia debe producir una salida válida y coherente
    esquema_conf = cargar(RAIZ / "schemas/confianza.schema.json")
    verifs = [cargar(r) for r in sorted((RAIZ / "examples").glob("verificacion-*.json"))]
    ests = [cargar(r) for r in sorted((RAIZ / "examples").glob("estado-*.json"))]
    por_id = {k: v[0] for k, v in evidencias.items()}
    ahora = ahora_ref
    for ev_id, (ev, m) in evidencias.items():
        salida = confianza.calcular(ev, verifs, ests, por_id, reconocimientos, m, ahora)
        ok &= informe(f"confianza de {ev['esquema_ref']} ({ev_id[:8]})", errores(esquema_conf, salida))
        if salida["desglose"]["ignoradas"]:
            falla(f"confianza de {ev['esquema_ref']} ({ev_id[:8]}): {salida['desglose']['ignoradas']} verificaciones de examples/ ignoradas por el algoritmo (firma, autoverificación, fuente no reconocida, corroboración no válida...)")
        if ev["tipo"] == "urbano.desperfecto" and ev["autor"] == nucleo.pub_ejemplo("autor-desperfecto"):
            d = salida["desglose"]
            if d["corroboraciones_independientes"] != 1 or d["oficiales_confirman"] != 1 or salida["estado_vigente"] != "resuelto":
                falla(f"confianza del desperfecto de ejemplo inesperada: {salida}")
            if "--confianza" in sys.argv:
                print(json.dumps(salida, ensure_ascii=False, indent=2))

    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    try:
        main()
    except (ValueError, KeyError, TypeError, IndexError) as e:
        print(f"FALLA error al validar (dato mal formado): {type(e).__name__}: {e}")
        sys.exit(1)
