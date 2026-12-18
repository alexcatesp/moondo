#!/usr/bin/env python3
"""Servidor de DESARROLLO de Moondo: relay Nostr (NIP-01 mínimo), servidor Blossom y la app.

    python3 tools/dev_servidor.py            # app en :8080, relay en :7777, blossom en :7778
    python3 tools/dev_servidor.py --datos .dev-datos   # persistir eventos y blobs en disco

Todo queda en tu máquina: es lo que usa la app por defecto. No es un nodo de producción:
sin límites, sin moderación y sin autenticación más allá de comprobar firmas.
Requiere: pip install websockets
"""
import argparse
import asyncio
import hashlib
import json
import sys
import threading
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
EVENTOS = []          # lista de eventos aceptados
BLOBS = {}            # sha256 -> (bytes, mime)
DATOS = None          # Path o None


# ------------------------------------------------------------------ Nostr
def id_evento(ev):
    s = json.dumps([0, ev["pubkey"], ev["created_at"], ev["kind"], ev["tags"], ev["content"]], separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(s.encode("utf-8")).hexdigest()


def evento_valido(ev):
    try:
        if ev["id"] != id_evento(ev):
            return False
        return bip340.verificar(bytes.fromhex(ev["id"]), bytes.fromhex(ev["pubkey"]), bytes.fromhex(ev["sig"]))
    except (KeyError, ValueError, TypeError):
        return False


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
                        await ws.send(json.dumps(["OK", ev.get("id", ""), False, "invalid: firma o id incorrectos"]))
                        continue
                    if len(json.dumps(ev)) > 256 * 1024:
                        await ws.send(json.dumps(["OK", ev["id"], False, "invalid: evento demasiado grande"]))
                        continue
                    if any(e["id"] == ev["id"] for e in EVENTOS):
                        await ws.send(json.dumps(["OK", ev["id"], True, "duplicate: ya lo tenía"]))
                        continue
                    EVENTOS.append(ev)
                    guardar_eventos()
                    await ws.send(json.dumps(["OK", ev["id"], True, ""]))
                    for otro, s in list(ACTIVOS.items()):
                        for sid, filtros in list(s.items()):
                            if any(coincide(ev, f) for f in filtros):
                                await otro.send(json.dumps(["EVENT", sid, ev]))
                elif d[0] == "REQ":
                    sid, filtros = d[1], d[2:]
                    subs[sid] = filtros
                    limite = min([f.get("limit", 500) for f in filtros] + [500])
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


def guardar_eventos():
    if DATOS:
        (DATOS / "eventos.jsonl").write_text("".join(json.dumps(e, ensure_ascii=False) + "\n" for e in EVENTOS), encoding="utf-8")


# ------------------------------------------------------------------ Blossom
CORS = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, HEAD, PUT, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type, X-SHA-256",
    "Access-Control-Max-Age": "86400",
}


class Blossom(SimpleHTTPRequestHandler):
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
        n = int(self.headers.get("Content-Length", "0"))
        if n <= 0 or n > MAX_BLOB:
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
        except Exception:
            return self._enviar(401, b'{"error":"autorizacion ilegible"}')
        mime = self.headers.get("Content-Type", "application/octet-stream")
        if not mime.startswith("image/"):
            return self._enviar(415, b'{"error":"solo imagenes"}')
        BLOBS[h] = (cuerpo, mime)
        if DATOS:
            (DATOS / "blobs").mkdir(exist_ok=True)
            (DATOS / "blobs" / h).write_bytes(cuerpo)
            (DATOS / "blobs" / (h + ".mime")).write_text(mime)
        self._enviar(200, json.dumps({"sha256": h, "size": len(cuerpo), "type": mime, "url": f"http://{self.headers.get('Host', 'localhost')}/{h}"}).encode())

    def do_GET(self):
        h = self.path.strip("/").split(".")[0]
        if h in BLOBS:
            cuerpo, mime = BLOBS[h]
            return self._enviar(200, cuerpo, mime, {"Cache-Control": "public, max-age=31536000, immutable"})
        self._enviar(404, b'{"error":"no existe"}')

    do_HEAD = do_GET


# ------------------------------------------------------------------ app estática
class Estatico(SimpleHTTPRequestHandler):
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, ".mjs": "text/javascript", ".js": "text/javascript", ".wasm": "application/wasm", ".webmanifest": "application/manifest+json", ".svg": "image/svg+xml", ".tflite": "application/octet-stream"}

    def log_message(self, *a):
        pass

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()


def servir(clase, puerto, **kw):
    srv = ThreadingHTTPServer(("127.0.0.1", puerto), partial(clase, **kw) if kw else clase)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv


def cargar_datos():
    if not DATOS:
        return
    DATOS.mkdir(exist_ok=True)
    f = DATOS / "eventos.jsonl"
    if f.exists():
        EVENTOS.extend(json.loads(l) for l in f.read_text(encoding="utf-8").splitlines() if l.strip())
    for p in (DATOS / "blobs").glob("*") if (DATOS / "blobs").exists() else []:
        if not p.name.endswith(".mime"):
            m = DATOS / "blobs" / (p.name + ".mime")
            BLOBS[p.name] = (p.read_bytes(), m.read_text() if m.exists() else "image/webp")


async def principal(args):
    global DATOS
    DATOS = Path(args.datos).resolve() if args.datos else None
    cargar_datos()
    servir(Estatico, args.puerto_app, directory=str(RAIZ / "app"))
    servir(Blossom, args.puerto_blossom)
    async with websockets.serve(relay, "127.0.0.1", args.puerto_relay, max_size=512 * 1024):
        print(f"App:     http://localhost:{args.puerto_app}/\nRelay:   ws://localhost:{args.puerto_relay}\nBlossom: http://localhost:{args.puerto_blossom}\n(Ctrl+C para parar)", flush=True)
        await asyncio.Future()


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--datos", help="carpeta donde guardar eventos y blobs (por defecto, solo en memoria)")
    ap.add_argument("--puerto-app", type=int, default=8080)
    ap.add_argument("--puerto-relay", type=int, default=7777)
    ap.add_argument("--puerto-blossom", type=int, default=7778)
    try:
        asyncio.run(principal(ap.parse_args()))
    except KeyboardInterrupt:
        pass
