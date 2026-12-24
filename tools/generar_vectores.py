#!/usr/bin/env python3
"""Genera vectores/nucleo.v1.json: vectores de prueba del JSON canónico, el id y la firma, para cualquier lenguaje.

    python tools/generar_vectores.py              # reescribe el archivo
    python tools/generar_vectores.py --comprobar  # sale con 1 si no coincide con lo que se generaría

Lo canónico esperado está ESCRITO A MANO aquí (con las reglas de RFC 8785 delante), no calculado: si tools/nucleo.py se
equivocara, el generador falla en vez de dar por bueno su error. Los ids y las firmas sí se calculan, y los comprueba después
una implementación distinta (JavaScript con noble, app/test/vectores.test.mjs).
"""
import hashlib
import json
import struct
import sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(RAIZ / "tools"))
import bip340  # noqa: E402
import nucleo  # noqa: E402

SALIDA = RAIZ / "vectores" / "nucleo.v1.json"

# (nombre, texto JSON de entrada, texto canónico esperado)
CANONICO = [
    ("objeto vacío", "{}", "{}"),
    ("lista vacía", "[ ]", "[]"),
    ("literales", "[ true , false , null ]", "[true,false,null]"),
    ("espacios y orden", '{\n  "b" : 1,\t"a" : [ 1 , 2 ]\r\n}', '{"a":[1,2],"b":1}'),
    ("el orden de una lista se conserva", "[3,1,2]", "[3,1,2]"),
    ("claves anidadas", '{"z":{"b":1,"a":2},"a":[{"d":1,"c":2}]}', '{"a":[{"c":2,"d":1}],"z":{"a":2,"b":1}}'),
    ("claves con aspecto de número: orden de texto, no numérico", '{"10":1,"9":2,"1":3,"-1":4}', '{"-1":4,"1":3,"10":1,"9":2}'),
    ("mayúsculas antes que minúsculas y prefijo antes que la larga", '{"ab":1,"a":2,"B":3,"":4}', '{"":4,"B":3,"a":2,"ab":1}'),
    ("orden por unidades UTF-16, no por punto de código (ejemplo de RFC 8785)",
     '{"\\u20ac":"Euro","\\r":"CR","\\ufb33":"Dalet","1":"Uno","\\ud83d\\ude00":"Cara","\\u0080":"Control","\\u00f6":"O"}',
     '{"\\r":"CR","1":"Uno","\u0080":"Control","\u00f6":"O","\u20ac":"Euro","\U0001f600":"Cara","\ufb33":"Dalet"}'),
    ("claves especiales de JavaScript", '{"constructor":1,"__proto__":{"b":1,"a":2},"toJSON":3}', '{"__proto__":{"a":2,"b":1},"constructor":1,"toJSON":3}'),
    ("escapes innecesarios se deshacen", '"\\u0041\\/\\u00e1\\u20ac"', '"A/\u00e1\u20ac"'),
    ("escapes obligatorios", '"\\u0008\\u0009\\u000a\\u000c\\u000d\\u0022\\u005c"', '"\\b\\t\\n\\f\\r\\"\\\\"'),
    ("otros caracteres de control: \\u00xx en minúsculas", '"\\u0000\\u001F\\u000B"', '"\\u0000\\u001f\\u000b"'),
    ("U+007F, U+2028 y U+2029 van tal cual", '"\\u007f\\u2028\\u2029"', '"\u007f\u2028\u2029"'),
    ("no se normaliza Unicode: precompuesta", '"\\u00e9"', '"\u00e9"'),
    ("no se normaliza Unicode: descompuesta (otro id que la anterior)", '"e\\u0301"', '"e\u0301"'),
    ("fuera del plano básico", '"\\ud83c\\uddea\\ud83c\\uddf8 \\ud835\\udd38"', '"\U0001f1ea\U0001f1f8 \U0001d538"'),
    ("texto con aspecto de número sigue siendo texto", '["1.0","1e2"]', '["1.0","1e2"]'),
]

