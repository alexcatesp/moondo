# «Trabajitos» por cercanía

Objetivo: que quien usa la app cerca de un sitio (restaurante, comercio…) pueda ayudar a actualizar sus datos: la carta, los precios, si sigue abierto, el horario.

## Fase 1 (hecha, local y sin cuentas)
- Una **lista de puntos de interés** (`nombre`, `lat`, `lon`, `tareas`) la sirve cualquier **nodo** en `GET /puntos?g=<prefijos de geohash 3-6>` (`--puntos archivo.json` en `dev_servidor.py` y `nodo.py`; ejemplo: `examples/puntos-ejemplo.json`). No hay servidor central: es un endpoint más del nodo que la app ya usa.
- La app (`app/js/trabajos.js`, activar en Ajustes → «Avisarme de trabajitos») pide **solo celdas de geohash 5 (~5 km) alrededor**; la cercanía (≤150 m, haversine) se calcula **en el móvil**. El nodo no recibe tu posición exacta.
- Para los puntos cercanos consulta las evidencias de esa zona y decide qué falta: sin dato o dato caducado (`TAREAS`: carta 90 días, precio 30, oferta 14, horario 90, abierto 7). Una tarea por punto, la más cercana primero.
- Aviso en Explorar («Hacerlo» / «Ahora no»; «Ahora no» aplaza 24 h, solo en este móvil) y notificación **local** (`showNotification`) si la app está en segundo plano y diste permiso. «Hacerlo» abre la categoría correspondiente y la evidencia lleva el nombre del sitio.
- Límites reales de una PWA: no vigila geofences con la app cerrada; solo busca al abrirla, al volver a primer plano y cada 5 min mientras está abierta.

## Puntos de interés distribuidos (hecho)
- **Registro `punto`** (`schemas/punto.schema.json`, kind 7776, etiquetas `g` como las evidencias): nombre, posición redondeada y qué datos se pueden actualizar. Se replica por zona igual que las evidencias.
- **Propuesta automática:** al publicar una evidencia con *nombre del sitio* en un sector con tareas (negocios, restaurantes, supermercado) la app propone también el punto, firmado con la misma clave de sesión.
- **Aceptación:** `GET /puntos` de un nodo devuelve su archivo `--puntos` más los puntos que la red ha propuesto con **≥2 autores distintos** (mismo nombre normalizado, ≤150 m; posición = media, tareas = unión). Una sola persona no crea puntos.
- **Semilla de datos abiertos:** `tools/semilla_puntos.py` convierte una respuesta de Overpass (OpenStreetMap) en la lista `--puntos` (atribución ODbL obligatoria).
- **Contador por zona sin identidad:** `GET /uso?g=<geohash 3-6>` da cuántas evidencias hay por categoría (sin ids ni autores); la app lo usa para ordenar las categorías que no son fijas.
- Pruebas: `tools/test_puntos.py`, `tools/test_uso.py`.

## Fase 2 (pendiente)
- Listas de puntos **curadas y firmadas**, a las que se suscribe cada nodo (como las listas de reconocimiento).
- Puzzle de huecos y retos de sesión (progreso de la zona en local).
- Avisos con la app cerrada: Web Push con suscripción por zona gruesa y consentimiento (el nodo guardaría un endpoint por dispositivo: se decidirá con docs/PRIVACIDAD.md) o sincronización periódica en Android.
- Evitar abuso: límite de tareas por persona y día, y que un punto falso no genere trabajo infinito.
