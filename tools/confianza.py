#!/usr/bin/env python3
"""Algoritmo de REFERENCIA (no normativo) de confianza agregada. Ver docs/CONFIANZA.md.

Sin reputación de autores. Un consumidor puede usar otro algoritmo si declara su nombre
y versión en la salida (schemas/confianza.schema.json).
"""
import nucleo

NOMBRE, VERSION = "referencia", "1"

# Peso de cada método al confirmar o contradecir. 'revision_privacidad' no habla de veracidad.
PESOS = {
    "comprobacion_maquina": 0.2,
    "coherencia_geo_temporal": 0.2,
    "corroboracion_independiente": 0.5,
    "auditoria_humana": 0.4,
    "fuente_oficial": 0.9,
    "revision_privacidad": 0.0,
}


def clave_reconocida(clave, rol, evidencia, reconocimientos, ahora):
    """True si alguna lista suscrita reconoce 'clave' con ese rol para esa evidencia."""
    lat, lon = evidencia["ubicacion"]["lat"], evidencia["ubicacion"]["lon"]
    for lista in reconocimientos:
        for e in lista["entradas"]:
            if e["clave"] != clave or e["rol"] != rol:
                continue
            if "modulos" in e and evidencia["tipo"] not in e["modulos"]:
                continue
            if "desde" in e and nucleo.fecha(e["desde"]) > ahora:
                continue
            if "hasta" in e and nucleo.fecha(e["hasta"]) < ahora:
                continue
            bbox = e.get("ambito", {}).get("bbox")
            if bbox and not (bbox[0] <= lat <= bbox[2] and bbox[1] <= lon <= bbox[3]):
                continue
            return True
    return False


def _combinar(pesos):
    """Probabilidad de que al menos una señal sea cierta (ruido-O)."""
    resto = 1.0
    for p in pesos:
        resto *= 1 - p
    return 1 - resto


def calcular(evidencia, verificaciones, estados, evidencias_por_id, reconocimientos, modulo, ahora):
    ev_id = nucleo.id_registro(evidencia)
    mejor = {"confirma": {}, "contradice": {}}  # resultado -> verificador -> (peso, método)
    ignoradas = 0
    for v in verificaciones:
        if v["evidencia_sha256"] != ev_id:
            continue
        valida = nucleo.firma_valida(v, v["verificador"], v["firma"])
        valida &= v["verificador"] != evidencia["autor"]
        if valida and v["metodo"] == "fuente_oficial":
            valida = clave_reconocida(v["verificador"], "oficial", evidencia, reconocimientos, ahora)
        if valida and v["metodo"] == "corroboracion_independiente" and v["resultado"] == "confirma":
            otra = evidencias_por_id.get(v.get("evidencia_corroborante_sha256"))
            valida = bool(otra) and otra["autor"] != evidencia["autor"] and otra["autor"] != v["verificador"] \
                and nucleo.firma_valida(otra, otra["autor"], otra["firma"])
        if not valida:
            ignoradas += 1
            continue
        if v["resultado"] == "no_concluyente":
            continue
        peso = PESOS[v["metodo"]] * v.get("confianza", 1.0)
        previo = mejor[v["resultado"]].get(v["verificador"])
        if previo is None or peso > previo[0]:
            mejor[v["resultado"]][v["verificador"]] = (peso, v["metodo"])

    conf = mejor["confirma"].values()
    contra = mejor["contradice"].values()
    n = lambda lista, metodo: sum(1 for _, m in lista if m == metodo)
    desglose = {
        "corroboraciones_independientes": n(conf, "corroboracion_independiente"),
        "comprobaciones_automaticas_confirman": n(conf, "comprobacion_maquina") + n(conf, "coherencia_geo_temporal"),
        "auditorias_humanas_confirman": n(conf, "auditoria_humana"),
        "oficiales_confirman": n(conf, "fuente_oficial"),
        "oficiales_contradicen": n(contra, "fuente_oficial"),
        "contradicciones": len(mejor["contradice"]),
        "caducada": False,
        "cumple_minimo_modulo": False,
        "ignoradas": ignoradas,
    }
    limite = None
    if "valido_hasta" in evidencia:
        limite = nucleo.fecha(evidencia["valido_hasta"])
    elif "caducidad_dias" in modulo:
        from datetime import timedelta
        limite = nucleo.fecha(evidencia["fecha_observacion"]) + timedelta(days=modulo["caducidad_dias"])
    desglose["caducada"] = bool(limite and ahora > limite)
    minimo = modulo.get("verificacion", {}).get("corroboraciones_minimas", 2)
    desglose["cumple_minimo_modulo"] = desglose["corroboraciones_independientes"] >= minimo

    # Estado vigente: fecha más reciente; empate, oficial. Un 'oficial' no reconocido cuenta como ciudadano.
    vigente, fuente = None, None
    candidatos = []
    for e in estados:
        if e["evidencia_sha256"] != ev_id or not nucleo.firma_valida(e, e["emisor"], e["firma"]):
            continue
        f = e["fuente"]
        if f == "oficial" and not clave_reconocida(e["emisor"], "oficial", evidencia, reconocimientos, ahora):
            f = "ciudadana"
        candidatos.append((nucleo.fecha(e["fecha"]), f == "oficial", e["estado"], f))
    if candidatos:
        _, _, vigente, fuente = max(candidatos)

    a_favor = _combinar([p for p, _ in conf])
    en_contra = _combinar([p for p, _ in contra])
    return {
        "evidencia_sha256": ev_id,
        "algoritmo": {"nombre": NOMBRE, "version": VERSION},
        "desglose": desglose,
        "estado_vigente": vigente,
        "estado_vigente_fuente": fuente,
        "puntuacion": round(a_favor * (1 - en_contra), 4),
    }
