#!/usr/bin/env python3
"""Herramienta de los CUSTODIOS: abrir una imagen sellada (orden judicial o auditoría) dejando registro público.

Las imágenes de Moondo van selladas: cifradas en el móvil, troceadas entre nodos, y su clave repartida entre custodios
con umbral. Nadie puede abrirlas solo. Flujo (docs/PRIVACIDAD.md):

  1. python3 tools/custodio.py clave custodio.key                       cada custodio crea su clave (su pública va en app/semillas.json)
  2. python3 tools/custodio.py acceso --registro ev.json --motivo orden_judicial --referencia "Expte. 123/2026" > acceso.json
  3. python3 tools/custodio.py firmar --clave custodio.key --registro ev.json acceso.json     cada custodio que autoriza
  4. python3 tools/custodio.py parte  --clave custodio.key --registro ev.json > parte-1.json  y entrega SU parte descifrada
  5. python3 tools/custodio.py abrir --registro ev.json --acceso acceso.json --parte parte-1.json --parte parte-2.json ... \\
         --relay ws://nodo:7777 --salida imagen.webp
     Publica el acceso en el relay (kind 7774, registro público) ANTES de descifrar; si no se puede publicar, no abre.

Con --ejemplo NOMBRE en vez de --clave se usa la clave determinista de DESARROLLO de ese nombre.
"""
import argparse
import asyncio
import hashlib
import json
import os
import sys
import time
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

AQUI = Path(__file__).resolve().parent
sys.path.insert(0, str(AQUI))
import bip340  # noqa: E402
import nucleo  # noqa: E402
import sellado  # noqa: E402

KIND_ACCESO = 7774  # provisional (docs/NOSTR.md)


def _clave(a):
    return nucleo.clave_ejemplo(a.ejemplo) if getattr(a, "ejemplo", None) else bytes.fromhex(Path(a.clave).read_text().strip())


def _cargar(f):
    return json.loads(Path(f).read_text(encoding="utf-8"))


def _imagen(registro, hash_img=None):
    for i in ([registro["imagen"]] if "imagen" in registro else []) + registro.get("imagenes_adicionales", []):
        if (hash_img is None or i["hash_sha256"] == hash_img) and "sellada" in i:
            return i
    raise SystemExit("La evidencia no tiene esa imagen sellada.")


def acceso_valido(acceso, registro):
    """(ok, motivo). Firmas de custodios distintos que son destinatarios de sobres, al menos el umbral de la imagen."""
    try:
        img = _imagen(registro, acceso["imagen_sha256"])
        s = img["sellada"]
        if acceso["evidencia_sha256"] != nucleo.id_registro(registro):
            return False, "evidencia_sha256 no es el id de ese registro"
        permitidos = {o["custodio"] for o in s["sobres"]}
        firmantes = set()
        for c in acceso["custodios"]:
            if c["clave"] in permitidos and nucleo.firma_valida(acceso, c["clave"], c["firma"], excluir="custodios"):
                firmantes.add(c["clave"])
        if len(firmantes) < s["umbral"]:
            return False, f"{len(firmantes)} firmas válidas de custodios y el umbral es {s['umbral']}"
        return True, ""
    except (KeyError, TypeError, ValueError) as e:
        return False, f"registro de acceso mal formado: {e}"


def nuevo_acceso(registro, motivo, referencia, orden_sha256=None, hash_img=None):
    img = _imagen(registro, hash_img)
    a = {"version_nucleo": registro["version_nucleo"], "evidencia_sha256": nucleo.id_registro(registro), "imagen_sha256": img["hash_sha256"],
         "motivo": motivo, "referencia": referencia, "fecha": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "custodios": []}
    if orden_sha256:
        a["orden_sha256"] = orden_sha256
    return a


def firmar_acceso(acceso, sk):
    pub = bip340.clave_publica(sk).hex()
    acceso["custodios"] = [c for c in acceso["custodios"] if c["clave"] != pub] + [{"clave": pub, "firma": nucleo.firmar_registro(acceso, sk, excluir="custodios")}]
    return acceso


def parte_de(registro, sk, hash_img=None):
    pub = bip340.clave_publica(sk).hex()
    for o in _imagen(registro, hash_img)["sellada"]["sobres"]:
        if o["custodio"] == pub:
            x, y = sellado.abrir_sobre(o, sk)
            return {"custodio": pub, "x": x, "y": y.hex()}
    raise SystemExit("Esta clave no es custodio de esa imagen.")


