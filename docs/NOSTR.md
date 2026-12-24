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
| 7771 | `evidencia` | `["t", tipo]`, `["g", prefijo geohash de 1 a 8 caracteres]` (×8, consultas por zona con `#g`), `["x", sha256]` (una por imagen), `["moondo", "0.2"]` |
| 7772 | `verificacion` | `["e", id del evento de la evidencia]`, `["moondo", "0.2"]` |

| 5 | borrado (NIP-09) | `["e", id del evento]`, `["k", "7771"]` |
| 7773 | `retirada` | `["e", id del evento]` (ver «Borrado y retirada») |
| 7774 | `acceso` a una imagen sellada (compatibilidad) | `["e", id del evento]` |
| 7775 | `fusion` de lugares (`LUGARES.md`) | `["l", lugar]` ×2 y `g` |
| 7776 | `punto`: sitio propuesto (`TRABAJOS.md`) | `["t", "punto"]` y `g` |
| 7777 | `denunciapunto`: denuncia de un sitio | `["t", "denuncia-punto"]` y `g` |
| 7778 | `movimientopunto`: mover un pin | `["t", "mover-punto"]` y `g` |
| 7779 | borrado de pruebas: solo nodos con `--modo-pruebas` | `["e", id]` |

Pendientes: estado, denuncia de una evidencia, revisión, extracción, perfil y reconocimiento (en el MVP no viajan por la red).

## Imágenes (Blossom)

> La app ya no sube imágenes: publica solo su hash (`imagen.descartada`). Esto queda para evidencias antiguas.

- Subida: `PUT {servidor}/upload` con el cuerpo de la imagen y `Authorization: Nostr <base64 del evento kind 24242>` (`t=upload`, `x=<sha256>`, `expiration`). Cabecera `X-SHA-256` con el hash.
- Descarga: `GET {servidor}/{sha256}`. El cliente **siempre recalcula el hash** y descarta la imagen si no coincide con `imagen.hash_sha256`.
- `imagen.mirrors` lista los servidores donde se subió; cualquier otro servidor con el hash sirve.

## Lo que hace y no hace el lector de la PWA

- Muestra solo evidencias con firma del registro válida, esquema válido (núcleo y módulo) y reglas de módulo (`tipo` = `esquema_ref`, `precision_m` no menor que la del módulo, `valido_hasta` dentro de la caducidad, riesgo declarado no menor que el efectivo). El resto va a «Descartadas». Un registro repetido (mismo `id`) se muestra una sola vez.
- Las verificaciones cuentan si su firma y esquema son válidos, no son del autor y son de la clave que publica el evento; cada verificador cuenta con su última verificación.
- **Aún no** aplica la confianza agregada completa, estados, retiradas de moderadores (las aplica el nodo), reconocimiento de claves, `rechazar_si` del módulo ni `estado_revision` (revisión comunitaria de privacidad): eso está en `tools/` pero no se ha portado a la app.
- Las verificaciones se piden con el filtro `#e` de las evidencias mostradas. Sin reputación, claves desechables pueden inflar «confirman»: el recuento es informativo, no una confianza.
- Solo se descargan imágenes de los servidores de Ajustes (con tiempo límite, 5 MB máximo y solo webp/jpeg/png/avif), y se comprueba el hash. Los `mirrors` de un registro ajeno se ignoran para no filtrar tu IP.
- Todo texto remoto se pinta como texto (nunca como HTML).

## Servidor de desarrollo

Con `--ollama [URL]` también se reenvían `/ollama/api/tags` y `/ollama/api/chat` (solo esos dos) a tu Ollama local, para la extracción de cartas desde el móvil por el mismo túnel. Cualquiera con acceso al túnel puede usar tu modelo: actívalo solo en redes de confianza.

Por el puerto de la app también se sirven `/relay` (WebSocket, reenviado al relay) y `/blossom/` (imágenes), para exponer todo con un único túnel HTTPS.

`python3 tools/dev_servidor.py` levanta la app (8080), un relay mínimo (7777) y un servidor Blossom (7778) **solo en tu máquina** (`127.0.0.1`). No es un nodo de producción: sin moderación. Valida la estructura de los eventos, el tamaño (256 KB por evento, 5 MB por imagen), la caducidad (`expiration`) de la autorización de Blossom y solo acepta webp/jpeg/png/avif.


## Borrado y retirada (provisional)
- **kind 5** (NIP-09): la autora o el autor borra eventos suyos (`e` = id del evento, `k` = 7771). Los nodos (`tools/nodo.py`) borran
  el evento, bloquean sus imágenes por hash si ningún otro evento las cita, recuerdan la «tumba» para no volver a aceptarlo y replican
  el propio evento de borrado.
- **kind 7773**: `content` = registro `retirada` del núcleo. Cada nodo cuenta las firmas de los moderadores que tiene configurados
  (`--moderador`) con la política por motivo de `tools/confianza.py`; si basta, borra la evidencia (se localiza por el `id` de
  registro, no por el id del evento) y bloquea `imagen_sha256`.
- `GET /nodo/sync` devuelve además `gen`: cambia cuando un nodo borra algo y los vecinos reinician su cursor.


## Prueba de trabajo (NIP-13) y claves de un solo uso
- Los eventos y las autorizaciones de subida (kind 24242) llevan una etiqueta `["nonce", n, dificultad]` y su `id` debe tener al menos
  `dificultad` bits a cero. El nodo que la exige responde `OK false "pow: N"` (relay) o `401 {"error":"pow: N"}` (Blossom).
- `autor` de una evidencia es una clave de **sesión** (1 hora) y `verificador`, una clave por evidencia verificada: la clave del evento Nostr es la misma que firma el registro, y
  la autorización de subida usa otra desechable. Ver `docs/PRIVACIDAD.md`.


## Acceso a imágenes selladas
- **kind 7774** (provisional): `content` = registro `acceso` (`schemas/acceso.schema.json`) firmado por un umbral de custodios; etiqueta `e` = id de
  la evidencia. Lo publica `tools/custodio.py abrir` antes de descifrar.
