#!/usr/bin/env python3
"""Nodo de la red Moondo (PROTOTIPO): relay Nostr + Blossom + app, y la capa de red entre nodos.

    python3 tools/nodo.py --datos mi-nodo                       # nodo local en :8080
    python3 tools/nodo.py --datos n2 --puerto-app 8081 --puerto-relay 7787 --puerto-blossom 7788 \\
        --semilla http://localhost:8080 --permitir-red-local     # segundo nodo que se une al primero
    python3 tools/nodo.py --datos mi-nodo --tunel                # con URL HTTPS pública (cloudflared)

Qué añade a tools/dev_servidor.py (ver docs/NODOS.md):
  * identidad del nodo (clave BIP-340 en <datos>/nodo.key) y un ANUNCIO firmado en GET /nodo con su URL y su carga;
  * directorio por gossip: cada nodo sondea a los que conoce (semillas + lo que le cuentan), y solo da por
    vivo a quien responde él mismo con un anuncio válido desde su propia URL;
  * replicación: cada nodo copia de sus vecinos los eventos nuevos (GET /nodo/sync) y las imágenes que citan;
  * /nodo/directorio: los anuncios vivos que conoce, para que un móvil elija nodo sin coordinador central.

Es un prototipo para desarrollo: sin límites de tasa, sin reputación de nodos y con la carga AUTODECLARADA
(un nodo puede mentir sobre ella; las firmas protegen los datos, no ese anuncio).
"""
import argparse
import asyncio
import http.client
import ipaddress
import json
import os
import random
import re
import socket
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import deque
from datetime import datetime, timezone
from pathlib import Path

AQUI = Path(__file__).resolve().parent
sys.path.insert(0, str(AQUI))
import bip340  # noqa: E402
import confianza
import lugar
import operadores  # noqa: E402
import dev_servidor as ds  # noqa: E402
import nucleo  # noqa: E402
import mcp  # noqa: E402
import oculto  # noqa: E402

TTL_ANUNCIO = 90          # s de validez de un anuncio
MAX_ANUNCIO = 600         # un anuncio no puede declarar más validez que esto
MAX_VECINOS_ANUNCIO = 20
MAX_CANDIDATOS = 200
MAX_JSON = 2 * 1024 * 1024
FALLOS_PARA_OLVIDAR = 3
HEX64 = ds.HEX64
PREFIJO_G = re.compile(r"^[0-9bcdefghjkmnpqrstuvwxyz]{1,8}\Z")  # prefijo de geohash (1 a 8 caracteres)
MAX_ZONAS = 16
TIPOS_NODO = ("fijo", "movil")
KIND_VERIFICACION, KIND_FUSION, KIND_ACCESO, KIND_PUNTO, KIND_DENUNCIA_PUNTO, KIND_MOVER_PUNTO = 7772, 7775, 7774, 7776, 7777, 7778
GRACIA_AUDITORIA = 600   # s: un evento más reciente que esto aún puede no haber llegado a un vecino
MIN_AUDITORIA = 3        # muestras mínimas para juzgar a un vecino
UMBRAL_AUDITORIA = 0.8   # fracción de la muestra que un vecino debe tener para contar como réplica


class Estado:
    sk = None
    pub = ""
    url = ""
    capacidad = 100.0
    permitir_local = False
    semillas = set()
    vecinos = {}        # url -> {"anuncio": ..., "visto": ts}
    candidatos = set()  # urls oídas por gossip, aún sin sondear con éxito
    fallos = {}         # url -> nº de sondeos fallidos seguidos
    cursores = {}       # url -> índice en la lista de eventos del vecino
    pendientes = {}     # url -> {hash: intentos}
    peticiones = deque()
    inicio = time.time()
    certificado = None    # certificado de operador (tools/operadores.py) que acompaña al anuncio, o None
    curadores = []        # claves de los curadores de listas de puntos a los que este nodo se suscribe (--curadores)
    moderadores = set()   # claves cuyas retiradas (kind 7773) acepta ESTE nodo
    tumbas = {}           # id de evento borrado -> clave que lo borró (kind 5): no se vuelve a aceptar
    tumbas_registro = {}  # id de registro (evidencia) retirado por moderadores -> True
    gen = int(time.time() * 1000)  # cambia cada vez que se borra algo: los vecinos reinician su cursor
    gens = {}             # url del vecino -> su gen la última vez
    zonas = []            # prefijos de geohash que cubre ESTE nodo; [] = todo (nodo fijo grande)
    tipo = "fijo"         # «fijo» (siempre encendido) o «movil» (intermitente)
    replicas_min = 3      # réplicas deseadas por zona
    modo_pruebas = False  # --modo-pruebas: admite borrados de prueba (kind 7779) de cualquiera
    sin_sync = False      # solo pruebas: anuncia zonas pero no replica (para probar la auditoría)
    caducar = False       # descarta (y no acepta) evidencias caducadas (`valido_hasta`)
    faltan_antes = []
    auditoria = {}        # url del vecino -> {"ok": n, "total": n, "t": ts}


E = Estado()


# ------------------------------------------------------------------ anuncio firmado
def contar_peticion():
    ahora = time.time()
    E.peticiones.append(ahora)
    while E.peticiones and E.peticiones[0] < ahora - 60:
        E.peticiones.popleft()


def carga():
    ahora = time.time()
    while E.peticiones and E.peticiones[0] < ahora - 60:
        E.peticiones.popleft()
    p, c = len(E.peticiones), len(ds.ACTIVOS)
    return {
        "peticiones_min": p, "conexiones": c, "eventos": len(ds.EVENTOS), "imagenes": len(ds.BLOBS),
        "capacidad": E.capacidad, "puntuacion": round((p + 5 * c) / E.capacidad, 4),  # menor = más libre
    }


_cache_anuncio = {"seg": 0, "a": None}


def anuncio():
    """Firmar (BIP-340 en Python puro) cuesta decenas de ms: se reutiliza el anuncio durante 1 s."""
    ahora = int(time.time())
    if _cache_anuncio["seg"] == ahora and _cache_anuncio["a"]:
        return _cache_anuncio["a"]
    a = _anuncio(ahora)
    _cache_anuncio.update(seg=ahora, a=a)
    return a


def _anuncio(ahora):
    a = {"v": 1, "clave": E.pub, "url": E.url, "relay": "/relay", "blossom": "/blossom", "carga": carga(),
         "vecinos": sorted(E.vecinos)[:MAX_VECINOS_ANUNCIO], "certificado": E.certificado, "zonas": sorted(E.zonas), "tipo": E.tipo,
         "fecha": ahora, "caduca": ahora + TTL_ANUNCIO}
    a["firma"] = nucleo.firmar_registro(a, E.sk)
    return a


def _url_ok(u):
    return isinstance(u, str) and len(u) <= 200 and re.fullmatch(r"https?://[^\s/?#]+(:\d+)?", u) is not None


# ------------------------------------------------------------------ zonas (geohash): qué guarda cada nodo
def zonas_validas(z):
    return isinstance(z, list) and len(z) <= MAX_ZONAS and len(set(z)) == len(z) and all(isinstance(x, str) and PREFIJO_G.match(x) for x in z)


def cubre(zonas, geohash):
    """¿Una lista de zonas cubre este geohash? [] = todo; si no, la zona y el geohash deben ser uno prefijo del otro."""
    return not zonas or any(geohash.startswith(z) or z.startswith(geohash) for z in zonas)


