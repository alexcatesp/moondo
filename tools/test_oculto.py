#!/usr/bin/env python3
"""Prueba del relé cifrado (tools/oculto.py + /nodo/oculto y /nodo/retransmitir de tools/nodo.py).

    python3 tools/test_oculto.py     # ~15 s (necesita `pip install cryptography websockets`)

Dos nodos reales: R (relé) y D (destino). Comprueba que un evento y un trozo entregados a R llegan a D y NO quedan en R,
que el sobre solo lo abre su destinatario, que un sobre alterado se rechaza, que R no reenvía a sí mismo y que lo que
ve R no contiene el contenido (el cuerpo viaja cifrado y relleno).
"""
import base64
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.error
import urllib.request
from pathlib import Path

AQUI = Path(__file__).resolve().parent
sys.path.insert(0, str(AQUI))
import asyncio  # noqa: E402
import bip340  # noqa: E402
import dev_servidor as ds  # noqa: E402
import oculto  # noqa: E402
from test_nodos import esperar, evento, get  # noqa: E402

P = 18900
NODOS = {n: {"app": P + 10 * i, "relay": P + 10 * i + 1, "blossom": P + 10 * i + 2} for i, n in enumerate("RD")}


def url(n):
    return f"http://127.0.0.1:{NODOS[n]['app']}"


