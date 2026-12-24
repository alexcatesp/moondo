#!/usr/bin/env python3
"""Servidor de DESARROLLO de Moondo: relay Nostr (NIP-01 mínimo), servidor Blossom y la app.

    python3 tools/dev_servidor.py            # app en :8080, relay en :7777, blossom en :7778
                                             # además, TODO por :8080 (/relay y /blossom/) para usar un solo túnel HTTPS
    python3 tools/dev_servidor.py --datos .dev-datos   # persistir eventos y blobs en disco

Todo queda en tu máquina: es lo que usa la app por defecto. No es un nodo de producción:
sin límites, sin moderación y sin autenticación más allá de comprobar firmas.
Requiere: pip install websockets
"""
import argparse
import asyncio
import hashlib
import json
import re
import sys
import threading
import urllib.parse
import time
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

try:
    import websockets
except ImportError:
    sys.exit("Falta el paquete 'websockets' (pip install websockets).")

AQUI = Path(__file__).resolve().parent
sys.path.insert(0, str(AQUI))
import bip340  # noqa: E402

RAIZ = AQUI.parent
MAX_BLOB = 5 * 1024 * 1024
MIME_OK = {"image/webp", "image/jpeg", "image/png", "image/avif", "application/octet-stream"}  # octet-stream: trozos cifrados de imágenes selladas (opacos; se sirven con nosniff y sandbox)  # nada de SVG ni HTML
EVENTOS = []          # lista de eventos aceptados
IDS = set()           # ids ya aceptados (duplicados en O(1))
BLOBS = {}            # sha256 -> (bytes, mime)
DATOS = None          # Path o None


