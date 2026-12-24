"""Puntos de interés propuestos por la red (kind 7776, `puntos_red` de tools/nodo.py): reglas de aceptación."""
import copy
import json
import sys
import tempfile
import unittest
from pathlib import Path

AQUI = Path(__file__).resolve().parent
sys.path.insert(0, str(AQUI))
import bip340  # noqa: E402
import dev_servidor as ds  # noqa: E402
import firmar_lista_puntos as flp  # noqa: E402
import nodo  # noqa: E402
import nucleo  # noqa: E402

EJ = AQUI.parent / "examples"


def punto(rol, nombre="Bar Sol", lat=41.6521, lon=-4.7243, tareas=("carta",), dia=19):
    r = {"version_nucleo": "0.2", "nombre": nombre, "lat": lat, "lon": lon, "tareas": list(tareas), "autor": nucleo.pub_ejemplo(rol), "fecha": f"2026-12-{dia}T10:00:00Z"}
    r["firma"] = nucleo.firmar_registro(r, nucleo.clave_ejemplo(rol))
    return r


def evento(r, i, pubkey=None):
    return {"id": f"{i:064x}", "pubkey": pubkey or r["autor"], "kind": 7776, "created_at": i, "tags": [["g", "ezksu"]], "content": json.dumps(r), "sig": ""}


class BorradoDePruebas(unittest.TestCase):
    """Kind 7779: solo un nodo con --modo-pruebas deja que cualquiera borre eventos (limpiar datos de prueba)."""

    def setUp(self):
        self.antes = (list(ds.EVENTOS), set(ds.IDS), dict(nodo.E.tumbas), nodo.E.modo_pruebas)
        ds.EVENTOS[:] = [evento(punto("autor-carta"), 1)]
        ds.IDS.clear(); ds.IDS.add(ds.EVENTOS[0]["id"])

    def tearDown(self):
        ds.EVENTOS[:] = self.antes[0]; ds.IDS.clear(); ds.IDS.update(self.antes[1])
        nodo.E.tumbas.clear(); nodo.E.tumbas.update(self.antes[2]); nodo.E.modo_pruebas = self.antes[3]
        nodo._CACHE_PUNTOS["n"] = -1

    def borrado(self, i):
        return {"id": f"{900 + i:064x}", "pubkey": "cd" * 32, "kind": nodo.KIND_BORRADO_PRUEBAS, "created_at": 9, "tags": [["e", f"{1:064x}"]], "content": "", "sig": ""}

    def test_sin_modo_de_pruebas_se_rechaza(self):
        nodo.E.modo_pruebas = False
        self.assertIn("desactivado", nodo.rechazar(self.borrado(1)))
        self.assertEqual(nodo.aplicar(self.borrado(1)), 0)
        self.assertEqual(len(ds.EVENTOS), 1)

    def test_con_modo_de_pruebas_borra_de_cualquiera_y_no_vuelve(self):
        nodo.E.modo_pruebas = True
        self.assertIsNone(nodo.rechazar(self.borrado(2)))
        self.assertEqual(nodo.aplicar(self.borrado(2)), 1)
        self.assertEqual(ds.EVENTOS, [])
        self.assertIsNotNone(nodo.rechazar(evento(punto("autor-carta"), 1)), "el evento borrado no se readmite")


