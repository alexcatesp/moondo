# CLAUDE.md

Moondo: borrador 0.2 de una especificación y MVP de la app web (`app/`): red abierta de evidencias gráficas verificables. Idioma: español.

## Estructura
- `schemas/`: núcleo (`evidencia`, `verificacion`, `revision`, `estado`, `retirada`, `denuncia`, `extraccion`, `perfil`, `reconocimiento`), `confianza` (salida del consumidor) y `modulo`.
- `modulos/<id>.v<N>.json`: un dominio por archivo; `_plantilla.v1.json` es la plantilla; `otro.v1` es el genérico.
- `examples/`: un archivo firmado por registro (`evidencia-*`, `verificacion-*`, `estado-*`, `retirada-*`, `denuncia-*`, `revision-*`, `extraccion-*`, `perfil-*`, `reconocimiento-*`). Se referencian por `id`. NO son raíz de confianza (claves públicas).
- `tools/validar.py`: `pip install jsonschema && python tools/validar.py` (`--ids` imprime ids, `--confianza` la salida del desperfecto). Comprueba esquemas, firmas BIP-340, referencias y confianza. Debe salir en 0; lo ejecuta CI.
- `tools/firmar_ejemplos.py`: regenera ids, referencias y firmas de `examples/` (claves deterministas, solo ejemplos). `nucleo.py`, `bip340.py`, `confianza.py`, `privacidad.py`: librería. `test_referencia.py`: regresión (casos negativos y comparación del canonizado con Node si está instalado; ~40 s).
- `docs/CONFIANZA.md`: roles `oficial`/`moderador` por listas `reconocimiento` suscribibles; confianza = desglose + algoritmo de referencia (sin reputación).

- Registros del núcleo: evidencia, verificacion (veracidad), revision (privacidad), estado, retirada, denuncia, extraccion, perfil, reconocimiento. `confianza` es salida del consumidor, no un registro.
- Módulos de medición declaran `medicion` (magnitudes, rango, calibración); el validador lo exige a sus evidencias.

