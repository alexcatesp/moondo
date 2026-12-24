# Vectores de prueba del núcleo

`nucleo.v1.json` permite comprobar, en cualquier lenguaje, que una implementación produce los mismos **bytes canónicos**, el mismo **`id`** y las mismas **firmas** que Moondo. Es JSON con solo caracteres ASCII (el resto va con `\u`). Licencia Apache-2.0.

| Lista | Qué comprobar |
|---|---|
| `canonico` | Leer `json` (es **texto**: pásalo por tu lector) y canonizar: da `canonico`, sus bytes `utf8_hex` y su `sha256` |
| `numeros` | Lo mismo con números; `ieee754_hex` son los 8 bytes del *double* en orden de red, para probar sin lector |
| `invalidos` | Debe **fallar**, al leer o al canonizar. `motivo` dice por qué |
| `bip340` | Vectores 0 y 1 publicados con el BIP-340: clave pública, y firma con ese `aux` |
| `registros` | `id` = SHA-256 del canónico sin el campo `excluir` (solo el del primer nivel). Firma con cada `aux`; `json_firmado` ya la lleva y tiene el mismo `id` |
| `firmas` | Comprobar `firma` de `clave_publica` sobre el registro `json`: el resultado debe ser `valida` |

La firma depende de `aux`: la app usa uno aleatorio, así que dos firmas del mismo registro pueden diferir y ser ambas válidas. El `id` no cambia nunca.

## En qué se aparta de RFC 8785

Se sigue RFC 8785, pero se **rechaza** lo que dos lectores podrían entender de forma distinta:

- **Enteros fuera de ±(2^53 − 1)**, también escritos como `1e21` o `9007199254740992.0`. RFC 8785 los admite; aquí no, porque un lector con *doubles* ya ha perdido el valor original.
- `NaN`, infinitos y números que desbordan (`1e400`).
- Sustitutos UTF-16 aislados, en valores **y en claves**.
- **Claves repetidas.** `JSON.parse` de JavaScript no las detecta (se queda con la última), así que la app no puede rechazarlas; el validador y los lectores estrictos sí.
- Claves y firmas que no sean hexadecimal en minúsculas de longitud exacta, sin espacios ni saltos de línea.

No se normaliza Unicode: «é» precompuesta y descompuesta dan `id` distintos.

## Mantenimiento

`python tools/generar_vectores.py` reescribe el archivo (`--comprobar` solo compara). El canónico esperado está escrito a mano en la herramienta. Lo comprueban `tools/test_vectores.py` (Python) y `app/test/vectores.test.mjs` (JavaScript), ambos en CI. Un cambio que altere un resultado existente rompe registros ya firmados: exige `nucleo.v2.json` y subir la versión del núcleo.
