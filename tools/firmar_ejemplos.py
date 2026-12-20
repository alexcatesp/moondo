#!/usr/bin/env python3
"""Regenera ids, referencias cruzadas y firmas BIP-340 de los ejemplos.

Las claves son deterministas y SOLO para ejemplos públicos (no son secretas).
Úsalo tras cambiar cualquier campo de un ejemplo: python3 tools/firmar_ejemplos.py
"""
import json
from pathlib import Path

import nucleo

RAIZ = Path(__file__).resolve().parent.parent
EJ = RAIZ / "examples"


def cargar(nombre):
    return json.loads((EJ / nombre).read_text(encoding="utf-8"))


def guardar(nombre, d):
    (EJ / nombre).write_text(json.dumps(d, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def firmar(nombre, rol, clave_campo, excluir="firma"):
    d = cargar(nombre)
    d[clave_campo] = nucleo.pub_ejemplo(rol)
    d["firma"] = nucleo.firmar_registro(d, nucleo.clave_ejemplo(rol), excluir)
    guardar(nombre, d)
    return d


def main():
    # Evidencias: cada una con su autor
    ev = {
        "carta": firmar("evidencia-carta.json", "autor-carta", "autor"),
        "desp": firmar("evidencia-desperfecto.json", "autor-desperfecto", "autor"),
        "desp2": firmar("evidencia-desperfecto-corroboracion.json", "autor-desperfecto-2", "autor"),
        "otro": firmar("evidencia-arbol-navidad.json", "autor-arbol", "autor"),
        "ruido": firmar("evidencia-ruido.json", "autor-ruido", "autor"),
        "incidencia": firmar("evidencia-incidencia.json", "autor-incidencia", "autor"),
    }
    ids = {k: nucleo.id_registro(v) for k, v in ev.items()}

    def con_referencia(nombre, campo, valor, rol, clave_campo):
        d = cargar(nombre)
        d[campo] = valor
        guardar(nombre, d)
        return firmar(nombre, rol, clave_campo)

    # Perfil, extracción, denuncia y revisiones de privacidad
    firmar("perfil-autor-desperfecto.json", "autor-desperfecto", "clave")
    con_referencia("extraccion-carta.json", "evidencia_sha256", ids["carta"], "nodo-extractor", "extractor")
    den = con_referencia("denuncia-ejemplo.json", "objetivo_sha256", ids["carta"], "denunciante", "denunciante")
    for i in range(1, 6):
        con_referencia(f"revision-arbol-{i}.json", "evidencia_sha256", ids["otro"], f"revisor-{i}", "revisor")
    con_referencia("revision-arbol-bloqueo.json", "evidencia_sha256", ids["carta"], "revisor-6", "revisor")

    # Fusión de lugares: las dos evidencias del desperfecto caen en celdas vecinas y la declaran las dos autoras
    import lugar
    par = sorted([lugar.lugar_de(ev["desp"]), lugar.lugar_de(ev["desp2"])])
    for i, rol in ((1, "autor-desperfecto"), (2, "autor-desperfecto-2")):
        d = {"version_nucleo": "0.2", "lugares": par, "fecha": f"2026-12-19T0{i}:00:00Z"}
        guardar(f"fusion-desperfecto-{i}.json", d)
        firmar(f"fusion-desperfecto-{i}.json", rol, "autor")

    # Punto de interés: dos autores distintos proponen el mismo sitio (a menos de 150 m) y la red lo acepta
    for i, (rol, lat, lon) in enumerate((("autor-carta", 41.65210, -4.72430), ("autor-ruido", 41.65216, -4.72426)), 1):
        guardar(f"punto-heladeria-{i}.json", {"version_nucleo": "0.2", "nombre": "Heladería Ejemplo", "lat": lat, "lon": lon,
                                              "tareas": ["carta", "ticket"] if i == 1 else ["carta", "horario"], "fecha": f"2026-12-19T1{i}:00:00Z"})
        firmar(f"punto-heladeria-{i}.json", rol, "autor")

    # Lista de reconocimiento (raíz de confianza de los ejemplos)
    rec = cargar("reconocimiento-ayuntamiento.json")
    rec["entradas"] = [
        {"clave": nucleo.pub_ejemplo("ayuntamiento"), "rol": "oficial", "entidad": "Ayuntamiento de ejemplo",
         "ambito": {"bbox": [41.6, -4.8, 41.7, -4.6], "descripcion": "Término municipal de ejemplo"},
         "modulos": ["urbano.desperfecto"], "desde": "2026-01-01T00:00:00Z",
         "referencia_externa": "https://ayuntamiento.example/claves"},
        {"clave": nucleo.pub_ejemplo("moderador-1"), "rol": "moderador", "entidad": "Moderación de ejemplo 1"},
        {"clave": nucleo.pub_ejemplo("moderador-2"), "rol": "moderador", "entidad": "Moderación de ejemplo 2"},
    ]
    guardar("reconocimiento-ayuntamiento.json", rec)
    firmar("reconocimiento-ayuntamiento.json", "raiz-confianza", "emisor")

    # Verificaciones
    v = cargar("verificacion-corroboracion.json")
    v.update({"evidencia_sha256": ids["desp"], "evidencia_corroborante_sha256": ids["desp2"]})
    guardar("verificacion-corroboracion.json", v)
    firmar("verificacion-corroboracion.json", "verificador", "verificador")

    o = cargar("verificacion-fuente-oficial.json")
    o["evidencia_sha256"] = ids["desp"]
    guardar("verificacion-fuente-oficial.json", o)
    firmar("verificacion-fuente-oficial.json", "ayuntamiento", "verificador")

    # Estado oficial
    e = cargar("estado-resuelto.json")
    e["evidencia_sha256"] = ids["desp"]
    guardar("estado-resuelto.json", e)
    firmar("estado-resuelto.json", "ayuntamiento", "emisor")

    # Retirada multifirma: cada moderador firma el registro sin 'emisores'
    r = cargar("retirada-ejemplo.json")
    r["objetivo_sha256"] = ids["carta"]
    r["denuncias_sha256"] = [nucleo.id_registro(den)]
    r["imagen_sha256"] = ev["carta"]["imagen"]["hash_sha256"]
    r["emisores"] = [{"clave": nucleo.pub_ejemplo(m), "firma": ""} for m in ("moderador-1", "moderador-2")]
    for emisor, m in zip(r["emisores"], ("moderador-1", "moderador-2")):
        emisor["firma"] = nucleo.firmar_registro(r, nucleo.clave_ejemplo(m), excluir="emisores")
    guardar("retirada-ejemplo.json", r)
    print("Ejemplos regenerados y firmados.")


if __name__ == "__main__":
    main()
