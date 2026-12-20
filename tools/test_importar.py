"""Importador de puntos de interés (tools/importar_puntos.py): todo sin red, con respuestas simuladas."""
import io
import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import importar_puntos as ip  # noqa: E402


class Resp(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


class Importar(unittest.TestCase):
    def test_bbox(self):
        self.assertEqual(ip.parsear_bbox("41.64,-4.74,41.66,-4.71"), (41.64, -4.74, 41.66, -4.71))
        for mal in ("1,2,3", "a,b,c,d", "41.66,-4.74,41.64,-4.71", "40,-5,41,-4", "95,0,96,1"):
            with self.assertRaises(ValueError, msg=mal):
                ip.parsear_bbox(mal)

    def test_consulta_overpass_acotada(self):
        q = ip.consulta_overpass((41.64, -4.74, 41.66, -4.71))
        self.assertIn("(41.64,-4.74,41.66,-4.71)", q)
        self.assertIn("out center 5000", q)
        self.assertIn("[timeout:60]", q)

    def test_osm_una_peticion_sin_datos_del_usuario(self):
        visto = {}

        def falso(req, timeout):
            visto["ua"], visto["url"], visto["cab"] = req.get_header("User-agent"), req.full_url, dict(req.header_items())
            return Resp(json.dumps({"elements": [{"type": "node", "lat": 41.65, "lon": -4.72, "tags": {"name": "Bar Sol", "amenity": "bar"}}]}).encode())
        p = ip.desde_osm((41.64, -4.74, 41.66, -4.71), abrir=falso)
        self.assertEqual([x["nombre"] for x in p], ["Bar Sol"])
        self.assertTrue(visto["url"].startswith("https://overpass-api.de/"))
        self.assertTrue(visto["ua"].startswith("moondo-importador"))
        self.assertFalse({"Cookie", "Authorization", "Referer"} & set(visto["cab"]))

    def test_turismo_y_servicios_publicos_tambien_son_puntos(self):
        q = ip.consulta_overpass((41.64, -4.74, 41.66, -4.71))
        self.assertIn('"tourism"', q)
        self.assertIn("museum", q)
        datos = {"elements": [{"lat": 41.4, "lon": -4.58, "tags": {"name": "Museo Local", "tourism": "museum"}},
                              {"lat": 41.4, "lon": -4.58, "tags": {"name": "Ayuntamiento", "amenity": "townhall"}},
                              {"lat": 41.4, "lon": -4.58, "tags": {"name": "Aparcamiento", "amenity": "parking"}}]}
        p = ip.semilla_puntos.convertir(datos)
        self.assertEqual([x["nombre"] for x in p], ["Museo Local", "Ayuntamiento"])
        self.assertEqual(p[0]["tareas"], ["horario", "abierto", "contacto"])

    def test_overpass_con_remark_no_es_un_cero_silencioso(self):
        with self.assertRaises(ValueError):
            ip.desde_osm((41.64, -4.74, 41.66, -4.71), abrir=lambda r, timeout: Resp(json.dumps({"elements": [], "remark": "runtime error: Query timed out"}).encode()))

    def test_tamano_maximo(self):
        with self.assertRaises(ValueError):
            ip.descargar("https://x.example/", abrir=lambda r, timeout: Resp(b"x" * (ip.MAX_BYTES + 5)))

    def test_geojson_point_y_poligono(self):
        d = {"features": [
            {"geometry": {"type": "Point", "coordinates": [-4.72, 41.65]}, "properties": {"NOMBRE": "  Café  Luna "}},
            {"geometry": {"type": "Polygon", "coordinates": [[[-4.73, 41.66], [-4.71, 41.66], [-4.71, 41.64], [-4.73, 41.64], [-4.73, 41.66]]]}, "properties": {"name": "Mercado"}},
            {"geometry": {"type": "Point", "coordinates": [-4.72, 41.65]}, "properties": {"NOMBRE": "café luna"}},
            {"geometry": {"type": "Point", "coordinates": [999, 41.65]}, "properties": {"name": "Fuera"}},
            {"geometry": {"type": "Point", "coordinates": [-4.7, 41.6]}, "properties": {}},
            {"geometry": None, "properties": {"name": "Sin geometría"}}]}
        p = ip.desde_geojson(d, "NOMBRE", ("horario",))
        self.assertEqual([(x["nombre"], x["tareas"]) for x in p], [("Café Luna", ["horario"]), ("Mercado", ["horario"])])
        self.assertAlmostEqual(p[1]["lat"], 41.65)
        self.assertAlmostEqual(p[1]["lon"], -4.72)

    def test_csv_separadores_y_comas_decimales(self):
        p = ip.desde_csv("nombre;lat;lon\nBar Sol;41,65;-4,72\nSin pos;;\nMal;x;y\n", "nombre", "lat", "lon")
        self.assertEqual([(x["nombre"], x["lat"], x["lon"]) for x in p], [("Bar Sol", 41.65, -4.72)])
        p = ip.desde_csv("name,latitude,longitude\nA,41.1,-4.1\n", "name", "latitude", "longitude")
        self.assertEqual(len(p), 1)

    def test_tareas(self):
        self.assertEqual(ip.validar_tareas("carta, horario"), ["carta", "horario"])
        for mal in ("", "Carta", "a" * 30, "a,b,c,d,e,f,g"):
            with self.assertRaises(ValueError, msg=mal):
                ip.validar_tareas(mal)

    def test_encaja_con_la_lista_curada(self):
        import firmar_lista_puntos as flp
        import nucleo
        p = ip.desde_geojson({"features": [{"geometry": {"type": "Point", "coordinates": [-4.72, 41.65]}, "properties": {"name": "Bar Sol"}}]})
        l = flp.construir(p, "Prueba", "licencia del portal", nucleo.clave_ejemplo("curador-puntos"))
        self.assertEqual(len(l["puntos"]), 1)


if __name__ == "__main__":
    unittest.main()
