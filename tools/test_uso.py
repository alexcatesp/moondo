"""Contador agregado por zona (`uso_de` de tools/nodo.py): sin ids ni autores, solo cuentas por categoría o tipo."""
import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import dev_servidor as ds  # noqa: E402
import nodo  # noqa: E402


def ev(i, tipo, datos, g):
    r = {"tipo": tipo, "datos": datos, "autor": "aa" * 32}
    return {"id": f"{i:064x}", "pubkey": "aa" * 32, "kind": 7771, "created_at": i, "tags": [["g", g[:k]] for k in range(1, len(g) + 1)], "content": json.dumps(r), "sig": ""}


class Uso(unittest.TestCase):
    def setUp(self):
        self.antes = list(ds.EVENTOS)
        ds.EVENTOS[:] = [ev(1, "incidencia", {"categoria": "obras"}, "ezksuw80"), ev(2, "incidencia", {"categoria": "obras"}, "ezksuw81"),
                         ev(3, "carta.restaurante", {}, "ezksuw80"), ev(4, "incidencia", {"categoria": "cola"}, "u4pruyd0"),
                         {"id": "5" * 64, "pubkey": "a", "kind": 7771, "created_at": 5, "tags": [["g", "ezksu"]], "content": "no json", "sig": ""},
                         ev(6, "incidencia", {"categoria": "../etc"}, "ezksuw80")]

    def tearDown(self):
        ds.EVENTOS[:] = self.antes

    def test_cuentas_por_zona(self):
        self.assertEqual(nodo.uso_de("ezksu"), {"obras": 2, "carta.restaurante": 1})
        self.assertEqual(nodo.uso_de("ezksuw80"[:6]), {"obras": 2, "carta.restaurante": 1})
        self.assertEqual(nodo.uso_de("u4pru"), {"cola": 1})
        self.assertEqual(nodo.uso_de("zzzzz"), {})

    def test_prefijo_valido(self):
        for bien in ("ezk", "ezksuw"):
            self.assertTrue(nodo.PREFIJO_USO.match(bien))
        for mal in ("ez", "ezksuw8", "EZK", "ez!", "a" * 20, ""):
            self.assertFalse(nodo.PREFIJO_USO.match(mal), mal)


if __name__ == "__main__":
    unittest.main()
