# Caras y matrículas: qué se ha medido y qué se recomienda

Diciembre de 2026. Pregunta: ¿se pueden detectar matrículas y mejorar la detección de caras **en el móvil, sin conexión y con licencia compatible con Apache-2.0**?

- **Caras: sí, integrado.** El mismo modelo que ya llevaba la app, pasado también por recortes de la imagen, ve caras de la mitad de tamaño. Sin pesos nuevos.
- **Matrículas: no integrado.** No se ha podido medir ningún detector. Se siguen tapando a mano.

## Caras

**El problema.** BlazeFace (*short range*, Apache-2.0, 230 KB) reduce lo que mira a 128×128. En una foto de 1280 px, una cara de 70 px le llega con 7: no la ve.

**La mejora** (`buscarCaras` en `app/js/escena.js`, usada por `detectarCaras` en `imagen.js`). Primero la imagen entera, como antes; después 26 recortes solapados (6 de 640 px y 20 de 320 px en una imagen de 1280×960), a los que se exige más confianza (0,7 en vez de 0,3). Los recortes **solo añaden** caras. Si uno falla o se agotan 6 s, queda lo encontrado hasta entonces y la app avisa de que mires tú con más cuidado las pequeñas. El tapado a mano no cambia.

**Medición** (`python tools/medir_caras.py --n 12`): 12 montajes por tamaño, los mismos para todas las configuraciones. «Acierto» = la caja, con el margen de la app, cubre al menos el 70 % de la cara y es de su tamaño.

| Ancho de la cara en la foto de 1280×960 | 200 px | 140 | 100 | 70 | 50 | 35 | 25 | Cajas falsas en 11 fotos sin caras | en 42 textos | ms por imagen (PC) |
|---|---|---|---|---|---|---|---|---|---|---|
| Imagen entera (antes) | 100 % | 83 % | 8 % | 0 % | 0 % | 0 % | 0 % | 12 | 7 | 11 |
| + recortes de 640, conf. 0,7 | 100 % | 100 % | 100 % | 17 % | 0 % | 0 % | 0 % | 12 | 7 | 80 |
| + 640 y 320, conf. 0,6 | 100 % | 100 % | 100 % | 100 % | 100 % | 42 % | 0 % | 14 | 7 | 184 |
| **+ 640 y 320, conf. 0,7 (elegida)** | 100 % | 100 % | 100 % | 100 % | 100 % | 8 % | 0 % | 13 | 7 | 126 |
| + 640 y 320, conf. 0,8 | 100 % | 100 % | 100 % | 100 % | 100 % | 0 % | 0 % | 13 | 7 | 243 |

Se elige 0,7 y no 0,6 porque una cara detectada automáticamente **no se puede destapar**: un falso positivo estropea la foto.

**Peso añadido:** 0 bytes de modelo.

**Qué no dice esta tabla:**
- Son **montajes con solo dos caras**, de frente y giradas hasta 20°. Sirve para comparar configuraciones, no para prometer un porcentaje en la calle. Nada sobre perfiles, gafas de sol, mascarillas, niños ni variedad de tonos de piel.
- Se midió con los mismos pesos en OpenCV, no con MediaPipe en un navegador. Los tiempos son de un PC cargado con otros procesos (por eso no crecen en orden); **en un móvil no se ha medido**, y de ahí el tope de 6 s.
- Las 12 cajas falsas en 11 fotos vienen de la pasada sobre la imagen entera con confianza 0,3, que ya existía. Subir ese umbral daría menos pixelados absurdos a cambio de perder caras dudosas: es una decisión del autor y no se ha tocado.

**Imágenes usadas**, todas de licencia libre y ya incluidas en paquetes de Python: retrato de Eileen Collins (NASA, dominio público; scikit-image), retrato de Grace Hopper (Marina de EE. UU., dominio público; matplotlib), fondos de scikit-image y scikit-learn, y 40 cartas sintéticas generadas por el propio guion. No se usó `lfw_subset` (caras de prensa sin licencia clara) ni ninguna foto del autor. Las imágenes no se copian al repositorio.

## Matrículas

**No hay medición**: la sesión que hizo este estudio no tenía acceso a la web, así que no se pudieron descargar modelos ni fotos libres de vehículos con matrícula, ni comprobar licencias. No se da ninguna cifra ajena de memoria.

Lo que sí se sabe con lo que hay en el repositorio:
- **EfficientDet-Lite0** (ya incluido) reconoce coches, motos, camiones y autobuses, pero COCO no tiene la clase «matrícula». La cámara ya avisa: «Hay un vehículo: tapa la matrícula a mano después».
- **Tapar el vehículo entero** sería seguro para la matrícula, pero destroza fotos en las que el coche está junto a lo que se quiere enseñar.
- **Buscar texto con Tesseract** y filtrar por la forma `0000 BBB` es posible sin pesos nuevos, pero está pensado para documentos; con placas pequeñas e inclinadas no hay motivo para confiar en él sin medirlo.

**Candidatos por comprobar** (nombre de memoria; licencia, peso y acierto **sin verificar**):

| Candidato | Qué hay que comprobar antes |
|---|---|
| `license_plate_detection_yunet` (OpenCV Zoo) | Licencia de los pesos y con qué matrículas se entrenó: si son de un solo país, puede fallar con las europeas |
| Detectores YOLO pequeños de matrículas en ONNX (p. ej. `open-image-models`) | Licencia de los **pesos** y de la base de entrenamiento: muchos derivan de código AGPL-3.0, incompatible con este proyecto |
| BlazeFace *full range* (MediaPipe), para caras | Si la variante funciona con la versión incluida y mejora a los recortes |

Los dos primeros necesitarían además ONNX Runtime Web u OpenCV.js en el móvil (varios MB, también por medir).

**Recomendación.** Seguir tapando a mano y no integrar nada sin medirlo antes: un detector que falla en silencio es peor que el aviso actual, porque da confianza. Para decidir hacen falta unas 200 fotos libres (Wikimedia Commons, CC0 o CC BY) con matrículas europeas a varias distancias, y un criterio fijado antes de medir; propuesta: ver al menos el 90 % de las placas legibles, menos de 1 falso por cada 10 fotos sin vehículos, menos de 8 MB y menos de 2 s en un móvil medio.
