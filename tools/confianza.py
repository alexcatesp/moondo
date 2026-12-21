#!/usr/bin/env python3
"""Algoritmo de REFERENCIA (no normativo) de confianza agregada. Ver docs/CONFIANZA.md.

Sin reputación de autores. Un consumidor puede usar otro algoritmo si declara su nombre
y versión en la salida (schemas/confianza.schema.json).
"""
import math
from datetime import timedelta

import nucleo

NOMBRE, VERSION = "referencia", "4"
FACTOR_DIGITAL = 0.5  # una evidencia de origen digital (PDF o captura subidos) no se pudo comprobar por cámara en directo: pesa la mitad

# Peso de cada método al confirmar o contradecir.
PESOS = {
    "comprobacion_maquina": 0.2,
    "coherencia_geo_temporal": 0.2,
    "corroboracion_independiente": 0.5,
    "auditoria_humana": 0.4,
    "fuente_oficial": 0.9,
}
TOLERANCIA_RELOJ = timedelta(minutes=10)  # los registros fechados más allá de 'ahora' se ignoran


# ---------------------------------------------------------------- reconocimientos
def listas_vigentes(listas, suscritos, ahora=None):
    """Listas de reconocimiento que cuentan: firma válida, emisor suscrito y, de cada
    emisor, solo la más reciente (así se revoca una clave). 'suscritos' es el conjunto
    de claves de emisor que ESTE nodo o consumidor ha elegido; sin suscripción no hay
    reconocimiento. Si se da 'ahora', se ignoran las listas fechadas en el futuro. Con la
    misma fecha gana la de mayor 'id' (determinista)."""
    ultima = {}
    for l in listas:
        if l["emisor"] not in suscritos or not nucleo.firma_valida(l, l["emisor"], l["firma"]):
            continue
        f = nucleo.fecha(l["fecha"])
        if ahora is not None and f > ahora + TOLERANCIA_RELOJ:
            continue
        clave = (f, nucleo.id_registro(l))
        previa = ultima.get(l["emisor"])
        if previa is None or clave > previa[0]:
            ultima[l["emisor"]] = (clave, l)
    return [l for _, l in ultima.values()]


# ---------------------------------------------------------------- retiradas
# Política de REFERENCIA: firmas de moderadores reconocidos y distintos que hacen falta por
# motivo. La fija quien consume; el 'umbral' que escribe la propia retirada es solo informativo.
POLITICA_RETIRADA = {
    "datos_personales": 1,   # urgente: retirar primero, revisar después
    "solicitud_autor": 1,
    "contenido_ilegal": 2,
    "derechos_autor": 2,
    "error": 2,
    "otro": 2,
}


def retirada_valida(retirada, reconocimientos, ahora, politica=None):
    """(valida, firmas_validas). Cuenta moderadores distintos, reconocidos EN LA FECHA DE LA
    RETIRADA, con firma válida; una retirada fechada en el futuro no vale."""
    politica = politica or POLITICA_RETIRADA
    f = nucleo.fecha(retirada["fecha"])
    if f > ahora + TOLERANCIA_RELOJ:
        return False, 0
    vistas, validas = set(), 0
    for em in retirada["emisores"]:
        if em["clave"] in vistas:
            continue
        vistas.add(em["clave"])
        if moderador_reconocido(em["clave"], reconocimientos, f) \
                and nucleo.firma_valida(retirada, em["clave"], em["firma"], excluir="emisores"):
            validas += 1
    return validas >= politica.get(retirada["motivo"], 2), validas
    return list(ultima.values())


def _entrada_vale(e, evidencia, ahora):
    if evidencia is not None:
        if "modulos" in e and evidencia["tipo"] not in e["modulos"]:
            return False
        bbox = e.get("ambito", {}).get("bbox")
        if e["rol"] == "oficial":
            if not bbox or not (bbox[0] <= bbox[2] and bbox[1] <= bbox[3]):
                return False  # un oficial sin rectángulo válido no vale en ninguna parte
            lat, lon = evidencia["ubicacion"]["lat"], evidencia["ubicacion"]["lon"]
            if not (bbox[0] <= lat <= bbox[2] and bbox[1] <= lon <= bbox[3]):
                return False
    if "desde" in e and nucleo.fecha(e["desde"]) > ahora:
        return False
    if "hasta" in e and nucleo.fecha(e["hasta"]) < ahora:
        return False
    return True


