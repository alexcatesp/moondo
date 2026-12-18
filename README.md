# Evidencia (nombre provisional)

Red abierta y distribuida de **evidencias gráficas verificables**, consumible por personas y por agentes de IA. Es horizontal: cualquier tipo de evidencia (una carta de precios, una baldosa rota, una farola...) entra por un núcleo común y se especializa mediante *módulos*.

> **Estado: borrador de especificación, sin implementación.** El nombre definitivo está por decidir.

## Contenido

- `docs/ARQUITECTURA.md`: principios, capas, flujo, tecnología candidata y coste cero.
- `docs/PRIVACIDAD.md`: requisitos de privacidad y responsabilidad legal.
- `docs/MODULOS.md`: cómo añadir una vertical sin tocar el núcleo.
- `schemas/`: JSON Schema del núcleo (`evidencia`, `verificacion`, `estado`, `retirada`) y del `modulo`.
- `modulos/`: un archivo por dominio (`carta.restaurante`, `urbano.desperfecto`) y una plantilla.
- `examples/`: ejemplos de evidencia, verificación y estado.
- `tools/validar.py`: valida esquemas, módulos y ejemplos.

## Validar

```
pip install jsonschema
python3 tools/validar.py
```

## Cómo contribuir

Lee `CONTRIBUTING.md`. Lo más útil ahora: proponer módulos nuevos, revisar los esquemas y revisar el marco de privacidad.

## Próximos pasos

1. Definir el formato canónico para el hash y la firma de los registros.
2. Asignar *kinds* de Nostr (propuesta de NIP) y prototipar con Blossom.
3. Primer módulo real (p. ej. `alan.farola`) y comprobar la generalidad con módulos muy distintos.
4. Prototipo de filtro de privacidad en móvil.
5. Constituir la entidad titular (asociación o fundación) y revisar el marco legal.

## Licencias

Ver `LICENCIAS.md`: Apache-2.0 para código, esquemas y módulos; CC BY 4.0 para la documentación. Cada evidencia declara su propia licencia.