# (texto JSON de entrada, texto canónico esperado). RFC 8785 = Number::toString de ECMAScript.
NUMEROS = [
    ("0", "0"), ("-0", "0"), ("-0.0", "0"), ("0e10", "0"), ("1.0", "1"), ("3.50", "3.5"), ("1E2", "100"), ("1e+2", "100"), ("100e-2", "1"),
    ("-1.5", "-1.5"), ("0.1", "0.1"), ("0.30000000000000004", "0.30000000000000004"), ("9.95", "9.95"), ("41.652", "41.652"), ("-4.724", "-4.724"),
    ("0.000001", "0.000001"), ("0.0000001", "1e-7"), ("1.5e-7", "1.5e-7"), ("0.00000012345", "1.2345e-7"), ("1e-27", "1e-27"),
    ("5e-324", "5e-324"), ("4.9406564584124654e-324", "5e-324"), ("2.2250738585072014e-308", "2.2250738585072014e-308"), ("1e-400", "0"),
    ("333333333.33333329", "333333333.3333333"), ("2251799813685249.5", "2251799813685249.5"), ("4503599627370497.5", "4503599627370498"), ("123456789012.345678", "123456789012.34567"),
    ("0.1000000000000000055511151231257827", "0.1"), ("9007199254740991", "9007199254740991"), ("-9007199254740991", "-9007199254740991"),
    ("9007199254740991.0", "9007199254740991"), ("9.007199254740991e15", "9007199254740991"),
]

# (nombre, texto, motivo). Todo esto debe dar error: al leerlo o al canonizarlo, da igual en cuál de los dos pasos.
INVALIDOS = [
    ("entero 2^53", '{"x":9007199254740992}', "entero_no_seguro"),
    ("entero 2^53+1: un double lo lee como 2^53", '{"x":9007199254740993}', "entero_no_seguro"),
    ("entero -2^53", '{"x":-9007199254740992}', "entero_no_seguro"),
    ("2^53 escrito como decimal", '{"x":9007199254740992.0}', "entero_no_seguro"),
    ("1e21: RFC 8785 lo admite, Moondo no", '{"x":1e21}', "entero_no_seguro"),
    ("entero enorme", '{"x":123456789012345678901234567890}', "entero_no_seguro"),
    ("desborda a infinito", '{"x":1e400}', "numero_no_finito"),
    ("NaN", '{"x":NaN}', "numero_no_finito"),
    ("Infinity", '{"x":-Infinity}', "numero_no_finito"),
    ("sustituto alto aislado en un valor", '{"x":"a\\ud800"}', "utf16_aislado"),
    ("sustituto bajo aislado en un valor", '{"x":"\\udc00a"}', "utf16_aislado"),
    ("sustitutos en orden inverso", '{"x":"\\ude00\\ud83d"}', "utf16_aislado"),
    ("sustituto aislado en una clave", '{"\\ud800":1}', "utf16_aislado"),
    ("sustituto aislado en una clave anidada", '[{"a":{"\\udfff":1}}]', "utf16_aislado"),
    ("clave duplicada", '{"a":1,"a":2}', "clave_duplicada"),
    ("clave duplicada escrita con escapes", '{"a":1,"\\u0061":2}', "clave_duplicada"),
    ("clave duplicada anidada", '{"x":{"a":1,"a":1}}', "clave_duplicada"),
    ("coma final", '{"a":1,}', "json_invalido"),
    ("cero a la izquierda", '{"a":01}', "json_invalido"),
    ("signo más", '{"a":+1}', "json_invalido"),
    ("decimal sin parte entera", '{"a":.5}', "json_invalido"),
    ("decimal sin fracción", '{"a":1.}', "json_invalido"),
    ("comillas simples", "{'a':1}", "json_invalido"),
    ("salto de línea sin escapar", '"a\nb"', "json_invalido"),
    ("basura detrás", '{"a":1} x', "json_invalido"),
    ("texto vacío", "", "json_invalido"),
]


def leer(texto):
    """Lector estricto: además de lo que rechaza json.loads, claves duplicadas."""
    return json.loads(texto, object_pairs_hook=nucleo.sin_claves_duplicadas)


def _canonico(nombre, texto, esperado):
    obtenido = nucleo.canonico(leer(texto))
    if obtenido != esperado:
        raise SystemExit(f"{nombre}: tools/nucleo.py da {obtenido!r} y se esperaba {esperado!r}")
    b = esperado.encode("utf-8")
    return {"nombre": nombre, "json": texto, "canonico": esperado, "utf8_hex": b.hex(), "sha256": hashlib.sha256(b).hexdigest()}


