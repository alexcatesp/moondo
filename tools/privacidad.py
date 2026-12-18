#!/usr/bin/env python3
"""Agregación de revisiones de privacidad (algoritmo de referencia, ver docs/PRIVACIDAD.md)."""
import nucleo

APROBACIONES_RIESGO_MEDIO = 5


def estado_revision(evidencia, revisiones):
    """Devuelve 'publicable', 'pendiente', 'bloqueada' o 'requiere_moderador'.

    - Una revisión cuenta si su firma es válida y el revisor no es el autor; cada revisor cuenta una vez
      (vale su revisión más reciente).
    - Cualquier 'no_seguro' o 'necesita_difuminado' bloquea.
    - Riesgo alto: siempre moderador. Riesgo bajo: publicable (con revisión por muestreo).
    - Riesgo medio: hacen falta 5 revisores distintos con 'seguro'.
    """
    ev_id = nucleo.id_registro(evidencia)
    riesgo = evidencia["privacidad"]["riesgo"]
    ultima = {}
    for r in revisiones:
        if r["evidencia_sha256"] != ev_id or r["revisor"] == evidencia["autor"]:
            continue
        if not nucleo.firma_valida(r, r["revisor"], r["firma"]):
            continue
        if r["revisor"] not in ultima or nucleo.fecha(r["fecha"]) > nucleo.fecha(ultima[r["revisor"]]["fecha"]):
            ultima[r["revisor"]] = r
    votos = [r["veredicto"] for r in ultima.values()]
    if any(v != "seguro" for v in votos):
        return "bloqueada"
    if riesgo == "alto":
        return "requiere_moderador"
    if riesgo == "bajo":
        return "publicable"
    return "publicable" if votos.count("seguro") >= APROBACIONES_RIESGO_MEDIO else "pendiente"
