# «Trabajitos» por cercanía

Objetivo: que quien usa la app cerca de un sitio (restaurante, comercio…) pueda ayudar a actualizar sus datos: la carta, los precios, si sigue abierto, el horario.

## Fase 1 (hecha, local y sin cuentas)
- Una **lista de puntos de interés** (`nombre`, `lat`, `lon`, `tareas`) la sirve cualquier **nodo** en `GET /puntos?g=<prefijos de geohash 3-6>` (`--puntos archivo.json` en `dev_servidor.py` y `nodo.py`; ejemplo: `examples/puntos-ejemplo.json`). No hay servidor central: es un endpoint más del nodo que la app ya usa.
- La app (`app/js/trabajos.js`, activar en Ajustes → «Avisarme de trabajitos») pide **solo celdas de geohash 6 (~1 km) alrededor** (más fino que 5 para recibir los puntos cercanos aunque la lista sea densa; el nodo ve un área de ~1 km, como en las consultas `#g`); la cercanía (≤150 m, haversine) se calcula **en el móvil**. El nodo no recibe tu posición exacta.
- Para los puntos cercanos consulta las evidencias de esa zona y decide qué falta: sin dato o dato caducado (`TAREAS`: carta 90 días, precio 30, oferta 14, horario 90, abierto 7). Una tarea por punto, la más cercana primero.
- Aviso en Explorar («Hacerlo» / «Ahora no»; «Ahora no» aplaza 24 h, solo en este móvil) y notificación **local** (`showNotification`) si la app está en segundo plano y diste permiso. «Hacerlo» abre la categoría correspondiente y la evidencia lleva el nombre del sitio.
- Límites reales de una PWA: no vigila geofences con la app cerrada; solo busca al abrirla, al volver a primer plano y cada 5 min mientras está abierta.

## Puntos de interés distribuidos (hecho)
- **Registro `punto`** (`schemas/punto.schema.json`, kind 7776, etiquetas `g` como las evidencias): nombre, posición redondeada y qué datos se pueden actualizar. Se replica por zona igual que las evidencias.
- **Propuesta automática:** al publicar una evidencia con *nombre del sitio* en un sector con tareas (negocios, restaurantes, supermercado) la app propone también el punto, firmado con la misma clave de sesión.
- **Aceptación:** `GET /puntos` de un nodo devuelve su archivo `--puntos` más los puntos que la red ha propuesto con **≥2 autores distintos** (mismo nombre normalizado, ≤150 m; posición = media, tareas = unión). Una sola persona no crea puntos.
- **Semilla de datos abiertos:** `tools/semilla_puntos.py` convierte una respuesta de Overpass (OpenStreetMap) en la lista `--puntos` (atribución ODbL obligatoria).
- **Contador por zona sin identidad:** `GET /uso?g=<geohash 3-6>` da cuántas evidencias hay por categoría (sin ids ni autores); la app lo usa para ordenar las categorías que no son fijas.
- **Listas curadas** (`schemas/listapuntos.schema.json`): una clave curadora (persona, asociación, ayuntamiento…) firma una lista de sitios con su atribución (ODbL si viene de OSM). Cada nodo se suscribe a los curadores que quiera: `python tools/nodo.py --lista-puntos lista.json --curadores <clave pública,…>`; sin suscripción no se carga (como las listas de reconocimiento). Prioridad al servir `/puntos`: **curada > archivo `--puntos` > propuestas de la red**; mismo nombre normalizado y ≤150 m = el mismo sitio, y un punto `cerrado: true` retira ese sitio de todas las fuentes. Flujo: `semilla_puntos.py` (Overpass → puntos) → revisar/curar a mano → `firmar_lista_puntos.py`. La curación es humana: la herramienta solo convierte y firma.
- Pruebas: `tools/test_puntos.py`, `tools/test_uso.py`.

