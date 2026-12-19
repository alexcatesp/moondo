# Red de nodos (prototipo)

Objetivo: que añadir un nodo sea «descargar y arrancar», y que un móvil use el nodo que le toque por carga, sin un
coordinador central. Estado: **prototipo probado en local con varios procesos**, no una red real.

## Piezas
- **Nodo** (`tools/nodo.py`): relay Nostr + Blossom + la app (lo de `dev_servidor.py`) más la capa de red.
  `python3 tools/nodo.py --datos mi-nodo [--semilla URL] [--tunel] [--pow 12]` (`--pow`: bits de prueba de trabajo que se exigen a eventos y subidas; 0 = ninguna). La identidad es una clave BIP-340 en `<datos>/nodo.key`.
- **Anuncio** (`GET /nodo`): JSON firmado por el nodo (mismo canonizado y firma que los registros): `v`, `clave`, `url`,
  `relay`, `blossom` (rutas), `carga`, `vecinos` (≤ 20 URLs), `fecha`, `caduca` (≤ 10 min) y `firma`. Un anuncio es
  válido si la firma es de `clave`, no ha caducado y no tiene campos de más.
- **Carga**: `peticiones_min` (últimos 60 s, sin contar los sondeos a `/nodo*`), `conexiones` (WebSockets),
  `eventos`, `imagenes`, `capacidad` y `puntuacion = (peticiones_min + 5·conexiones) / capacidad` (menor = más libre).
- **Directorio por gossip** (`GET /nodo/directorio`): los anuncios vivos que conoce el nodo. Cada ronda (10 s) un nodo sondea
  a semillas, vecinos y candidatos. **Solo da por vivo a quien responde él mismo** con un anuncio válido desde su propia URL;
  lo que cuentan los demás son candidatos, nunca datos. Quien sondea envía `X-Moondo-Nodo: <su URL>` para que el sondeado
  lo conozca (así una semilla aprende de quien entra).
- **Replicación** (`GET /nodo/sync?desde=<i>&limite=<n>`): cada nodo copia de los vecinos los eventos nuevos (cursor por
  vecino sobre su lista, con la misma admisión que el relay: forma, id, firma, tamaño, duplicados) y las imágenes que
  citan (`x`), comprobando el SHA-256 y el tipo. Todos los nodos acaban teniendo lo mismo; el móvil solo habla con uno.
- **Semillas** (`app/semillas.json`, `tools/firmar_semillas.py`): lista de nodos de entrada, firmada con la clave del
  proyecto (de desarrollo por ahora). Además, el nodo que sirve la app es siempre una semilla.
- **Elección en el móvil** (`app/js/red.js`): pide el directorio a las semillas, toma 3 candidatos al azar, **los sondea él
  mismo** y se queda con el de menor `puntuacion + rtt/200 ms`. El azar reparte a los móviles entre nodos parecidos; sondear
  3 evita que todos vayan al «mejor». Si el nodo no responde al cargar, elige otro. En Ajustes: «Elegir nodo
  automáticamente» (por defecto) o servidores a mano.
- **Túnel** (`--tunel`): arranca `cloudflared tunnel --url …` y usa la URL `https://*.trycloudflare.com` como URL pública
  (hace falta HTTPS para cámara y geolocalización del móvil). **No probado aquí** (no hay `cloudflared` instalado).

## Qué está probado
`python3 tools/test_nodos.py` (3 procesos reales; incluye que una retirada de la autora o de un moderador reconocido borra evento e imagen en los 3 nodos, que un tercero o un moderador desconocido no puede, y que lo retirado no reaparece): anuncio firmado y manipulado, descubrimiento por gossip (C solo conoce a B y
llega a ver a A), replicación de un evento y su imagen a los otros dos, imagen con hash falso rechazada, la carga sube con las
peticiones, URLs privadas bloqueadas. `app/test/red.test.mjs`: elección por carga y latencia, reparto con azar, nodos
caídos o que mienten sobre su URL, semillas firmadas y una integración con dos nodos reales. En el navegador: la app,
cargada desde un nodo saturado, se asignó al libre; publicó allí y el evento y la imagen aparecieron en los otros nodos; al
parar el asignado, la recarga eligió otro.

## Límites conocidos (no resueltos)
- **La carga es autodeclarada**: un nodo puede mentir para atraer o evitar tráfico. Las firmas protegen los datos, no el anuncio.
  Mitigación futura: medir la latencia y los fallos reales desde el cliente, y listas de nodos reconocidos (como `reconocimiento`).
- **Sybil/spam de nodos**: cualquiera puede anunciar nodos. Un nodo malicioso puede negarse a replicar o servir datos viejos.
- **SSRF acotado**: un nodo solo hace GET, sin seguir redirecciones, a http(s), y rechaza direcciones privadas/locales
  salvo `--permitir-red-local` (el enlace local `169.254.*` nunca). No protege contra DNS rebinding.
- **Retirada**: se propaga entre nodos (kind 5 de la autora o el autor, kind 7773 de moderadores que cada nodo reconoce; ver docs/PRIVACIDAD.md) pero la app aún no aplica retiradas de moderadores por sí misma ni hay lista de reconocimiento portada; un nodo malicioso puede ignorarlas.
- La replicación es **solo de lectura de los vecinos** (pull) cada pocos segundos: hay un retraso de unos segundos y el
  relay no avisa por WebSocket de lo replicado. Sin límites de tasa ni de espacio por vecino. Sin NAT traversal: un nodo
  detrás de un router necesita túnel o dominio.
- El «ejecutable único» aún no existe: hoy es un script de Python con `websockets`. Siguiente paso: empaquetarlo
  (PyInstaller) con `cloudflared` y arrancar con doble clic.
- La clave de las semillas es de desarrollo (determinista); hay que sustituirla antes de producción.


## Operadores y certificados
`tools/operadores.py` crea claves de operador, certifica nodos (`certificar --clave op.key --datos mi-nodo --pais ES --proveedor casa > cert.json`)
y emite avales; el nodo lo anuncia con `nodo.py --certificado cert.json` (se niega a arrancar si no es de su clave). El anuncio lleva
un campo `certificado` (o `null`). Los fundadores se fijan con `tools/firmar_semillas.py --operador HEX`. Detalle y límites en
`docs/PRIVACIDAD.md`. Verificar firmas BIP-340 en Python puro cuesta ~100 ms: el certificado se cachea y no conviene sondear a menos de 5-10 s.