def zonas_de(ev):
    """Prefijos de geohash que lleva un evento (etiquetas `g`, y el geohash de un lugar `l`)."""
    out = {t[1] for t in ev.get("tags", []) if len(t) > 1 and t[0] == "g" and isinstance(t[1], str) and PREFIJO_G.match(t[1])}
    out |= {t[1][:8] for t in ev.get("tags", []) if len(t) > 1 and t[0] == "l" and isinstance(t[1], str) and PREFIJO_G.match(t[1][:8])}
    return out


def en_zona(ev, zonas):
    """¿Un evento de evidencia (o fusión) pertenece a estas zonas? Sin etiqueta `g` (evidencias antiguas) solo en nodos que lo cubren todo."""
    if not zonas:
        return True
    return any(z in zonas for z in zonas_de(ev))


def _destino_e(ev):
    return [t[1] for t in ev.get("tags", []) if len(t) > 1 and t[0] == "e" and isinstance(t[1], str)]


def relevante(ev, zonas, ids_zona):
    """Qué se le da a un vecino que cubre `zonas`: las evidencias y fusiones de sus zonas, lo que cuelga de ellas
    (verificaciones y accesos) y SIEMPRE los borrados y retiradas (pequeños; así una réplica parcial nunca resucita lo retirado)."""
    if not zonas or ev["kind"] in TIPOS_RETIRADA:
        return True
    if ev["kind"] in (KIND_EVIDENCIA, KIND_FUSION, KIND_PUNTO, KIND_DENUNCIA_PUNTO, KIND_MOVER_PUNTO):
        return en_zona(ev, zonas)
    if ev["kind"] in (KIND_VERIFICACION, KIND_ACCESO):
        return any(i in ids_zona for i in _destino_e(ev))
    return False


def anuncio_valido(a, ahora=None):
    """Forma exacta + firma + vigencia. La URL declarada se comprueba aparte (la sirve ella misma)."""
    ahora = ahora if ahora is not None else time.time()
    try:
        if not isinstance(a, dict) or set(a) != {"v", "clave", "url", "relay", "blossom", "carga", "vecinos", "certificado", "zonas", "tipo", "fecha", "caduca", "firma"}:
            return False
        ent = lambda x: isinstance(x, int) and not isinstance(x, bool)  # noqa: E731
        num = lambda x: isinstance(x, (int, float)) and not isinstance(x, bool) and x == x and x >= 0  # noqa: E731
        c = a["carga"]
        return (a["v"] == 1 and isinstance(a["clave"], str) and HEX64.match(a["clave"]) and _url_ok(a["url"])
                and isinstance(a["relay"], str) and a["relay"].startswith("/") and isinstance(a["blossom"], str) and a["blossom"].startswith("/")
                and isinstance(c, dict) and all(num(c.get(k)) for k in ("peticiones_min", "conexiones", "eventos", "imagenes", "capacidad", "puntuacion")) and c["capacidad"] > 0
                and isinstance(a["vecinos"], list) and len(a["vecinos"]) <= MAX_VECINOS_ANUNCIO and all(_url_ok(v) for v in a["vecinos"])
                and zonas_validas(a["zonas"]) and a["tipo"] in TIPOS_NODO
                and (a["certificado"] is None or operadores.certificado_valido(a["certificado"], a["clave"], ahora))
                and ent(a["fecha"]) and ent(a["caduca"]) and a["fecha"] <= ahora + 60 and a["caduca"] > ahora and a["caduca"] - a["fecha"] <= MAX_ANUNCIO
                and nucleo.firma_valida(a, a["clave"], a["firma"]))
    except (KeyError, ValueError, TypeError):
        return False


# ------------------------------------------------------------------ red saliente (con cuidado con SSRF)
class SinRedireccion(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a, **k):
        return None


_abridor = urllib.request.build_opener(SinRedireccion)


def url_permitida(url):
    """Solo http(s). Salvo --permitir-red-local, nunca direcciones privadas, de bucle o locales de enlace:
    un nodo no debe poder usarse para sondear la red interna de otro."""
    try:
        p = urllib.parse.urlsplit(url)
        if p.scheme not in ("http", "https") or not p.hostname:
            return False
        for info in socket.getaddrinfo(p.hostname, p.port or (443 if p.scheme == "https" else 80), proto=socket.IPPROTO_TCP):
            ip = ipaddress.ip_address(info[4][0])
            if ip.is_link_local or ip.is_multicast or ip.is_unspecified:
                return False
            if not E.permitir_local and (ip.is_private or ip.is_loopback or ip.is_reserved):
                return False
        return True
    except (OSError, ValueError):
        return False


def _leer(url, max_bytes, timeout, cabeceras=None):
    if not url_permitida(url):
        raise ValueError("url no permitida")
    req = urllib.request.Request(url, headers={"User-Agent": "moondo-nodo/0", **(cabeceras or {})})
    with _abridor.open(req, timeout=timeout) as r:
        tipo = r.headers.get("Content-Type", "").split(";")[0].strip()
        cuerpo = r.read(max_bytes + 1)
    if len(cuerpo) > max_bytes:
        raise ValueError("respuesta demasiado grande")
    return cuerpo, tipo


def http_json(url, timeout=3):
    cuerpo, _ = _leer(url, MAX_JSON, timeout, {"X-Moondo-Nodo": E.url})  # saludo: así el sondeado se entera de que existimos
    return json.loads(cuerpo)


# ------------------------------------------------------------------ gossip
def sondear(url):
    """Pide /nodo a `url`; vale si el anuncio es válido, declara esa misma URL y no es este nodo."""
    a = http_json(url + "/nodo")
    if not anuncio_valido(a) or a["url"].rstrip("/") != url or a["clave"] == E.pub:
        return None
    return a


def guardar_blob(h, cuerpo, mime):
    ds.BLOBS[h] = (cuerpo, mime)
    if ds.DATOS:
        (ds.DATOS / "blobs").mkdir(exist_ok=True)
        (ds.DATOS / "blobs" / h).write_bytes(cuerpo)
        (ds.DATOS / "blobs" / (h + ".mime")).write_text(mime)


KIND_BORRADO = 5      # NIP-09: la autora o el autor retira SUS eventos
KIND_RETIRADA = 7773  # registro `retirada` del núcleo (moderadores reconocidos por este nodo); provisional
KIND_EVIDENCIA = 7771
KIND_BORRADO_PRUEBAS = 7779  # SOLO con --modo-pruebas: cualquiera borra eventos por id (limpiar datos de prueba); provisional
TIPOS_RETIRADA = (KIND_BORRADO, KIND_RETIRADA, KIND_BORRADO_PRUEBAS)


def id_registro_de(ev):
    try:
        return nucleo.id_registro(json.loads(ev["content"]))
    except (ValueError, TypeError, KeyError):
        return None


def rechazar(ev):
    """Motivo por el que este nodo no admite el evento (retirado antes o con una imagen bloqueada), o None."""
    if ev["kind"] == KIND_BORRADO_PRUEBAS and not E.modo_pruebas:
        return "borrado de pruebas desactivado en este nodo"
    if E.tumbas.get(ev["id"]) in ("*", ev["pubkey"]):
        return "evento borrado por su autor"
    if ev["kind"] == KIND_EVIDENCIA:
        if E.tumbas_registro and id_registro_de(ev) in E.tumbas_registro:
            return "evidencia retirada"
        if hashes_de(ev) & ds.BLOQUEADOS:
            return "imagen retirada"
        if E.caducar and caducada(ev):
            return "evidencia caducada"
    return None


