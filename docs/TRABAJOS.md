# «Trabajitos» por cercanía

Objetivo: que quien usa la app cerca de un sitio (restaurante, comercio…) pueda ayudar a actualizar sus datos: la carta, los precios, si sigue abierto, el horario.

## Fase 1 (hecha, local y sin cuentas)
- Una **lista de puntos de interés** (`nombre`, `lat`, `lon`, `tareas`) la sirve cualquier **nodo** en `GET /puntos?g=<prefijos de geohash 3-6>` (`--puntos archivo.json` en `dev_servidor.py` y `nodo.py`; ejemplo: `examples/puntos-ejemplo.json`). No hay servidor central: es un endpoint más del nodo que la app ya usa.
- La app (`app/js/trabajos.js`, activar en Ajustes → «Avisarme de trabajitos») pide **solo celdas de geohash 5 (~5 km) alrededor**; la cercanía (≤150 m, haversine) se calcula **en el móvil**. El nodo no recibe tu posición exacta.
- Para los puntos cercanos consulta las evidencias de esa zona y decide qué falta: sin dato o dato caducado (`TAREAS`: carta 90 días, precio 30, oferta 14, horario 90, abierto 7). Una tarea por punto, la más cercana primero.
- Aviso en Explorar («Hacerlo» / «Ahora no»; «Ahora no» aplaza 24 h, solo en este móvil) y notificación **local** (`showNotification`) si la app está en segundo plano y diste permiso. «Hacerlo» abre la categoría correspondiente y la evidencia lleva el nombre del sitio.
- Límites reales de una PWA: no vigila geofences con la app cerrada; solo busca al abrirla, al volver a primer plano y cada 5 min mientras está abierta.

## Fase 2 (pendiente)
- Puntos de interés como **registros firmados y replicados por zona** (como las evidencias), sembrados desde datos abiertos y propuestos/corroborados por la gente, en lugar de un archivo por nodo.
- Avisos con la app cerrada: Web Push con suscripción por zona gruesa y consentimiento (el nodo guardaría un endpoint por dispositivo: se decidirá con docs/PRIVACIDAD.md) o sincronización periódica en Android.
- Evitar abuso: límite de tareas por persona y día, y que un punto falso no genere trabajo infinito.
