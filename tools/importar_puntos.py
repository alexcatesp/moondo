#!/usr/bin/env python3
"""Importa puntos de interés (negocios, comercios, restaurantes…) de fuentes abiertas para que la app tenga a quién pedir datos
sin depender de la iniciativa de nadie. Salida: la lista que cargan los nodos (`nodo.py --puntos`) o que firma un curador
(`tools/firmar_lista_puntos.py`).

Fuentes:
  osm      OpenStreetMap vía Overpass API, por caja geográfica.       Licencia ODbL: atribución «© colaboradores de OpenStreetMap».
  geojson  Un GeoJSON de un portal de datos abiertos (ayuntamientos, datos.gob.es…), de un archivo o una URL.
  csv      Un CSV con columnas de nombre, latitud y longitud.          La licencia la fija el portal de origen: compruébala y cítala.

Ejemplos:
  python tools/importar_puntos.py osm --bbox 41.64,-4.74,41.66,-4.71 -o puntos.json
  python tools/importar_puntos.py geojson comercios.geojson --nombre-campo NOMBRE --tareas horario,abierto,contacto -o puntos.json
  python tools/importar_puntos.py csv locales.csv --nombre-campo nombre --lat-campo lat --lon-campo lon -o puntos.json

Buen uso de las fuentes (por defecto): una sola petición por ejecución, caja de ≤0,2° de lado (~20 km), tiempo de espera y tamaño
máximos, y una cabecera `User-Agent` genérica: no se envía nada tuyo ni del proyecto. Para zonas grandes descarga un extracto
(p. ej. Geofabrik) y conviértelo con `tools/semilla_puntos.py`. Solo se guardan nombre, posición y qué se puede actualizar.
"""
import argparse
import csv
import io
import json
import re
import sys
import urllib.parse
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import semilla_puntos  # noqa: E402

OVERPASS = "https://overpass-api.de/api/interpreter"
AMENIDADES = semilla_puntos.COMIDA | semilla_puntos.OTROS
UA = "moondo-importador/0 (datos abiertos; lectura)"
MAX_BYTES = 30 * 1024 * 1024
MAX_LADO_GRADOS = 0.2
ATRIBUCION = {"osm": "© colaboradores de OpenStreetMap (ODbL)", "pbf": "© colaboradores de OpenStreetMap (ODbL)", "geojson": "Datos abiertos del portal de origen: cita su licencia", "csv": "Datos abiertos del portal de origen: cita su licencia"}


def parsear_bbox(texto, maximo=MAX_LADO_GRADOS):
    try:
        s, w, n, e = (float(x) for x in texto.split(","))
    except ValueError:
        raise ValueError("--bbox debe ser sur,oeste,norte,este (grados decimales)")
    if not (-90 <= s < n <= 90 and -180 <= w < e <= 180):
        raise ValueError("--bbox fuera de rango o con el orden cambiado (sur<norte, oeste<este)")
    if maximo is not None and (n - s > maximo or e - w > maximo):
        raise ValueError(f"--bbox demasiado grande (máx. {maximo}° de lado): usa un extracto de Geofabrik para zonas grandes")
    return s, w, n, e


def consulta_overpass(bbox, maximo=5000):
    s, w, n, e = bbox
    caja = f"({s},{w},{n},{e})"
    amenidades = "|".join(sorted(AMENIDADES))
    turismo = "|".join(sorted(semilla_puntos.TURISMO))
    return (f'[out:json][timeout:60];(nwr["amenity"~"^({amenidades})$"]["name"]{caja};'
            f'nwr["shop"]["name"]{caja};nwr["tourism"~"^({turismo})$"]["name"]{caja};);out center {maximo};')


def descargar(url, datos=None, abrir=urllib.request.urlopen, espera=90):
    """Una petición con límite de tamaño. `abrir` se puede sustituir en las pruebas (sin red)."""
    req = urllib.request.Request(url, data=datos, headers={"User-Agent": UA, "Accept": "application/json, text/csv, */*"})
    with abrir(req, timeout=espera) as r:
        cuerpo = r.read(MAX_BYTES + 1)
    if len(cuerpo) > MAX_BYTES:
        raise ValueError("la respuesta supera el tamaño máximo")
    return cuerpo


