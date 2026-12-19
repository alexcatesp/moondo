#!/usr/bin/env python3
"""Replicación por zona (issues #4 y #5): cuatro nodos reales en localhost.

    python3 tools/test_zonas.py     # ~40 s

A cubre todo (fijo); B solo `ezk`; C solo `u4p`; D dice cubrir `ezk` pero no replica (anuncio falso). Comprueba que cada
nodo parcial guarda solo lo de su zona (y lo que cuelga de ello), que los borrados llegan a todos, que el anuncio
declara zonas y tipo, y que la auditoría por muestreo descarta a D del recuento de réplicas.
"""
import asyncio
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.request
from pathlib import Path

AQUI = Path(__file__).resolve().parent
sys.path.insert(0, str(AQUI))
import lugar  # noqa: E402
import nodo  # noqa: E402
from test_nodos import evento, publicar, get, esperar  # noqa: E402

PUERTO = 18200
NODOS = {n: {"app": PUERTO + 10 * i, "relay": PUERTO + 10 * i + 1, "blossom": PUERTO + 10 * i + 2} for i, n in enumerate("ABCD")}
SK = bytes.fromhex("22" * 32)
SK2 = bytes.fromhex("23" * 32)


def url(n):
    return f"http://127.0.0.1:{NODOS[n]['app']}"


def tags_g(lat, lon):
    g = lugar.geohash(lat, lon, 8)
    return [["g", g[:i + 1]] for i in range(8)]


def ids_de(n):
    return {e["id"] for e in get(url(n) + "/nodo/sync?desde=0&limite=200")["eventos"]}


class Zonas(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.mkdtemp(prefix="moondo-zonas-")
        cls.procs = []
        extra = {"A": [], "B": ["--zona", "ezk", "--tipo", "movil"], "C": ["--zona", "u4p"], "D": ["--zona", "ezk", "--sin-sync"]}
        for n, p in NODOS.items():
            cmd = [sys.executable, str(AQUI / "nodo.py"), "--datos", os.path.join(cls.tmp, n), "--puerto-app", str(p["app"]), "--puerto-relay", str(p["relay"]),
                   "--puerto-blossom", str(p["blossom"]), "--intervalo", "1", "--permitir-red-local", "--url-publica", url(n), *extra[n]]
            if n != "A":
                cmd += ["--semilla", url("A")]
            cls.procs.append(subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL))
        for n in NODOS:
            assert esperar(lambda n=n: get(url(n) + "/nodo"), 20), f"el nodo {n} no arrancó"
        # eventos: 4 antiguos en ezk (para auditar), 1 en u4p, y una verificación de uno de ezk
        viejo = int(time.time()) - 1500
        cls.ezk = [evento(SK, 7771, tags_g(41.652 + i * 1e-5, -4.724), json.dumps({"n": i}), ahora=viejo + i) for i in range(4)]
        cls.u4p = evento(SK, 7771, tags_g(57.64911, 10.40744), "{}", ahora=viejo)
        cls.verif = evento(SK2, 7772, [["e", cls.ezk[0]["id"]]], "{}", ahora=viejo + 10)
        cls.verif_u4p = evento(SK2, 7772, [["e", cls.u4p["id"]]], "{}", ahora=viejo + 11)
        for ev in [*cls.ezk, cls.u4p, cls.verif, cls.verif_u4p]:
            r = asyncio.run(publicar(NODOS["A"]["relay"], ev))
            assert r[2], r

    @classmethod
    def tearDownClass(cls):
        for p in cls.procs:
            p.terminate()
        for p in cls.procs:
            try:
                p.wait(5)
            except subprocess.TimeoutExpired:
                p.kill()
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def test_1_anuncios_declaran_zonas_y_tipo(self):
        a, b, c = (get(url(n) + "/nodo") for n in "ABC")
        for x in (a, b, c):
            self.assertTrue(nodo.anuncio_valido(x))
        self.assertEqual((a["zonas"], a["tipo"]), ([], "fijo"))
        self.assertEqual((b["zonas"], b["tipo"]), (["ezk"], "movil"))
        self.assertEqual(c["zonas"], ["u4p"])
        self.assertFalse(nodo.anuncio_valido({**b, "zonas": ["u4p"]}), "cambiar la zona invalida la firma")

    def test_2_cada_nodo_parcial_guarda_solo_su_zona(self):
        esperados_b = {e["id"] for e in self.ezk} | {self.verif["id"]}
        self.assertTrue(esperar(lambda: esperados_b <= ids_de("B"), 30), "B no recibió lo de su zona")
        esperados_c = {self.u4p["id"], self.verif_u4p["id"]}
        self.assertTrue(esperar(lambda: esperados_c <= ids_de("C"), 30), "C no recibió lo de su zona")
        time.sleep(3)  # margen para que llegara algo indebido
        b, c = ids_de("B"), ids_de("C")
        self.assertFalse({self.u4p["id"], self.verif_u4p["id"]} & b, "B guardó algo de otra zona")
        self.assertFalse(({e["id"] for e in self.ezk} | {self.verif["id"]}) & c, "C guardó algo de otra zona")
        self.assertEqual(len(ids_de("A")), 7, "A (cubre todo) debe tenerlo todo")

    def test_3_un_borrado_llega_a_los_nodos_parciales(self):
        objetivo = self.ezk[3]
        borrado = evento(SK, 5, [["e", objetivo["id"]], ["k", "7771"]], "retirada")
        self.assertTrue(asyncio.run(publicar(NODOS["A"]["relay"], borrado))[2])
        for n in "AB":
            self.assertTrue(esperar(lambda n=n: objetivo["id"] not in ids_de(n), 30), f"{n} conserva lo borrado")

    def test_4_auditoria_descarta_el_anuncio_falso(self):
        # B y A auditan a D por muestreo: D dice cubrir ezk pero no tiene nada
        def d_suspendido():
            r = get(url("B") + "/nodo/replicas")
            return r if r["zonas"].get("ezk") == 2 else None  # B + A; D no cuenta
        r = esperar(d_suspendido, 40)
        self.assertIsNotNone(r, "D debería quedar fuera del recuento de réplicas de ezk")
        self.assertIn("ezk", r["faltan"], "con 2 réplicas y mínimo 3, ezk debe figurar como faltante")
        ra = get(url("A") + "/nodo/replicas")
        self.assertEqual(list(ra["zonas"]), ["*"])  # A cubre todo: solo cuentan los que cubren todo (nadie más)
        self.assertEqual(ra["zonas"]["*"], 1)

    def test_5_tiene_solo_responde_por_ids_conocidos(self):
        d = get(url("A") + f"/nodo/tiene?ids={self.u4p['id']},{'0' * 64},zzz")
        self.assertEqual(d["presentes"], [self.u4p["id"]])