## Sembrar la red con datos abiertos (para no depender de la iniciativa de nadie)
`tools/importar_puntos.py` trae sitios de fuentes libres y gratuitas y produce la lista que cargan los nodos (`--puntos`) o que firma un curador:
- **`osm`**: OpenStreetMap vía Overpass, por caja geográfica (≤0,2° de lado, una petición, tiempo y tamaño acotados, `User-Agent` genérico y nada tuyo en la petición). Licencia **ODbL: atribución obligatoria**.
- **`geojson`** y **`csv`**: portales de datos abiertos de ayuntamientos o de datos.gob.es, de archivo o URL; la licencia la fija el portal y hay que citarla.
- Para zonas grandes: descarga un extracto (Geofabrik) y conviértelo con `tools/semilla_puntos.py` en vez de saturar Overpass.
- Con la lista cargada, **cualquier sitio sin datos genera trabajitos** y aparece en el puzzle y en su ficha (todo en rojo), aunque nadie lo haya tocado: la app pide los datos que faltan por zona.
- Flujo: importar → (opcional) revisar a mano → `firmar_lista_puntos.py` (curador) → `nodo.py --lista-puntos … --curadores …`; o directamente `nodo.py --puntos puntos.json`.
- Otras fuentes candidatas, sin implementar: Wikidata (SPARQL), Overture Maps (extractos grandes), Foursquare OS Places. Pruebas sin red: `tools/test_importar.py`.

## Puzzle de la zona y mapa de compleción (hecho)
- **Puzzle:** con los trabajitos activados, el aviso muestra «Tu zona: 3 de 7 datos al día en 4 sitios» con una barra (`progresoZona`, radio 500 m). Cuenta **datos vigentes**, no aportes: repetir lo mismo no sube el progreso, así que no hay incentivo a inflar. Al completarlo, la mascota lo celebra (una vez al día). Todo se calcula y se guarda **solo en el móvil**; ningún nodo sabe tu progreso.
- **Mapa de Explorar:** cada marcador es **rojo** (dato caducado), **naranja** (vigente pero con menos confirmaciones independientes de las que pide su módulo, o con más contradicciones) o **verde** (completo); un grupo muestra lo más urgente (`estadoCompletud` en `app/js/completud.js`, `peorEstado` en `mapa.js`). Hay una leyenda en el mapa.
- **Ficha del sitio:** cada sitio (con evidencias o solo en la lista de puntos: «Ver ficha» en el aviso) lista sus datos con semáforo: **verde** vigente y con las confirmaciones que pide el módulo, **naranja** «1 de 2 confirmaciones», **rojo** caducado, **hueco rojo** sin datos; los que no están en verde llevan «Aportar» o «Confirmar», que abre la captura de ese dato con el nombre del sitio (`fichaLugar` en `completud.js`). Datos de contacto: módulo `negocio.contacto` (teléfono, web, correo, dirección del local; sin foto, solo lo que publica el negocio).
- **Página de lugar:** «Ver el lugar» abre una cabecera con testigos y los huecos del sitio (✓ / caducado / falta) y «Es el mismo sitio que…», que firma una `fusion` (kind 7775; vale con ≥2 personas).
- **Recompensas:** deliberadamente solo simbólicas y locales (mascota, progreso); nada canjeable, porque con cuentas anónimas incentivaría aportes falsos.

## Fase 2 (pendiente)
- Distribuir las listas curadas por la red (hoy cada nodo carga un archivo local) y descubrir curadores desde `semillas.json`.
- Retos de sesión (p. ej. «carta + horario de este sitio» con límite de tiempo, estado en local) e insignias locales.
- Avisos con la app cerrada: Web Push con suscripción por zona gruesa y consentimiento (el nodo guardaría un endpoint por dispositivo: se decidirá con docs/PRIVACIDAD.md) o sincronización periódica en Android.
- Evitar abuso: límite de tareas por persona y día, y que un punto falso no genere trabajo infinito.


## Corroborar volviendo a capturar, y retos de sesión

