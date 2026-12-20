"""Puntos de interés propuestos por la red (kind 7776, `puntos_red` de tools/nodo.py): reglas de aceptación."""
import copy
import json
import sys
import unittest
from pathlib import Path

AQUI = Path(__file__).resolve().parent
sys.path.insert(0, str(AQUI))
import dev_servidor as ds  # noqa: E402
import nodo  # noqa: E402
import nucleo  # noqa: E402

EJ = AQUI.parent / "examples"


def punto(rol, nombre="Bar Sol", lat=41.6521, lon=-4.7243, tareas=("carta",), dia=19):
    r = {"version_nucleo": "0.2", "nombre": nombre, "lat": lat, "lon": lon, "tareas": list(tareas), "autor": nucleo.pub_ejemplo(rol), "fecha": f"2026-12-{dia}T10:00:00Z"}
    r["firma"] = nucleo.firmar_registro(r, nucleo.clave_ejemplo(rol))
    return r


def evento(r, i, pubkey=None):
    return {"id": f"{i:064x}", "pubkey": pubkey or r["autor"], "kind": 7776, "created_at": i, "tags": [["g", "ezksu"]], "content": json.dumps(r), "sig": ""}


class Puntos(unittest.TestCase):
    def setUp(self):
        self.antes = list(ds.EVENTOS)

    def tearDown(self):
        ds.EVENTOS[:] = self.antes
        nodo._CACHE_PUNTOS["n"] = -1

    def poner(self, *rs):
        ds.EVENTOS[:] = [evento(r, i + 1) for i, r in enumerate(rs)]
        nodo._CACHE_PUNTOS["n"] = -1
        return nodo.puntos_red()

    def test_dos_autores_distintos_crean_el_punto(self):
        l = self.poner(punto("autor-carta", tareas=("carta", "ticket")), punto("autor-ruido", nombre=" BAR sol", lat=41.65215, lon=-4.72425, tareas=("carta", "horario")))
        self.assertEqual(len(l), 1)
        self.assertEqual(l[0]["tareas"], ["carta", "ticket", "horario"])
        self.assertAlmostEqual(l[0]["lat"], 41.65212, places=4)

    def test_un_solo_autor_no_basta_ni_repitiendo(self):
        self.assertEqual(self.poner(punto("autor-carta")), [])
        self.assertEqual(self.poner(punto("autor-carta"), punto("autor-carta", dia=20)), [])

    def test_lejos_o_otro_nombre_no_se_juntan(self):
        self.assertEqual(self.poner(punto("autor-carta"), punto("autor-ruido", lat=41.66)), [])
        self.assertEqual(self.poner(punto("autor-carta"), punto("autor-ruido", nombre="Bar Luna")), [])

    def test_firma_o_autor_falsos_se_ignoran(self):
        mala = punto("autor-ruido")
        mala["nombre"] = "Otro nombre"  # invalida la firma
        self.assertEqual(self.poner(punto("autor-carta"), mala), [])
        ds.EVENTOS[:] = [evento(punto("autor-carta"), 1), evento(punto("autor-ruido"), 2, pubkey="ab" * 32)]
        nodo._CACHE_PUNTOS["n"] = -1
        self.assertEqual(nodo.puntos_red(), [])
        ds.EVENTOS[:] = [evento(punto("autor-carta", tareas=("../x",)), 1), evento(punto("autor-ruido", tareas=("../x",)), 2)]
        nodo._CACHE_PUNTOS["n"] = -1
        self.assertEqual(nodo.puntos_red(), [])

    def test_puntos_de_los_mezcla_con_los_del_archivo(self):
        self.poner(punto("autor-carta"), punto("autor-ruido"))
        ds.PUNTOS["extra"], lista = nodo.puntos_red, ds.PUNTOS["lista"]
        try:
            ds.PUNTOS["lista"] = [{"nombre": "Del archivo", "lat": 41.6522, "lon": -4.7244, "tareas": ["carta"], "g": ds._gh(41.6522, -4.7244, 8)}]
            nombres = {p["nombre"] for p in ds.puntos_de(["ezksu"])}
            self.assertEqual(nombres, {"Del archivo", "Bar Sol"})
            self.assertTrue(all("g" not in p for p in ds.puntos_de(["ezksu"])))
        finally:
            ds.PUNTOS["extra"], ds.PUNTOS["lista"] = None, lista

    def test_ejemplos_firmados_forman_un_punto(self):
        rs = [json.loads(f.read_text(encoding="utf-8")) for f in sorted(EJ.glob("punto-*.json"))]
        self.assertEqual(len(self.poner(*rs)), 1)


if __name__ == "__main__":
    unittest.main()