GRACIA_CADUCIDAD = 86400  # s de margen tras `valido_hasta` antes de descartar


def caducada(ev):
    """¿La evidencia superó su `valido_hasta` (más un día de margen)? Los nodos con --caducar no guardan lo vencido."""
    try:
        vh = json.loads(ev["content"]).get("valido_hasta")
        return bool(vh) and nucleo.fecha(vh).timestamp() + GRACIA_CADUCIDAD < time.time()
    except (ValueError, TypeError, AttributeError, KeyError):
        return False


def purgar_caducadas():
    """Un nodo móvil (o cualquiera con --caducar) suelta lo vencido para no crecer sin límite. Devuelve cuántas quitó."""
    if not E.caducar:
        return 0
    n = borrar_eventos({e["id"] for e in ds.EVENTOS if e["kind"] == KIND_EVIDENCIA and caducada(e)})
    if n:
        ds.guardar_eventos()
    return n


def admitir_sync(ev, ids_lote):
    """Un nodo parcial solo guarda lo que le toca, aunque el vecino se lo mande: evidencias y fusiones de sus zonas, lo que
    cuelga de lo que ya tiene (o llega en el mismo lote) y los borrados y retiradas."""
    if not E.zonas or ev["kind"] in TIPOS_RETIRADA:
        return True
    if ev["kind"] in (KIND_EVIDENCIA, KIND_FUSION, KIND_PUNTO, KIND_DENUNCIA_PUNTO, KIND_MOVER_PUNTO):
        return en_zona(ev, E.zonas)
    if ev["kind"] in (KIND_VERIFICACION, KIND_ACCESO):
        return any(i in ds.IDS or i in ids_lote for i in _destino_e(ev))
    return False


def cumple_replica(u):
    """¿El vecino tiene de verdad lo que dice cubrir? Sin muestra suficiente se le da el beneficio de la duda."""
    a = E.auditoria.get(u)
    return not a or a["total"] < MIN_AUDITORIA or a["ok"] / a["total"] >= UMBRAL_AUDITORIA


def replicas():
    """Cuántas copias vivas y auditadas hay de cada zona de ESTE nodo (él incluido) y qué zonas están por debajo del mínimo."""
    ahora = time.time()
    res = {}
    for z in (sorted(E.zonas) or [""]):
        n = 1
        for u, v in E.vecinos.items():
            a = v["anuncio"]
            if a["caduca"] > ahora and cumple_replica(u) and (not a["zonas"] or any(z.startswith(x) for x in a["zonas"])):
                n += 1
        res[z or "*"] = n
    return {"zonas": res, "minimo": E.replicas_min, "faltan": sorted(z for z, n in res.items() if n < E.replicas_min)}


async def auditar(u):
    """Comprueba por muestreo que un vecino tiene lo que anuncia cubrir (contra anuncios falsos): le pregunta por una
    muestra de eventos de SUS zonas que este nodo conoce y que ya han tenido tiempo de llegar."""
    zv = E.vecinos[u]["anuncio"]["zonas"]
    viejo = time.time() - GRACIA_AUDITORIA
    candidatos = [e["id"] for e in ds.EVENTOS if e["kind"] == KIND_EVIDENCIA and e["created_at"] < viejo and (not zv or en_zona(e, zv))]
    muestra = random.sample(candidatos, min(10, len(candidatos)))
    if len(muestra) < MIN_AUDITORIA:
        E.auditoria[u] = {"ok": 0, "total": len(muestra), "t": time.time()}
        return
    d = await asyncio.to_thread(http_json, f"{u}/nodo/tiene?ids={','.join(muestra)}", 8)
    pres = d.get("presentes")
    if not isinstance(pres, list):
        raise ValueError("respuesta de /nodo/tiene mal formada")
    E.auditoria[u] = {"ok": len(set(pres) & set(muestra)), "total": len(muestra), "t": time.time()}


def guardar_bloqueados():
    if ds.DATOS:
        (ds.DATOS / "bloqueados.txt").write_text("\n".join(sorted(ds.BLOQUEADOS)), encoding="utf-8")


def retirar_imagen(h):
    ds.BLOQUEADOS.add(h)
    ds.BLOBS.pop(h, None)
    if ds.DATOS:
        for suf in ("", ".mime"):
            try:
                (ds.DATOS / "blobs" / (h + suf)).unlink()
            except OSError:
                pass


def borrar_eventos(ids):
    """Quita eventos y bloquea sus imágenes si ningún otro evento las cita. Devuelve cuántos quitó."""
    ids = set(ids)
    quitar = [e for e in ds.EVENTOS if e["id"] in ids]
    if not quitar:
        return 0
    hashes = set().union(*(hashes_de(e) for e in quitar))
    ds.EVENTOS[:] = [e for e in ds.EVENTOS if e["id"] not in ids]
    resto = set().union(*(hashes_de(e) for e in ds.EVENTOS)) if ds.EVENTOS else set()
    for h in hashes - resto:
        retirar_imagen(h)
    guardar_bloqueados()
    E.gen = max(E.gen + 1, int(time.time() * 1000))
    return len(quitar)


def retirada_valida(ev):
    """Registro `retirada` del núcleo dentro de un evento 7773: firmas de moderadores que ESTE nodo reconoce."""
    try:
        r = json.loads(ev["content"])
        if not (isinstance(r, dict) and HEX64.match(r["objetivo_sha256"]) and isinstance(r["emisores"], list) and r["motivo"] in confianza.POLITICA_RETIRADA):
            return None
        if "imagen_sha256" in r and not HEX64.match(str(r["imagen_sha256"])):
            return None
        if nucleo.fecha(r["fecha"]).timestamp() > time.time() + 300:
            return None
        claves = set()
        for em in r["emisores"]:
            if em["clave"] in E.moderadores and nucleo.firma_valida(r, em["clave"], em["firma"], excluir="emisores"):
                claves.add(em["clave"])
        return r if len(claves) >= confianza.POLITICA_RETIRADA[r["motivo"]] else None
    except (KeyError, ValueError, TypeError):
        return None


def aplicar(ev):
    """Efecto de un evento de borrado o de retirada ya admitido. Devuelve cuántos eventos quitó."""
    if ev["kind"] == KIND_BORRADO:
        ids = {t[1] for t in ev["tags"] if len(t) > 1 and t[0] == "e" and HEX64.match(t[1])}
        for i in ids:
            E.tumbas.setdefault(i, ev["pubkey"])  # aunque el original aún no haya llegado
        return borrar_eventos({e["id"] for e in ds.EVENTOS if e["id"] in ids and e["pubkey"] == ev["pubkey"]})
    if ev["kind"] == KIND_BORRADO_PRUEBAS:
        if not E.modo_pruebas:
            return 0
        ids = {t[1] for t in ev["tags"] if len(t) > 1 and t[0] == "e" and HEX64.match(t[1])}
        for i in ids:
            E.tumbas[i] = "*"  # nadie vuelve a admitirlo
        return borrar_eventos(ids)
    if ev["kind"] == KIND_RETIRADA:
        r = retirada_valida(ev)
        if not r:
            return 0
        E.tumbas_registro[r["objetivo_sha256"]] = True
        if r.get("imagen_sha256"):
            retirar_imagen(r["imagen_sha256"])
            guardar_bloqueados()
        return borrar_eventos({e["id"] for e in ds.EVENTOS if e["kind"] == KIND_EVIDENCIA and id_registro_de(e) == r["objetivo_sha256"]})
    return 0