class ContenidoHostil(unittest.TestCase):
    """Un registro firmado pero con tipos raros (nombre que no es texto, fecha numérica…) no debe romper /puntos para todos."""

    def setUp(self):
        self.antes = list(ds.EVENTOS)

    def tearDown(self):
        ds.EVENTOS[:] = self.antes
        nodo._CACHE_PUNTOS["n"] = -1

    def hostil(self, **cambios):
        r = {"version_nucleo": "0.2", "nombre": "Bar Sol", "lat": 41.6521, "lon": -4.7243, "tareas": ["carta"], "autor": nucleo.pub_ejemplo("autor-carta"), "fecha": "2026-12-19T10:00:00Z", **cambios}
        r["firma"] = nucleo.firmar_registro(r, nucleo.clave_ejemplo("autor-carta"))
        return r

    def test_tipos_raros_se_ignoran(self):
        malos = [self.hostil(nombre=["Bar", "Sol"]), self.hostil(fecha=20261219), self.hostil(lat=True), self.hostil(lat="41"), self.hostil(nombre={"a": 1})]
        ds.EVENTOS[:] = [evento(r, i + 1) for i, r in enumerate(malos + [punto("autor-carta")])]
        nodo._CACHE_PUNTOS["n"] = -1
        lista = nodo.puntos_red()
        self.assertEqual([p["nombre"] for p in lista], ["Bar Sol"], "solo el registro bien formado")

    def test_denuncia_con_ubicacion_rara_se_ignora(self):
        d = {"version_nucleo": "0.2", "nombre": ["x"], "lat": 41.6521, "lon": -4.7243, "motivo": "no_esta_aqui", "ubicacion_autor": [1, 2],
             "autor": nucleo.pub_ejemplo("verificador-1"), "fecha": "2026-12-20T10:00:00Z"}
        d["firma"] = nucleo.firmar_registro(d, nucleo.clave_ejemplo("verificador-1"))
        ev = {**evento(d, 7), "kind": nodo.KIND_DENUNCIA_PUNTO}
        self.assertIsNone(nodo._denuncia_valida(ev))


