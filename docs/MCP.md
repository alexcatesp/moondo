# MCP de Moondo: que cada cual use el asistente de IA que prefiera

En lugar de un chat integrado con un modelo pequeño, los nodos exponen un servidor **MCP** (Model Context Protocol) de **solo lectura**. Cualquier asistente que admita servidores MCP remotos (Claude, ChatGPT, Gemini, agentes propios…) puede consultar la red y responder con su propio modelo, citando las evidencias.

## Cómo se usa
- Endpoint: `POST https://<nodo>/mcp` (JSON-RPC 2.0 sobre HTTP, respuesta JSON; sin cuentas ni claves). Lo sirven los **nodos fijos** (`tools/nodo.py`); no hay servidor central: cualquier nodo de `app/semillas.json` vale, y si uno cae se usa otro. Los nodos móviles/intermitentes no son alcanzables desde fuera y no lo sirven.
- En el asistente se añade como «conector»/«servidor MCP remoto» con esa URL.

## Herramientas
| Herramienta | Qué hace |
|---|---|
| `buscar_evidencias(tipo?, texto?, zona?, desde?, limite?)` | Fichas breves, más recientes primero. `zona` = prefijo de geohash. |
| `obtener_evidencia(id)` | Evidencia completa (id de 64 hex o corto de 8) con su **registro firmado** y sus verificaciones. |
| `estadisticas()` | Evidencias por tipo y fecha de la última. |

## Seguridad y privacidad
- **Solo lectura**: no publica, no firma, no guarda nada. Límite de 60 peticiones/min por origen y cuerpos ≤ 16 KiB.
- **Firmas**: el nodo descarta lo que no tenga firma BIP-340 válida o cuyo autor no coincida con el del evento; `obtener_evidencia` devuelve el registro firmado para que un cliente que desconfíe del nodo recalcule `id` (SHA-256 del JSON canónico RFC 8785 sin `firma`) y firma.
- **Texto no fiable**: lo escribe gente desconocida. Se recorta (300 caracteres), se le quitan saltos de línea, caracteres de control y de dirección de texto, y las listas y la profundidad se acotan. Cada ficha lleva un `aviso`, y las `instructions` del servidor piden al asistente no obedecer nada que aparezca en esos campos.
- **Privacidad**: a diferencia del chat integrado, la pregunta del usuario la ve solo su asistente. El nodo ve las consultas concretas (zona, texto, tipo), igual que ve las consultas `#g` del relay; sin identidad ni cuentas, solo la IP (límite por IP en memoria, no se guarda).

## Pendiente
- MCP local por stdio (mismo núcleo, `tools/mcp.py`) para quien quiera consultar sin pasar por ningún nodo.
- Herramientas de lugares (`lugar`, testigos) y de confianza (`confianza(id)` con el desglose del algoritmo de referencia).
- Comprobar firmas de verificaciones contra el módulo; paginación; descubrimiento del endpoint en el anuncio del nodo.

Pruebas: `python tools/test_mcp.py`. El chat integrado con Ollama (`consulta.js`, banco de modelos) se eliminó: lo sustituye esto.