def aceptar(ev):
    """Misma admisión que el relay: forma, id, firma, tamaño, duplicado y límite (y las retiradas ya conocidas)."""
    if not ds.evento_valido(ev) or len(json.dumps(ev)) > 256 * 1024 or ev["id"] in ds.IDS or len(ds.EVENTOS) >= ds.MAX_EVENTOS or rechazar(ev):
        return False
    ds.EVENTOS.append(ev)
    ds.IDS.add(ev["id"])
    if ev["kind"] in TIPOS_RETIRADA:
        aplicar(ev)
    return True


def reconstruir_retiradas():
    """Al arrancar: las retiradas guardadas vuelven a surtir efecto (tumbas, imágenes bloqueadas)."""
    if ds.DATOS and (ds.DATOS / "bloqueados.txt").exists():
        for h in (ds.DATOS / "bloqueados.txt").read_text().split():
            if HEX64.match(h):
                retirar_imagen(h)
    for ev in [e for e in ds.EVENTOS if e["kind"] in TIPOS_RETIRADA]:
        aplicar(ev)
    ds.guardar_eventos()


def hashes_de(ev):
    return {t[1] for t in ev["tags"] if len(t) > 1 and t[0] == "x" and ds.HEX64.match(t[1])}


def bajar_blob(url, h):
    cuerpo, mime = _leer(f"{url}/blossom/{h}", ds.MAX_BLOB, 10)
    if mime not in ds.MIME_OK or ds.hashlib.sha256(cuerpo).hexdigest() != h:
        raise ValueError("imagen con hash o tipo incorrectos")
    return cuerpo, mime


async def sincronizar(url):
    nuevos = 0
    for _ in range(20):  # páginas por ciclo
        cur = E.cursores.get(url, 0)
        z = f"&zonas={','.join(sorted(E.zonas))}" if E.zonas else ""
        d = await asyncio.to_thread(http_json, f"{url}/nodo/sync?desde={cur}&limite=200{z}", 8)
        total, sig, evs, gen = d.get("total"), d.get("siguiente"), d.get("eventos"), d.get("gen")
        if not (isinstance(total, int) and isinstance(sig, int) and isinstance(evs, list) and isinstance(gen, int)) or sig < 0:
            raise ValueError("respuesta de sync mal formada")
        if E.gens.get(url) != gen:  # el vecino borró algo: sus posiciones cambiaron; se relee desde el principio
            E.gens[url] = gen
            if cur:
                E.cursores[url] = 0
                continue
        if cur > total:  # el vecino perdió datos: se empieza de nuevo
            E.cursores[url] = 0
            continue
        pend = E.pendientes.setdefault(url, {})
        ids_lote = {e.get("id") for e in evs[:200] if isinstance(e, dict)}
        for ev in evs[:200]:
            if isinstance(ev, dict) and admitir_sync(ev, ids_lote) and aceptar(ev):
                nuevos += 1
                for h in hashes_de(ev):
                    if h not in ds.BLOBS:
                        pend[h] = 0
        E.cursores[url] = min(sig, total)
        if sig >= total:
            break
    if nuevos:
        ds.guardar_eventos()
    for h in list(E.pendientes.get(url, {}))[:50]:
        if h in ds.BLOBS:
            E.pendientes[url].pop(h, None)
            continue
        try:
            cuerpo, mime = await asyncio.to_thread(bajar_blob, url, h)
            guardar_blob(h, cuerpo, mime)
            E.pendientes[url].pop(h, None)
        except Exception:
            E.pendientes[url][h] += 1
            if E.pendientes[url][h] >= 5:
                E.pendientes[url].pop(h, None)
    return nuevos


async def ciclo():
    cand = (E.semillas | set(E.vecinos) | E.candidatos) - {E.url}
    cand = set(list(cand)[:MAX_CANDIDATOS])

    async def uno(u):
        try:
            return u, await asyncio.to_thread(sondear, u)
        except Exception:
            return u, None

    for u, a in await asyncio.gather(*(uno(u) for u in cand)):
        if a:
            E.vecinos[u] = {"anuncio": a, "visto": time.time()}
            E.fallos.pop(u, None)
            E.candidatos.discard(u)
        else:
            E.fallos[u] = E.fallos.get(u, 0) + 1
            if E.fallos[u] >= FALLOS_PARA_OLVIDAR:
                E.vecinos.pop(u, None)
                E.candidatos.discard(u)
    ahora = time.time()
    for u in [u for u, v in E.vecinos.items() if v["anuncio"]["caduca"] < ahora - 3 * TTL_ANUNCIO]:
        E.vecinos.pop(u, None)
    # gossip: lo que cuentan los vecinos son solo candidatos; se sondean ellos mismos en el siguiente ciclo
    for u in list(E.vecinos):
        try:
            d = await asyncio.to_thread(http_json, u + "/nodo/directorio")
            for a in d.get("nodos", [])[:100]:
                if anuncio_valido(a) and a["clave"] != E.pub:
                    x = a["url"].rstrip("/")
                    if x != E.url and x not in E.vecinos and len(E.candidatos) < MAX_CANDIDATOS:
                        E.candidatos.add(x)
        except Exception:
            pass
        if E.curadores:  # listas curadas de puntos: solo de los curadores suscritos, con firma válida y más recientes (ds.admitir_lista)
            try:
                for lista in (await asyncio.to_thread(http_json, u + "/nodo/listas", 8)).get("listas", [])[:20]:
                    try:
                        n = ds.admitir_lista(lista, E.curadores)
                        if n is not None:
                            print(f"[nodo] lista curada de {lista['curador'][:8]} recibida de {u}: {n} puntos", flush=True)
                    except ValueError:
                        pass
            except Exception:
                pass
        if not E.sin_sync:
            try:
                await sincronizar(u)
            except Exception as e:
                print(f"[nodo] sync con {u} falló: {e}", flush=True)
        if ahora - E.auditoria.get(u, {}).get("t", 0) > 30 and not E.sin_sync:
            try:
                await auditar(u)
            except Exception:
                pass
    purgar_caducadas()
    f = replicas()["faltan"]
    if f != E.faltan_antes:
        E.faltan_antes = f
        if f:
            print(f"[nodo] zonas con menos de {E.replicas_min} réplicas: {f}", flush=True)


async def bucle(intervalo):
    while True:
        try:
            await ciclo()
        except Exception as e:  # el bucle no debe morir nunca
            print(f"[nodo] ciclo falló: {e}", flush=True)
        await asyncio.sleep(intervalo)


# ------------------------------------------------------------------ relé cifrado (tools/oculto.py)
_RELES = threading.BoundedSemaphore(8)  # reenvíos simultáneos como máximo: el relé no debe ser un agujero de recursos