class FiltrosDelRelay(unittest.TestCase):
    """Un filtro mal formado no puede guardarse como suscripción (rompería la difusión de cada evento nuevo)."""

    def test_filtros(self):
        self.assertTrue(ds.filtro_valido({"kinds": [7771], "#g": ["ezk"], "limit": 10}))
        for malo in ({"#g": [[1]]}, {"since": "ayer"}, {"limit": -5}, {"kinds": ["7771"]}, {"ids": "abc"}, {"raro": 1}, []):
            self.assertFalse(ds.filtro_valido(malo), malo)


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

    def test_un_proponente_lista_y_los_validadores_lo_confirman(self):
        l = self.poner(punto("autor-carta"))
        self.assertEqual([(p["nombre"], p["validadores"], p["validado"]) for p in l], [("Bar Sol", 0, False)])
        l = self.poner(punto("autor-carta"), punto("autor-carta", dia=20))
        self.assertEqual((l[0]["validadores"], l[0]["validado"]), (0, False), "repetir no es validar")
        l = self.poner(punto("autor-carta"), punto("autor-ruido"))
        self.assertEqual((l[0]["validadores"], l[0]["validado"]), (1, True))

    def test_minimo_de_autores_configurable(self):
        ds.EVENTOS[:] = [evento(punto("autor-carta"), 1)]
        nodo._CACHE_PUNTOS["n"] = -1
        self.assertEqual(nodo.puntos_red(minimo_autores=2), [])

    def test_lejos_o_otro_nombre_no_se_juntan(self):
        self.assertEqual(len(self.poner(punto("autor-carta"), punto("autor-ruido", lat=41.66))), 2)
        self.assertEqual(len(self.poner(punto("autor-carta"), punto("autor-ruido", nombre="Bar Luna"))), 2)

    def test_firma_o_autor_falsos_se_ignoran(self):
        mala = punto("autor-ruido")
        mala["nombre"] = "Otro nombre"  # invalida la firma
        self.assertEqual([p["validadores"] for p in self.poner(punto("autor-carta"), mala)], [0])
        ds.EVENTOS[:] = [evento(punto("autor-carta"), 1), evento(punto("autor-ruido"), 2, pubkey="ab" * 32)]
        nodo._CACHE_PUNTOS["n"] = -1
        self.assertEqual([p["validadores"] for p in nodo.puntos_red()], [0])
        ds.EVENTOS[:] = [evento(punto("autor-carta", tareas=("../x",)), 1), evento(punto("autor-ruido", tareas=("../x",)), 2)]
        nodo._CACHE_PUNTOS["n"] = -1
        self.assertEqual(nodo.puntos_red(), [])

    # ---- denuncias (kind 7777)
    def denuncia(self, rol, motivo="cerrado_definitivo", donde=(41.6521, -4.7243), dia=21, nombre="Bar Sol"):
        r = {"version_nucleo": "0.2", "nombre": nombre, "lat": 41.6521, "lon": -4.7243, "motivo": motivo, "ubicacion_autor": {"lat": donde[0], "lon": donde[1]},
             "autor": nucleo.pub_ejemplo(rol), "fecha": f"2026-12-{dia}T10:00:00Z"}
        r["firma"] = nucleo.firmar_registro(r, nucleo.clave_ejemplo(rol))
        return r

    def con_denuncias(self, props, denuncias):
        ds.EVENTOS[:] = [evento(r, i + 1) for i, r in enumerate(props)] + \
                        [{**evento(r, 100 + i), "kind": 7777} for i, r in enumerate(denuncias)]
        nodo._CACHE_PUNTOS["n"] = -1
        return nodo.puntos_red()

    def test_dos_denuncias_independientes_retiran_el_sitio_una_no(self):
        P = [punto("autor-carta")]
        self.assertEqual(len(self.con_denuncias(P, [self.denuncia("autor-ruido")])), 1, "una sola denuncia no retira")
        self.assertEqual(self.con_denuncias(P, [self.denuncia("autor-ruido"), self.denuncia("autor-tercero")]), [])

    def test_denuncias_que_no_cuentan(self):
        P = [punto("autor-carta")]
        # repetida por la misma persona: rectificar sustituye, no suma
        self.assertEqual(len(self.con_denuncias(P, [self.denuncia("autor-ruido"), self.denuncia("autor-ruido", dia=22)])), 1)
        # del propio proponente (no puede tumbar lo suyo con otra identidad: es su propia clave)
        self.assertEqual(len(self.con_denuncias(P, [self.denuncia("autor-carta"), self.denuncia("autor-ruido")])), 1)
        # desde lejos (>300 m) o con el nombre de otro sitio
        self.assertEqual(len(self.con_denuncias(P, [self.denuncia("autor-ruido", donde=(41.66, -4.72)), self.denuncia("autor-tercero", donde=(41.66, -4.72))])), 1)
        self.assertEqual(len(self.con_denuncias(P, [self.denuncia("autor-ruido", nombre="Bar Luna"), self.denuncia("autor-tercero", nombre="Bar Luna")])), 1)
        # anteriores a la última propuesta: quien vuelve a proponer reinicia
        self.assertEqual(len(self.con_denuncias([punto("autor-carta", dia=22)], [self.denuncia("autor-ruido", dia=21), self.denuncia("autor-tercero", dia=21)])), 1)
        # firma falsa o motivo inventado
        mala = self.denuncia("autor-ruido"); mala["motivo"] = "me cae mal"
        self.assertEqual(len(self.con_denuncias(P, [mala, self.denuncia("autor-tercero")])), 1)

    # ---- abuso: un sitio falso no puede sostenerse sin fin (docs/TRABAJOS.md)
    def test_las_fechas_futuras_o_que_no_son_fechas_no_cuentan(self):
        futuro = {**punto("autor-carta"), "fecha": "2099-01-01T00:00:00Z"}
        futuro["firma"] = nucleo.firmar_registro(futuro, nucleo.clave_ejemplo("autor-carta"))
        texto = {**punto("autor-carta"), "fecha": "zzzz"}
        texto["firma"] = nucleo.firmar_registro(texto, nucleo.clave_ejemplo("autor-carta"))
        self.assertEqual(self.poner(futuro, texto), [])
        D = [self.denuncia("autor-ruido"), self.denuncia("autor-tercero")]
        self.assertEqual(self.con_denuncias([punto("autor-carta"), futuro], D), [], "una propuesta de 2099 no blinda el sitio")

    def test_repetir_la_propuesta_no_borra_las_denuncias(self):
        D = [self.denuncia("autor-ruido", dia=20), self.denuncia("autor-tercero", dia=21)]
        self.assertEqual(self.con_denuncias([punto("autor-carta"), punto("autor-carta", dia=22)], D), [], "la misma clave no reinicia")

    def test_cada_persona_nueva_compensa_una_sola_denuncia(self):
        D = [self.denuncia("d1", dia=20), self.denuncia("d2", dia=20)]
        P = [punto("autor-carta")]
        self.assertEqual(len(self.con_denuncias(P + [punto("p2", dia=21)], D)), 1, "otra persona puede devolverlo a la lista")
        self.assertEqual(self.con_denuncias(P + [punto("p2", dia=21)], D + [self.denuncia("d3", dia=22)]), [], "y una denuncia más vuelve a retirarlo")
        # las validaciones ANTERIORES no acumulan crédito: un sitio muy validado que cierra se retira igual, con dos denuncias
        self.assertEqual(self.con_denuncias(P + [punto(f"v{i}") for i in range(6)], D), [])

    def test_repetir_no_desplaza_el_pin(self):
        l = self.poner(punto("autor-carta"), punto("autor-ruido"), *[punto("autor-ruido", lat=41.6531, dia=20 + i) for i in range(3)])
        self.assertAlmostEqual(l[0]["lat"], 41.6521, places=5)

    def test_cupo_de_sitios_sin_validar_por_zona(self):
        antes, nodo.MAX_SIN_VALIDAR = nodo.MAX_SIN_VALIDAR, 3
        try:
            falsos = [punto("autor-carta", nombre=f"Falso {i}", dia=10 + i) for i in range(6)]
            l = self.poner(*falsos, punto("autor-carta", dia=20), punto("autor-ruido", dia=21))
            self.assertEqual([p["nombre"] for p in l], ["Bar Sol", "Falso 0", "Falso 1", "Falso 2"], "el validado, primero y fuera del cupo")
        finally:
            nodo.MAX_SIN_VALIDAR = antes

    # ---- mover el pin (kind 7778)
    def mover(self, rol, nueva=(41.6524, -4.7240), donde=None, dia=21, nombre="Bar Sol"):
        r = {"version_nucleo": "0.2", "nombre": nombre, "lat": 41.6521, "lon": -4.7243, "nueva_lat": nueva[0], "nueva_lon": nueva[1],
             "ubicacion_autor": {"lat": (donde or nueva)[0], "lon": (donde or nueva)[1]}, "autor": nucleo.pub_ejemplo(rol), "fecha": f"2026-12-{dia}T10:00:00Z"}
        r["firma"] = nucleo.firmar_registro(r, nucleo.clave_ejemplo(rol))
        return r

    def con_movimientos(self, props, movs):
        ds.EVENTOS[:] = [evento(r, i + 1) for i, r in enumerate(props)] + [{**evento(r, 100 + i), "kind": 7778} for i, r in enumerate(movs)]
        nodo._CACHE_PUNTOS["n"] = -1
        return nodo.puntos_red()

    def test_mover_el_pin_exige_dos_personas_que_coincidan(self):
        P = [punto("autor-carta")]
        una = self.con_movimientos(P, [self.mover("autor-ruido")])[0]
        self.assertAlmostEqual(una["lat"], 41.6521, places=5, msg="con una sola propuesta no se mueve")
        dos = self.con_movimientos(P, [self.mover("autor-ruido"), self.mover("autor-tercero", nueva=(41.65242, -4.72402))])[0]
        self.assertAlmostEqual(dos["lat"], 41.65241, places=4)

    def test_mover_el_pin_casos_que_no_cuentan(self):
        P = [punto("autor-carta")]
        # misma persona dos veces
        self.assertAlmostEqual(self.con_movimientos(P, [self.mover("autor-ruido"), self.mover("autor-ruido", dia=22)])[0]["lat"], 41.6521, places=5)
        # no coinciden (>40 m entre sí)
        self.assertAlmostEqual(self.con_movimientos(P, [self.mover("autor-ruido"), self.mover("autor-tercero", nueva=(41.6530, -4.7240))])[0]["lat"], 41.6521, places=5)
        # quien propone estaba lejos (>50 m) de la nueva posición
        self.assertAlmostEqual(self.con_movimientos(P, [self.mover("autor-ruido", donde=(41.66, -4.72)), self.mover("autor-tercero", donde=(41.66, -4.72))])[0]["lat"], 41.6521, places=5)
        # anteriores a la última propuesta del sitio
        self.assertAlmostEqual(self.con_movimientos([punto("autor-carta", dia=22)], [self.mover("autor-ruido"), self.mover("autor-tercero")])[0]["lat"], 41.6521, places=5)
        # más de 500 m: sería otro sitio
        lejos = (41.66, -4.7243)
        self.assertAlmostEqual(self.con_movimientos(P, [self.mover("autor-ruido", nueva=lejos), self.mover("autor-tercero", nueva=lejos)])[0]["lat"], 41.6521, places=5)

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


