# CLAUDE.md

Borrador 0.2 de una especificación (sin implementación): red abierta de evidencias gráficas verificables. Idioma: español.

## Estructura
- `schemas/`: núcleo (`evidencia`, `verificacion`, `estado`, `retirada`) y `modulo`.
- `modulos/<id>.v<N>.json`: un dominio por archivo; `_plantilla.v1.json` es la plantilla; `otro.v1` es el genérico.
- `examples/`: `evidencia-*`, `verificacion-*`, `estado-*`, `retirada-*`. Se referencian por `id`.
- `tools/validar.py`: `pip install jsonschema && python tools/validar.py` (`--ids` imprime ids, `--confianza` la salida del desperfecto). Comprueba esquemas, firmas BIP-340, referencias y confianza. Debe salir en 0; lo ejecuta CI.
- `tools/firmar_ejemplos.py`: regenera ids, referencias y firmas de `examples/` (claves deterministas, solo ejemplos). `nucleo.py`, `bip340.py`, `confianza.py`, `privacidad.py`: librería.
- `docs/CONFIANZA.md`: roles `oficial`/`moderador` por listas `reconocimiento` suscribibles; confianza = desglose + algoritmo de referencia (sin reputación).

- Registros del núcleo: evidencia, verificacion (veracidad), revision (privacidad), estado, retirada, denuncia, extraccion, perfil, reconocimiento. `confianza` es salida del consumidor, no un registro.
- Módulos de medición declaran `medicion` (magnitudes, rango, calibración); el validador lo exige a sus evidencias.

## Reglas del diseño
- `id` de registro = SHA-256 del JSON canónico sin `firma` (no se almacena). Verificación/estado/retirada apuntan al `id`, no a la imagen.
- Firmas: Schnorr BIP-340 secp256k1; claves x-only en hex.
- Un módulo no relaja el núcleo. Versión publicada inmutable (cambio incompatible = `vN+1`).
- `precision_m` de la evidencia ≥ `precision_ubicacion_m` del módulo (100 m por defecto).
- `valido_hasta` ≤ `fecha_observacion` + `caducidad_dias`. El original nunca sale del móvil (sin excepción RAW).
- Estado vigente = fecha más reciente (empate: oficial), dentro del vocabulario `estados` del módulo.

## Al cambiar ejemplos
Cambiar cualquier campo de un ejemplo invalida sus firmas y cambia su `id`: ejecuta `python tools/firmar_ejemplos.py` y luego el validador.

## Flujo de trabajo
Actualizar README.md y este archivo con cada cambio importante; tras validar, commit y push.
