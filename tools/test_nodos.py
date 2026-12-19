#!/usr/bin/env python3
"""Prueba de la red de nodos: tres procesos reales (A, B y C) en localhost.

    python3 tools/test_nodos.py     # ~30 s

Comprueba: directorio por gossip (C llega a conocer a A y B sin que nadie se lo diga), anuncios firmados,
replicación de eventos e imágenes entre nodos, la carga que cada nodo declara y que un anuncio manipulado
o una imagen con hash falso se rechazan.
"""
import asyncio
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
import bip340  # noqa: E402
import dev_servidor as ds  # noqa: E402
import nodo  # noqa: E402
import nucleo  # noqa: E402

PUERTO = 18080
MOD_SK = bytes.fromhex('33' * 32)
MOD_PUB = bip340.clave_publica(MOD_SK).hex()
NODOS = {n: {"app": PUERTO + 10 * i, "relay": PUERTO + 10 * i + 1, "blossom": PUERTO + 10 * i + 2} for i, n in enumerate("ABC")}


def url(n):
    return f"http://127.0.0.1:{NODOS[n]['app']}"


def get(u, timeout=5):
    with urllib.request.urlopen(u, timeout=timeout) as r:
        return json.loads(r.read())


def esperar(cond, segundos=25, paso=0.5):
    fin = time.time() + segundos
    while time.time() < fin:
        try:
            v = cond()
            if v:
                return v
        except Exception:
            pass
        time.sleep(paso)
    return None


POW = 12  # dificultad por defecto de nodo.py


def evento(sk, kind, tags, content="", ahora=None, pow_bits=POW):
    ev = {"pubkey": bip340.clave_publica(sk).hex(), "created_at": ahora or int(time.time()), "kind": kind, "tags": tags, "content": content}
    if pow_bits:  # NIP-13: el nonce va en las etiquetas
        n = 0
        while True:
            ev["tags"] = [*tags, ["nonce", str(n), str(pow_bits)]]
            ev["id"] = ds.id_evento(ev)
            if ds.ceros_bits(ev["id"]) >= pow_bits:
                break
            n += 1
    ev["id"] = ds.id_evento(ev)
    ev["sig"] = bip340.firmar(bytes.fromhex(ev["id"]), sk).hex()
    return ev


async def publicar(puerto_relay, ev):
    async with ds.websockets.connect(f"ws://127.0.0.1:{puerto_relay}") as ws:
        await ws.send(json.dumps(["EVENT", ev]))
        return json.loads(await ws.recv())