def desde_osm(bbox, abrir=urllib.request.urlopen, servidor=OVERPASS):
    cuerpo = descargar(servidor, urllib.parse.urlencode({"data": consulta_overpass(bbox)}).encode(), abrir)
    datos = json.loads(cuerpo)
    if not datos.get("elements") and datos.get("remark"):  # Overpass contesta 200 con un «remark» cuando se agota el tiempo o la memoria
        raise ValueError("Overpass no pudo completar la consulta: " + str(datos["remark"])[:200])
    brutos = len(datos.get("elements") or [])
    puntos = semilla_puntos.convertir(datos)
    # Diagnóstico: distingue «Overpass devolvió 0 elementos» (servidor o zona) de «devolvió elementos pero el filtro los descartó»
    print(f"Overpass devolvió {brutos} elemento(s); {len(puntos)} con nombre y tareas utilizables.", file=sys.stderr)
    return puntos


def desde_pbf(ruta, bbox):
    """Lee un extracto de OpenStreetMap (.osm.pbf, p. ej. de Geofabrik) y se queda con lo que cae dentro de la caja. Mismos datos y mismo
    filtro que `osm` (Overpass), sin depender de ese servidor. Necesita `pip install osmium`. Sin límite de tamaño de caja: es local."""
    try:
        import osmium
    except ImportError:
        raise ValueError("para leer .pbf instala osmium: pip install osmium")
    s, w, n, e = bbox
    elementos = []

    class Lector(osmium.SimpleHandler):
        def _admitir(self, t, lat, lon):
            if lat is None or not (s <= lat <= n and w <= lon <= e):
                return
            tags = {x.k: x.v for x in t}
            if tags.get("name") and (tags.get("shop") or tags.get("amenity") in AMENIDADES or tags.get("tourism") in semilla_puntos.TURISMO):
                elementos.append({"tags": tags, "lat": lat, "lon": lon})

        def node(self, o):
            if o.location.valid():
                self._admitir(o.tags, o.location.lat, o.location.lon)

        def area(self, o):  # edificios y recintos con tiendas/bares: se usa el centro de su caja
            try:
                b = list(o.outer_rings())[0]
                lats = [x.lat for x in b]
                lons = [x.lon for x in b]
                self._admitir(o.tags, sum(lats) / len(lats), sum(lons) / len(lons))
            except Exception:
                pass

    Lector().apply_file(str(ruta), locations=True)
    puntos = semilla_puntos.convertir({"elements": elementos})
    print(f"El extracto aportó {len(elementos)} elemento(s) en la caja; {len(puntos)} con nombre y tareas utilizables.", file=sys.stderr)
    return puntos


def _limpio(nombre):
    return " ".join(str(nombre or "").split())[:100]


def _valido(lat, lon):
    return isinstance(lat, (int, float)) and isinstance(lon, (int, float)) and -90 <= lat <= 90 and -180 <= lon <= 180


def desde_geojson(datos, campo_nombre="name", tareas=("horario", "abierto", "contacto")):
    """GeoJSON (FeatureCollection) → puntos. Admite Point y toma el centro de la caja de cualquier otra geometría."""
    campos = [campo_nombre, "name", "nombre", "NOMBRE", "title", "titulo"]
    salida, vistos = [], set()
    for f in datos.get("features", []):
        g, p = f.get("geometry") or {}, f.get("properties") or {}
        nombre = _limpio(next((p[c] for c in campos if p.get(c)), ""))
        if g.get("type") == "Point":
            lon, lat = (g.get("coordinates") or [None, None])[:2]
        else:
            pares = []
            def recoger(c):
                if isinstance(c, (list, tuple)) and len(c) >= 2 and all(isinstance(x, (int, float)) for x in c[:2]):
                    pares.append(c[:2])
                elif isinstance(c, (list, tuple)):
                    for x in c:
                        recoger(x)
            recoger(g.get("coordinates"))
            if not pares:
                continue
            lon, lat = (min(x[0] for x in pares) + max(x[0] for x in pares)) / 2, (min(x[1] for x in pares) + max(x[1] for x in pares)) / 2
        if not (nombre and _valido(lat, lon)):
            continue
        clave = (nombre.lower(), round(lat, 3), round(lon, 3))
        if clave not in vistos:
            vistos.add(clave)
            salida.append({"nombre": nombre, "lat": round(lat, 6), "lon": round(lon, 6), "tareas": list(tareas)})
    return salida


