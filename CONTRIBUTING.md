# Cómo contribuir

El proyecto está en **borrador de especificación** con un MVP de app web (`app/`, ver README). Las contribuciones más útiles ahora:

1. **Proponer un módulo** (una vertical nueva): lee `docs/MODULOS.md`, copia `modulos/_plantilla.v1.json` y abre un *pull request*. El validador comprueba tu módulo y sus ejemplos.
2. **Revisar los esquemas del núcleo** (`schemas/`) y señalar huecos o ambigüedades.
3. **Revisar privacidad y marco legal** (`docs/PRIVACIDAD.md`). Se agradece experiencia en RGPD y DSA.
4. **Prototipos**: filtro de privacidad en móvil, captura firmada, nodos Nostr/Blossom.

## Antes de abrir un pull request

```
pip install jsonschema
python3 tools/validar.py
python3 tools/test_referencia.py
node --test "app/test/*.test.mjs"
```

Debe terminar sin errores.

## Reglas del núcleo

- Un módulo **no puede relajar** la anonimización, la firma ni la retirada de contenido; solo endurecerlas o ajustar parámetros declarados.
- Una versión de módulo publicada es inmutable: un cambio incompatible es una versión nueva.
- No se incluyen datos reales de personas en ejemplos (ni fotos, ni nombres, ni ubicaciones exactas).

## Cambios grandes

Abre primero un *issue* para discutirlo. Los cambios en `schemas/evidencia.schema.json`, `verificacion`, `estado` o `retirada` afectan a todos los módulos.

## Licencia de las contribuciones

Ver `LICENCIAS.md`.