def _numero(texto, esperado):
    v = _canonico(texto, texto, esperado)
    return {"json": texto, "ieee754_hex": struct.pack(">d", float(leer(texto))).hex(), "canonico": v["canonico"]}


def _registros():
    """Registro -> bytes canónicos -> id -> firma, con el JSON de entrada desordenado y con números escritos de otra forma."""
    sk = nucleo.clave_ejemplo("vectores")
    pub = nucleo.pub_ejemplo("vectores")
    aux = bytes(range(32))
    minimo = '{"autor":"%s","x":1}' % pub
    raro = ('{ "version_nucleo":"0.2", "tipo":"carta.restaurante", "autor":"%s",\n  "ubicacion":{"nombre":"Caf\\u00e9 \\ud83c\\udf66 del Ni\\u00f1o","lon":-4.7240,"lat":41.652,"precision_m":1.0e2},'
            '\n  "datos":{"moneda":"EUR","items":[{"precio":3.50,"nombre":"Helado"},{"nombre":"\\"Agua\\" 50 cl","precio":1.0}]},\n  "etiquetas":[], "\\ufb33":1, "\\ud83d\\ude00":2 }') % pub
    anidada = '{"autor":"%s","datos":{"firma":"esta NO se quita: solo la del primer nivel"}}' % pub
    out = []
    for nombre, texto, excluir in (("mínimo", minimo, "firma"), ("completo, desordenado y con Unicode", raro, "firma"), ("campo firma anidado", anidada, "firma"),
                                   ("retirada: se excluye 'emisores', no 'firma'", '{"motivo":"error","firma":"x","fecha":"2026-12-20T10:00:00Z"}', "emisores")):
        r = leer(texto)
        id_ = nucleo.id_registro(r, excluir)
        firmas = [bip340.firmar(bytes.fromhex(id_), sk, a).hex() for a in (bytes(32), aux)]
        lista = {"firma": firmas[0]} if excluir == "firma" else {"emisores": [{"clave": pub, "firma": firmas[0]}]}
        out.append({"nombre": nombre, "json": texto, "excluir": excluir, "canonico": nucleo.canonico(r), "id": id_, "clave_secreta": sk.hex(), "clave_publica": pub,
                    "firmas": [{"aux": bytes(32).hex(), "firma": firmas[0]}, {"aux": aux.hex(), "firma": firmas[1]}],
                    "json_firmado": json.dumps({**r, **lista}, ensure_ascii=True)})
    return out


def _verificacion(registros):
    """Pares (registro, clave, firma) con el resultado que debe dar la comprobación."""
    base = registros[1]
    r, pub, firma, id_ = leer(base["json"]), base["clave_publica"], base["firmas"][0]["firma"], base["id"]
    cambiado = {**r, "etiquetas": ["x"]}
    otro = nucleo.pub_ejemplo("otra-clave")
    rx, s = firma[:64], int(firma[64:], 16)
    p, n = bip340.P, bip340.N
    con_firma = bip340.firmar(bytes.fromhex(nucleo.id_registro({**r, "firma": firma}, excluir="nada")), nucleo.clave_ejemplo("vectores")).hex()
    no_curva = next(x for x in range(1, 100) if bip340._lift_x(x) is None)
    casos = [
        ("válida", r, pub, firma, True),
        ("válida con otro aux: la firma cambia, el id no", r, pub, base["firmas"][1]["firma"], True),
        ("válida: el campo 'firma' que lleve el registro no cuenta", {**r, "firma": "cualquier cosa"}, pub, firma, True),
        ("un dato cambiado", cambiado, pub, firma, False),
        ("clave de otra persona", r, otro, firma, False),
        ("firma del registro CON el campo firma dentro", r, pub, con_firma, False),
        ("s negada (N - s)", r, pub, rx + f"{n - s:064x}", False),
        ("s = 0", r, pub, rx + "00" * 32, False),
        ("s >= N (s + N no cabe; se usa N)", r, pub, rx + f"{n:064x}", False),
        ("r = 0", r, pub, "00" * 32 + firma[64:], False),
        ("r >= P", r, pub, f"{p:064x}" + firma[64:], False),
        ("clave que no está en la curva", r, f"{no_curva:064x}", firma, False),
        ("clave >= P", r, f"{p + 1:064x}", firma, False),
        ("hex en mayúsculas en la clave: una sola codificación por clave", r, pub.upper(), firma, False),
        ("hex en mayúsculas en la firma", r, pub, firma.upper(), False),
        ("salto de línea tras la clave", r, pub + "\n", firma, False),
        ("salto de línea tras la firma", r, pub, firma + "\n", False),
        ("espacio tras la firma", r, pub, firma + " ", False),
        ("clave comprimida de 33 bytes", r, "02" + pub, firma, False),
        ("firma de 63 bytes", r, pub, firma[:-2], False),
        ("firma vacía", r, pub, "", False),
    ]
    out = []
    for nombre, reg, clave, f, vale in casos:
        if nucleo.firma_valida(reg, clave, f) is not vale:
            raise SystemExit(f"firma «{nombre}»: tools/nucleo.py no da {vale}")
        out.append({"nombre": nombre, "json": json.dumps(reg, ensure_ascii=True), "clave_publica": clave, "firma": f, "valida": vale})
    assert nucleo.id_registro(r) == id_
    return out