# ------------------------------------------------------------------ Nostr
def id_evento(ev):
    s = json.dumps([0, ev["pubkey"], ev["created_at"], ev["kind"], ev["tags"], ev["content"]], separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(s.encode("utf-8")).hexdigest()


POW = {"bits": 0}  # dificultad mínima (NIP-13) que se exige a los eventos publicados y a las autorizaciones de subida


def ceros_bits(id_hex):
    n = 0
    for c in id_hex:
        v = int(c, 16)
        if v == 0:
            n += 4
            continue
        return n + 4 - v.bit_length()
    return n


def falta_pow(ev):
    """Mensaje «pow: N» si el id del evento no tiene N bits a cero (prueba de trabajo contra el correo basura), o None."""
    return f"pow: {POW['bits']}" if POW["bits"] and ceros_bits(ev["id"]) < POW["bits"] else None


HEX64 = re.compile(r"^[a-f0-9]{64}\Z")
HEX128 = re.compile(r"^[a-f0-9]{128}\Z")
MAX_EVENTOS = 50000


def estructura_valida(ev):
    """Forma exacta de un evento NIP-01: tipos estrictos, para que un evento mal formado no
    pueda romper las consultas de los demás."""
    return (
        isinstance(ev, dict)
        and isinstance(ev.get("id"), str) and HEX64.match(ev["id"])
        and isinstance(ev.get("pubkey"), str) and HEX64.match(ev["pubkey"])
        and isinstance(ev.get("sig"), str) and HEX128.match(ev["sig"])
        and isinstance(ev.get("kind"), int) and not isinstance(ev["kind"], bool) and 0 <= ev["kind"] <= 65535
        and isinstance(ev.get("created_at"), int) and not isinstance(ev["created_at"], bool) and 0 <= ev["created_at"] < 2 ** 40
        and isinstance(ev.get("content"), str)
        and isinstance(ev.get("tags"), list)
        and all(isinstance(t, list) and t and all(isinstance(x, str) for x in t) for t in ev["tags"])
    )


def evento_valido(ev):
    try:
        if not estructura_valida(ev):
            return False
        if ev["id"] != id_evento(ev):
            return False
        return bip340.verificar(bytes.fromhex(ev["id"]), bytes.fromhex(ev["pubkey"]), bytes.fromhex(ev["sig"]))
    except (KeyError, ValueError, TypeError):
        return False


_CLAVES_FILTRO = {"ids", "authors", "kinds", "since", "until", "limit"}


def filtro_valido(f):
    """Tipos estrictos de un filtro NIP-01. Un filtro mal formado guardado en una suscripción haría fallar `coincide`
    al difundir CADA evento nuevo (TypeError en el bucle del que publica), cortando el envío en vivo a todos los demás."""
    if not isinstance(f, dict) or len(f) > 12:
        return False
    for k, v in f.items():
        if k in ("ids", "authors"):
            if not (isinstance(v, list) and len(v) <= 500 and all(isinstance(x, str) and len(x) <= 64 for x in v)):
                return False
        elif k == "kinds":
            if not (isinstance(v, list) and len(v) <= 50 and all(isinstance(x, int) and not isinstance(x, bool) for x in v)):
                return False
        elif k in ("since", "until", "limit"):
            if not (isinstance(v, int) and not isinstance(v, bool) and v >= 0):
                return False
        elif len(k) == 2 and k[0] == "#":
            if not (isinstance(v, list) and len(v) <= 2000 and all(isinstance(x, str) and len(x) <= 256 for x in v)):
                return False
        elif k not in _CLAVES_FILTRO:
            return False
    return True


def coincide(ev, f):
    if "ids" in f and ev["id"] not in f["ids"]:
        return False
    if "authors" in f and ev["pubkey"] not in f["authors"]:
        return False
    if "kinds" in f and ev["kind"] not in f["kinds"]:
        return False
    if "since" in f and ev["created_at"] < f["since"]:
        return False
    if "until" in f and ev["created_at"] > f["until"]:
        return False
    for clave, valores in f.items():
        if clave.startswith("#") and len(clave) == 2:
            etiquetas = {t[1] for t in ev["tags"] if len(t) > 1 and t[0] == clave[1]}
            if not etiquetas & set(valores):
                return False
    return True


async def relay(ws):
    subs = {}  # subid -> [filtros]
    ACTIVOS[ws] = subs
    try:
        async for msg in ws:
            try:
                d = json.loads(msg)
                if d[0] == "EVENT":
                    ev = d[1]
                    if not evento_valido(ev):
                        await ws.send(json.dumps(["OK", ev.get("id", "") if isinstance(ev, dict) and isinstance(ev.get("id"), str) else "", False, "invalid: evento mal formado, firma o id incorrectos"]))
                        continue
                    if len(json.dumps(ev)) > 256 * 1024:
                        await ws.send(json.dumps(["OK", ev["id"], False, "invalid: evento demasiado grande"]))
                        continue
                    if ev["id"] in IDS:
                        await ws.send(json.dumps(["OK", ev["id"], True, "duplicate: ya lo tenía"]))
                        continue
                    if (motivo := falta_pow(ev)):
                        await ws.send(json.dumps(["OK", ev["id"], False, motivo]))
                        continue
                    if GANCHOS["rechazar"] and (motivo := GANCHOS["rechazar"](ev)):
                        await ws.send(json.dumps(["OK", ev["id"], False, "blocked: " + motivo]))
                        continue
                    if len(EVENTOS) >= MAX_EVENTOS:
                        await ws.send(json.dumps(["OK", ev["id"], False, "blocked: relay lleno"]))
                        continue
                    EVENTOS.append(ev)
                    IDS.add(ev["id"])
                    guardar_eventos()
                    if GANCHOS["despues"]:
                        GANCHOS["despues"](ev)
                    await ws.send(json.dumps(["OK", ev["id"], True, ""]))
                    for otro, s in list(ACTIVOS.items()):
                        for sid, filtros in list(s.items()):
                            if any(coincide(ev, f) for f in filtros):
                                try:
                                    await otro.send(json.dumps(["EVENT", sid, ev]))
                                except websockets.ConnectionClosed:
                                    pass  # un suscriptor caído no debe cortar al que publica
                elif d[0] == "REQ":
                    sid, filtros = d[1], d[2:]
                    if (not isinstance(sid, str) or len(sid) > 64 or not filtros or len(filtros) > 10
                            or not all(filtro_valido(f) for f in filtros) or (sid not in subs and len(subs) >= 20)):
                        await ws.send(json.dumps(["NOTICE", "REQ inválido"]))
                        continue
                    subs[sid] = filtros
                    limite = max(0, min([f.get("limit", 500) for f in filtros] + [500]))  # un límite negativo cortaba por el final ([:-n]) y devolvía casi todo
                    res = [e for e in sorted(EVENTOS, key=lambda e: -e["created_at"]) if any(coincide(e, f) for f in filtros)][:limite]
                    for e in res:
                        await ws.send(json.dumps(["EVENT", sid, e]))
                    await ws.send(json.dumps(["EOSE", sid]))
                elif d[0] == "CLOSE":
                    subs.pop(d[1], None)
            except (ValueError, KeyError, IndexError, TypeError) as e:
                await ws.send(json.dumps(["NOTICE", f"mensaje inválido: {e}"]))
    except websockets.ConnectionClosed:
        pass
    finally:
        ACTIVOS.pop(ws, None)


ACTIVOS = {}  # ws -> {subid: [filtros]}
BLOQUEADOS = set()  # sha256 de imágenes retiradas: este servidor ya no las acepta ni las sirve
GANCHOS = {"rechazar": None, "despues": None}  # los usa tools/nodo.py: rechazar(ev) -> motivo|None; despues(ev) tras aceptar


def guardar_eventos():
    if DATOS:
        (DATOS / "eventos.jsonl").write_text("".join(json.dumps(e, ensure_ascii=False) + "\n" for e in EVENTOS), encoding="utf-8")


# ------------------------------------------------------------------ Blossom
CORS = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, HEAD, PUT, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type, X-SHA-256, Accept, Mcp-Session-Id, Mcp-Protocol-Version",
    "Access-Control-Max-Age": "86400",
}