- `app/`: PWA del MVP (JS sin compilar). `app/data/` es una copia de módulos y esquemas: tras tocarlos, `python tools/sincronizar_app.py` (el validador lo comprueba). `app/vendor/`: noble (bundle de esbuild) y MediaPipe; no editar a mano. Pruebas: `node --test "app/test/*.test.mjs"` (interoperabilidad con los ejemplos firmados en Python y transporte contra `tools/dev_servidor.py`).
- Captura solo con cámara en directo y GPS obligatorio: no hay `<input type=file>` (nada de galería) ni coordenadas a mano; `ubicar()` se llama al abrir la cámara y al disparar, y la fecha se fija al disparar.
- Sin scroll: la app ocupa exactamente `100dvh` y ninguna pantalla se desplaza. Captura = asistente de 6 pasos (`foto`, `revisar`, `tipo`, `donde`, `datos`, `publicar`; `irPaso`/`avanzar` en `app/js/app.js`, validación al avanzar, barra Atrás/Siguiente fija). Explorar = una evidencia por pantalla (‹ › , deslizar o flechas; caras «Foto» y «Datos»; descartadas como última tarjeta). Listas de objetos del formulario = carril de tarjetas con scroll horizontal (`formulario.js`; es el único desplazamiento permitido), el resto paginado (`paginador` en `app.js`); durante la extracción `#datos` y la barra van `inert` bajo `#leyendo`; Ajustes en segmentos. Al tocar el estilo, no añadas contenido que desborde: comprueba a 390×844 y 360×640.
- Cámara en directo: `app/js/camara.js` (MediaPipe en modo vídeo: caras, objetos COCO, clasificador ImageNet) y `app/js/escena.js` (reglas puras y probadas: qué avisar —las caras se difuminan en directo y el disparador nunca se bloquea— y qué pista de tipo da lo visto). La mascota es `app/js/mascota.js` (SVG; estados por clase `m-*` en `css/estilo.css`). Al tocar el estilo, mantén `[hidden]{display:none!important}` y la barra de pestañas inferior.
- Varias imágenes: `imagen` (principal) + `imagenes_adicionales` (≤9, hashes distintos); el módulo fija el máximo con `captura.max_imagenes` (por defecto 1; carta 10). El validador y el lector lo comprueban. Una retirada con `imagen_sha256` puede apuntar a cualquiera de ellas.
- Flujo de captura: foto -> anonimizar -> elegir tipo (sugerido por el modelo de visión si hay `--ollama`; si no, lista) -> datos. `clasificarConVision`/`sanearSugerencias` en `app/js/extraer.js`; lo libre usa el módulo `otro` + etiqueta.
- `app/js/extraer.js`: lee platos y precios de la foto de una carta (modelo de visión de Ollama vía `/ollama/` si se arranca el servidor con `--ollama`, o OCR Tesseract vendorizado en `app/vendor/tesseract/`); siempre rellena el formulario para revisión y trabaja sobre la imagen ya anonimizada. `parsearCarta` es pura y está probada en `app/test/extraer.test.mjs`.
- `tools/dev_servidor.py`: app + relay Nostr + Blossom locales (solo desarrollo); por el puerto de la app también `/relay` y `/blossom/` (un solo túnel HTTPS). Desde un origen no local, la app usa por defecto esos caminos. `docs/NOSTR.md`: kinds provisionales 7771/7772.
- Red de nodos (prototipo): `tools/nodo.py` (extiende `dev_servidor.py`: anuncio firmado `/nodo`, gossip, replicación `/nodo/sync`), `app/js/red.js` (elige nodo por carga+latencia, sondea él mismo), `app/semillas.json` (firmado con `tools/firmar_semillas.py`, clave de DESARROLLO), `docs/NODOS.md`. Pruebas: `python tools/test_nodos.py` (3 procesos reales, ~25 s; lo ejecuta CI) y `app/test/red.test.mjs`. El anuncio usa el mismo canonizado/firma que los registros: cambiarlo exige tocar `nodo.py` y `red.js`. No pruebes con `localhost` en Windows (IPv6 lento): usa `127.0.0.1`.
- Privacidad frente a nodos: retirada propagada (`tools/nodo.py`: kind 5 y 7773, tumbas, `ds.BLOQUEADOS`, `gen` en `/nodo/sync`) y modo privado (`app/js/privado.js`: AES-GCM + Reed-Solomon 4-de-7 en GF(256), clave y trozos en el `#` del enlace; `app/test/privado.test.mjs`). Las evidencias públicas NO se cifran ni trocean a propósito (ver docs/PRIVACIDAD.md). Los nodos aceptan `application/octet-stream` solo para esos trozos.
- Sin cuentas: `app/js/anonimato.js` deriva una clave de un solo uso por evidencia (del hash de su imagen) y por verificación (del id de la evidencia) a partir del secreto del dispositivo (`moondo.sk`, nunca publicado); NO uses una clave fija para firmar registros ni eventos. Spam: prueba de trabajo NIP-13 (`crearEvento({dificultad})`, `publicarMinando`; nodos con `--pow`, 12 por defecto en `nodo.py` y 0 en `dev_servidor.py`; los tests de Python minan 12 bits). Faltan: relé/subida diferida, registro de operadores y custodios con umbral (ver docs/PRIVACIDAD.md).
- Operadores (`tools/operadores.py`, `app/js/red.js`): certificado de operador dentro del anuncio del nodo (campo `certificado`, `null` si no hay; cambiarlo exige tocar `nodo.py` y `red.js`), fundadores en `app/semillas.json` (`operadores`, vuelve a firmarse con `tools/firmar_semillas.py`), avales de ≥2 fundadores, y `elegirDiversos` (operador y proveedor únicos, ≤2 por país) para repartir trozos. Pruebas: `tools/test_operadores.py`, `app/test/red.test.mjs`, `app/test/diversidad.test.mjs` (5 nodos reales). Con poca CPU libre (Ollama, Docker) las pruebas con muchos nodos Python se vuelven inestables.
- Imágenes SIEMPRE selladas (`imagen.sellada` en `schemas/evidencia.schema.json`): `app/js/sellado.js` (Shamir GF(256) + sobres ECIES para custodios + cifrado y trozos de `privado.js`) y `tools/sellado.py` (lo mismo en Python), `tools/custodio.py` (custodios: firmar acceso, publicarlo como kind 7774 y abrir), `schemas/acceso.schema.json`. Custodios y umbral en `app/semillas.json` (`tools/firmar_semillas.py --custodios-ejemplo 5` para los de DESARROLLO). La app no publica sin sellar; «modo de pruebas» en Ajustes (por defecto solo en local) permite trozos sin 7 nodos diversos. Ya no existe el «modo privado» con enlace. Pruebas: `app/test/sellado.test.mjs`, `tools/test_custodio.py` (necesita `cryptography`). Cambiar la derivación de sobres/trozos exige tocar `sellado.js`, `privado.js` y `tools/sellado.py`.
- La app y Python deben dar el MISMO `id` y firma; cambiar la canonización exige cambiarla en `tools/nucleo.py` y `app/js/nucleo.js`.
- La app pinta texto remoto solo con `textContent` (nunca `innerHTML`).

## Reglas del diseño
- `id` de registro = SHA-256 del JSON canónico sin `firma` (no se almacena). Verificación/estado/retirada apuntan al `id`, no a la imagen.
- Firmas: Schnorr BIP-340 secp256k1; claves x-only en hex.
- Un módulo no relaja el núcleo. Versión publicada inmutable (cambio incompatible = `vN+1`).
- `precision_m` de la evidencia ≥ `precision_ubicacion_m` del módulo (100 m por defecto).
- `valido_hasta` ≤ `fecha_observacion` + `caducidad_dias`. El original nunca sale del móvil (sin excepción RAW).
- Estado vigente = fecha más reciente (empate: oficial), dentro del vocabulario `estados` del módulo.

- Retirada: política de firmas la fija el consumidor por motivo (el `umbral` del registro es informativo). Vigencia de claves en la fecha del registro; nada fechado en el futuro.
- Reconocimiento solo por suscripción (`listas_vigentes`); estado vigente = último por fecha no futura y dentro del vocabulario del módulo; riesgo efectivo = máx(declarado, base del módulo, medio si hay PII).

## Al cambiar ejemplos
Cambiar cualquier campo de un ejemplo invalida sus firmas y cambia su `id`: ejecuta `python tools/firmar_ejemplos.py` y luego el validador.

## Flujo de trabajo
Actualizar README.md y este archivo con cada cambio importante; tras validar, commit y push.
