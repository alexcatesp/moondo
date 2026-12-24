# Arquitectura (borrador 0.2)

Plataforma abierta, horizontal y distribuida donde cualquiera sube **evidencias gráficas** de cosas del mundo (un árbol de Navidad en una plaza, la carta de helados de un restaurante, una farola...) y las consume un agente de IA o cualquier otra aplicación.

## Principios

1. **Horizontal:** núcleo mínimo y genérico; lo específico vive en *módulos*.
2. **Sin punto único de fallo ni de coste:** el proyecto publica especificaciones y cliente; no opera servidores críticos.
3. **Privacidad por diseño:** solo circulan imágenes ya anonimizadas.
4. **Integridad ≠ veracidad:** el hash y la firma prueban que algo no cambió, no que sea cierto. La veracidad se modela aparte, como verificaciones firmadas.
5. **Conocimiento libre:** licencia abierta y volcados públicos periódicos para poder bifurcar el proyecto.

## Capas de datos

| Capa | Qué es | Dónde vive |
|---|---|---|
| Imagen anonimizada | WebP ~100 KB, direccionada por SHA-256 | Servidores de blobs (réplica múltiple) |
| Evidencia | Registro firmado (`evidencia.schema.json`) | Relays / nodos |
| Verificaciones | Atestaciones firmadas, solo añadir (`verificacion.schema.json`) | Relays / nodos |
| Retiradas | Tombstones multifirma (`retirada.schema.json`) | Relays / nodos, listas suscribibles |
| Extracciones | Atestaciones firmadas del resultado de leer la imagen (`extraccion.schema.json`) | Relays / nodos |
| Revisiones de privacidad | Votos firmados sobre imágenes ya anonimizadas (`revision.schema.json`) | Relays / nodos |
| Denuncias | Notificaciones firmadas de contenido problemático (`denuncia.schema.json`) | Relays / nodos |
| Perfiles | Seudónimo y términos aceptados, firmado por la propia clave (`perfil.schema.json`) | Relays / nodos |
| Reconocimientos | Listas firmadas de claves oficiales y moderadoras (`reconocimiento.schema.json`) | Relays / nodos, suscribibles |
| Módulos | Definiciones de dominio (`modulo.schema.json`) | Registro de esquemas versionado |

El agente consume `evidencia + verificaciones + confianza calculada`, nunca un "verdadero/falso". Las claves oficiales y moderadoras se declaran en listas firmadas suscribibles (`reconocimiento`); ver `docs/CONFIANZA.md`.

## Módulos

Un módulo aporta: esquema de `datos`, guía de captura, instrucciones de extracción, reglas de coherencia, perfil de privacidad y métodos de verificación. El núcleo no sabe nada de dominios concretos. Tipos desconocidos caen en `otro` con etiquetas; los que se repiten se promocionan a módulo.

Estrategia: primer módulo real acotado (planificado: contaminación lumínica / `alan.farola`, aún sin definir; mientras tanto `urbano.desperfecto` cubre farolas como categoría), segundo muy distinto (`carta.restaurante`) para comprobar que el núcleo es genérico. Congelar el formato de módulo solo tras dos o tres.

## Identificadores y firma