class Blossom(SimpleHTTPRequestHandler):
    timeout = 15  # corta clientes lentos (slowloris)

    def log_message(self, *a):
        pass

    def _enviar(self, codigo, cuerpo=b"", tipo="application/json", extra=None):
        self.send_response(codigo)
        for k, v in {**CORS, **(extra or {})}.items():
            self.send_header(k, v)
        self.send_header("Content-Type", tipo)
        self.send_header("Content-Length", str(len(cuerpo)))
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(cuerpo)

    def do_OPTIONS(self):
        self._enviar(204)

    def do_PUT(self):
        if self.path.split("?")[0] != "/upload":
            return self._enviar(404, b'{"error":"no existe"}')
        try:
            n = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            return self._enviar(400, b'{"error":"Content-Length invalido"}')
        if n <= 0 or n > MAX_BLOB:
            self.close_connection = True
            return self._enviar(413, b'{"error":"tamano invalido"}')
        auth = self.headers.get("Authorization", "")
        if not auth.startswith("Nostr "):
            return self._enviar(401, b'{"error":"falta autorizacion Nostr"}')
        cuerpo = self.rfile.read(n)
        h = hashlib.sha256(cuerpo).hexdigest()
        try:
            import base64
            ev = json.loads(base64.b64decode(auth[6:]))
            etiquetas = {t[0]: t[1] for t in ev["tags"] if len(t) > 1}
            if not evento_valido(ev) or ev["kind"] != 24242 or etiquetas.get("t") != "upload" or etiquetas.get("x") != h:
                return self._enviar(401, b'{"error":"autorizacion invalida"}')
            if (motivo := falta_pow(ev)):
                return self._enviar(401, json.dumps({"error": motivo}).encode())
            caduca = etiquetas.get("expiration")
            if caduca is not None and (not caduca.isdigit() or int(caduca) < time.time()):
                return self._enviar(401, b'{"error":"autorizacion caducada"}')
        except Exception:
            return self._enviar(401, b'{"error":"autorizacion ilegible"}')
        mime = self.headers.get("Content-Type", "").split(";")[0].strip()
        if mime not in MIME_OK:
            return self._enviar(415, b'{"error":"solo webp, jpeg, png o avif"}')
        if h in BLOQUEADOS:
            return self._enviar(410, b'{"error":"imagen retirada"}')
        BLOBS[h] = (cuerpo, mime)
        if DATOS:
            (DATOS / "blobs").mkdir(exist_ok=True)
            (DATOS / "blobs" / h).write_bytes(cuerpo)
            (DATOS / "blobs" / (h + ".mime")).write_text(mime)
        esquema = self.headers.get("X-Forwarded-Proto", "http").split(",")[0].strip()
        if esquema not in ("http", "https"):
            esquema = "http"
        prefijo = getattr(self, "_prefijo", "")
        self._enviar(200, json.dumps({"sha256": h, "size": len(cuerpo), "type": mime, "url": f"{esquema}://{self.headers.get('Host', 'localhost')}{prefijo}/{h}"}).encode())

    def do_GET(self):
        h = self.path.strip("/").split(".")[0]
        if h in BLOBS:
            cuerpo, mime = BLOBS[h]
            return self._enviar(200, cuerpo, mime, {"Cache-Control": "public, max-age=31536000, immutable",
                                                    "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; sandbox"})
        self._enviar(404, b'{"error":"no existe"}')

    do_HEAD = do_GET


