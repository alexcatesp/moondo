#!/usr/bin/env python3
"""Pruebas de regresión: casos negativos del validador y de los algoritmos de referencia.

    python3 tools/test_referencia.py
Cada caso de integración copia el repositorio a una carpeta temporal, lo altera y comprueba
que tools/validar.py FALLA (código distinto de 0).
"""
import json
import shutil
import subprocess
import sys
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
RAIZ = HERE.parent
sys.path.insert(0, str(HERE))
import confianza  # noqa: E402
import nucleo  # noqa: E402
import privacidad  # noqa: E402

AHORA = datetime(2027, 1, 25, tzinfo=timezone.utc)


def leer(ruta):
    return json.loads(Path(ruta).read_text(encoding="utf-8"))


def escribir(ruta, d):
    Path(ruta).write_text(json.dumps(d, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def firmado(registro, rol, campo_clave, excluir="firma"):
    r = dict(registro)
    r[campo_clave] = nucleo.pub_ejemplo(rol)
    r["firma"] = nucleo.firmar_registro(r, nucleo.clave_ejemplo(rol), excluir)
    return r


class Integracion(unittest.TestCase):
    def correr(self, mutar, volver_a_firmar=True):
        with tempfile.TemporaryDirectory() as tmp:
            copia = Path(tmp) / "repo"
            shutil.copytree(RAIZ, copia, ignore=shutil.ignore_patterns(".git", "__pycache__"))
            mutar(copia)
            if volver_a_firmar:
                subprocess.run([sys.executable, str(copia / "tools/firmar_ejemplos.py")], check=True, capture_output=True)
            return subprocess.run([sys.executable, str(copia / "tools/validar.py")], capture_output=True, text=True).returncode

    def test_base_valida(self):
        self.assertEqual(self.correr(lambda r: None), 0)

    def test_fecha_con_formato_invalido(self):
        def m(r):
            p = r / "examples/verificacion-corroboracion.json"
            d = leer(p); d["fecha"] = "ayer por la tarde"; escribir(p, d)
        self.assertNotEqual(self.correr(m, False), 0)

    def test_medicion_en_modulo_sin_bloque(self):
        def m(r):
            p = r / "modulos/ambiente.ruido.v1.json"
            d = leer(p); d.pop("medicion"); escribir(p, d)
        self.assertNotEqual(self.correr(m), 0)

    def test_incertidumbre_negativa(self):
        def m(r):
            p = r / "examples/evidencia-ruido.json"
            d = leer(p); d["metodo_obtencion"]["incertidumbre"]["leq_db"] = -1; escribir(p, d)
        self.assertNotEqual(self.correr(m), 0)

    def test_corroborante_lejano_se_ignora(self):
        def m(r):
            p = r / "examples/evidencia-desperfecto-corroboracion.json"
            d = leer(p); d["ubicacion"]["lat"] = 41.7; escribir(p, d)
        self.assertNotEqual(self.correr(m), 0)

    def test_moderador_duplicado_no_suma_dos_veces(self):
        def m(r):
            p = r / "examples/retirada-ejemplo.json"
            d = leer(p); d["emisores"][1] = dict(d["emisores"][0]); escribir(p, d)
        self.assertNotEqual(self.correr(m, False), 0)

    def test_claves_duplicadas_en_json(self):
        def m(r):
            p = r / "examples/estado-resuelto.json"
            t = p.read_text(encoding="utf-8").replace('"estado": "resuelto",', '"estado": "resuelto", "estado": "recibido",')
            p.write_text(t, encoding="utf-8")
        self.assertNotEqual(self.correr(m, False), 0)


class Confianza(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cargar = lambda n: leer(RAIZ / "examples" / n)
        cls.desp = cargar("evidencia-desperfecto.json")
        cls.mod = leer(RAIZ / "modulos/urbano.desperfecto.v1.json")
        cls.otro_mod = leer(RAIZ / "modulos/otro.v1.json")
        cls.carta_mod = leer(RAIZ / "modulos/carta.restaurante.v1.json")
        cls.lista = cargar("reconocimiento-ayuntamiento.json")
        cls.raiz = {nucleo.pub_ejemplo("raiz-confianza")}
        cls.vigentes = confianza.listas_vigentes([cls.lista], cls.raiz)

    def estado(self, estado, rol, fecha, fuente):
        e = {"version_nucleo": "0.2", "evidencia_sha256": nucleo.id_registro(self.desp), "estado": estado,
             "emisor": "", "fuente": fuente, "fecha": fecha, "firma": ""}
        return firmado(e, rol, "emisor")

    def test_lista_no_suscrita_no_concede_nada(self):
        self.assertEqual(confianza.listas_vigentes([self.lista], {nucleo.pub_ejemplo("intruso")}), [])

    def test_lista_con_firma_alterada_se_descarta(self):
        mala = dict(self.lista, titulo="otro titulo")
        self.assertEqual(confianza.listas_vigentes([mala], self.raiz), [])

    def test_lista_mas_reciente_revoca(self):
        nueva = dict(self.lista, entradas=[], fecha="2026-12-30T00:00:00Z")
        nueva = firmado(nueva, "raiz-confianza", "emisor")
        vig = confianza.listas_vigentes([self.lista, nueva], self.raiz)
        self.assertFalse(confianza.clave_reconocida(nucleo.pub_ejemplo("ayuntamiento"), "oficial", self.desp, vig, AHORA))

    def test_oficial_sin_bbox_no_vale(self):
        lista = dict(self.lista, entradas=[{"clave": "a" * 64, "rol": "oficial", "entidad": "x", "ambito": {}}])
        self.assertFalse(confianza.clave_reconocida("a" * 64, "oficial", self.desp, [lista], AHORA))

    def test_moderador_con_hasta_vencido(self):
        lista = dict(self.lista, entradas=[{"clave": "b" * 64, "rol": "moderador", "entidad": "x", "hasta": "2020-01-01T00:00:00Z"}])
        self.assertFalse(confianza.moderador_reconocido("b" * 64, [lista], AHORA))

    def test_estado_futuro_se_ignora(self):
        futuro = self.estado("resuelto", "ayuntamiento", "2099-01-01T00:00:00Z", "oficial")
        self.assertEqual(confianza.estado_vigente(self.desp, [futuro], self.mod, self.vigentes, AHORA), (None, None))

    def test_estado_fuera_de_vocabulario_se_ignora(self):
        raro = self.estado("inventado", "ayuntamiento", "2027-01-01T00:00:00Z", "oficial")
        self.assertEqual(confianza.estado_vigente(self.desp, [raro], self.mod, self.vigentes, AHORA), (None, None))

    def test_oficial_no_reconocido_cuenta_como_ciudadano(self):
        e = self.estado("resuelto", "intruso", "2027-01-01T00:00:00Z", "oficial")
        self.assertEqual(confianza.estado_vigente(self.desp, [e], self.mod, self.vigentes, AHORA), ("resuelto", "ciudadana"))

    def test_ultimo_por_fecha_gana_incluso_a_un_oficial(self):
        # Decisión de diseño documentada en docs/CONFIANZA.md: el último por fecha manda; el consumidor ve la fuente.
        of = self.estado("resuelto", "ayuntamiento", "2027-01-01T00:00:00Z", "oficial")
        ci = self.estado("comunicado", "autor-desperfecto", "2027-01-02T00:00:00Z", "ciudadana")
        self.assertEqual(confianza.estado_vigente(self.desp, [of, ci], self.mod, self.vigentes, AHORA), ("comunicado", "ciudadana"))

    def test_empate_de_fecha_prefiere_oficial(self):
        of = self.estado("resuelto", "ayuntamiento", "2027-01-01T00:00:00Z", "oficial")
        ci = self.estado("comunicado", "autor-desperfecto", "2027-01-01T00:00:00Z", "ciudadana")
        for orden in ([of, ci], [ci, of]):
            self.assertEqual(confianza.estado_vigente(self.desp, orden, self.mod, self.vigentes, AHORA), ("resuelto", "oficial"))

    def test_verificador_que_cambia_de_opinion_cuenta_una_vez(self):
        base = {"version_nucleo": "0.2", "evidencia_sha256": nucleo.id_registro(self.desp), "verificador": "", "metodo": "comprobacion_maquina",
                "fecha": "2026-12-19T00:00:00Z", "firma": ""}
        a = firmado(dict(base, resultado="confirma"), "verificador", "verificador")
        b = firmado(dict(base, resultado="contradice", fecha="2026-12-20T00:00:00Z"), "verificador", "verificador")
        s = confianza.calcular(self.desp, [a, b], [], {}, self.vigentes, self.mod, AHORA)
        self.assertEqual((s["desglose"]["comprobaciones_automaticas_confirman"], s["desglose"]["contradicciones"]), (0, 1))

    def test_riesgo_autodeclarado_no_relaja_el_modulo(self):
        otro = leer(RAIZ / "examples/evidencia-arbol-navidad.json")
        otro["privacidad"]["riesgo"] = "bajo"
        self.assertEqual(privacidad.riesgo_efectivo(otro, self.otro_mod), "medio")
        self.assertEqual(privacidad.estado_revision(otro, self.otro_mod, [], AHORA), "pendiente")

    def test_pii_detectada_sube_el_riesgo(self):
        carta = leer(RAIZ / "examples/evidencia-carta.json")
        carta["privacidad"]["pii_detectado"]["caras"] = 3
        self.assertEqual(privacidad.riesgo_efectivo(carta, self.carta_mod), "medio")

    def test_empate_de_revision_gana_la_no_segura(self):
        ev = leer(RAIZ / "examples/evidencia-arbol-navidad.json")
        base = {"version_nucleo": "0.2", "evidencia_sha256": nucleo.id_registro(ev), "revisor": "", "fecha": "2026-12-18T18:00:00Z", "firma": ""}
        ok = firmado(dict(base, veredicto="seguro"), "revisor-1", "revisor")
        mal = firmado(dict(base, veredicto="no_seguro", motivos=["otro"]), "revisor-1", "revisor")
        for orden in ([ok, mal], [mal, ok]):
            self.assertEqual(privacidad.estado_revision(ev, self.otro_mod, orden, AHORA), "bloqueada")


class Canonico(unittest.TestCase):
    def test_enteros_y_decimales_ordinarios(self):
        self.assertEqual(nucleo.canonico({"b": 3.0, "a": [1, 0.5]}), '{"a":[1,0.5],"b":3}')

    def test_rechazos(self):
        for malo in ({"x": 1e-7}, {"x": 1e21}, {"x": 2 ** 53 + 1}, {"x": float("nan")}, {"x": "\ud800"}):
            with self.assertRaises(ValueError, msg=repr(malo)):
                nucleo.canonico(malo)

    def test_orden_de_claves_utf16(self):
        # U+FF5E (BMP alto) frente a U+1F600 (par sustituto D83D): en UTF-16 el emoji va primero.
        self.assertEqual(nucleo.canonico({"\uff5e": 1, "\U0001f600": 2}), '{"\U0001f600":2,"\uff5e":1}')

    def test_hex_no_canonico_no_firma(self):
        r = leer(RAIZ / "examples/estado-resuelto.json")
        self.assertTrue(nucleo.firma_valida(r, r["emisor"], r["firma"]))
        self.assertFalse(nucleo.firma_valida(r, r["emisor"].upper(), r["firma"]))


if __name__ == "__main__":
    unittest.main(verbosity=1)