def clave_reconocida(clave, rol, evidencia, reconocimientos, ahora):
    """True si alguna lista VIGENTE (ver listas_vigentes) reconoce 'clave' con ese rol,
    para esa evidencia (ámbito, módulo) y en ese instante."""
    return any(e["clave"] == clave and e["rol"] == rol and _entrada_vale(e, evidencia, ahora)
               for l in reconocimientos for e in l["entradas"])


def moderador_reconocido(clave, reconocimientos, ahora):
    return clave_reconocida(clave, "moderador", None, reconocimientos, ahora)


# ---------------------------------------------------------------- geografía
def distancia_m(a, b):
    r = 6371000.0
    f1, f2 = math.radians(a["lat"]), math.radians(b["lat"])
    df, dl = f2 - f1, math.radians(b["lon"] - a["lon"])
    h = math.sin(df / 2) ** 2 + math.cos(f1) * math.cos(f2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(h))


def _cercanas(a, b):
    """Dos evidencias pueden corroborarse si están a menos del doble de su precisión publicada."""
    margen = 2 * max(a["ubicacion"]["precision_m"], b["ubicacion"]["precision_m"])
    return distancia_m(a["ubicacion"], b["ubicacion"]) <= margen


def _combinar(pesos):
    """Probabilidad de que al menos una señal sea cierta (ruido-O)."""
    resto = 1.0
    for p in pesos:
        resto *= 1 - p
    return 1 - resto


# ---------------------------------------------------------------- estado vigente
def estado_vigente(evidencia, estados, modulo, reconocimientos, ahora):
    """(estado, fuente) o (None, None). Reglas:
    - firma válida, del 'id' de esta evidencia, y fecha no futura (tolerancia de reloj);
    - el estado debe estar en el vocabulario 'estados' del módulo;
    - 'oficial' solo si la clave está reconocida para esta evidencia; si no, cuenta como ciudadana;
    - gana la fecha más reciente; en empate, la oficial; si persiste, el 'id' mayor del registro.
    """
    ev_id = nucleo.id_registro(evidencia)
    vocab = set(modulo.get("estados", []))
    mejores = []
    for e in estados:
        if e["evidencia_sha256"] != ev_id or e["estado"] not in vocab:
            continue
        if not nucleo.firma_valida(e, e["emisor"], e["firma"]):
            continue
        f = nucleo.fecha(e["fecha"])
        if f > ahora + TOLERANCIA_RELOJ:
            continue
        fuente = e["fuente"]
        # La vigencia de la clave se mide en la fecha del estado (acotada arriba por 'ahora').
        if fuente == "oficial" and not clave_reconocida(e["emisor"], "oficial", evidencia, reconocimientos, f):
            fuente = "ciudadana"
        mejores.append((f, fuente == "oficial", nucleo.id_registro(e), e["estado"], fuente))
    if not mejores:
        return None, None
    _, _, _, estado, fuente = max(mejores)
    return estado, fuente


# ---------------------------------------------------------------- confianza
def _digital(ev):
    return ev.get("metodo_obtencion", {}).get("origen") == "digital"


