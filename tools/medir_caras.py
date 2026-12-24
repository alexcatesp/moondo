#!/usr/bin/env python3
"""Mide el detector de caras de la app (BlazeFace, el mismo .tflite de app/vendor/mediapipe) sin red ni navegador.

    pip install opencv-python scikit-image scikit-learn matplotlib pillow numpy
    python tools/medir_caras.py [--ver carpeta]

Compara pasar la imagen entera (lo que hacía la app) con pasarla además por RECORTES solapados. Material: solo imágenes de
licencia libre que ya traen esos paquetes (ver docs/CARAS-MATRICULAS.md); son montajes, con DOS caras distintas. Sirve para
comparar configuraciones entre sí, no para prometer un porcentaje en la calle.
"""
import argparse
import time
from pathlib import Path

import cv2
import numpy as np

RAIZ = Path(__file__).resolve().parent.parent
MODELO = RAIZ / "app/vendor/mediapipe/blaze_face_short_range.tflite"
ANCHO, ALTO = 1280, 960


def anclas():
    out = []
    for celdas, n in ((16, 2), (8, 6)):
        for y in range(celdas):
            for x in range(celdas):
                out += [((x + .5) / celdas, (y + .5) / celdas)] * n
    return np.array(out)


ANCLAS = anclas()


class Detector:
    def __init__(self):
        self.red = cv2.dnn.readNetFromTFLite(str(MODELO), cv2.dnn.ENGINE_CLASSIC)  # el motor nuevo de OpenCV 5 solo devuelve una salida

    def __call__(self, img):
        """[(x, y, w, h, puntuación)] con conf ≥ 0,3; preproceso de MediaPipe: 128×128 con bandas negras y rango [-1, 1]."""
        h, w = img.shape[:2]
        lado = max(h, w)
        lienzo = np.zeros((lado, lado, 3), np.uint8)
        dx, dy = (lado - w) // 2, (lado - h) // 2
        lienzo[dy:dy + h, dx:dx + w] = img
        peq = cv2.resize(lienzo, (128, 128), interpolation=cv2.INTER_AREA if lado > 128 else cv2.INTER_LINEAR)
        self.red.setInput(cv2.dnn.blobFromImage(peq, 1 / 127.5, (128, 128), (127.5,) * 3))
        reg, cla = self.red.forward(["regressors", "classificators"])
        reg, cla = reg.reshape(-1, 16), cla.reshape(-1)
        p = 1 / (1 + np.exp(-np.clip(cla.astype(float), -100, 100)))
        cajas = []
        for i in np.nonzero(p >= .3)[0]:
            cx, cy = ANCLAS[i] + reg[i, :2] / 128
            bw, bh = reg[i, 2:4] / 128
            cajas.append(((cx - bw / 2) * lado - dx, (cy - bh / 2) * lado - dy, bw * lado, bh * lado, float(p[i])))
        return fundir(cajas)


def iou(a, b):
    x, y = max(a[0], b[0]), max(a[1], b[1])
    i = max(0, min(a[0] + a[2], b[0] + b[2]) - x) * max(0, min(a[1] + a[3], b[1] + b[3]) - y)
    return i / max(1e-9, a[2] * a[3] + b[2] * b[3] - i)


def fundir(cajas, umbral=.3):
    out = []
    for c in sorted(cajas, key=lambda c: -c[4]):
        if all(iou(c, o) < umbral for o in out):
            out.append(c)
    return out


def recortes(w, h, lado, solape=.25):
    """Esquinas de los recortes cuadrados que cubren la imagen con ese solape mínimo."""
    def eje(t):
        if t <= lado:
            return [0]
        n = int(np.ceil((t - lado) / (lado * (1 - solape)))) + 1
        return [round(i * (t - lado) / (n - 1)) for i in range(n)]
    return [(x, y) for y in eje(h) for x in eje(w)]