def desde_csv(texto, campo_nombre="nombre", campo_lat="lat", campo_lon="lon", tareas=("horario", "abierto", "contacto")):
    salida, vistos = [], set()
    muestra = texto[:2000]
    try:
        dialecto = csv.Sniffer().sniff(muestra, delimiters=",;\t")
    except csv.Error:
        dialecto = csv.excel
    for fila in csv.DictReader(io.StringIO(texto), dialect=dialecto):
        nombre = _limpio(fila.get(campo_nombre))
        try:
            lat, lon = float(str(fila.get(campo_lat, "")).replace(",", ".")), float(str(fila.get(campo_lon, "")).replace(",", "."))
        except ValueError:
            continue
        if not (nombre and _valido(lat, lon)):
            continue
        clave = (nombre.lower(), round(lat, 3), round(lon, 3))
        if clave not in vistos:
            vistos.add(clave)
            salida.append({"nombre": nombre, "lat": round(lat, 6), "lon": round(lon, 6), "tareas": list(tareas)})
    return salida


def cargar(origen):
    if re.match(r"^https?://", origen):
        return descargar(origen).decode("utf-8-sig", "replace")
    return Path(origen).read_text(encoding="utf-8-sig")


def validar_tareas(texto):
    t = [x.strip() for x in texto.split(",") if x.strip()]
    if not t or len(t) > 6 or not all(re.fullmatch(r"[a-z_]{1,24}", x) for x in t):
        raise ValueError("--tareas: de 1 a 6 identificadores en minúsculas separados por comas")
    return t


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="fuente", required=True)
    o = sub.add_parser("osm")
    o.add_argument("--bbox", required=True, help="sur,oeste,norte,este")
    o.add_argument("--servidor", default=OVERPASS, help="otra instancia de Overpass si la principal está saturada (p. ej. https://overpass.kumi.systems/api/interpreter)")
    b = sub.add_parser("pbf")
    b.add_argument("archivo", help="extracto .osm.pbf (p. ej. de https://download.geofabrik.de/europe/spain/)")
    b.add_argument("--bbox", required=True, help="sur,oeste,norte,este (sin límite de tamaño: se lee en local)")
    g = sub.add_parser("geojson")
    g.add_argument("origen", help="archivo o URL")
    c = sub.add_parser("csv")
    c.add_argument("origen", help="archivo o URL")
    c.add_argument("--lat-campo", default="lat")
    c.add_argument("--lon-campo", default="lon")
    for p in (g, c):
        p.add_argument("--nombre-campo", default="nombre")
        p.add_argument("--tareas", default="horario,abierto,contacto")
    for p in (o, b, g, c):
        p.add_argument("-o", "--salida", required=True)
    a = ap.parse_args()
    try:
        if a.fuente == "osm":
            puntos = desde_osm(parsear_bbox(a.bbox), servidor=a.servidor)
        elif a.fuente == "pbf":
            puntos = desde_pbf(a.archivo, parsear_bbox(a.bbox, maximo=None))
        elif a.fuente == "geojson":
            puntos = desde_geojson(json.loads(cargar(a.origen)), a.nombre_campo, validar_tareas(a.tareas))
        else:
            puntos = desde_csv(cargar(a.origen), a.nombre_campo, a.lat_campo, a.lon_campo, validar_tareas(a.tareas))
    except (ValueError, OSError) as e:
        sys.exit(f"Error: {e}")
    Path(a.salida).write_text(json.dumps(puntos, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"{len(puntos)} puntos en {a.salida}. ATRIBUCIÓN OBLIGATORIA al publicarlos: {ATRIBUCION[a.fuente]}", file=sys.stderr)


if __name__ == "__main__":
    main()