def calcular(evidencia, verificaciones, estados, evidencias_por_id, reconocimientos, modulo, ahora):
    """'reconocimientos' son listas YA filtradas con listas_vigentes()."""
    ev_id = nucleo.id_registro(evidencia)
    ignoradas = 0
    ultima = {}  # verificador -> verificación aceptada más reciente
    for v in verificaciones:
        if v["evidencia_sha256"] != ev_id:
            continue
        valida = nucleo.firma_valida(v, v["verificador"], v["firma"])
        valida = valida and v["verificador"] != evidencia["autor"]
        valida = valida and nucleo.fecha(v["fecha"]) <= ahora + TOLERANCIA_RELOJ
        if valida and v["metodo"] == "fuente_oficial":
            valida = clave_reconocida(v["verificador"], "oficial", evidencia, reconocimientos, nucleo.fecha(v["fecha"]))
        if valida and v["metodo"] == "corroboracion_independiente":
            otra = evidencias_por_id.get(v.get("evidencia_corroborante_sha256"))
            valida = bool(otra) and otra["tipo"] == evidencia["tipo"] and not _digital(otra) \
                and otra["autor"] != evidencia["autor"] and otra["autor"] != v["verificador"] \
                and nucleo.firma_valida(otra, otra["autor"], otra["firma"]) and _cercanas(evidencia, otra)
        if not valida:
            ignoradas += 1
            continue
        previa = ultima.get(v["verificador"])
        rango = {"contradice": 2, "confirma": 1, "no_concluyente": 0}[v["resultado"]]
        clave = (nucleo.fecha(v["fecha"]), rango, PESOS[v["metodo"]], nucleo.id_registro(v))  # empate determinista
        if previa is None or clave > previa[0]:
            ultima[v["verificador"]] = (clave, v)

    mejor = {"confirma": [], "contradice": []}
    autores_corroborantes = set()
    for _, v in ultima.values():
        if v["resultado"] == "no_concluyente":
            continue
        peso = PESOS[v["metodo"]] * v.get("confianza", 1.0)
        if peso <= 0:
            ignoradas += 1
            continue
        if v["metodo"] == "corroboracion_independiente" and v["resultado"] == "confirma":
            autor_c = evidencias_por_id[v["evidencia_corroborante_sha256"]]["autor"]
            if autor_c in autores_corroborantes:
                ignoradas += 1  # el mismo autor corroborante no cuenta dos veces
                continue
            autores_corroborantes.add(autor_c)
        mejor[v["resultado"]].append((peso, v["metodo"], v["verificador"]))

    conf, contra = mejor["confirma"], mejor["contradice"]
    n = lambda lista, metodo: sum(1 for _, m, _ in lista if m == metodo)
    desglose = {
        "corroboraciones_independientes": n(conf, "corroboracion_independiente"),
        "comprobaciones_automaticas_confirman": n(conf, "comprobacion_maquina") + n(conf, "coherencia_geo_temporal"),
        "auditorias_humanas_confirman": n(conf, "auditoria_humana"),
        "oficiales_confirman": n(conf, "fuente_oficial"),
        "oficiales_contradicen": n(contra, "fuente_oficial"),
        "contradicciones": len({vf for _, _, vf in contra}),
        "caducada": False,
        "cumple_minimo_modulo": False,
        "ignoradas": ignoradas,
        "origen_digital": _digital(evidencia),
    }
    limite = None
    if "valido_hasta" in evidencia:
        limite = nucleo.fecha(evidencia["valido_hasta"])
    elif "caducidad_dias" in modulo:
        limite = nucleo.fecha(evidencia["fecha_observacion"]) + timedelta(days=modulo["caducidad_dias"])
    desglose["caducada"] = bool(limite and ahora > limite)
    minimo = modulo.get("verificacion", {}).get("corroboraciones_minimas", 2)
    desglose["cumple_minimo_modulo"] = desglose["corroboraciones_independientes"] >= minimo

    vigente, fuente = estado_vigente(evidencia, estados, modulo, reconocimientos, ahora)
    return {
        "evidencia_sha256": ev_id,
        "algoritmo": {"nombre": NOMBRE, "version": VERSION},
        "desglose": desglose,
        "estado_vigente": vigente,
        "estado_vigente_fuente": fuente,
        "puntuacion": round(_combinar([p for p, _, _ in conf]) * (1 - _combinar([p for p, _, _ in contra])) * (FACTOR_DIGITAL if desglose["origen_digital"] else 1), 4),
    }