def _evento_local(cuerpo):
    """Publica un evento en ESTE nodo por su propio relay (así pasa por las mismas comprobaciones que uno directo)."""
    async def ir():
        ev = json.loads(cuerpo)
        async with ds.websockets.connect(f"ws://127.0.0.1:{Nodo.puerto_relay}", max_size=512 * 1024, open_timeout=5) as ws:
            await ws.send(json.dumps(["EVENT", ev]))
            while True:
                d = json.loads(await asyncio.wait_for(ws.recv(), 20))
                if d[0] == "OK" and d[1] == ev.get("id"):
                    return {"ok": d[2] is True, "mensaje": str(d[3])[:200]}
    try:
        return asyncio.run(ir())
    except (OSError, ValueError, asyncio.TimeoutError, TypeError, KeyError, ds.websockets.WebSocketException):
        return {"ok": False, "mensaje": "invalid: no se pudo publicar el evento"}


def _blob_local(cab, cuerpo):
    """Sube un trozo a ESTE nodo por su propio Blossom con la autorización que traía el sobre."""
    try:
        con = http.client.HTTPConnection("127.0.0.1", Nodo.puerto_blossom, timeout=20)
        con.request("PUT", "/upload", body=cuerpo, headers={"Authorization": str(cab.get("auth", "")), "Content-Type": str(cab.get("mime", "")), "X-SHA-256": ""})
        r = con.getresponse()
        datos = r.read(4096)
        con.close()
        return {"estado": r.status, "respuesta": datos.decode("utf-8", "replace")}
    except (OSError, http.client.HTTPException):
        return {"estado": 502, "respuesta": ""}


def atender_oculto(cuerpo):
    """Abre un sobre dirigido a este nodo y devuelve la respuesta ya cifrada. Lanza ValueError si no se puede abrir."""
    cab, datos, kr = oculto.abrir(E.sk, cuerpo)
    t = cab.get("t")
    if t == "evento":
        resp = _evento_local(datos)
    elif t == "blob":
        resp = _blob_local(cab, datos)
    elif t == "senuelo":
        resp = {"ok": True}  # tráfico falso: el nodo lo gasta y no lo guarda
    else:
        resp = {"ok": False, "mensaje": "invalid: tipo desconocido"}
    return oculto.cerrar_respuesta(kr, resp)


def retransmitir(destino, cuerpo):
    """Reenvía un sobre CIFRADO a otro nodo sin mirarlo. Ni el destino ve la IP del móvil ni este relé ve el contenido.
    No añade cabeceras de identificación, no guarda nada y no sigue redirecciones. Devuelve (estado, bytes)."""
    if not _url_ok(destino) or destino.rstrip("/") == E.url or not url_permitida(destino):
        return 400, b""
    if not _RELES.acquire(blocking=False):
        return 503, b""
    try:
        req = urllib.request.Request(destino.rstrip("/") + "/nodo/oculto", data=cuerpo, method="POST",
                                     headers={"Content-Type": "application/octet-stream", "User-Agent": "moondo-nodo/0"})
        with _abridor.open(req, timeout=40) as r:
            return r.status, r.read(oculto.MAX_SOBRE + 1)[:oculto.MAX_SOBRE]
    except urllib.error.HTTPError as e:
        return e.code, b""
    except (OSError, ValueError):
        return 502, b""
    finally:
        _RELES.release()


# ------------------------------------------------------------------ HTTP: la app + /nodo*
# ------------------------------------------------------------------ puntos de interés propuestos por la red (kind 7776)
RADIO_PUNTO_M = 150
RADIO_DENUNCIA_M = 300      # una denuncia cuenta si quien denuncia dice estar a ≤300 m del sitio
MIN_AUTORES = 1             # proponentes que hacen falta para listar un sitio (con 1, `validado` es false hasta que lo propone otra persona)
DENUNCIAS_MIN = 2           # denuncias independientes que retiran un sitio de la lista de la red
RADIO_MOVER_M = 50          # quien propone mover un pin debe estar a ≤50 m de la nueva posición
COINCIDENCIA_MOVER_M = 40   # dos propuestas coinciden si sus posiciones están a ≤40 m
MOVER_MIN = 2               # autores distintos que coinciden para mover un pin
MOVER_MAX_M = 500           # un pin no se desplaza más de 500 m (más sería otro sitio)
MAX_SIN_VALIDAR = 60         # sitios sin validar que se listan por celda de geohash 6 (~1 km): los más antiguos; validado, un sitio no gasta cupo
MOTIVOS_DENUNCIA = {"no_esta_aqui", "cerrado_definitivo", "nombre_incorrecto", "no_es_un_sitio"}
_CACHE_PUNTOS = {"n": -1, "lista": []}


def _num(x, lim):
    return isinstance(x, (int, float)) and not isinstance(x, bool) and x == x and abs(x) <= lim


def _base_registro(ev):
    """Campos comunes de punto, denuncia y movimiento con TIPOS ESTRICTOS. Lo que sale de aquí se usa sin más comprobaciones
    en puntos_red (normalizar nombres, ordenar por fecha, medir distancias): un nombre que no fuera texto o una fecha que no
    fuera cadena hacía fallar /puntos para todo el mundo mientras ese evento existiera."""
    r = json.loads(ev["content"])
    if not (isinstance(r, dict) and isinstance(r.get("autor"), str) and r["autor"] == ev["pubkey"] and isinstance(r.get("firma"), str)
            and isinstance(r.get("nombre"), str) and 1 <= len(r["nombre"]) <= 100 and isinstance(r.get("fecha"), str) and len(r["fecha"]) <= 40
            and _num(r.get("lat"), 90) and _num(r.get("lon"), 180)):
        return None
    # El orden temporal decide denuncias y movimientos: una fecha futura (o que no sea una fecha) ganaría siempre a todas las demás.
    if nucleo.fecha(r["fecha"]) > datetime.now(timezone.utc) + confianza.TOLERANCIA_RELOJ:
        return None
    return r if nucleo.firma_valida(r, r["autor"], r["firma"]) else None


def _instante(r):
    return nucleo.fecha(r["fecha"])  # como instante, no como texto: «…T10:00+02:00» es anterior a «…T09:00Z»


def _retirado(primeras, denuncias, minimo):
    """¿Queda retirado el sitio? Se recorre la historia en orden: cada denunciante distinto suma una denuncia y cada persona NUEVA
    que lo propone compensa UNA (la más antigua), no todas. Repetir con la misma clave, denunciando o proponiendo, no cambia nada.
    Así, volver a proponer sin parar un sitio falso no borra de golpe lo que otros denunciaron."""
    historia = sorted([(t, 0, a) for a, t in primeras.items()] + [(_instante(d), 1, d["autor"]) for d in denuncias])
    activas = []
    for _, es_denuncia, autor in historia[1:]:  # la primera entrada es la propuesta que crea el sitio (ver puntos_red)
        if es_denuncia and autor not in activas:
            activas.append(autor)
        elif not es_denuncia and activas:
            activas.pop(0)
    return len(activas) >= minimo


def _punto_valido(ev):
    try:
        r = _base_registro(ev)
        if not r or not isinstance(r.get("tareas"), list) or not all(isinstance(t, str) and re.fullmatch(r"[a-z_]{1,24}", t) for t in r["tareas"]):
            return None
        return r
    except Exception:  # cualquier contenido ajeno: se ignora, nunca rompe la lista
        return None


def _ubicacion_autor_ok(r):
    u = r.get("ubicacion_autor")
    return isinstance(u, dict) and _num(u.get("lat"), 90) and _num(u.get("lon"), 180)