class Puras(unittest.TestCase):
    def test_cubre_y_zonas(self):
        self.assertTrue(nodo.cubre([], "ezksuw80") and nodo.cubre(["ezk"], "ezksuw80") and nodo.cubre(["ezksuw80"], "ez"))
        self.assertFalse(nodo.cubre(["u4p"], "ezksuw80"))
        self.assertTrue(nodo.zonas_validas(["ezk", "u4"]) and not nodo.zonas_validas(["EZK"]) and not nodo.zonas_validas(["ezk", "ezk"]) and not nodo.zonas_validas(["a"]) and not nodo.zonas_validas("ezk"))

    def test_relevante(self):
        ev = {"kind": 7771, "tags": tags_g(41.652, -4.724), "id": "i1"}
        otro = {"kind": 7771, "tags": tags_g(57.649, 10.407), "id": "i2"}
        sin_g = {"kind": 7771, "tags": [], "id": "i3"}
        ver = {"kind": 7772, "tags": [["e", "i1"]], "id": "v1"}
        ver2 = {"kind": 7772, "tags": [["e", "i2"]], "id": "v2"}
        bor = {"kind": 5, "tags": [["e", "i2"]], "id": "b1"}
        ids = {"i1"}
        z = ["ezk"]
        self.assertTrue(nodo.relevante(ev, z, ids) and nodo.relevante(ver, z, ids) and nodo.relevante(bor, z, ids))
        self.assertFalse(nodo.relevante(otro, z, ids) or nodo.relevante(sin_g, z, ids) or nodo.relevante(ver2, z, ids))
        self.assertTrue(nodo.relevante(sin_g, [], ids), "un nodo que cubre todo recibe también lo antiguo sin etiqueta g")

    def test_caducada(self):
        viejo = {"kind": 7771, "content": json.dumps({"valido_hasta": "2020-01-01T00:00:00Z"})}
        vigente = {"kind": 7771, "content": json.dumps({"valido_hasta": "2999-01-01T00:00:00Z"})}
        self.assertTrue(nodo.caducada(viejo))
        self.assertFalse(nodo.caducada(vigente) or nodo.caducada({"kind": 7771, "content": "no es json"}) or nodo.caducada({"kind": 7771, "content": "{}"}))


if __name__ == "__main__":
    unittest.main(verbosity=1)