# ------------------------------------------------------------------ puntos de interés (trabajitos por cercanía)
PUNTOS = {"lista": [], "curada": [], "extra": None}  # "extra": función sin argumentos que da más puntos (tools/nodo.py: los propuestos por la red)  # [{nombre, lat, lon, tareas: [ids de categoría]}]; la app decide qué hace falta actualizar
_G32 = "0123456789bcdefghjkmnpqrstuvwxyz"


def _gh(lat, lon, largo):
    s_, n, o, e = -90.0, 90.0, -180.0, 180.0
    par, bit, ch, out = True, 0, 0, ""
    while len(out) < largo:
        if par:
            m = (o + e) / 2
            ch, o, e = (ch * 2 + 1, m, e) if lon >= m else (ch * 2, o, m)
        else:
            m = (s_ + n) / 2
            ch, s_, n = (ch * 2 + 1, m, n) if lat >= m else (ch * 2, s_, m)
        par = not par
        bit += 1
        if bit == 5:
            out += _G32[ch]
            bit = ch = 0
    return out


def unir_puntos(listas, radio_m=150):
    """Une listas por prioridad (la primera gana): mismo nombre normalizado y ≤150 m = el mismo sitio. Un punto `cerrado` de una
    lista de más prioridad retira al resto de ese sitio y no se devuelve."""
    import confianza
    import lugar
    vistos, salida = [], []
    for lista in listas:
        for p in lista:
            clave = lugar.normalizar_nombre(p["nombre"])
            if not clave or any(c == clave and confianza.distancia_m(q, p) <= radio_m for c, q in vistos):
                continue
            vistos.append((clave, p))
            if not p.get("cerrado"):
                salida.append(p)
    return salida


LISTAS = {}  # curador (hex) -> lista curada firmada, tal cual (para reenviarla a otros nodos); PUNTOS["curada"] es su unión
MAX_LISTA_BYTES = 2_000_000


