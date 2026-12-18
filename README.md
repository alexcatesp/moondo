# Moondo

Red abierta y distribuida de **evidencias gráficas verificables**, consumible por personas y por agentes de IA. Es horizontal: cualquier tipo de evidencia (una carta de precios, una baldosa rota, una farola...) entra por un núcleo común y se especializa mediante *módulos*.

> **Estado: borrador de especificación 0.2 y MVP de la app web (`app/`).** El MVP cubre captura anonimizada y lectura para `urbano.desperfecto` y `carta.restaurante`; es un prototipo, no un servicio de producción.

## Contenido

- `docs/ARQUITECTURA.md`: principios, capas, flujo, tecnología candidata y coste cero.
- `docs/PRIVACIDAD.md`: requisitos de privacidad y responsabilidad legal.
- `docs/CONFIANZA.md`: reconocimiento de claves oficiales/moderadoras y confianza agregada.
- `docs/NOSTR.md`: transporte del MVP (kinds provisionales, Blossom).
- `app/`: PWA del MVP (sin paso de compilación; `app/vendor/` lleva noble-curves y MediaPipe).
- `docs/MODULOS.md`: cómo añadir una vertical sin tocar el núcleo.
- `schemas/`: JSON Schema del núcleo (`evidencia`, `verificacion`, `estado`, `retirada`, `reconocimiento`, `confianza`, `denuncia`, `revision`, `extraccion`, `perfil`) y del `modulo`.
- `modulos/`: un archivo por dominio (`carta.restaurante`, `urbano.desperfecto`, `ambiente.ruido`, `otro`) y una plantilla.
- `examples/`: ejemplos firmados de todos los registros (evidencia, verificación, estado, retirada, denuncia, revisión, extracción, perfil, reconocimiento).
- `tools/`: `validar.py` (también comprueba las firmas BIP-340 de los ejemplos), `firmar_ejemplos.py` (regenera ids y firmas), `confianza.py` y `privacidad.py` (algoritmos de referencia), `test_referencia.py` (casos negativos), `bip340.py` y `nucleo.py`.
- `tools/validar.py`: valida esquemas, módulos y ejemplos, y sus referencias cruzadas (ids, vocabulario de estados, precisión, caducidad).

## Probar el MVP (PWA)

```
pip install websockets jsonschema
python3 tools/dev_servidor.py      # app en http://localhost:8080, relay :7777, Blossom :7778
```

Abre `http://localhost:8080`, ve a **Capturar**, elige un tipo, sube una foto, tapa lo que haga falta, rellena los datos y publica; después míralo en **Explorar** (otra identidad puede confirmarlo). Todo queda en tu máquina. La app guarda tu clave en el navegador (sin cifrar en el MVP).

- **Anonimización:** caras detectadas con MediaPipe BlazeFace (en el navegador, vendorizado en `app/vendor/`) y tapadas con mosaico; **matrículas, carteles y nombres se tapan a mano** (no hay detector de matrículas en el MVP). Una cara en primer plano bloquea la publicación.
- **Desde el móvil:** la cámara y el GPS exigen HTTPS (salvo `localhost`); sin GPS se escriben las coordenadas a mano. Para una demo real hay que alojar `app/` por HTTPS y apuntar Ajustes a un relay `wss://` y un servidor Blossom accesibles. Publicar en servidores públicos es irreversible: la app lo avisa.
- Detalles del transporte en `docs/NOSTR.md`.

## Validar

```
pip install jsonschema
python3 tools/validar.py
python3 tools/test_referencia.py   # casos negativos y algoritmos de referencia
node --test "app/test/*.test.mjs"  # interoperabilidad JS↔Python y transporte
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
