#!/usr/bin/env python3
"""Convierte una respuesta de Overpass (OpenStreetMap, `out center;`) en la lista de puntos de interés de un nodo (`--puntos`).

    python tools/semilla_puntos.py overpass.json -o puntos.json

La respuesta la descargas tú de donde quieras (p. ej. https://overpass-turbo.eu); esta herramienta no hace peticiones de red.
Los datos de OpenStreetMap son ODbL: quien publique la lista debe atribuirla («© colaboradores de OpenStreetMap»).
Solo se guardan nombre, posición y qué se puede actualizar; ninguna etiqueta más (teléfonos, webs, etc. se descartan).
"""
import argparse
import json
import sys

COMIDA = {"restaurant", "bar", "cafe", "fast_food", "pub", "ice_cream"}
OTROS = {"pharmacy", "bank", "post_office", "library", "townhall", "theatre", "cinema", "community_centre", "marketplace"}
TURISMO = {"museum", "gallery", "attraction", "information", "viewpoint", "hotel", "guest_house", "hostel", "apartment", "camp_site", "artwork"}
SUPER = {"supermarket", "convenience", "greengrocer", "butcher", "bakery"}


def tareas_de(tags):
    a, s, t = tags.get("amenity"), tags.get("shop"), tags.get("tourism")
    if a in COMIDA:
        return ["carta", "ticket", "horario", "abierto", "contacto"]
    if s in SUPER:
        return ["precio", "oferta", "horario", "abierto", "contacto"]
    if s or a in OTROS or t in TURISMO:
        return ["horario", "abierto", "contacto"]
    return []


def convertir(datos, maximo=5000):
    salida, vistos = [], set()
    for e in datos.get("elements", []):
        t = e.get("tags") or {}
        lat, lon = e.get("lat", (e.get("center") or {}).get("lat")), e.get("lon", (e.get("center") or {}).get("lon"))
        nombre = " ".join(str(t.get("name", "")).split())[:100]
        tareas = tareas_de(t)
        if not (nombre and tareas and isinstance(lat, (int, float)) and isinstance(lon, (int, float)) and -90 <= lat <= 90 and -180 <= lon <= 180):
            continue
        clave = (nombre.lower(), round(lat, 3), round(lon, 3))
        if clave in vistos:
            continue
        vistos.add(clave)
        salida.append({"nombre": nombre, "lat": round(lat, 6), "lon": round(lon, 6), "tareas": tareas})
        if len(salida) >= maximo:
            break
    return salida


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("overpass", help="JSON de Overpass (out center)")
    ap.add_argument("-o", "--salida", default="-", help="archivo de salida (por defecto, la salida estándar)")
    a = ap.parse_args()
    with open(a.overpass, encoding="utf-8") as f:
        lista = convertir(json.load(f))
    texto = json.dumps(lista, ensure_ascii=False, indent=2) + "\n"
    if a.salida == "-":
        sys.stdout.write(texto)
    else:
        with open(a.salida, "w", encoding="utf-8") as f:
            f.write(texto)
        print(f"{len(lista)} puntos escritos en {a.salida}", file=sys.stderr)


if __name__ == "__main__":
    main()
