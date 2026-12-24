# Revisión de las issues abiertas contra el código

24 de diciembre de 2026. Con el visto bueno del autor, ese día se cerraron #1, #2, #3, #4 y #6 y se abrieron #8 (retirar el código de fotos selladas y custodios) y #9 (traducir la app). Siguen abiertas #5 y #7.

| Issue | Estado | Propuesta |
|---|---|---|
| #1 Descartar imágenes tras extraer | Hecha | **Cerrar** |
| #2 Identificador de lugar y fusiones | Hecha | **Cerrar** |
| #3 Clave de sesión | Hecha | **Cerrar** |
| #4 Replicar registros por zona | Hecha; queda decidir si se retira código antiguo | **Cerrar** y abrir otra para la retirada |
| #5 Nodos móviles y fijos | A medias: falta el nodo en el móvil | Dejar abierta |
| #6 Captura por categorías | Hecha, menos los idiomas | **Cerrar** y abrir otra para traducir |
| #7 Servidor MCP | Lectura casi completa; faltan estados y anuncio | Dejar abierta |

## #1 Descartar imágenes tras extraer

- **Pide:** guardar hash, resultado y versión del extractor, no la imagen; que el agente reciba la distribución completa de lecturas.
- **Hecho:** `imagen.descartada` y `version_extractor` obligatoria con extracción (`schemas/evidencia.schema.json`, `tools/validar.py`; pruebas `test_referencia.py`, `nucleo.test.mjs`). La app no sube imágenes. La duda de conservarla un tiempo quedó resuelta: se descarta siempre.
- **Implementado en esta revisión:** la **distribución de lecturas** (`distribucion` en `tools/mcp.py`): por cada dato, cuántos testigos leyeron cada valor. Prueba: `test_distribucion_completa_de_lecturas`.
- **Falta:** nada. La app no muestra esa distribución a las personas, pero la issue solo la pide para el agente.

## #2 Identificador de lugar

- **Pide:** geohash de 8 + nombre normalizado, celdas vecinas, fusiones corroboradas y página de lugar.
- **Hecho:** `tools/lugar.py` y `app/js/lugar.js` con vectores comunes; `fusion.schema.json`; declarar una fusión desde la ficha («Es el mismo sitio que…», `declararFusion`) y página de lugar (`pintarLugar`). Pruebas: `test_lugar.py`, `lugar.test.mjs`.
- **Implementado en esta revisión:** la herramienta `lugar` del MCP no aplicaba las fusiones; ahora sí, con dos autores distintos. Prueba: `test_lugar_une_las_fusiones_con_dos_autores`.
- **Falta:** nada.

## #3 Clave de sesión

- **Pide:** una clave por hora, contada desde la primera foto, y un solo testigo por clave y lugar.
- **Hecho:** `claveParaEvidencia` en `app/js/anonimato.js` (la sesión sobrevive al cierre de la app: solo se guarda su inicio); recuento en `testigos_por_lugar` y `confianza.calcular`. Pruebas: `anonimato.test.mjs`, `test_lugar.py`, `test_referencia.py`.
- **Falta:** nada. El límite conocido (abrir sesiones a propósito) sigue escrito en `CONFIANZA.md`.

## #4 Replicar registros de texto por zona

- **Pide:** réplicas completas por zona, descubrimiento, detección de réplicas que faltan y retiradas entre réplicas parciales.
- **Hecho:** zonas en el anuncio firmado, `/nodo/sync?zonas=`, `/nodo/replicas`, auditoría por muestreo, borrados que siempre viajan (`tools/nodo.py`). Pruebas: `test_zonas.py`, `test_nodos.py`.
- **Falta (decisión del autor):** retirar el código de imágenes selladas y custodios (`sellado.js`, `sellado.py`, `custodio.py`). La app ya no sella nada, pero quitarlo impediría abrir evidencias selladas antiguas, si las hay.

## #5 Nodos móviles y fijos

- **Pide:** dos tipos de nodo, zonas por prefijo, réplicas mínimas, caducidad y que el móvil sea nodo.
- **Hecho:** `--tipo`, `--zona`, `--replicas-min`, `--caducar`; la app prefiere los fijos (`app/js/red.js`) y guarda lo visto para leer sin conexión (`app/js/cache.js`). Pruebas: `test_zonas.py`, `red.test.mjs`, `cache.test.mjs`.
- **Falta (grande):** que el móvil sirva su zona a otros. Una web no acepta conexiones entrantes: hay que elegir entre WebRTC y relés.

## #6 Captura por categorías

- **Pide:** rejilla de un toque, foto solo cuando aporta, módulos que declaren si llevan imagen, identificador estable, frecuencia sin identidad.
- **Hecho:** `app/js/categorias.js`, `captura.imagen` (`obligatoria`, `opcional`, `ausente`), módulos `incidencia`, `lugar.publico`, `contenedor`…, «Sigue igual / Ya no está», orden por uso local y por el contador de zona (`GET /uso`). Pruebas: `categorias.test.mjs`, `test_uso.py`. El diseño evolucionó por decisiones posteriores: ya no hay botón de «abierto», y los datos de negocios se aportan desde la ficha.
- **Falta:** etiquetas traducibles. La app entera está solo en español: es otra tarea.

## #7 Servidor MCP

- **Pide:** consulta por zona, filtros, desglose de confianza con distribución, detalle firmado, lista de módulos y estados, solo lectura y contrato estable.
- **Hecho:** seis herramientas de lectura, por HTTP y por stdio, con firmas comprobadas y texto saneado (`tools/mcp.py`, `test_mcp.py`).
- **Implementado en esta revisión:**
  - Herramienta `modulos`: tipos, categorías, estados, caducidad y mínimos.
  - Filtros `categoria`, `solo_vigentes` y `confianza_minima` en `buscar_evidencias`.
  - `contrato` (versión del formato) en cada respuesta.
  - **Error corregido:** `obtener_evidencia` devolvía siempre vacía la lista de verificaciones, porque buscaba el campo `autor` en vez de `verificador`.
  - **Error corregido:** una sola verificación mal formada de cualquiera dejaba `confianza` sin respuesta para todas las evidencias.
- **Falta:**
  - Buscar por punto y radio (hoy, por prefijo de geohash).
  - Estados y reconocimientos en la confianza: esos registros aún no viajan por la red y necesitan *kinds* (decisión del autor).
  - Anunciar el servicio en el anuncio del nodo: cambia un formato firmado.
  - Probarlo con asistentes web, que exigen una URL pública.
  - Escritura por agentes: la propia issue la deja para más adelante.