def _denuncia_valida(ev):
    try:
        r = _base_registro(ev)
        if not r or r.get("motivo") not in MOTIVOS_DENUNCIA or not _ubicacion_autor_ok(r):
            return None
        return r
    except Exception:
        return None


def _movimiento_valido(ev):
    try:
        r = _base_registro(ev)
        if not r or not _ubicacion_autor_ok(r) or not (_num(r.get("nueva_lat"), 90) and _num(r.get("nueva_lon"), 180)):
            return None
        return r
    except Exception:
        return None


def puntos_red(minimo_autores=None, denuncias_min=None):
    """Puntos de interés que la red ha propuesto: registros `punto` con firma válida cuyo autor es el del evento, agrupados por
    nombre normalizado y cercanía (≤150 m). Un grupo se lista con ≥`MIN_AUTORES` autores (por defecto 1: lo propone una persona
    que dice estar allí); `validado` es true con ≥2 autores distintos. Un grupo se RETIRA si quedan ≥`DENUNCIAS_MIN` denuncias
    (kind 7777) sin compensar de autores distintos, ajenos a los proponentes y que dicen estar a ≤300 m (ver `_retirado`).
    Posición = media de la primera propuesta de cada autor; tareas = unión (máx. 6). Los validados van primero y los que no lo
    están tienen un cupo por zona (`MAX_SIN_VALIDAR`). Cacheado mientras no cambie el número de eventos."""
    minimo_autores = MIN_AUTORES if minimo_autores is None else minimo_autores
    denuncias_min = DENUNCIAS_MIN if denuncias_min is None else denuncias_min
    if _CACHE_PUNTOS["n"] == len(ds.EVENTOS):
        return _CACHE_PUNTOS["lista"]
    grupos = []
    props = [r for r in (_punto_valido(ev) for ev in ds.EVENTOS if ev["kind"] == KIND_PUNTO) if r]
    for r in sorted(props, key=_instante):
        clave = lugar.normalizar_nombre(r["nombre"])
        if not clave:
            continue
        for g in grupos:
            if g["clave"] == clave and confianza.distancia_m(g["props"][0], r) <= RADIO_PUNTO_M:
                g["props"].append(r)
                break
        else:
            grupos.append({"clave": clave, "props": [r]})
    denuncias = [d for d in (_denuncia_valida(ev) for ev in ds.EVENTOS if ev["kind"] == KIND_DENUNCIA_PUNTO) if d]
    movimientos = [m for m in (_movimiento_valido(ev) for ev in ds.EVENTOS if ev["kind"] == KIND_MOVER_PUNTO) if m]
    lista = []
    for g in grupos:
        ps = g["props"]
        autores = {p["autor"] for p in ps}
        if len(autores) < minimo_autores:
            continue
        unicas = {}  # la primera propuesta de cada autor: repetirla no desplaza el pin ni reinicia nada
        for p in ps:
            unicas.setdefault(p["autor"], p)
        lat, lon = sum(p["lat"] for p in unicas.values()) / len(unicas), sum(p["lon"] for p in unicas.values()) / len(unicas)
        primeras = {k: _instante(p) for k, p in unicas.items()}
        inicio, ultima = min(primeras.values()), max(primeras.values())
        cuentan = [d for d in denuncias if d["autor"] not in autores and _instante(d) >= inicio and lugar.normalizar_nombre(d["nombre"]) == g["clave"]
                   and confianza.distancia_m({"lat": lat, "lon": lon}, d) <= RADIO_PUNTO_M
                   and confianza.distancia_m({"lat": lat, "lon": lon}, d["ubicacion_autor"]) <= RADIO_DENUNCIA_M]
        if _retirado(primeras, cuentan, denuncias_min):
            continue
        # Mover el pin: la última propuesta de cada autor (posterior a la última propuesta del sitio), hecha desde ≤50 m de la nueva
        # posición y a ≤500 m de la actual; se mueve si MOVER_MIN autores distintos coinciden (≤40 m entre sí) con la más reciente.
        mov = {}
        for m in movimientos:
            if (_instante(m) >= ultima and lugar.normalizar_nombre(m["nombre"]) == g["clave"]
                    and confianza.distancia_m({"lat": lat, "lon": lon}, m) <= RADIO_PUNTO_M
                    and confianza.distancia_m({"lat": m["nueva_lat"], "lon": m["nueva_lon"]}, m["ubicacion_autor"]) <= RADIO_MOVER_M
                    and confianza.distancia_m({"lat": lat, "lon": lon}, {"lat": m["nueva_lat"], "lon": m["nueva_lon"]}) <= MOVER_MAX_M
                    and (m["autor"] not in mov or _instante(m) > _instante(mov[m["autor"]]))):
                mov[m["autor"]] = m
        for ancla in sorted(mov.values(), key=_instante, reverse=True):
            a = {"lat": ancla["nueva_lat"], "lon": ancla["nueva_lon"]}
            coinciden = [m for m in mov.values() if confianza.distancia_m(a, {"lat": m["nueva_lat"], "lon": m["nueva_lon"]}) <= COINCIDENCIA_MOVER_M]
            if len(coinciden) >= MOVER_MIN:
                lat, lon = sum(m["nueva_lat"] for m in coinciden) / len(coinciden), sum(m["nueva_lon"] for m in coinciden) / len(coinciden)
                break
        tareas = list(dict.fromkeys(t for p in ps for t in p["tareas"]))[:6]
        lista.append({"nombre": ps[0]["nombre"][:100], "lat": round(lat, 6), "lon": round(lon, 6), "tareas": tareas,
                      "validadores": len(autores) - 1, "validado": len(autores) >= 2, "g": ds._gh(lat, lon, 8)})
    cupo, sin_validar = {}, []
    for p in (p for p in lista if not p["validado"]):  # `lista` va por antigüedad: una avalancha de sitios falsos no echa a los que ya estaban
        cupo[p["g"][:6]] = cupo.get(p["g"][:6], 0) + 1
        if cupo[p["g"][:6]] <= MAX_SIN_VALIDAR:
            sin_validar.append(p)
    lista = [p for p in lista if p["validado"]] + sin_validar  # `ds.puntos_de` recorta por el final
    _CACHE_PUNTOS["n"], _CACHE_PUNTOS["lista"] = len(ds.EVENTOS), lista
    return lista


LIMITE_MCP = mcp.Limite()
PREFIJO_USO = re.compile(r"^[0-9bcdefghjkmnpqrstuvwxyz]{3,6}\Z")


def uso_de(prefijo, maximo=5000):
    """Contador AGREGADO de lo que se aporta en una zona (sin ids, autores ni posiciones): por categoría de incidencia o, si no
    es una incidencia, por tipo de módulo. Sirve para ordenar las categorías de la captura según lo que se usa en esa zona."""
    cuentas = {}
    for ev in reversed(ds.EVENTOS):
        if ev["kind"] != KIND_EVIDENCIA or not any(t[0] == "g" and len(t) > 1 and t[1] == prefijo for t in ev["tags"]):
            continue
        try:
            r = json.loads(ev["content"])
            clave = r["datos"]["categoria"] if r["tipo"] == "incidencia" else r["tipo"]
        except (ValueError, KeyError, TypeError):
            continue
        if isinstance(clave, str) and re.fullmatch(r"[a-z_.]{1,40}", clave):
            cuentas[clave] = cuentas.get(clave, 0) + 1
        maximo -= 1
        if maximo <= 0:
            break
    return cuentas


