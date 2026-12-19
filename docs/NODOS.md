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

## Replicación por zona y nodos móviles (issues #4 y #5)

Con la foto descartada tras leerla (issue #1) cada evidencia es un **registro de texto pequeño y firmado**: ya no hay
trozos que repartir. Los nodos replican registros completos, **por zona**, y nadie necesita tenerlo todo. No hay raíz ni
jerarquía (como DNS): solo prefijos de geohash, que ya son jerárquicos. Quien recibe un registro no se fía del que lo
entrega, solo de la firma.

- **Anuncio firmado con `zonas` y `tipo`:** `zonas` = prefijos de geohash (1 a 8 caracteres, hasta 16) que el nodo guarda;
  `[]` = todo (nodo fijo grande: una provincia es un prefijo corto, un país, varios). `tipo` = `fijo` (siempre encendido,
  refuerzo opcional) o `movil` (intermitente; las apps lo prefieren en último lugar). Cambiar el anuncio exige tocar `tools/nodo.py` y
  `app/js/red.js` (`zonasValidas`, `cubre`, `nodosQueCubren`). Se arranca con `--zona ezk --zona u4p`, `--tipo movil`.
- **Sincronización parcial:** `/nodo/sync?zonas=ezk,u4p` solo da lo de esas zonas más lo que cuelga de ello (verificaciones
  y accesos de esas evidencias) y **siempre** los borrados (kind 5) y retiradas (7773): son pequeños y así una réplica
  parcial nunca resucita lo retirado. El que recibe vuelve a filtrar (`admitir_sync`): no guarda lo que no le toca aunque se lo
  manden. Las evidencias antiguas sin etiqueta `g` solo las guardan los nodos que cubren todo.
- **Cuántas réplicas hay:** `GET /nodo/replicas` cuenta, por cada zona del nodo, las copias vivas y auditadas (él incluido) y
  lista las `faltan` por debajo de `--replicas-min` (3 por defecto); el nodo lo escribe en su registro al cambiar.
- **Anuncios falsos:** cada nodo audita por muestreo a sus vecinos (`/nodo/tiene?ids=…`: ¿tienes estos eventos de tu zona que
  ya llevan >10 min?). Con ≥80 % de aciertos cuentan como réplica; si no, quedan fuera del recuento. Sin muestra suficiente se les da el
  beneficio de la duda.
- **Caída o marcha de un nodo:** su anuncio caduca (90 s) y deja de contar como réplica; `faltan` avisa. Si ninguno más cubre
  la zona, los datos siguen en los móviles/nodos que los hayan guardado y vuelven a replicarse cuando alguien cubra la zona.
- **Memoria acotada:** `--caducar` descarta (y no acepta) evidencias pasado su `valido_hasta` (+1 día): un móvil no crece sin límite.
- **La app** consulta los nodos que cubren la zona que se ve en el mapa si el asignado no la cubre (`relaysDeZona`).
- **Privacidad de las consultas:** un nodo ve qué zona se consulta. Los registros ya son públicos, así que se acepta; la
  pregunta al chat sí debería ir por el relé cifrado (pendiente).

**Pendiente:** el móvil como nodo *dentro del navegador* (sin conexiones entrantes): hoy solo `nodo.py` replica. Camino previsto:
al abrir la app, sincronizar la zona del barrio desde un nodo fijo (`/nodo/sync?zonas=`) a IndexedDB y servirla localmente; WebRTC
o relés para que otros móviles lo consulten. Pruebas: `tools/test_zonas.py`, `app/test/red.test.mjs`.