def admitir_lista(d, curadores):
    """Admite una lista curada firmada (schemas/listapuntos.schema.json) SOLO si su curador está entre los suscritos, la firma vale y
    es más reciente que la que ya se tenía de ese curador. Devuelve cuántos puntos tiene si se adoptó, o None si no hacía falta."""
    import nucleo
    if not isinstance(d, dict) or not isinstance(d.get("puntos"), list) or d.get("curador") not in curadores:
        raise ValueError("el curador de la lista no está entre los suscritos (--curadores)")
    if len(json.dumps(d)) > MAX_LISTA_BYTES or not isinstance(d.get("fecha"), str) or not isinstance(d.get("firma"), str):
        raise ValueError("lista demasiado grande o mal formada")
    if not nucleo.firma_valida(d, d["curador"], d["firma"]):
        raise ValueError("firma de la lista inválida")
    if d["fecha"] > time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(time.time() + 86400)):
        raise ValueError("lista fechada en el futuro")
    previa = LISTAS.get(d["curador"])
    if previa and previa["fecha"] >= d["fecha"]:
        return None
    LISTAS[d["curador"]] = d
    ok = []
    for lista in LISTAS.values():
        for p in lista["puntos"][:5000]:
            try:
                lat, lon, nombre = float(p["lat"]), float(p["lon"]), str(p["nombre"]).strip()[:100]
                tareas = [t for t in p.get("tareas", []) if isinstance(t, str) and re.fullmatch(r"[a-z_]{1,24}", t)][:6]
            except (KeyError, TypeError, ValueError):
                continue
            if nombre and -90 <= lat <= 90 and -180 <= lon <= 180 and (tareas or p.get("cerrado")):
                ok.append({"nombre": nombre, "lat": round(lat, 6), "lon": round(lon, 6), "tareas": tareas, "g": _gh(lat, lon, 8), **({"cerrado": True} if p.get("cerrado") else {})})
    PUNTOS["curada"] = ok
    return len(d["puntos"])


def cargar_lista_curada(ruta, curadores):
    """Carga una lista curada desde un archivo (ver admitir_lista). Devuelve cuántos puntos tiene."""
    d = json.loads(Path(ruta).read_text(encoding="utf-8"))
    n = admitir_lista(d, curadores)
    return len(d["puntos"]) if n is None else n


def cargar_puntos(ruta):
    """Lee una lista de puntos de interés (JSON) y se queda solo con campos de forma segura. Devuelve cuántos admitió."""
    datos = json.loads(Path(ruta).read_text(encoding="utf-8"))
    ok = []
    for p in datos if isinstance(datos, list) else []:
        try:
            lat, lon, nombre = float(p["lat"]), float(p["lon"]), str(p["nombre"]).strip()[:100]
            tareas = [t for t in p.get("tareas", []) if isinstance(t, str) and re.fullmatch(r"[a-z_]{1,24}", t)][:6]
        except (KeyError, TypeError, ValueError):
            continue
        if nombre and tareas and -90 <= lat <= 90 and -180 <= lon <= 180:
            ok.append({"nombre": nombre, "lat": round(lat, 6), "lon": round(lon, 6), "tareas": tareas, "g": _gh(lat, lon, 8)})
    PUNTOS["lista"] = ok
    return len(ok)


def puntos_de(prefijos, maximo=800):
    """Puntos cuyo geohash empieza por alguno de los prefijos (1-6 caracteres: una zona gruesa, nunca una posición exacta)."""
    ps = [p for p in prefijos if re.fullmatch(r"[0-9bcdefghjkmnpqrstuvwxyz]{3,6}", p)][:6]
    todos = unir_puntos([PUNTOS["curada"], PUNTOS["lista"], PUNTOS["extra"]() if PUNTOS["extra"] else []])
    return [{k: v for k, v in x.items() if k != "g"} for x in todos if any(x["g"].startswith(p) for p in ps)][:maximo]


# ------------------------------------------------------------------ teselas del mapa (caché de la fuente)
TESELAS = {
    "plantilla": "https://tile.openstreetmap.org/{z}/{x}/{y}.png",  # None = desactivadas. OSM pide uso moderado: en producción, tu propia fuente
    "cache": {}, "max": 3000, "peticiones": [], "por_min": 120, "ua": "moondo-nodo/0 (red abierta de evidencias; https://github.com/alexcatesp/moondo)",
}
_BLOQUEO_TESELAS = threading.Lock()