# Vectores 0 y 1 publicados con el BIP-340: atan la implementación a la especificación y no solo a sí misma.
BIP340 = [
    {"clave_secreta": "00" * 31 + "03", "clave_publica": "f9308a019258c31049344f85f89d5229b531c845836f99b08601f113bce036f9", "aux": "00" * 32, "mensaje": "00" * 32,
     "firma": "e907831f80848d1069a5371b402410364bdf1c5f8307b0084c55f1ce2dca821525f66a4a85ea8b71e482a74f382d2ce5ebeee8fdb2172f477df4900d310536c0"},
    {"clave_secreta": "b7e151628aed2a6abf7158809cf4f3c762e7160f38b4da56a784d9045190cfef", "clave_publica": "dff1d77f2a671c5f36183726db2341be58feae1da2deced843240f7b502ba659",
     "aux": "00" * 31 + "01", "mensaje": "243f6a8885a308d313198a2e03707344a4093822299f31d0082efa98ec4e6c89",
     "firma": "6896bd60eeae296db48a229ff71dfe071bde413e6d43f917dc8dcf8c78de33418906d11ac976abccb20b091292bff4ea897efcb639ea871cfa95f6de339e4b0a"},
]


def construir():
    for v in BIP340:
        b = {k: bytes.fromhex(x) for k, x in v.items()}
        if bip340.clave_publica(b["clave_secreta"]) != b["clave_publica"] or bip340.firmar(b["mensaje"], b["clave_secreta"], b["aux"]) != b["firma"]:
            raise SystemExit("tools/bip340.py no reproduce los vectores del BIP-340")
    for nombre, texto, _ in INVALIDOS:
        try:
            nucleo.canonico(leer(texto))
        except ValueError:  # JSONDecodeError también lo es
            continue
        raise SystemExit(f"«{nombre}» debería dar error")
    registros = _registros()
    return {
        "version": 1,
        "descripcion": "Vectores de prueba del núcleo de Moondo: JSON canónico (RFC 8785 con las restricciones de vectores/README.md), id = SHA-256 y firma BIP-340. Los campos 'json' son TEXTO: hay que pasarlos por el lector de JSON de cada lenguaje. Claves públicas de prueba: no usar.",
        "licencia": "Apache-2.0",
        "canonico": [_canonico(*c) for c in CANONICO],
        "numeros": [_numero(*c) for c in NUMEROS],
        "invalidos": [{"nombre": n, "json": t, "motivo": m} for n, t, m in INVALIDOS],
        "bip340": BIP340,
        "registros": registros,
        "firmas": _verificacion(registros),
    }


def texto():
    return json.dumps(construir(), ensure_ascii=True, indent=1) + "\n"  # solo ASCII: ningún editor ni git puede alterar un carácter


if __name__ == "__main__":
    t = texto()
    if "--comprobar" in sys.argv:
        ok = SALIDA.exists() and SALIDA.read_text(encoding="ascii") == t
        print("OK    vectores/nucleo.v1.json al día" if ok else "ERROR vectores/nucleo.v1.json no coincide: python tools/generar_vectores.py")
        sys.exit(not ok)
    SALIDA.parent.mkdir(exist_ok=True)
    SALIDA.write_text(t, encoding="ascii", newline="\n")
    print(f"escrito {SALIDA.relative_to(RAIZ)}")