def detectar(det, img, lados=(), conf=.3):
    """Imagen entera (conf 0,3) más recortes de cada lado, a los que se exige `conf`."""
    h, w = img.shape[:2]
    cajas = det(img)
    for lado in lados:
        for x, y in recortes(w, h, lado):
            for c in det(img[y:y + lado, x:x + lado]):
                if c[4] >= conf:
                    cajas.append((c[0] + x, c[1] + y, *c[2:]))
    return fundir(cajas)


# ---------------------------------------------------------------- material
def leer(ruta):
    img = cv2.imdecode(np.fromfile(str(ruta), np.uint8), cv2.IMREAD_COLOR)
    return cv2.cvtColor(img, cv2.COLOR_BGR2RGB)


def material(det):
    import matplotlib
    import skimage
    import sklearn
    sk = Path(skimage.__file__).parent / "data"
    im = Path(sklearn.__file__).parent / "datasets/images"
    caras = []
    for ruta in (sk / "astronaut.png", Path(matplotlib.__file__).parent / "mpl-data/sample_data/grace_hopper.jpg"):
        img = leer(ruta)
        x, y, w, h, p = max(det(img), key=lambda c: c[4])  # a tamaño grande el detector acierta: da la caja de referencia
        m = .45
        x0, y0 = max(0, int(x - w * m)), max(0, int(y - h * m))
        caras.append((img[y0:int(y + h * (1 + m)), x0:int(x + w * (1 + m))], w, p))
    nombres = ["coffee.png", "rocket.jpg", "brick.png", "grass.png", "gravel.png", "chelsea.png", "coins.png", "clock_motion.png", "motorcycle_left.png"]
    fondos = {n: leer(sk / n) for n in nombres if (sk / n).exists()}
    fondos |= {"china.jpg": leer(im / "china.jpg"), "flower.jpg": leer(im / "flower.jpg")}
    fondos = {n: cv2.resize(f, (ANCHO, ALTO), interpolation=cv2.INTER_CUBIC) for n, f in fondos.items()}
    textos = {f"escaneo {n}": cv2.resize(leer(sk / n), (ANCHO, ALTO), interpolation=cv2.INTER_CUBIC) for n in ("page.png", "text.png")}
    return caras, fondos, textos | {f"carta {i}": carta(i) for i in range(40)}


def carta(semilla):
    """Carta o etiqueta sintética: columnas de nombres y precios, que es lo que el detector confunde con caras."""
    from PIL import Image, ImageDraw, ImageFont
    from matplotlib import font_manager
    r = np.random.default_rng(semilla)
    claro = r.random() < .7
    fondo, tinta = ((245, 240, 225), (30, 25, 20)) if claro else ((35, 35, 40), (235, 230, 215))
    img = Image.new("RGB", (ANCHO, ALTO), fondo)
    d = ImageDraw.Draw(img)
    familia = ("DejaVu Sans", "DejaVu Serif", "DejaVu Sans Mono")[semilla % 3]
    t = int(r.integers(16, 64))
    fuente = ImageFont.truetype(font_manager.findfont(familia), t)
    platos = ["Croquetas", "Café solo", "Tortilla", "Menú del día", "Agua 50 cl", "Ensalada mixta", "Pulpo", "Helado", "Pan", "Caña"]
    for y in range(20, ALTO - t, int(t * 1.5)):
        d.text((40, y), str(r.choice(platos)), tinta, fuente)
        d.text((ANCHO - 40 - 5 * t, y), f"{r.integers(1, 40)},{r.integers(0, 100):02d} €", tinta, fuente)
    m = cv2.getRotationMatrix2D((ANCHO / 2, ALTO / 2), float(r.uniform(-6, 6)), 1)
    return cv2.warpAffine(np.array(img), m, (ANCHO, ALTO), borderValue=fondo)