def tesela(z, x, y):
    """PNG de la tesela z/x/y (caché en memoria y en <datos>/tiles; si falta, la pide a la fuente con un límite por minuto).
    La fuente NO recibe nada del móvil: ni IP, ni cabeceras, ni qué evidencias se miran. Devuelve bytes, o None / 'limite'."""
    import urllib.request
    if not TESELAS["plantilla"] or not (0 <= z <= 19 and 0 <= x < (1 << z) and 0 <= y < (1 << z)):
        return None
    clave = (z, x, y)
    if clave in TESELAS["cache"]:
        return TESELAS["cache"][clave]
    fichero = DATOS / "tiles" / f"{z}_{x}_{y}.png" if DATOS else None
    if fichero and fichero.exists():
        datos = fichero.read_bytes()
    else:
        with _BLOQUEO_TESELAS:
            ahora = time.time()
            TESELAS["peticiones"] = [t for t in TESELAS["peticiones"] if t > ahora - 60]
            if len(TESELAS["peticiones"]) >= TESELAS["por_min"]:
                return "limite"
            TESELAS["peticiones"].append(ahora)
        try:
            req = urllib.request.Request(TESELAS["plantilla"].format(z=z, x=x, y=y), headers={"User-Agent": TESELAS["ua"]})
            with urllib.request.urlopen(req, timeout=8) as r:
                if not r.headers.get("Content-Type", "").startswith("image/png"):
                    return None
                datos = r.read(300 * 1024 + 1)
        except (OSError, ValueError):
            return None
        if len(datos) > 300 * 1024 or not datos.startswith(b"\x89PNG"):
            return None
        if fichero:
            fichero.parent.mkdir(exist_ok=True)
            fichero.write_bytes(datos)
    if len(TESELAS["cache"]) >= TESELAS["max"]:
        TESELAS["cache"].pop(next(iter(TESELAS["cache"])))
    TESELAS["cache"][clave] = datos
    return datos


# ------------------------------------------------------------------ app estática
class Estatico(SimpleHTTPRequestHandler):
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, ".mjs": "text/javascript", ".js": "text/javascript", ".wasm": "application/wasm", ".webmanifest": "application/manifest+json", ".svg": "image/svg+xml", ".tflite": "application/octet-stream"}

    def log_message(self, *a):
        pass

    def list_directory(self, path):
        """Sin listados de carpetas: solo se sirve lo que la app pide por su nombre."""
        self.send_error(404, "No existe")
        return None

    def end_headers(self):
        if not getattr(self, "_sin_cache", False):
            self.send_header("Cache-Control", "no-cache")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        super().end_headers()


