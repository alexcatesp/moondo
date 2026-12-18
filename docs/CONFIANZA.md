# Confianza y reconocimiento de claves (borrador 0.2)

El agente que consume la red no recibe un «verdadero/falso»: recibe la evidencia, sus verificaciones y estados, y calcula su propia confianza. Este documento fija **quién puede afirmar qué** y ofrece un algoritmo de referencia.

## Reconocimiento de claves (`reconocimiento.schema.json`)

Dos roles se deciden fuera del núcleo, con listas firmadas y suscribibles:

| Rol | Qué puede hacer | Ámbito |
|---|---|---|
| `oficial` | Emitir estados con `fuente: oficial` y verificaciones `fuente_oficial` | Obligatorio: rectángulo geográfico válido (`bbox`, mín ≤ máx, sin cruzar el antimeridiano); opcionalmente módulos y fechas |
| `moderador` | Firmar retiradas (`umbral` firmas de moderadores reconocidos y **distintos**, vigentes en la fecha de la retirada) | Toda la red del nodo que se suscribe |

- **Sin autoridad única.** Cada nodo o consumidor elige a qué emisores de listas se suscribe. El proyecto puede publicar una lista de arranque, pero nadie está obligado a usarla.
- **Suscripción:** una lista solo cuenta si su emisor está entre los que el consumidor ha elegido y su firma es válida (`confianza.listas_vigentes`). Sin suscripción no hay reconocimiento: una lista autofirmada por un desconocido no concede nada.
- La lista **más reciente** de un emisor suscrito sustituye a la anterior; así se revoca una clave (basta publicarla sin ella).
- `referencia_externa` apunta a dónde contrastar la clave fuera de la red (p. ej. la web oficial del ayuntamiento). Reconocer una clave oficial es una decisión humana de quien publica la lista.
- Un registro que dice `fuente: oficial` o `metodo: fuente_oficial` pero cuya clave **no** está reconocida (ámbito, módulo y fechas incluidos) se trata como ciudadano / se ignora.

## Confianza agregada (`confianza.schema.json`)

La salida es un **desglose**, más una puntuación opcional. No se firma ni circula por la red: la calcula cada consumidor. El desglose es lo normativo; la puntuación depende del algoritmo declarado (`algoritmo.nombre` y `version`).

Algoritmo de referencia (`tools/confianza.py`, no normativo, sin reputación de autores):

1. **Se descartan** (y se cuentan en `ignoradas`) las verificaciones con firma inválida, las del propio autor, las fechadas en el futuro, las de fuente oficial no reconocida y las corroboraciones cuya evidencia corroborante no sea del mismo módulo, de otro autor (distinto también del verificador), con firma válida y **a menos del doble de la precisión publicada**. Una misma evidencia corroborante no cuenta dos veces, y un peso 0 (`confianza: 0`) no cuenta.
2. **Un verificador cuenta una vez:** vale su verificación más reciente (a igual fecha, la que contradice); si cambia de opinión, la anterior deja de contar.
3. **Pesos:** `fuente_oficial` 0,9; `corroboracion_independiente` 0,5; `auditoria_humana` 0,4; `comprobacion_maquina` y `coherencia_geo_temporal` 0,2. Se multiplica por `confianza` (1 si falta).
4. **Puntuación:** `a_favor × (1 − en_contra)`, donde cada término combina sus pesos como «al menos una señal es cierta»: `1 − Π(1 − peso)`.
5. **`cumple_minimo_modulo`:** corroboraciones independientes ≥ `corroboraciones_minimas` del módulo (2 por defecto).
6. **`caducada`:** pasado `valido_hasta` (o `fecha_observacion + caducidad_dias`). No modifica la puntuación; el consumidor decide.
7. **Estado vigente:** entre los estados con firma válida, fecha no futura y valor dentro del vocabulario `estados` del módulo, el de fecha más reciente; en empate, el `oficial` reconocido; si persiste, el de mayor `id`. Decisión de diseño: **el último por fecha manda, incluso frente a un oficial**; el consumidor ve `estado_vigente_fuente` y puede decidir otra cosa.

## Límites conocidos

- **Revisión de privacidad sin reputación:** 5 claves nuevas bastan para aprobar riesgo medio y una sola clave desechable puede bloquear (griefing). La selección aleatoria e independiente de revisores y las imágenes trampa son responsabilidad del nodo; el registro no las impone.
- **Un oficial puede ser superado por un ciudadano posterior** (ver punto 7). Si el dominio lo necesita, el módulo o el consumidor deben exigir `fuente: oficial` para ciertos estados.
- **Independencia de dispositivo** no se comprueba: dos claves de la misma persona cuentan como independientes.
- **`examples/` no es una raíz de confianza.** Sus claves son públicas y deterministas (`sha256("evidencia-ejemplo:...")`); nadie debe cargar `examples/reconocimiento-*.json` como lista suscrita.

- Sin reputación, varias identidades falsas pueden simular corroboraciones. Mitigación futura: límites de alta, reputación y comprobación de independencia por dispositivo y ubicación. Riesgo abierto.
- Los ejemplos usan claves públicas **deterministas** (derivadas de un nombre) para poder reproducirlas; no son secretas y no deben usarse fuera de ellos.