def montaje(cara, ancho_ref, fondo, tam, r):
    """Pega la cara con `tam` píxeles de ancho, girada, con otra luz y algo de ruido. Devuelve (imagen, caja verdadera)."""
    k = tam / ancho_ref
    c = cv2.resize(cara, None, fx=k, fy=k, interpolation=cv2.INTER_AREA)
    if r.random() < .5:
        c = c[:, ::-1]
    h, w = c.shape[:2]
    m = cv2.getRotationMatrix2D((w / 2, h / 2), float(r.uniform(-20, 20)), 1)
    masc = np.zeros((h, w), np.uint8)
    cv2.ellipse(masc, (w // 2, h // 2), (int(w * .46), int(h * .48)), 0, 0, 360, 255, -1)
    c, masc = cv2.warpAffine(c, m, (w, h)), cv2.warpAffine(masc, m, (w, h))[..., None] / 255
    c = np.clip(c * r.uniform(.55, 1.25), 0, 255)
    x, y = int(r.integers(0, ANCHO - w)), int(r.integers(0, ALTO - h))
    img = fondo.astype(float).copy()
    img[y:y + h, x:x + w] = img[y:y + h, x:x + w] * (1 - masc) + c * masc
    img = np.clip(img + r.normal(0, 4, img.shape), 0, 255).astype(np.uint8)
    return img, (x + (w - tam) / 2, y + (h - tam) / 2, tam, tam)


def tapada(verdad, cajas, margen=.25):
    """¿Queda cubierto ≥70 % de la cara con el margen que añade la app, y con una caja de su tamaño? (Sin lo segundo, un falso
    positivo que ocupa media foto contaría como acierto.)"""
    for x, y, w, h, _ in cajas:
        if iou((x, y, w, h), verdad) < .3:
            continue
        a = (x - w * margen, y - h * margen, w * (1 + 2 * margen), h * (1 + 2 * margen))
        ix = max(0, min(a[0] + a[2], verdad[0] + verdad[2]) - max(a[0], verdad[0]))
        iy = max(0, min(a[1] + a[3], verdad[1] + verdad[3]) - max(a[1], verdad[1]))
        if ix * iy >= .7 * verdad[2] * verdad[3]:
            return True
    return False


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--n", type=int, default=24, help="montajes por tamaño")
    ap.add_argument("--ver", help="carpeta donde guardar algunos montajes")
    a = ap.parse_args()
    det = Detector()
    caras, fondos, textos = material(det)
    print("caras de referencia:", [(round(w), round(p, 2)) for _, w, p in caras])
    confs = {"entera": ((), .3)} | {f"+640 conf {c}": ((640,), c) for c in (.7,)} | {f"+640+320 conf {c}": ((640, 320), c) for c in (.6, .7, .8)}
    tams = (200, 140, 100, 70, 50, 35, 25)
    limpios = [f for n, f in fondos.items()]
    print("recortes:", {l: len(recortes(ANCHO, ALTO, l)) for l in (640, 320)}, "de", ANCHO, "x", ALTO)
    print(f"{'configuración':22}" + "".join(f"{t:>6}px" for t in tams) + "   cajas falsas: fotos  textos   ms")
    for nombre, (lados, c) in confs.items():
        r = np.random.default_rng(7)  # los mismos montajes para todas
        fila = []
        for t in tams:
            ok = 0
            for i in range(a.n):
                cara, ref, _ = caras[i % len(caras)]
                img, verdad = montaje(cara, ref, limpios[i % len(limpios)], t, r)
                ok += tapada(verdad, detectar(det, img, lados, c))
                if a.ver and nombre == "entera" and i < 2:
                    cv2.imencode(".jpg", cv2.cvtColor(img, cv2.COLOR_RGB2BGR))[1].tofile(str(Path(a.ver) / f"{t}_{i}.jpg"))
            fila.append(ok / a.n)
        fp = [sum(len(detectar(det, f, lados, c)) for f in g.values()) for g in (fondos, textos)]
        t0 = time.perf_counter()
        for f in limpios:
            detectar(det, f, lados, c)
        ms = (time.perf_counter() - t0) * 1000 / len(limpios)
        print(f"{nombre:22}" + "".join(f"{100 * x:>7.0f}%" for x in fila) + f"      {fp[0]:>8} en {len(fondos)} {fp[1]:>4} en {len(textos)}  {ms:>5.0f}", flush=True)


if __name__ == "__main__":
    main()