class Nodo(ds.Unico):
    def _saludo(self):
        """Un nodo que nos sondea nos dice su URL: pasa a ser candidato (se sondeará nosotros antes de darlo por vivo)."""
        u = (self.headers.get("X-Moondo-Nodo") or "").rstrip("/")
        if _url_ok(u) and u != E.url and u not in E.vecinos and len(E.candidatos) < MAX_CANDIDATOS:
            E.candidatos.add(u)

    def _json(self, obj):
        self._enviar(200, json.dumps(obj, ensure_ascii=False).encode(), "application/json", {"Cache-Control": "no-store"})

    def do_GET(self):
        ruta = urllib.parse.urlsplit(self.path)
        if ruta.path.startswith("/nodo"):
            self._saludo()
        if ruta.path == "/nodo":
            return self._json(anuncio())
        if ruta.path == "/nodo/listas":  # las listas curadas firmadas que este nodo tiene (para que sus vecinos suscritos las copien)
            return self._json({"listas": list(ds.LISTAS.values())})
        if ruta.path == "/nodo/directorio":
            vivos = [v["anuncio"] for v in E.vecinos.values() if v["anuncio"]["caduca"] > time.time()]
            return self._json({"nodos": [anuncio()] + vivos})
        if ruta.path == "/nodo/sync":
            q = urllib.parse.parse_qs(ruta.query)
            try:
                desde = max(0, int(q.get("desde", ["0"])[0]))
                limite = min(200, max(1, int(q.get("limite", ["200"])[0])))
            except ValueError:
                return self._enviar(400, b'{"error":"parametros invalidos"}')
            bruto = ds.EVENTOS[desde:desde + limite]
            zonas = [z for z in q.get("zonas", [""])[0].split(",") if PREFIJO_G.match(z)][:MAX_ZONAS]
            lote = bruto
            if zonas:  # vecino parcial: solo lo de sus zonas (el cursor avanza por toda la lista)
                ids_zona = {e["id"] for e in ds.EVENTOS if e["kind"] == KIND_EVIDENCIA and en_zona(e, zonas)}
                lote = [e for e in bruto if relevante(e, zonas, ids_zona)]
            return self._json({"eventos": lote, "siguiente": desde + len(bruto), "total": len(ds.EVENTOS), "gen": E.gen})
        if ruta.path == "/nodo/tiene":
            ids = [i for i in urllib.parse.parse_qs(ruta.query).get("ids", [""])[0].split(",") if HEX64.match(i)][:50]
            return self._json({"presentes": [i for i in ids if i in ds.IDS]})
        if ruta.path == "/uso":
            g = (urllib.parse.parse_qs(ruta.query).get("g") or [""])[0]
            if not PREFIJO_USO.match(g):
                return self._enviar(400, b'{"error":"g debe ser un geohash de 3 a 6 caracteres"}')
            return self._json({"zona": g, "por_categoria": uso_de(g)})
        if ruta.path == "/nodo/replicas":
            return self._json(replicas())
        if ruta.path == "/mcp":  # el transporte solo usa POST (sin flujo SSE del servidor)
            return self._enviar(405, b'{"error":"usa POST"}', extra={"Allow": "POST"})
        contar_peticion()
        super().do_GET()

    def _mcp(self):
        contar_peticion()
        if not LIMITE_MCP.permitir(self.client_address[0]):
            return self._enviar(429, b'{"error":"demasiadas peticiones"}', extra={"Retry-After": "30"})
        try:
            n = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            n = 0
        if n < 2 or n > mcp.MAX_CUERPO:
            self.close_connection = True
            return self._enviar(413, b"")
        codigo, cuerpo = mcp.atender(self.rfile.read(n), ds.EVENTOS)
        self._enviar(codigo, cuerpo or b"", "application/json", {"Cache-Control": "no-store"})

    def do_POST(self):
        ruta = urllib.parse.urlsplit(self.path)
        if ruta.path == "/mcp":
            return self._mcp()
        if ruta.path not in ("/nodo/oculto", "/nodo/retransmitir"):
            return super().do_POST()
        contar_peticion()
        try:
            n = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            n = 0
        if n < 60 or n > oculto.MAX_SOBRE:
            self.close_connection = True
            return self._enviar(413, b"")
        cuerpo = self.rfile.read(n)
        if ruta.path == "/nodo/oculto":
            try:
                return self._enviar(200, atender_oculto(cuerpo), "application/octet-stream", {"Cache-Control": "no-store"})
            except ValueError:
                return self._enviar(400, b"")
        destino = (urllib.parse.parse_qs(ruta.query).get("a") or [""])[0]
        estado, datos = retransmitir(destino, cuerpo)
        self._enviar(estado, datos, "application/octet-stream", {"Cache-Control": "no-store"})

    def do_PUT(self):
        contar_peticion()
        super().do_PUT()


# ------------------------------------------------------------------ arranque
def cargar_clave(datos):
    if datos:
        datos.mkdir(exist_ok=True)
        f = datos / "nodo.key"
        if f.exists():
            sk = bytes.fromhex(f.read_text().strip())
        else:
            sk = os.urandom(32)
            f.write_text(sk.hex())
    else:
        sk = os.urandom(32)
    E.sk = sk
    E.pub = bip340.clave_publica(sk).hex()


def leer_semillas_firmadas(ruta):
    """app/semillas.json: lista firmada con la clave del proyecto (ver tools/firmar_semillas.py)."""
    try:
        d = json.loads(Path(ruta).read_text(encoding="utf-8"))
        if d.get("clave") == nucleo.pub_ejemplo("semillas") and nucleo.firma_valida(d, d["clave"], d["firma"]):
            return {u.rstrip("/") for u in d["semillas"] if _url_ok(u.rstrip("/"))}
    except (OSError, KeyError, ValueError, TypeError):
        pass
    return set()