async def publicar_acceso(relay, acceso, pow_bits=12):
    import dev_servidor as ds
    ev = {"pubkey": "", "created_at": int(time.time()), "kind": KIND_ACCESO, "tags": [["e", acceso["evidencia_sha256"]], ["moondo", acceso["version_nucleo"]]], "content": json.dumps(acceso, ensure_ascii=False)}
    sk = os.urandom(32)  # clave de un solo uso: el registro de acceso lo firman los custodios DENTRO; el evento es solo transporte
    ev["pubkey"] = bip340.clave_publica(sk).hex()
    base, n = list(ev["tags"]), 0
    while True:
        ev["tags"] = [*base, ["nonce", str(n), str(pow_bits)]] if pow_bits else base
        ev["id"] = ds.id_evento(ev)
        if not pow_bits or ds.ceros_bits(ev["id"]) >= pow_bits:
            break
        n += 1
    ev["sig"] = bip340.firmar(bytes.fromhex(ev["id"]), sk).hex()
    async with ds.websockets.connect(relay) as ws:
        await ws.send(json.dumps(["EVENT", ev]))
        r = json.loads(await asyncio.wait_for(ws.recv(), 15))
    return bool(r[2]), r[3] if len(r) > 3 else ""


def descargar_trozos(sellada, k):
    trozos = {}
    for t in sellada["trozos"]:
        if len(trozos) >= k:
            break
        try:
            with urllib.request.urlopen(t["url"].rstrip("/") + "/" + t["hash"], timeout=15) as r:
                b = r.read(8 * 1024 * 1024)
            if hashlib.sha256(b).hexdigest() == t["hash"]:
                trozos[t["i"]] = b
        except OSError:
            continue
    if len(trozos) < k:
        raise SystemExit(f"Solo he podido bajar {len(trozos)} de los {k} trozos necesarios (¿nodos caídos?).")
    return trozos


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("clave"); s.add_argument("archivo")
    s = sub.add_parser("acceso")
    s.add_argument("--registro", required=True); s.add_argument("--imagen"); s.add_argument("--motivo", required=True, choices=["orden_judicial", "auditoria_custodios"])
    s.add_argument("--referencia", required=True); s.add_argument("--orden-sha256")
    for n in ("firmar", "parte"):
        s = sub.add_parser(n); s.add_argument("--clave"); s.add_argument("--ejemplo"); s.add_argument("--registro", required=True)
        if n == "firmar":
            s.add_argument("acceso")
        else:
            s.add_argument("--imagen")
    s = sub.add_parser("abrir")
    s.add_argument("--registro", required=True); s.add_argument("--acceso", required=True); s.add_argument("--parte", action="append", default=[])
    s.add_argument("--relay", action="append", required=True); s.add_argument("--salida", required=True); s.add_argument("--pow", type=int, default=12)
    a = ap.parse_args(argv)
    if a.cmd == "clave":
        sk = os.urandom(32); Path(a.archivo).write_text(sk.hex()); print(bip340.clave_publica(sk).hex()); return
    if a.cmd == "acceso":
        print(json.dumps(nuevo_acceso(_cargar(a.registro), a.motivo, a.referencia, a.orden_sha256, a.imagen), indent=2, ensure_ascii=False)); return
    if a.cmd == "firmar":
        ac = firmar_acceso(_cargar(a.acceso), _clave(a))
        Path(a.acceso).write_text(json.dumps(ac, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"); print(f"{len(ac['custodios'])} firma(s) en {a.acceso}"); return
    if a.cmd == "parte":
        print(json.dumps(parte_de(_cargar(a.registro), _clave(a), a.imagen))); return
    registro, acceso = _cargar(a.registro), _cargar(a.acceso)
    ok, motivo = acceso_valido(acceso, registro)
    if not ok:
        raise SystemExit("Acceso no válido: " + motivo)
    img = _imagen(registro, acceso["imagen_sha256"])
    s = img["sellada"]
    partes = [(p["x"], bytes.fromhex(p["y"])) for p in map(_cargar, a.parte)]
    publicado = False
    for r in a.relay:
        try:
            ok_r, msg = asyncio.run(publicar_acceso(r, acceso, a.pow))
        except Exception as e:  # noqa: BLE001
            ok_r, msg = False, str(e)
        print(f"{r}: {'publicado' if ok_r else 'NO publicado — ' + msg}")
        publicado = publicado or ok_r
    if not publicado:
        raise SystemExit("No se pudo dejar el registro público del acceso: no abro nada.")
    datos = sellado.abrir_imagen(s, partes, descargar_trozos(s, s["k"]))
    if hashlib.sha256(datos).hexdigest() != img["hash_sha256"]:
        raise SystemExit("La imagen descifrada no coincide con el hash del registro.")
    Path(a.salida).write_bytes(datos)
    print(f"Imagen abierta en {a.salida} ({len(datos)} bytes). Acceso {nucleo.id_registro(acceso, 'custodios')[:12]}… registrado.")


if __name__ == "__main__":
    main()