def post(u, datos, timeout=30):
    req = urllib.request.Request(u, data=datos, method="POST", headers={"Content-Type": "application/octet-stream"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, r.read()
    except urllib.error.HTTPError as e:
        return e.code, b""


def por_rele(destino, sobre):
    return post(f"{url('R')}/nodo/retransmitir?a={destino}", sobre)


async def eventos_de(puerto_relay):
    async with ds.websockets.connect(f"ws://127.0.0.1:{puerto_relay}") as ws:
        await ws.send(json.dumps(["REQ", "x", {"kinds": [7771]}]))
        out = []
        while True:
            d = json.loads(await ws.recv())
            if d[0] == "EOSE":
                return out
            out.append(d[2])


class Oculto(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.mkdtemp(prefix="moondo-oculto-")
        cls.procs = []
        for n, p in NODOS.items():
            cmd = [sys.executable, str(AQUI / "nodo.py"), "--datos", os.path.join(cls.tmp, n), "--puerto-app", str(p["app"]), "--puerto-relay", str(p["relay"]),
                   "--puerto-blossom", str(p["blossom"]), "--intervalo", "60", "--permitir-red-local", "--url-publica", url(n)]
            cls.procs.append(subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL))
        for n in NODOS:
            assert esperar(lambda n=n: get(url(n) + "/nodo"), 20), f"el nodo {n} no arrancó"
        cls.clave_d = get(url("D") + "/nodo")["clave"]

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

    def test_1_sobre_ida_y_vuelta(self):
        sk = os.urandom(32)
        pub = bip340.clave_publica(sk).hex()
        sobre, kr = oculto.cerrar(pub, {"t": "x", "n": 1}, b"hola")
        self.assertIn(len(sobre), {32 + 12 + 16 + 1024 + 0 * 1})  # relleno a 1 KiB
        cab, cuerpo, kr2 = oculto.abrir(sk, sobre)
        self.assertEqual((cab, cuerpo, kr2), ({"t": "x", "n": 1}, b"hola", kr))
        resp = oculto.cerrar_respuesta(kr, {"ok": True}, b"")
        self.assertEqual(oculto.abrir_respuesta(kr, resp)[0], {"ok": True})
        # tamaños fijos: dos cuerpos distintos de la misma banda dan sobres de igual longitud
        a, _ = oculto.cerrar(pub, {"t": "x"}, b"a" * 100)
        b, _ = oculto.cerrar(pub, {"t": "x"}, b"b" * 900)
        self.assertEqual(len(a), len(b))
        # otro nodo no lo abre y una alteración se rechaza
        with self.assertRaises(ValueError):
            oculto.abrir(os.urandom(32), sobre)
        mal = bytearray(sobre)
        mal[-1] ^= 1
        with self.assertRaises(ValueError):
            oculto.abrir(sk, bytes(mal))

    def test_2_evento_por_rele(self):
        sk = os.urandom(32)
        ev = evento(sk, 7771, [["t", "otro"]], content="registro de prueba")
        sobre, kr = oculto.cerrar(self.clave_d, {"t": "evento"}, json.dumps(ev).encode())
        estado, datos = por_rele(url("D"), sobre)
        self.assertEqual(estado, 200)
        cab, _ = oculto.abrir_respuesta(kr, datos)
        self.assertTrue(cab["ok"], cab)
        self.assertEqual([e["id"] for e in asyncio.run(eventos_de(NODOS["D"]["relay"]))], [ev["id"]])
        self.assertEqual(asyncio.run(eventos_de(NODOS["R"]["relay"])), [], "el relé no debe quedarse con nada")
        # el relé no puede leer la respuesta (no tiene la clave) y el contenido no viaja en claro
        self.assertNotIn(b"registro de prueba", sobre)
        self.assertNotIn(b"registro de prueba", datos)

    def test_3_evento_sin_pow_se_rechaza_en_destino(self):
        ev = evento(os.urandom(32), 7771, [["t", "otro"]], content="sin trabajo", pow_bits=0)
        sobre, kr = oculto.cerrar(self.clave_d, {"t": "evento"}, json.dumps(ev).encode())
        estado, datos = por_rele(url("D"), sobre)
        cab, _ = oculto.abrir_respuesta(kr, datos)
        self.assertFalse(cab["ok"])
        self.assertTrue(cab["mensaje"].startswith("pow"), cab)

    def test_4_trozo_por_rele(self):
        trozo = os.urandom(3000)
        h = hashlib.sha256(trozo).hexdigest()
        auth = evento(os.urandom(32), 24242, [["t", "upload"], ["x", h], ["expiration", str(int(time.time()) + 600)]], content="subir")
        cab = {"t": "blob", "auth": "Nostr " + base64.b64encode(json.dumps(auth).encode()).decode(), "mime": "application/octet-stream"}
        sobre, kr = oculto.cerrar(self.clave_d, cab, trozo)
        estado, datos = por_rele(url("D"), sobre)
        self.assertEqual(estado, 200)
        resp, _ = oculto.abrir_respuesta(kr, datos)
        self.assertEqual(resp["estado"], 200, resp)
        with urllib.request.urlopen(f"http://127.0.0.1:{NODOS['D']['blossom']}/{h}", timeout=5) as r:
            self.assertEqual(r.read(), trozo)
        with self.assertRaises(urllib.error.HTTPError):  # y R no lo guarda
            urllib.request.urlopen(f"http://127.0.0.1:{NODOS['R']['blossom']}/{h}", timeout=5)

    def test_5_senuelo_y_limites(self):
        sobre, kr = oculto.cerrar(self.clave_d, {"t": "senuelo"}, os.urandom(500))
        estado, datos = por_rele(url("D"), sobre)
        self.assertTrue(oculto.abrir_respuesta(kr, datos)[0]["ok"])
        # el relé no se reenvía a sí mismo ni a direcciones raras
        self.assertEqual(por_rele(url("R"), sobre)[0], 400)
        self.assertEqual(post(f"{url('R')}/nodo/retransmitir?a=ftp://x", sobre)[0], 400)
        # un sobre dirigido a otro nodo: el destino responde 400 y no cuenta nada
        otro, _ = oculto.cerrar(bip340.clave_publica(os.urandom(32)).hex(), {"t": "senuelo"})
        self.assertEqual(por_rele(url("D"), otro)[0], 400)
        # cuerpo absurdo
        self.assertEqual(post(url("D") + "/nodo/oculto", b"x" * 100)[0], 400)


if __name__ == "__main__":
    unittest.main(verbosity=2)
