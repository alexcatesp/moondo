# Evidencia (nombre provisional)

Red abierta y distribuida de **evidencias gráficas verificables**, consumible por personas y por agentes de IA. Es horizontal: cualquier tipo de evidencia (una carta de precios, una baldosa rota, una farola...) entra por un núcleo común y se especializa mediante *módulos*.

> **Estado: borrador de especificación, sin implementación.** El nombre definitivo está por decidir.

## Contenido

- `docs/ARQUITECTURA.md`: principios, capas, flujo, tecnología candidata y coste cero.
- `docs/PRIVACIDAD.md`: requisitos de privacidad y responsabilidad legal.
- `docs/CONFIANZA.md`: reconocimiento de claves oficiales/moderadoras y confianza agregada.
- `docs/MODULOS.md`: cómo añadir una vertical sin tocar el núcleo.
- `schemas/`: JSON Schema del núcleo (`evidencia`, `verificacion`, `estado`, `retirada`, `reconocimiento`, `confianza`, `denuncia`, `revision`, `extraccion`, `perfil`) y del `modulo`.
- `modulos/`: un archivo por dominio (`carta.restaurante`, `urbano.desperfecto`, `ambiente.ruido`, `otro`) y una plantilla.
- `examples/`: ejemplos firmados de todos los registros (evidencia, verificación, estado, retirada, denuncia, revisión, extracción, perfil, reconocimiento).
- `tools/`: `validar.py` (también comprueba las firmas BIP-340 de los ejemplos), `firmar_ejemplos.py` (regenera ids y firmas), `confianza.py` y `privacidad.py` (algoritmos de referencia), `test_referencia.py` (casos negativos), `bip340.py` y `nucleo.py`.
- `tools/validar.py`: valida esquemas, módulos y ejemplos, y sus referencias cruzadas (ids, vocabulario de estados, precisión, caducidad).

## Validar

```
pip install jsonschema
python3 tools/validar.py
python3 tools/test_referencia.py   # casos negativos y algoritmos de referencia
```

## Cómo contribuir

Lee `CONTRIBUTING.md`. Lo más útil ahora: proponer módulos nuevos, revisar los esquemas y revisar el marco de privacidad.

## Próximos pasos

1. Hecho en el borrador 0.2: `id` = SHA-256 del JSON canónico (RFC 8785), firma Schnorr BIP-340 y ejemplos firmados. Falta publicar vectores de prueba del canonizado en otros lenguajes.
2. Asignar *kinds* de Nostr (propuesta de NIP) y prototipar con Blossom.
3. Definir el primer módulo real (planificado: `alan.farola`) y comprobar la generalidad con módulos muy distintos.
4. Prototipo de filtro de privacidad en móvil.
5. Constituir la entidad titular (asociación o fundación) y revisar el marco legal.

## Licencias

Ver `LICENCIAS.md`: Apache-2.0 para código, esquemas y módulos; CC BY 4.0 para la documentación. Cada evidencia declara su propia licencia.