- **`id` del registro:** SHA-256 del JSON canónico (RFC 8785) del registro sin el campo `firma`. No se almacena. Verificaciones, estados y retiradas lo referencian como `evidencia_sha256` / `objetivo_sha256`. El hash de la imagen (`imagen.hash_sha256`) es otra cosa: identifica el blob.
- **Claves y firmas:** secp256k1 x-only y firma Schnorr (BIP-340), compatibles con Nostr. Se firma el `id` (32 bytes). Las retiradas firman el `id` del registro sin `emisores`. `tools/bip340.py` es una implementación de referencia, comprobada con los vectores 0 y 1 del BIP-340, solo para ejemplos.
- **JSON canónico:** claves ordenadas por unidades UTF-16 y números como `Number::toString` de ECMAScript (RFC 8785). `tools/nucleo.py` coincide con `JSON.stringify` de Node en la prueba de regresión (si hay Node) y **rechaza** lo que no tiene forma única: enteros fuera de ±(2^53 − 1), NaN/infinitos, sustitutos UTF-16 aislados y claves JSON duplicadas. **Vectores de prueba** para cualquier lenguaje, comprobados desde Python y JavaScript: `vectores/`.
- **Hex canónico:** claves y firmas se aceptan solo en minúsculas y con la longitud exacta (64 y 128).
- **Estado vigente:** el de `fecha` más reciente con firma válida y fecha no futura, oficial o ciudadano; empate, gana `oficial` y, si persiste, el `id` mayor. Debe estar en el vocabulario `estados` del módulo de la evidencia. Un `oficial` cuenta solo si su clave está reconocida para esa evidencia en la fecha del estado.
- **Vigencia de claves:** `desde`/`hasta` de un reconocimiento se evalúan en la **fecha del registro** (lo firmado mientras la clave era válida sigue valiendo), y ningún registro puede fecharse en el futuro (tolerancia de 10 min).
- **Vigencia:** `valido_hasta` no puede superar `fecha_observacion + caducidad_dias` del módulo; si falta, rige ese máximo.
- **Ubicación:** `ubicacion.precision_m` no puede ser menor que `precision_ubicacion_m` del módulo (100 m por defecto). Es el redondeo publicado, no la precisión del GPS.

## Flujo

**En el móvil**
1. Captura en la app (sin galería), firmada (atestación + C2PA).
2. El usuario elige el tipo de módulo.
3. Detección local de caras; matrículas y texto personal, a mano (`CARAS-MATRICULAS.md`).
4. Rechazo (primer plano, menor) o difuminado fuerte, tapando ante la duda.
5. Vista previa; la edición se declara en C2PA; el original no sale del móvil.
6. Publicación de imagen anonimizada + registro firmado.

**En los nodos (cada uno valida lo que recibe)**
7. Recomprobación ligera de privacidad (mismos detectores, ~20-40 M de parámetros).
8. Contenido ilegal (hashes conocidos) y duplicados (hash perceptual).
9. Extracción a JSON (nodos con capacidad, o el propio móvil): resultado como atestación (`extraccion`) con versión del extractor.
10. Riesgo bajo → publica y revisión por muestreo. Medio → revisores (`revision`) sobre la imagen ya difuminada (5 aprobaciones, 1 marca "no seguro" bloquea; `tools/privacidad.py`). Alto → moderador.
11. Verificación de veracidad: coherencia geo-temporal, corroboración independiente, fuentes oficiales.
12. Denuncia (`denuncia`) en cada evidencia; retirada por tombstone multifirma que cita las denuncias que la motivan.
13. Caducidad (`valido_hasta`) y reverificación periódica.

## Tecnología candidata (a prototipar)

Nostr (eventos firmados) + Blossom (blobs por SHA-256, espejado entre servidores). Alternativas evaluadas: Iroh (BLAKE3, relays), IPFS/libp2p (mala experiencia en móvil, bootstrap centralizado), protocolo AT (índice caro). La salida de confianza (`confianza.schema.json`) no es un registro de la red: la calcula cada consumidor. Los *kinds* de Nostr para cada tipo de registro están por asignar (posible NIP).

## Coste cero para el creador

- Volumen mínimo: JSON de KB e imágenes ~100 KB (≈100 GB por millón de evidencias, repartidos).
- Servidores aportados por terceros (asociaciones, universidades, centros de FP).
- Volcados periódicos en servicios gratuitos de datos abiertos.
- Cliente como PWA o F-Droid (las tiendas principales cobran cuota).
- Pendiente: quién ejecuta la extracción con modelos grandes.

## Riesgos abiertos

Spam y cuentas falsas (reputación, límites), claves de actualización de la app, nodos de arranque, falsificación con IA, borrado en red distribuida, responsabilidad de los operadores de nodo.