def abrir_tunel(puerto, espera=40):
    """Túnel HTTPS saliente con cloudflared (sin tocar el router). Devuelve la URL pública o None."""
    try:
        p = subprocess.Popen(["cloudflared", "tunnel", "--no-autoupdate", "--url", f"http://127.0.0.1:{puerto}"],
                             stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    except FileNotFoundError:
        print("[nodo] --tunel necesita 'cloudflared' en el PATH (https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/). Sigo solo en local.", flush=True)
        return None, None
    encontrada = []

    def leer():
        for linea in p.stdout:
            m = re.search(r"https://[a-z0-9-]+\.trycloudflare\.com", linea)
            if m and not encontrada:
                encontrada.append(m.group(0))
    threading.Thread(target=leer, daemon=True).start()
    fin = time.time() + espera
    while time.time() < fin and not encontrada:
        time.sleep(0.3)
    if not encontrada:
        p.terminate()
        print("[nodo] el túnel no dio URL a tiempo. Sigo solo en local.", flush=True)
        return None, None
    return encontrada[0], p


async def principal(args):
    ds.DATOS = Path(args.datos).resolve() if args.datos else None
    ds.cargar_datos()
    ds.MIME_OK.add("application/octet-stream")  # trozos cifrados del modo privado (opacos; se sirven con nosniff y sandbox)
    cargar_clave(ds.DATOS)
    ds.POW["bits"] = max(0, min(args.pow, 32))
    ds.PUNTOS["extra"] = puntos_red
    globals()["MIN_AUTORES"], globals()["DENUNCIAS_MIN"] = max(1, args.puntos_min_autores), max(1, args.denuncias_min)
    E.curadores = [c.strip() for c in args.curadores.split(",") if c.strip()]
    if args.lista_puntos:
        n = ds.cargar_lista_curada(args.lista_puntos, E.curadores)
        print(f"{n} puntos de la lista curada cargados", flush=True)
    if args.puntos:
        print(f"{ds.cargar_puntos(args.puntos)} puntos de interés cargados", flush=True)
    if args.sin_teselas:
        ds.TESELAS["plantilla"] = None
    elif args.teselas:
        ds.TESELAS["plantilla"] = args.teselas
    if args.certificado:
        E.certificado = json.loads(Path(args.certificado).read_text(encoding="utf-8"))
        if not operadores.certificado_valido(E.certificado, E.pub):
            sys.exit("El certificado no es válido para la clave de este nodo (¿otra carpeta --datos, caducado o mal firmado?).")
    E.moderadores = {m.lower() for m in args.moderador if HEX64.match(m.lower())}
    E.modo_pruebas = args.modo_pruebas
    ds.GANCHOS["rechazar"] = rechazar
    ds.GANCHOS["despues"] = lambda ev: aplicar(ev) if ev["kind"] in TIPOS_RETIRADA else None
    reconstruir_retiradas()
    E.zonas = sorted({z.strip().lower() for z in args.zona if PREFIJO_G.match(z.strip().lower())})[:MAX_ZONAS]
    if len(E.zonas) != len(args.zona):
        sys.exit("--zona: prefijos de geohash de 1 a 8 caracteres (0-9 y b-z sin a, i, l, o)")
    E.tipo = args.tipo
    E.replicas_min = max(1, args.replicas_min)
    E.sin_sync = args.sin_sync
    E.caducar = args.caducar
    E.permitir_local = args.permitir_red_local
    E.capacidad = float(args.capacidad)
    E.url = (args.url_publica or f"http://localhost:{args.puerto_app}").rstrip("/")
    E.semillas = {u.rstrip("/") for u in args.semilla} | leer_semillas_firmadas(ds.RAIZ / "app" / "semillas.json")
    Nodo.puerto_relay = args.puerto_relay
    Nodo.puerto_blossom = args.puerto_blossom
    Nodo.ollama = args.ollama
    ds.servir(Nodo, args.puerto_app, directory=str(ds.RAIZ / "app"))
    ds.servir(ds.Blossom, args.puerto_blossom)
    tunel = None
    if args.tunel:
        url, tunel = await asyncio.to_thread(abrir_tunel, args.puerto_app)
        if url:
            E.url = url
    async with ds.websockets.serve(ds.relay, "127.0.0.1", args.puerto_relay, max_size=512 * 1024):
        print(f"Nodo {E.pub[:12]}…  {E.url}\n  app http://localhost:{args.puerto_app}/  relay /relay  blossom /blossom/  anuncio /nodo\n"
              f"  semillas: {sorted(E.semillas) or 'ninguna (primer nodo de la red)'}\n(Ctrl+C para parar)", flush=True)
        tarea = asyncio.create_task(bucle(args.intervalo))
        try:
            await asyncio.Future()
        finally:
            tarea.cancel()
            if tunel:
                tunel.terminate()


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--datos", help="carpeta donde guardar eventos, imágenes y la clave del nodo (por defecto, solo en memoria)")
    ap.add_argument("--semilla", action="append", default=[], help="URL de un nodo conocido para entrar en la red (repetible)")
    ap.add_argument("--url-publica", help="URL base con la que otros llegan a este nodo (por defecto http://localhost:<puerto-app>)")
    ap.add_argument("--tunel", action="store_true", help="abre un túnel HTTPS con cloudflared y usa su URL como URL pública")
    ap.add_argument("--capacidad", type=float, default=100, help="peticiones/min que consideras 'carga 1' (la puntuación = carga / capacidad)")
    ap.add_argument("--intervalo", type=float, default=10, help="segundos entre rondas de gossip y sincronización")
    ap.add_argument("--permitir-red-local", action="store_true", help="permite sondear nodos en localhost/red privada (pruebas)")
    ap.add_argument("--moderador", action="append", default=[], help="clave pública (hex) de un moderador cuyas retiradas (kind 7773) acepta este nodo; repetible")
    ap.add_argument("--certificado", help="archivo JSON con el certificado de operador de este nodo (tools/operadores.py certificar)")
    ap.add_argument("--pow", type=int, default=12, help="dificultad mínima (bits a cero del id, NIP-13) exigida a eventos y subidas; 0 = ninguna")
    ap.add_argument("--teselas", metavar="PLANTILLA", help="fuente de teselas del mapa con {z}/{x}/{y} (por defecto OpenStreetMap, solo pruebas)")
    ap.add_argument("--lista-puntos", metavar="ARCHIVO", help="lista CURADA y firmada de puntos de interés (tools/firmar_lista_puntos.py); solo se carga si su curador está en --curadores")
    ap.add_argument("--puntos-min-autores", type=int, default=1, help="proponentes necesarios para listar un sitio propuesto por la red (por defecto 1; `validado` exige 2)")
    ap.add_argument("--denuncias-min", type=int, default=2, help="denuncias independientes que retiran un sitio de la lista de la red (por defecto 2)")
    ap.add_argument("--curadores", default="", help="claves públicas (hex, separadas por comas) de los curadores de listas de puntos a los que este nodo se suscribe")
    ap.add_argument("--puntos", metavar="ARCHIVO", help="lista JSON de puntos de interés (nombre, lat, lon, tareas) para los «trabajitos» por cercanía")
    ap.add_argument("--sin-teselas", action="store_true", help="no sirve teselas del mapa")
    ap.add_argument("--zona", action="append", default=[], help="prefijo de geohash (1-8 caracteres) que cubre este nodo; repetible. Sin --zona cubre todo (nodo fijo grande)")
    ap.add_argument("--tipo", choices=TIPOS_NODO, default="fijo", help="«movil» = intermitente (el resto de nodos no cuenta con él para consultas)")
    ap.add_argument("--replicas-min", type=int, default=3, help="copias deseadas de cada zona; por debajo se avisa y /nodo/replicas lo lista")
    ap.add_argument("--modo-pruebas", action="store_true", help="SOLO DESARROLLO: admite borrados de prueba (kind 7779) firmados por cualquiera, para limpiar datos de prueba desde la app")
    ap.add_argument("--caducar", action="store_true", help="descarta y no acepta evidencias pasado su `valido_hasta` (un día de margen)")
    ap.add_argument("--sin-sync", action="store_true", help=argparse.SUPPRESS)  # solo pruebas: anuncia zonas pero no replica
    ap.add_argument("--ollama", nargs="?", const="http://127.0.0.1:11434")
    ap.add_argument("--puerto-app", type=int, default=8080)
    ap.add_argument("--puerto-relay", type=int, default=7777)
    ap.add_argument("--puerto-blossom", type=int, default=7778)
    try:
        asyncio.run(principal(ap.parse_args()))
    except KeyboardInterrupt:
        pass
