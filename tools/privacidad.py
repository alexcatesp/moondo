#!/usr/bin/env python3
"""Agregación de revisiones de privacidad (algoritmo de referencia, ver docs/PRIVACIDAD.md)."""
from datetime import datetime, timedelta, timezone

import nucleo

APROBACIONES_RIESGO_MEDIO = 5
ORDEN = {"bajo": 0, "medio": 1, "alto": 2}
TOLERANCIA_RELOJ = timedelta(minutes=10)


def riesgo_efectivo(evidencia, modulo):
    """El riesgo que se aplica NUNCA es menor que el base del módulo, y cualquier PII
    detectada (caras, matrículas, texto personal) sube como mínimo a 'medio'. El
    autor puede declarar más riesgo, nunca menos."""
    r = evidencia["privacidad"]["riesgo"]
    candidatos = [r, modulo["perfil_privacidad"]["riesgo_base"]]
    pii = evidencia["privacidad"].get("pii_detectado", {})
    if pii.get("caras") or pii.get("matriculas") or pii.get("texto_personal"):
        candidatos.append("medio")
    return max(candidatos, key=ORDEN.get)


def estado_revision(evidencia, modulo, revisiones, ahora=None):
    """Devuelve 'publicable', 'pendiente', 'bloqueada' o 'requiere_moderador'.

    - Una revisión cuenta si su firma es válida, no es del autor y no está fechada en el futuro;
      cada revisor cuenta una vez (su revisión más reciente; con la misma fecha gana la no segura).
    - Cualquier 'no_seguro' o 'necesita_difuminado' bloquea.
    - Riesgo efectivo alto: siempre moderador. Bajo: publicable (con revisión por muestreo).
      Medio: hacen falta 5 revisores distintos con 'seguro'.
    Limitaciones conocidas (docs/PRIVACIDAD.md): sin reputación, 5 claves nuevas bastan y una sola
    clave desechable puede bloquear; la selección aleatoria e independiente de revisores es
    responsabilidad del nodo.
    """
    ahora = ahora or datetime.now(timezone.utc)
    ev_id = nucleo.id_registro(evidencia)
    riesgo = riesgo_efectivo(evidencia, modulo)
    ultima = {}
    for r in revisiones:
        if r["evidencia_sha256"] != ev_id or r["revisor"] == evidencia["autor"]:
            continue
        if not nucleo.firma_valida(r, r["revisor"], r["firma"]):
            continue
        f = nucleo.fecha(r["fecha"])
        if f > ahora + TOLERANCIA_RELOJ:
            continue
        clave = (f, r["veredicto"] != "seguro")
        if r["revisor"] not in ultima or clave > ultima[r["revisor"]][0]:
            ultima[r["revisor"]] = (clave, r)
    votos = [r["veredicto"] for _, r in ultima.values()]
    if any(v != "seguro" for v in votos):
        return "bloqueada"
    if riesgo == "alto":
        return "requiere_moderador"
    if riesgo == "bajo":
        return "publicable"
    return "publicable" if votos.count("seguro") >= APROBACIONES_RIESGO_MEDIO else "pendiente"