class Red(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.mkdtemp(prefix="moondo-nodos-")
        cls.procs = []
        for n, p in NODOS.items():
            cmd = [sys.executable, str(AQUI / "nodo.py"), "--datos", os.path.join(cls.tmp, n), "--puerto-app", str(p["app"]), "--puerto-relay", str(p["relay"]),
                   "--puerto-blossom", str(p["blossom"]), "--intervalo", "1", "--permitir-red-local", "--url-publica", url(n), "--moderador", MOD_PUB]
            if n != "A":
                cmd += ["--semilla", url("A")] if n == "B" else ["--semilla", url("B")]  # C solo conoce a B: A le llegará por gossip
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

    def test_1_anuncio_firmado_y_manipulado(self):
        a = get(url("A") + "/nodo")
        self.assertTrue(nodo.anuncio_valido(a))
        self.assertEqual(a["url"], url("A"))
        mala = {**a, "carga": {**a["carga"], "puntuacion": a["carga"]["puntuacion"] + 5}}
        self.assertFalse(nodo.anuncio_valido(mala), "cambiar la carga debe invalidar la firma")
        self.assertFalse(nodo.anuncio_valido({**a, "caduca": int(time.time()) - 1}), "un anuncio caducado no vale")
        self.assertFalse(nodo.anuncio_valido({**a, "extra": 1}), "campos desconocidos no valen")

    def test_2_gossip_descubre_a_todos(self):
        claves = {get(url(n) + "/nodo")["clave"] for n in "ABC"}
        self.assertEqual(len(claves), 3)
        for n in "ABC":
            ok = esperar(lambda n=n: {a["clave"] for a in get(url(n) + "/nodo/directorio")["nodos"]} == claves, 30)
            self.assertTrue(ok, f"el nodo {n} no llegó a ver a los tres")

    def test_3_replicacion_de_eventos_e_imagenes(self):
        sk = bytes.fromhex("11" * 32)
        cuerpo = b"RIFF" + os.urandom(64) + b"WEBP"
        h = hashlib.sha256(cuerpo).hexdigest()
        auth = evento(sk, 24242, [["t", "upload"], ["x", h], ["expiration", str(int(time.time()) + 600)]])
        req = urllib.request.Request(f"http://127.0.0.1:{NODOS['A']['blossom']}/upload", data=cuerpo, method="PUT",
                                     headers={"Authorization": "Nostr " + base64.b64encode(json.dumps(auth).encode()).decode(), "Content-Type": "image/webp"})
        self.assertEqual(urllib.request.urlopen(req).status, 200)
        ev = evento(sk, 7771, [["x", h], ["t", "prueba"]], "{}")
        r = asyncio.run(publicar(NODOS["A"]["relay"], ev))
        self.assertTrue(r[2], r)
        for n in "BC":
            self.assertTrue(esperar(lambda n=n: any(e["id"] == ev["id"] for e in get(url(n) + "/nodo/sync?desde=0&limite=200")["eventos"]), 30), f"el evento no llegó a {n}")
            self.assertTrue(esperar(lambda n=n: urllib.request.urlopen(f"{url(n)}/blossom/{h}").read() == cuerpo, 30), f"la imagen no llegó a {n}")

    def test_4_imagen_con_hash_falso_se_rechaza(self):
        from http.server import BaseHTTPRequestHandler, HTTPServer
        import threading

        class Falso(BaseHTTPRequestHandler):  # un vecino que sirve otros bytes que los del hash pedido
            def do_GET(self):
                self.send_response(200)
                self.send_header("Content-Type", "image/webp")
                self.end_headers()
                self.wfile.write(b"bytes que no corresponden al hash")

            def log_message(self, *a):
                pass

        srv = HTTPServer(("127.0.0.1", 0), Falso)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        antes = nodo.E.permitir_local
        nodo.E.permitir_local = True
        try:
            with self.assertRaises(ValueError):
                nodo.bajar_blob(f"http://127.0.0.1:{srv.server_port}", "ab" * 32)
        finally:
            nodo.E.permitir_local = antes
            srv.shutdown()

    def test_5_la_carga_declarada_sube_con_las_peticiones(self):
        antes = get(url("A") + "/nodo")["carga"]["peticiones_min"]
        for _ in range(60):
            urllib.request.urlopen(url("A") + "/index.html").read()
        time.sleep(1.2)  # el anuncio se reutiliza 1 s
        despues = get(url("A") + "/nodo")["carga"]
        self.assertGreaterEqual(despues["peticiones_min"], antes + 60)
        self.assertGreater(despues["puntuacion"], get(url("B") + "/nodo")["carga"]["puntuacion"])
        # sondear /nodo no cuenta como carga
        n0 = get(url("B") + "/nodo")["carga"]["peticiones_min"]
        for _ in range(10):
            get(url("B") + "/nodo")
        time.sleep(1.2)
        self.assertLessEqual(get(url("B") + "/nodo")["carga"]["peticiones_min"], n0 + 1)

    def test_6_no_sigue_redirecciones_ni_urls_privadas_si_no_se_permite(self):
        nodo.E.permitir_local = False
        self.assertFalse(nodo.url_permitida("http://127.0.0.1:1"))
        self.assertFalse(nodo.url_permitida("http://169.254.169.254/latest"))
        self.assertFalse(nodo.url_permitida("file:///etc/passwd"))
        nodo.E.permitir_local = True
        self.assertTrue(nodo.url_permitida("http://127.0.0.1:1"))
        self.assertFalse(nodo.url_permitida("http://169.254.169.254/latest"), "link-local nunca")


    # ---- retiradas propagadas
    def _subir_y_publicar(self, sk, nodo_pub="A", clave_contenido="x"):
        cuerpo = b"RIFF" + os.urandom(64) + b"WEBP"
        h = hashlib.sha256(cuerpo).hexdigest()
        auth = evento(sk, 24242, [["t", "upload"], ["x", h], ["expiration", str(int(time.time()) + 600)]])
        cab = {"Authorization": "Nostr " + base64.b64encode(json.dumps(auth).encode()).decode(), "Content-Type": "image/webp"}
        req = urllib.request.Request(f"http://127.0.0.1:{NODOS[nodo_pub]['blossom']}/upload", data=cuerpo, method="PUT", headers=cab)
        self.assertEqual(urllib.request.urlopen(req).status, 200)
        ev = evento(sk, 7771, [["x", h]], json.dumps({"k": clave_contenido, "r": os.urandom(4).hex()}))
        self.assertTrue(asyncio.run(publicar(NODOS[nodo_pub]["relay"], ev))[2])
        for n in "ABC":
            self.assertTrue(esperar(lambda n=n: any(e["id"] == ev["id"] for e in get(url(n) + "/nodo/sync?desde=0&limite=200")["eventos"]), 30))
            self.assertTrue(esperar(lambda n=n: urllib.request.urlopen(f"{url(n)}/blossom/{h}").read() == cuerpo, 30))
        return ev, h, cuerpo, cab

    def _desaparece(self, ev, h):
        for n in "ABC":
            self.assertTrue(esperar(lambda n=n: not any(e["id"] == ev["id"] for e in get(url(n) + "/nodo/sync?desde=0&limite=200")["eventos"]), 30), f"el evento sigue en {n}")

            def sin_imagen(n=n):
                try:
                    urllib.request.urlopen(f"{url(n)}/blossom/{h}")
                    return False
                except urllib.error.HTTPError as e:
                    return e.code == 404
            self.assertTrue(esperar(sin_imagen, 30), f"la imagen sigue en {n}")

    def test_7_el_autor_retira_y_se_propaga(self):
        sk = bytes.fromhex("44" * 32)
        ev, h, cuerpo, cab = self._subir_y_publicar(sk)
        # otra clave NO puede borrar lo ajeno
        ajeno = evento(bytes.fromhex("55" * 32), 5, [["e", ev["id"]]])
        asyncio.run(publicar(NODOS["B"]["relay"], ajeno))
        time.sleep(3)
        self.assertTrue(any(e["id"] == ev["id"] for e in get(url("B") + "/nodo/sync?desde=0&limite=200")["eventos"]), "un tercero no debe poder borrar")
        # la autora lo retira en el nodo B; A y C deben enterarse
        borrado = evento(sk, 5, [["e", ev["id"]], ["k", "7771"]], "retirada por su autora")
        self.assertTrue(asyncio.run(publicar(NODOS["B"]["relay"], borrado))[2])
        self._desaparece(ev, h)
        # no se puede volver a publicar ni la imagen ni el evento
        asyncio.run(publicar(NODOS["C"]["relay"], ev))
        time.sleep(3)
        for n in "ABC":
            self.assertFalse(any(e["id"] == ev["id"] for e in get(url(n) + "/nodo/sync?desde=0&limite=200")["eventos"]), f"el evento borrado reapareció en {n}")
        with self.assertRaises(urllib.error.HTTPError) as c:
            urllib.request.urlopen(urllib.request.Request(f"http://127.0.0.1:{NODOS['A']['blossom']}/upload", data=cuerpo, method="PUT", headers=cab))
        self.assertEqual(c.exception.code, 410)

    def test_8_retirada_de_moderador_se_propaga_y_exige_ser_reconocido(self):
        sk = bytes.fromhex("66" * 32)
        ev, h, cuerpo, cab = self._subir_y_publicar(sk, "C", "moderada")
        objetivo = nucleo.id_registro(json.loads(ev["content"]))

        def retirada(sk_emisor):
            r = {"version_nucleo": "0.2", "objetivo_sha256": objetivo, "imagen_sha256": h, "motivo": "datos_personales",
                 "fecha": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "umbral": 1}
            r["emisores"] = [{"clave": bip340.clave_publica(sk_emisor).hex(), "firma": nucleo.firmar_registro(r, sk_emisor, excluir="emisores")}]
            return evento(bytes.fromhex("77" * 32), 7773, [["e", ev["id"]]], json.dumps(r))
        asyncio.run(publicar(NODOS["A"]["relay"], retirada(bytes.fromhex("88" * 32))))  # emisor desconocido
        time.sleep(3)
        self.assertTrue(any(e["id"] == ev["id"] for e in get(url("A") + "/nodo/sync?desde=0&limite=200")["eventos"]), "una retirada de un desconocido no debe valer")
        asyncio.run(publicar(NODOS["A"]["relay"], retirada(MOD_SK)))
        self._desaparece(ev, h)


    def test_9_prueba_de_trabajo_contra_el_correo_basura(self):
        sk = nucleo.clave_ejemplo("pow")  # clave cualquiera: sin cuentas, lo que se exige es trabajo, no identidad
        sin = evento(sk, 7771, [["t", "otro"]], "{}", pow_bits=0)
        r = asyncio.run(publicar(NODOS["A"]["relay"], sin))
        self.assertFalse(r[2])
        self.assertEqual(r[3], f"pow: {POW}")
        con = evento(sk, 7771, [["t", "otro"]], "{}")
        self.assertTrue(asyncio.run(publicar(NODOS["A"]["relay"], con))[2])
        # la subida de una imagen también pide trabajo
        cuerpo = b"RIFF" + b"\x00" * 40
        h = hashlib.sha256(cuerpo).hexdigest()
        for bits, esperado in ((0, 401), (POW, 200)):
            auth = evento(sk, 24242, [["t", "upload"], ["x", h], ["expiration", str(int(time.time()) + 600)]], pow_bits=bits)
            req = urllib.request.Request(f"http://127.0.0.1:{NODOS['A']['blossom']}" + "/upload", data=cuerpo, method="PUT",
                                         headers={"Authorization": "Nostr " + base64.b64encode(json.dumps(auth).encode()).decode(), "Content-Type": "image/webp"})
            try:
                codigo = urllib.request.urlopen(req).status
            except urllib.error.HTTPError as e:
                codigo = e.code
            self.assertEqual(codigo, esperado)


if __name__ == "__main__":
    unittest.main(verbosity=2)
