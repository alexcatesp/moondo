#!/usr/bin/env python3
"""Replicación de listas curadas de puntos entre nodos (docs/TRABAJOS.md).

    python3 tools/test_listas.py     # ~15 s

Unidad: `ds.admitir_lista` solo adopta listas de curadores suscritos, con firma válida, no fechadas en el futuro y más recientes
que la que ya se tenía. Integración (3 nodos reales): A tiene la lista; B (suscrito) la copia de A; C (sin suscripción) no.
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path

AQUI = Path(__file__).resolve().parent
sys.path.insert(0, str(AQUI))
import dev_servidor as ds  # noqa: E402
import firmar_lista_puntos as flp  # noqa: E402
import nucleo  # noqa: E402
from test_nodos import get, esperar  # noqa: E402

SK = nucleo.clave_ejemplo("curador-puntos")
P = [{"nombre": "Bar Sol", "lat": 41.6521, "lon": -4.7243, "tareas": ["carta"]}]


def lista(puntos=P, fecha=None, sk=SK):
    l = flp.construir(puntos, "Prueba", "© OSM (ODbL)", sk)
    if fecha:
        l["fecha"] = fecha
        l.pop("firma")
        l["firma"] = nucleo.firmar_registro(l, sk)
    return l


class Unidad(unittest.TestCase):
    def setUp(self):
        self.antes = (dict(ds.LISTAS), ds.PUNTOS["curada"])
        ds.LISTAS.clear()
        ds.PUNTOS["curada"] = []

    def tearDown(self):
        ds.LISTAS.clear()
        ds.LISTAS.update(self.antes[0])
        ds.PUNTOS["curada"] = self.antes[1]

    def test_adopta_la_suscrita_y_firmada(self):
        l = lista()
        self.assertEqual(ds.admitir_lista(l, [l["curador"]]), 1)
        self.assertEqual([p["nombre"] for p in ds.PUNTOS["curada"]], ["Bar Sol"])
        with self.assertRaises(ValueError):
            ds.admitir_lista(l, ["ab" * 32])
        l2 = json.loads(json.dumps(l))
        l2["puntos"][0]["nombre"] = "Otro"
        with self.assertRaises(ValueError):
            ds.admitir_lista(l2, [l["curador"]])

    def test_solo_una_mas_reciente_sustituye(self):
        l = lista(fecha="2026-12-01T00:00:00Z")
        ds.admitir_lista(l, [l["curador"]])
        self.assertIsNone(ds.admitir_lista(l, [l["curador"]]), "la misma no se readopta")
        vieja = lista([{"nombre": "Vieja", "lat": 41.0, "lon": -4.0, "tareas": ["carta"]}], fecha="2026-11-01T00:00:00Z")
        self.assertIsNone(ds.admitir_lista(vieja, [l["curador"]]))
        nueva = lista([{"nombre": "Nueva", "lat": 41.1, "lon": -4.1, "tareas": ["carta"]}], fecha="2026-12-10T00:00:00Z")
        self.assertEqual(ds.admitir_lista(nueva, [l["curador"]]), 1)
        self.assertEqual([p["nombre"] for p in ds.PUNTOS["curada"]], ["Nueva"])

    def test_futuro_y_dos_curadores(self):
        with self.assertRaises(ValueError):
            ds.admitir_lista(lista(fecha="2999-01-01T00:00:00Z"), [lista()["curador"]])
        otra_sk = nucleo.clave_ejemplo("curador-dos")
        a, b = lista(), lista([{"nombre": "Casa", "lat": 41.2, "lon": -4.2, "tareas": ["horario"]}], sk=otra_sk)
        ds.admitir_lista(a, [a["curador"], b["curador"]])
        ds.admitir_lista(b, [a["curador"], b["curador"]])
        self.assertEqual(sorted(p["nombre"] for p in ds.PUNTOS["curada"]), ["Bar Sol", "Casa"])


PUERTO = 18300
NODOS = {n: {"app": PUERTO + 10 * i, "relay": PUERTO + 10 * i + 1, "blossom": PUERTO + 10 * i + 2} for i, n in enumerate("ABC")}


def url(n):
    return f"http://127.0.0.1:{NODOS[n]['app']}"


class Red(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.mkdtemp(prefix="moondo-listas-")
        cls.l = lista()
        f = Path(cls.tmp) / "lista.json"
        f.write_text(json.dumps(cls.l), encoding="utf-8")
        extra = {"A": ["--lista-puntos", str(f), "--curadores", cls.l["curador"]], "B": ["--curadores", cls.l["curador"]], "C": []}
        cls.procs = []
        for n, p in NODOS.items():
            cmd = [sys.executable, str(AQUI / "nodo.py"), "--datos", os.path.join(cls.tmp, n), "--puerto-app", str(p["app"]), "--puerto-relay", str(p["relay"]),
                   "--puerto-blossom", str(p["blossom"]), "--intervalo", "1", "--permitir-red-local", "--url-publica", url(n), "--pow", "0", *extra[n]]
            if n != "A":
                cmd += ["--semilla", url("A")]
            cls.procs.append(subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL))
        for n in NODOS:
            assert esperar(lambda n=n: get(url(n) + "/nodo"), 20), f"el nodo {n} no arrancó"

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

    def nombres(self, n):
        return [p["nombre"] for p in get(url(n) + "/puntos?g=ezksu")["puntos"]]

    def test_el_suscrito_copia_la_lista_y_el_otro_no(self):
        self.assertEqual(self.nombres("A"), ["Bar Sol"])
        self.assertTrue(esperar(lambda: self.nombres("B") == ["Bar Sol"], 30), "B (suscrito) no copió la lista")
        time.sleep(2)
        self.assertEqual(self.nombres("C"), [], "C no está suscrito: no la adopta")
        self.assertEqual(get(url("C") + "/nodo/listas")["listas"], [])
        self.assertEqual(len(get(url("B") + "/nodo/listas")["listas"]), 1, "B la puede reenviar a otros")


if __name__ == "__main__":
    unittest.main()
