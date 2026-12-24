"""Vectores compartidos (vectores/nucleo.v1.json) desde Python. La misma lista la comprueba JavaScript en app/test/vectores.test.mjs."""
import hashlib
import json
import struct
import sys
import unittest
from pathlib import Path

AQUI = Path(__file__).resolve().parent
sys.path.insert(0, str(AQUI))
import bip340  # noqa: E402
import generar_vectores as gv  # noqa: E402
import nucleo  # noqa: E402

V = json.loads(gv.SALIDA.read_text(encoding="ascii"))


class Vectores(unittest.TestCase):
    def test_el_archivo_es_el_que_genera_la_herramienta(self):
        self.assertEqual(gv.texto(), gv.SALIDA.read_text(encoding="ascii"))

    def test_canonico(self):
        for v in V["canonico"]:
            with self.subTest(v["nombre"]):
                c = nucleo.canonico(gv.leer(v["json"]))
                self.assertEqual((c, c.encode().hex(), hashlib.sha256(c.encode()).hexdigest()), (v["canonico"], v["utf8_hex"], v["sha256"]))
                self.assertEqual(nucleo.canonico(gv.leer(c)), c, "canonizar dos veces da lo mismo")

    def test_numeros(self):
        for v in V["numeros"]:
            with self.subTest(v["json"]):
                self.assertEqual(nucleo.canonico(gv.leer(v["json"])), v["canonico"])
                self.assertEqual(nucleo.canonico(struct.unpack(">d", bytes.fromhex(v["ieee754_hex"]))[0]), v["canonico"])

    def test_invalidos(self):
        for v in V["invalidos"]:
            with self.subTest(v["nombre"]), self.assertRaises(ValueError):
                nucleo.canonico(gv.leer(v["json"]))

    def test_bip340(self):
        for v in V["bip340"]:
            sk, pub, aux, m, f = (bytes.fromhex(v[k]) for k in ("clave_secreta", "clave_publica", "aux", "mensaje", "firma"))
            self.assertEqual((bip340.clave_publica(sk), bip340.firmar(m, sk, aux)), (pub, f))
            self.assertTrue(bip340.verificar(m, pub, f))

    def test_registros(self):
        for v in V["registros"]:
            with self.subTest(v["nombre"]):
                r, sk = gv.leer(v["json"]), bytes.fromhex(v["clave_secreta"])
                self.assertEqual((nucleo.canonico(r), nucleo.id_registro(r, v["excluir"])), (v["canonico"], v["id"]))
                self.assertEqual(nucleo.id_registro(gv.leer(v["json_firmado"]), v["excluir"]), v["id"], "la firma no entra en el id")
                for f in v["firmas"]:
                    self.assertEqual(bip340.firmar(bytes.fromhex(v["id"]), sk, bytes.fromhex(f["aux"])).hex(), f["firma"])

    def test_firmas(self):
        for v in V["firmas"]:
            with self.subTest(v["nombre"]):
                self.assertIs(nucleo.firma_valida(gv.leer(v["json"]), v["clave_publica"], v["firma"]), v["valida"])


if __name__ == "__main__":
    unittest.main()