class Unico(Estatico):
    """Todo por un solo puerto, para exponerlo con UN túnel HTTPS: la app en /, el Blossom en /blossom/*
    y el relay Nostr (WebSocket) en /relay, que se reenvía al puerto del relay."""

    puerto_relay = 7777
    ollama = None  # URL base de Ollama si se activó con --ollama
    _enviar = Blossom._enviar

    def _es_ollama(self):
        return self.path.split("?")[0] in ("/ollama/api/tags", "/ollama/api/chat")

    def _ollama(self, metodo):
        """Pasarela mínima a Ollama (solo /api/tags y /api/chat) para que el móvil lo use a través del mismo túnel."""
        import http.client
        from urllib.parse import urlparse
        self._sin_cache = True
        if not self.ollama:
            return self._enviar(404, b'{"error":"Ollama no activado (arranca con --ollama)"}')
        cuerpo = None
        if metodo == "POST":
            try:
                n = int(self.headers.get("Content-Length", "0"))
            except ValueError:
                return self._enviar(400, b'{"error":"Content-Length invalido"}')
            if n <= 0 or n > 12 * 1024 * 1024:
                self.close_connection = True
                return self._enviar(413, b'{"error":"tamano invalido"}')
            try:
                peticion = json.loads(self.rfile.read(n))
                peticion["stream"] = False  # la app espera una sola respuesta
                cuerpo = json.dumps(peticion).encode()
            except (ValueError, TypeError, AttributeError):
                return self._enviar(400, b'{"error":"JSON invalido"}')
        u = urlparse(self.ollama)
        try:
            con = http.client.HTTPConnection(u.hostname, u.port or 11434, timeout=300)
            con.request(metodo, self.path[len("/ollama"):], body=cuerpo, headers={"Content-Type": "application/json"})
            r = con.getresponse()
            datos = r.read()
            self._enviar(r.status, datos, r.getheader("Content-Type", "application/json"))
            con.close()
        except (OSError, http.client.HTTPException):
            self._enviar(502, b'{"error":"Ollama no responde"}')

    def _blossom(self, f):
        self._sin_cache = True
        self.path = self.path[len("/blossom"):] or "/"
        self._prefijo = "/blossom"
        return f(self)

    def _es_blossom(self):
        return self.path == "/blossom" or self.path.startswith("/blossom/")

    def _tesela(self):
        self._sin_cache = True
        m = re.fullmatch(r"/tiles/(\d{1,2})/(\d{1,7})/(\d{1,7})\.png", self.path.split("?")[0])
        r = tesela(*map(int, m.groups())) if m else None
        if r == "limite":
            return self._enviar(503, b'{"error":"demasiadas teselas nuevas, reintenta"}', extra={"Retry-After": "30"})
        if not r:
            return self._enviar(404, b'{"error":"sin tesela"}')
        self._enviar(200, r, "image/png", {"Cache-Control": "public, max-age=86400", "X-Content-Type-Options": "nosniff"})

    def do_GET(self):
        if self.path.split("?")[0].startswith("/tiles/"):
            return self._tesela()
        if self.path.split("?")[0] == "/puntos":
            self._sin_cache = True
            g = urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query).get("g", [""])[0].split(",")
            return self._enviar(200, json.dumps({"puntos": puntos_de(g)}, ensure_ascii=False).encode(), "application/json", {"Cache-Control": "no-store"})
        if self.path.split("?")[0] == "/relay":
            return self._relay()
        if self._es_ollama():
            return self._ollama("GET")
        if self._es_blossom():
            return self._blossom(Blossom.do_GET)
        super().do_GET()

    def do_HEAD(self):
        if self._es_blossom():
            return self._blossom(Blossom.do_GET)
        super().do_HEAD()

    def do_POST(self):
        if self._es_ollama():
            return self._ollama("POST")
        self.send_error(405)

    def do_PUT(self):
        if self._es_blossom():
            return self._blossom(Blossom.do_PUT)
        self.send_error(405)

    def do_OPTIONS(self):
        self._sin_cache = True
        Blossom.do_OPTIONS(self)

    def _relay(self):
        """Empalma el WebSocket entrante con el relay local (copia de bytes en ambos sentidos)."""
        import socket
        if "websocket" not in self.headers.get("Upgrade", "").lower():
            return self.send_error(400, "Se esperaba un WebSocket")
        try:
            dest = socket.create_connection(("127.0.0.1", self.puerto_relay), timeout=5)
        except OSError:
            return self.send_error(502, "relay no disponible")
        dest.settimeout(None)
        cabeceras = "".join(f"{k}: {v}\r\n" for k, v in self.headers.items())
        dest.sendall(f"GET / HTTP/1.1\r\n{cabeceras}\r\n".encode("latin-1"))
        origen = self.connection
        origen.settimeout(None)
        self.close_connection = True

        def copiar(a, b):
            try:
                while (datos := a.recv(65536)):
                    b.sendall(datos)
            except OSError:
                pass
            finally:
                for s in (a, b):
                    try:
                        s.shutdown(socket.SHUT_RDWR)
                    except OSError:
                        pass

        hilo = threading.Thread(target=copiar, args=(dest, origen), daemon=True)
        hilo.start()
        copiar(origen, dest)
        hilo.join(timeout=2)
        dest.close()


