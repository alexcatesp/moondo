# CLAUDE.md

Borrador 0.2 de una especificación (sin implementación): red abierta de evidencias gráficas verificables. Idioma: español.

## Estructura
- `schemas/`: núcleo (`evidencia`, `verificacion`, `estado`, `retirada`) y `modulo`.
- `modulos/<id>.v<N>.json`: un dominio por archivo; `_plantilla.v1.json` es la plantilla; `otro.v1` es el genérico.
- `examples/`: `evidencia-*`, `verificacion-*`, `estado-*`, `retirada-*`. Se referencian por `id`.
- `tools/validar.py`: `pip install jsonschema && python tools/validar.py` (`--ids` imprime los ids). Debe salir en 0; lo ejecuta CI.

## Reglas del diseño
- `id` de registro = SHA-256 del JSON canónico sin `firma` (no se almacena). Verificación/estado/retirada apuntan al `id`, no a la imagen.
- Firmas: Schnorr BIP-340 secp256k1; claves x-only en hex.
- Un módulo no relaja el núcleo. Versión publicada inmutable (cambio incompatible = `vN+1`).
- `precision_m` de la evidencia ≥ `precision_ubicacion_m` del módulo (100 m por defecto).
- `valido_hasta` ≤ `fecha_observacion` + `caducidad_dias`. El original nunca sale del móvil (sin excepción RAW).
- Estado vigente = fecha más reciente (empate: oficial), dentro del vocabulario `estados` del módulo.

## Al cambiar ejemplos
Cambiar cualquier campo de una evidencia cambia su `id`: regenerar con `--ids` y actualizar las referencias de verificación, estado y retirada.

## Flujo de trabajo
Actualizar README.md y este archivo con cada cambio importante; tras validar, commit y push.
