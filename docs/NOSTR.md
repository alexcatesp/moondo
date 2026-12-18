# Transporte sobre Nostr y Blossom (MVP, kinds provisionales)

> Borrador. Los *kinds* no están asignados por ningún NIP: son valores provisionales del MVP y cambiarán.

## Eventos

Cada registro de Moondo viaja como `content` (el JSON del registro, **con su propia `firma`**) de un evento Nostr (NIP-01). Hay dos firmas independientes con la misma clave:

| Firma | Sobre qué | Quién la comprueba |
|---|---|---|
| `firma` del registro | `id` del registro (SHA-256 del JSON canónico sin `firma`, ver `ARQUITECTURA.md`) | Cualquier consumidor de Moondo, aunque reciba el registro fuera de Nostr |
| `sig` del evento Nostr | `id` del evento Nostr | Relays y clientes Nostr |

El lector exige además `registro.autor == evento.pubkey`.

| Kind (provisional) | Registro | Etiquetas |
|---|---|---|
| 7771 | `evidencia` | `["t", tipo]`, `["x", sha256 de la imagen]`, `["moondo", "0.2"]` |
| 7772 | `verificacion` | `["e", id del evento de la evidencia]`, `["moondo", "0.2"]` |

Pendientes: estado, retirada, denuncia, revisión, extracción, perfil y reconocimiento (en el MVP no viajan por la red).

## Imágenes (Blossom)

- Subida: `PUT {servidor}/upload` con el cuerpo de la imagen y `Authorization: Nostr <base64 del evento kind 24242>` (`t=upload`, `x=<sha256>`, `expiration`). Cabecera `X-SHA-256` con el hash.
- Descarga: `GET {servidor}/{sha256}`. El cliente **siempre recalcula el hash** y descarta la imagen si no coincide con `imagen.hash_sha256`.
- `imagen.mirrors` lista los servidores donde se subió; cualquier otro servidor con el hash sirve.

## Lo que hace y no hace el lector de la PWA

- Muestra solo evidencias con firma del registro válida y esquema válido (núcleo y módulo). El resto va a «Descartadas».
- Las verificaciones cuentan si su firma y esquema son válidos, no son del autor y son de la clave que publica el evento; cada verificador cuenta con su última verificación.
- **Aún no** aplica la confianza agregada completa, estados, retiradas ni reconocimiento de claves: eso está en `tools/confianza.py` pero no se ha portado a la app.
- Todo texto remoto se pinta como texto (nunca como HTML).

## Servidor de desarrollo

`python3 tools/dev_servidor.py` levanta la app (8080), un relay mínimo (7777) y un servidor Blossom (7778) **solo en tu máquina**. No es un nodo de producción: sin límites ni moderación.
