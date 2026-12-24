# MCP de Moondo: que cada cual use el asistente de IA que prefiera

En lugar de un chat integrado con un modelo pequeño, los nodos exponen un servidor **MCP** (Model Context Protocol) de **solo lectura**. Cualquier asistente que admita servidores MCP remotos (Claude, ChatGPT, Gemini, agentes propios…) puede consultar la red y responder con su propio modelo, citando las evidencias.

## Cómo se usa
- Endpoint: `POST https://<nodo>/mcp` (JSON-RPC 2.0 sobre HTTP, respuesta JSON; sin cuentas ni claves). Lo sirven los **nodos fijos** (`tools/nodo.py`); no hay servidor central: cualquier nodo de `app/semillas.json` vale, y si uno cae se usa otro. Los nodos móviles/intermitentes no son alcanzables desde fuera y no lo sirven.
- En el asistente se añade como «conector»/«servidor MCP remoto» con esa URL.

## Herramientas
| Herramienta | Qué hace |
|---|---|
| `buscar_evidencias(tipo?, categoria?, texto?, zona?, desde?, solo_vigentes?, confianza_minima?, limite?, pagina?)` | Fichas breves, más recientes primero. `zona` = prefijo de geohash. `confianza_minima` va de 0 a 1: una evidencia sin corroborar puntúa 0. Devuelve `pagina` y `hay_mas`: si es true, pide la siguiente página. |
| `obtener_evidencia(id)` | Evidencia completa (id de 64 hex o corto de 8) con su **registro firmado** y sus verificaciones (resultado, método, fecha, detalle). |
| `lugar(nombre, zona?)` | Evidencias de un mismo sitio (nombre normalizado en celdas vecinas) y **testigos distintos** (varias fotos de una persona en una hora = un testigo). Incluye los lugares fusionados por ≥2 autores. `distribucion` da, dato a dato, **todas** las lecturas vigentes y cuántos testigos hay de cada una (4 leen 9 €, 1 lee 10 €). |
| `confianza(id)` | Algoritmo de referencia: desglose (corroboraciones, contradicciones, caducidad, mínimo del módulo) y puntuación. Sin listas de oficiales/moderadores suscritas. |
| `verificar_firma(id)` | Recalcula el id y comprueba la firma BIP-340. |
| `estadisticas()` | Evidencias por tipo y fecha de la última. |
| `modulos()` | Tipos de evidencia, con sus categorías, estados, caducidad, corroboraciones mínimas y si llevan imagen. |

**Contrato.** Cada respuesta lleva `contrato` (hoy `1.1`). El segundo número sube al añadir campos; el primero, si alguno cambia de sentido o desaparece.

## Seguridad y privacidad
- **Solo lectura**: no publica, no firma, no guarda nada. Límite de 60 peticiones/min por origen y cuerpos ≤ 16 KiB.
- **Firmas**: el nodo descarta lo que no tenga firma BIP-340 válida o cuyo autor no coincida con el del evento; `obtener_evidencia` devuelve el registro firmado para que un cliente que desconfíe del nodo recalcule `id` (SHA-256 del JSON canónico RFC 8785 sin `firma`) y firma.
- **Texto no fiable**: lo escribe gente desconocida. Se recorta (300 caracteres), se le quitan saltos de línea, caracteres de control y de dirección de texto, y las listas y la profundidad se acotan. Cada ficha lleva un `aviso`, y las `instructions` del servidor piden al asistente no obedecer nada que aparezca en esos campos.
- **Privacidad**: a diferencia del chat integrado, la pregunta del usuario la ve solo su asistente. El nodo ve las consultas concretas (zona, texto, tipo), igual que ve las consultas `#g` del relay; sin identidad ni cuentas, solo la IP (límite por IP en memoria, no se guarda).

## MCP local por stdio (sin pasar por ningún nodo de Moondo)
`python tools/mcp.py --relay ws://127.0.0.1:7777` habla MCP por stdin/stdout (un JSON por línea) y lee evidencias y verificaciones directamente de un relay Nostr (cualquiera), con caché de 60 s. Las firmas se comprueban en TU máquina, y el relay solo ve una consulta genérica de lectura, no tus preguntas. Config de ejemplo para un cliente de escritorio:
```json
{"mcpServers": {"moondo": {"command": "python", "args": ["tools/mcp.py", "--relay", "ws://127.0.0.1:7777"]}}}
```

## Pendiente
- Reconocimientos (oficiales/moderadores) y estados en la confianza: esos registros aún no viajan por la red.
- Búsqueda por punto y radio, y descubrimiento del endpoint en el anuncio del nodo (cambia un formato firmado).
- Probar con asistentes web (ChatGPT, Gemini, Claude web): exigen URL HTTPS pública (túnel), aplazado hasta publicar.

Pruebas: `python tools/test_mcp.py`. El chat integrado con Ollama (`consulta.js`, banco de modelos) se eliminó: lo sustituye esto.
