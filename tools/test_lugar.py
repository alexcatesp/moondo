"""Pruebas de tools/lugar.py con los vectores compartidos con app/js/lugar.js: python tools/test_lugar.py"""
import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import lugar  # noqa: E402

V = json.loads((Path(__file__).parent / "lugar_vectores.json").read_text(encoding="utf-8"))


class Vectores(unittest.TestCase):
    def test_normalizar(self):
        for n, esperado in V["normalizar"]:
            self.assertEqual(lugar.normalizar_nombre(n), esperado, n)

    def test_ids(self):
        for x in V["ids"]:
            self.assertEqual(lugar.id_lugar(x["lat"], x["lon"], x["nombre"]), x["id"])

    def test_vecinas(self):
        for g, celdas in V["vecinas"]:
            self.assertEqual(lugar.celdas_de_lugar(g + ":"), celdas, g)

    def test_fusiones(self):
        for c in V["fusiones"]:
            canon = lugar.fusionar(c["fusiones"], c["umbral"])
            for k, v in c["esperado"].items():
                self.assertEqual(canon(k), v)

    def test_lugar_de(self):
        self.assertEqual(lugar.lugar_de({"ubicacion": {"lat": 41.652, "lon": -4.724, "nombre": "Bar Sol"}}), "ezksuw80:bar sol")
        self.assertIsNone(lugar.lugar_de({}))
        self.assertTrue(lugar.es_id_lugar("ezksuw80:bar sol"))
        self.assertFalse(lugar.es_id_lugar("ezksuw8:bar"))

    def test_testigos(self):
        def ev(autor, nombre="Bar Sol"):
            return {"autor": autor, "ubicacion": {"lat": 41.652, "lon": -4.724, "nombre": nombre}}
        # tres fotos con la misma clave de sesión = 1 testigo; otra persona = 2
        t = lugar.testigos_por_lugar([ev("a"), ev("a"), ev("a"), ev("b"), {"autor": "z"}])
        self.assertEqual(t, {lugar.id_lugar(41.652, -4.724, "Bar Sol"): 2})


if __name__ == "__main__":
    unittest.main(verbosity=1)
