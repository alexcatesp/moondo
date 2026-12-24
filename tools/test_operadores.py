#!/usr/bin/env python3
"""Pruebas del registro de operadores (tools/operadores.py) y de su integración en el anuncio del nodo."""
import json
import os
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path

AQUI = Path(__file__).resolve().parent
sys.path.insert(0, str(AQUI))
import bip340  # noqa: E402
import nodo  # noqa: E402
import nucleo  # noqa: E402
import operadores as op  # noqa: E402

SK = {n: nucleo.clave_ejemplo(f"operador-{n}") for n in "12345"}
PUB = {n: bip340.clave_publica(s).hex() for n, s in SK.items()}
NODO_SK = nucleo.clave_ejemplo("nodo-op")
NODO = bip340.clave_publica(NODO_SK).hex()


class Operadores(unittest.TestCase):
    def test_certificado_valido_y_manipulado(self):
        c = op.emitir_certificado(SK["1"], NODO, "es", "casa")
        self.assertTrue(op.certificado_valido(c, NODO))
        self.assertFalse(op.certificado_valido(c, PUB["2"]))                       # de otro nodo
        self.assertFalse(op.certificado_valido({**c, "pais": "FR"}, NODO))         # manipulado
        self.assertFalse(op.certificado_valido(c, NODO, ahora=time.time() + 91 * 86400))  # caducado
        self.assertFalse(op.certificado_valido({**c, "proveedor": "Mayusculas"}, NODO))
        self.assertFalse(op.certificado_valido({**c, "extra": 1}, NODO))

    def test_confianza_por_fundador_o_dos_avales(self):
        F = {PUB["1"], PUB["2"]}
        self.assertTrue(op.operador_confiable(op.emitir_certificado(SK["1"], NODO, "ES", "a"), F))
        un_aval = op.emitir_certificado(SK["3"], NODO, "ES", "a", avales=[op.emitir_aval(SK["1"], PUB["3"])])
        self.assertFalse(op.operador_confiable(un_aval, F))
        dos = op.emitir_certificado(SK["3"], NODO, "ES", "a", avales=[op.emitir_aval(SK["1"], PUB["3"]), op.emitir_aval(SK["2"], PUB["3"])])
        self.assertTrue(op.certificado_valido(dos, NODO) and op.operador_confiable(dos, F))
        mismo = op.emitir_certificado(SK["3"], NODO, "ES", "a", avales=[op.emitir_aval(SK["1"], PUB["3"])] * 2)
        self.assertFalse(op.operador_confiable(mismo, F))                          # el mismo avalista no cuenta dos veces
        ajeno = op.emitir_certificado(SK["3"], NODO, "ES", "a", avales=[op.emitir_aval(SK["1"], PUB["3"]), op.emitir_aval(SK["4"], PUB["3"])])
        self.assertFalse(op.operador_confiable(ajeno, F))                          # 4 no es fundador

    def test_el_anuncio_lleva_el_certificado_y_lo_valida(self):
        nodo.E.sk, nodo.E.pub, nodo.E.url = NODO_SK, NODO, "http://127.0.0.1:1"
        nodo.E.certificado = op.emitir_certificado(SK["1"], NODO, "ES", "casa")
        a = nodo._anuncio(int(time.time()))
        self.assertTrue(nodo.anuncio_valido(a))
        a["certificado"]["pais"] = "FR"
        a["firma"] = nucleo.firmar_registro({k: v for k, v in a.items() if k != "firma"}, NODO_SK)  # re-firmado por el nodo, pero el certificado ya no cuadra
        self.assertFalse(nodo.anuncio_valido(a))
        nodo.E.certificado = None
        self.assertTrue(nodo.anuncio_valido(nodo._anuncio(int(time.time()))))

    def test_un_nodo_rechaza_arrancar_con_un_certificado_de_otra_clave(self):
        with tempfile.TemporaryDirectory() as d:
            datos = Path(d) / "n"
            datos.mkdir()
            (datos / "nodo.key").write_text(os.urandom(32).hex())
            ajeno = op.emitir_certificado(SK["1"], NODO, "ES", "casa")  # certificado para OTRO nodo
            f = Path(d) / "c.json"
            f.write_text(json.dumps(ajeno))
            r = subprocess.run([sys.executable, str(AQUI / "nodo.py"), "--datos", str(datos), "--certificado", str(f), "--puerto-app", "18190", "--puerto-relay", "18191", "--puerto-blossom", "18192"],
                               capture_output=True, text=True, encoding="utf-8", timeout=30, env={**os.environ, "PYTHONIOENCODING": "utf-8"})  # que no dependa de la consola
            self.assertNotEqual(r.returncode, 0)
            self.assertIn("certificado no es válido", r.stderr + r.stdout)


if __name__ == "__main__":
    unittest.main(verbosity=2)
