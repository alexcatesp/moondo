#!/usr/bin/env python3
"""Pruebas del sellado de imágenes y de la herramienta de custodios (con un relay y un Blossom reales en local)."""
import asyncio
import hashlib
import json
import os
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.request
from pathlib import Path

AQUI = Path(__file__).resolve().parent
sys.path.insert(0, str(AQUI))
import bip340  # noqa: E402
import custodio  # noqa: E402
import dev_servidor as ds  # noqa: E402
import nucleo  # noqa: E402
import sellado  # noqa: E402
import validar  # noqa: E402,F401  (comprueba que se importa sin dependencias raras)
from jsonschema import Draft202012Validator  # noqa: E402

RAIZ = AQUI.parent
PUERTO = 18700
CUSTODIOS = [f"custodio-{i}" for i in range(5)]
PUBS = [nucleo.pub_ejemplo(c) for c in CUSTODIOS]




class Custodios(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.mkdtemp(prefix="moondo-cust-")
        cls.proc = subprocess.Popen([sys.executable, str(AQUI / "dev_servidor.py"), "--puerto-app", str(PUERTO), "--puerto-relay", str(PUERTO + 1), "--puerto-blossom", str(PUERTO + 2)],
                                    stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        for _ in range(60):
            try:
                urllib.request.urlopen(f"http://127.0.0.1:{PUERTO}/", timeout=2).read(10)
                break
            except OSError:
                time.sleep(0.3)

    @classmethod
    def tearDownClass(cls):
        cls.proc.terminate()

    def _registro(self, imagen):
        sellada, trozos = sellado.sellar_imagen(imagen, PUBS, 3, k=4, n=7)
        # los trozos se suben a un Blossom real (uno por «nodo»: aquí el mismo servidor, que sirve de prueba)
        for i, t in enumerate(trozos):
            h = hashlib.sha256(t).hexdigest()
            auth = {"pubkey": "", "created_at": int(time.time()), "kind": 24242, "tags": [["t", "upload"], ["x", h], ["expiration", str(int(time.time()) + 600)]], "content": "x"}
            sk = os.urandom(32)
            auth["pubkey"] = bip340.clave_publica(sk).hex()
            auth["id"] = ds.id_evento(auth)
            auth["sig"] = bip340.firmar(bytes.fromhex(auth["id"]), sk).hex()
            import base64
            req = urllib.request.Request(f"http://127.0.0.1:{PUERTO + 2}/upload", data=t, method="PUT",
                                         headers={"Authorization": "Nostr " + base64.b64encode(json.dumps(auth).encode()).decode(), "Content-Type": "application/octet-stream"})
            self.assertEqual(urllib.request.urlopen(req).status, 200)
            sellada["trozos"].append({"i": i, "hash": h, "url": f"http://127.0.0.1:{PUERTO + 2}"})
        registro = {"version_nucleo": "0.2", "tipo": "otro", "autor": "a" * 64,
                    "imagen": {"hash_sha256": hashlib.sha256(imagen).hexdigest(), "mime": "image/webp", "bytes": len(imagen), "anonimizada": True, "sellada": sellada}}
        return registro

    def test_1_esquema_y_coherencia(self):
        reg = self._registro(os.urandom(1500))
        esquema = json.loads((RAIZ / "schemas" / "evidencia.schema.json").read_text(encoding="utf-8"))
        sub = {"$schema": esquema["$schema"], "$defs": esquema["$defs"], "$ref": "#/$defs/imagen"}
        self.assertEqual(list(Draft202012Validator(sub).iter_errors(reg["imagen"])), [])
        self.assertEqual(sellado.sellada_errores(reg["imagen"]["sellada"]), [])
        mala = json.loads(json.dumps(reg["imagen"]["sellada"]))
        mala["umbral"] = 9
        self.assertTrue(sellado.sellada_errores(mala))

    def test_2_acceso_exige_umbral_y_custodios_de_la_imagen(self):
        imagen = os.urandom(2000)
        reg = self._registro(imagen)
        ac = custodio.nuevo_acceso(reg, "orden_judicial", "Expte. 123/2026")
        esquema = json.loads((RAIZ / "schemas" / "acceso.schema.json").read_text(encoding="utf-8"))
        for i in (0, 1):
            custodio.firmar_acceso(ac, nucleo.clave_ejemplo(CUSTODIOS[i]))
        self.assertFalse(custodio.acceso_valido(ac, reg)[0])                                   # 2 de 3
        custodio.firmar_acceso(ac, nucleo.clave_ejemplo(CUSTODIOS[2]))
        self.assertTrue(custodio.acceso_valido(ac, reg)[0])
        self.assertEqual(list(Draft202012Validator(esquema).iter_errors(ac)), [])
        ajeno = json.loads(json.dumps(ac))
        ajeno["custodios"][2] = {"clave": nucleo.pub_ejemplo("intruso"), "firma": nucleo.firmar_registro(ajeno, nucleo.clave_ejemplo("intruso"), excluir="custodios")}
        self.assertFalse(custodio.acceso_valido(ajeno, reg)[0])                                # un intruso no cuenta
        cambiado = json.loads(json.dumps(ac)); cambiado["referencia"] = "otra cosa"
        self.assertFalse(custodio.acceso_valido(cambiado, reg)[0])                             # firma sobre otro contenido

    def test_3_abrir_publica_antes_de_descifrar_y_comprueba_el_hash(self):
        imagen = os.urandom(2200)
        reg = self._registro(imagen)
        f = Path(self.tmp) / "ev.json"; f.write_text(json.dumps(reg))
        ac = custodio.nuevo_acceso(reg, "auditoria_custodios", "auditoría de prueba")
        for i in (0, 2, 4):
            custodio.firmar_acceso(ac, nucleo.clave_ejemplo(CUSTODIOS[i]))
        (Path(self.tmp) / "ac.json").write_text(json.dumps(ac))
        partes = []
        for i in (0, 2, 4):
            p = Path(self.tmp) / f"p{i}.json"; p.write_text(json.dumps(custodio.parte_de(reg, nucleo.clave_ejemplo(CUSTODIOS[i])))); partes += ["--parte", str(p)]
        salida = Path(self.tmp) / "img.bin"
        base = [sys.executable, str(AQUI / "custodio.py"), "abrir", "--registro", str(f), "--acceso", str(Path(self.tmp) / "ac.json"), *partes, "--salida", str(salida), "--pow", "0"]
        # relay inexistente: no se publica el acceso => no se abre nada
        r = subprocess.run([*base, "--relay", "ws://127.0.0.1:1"], capture_output=True, text=True, timeout=60)
        self.assertNotEqual(r.returncode, 0)
        self.assertFalse(salida.exists())
        # relay real: se publica y se abre
        r = subprocess.run([*base, "--relay", f"ws://127.0.0.1:{PUERTO + 1}"], capture_output=True, text=True, timeout=120)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertEqual(salida.read_bytes(), imagen)

        async def leer():
            async with ds.websockets.connect(f"ws://127.0.0.1:{PUERTO + 1}") as ws:
                await ws.send(json.dumps(["REQ", "a", {"kinds": [custodio.KIND_ACCESO]}]))
                out = []
                while True:
                    d = json.loads(await ws.recv())
                    if d[0] == "EVENT": out.append(d[2])
                    if d[0] == "EOSE": return out
        evs = asyncio.run(leer())
        self.assertEqual(len(evs), 1)
        self.assertEqual(json.loads(evs[0]["content"])["evidencia_sha256"], nucleo.id_registro(reg))  # el acceso es PÚBLICO

    def test_4_con_menos_partes_no_abre(self):
        imagen = os.urandom(900)
        reg = self._registro(imagen)
        s = reg["imagen"]["sellada"]
        partes = [custodio.parte_de(reg, nucleo.clave_ejemplo(CUSTODIOS[i])) for i in (0, 1)]
        with self.assertRaises(ValueError):
            sellado.abrir_imagen(s, [(p["x"], bytes.fromhex(p["y"])) for p in partes], custodio.descargar_trozos(s, s["k"]))


if __name__ == "__main__":
    unittest.main(verbosity=2)