class Curada(unittest.TestCase):
    SK = nucleo.clave_ejemplo("curador-puntos")

    def setUp(self):
        self.antes = (list(ds.EVENTOS), ds.PUNTOS["lista"], ds.PUNTOS["curada"], ds.PUNTOS["extra"])
        self.dir = tempfile.TemporaryDirectory()
        ds.LISTAS.clear()

    def tearDown(self):
        ds.EVENTOS[:], ds.PUNTOS["lista"], ds.PUNTOS["curada"], ds.PUNTOS["extra"] = self.antes[0], self.antes[1], self.antes[2], self.antes[3]
        nodo._CACHE_PUNTOS["n"] = -1
        ds.LISTAS.clear()
        self.dir.cleanup()

    def lista(self, puntos, sk=None):
        l = flp.construir(puntos, "Prueba", "© colaboradores de OpenStreetMap (ODbL)", sk or self.SK)
        f = Path(self.dir.name) / "lista.json"
        f.write_text(json.dumps(l), encoding="utf-8")
        return f, l

    def test_solo_si_el_curador_esta_suscrito_y_la_firma_vale(self):
        f, l = self.lista([{"nombre": "Bar Sol", "lat": 41.6521, "lon": -4.7243, "tareas": ["carta"]}])
        pub = l["curador"]
        self.assertEqual(ds.cargar_lista_curada(f, [pub]), 1)
        with self.assertRaises(ValueError):
            ds.cargar_lista_curada(f, ["ab" * 32])
        l["puntos"][0]["nombre"] = "Otro"
        f.write_text(json.dumps(l), encoding="utf-8")
        with self.assertRaises(ValueError):
            ds.cargar_lista_curada(f, [pub])

    def test_la_curada_gana_a_la_red_y_a_la_semilla_y_cerrado_retira(self):
        f, l = self.lista([{"nombre": "Bar Sol", "lat": 41.6522, "lon": -4.7244, "tareas": ["carta", "horario"]},
                           {"nombre": "Casa Cerrada", "lat": 41.653, "lon": -4.725, "tareas": [], "cerrado": True}])
        ds.cargar_lista_curada(f, [l["curador"]])
        ds.PUNTOS["lista"] = [{"nombre": "bar SOL", "lat": 41.6521, "lon": -4.7243, "tareas": ["abierto"], "g": ds._gh(41.6521, -4.7243, 8)},
                              {"nombre": "Casa Cerrada", "lat": 41.653, "lon": -4.725, "tareas": ["carta"], "g": ds._gh(41.653, -4.725, 8)},
                              {"nombre": "Otro Sitio", "lat": 41.652, "lon": -4.724, "tareas": ["carta"], "g": ds._gh(41.652, -4.724, 8)}]
        ds.EVENTOS[:] = [evento(punto("autor-carta"), 1), evento(punto("autor-ruido"), 2)]
        nodo._CACHE_PUNTOS["n"] = -1
        ds.PUNTOS["extra"] = nodo.puntos_red
        res = {p["nombre"]: p["tareas"] for p in ds.puntos_de(["ezksu"])}
        self.assertEqual(res, {"Bar Sol": ["carta", "horario"], "Otro Sitio": ["carta"]}, "la curada manda; la cerrada desaparece en todas las fuentes")

    def test_herramienta_de_semilla_y_firma_encajan(self):
        import semilla_puntos as sp
        puntos = sp.convertir({"elements": [{"type": "node", "lat": 41.65, "lon": -4.72, "tags": {"name": "Súper X", "shop": "supermarket"}}]})
        f, l = self.lista(puntos)
        self.assertEqual(ds.cargar_lista_curada(f, [l["curador"]]), 1)
        self.assertEqual(ds.PUNTOS["curada"][0]["tareas"], ["precio", "oferta", "horario", "contacto"])
        import jsonschema
        esquema = json.loads((AQUI.parent / "schemas/listapuntos.schema.json").read_text(encoding="utf-8"))
        jsonschema.validate(l, esquema)


if __name__ == "__main__":
    unittest.main()