Un dato naranja (vigente pero con menos confirmaciones de las que pide su módulo) no se confirma con un clic —se podría «confirmar» sin haber mirado—: la ficha ofrece **Volver a capturar**. La captura nueva se compara con la existente (`app/js/comparar.js`): carta/precios/ticket por nombre de producto y precio (≥80 % de coincidencias confirma; >30 % de precios distintos contradice), incidencias por categoría (abierto frente a cerrado contradice), contacto por dígitos del teléfono y dominio de la web. Si el resultado es concluyente y la captura es de otra sesión, la app firma una verificación `corroboracion_independiente` que apunta a la captura nueva. Los **retos** (`app/js/retos.js`) son locales y simbólicos: completar hasta 3 datos del sitio en una hora; cuentan los datos vigentes, no la cantidad, y no hay nada canjeable.


## Las listas curadas viajan entre nodos

Un nodo con `--curadores CLAVE` copia, de los vecinos que descubre, las listas firmadas por esos curadores (`GET /nodo/listas`): solo si la firma vale, no está fechada en el futuro y es más reciente que la que ya tenía. Un nodo sin suscripción no adopta nada ni reenvía nada. Así una lista sembrada desde datos abiertos llega a todos los nodos que confían en ese curador sin que cada operador la cargue a mano; quien la firma es responsable de su contenido (revisa antes los nombres que identifiquen a una persona).


### Extractos de Geofabrik (`importar_puntos.py pbf`)

Mismos datos de OpenStreetMap que Overpass, sin depender de ese servidor: se descarga el extracto de la región (p. ej. `castilla-y-leon-latest.osm.pbf`, ~180 MB, de https://download.geofabrik.de/europe/spain/) y `python tools/importar_puntos.py pbf extracto.osm.pbf --bbox S,W,N,E -o puntos.json` recorta la caja (requiere `pip install osmium`; unos 4 min para una región entera). Misma atribución ODbL. Comprobado con Castilla y León: Valladolid centro ≈ 2.200 sitios con nombre; **Tudela de Duero casi ninguno (1)**: no es un fallo del importador, es que OpenStreetMap apenas tiene comercios etiquetados allí. Para pueblos así, la lista saldrá de las propias aportaciones (puntos propuestos por 2 personas) o de otra fuente abierta (portal municipal, GeoJSON/CSV).


Desde esta versión el importador de OpenStreetMap (`osm` y `pbf`) incluye también **turismo** (museos, galerías, atracciones, oficinas de turismo, miradores, alojamientos, obras de arte) y servicios (ayuntamiento, teatro, cine, centro cívico, mercado) con las tareas horario, abierto y contacto. Para un pueblo con poco comercio etiquetado es lo que más se espera encontrar.


## Añadir, validar y denunciar sitios desde la app

- **Añadir un sitio** (Captura): avisa de que hay que estar en el lugar; foto del rótulo con la cámara en directo (geolocalizada; se anonimiza y se descarta, queda su hash como evidencia), nombre tal como sale en el rótulo y tipo de sitio (bar/restaurante, alojamiento, tienda, supermercado, turismo, servicio público). Publica una evidencia `sitio.alta` y propone el punto. **Basta una persona** para listarlo; queda como «sin validar».
- **Validar:** en la ficha de un sitio sin validar, «Validar con foto del rótulo» repite el alta. Con 1 o más validadores (autores distintos del proponente) el sitio pasa a «validado» y quien lo validó gana la insignia «Validador de nuevos lugares» (local).
- **Denunciar:** en la ficha, «Denunciar este sitio» (no está aquí, cerrado definitivamente, nombre incorrecto, no es un sitio). Hay que estar a ≤300 m. Un nodo retira el sitio con 2 denuncias de personas distintas (clave de un solo uso por sitio y móvil), ajenas a quien lo propuso y posteriores a su última propuesta; quien vuelve a proponerlo reinicia el recuento. Control del abuso: una denuncia aislada no hace nada, rectificar no suma, y cada una lleva la prueba de trabajo del nodo. Sigue siendo posible que dos identidades falsas cerca de un sitio lo tumben: es la inversa de proponerlo y se corrige volviendo a proponerlo.
