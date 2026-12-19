#!/usr/bin/env python3
"""Prueba de las teselas del mapa (tools/dev_servidor.py): caché, validación, límite por minuto y que la fuente no reciba nada del móvil.

    python3 tools/test_teselas.py
"""
import sys
import threading
import unittest
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import dev_servidor as ds  # noqa: E402

PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 100
VISTAS = []


class Fuente(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def do_GET(self):
        VISTAS.append((self.path, dict(self.headers)))
        if self.path.startswith("/malo"):
            cuerpo, tipo = b"<html>", "text/html"
        else:
            cuerpo, tipo = PNG, "image/png"
        self.send_response(200)
        self.send_header("Content-Type", tipo)
        self.send_header("Content-Length", str(len(cuerpo)))
        self.end_headers()
        self.wfile.write(cuerpo)


class Teselas(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.fuente = ThreadingHTTPServer(("127.0.0.1", 18990), Fuente)
        threading.Thread(target=cls.fuente.serve_forever, daemon=True).start()
        cls.app = ThreadingHTTPServer(("127.0.0.1", 18991), ds.Unico)
        threading.Thread(target=cls.app.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.fuente.shutdown()
        cls.app.shutdown()

    def setUp(self):
        ds.TESELAS.update(plantilla="http://127.0.0.1:18990/{z}/{x}/{y}.png", cache={}, peticiones=[], por_min=120)
        VISTAS.clear()

    def get(self, ruta):
        try:
            with urllib.request.urlopen("http://127.0.0.1:18991" + ruta, timeout=5) as r:
                return r.status, r.read(), dict(r.headers)
        except urllib.error.HTTPError as e:
            return e.code, b"", dict(e.headers)

    def test_1_sirve_y_cachea(self):
        e, cuerpo, cab = self.get("/tiles/3/4/2.png")
        self.assertEqual((e, cuerpo, cab["Content-Type"]), (200, PNG, "image/png"))
        self.assertEqual(self.get("/tiles/3/4/2.png")[1], PNG)
        self.assertEqual(len(VISTAS), 1, "la segunda va de caché")

    def test_2_la_fuente_no_ve_nada_del_movil(self):
        urllib.request.urlopen(urllib.request.Request("http://127.0.0.1:18991/tiles/5/10/10.png", headers={"Referer": "http://secreto", "Cookie": "a=b", "X-Forwarded-For": "1.2.3.4"}), timeout=5).read()
        _, cab = VISTAS[0]
        for k in ("Referer", "Cookie", "X-Forwarded-For"):
            self.assertNotIn(k, cab)
        self.assertTrue(cab["User-Agent"].startswith("moondo-nodo"))

    def test_3_validacion(self):
        for r in ("/tiles/20/0/0.png", "/tiles/2/4/0.png", "/tiles/2/0/9.png", "/tiles/a/b/c.png", "/tiles/3/1/1.jpg", "/tiles/../etc.png"):
            self.assertEqual(self.get(r)[0], 404, r)
        self.assertEqual(VISTAS, [])

    def test_4_fuente_que_no_da_png_y_desactivadas(self):
        ds.TESELAS["plantilla"] = "http://127.0.0.1:18990/malo/{z}/{x}/{y}.png"
        self.assertEqual(self.get("/tiles/1/0/0.png")[0], 404)
        ds.TESELAS["plantilla"] = None
        self.assertEqual(self.get("/tiles/1/1/1.png")[0], 404)

    def test_5_limite_por_minuto(self):
        ds.TESELAS["por_min"] = 3
        estados = [self.get(f"/tiles/4/{i}/0.png")[0] for i in range(5)]
        self.assertEqual(estados, [200, 200, 200, 503, 503])
        self.assertEqual(self.get("/tiles/4/0/0.png")[0], 200, "lo ya cacheado no cuenta")


if __name__ == "__main__":
    unittest.main(verbosity=2)