class _Servidor(ThreadingHTTPServer):
    request_queue_size = 128  # por defecto 5: al abrir la app por un proxy (Tailscale, túnel) las ~25 peticiones de módulos JS llegan a la vez y se perdían (502)
    daemon_threads = True


def servir(clase, puerto, **kw):
    srv = _Servidor(("127.0.0.1", puerto), partial(clase, **kw) if kw else clase)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv


def cargar_datos():
    if not DATOS:
        return
    DATOS.mkdir(exist_ok=True)
    f = DATOS / "eventos.jsonl"
    if f.exists():
        for l in f.read_text(encoding="utf-8").splitlines():
            if l.strip():
                ev = json.loads(l)
                if evento_valido(ev) and ev["id"] not in IDS:  # se revalida: un archivo manipulado no envenena el relay
                    EVENTOS.append(ev)
                    IDS.add(ev["id"])
    for p in (DATOS / "blobs").glob("*") if (DATOS / "blobs").exists() else []:
        if HEX64.match(p.name):
            m = DATOS / "blobs" / (p.name + ".mime")
            BLOBS[p.name] = (p.read_bytes(), m.read_text() if m.exists() else "image/webp")


async def principal(args):
    POW["bits"] = max(0, min(args.pow, 32))
    global DATOS
    DATOS = Path(args.datos).resolve() if args.datos else None
    cargar_datos()
    Unico.puerto_relay = args.puerto_relay
    Unico.ollama = args.ollama
    if args.puntos:
        print(f"{cargar_puntos(args.puntos)} puntos de interés cargados")
    if args.sin_teselas:
        TESELAS["plantilla"] = None
    elif args.teselas:
        TESELAS["plantilla"] = args.teselas
    servir(Unico, args.puerto_app, directory=str(RAIZ / "app"))
    servir(Blossom, args.puerto_blossom)
    async with websockets.serve(relay, "127.0.0.1", args.puerto_relay, max_size=512 * 1024):
        print(f"App:     http://localhost:{args.puerto_app}/\nRelay:   ws://localhost:{args.puerto_relay}\nBlossom: http://localhost:{args.puerto_blossom}\nUn solo puerto (para un túnel HTTPS): app http://localhost:{args.puerto_app}/  relay /relay  blossom /blossom/\n(Ctrl+C para parar)", flush=True)
        await asyncio.Future()


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--datos", help="carpeta donde guardar eventos y blobs (por defecto, solo en memoria)")
    ap.add_argument("--pow", type=int, default=0, help="dificultad mínima (bits a cero del id, NIP-13) exigida a eventos y subidas; 0 = ninguna")
    ap.add_argument("--ollama", nargs="?", const="http://127.0.0.1:11434", help="activa /ollama/ hacia tu Ollama local (extracción de cartas con un modelo de visión)")
    ap.add_argument("--teselas", metavar="PLANTILLA", help="fuente de teselas del mapa con {z}/{x}/{y} (por defecto OpenStreetMap, solo para pruebas: pide uso moderado y atribución)")
    ap.add_argument("--puntos", metavar="ARCHIVO", help="lista JSON de puntos de interés (nombre, lat, lon, tareas) para los «trabajitos» por cercanía")
    ap.add_argument("--sin-teselas", action="store_true", help="no sirve teselas del mapa")
    ap.add_argument("--puerto-app", type=int, default=8080)
    ap.add_argument("--puerto-relay", type=int, default=7777)
    ap.add_argument("--puerto-blossom", type=int, default=7778)
    try:
        asyncio.run(principal(ap.parse_args()))
    except KeyboardInterrupt:
        pass
