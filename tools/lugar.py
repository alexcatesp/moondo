"""Identificador de lugar (issue #2, docs/LUGARES.md): `geohash de 8 caracteres : nombre normalizado`.

Misma lógica y mismos vectores (tools/lugar_vectores.json) que app/js/lugar.js. Vive en la capa de consulta, no en el
esquema. Los duplicados se unen con registros `fusion` firmados que valen cuando ≥ umbral autores distintos declaran el
mismo par."""
import re
import unicodedata

B32 = "0123456789bcdefghjkmnpqrstuvwxyz"
LARGO_LUGAR = 8
PATRON = re.compile(r"^[0-9bcdefghjkmnpqrstuvwxyz]{8}:[^:]*\Z")


def normalizar_nombre(s):
    """Minúsculas, sin tildes ni signos y sin espacios sobrantes."""
    s = unicodedata.normalize("NFD", str(s or ""))
    s = "".join(c for c in s if not unicodedata.category(c).startswith("M")).lower()
    return " ".join("".join(c if c.isalnum() else " " for c in s).split())


def geohash(lat, lon, largo=LARGO_LUGAR):
    s, n, o, e = -90.0, 90.0, -180.0, 180.0
    par, bit, ch, out = True, 0, 0, ""
    while len(out) < largo:
        if par:
            m = (o + e) / 2
            if lon >= m:
                ch, o = ch * 2 + 1, m
            else:
                ch, e = ch * 2, m
        else:
            m = (s + n) / 2
            if lat >= m:
                ch, s = ch * 2 + 1, m
            else:
                ch, n = ch * 2, m
        par = not par
        bit += 1
        if bit == 5:
            out += B32[ch]
            bit = ch = 0
    return out


def decodificar(gh):
    s, n, o, e = -90.0, 90.0, -180.0, 180.0
    par = True
    for c in gh:
        v = B32.index(c)
        for b in range(4, -1, -1):
            bit = (v >> b) & 1
            if par:
                m = (o + e) / 2
                o, e = (m, e) if bit else (o, m)
            else:
                m = (s + n) / 2
                s, n = (m, n) if bit else (s, m)
            par = not par
    return (s + n) / 2, (o + e) / 2, n - s, e - o


def vecinas(gh):
    """La celda y sus 8 vecinas, sin repetir y en orden de aparición."""
    lat, lon, dlat, dlon = decodificar(gh)
    out = []
    for a in (-1, 0, 1):
        la = lat + a * dlat
        if la > 90 or la < -90:
            continue
        for b in (-1, 0, 1):
            lo = lon + b * dlon
            if lo > 180:
                lo -= 360
            elif lo < -180:
                lo += 360
            g = geohash(min(89.9999999, la), min(179.9999999, lo), len(gh))
            if g not in out:
                out.append(g)
    return out


def id_lugar(lat, lon, nombre):
    return f"{geohash(lat, lon)}:{normalizar_nombre(nombre)}"


def lugar_de(registro):
    u = (registro or {}).get("ubicacion")
    if not u or "lat" not in u or "lon" not in u:
        return None
    return id_lugar(u["lat"], u["lon"], u.get("nombre"))


def celdas_de_lugar(id_):
    return vecinas(id_.split(":")[0])


def es_id_lugar(x):
    return isinstance(x, str) and bool(PATRON.match(x))


def fusionar(fusiones, umbral=2):
    """Devuelve `canonico(id)`: el menor (alfabético) de los lugares unidos por fusiones corroboradas por ≥ umbral autores."""
    por_par = {}
    for f in fusiones or []:
        ls = f.get("lugares") or []
        if len(ls) != 2 or not all(es_id_lugar(x) for x in ls) or ls[0] == ls[1]:
            continue
        por_par.setdefault("|".join(sorted(ls)), set()).add(f.get("autor"))
    padre = {}

    def raiz(x):
        while padre.get(x, x) != x:
            x = padre[x]
        return x

    for k, autores in por_par.items():
        if len(autores) < umbral:
            continue
        a, b = k.split("|")
        ra, rb = raiz(a), raiz(b)
        if ra != rb:
            padre[max(ra, rb)] = min(ra, rb)
    return raiz


def testigos_por_lugar(evidencias, canonico=lambda x: x):
    """Issue #3: testigos distintos por lugar. Las evidencias con la misma clave (la misma sesión de una hora) en un
    lugar cuentan como UN testigo, igual que `confianza.calcular` cuenta una vez a cada autor corroborante."""
    por_lugar = {}
    for e in evidencias:
        l = lugar_de(e)
        if l:
            por_lugar.setdefault(canonico(l), set()).add(e["autor"])
    return {k: len(v) for k, v in por_lugar.items()}
