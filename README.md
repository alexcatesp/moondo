# Moondo

Red abierta y distribuida de **evidencias gráficas verificables**, consumible por personas y por agentes de IA. Es horizontal: cualquier tipo de evidencia (una carta de precios, una baldosa rota, una farola...) entra por un núcleo común y se especializa mediante *módulos*.

> **Estado: borrador de especificación 0.2 y MVP de la app web (`app/`).** El MVP cubre captura anonimizada y lectura para `urbano.desperfecto` y `carta.restaurante`; es un prototipo, no un servicio de producción.

## Contenido

- `docs/ARQUITECTURA.md`: principios, capas, flujo, tecnología candidata y coste cero.
- `docs/PRIVACIDAD.md`: requisitos de privacidad y responsabilidad legal.
- `docs/CONFIANZA.md`: reconocimiento de claves oficiales/moderadoras y confianza agregada.
- `docs/NOSTR.md`: transporte del MVP (kinds provisionales, Blossom).
- `app/`: PWA del MVP (sin paso de compilación; `app/vendor/` lleva noble-curves, MediaPipe, Tesseract y pdf.js).
- `docs/MODULOS.md`: cómo añadir una vertical sin tocar el núcleo.
- `schemas/`: JSON Schema del núcleo (`evidencia`, `verificacion`, `estado`, `retirada`, `reconocimiento`, `confianza`, `denuncia`, `revision`, `extraccion`, `perfil`) y del `modulo`.
- `modulos/`: un archivo por dominio (`carta.restaurante`, `urbano.desperfecto`, `ambiente.ruido`, `otro`) y una plantilla.
- `examples/`: ejemplos firmados de todos los registros (evidencia, verificación, estado, retirada, denuncia, revisión, extracción, perfil, reconocimiento).
- `tools/`: `validar.py` (también comprueba las firmas BIP-340 de los ejemplos), `firmar_ejemplos.py` (regenera ids y firmas), `confianza.py` y `privacidad.py` (algoritmos de referencia), `test_referencia.py` (casos negativos), `bip340.py` y `nucleo.py`.
- `tools/validar.py`: valida esquemas, módulos y ejemplos, y sus referencias cruzadas (ids, vocabulario de estados, precisión, caducidad).

## Probar el MVP (PWA)

```
pip install websockets jsonschema   # websockets también para las pruebas de Node
python3 tools/dev_servidor.py      # app en http://localhost:8080, relay :7777, Blossom :7778
```

Abre `http://localhost:8080`, ve a **Añadir**, elige un tipo, sube una foto, tapa lo que haga falta, rellena los datos y publica; después míralo en **Explorar** (otra identidad puede confirmarlo). Todo queda en tu máquina. Sin cuentas: cada evidencia y cada verificación se firman con una clave de un solo uso derivada de un secreto que solo vive en tu navegador (sin cifrar en el MVP); ver [docs/PRIVACIDAD.md](docs/PRIVACIDAD.md).

- **Cámara en directo con análisis en el dispositivo:** «Abrir la cámara». **Solo cámara y con geolocalización**: no se admiten fotos de la galería, y sin permiso de ubicación no se abre la cámara; la posición (redondeada según el módulo) y la fecha se toman del GPS y del momento del disparo y no se escriben a mano. Mientras apuntas, MediaPipe analiza el vídeo en tu móvil (~10 veces por segundo, nada se envía): **las caras se difuminan en directo** (vista previa pixelada, con umbral bajo y reteniendo ~0,6 s una cara que se pierde un instante; es solo una ayuda: el detector no ve todas, y por eso el segundo paso permite tapar a mano las que falten) y **la foto se hace igualmente**: al disparar, el detector las tapa con mosaico en la imagen final (el original nunca sale del móvil). Personas al fondo y vehículos solo avisan (las matrículas se tapan a mano). Además un clasificador de imágenes da una **pista de tipo** («parece una carta», «parece mobiliario de la calle») que llega como primera opción en «¿Qué es?». Es una pista débil: ImageNet no conoce las cartas ni las baldosas rotas (con una carta de prueba salió «web site» 0,66 y «menu» 0,14, y se tratan los dos como carta). El análisis en directo reduce las caras que acaban en la foto, no lo garantiza: la anonimización posterior sigue siendo obligatoria. Modelos en `app/vendor/mediapipe/`: BlazeFace, EfficientDet-Lite0 (COCO) y EfficientNet-Lite0 (ImageNet), unos 10 MB.
- **Aspecto:** lenguaje visual de app de mensajería con personaje: la mascota (un planeta Tierra con lunita, `app/js/mascota.js`) guía la captura con frases cortas y cambia de expresión (contento, pensando, alerta si hay caras), tarjetas suaves, pestañas abajo y modo oscuro automático.
- **Primero la foto, después el tipo:** no hay que decidir la categoría antes de fotografiar. Tras anonimizar la foto, si hay un modelo de visión local (`--ollama`), propone qué es (los tipos de módulo que encajen, o «otra cosa» con una etiqueta libre que nombra lo fotografiado) y tú eliges una opción, otro tipo de la lista o describes otra cosa. Sin modelo, eliges de la lista. Lo libre se guarda con el módulo genérico `otro` y la etiqueta en `etiquetas`. El modelo solo ve la imagen ya anonimizada y la propuesta es una sugerencia: nada se decide sin ti.
- **Varias páginas:** si el módulo lo admite (`captura.max_imagenes`; `carta.restaurante` admite 10), la publicación puede llevar más imágenes: «Añadir otra página» tras elegir el tipo. Cada página se anonimiza por separado (detección de caras, zonas tapadas a mano). El registro lleva la principal en `imagen` y el resto en `imagenes_adicionales` (hasta 9, hashes distintos); `pii_detectado` suma todas. La extracción de la carta lee todas las páginas y junta los productos sin repetir.
- **Ticket digital (PDF o captura de pantalla):** excepción única a «solo cámara»: en la categoría **Ticket** (desde la ficha de un bar o restaurante) el botón «Subir ticket digital» admite un PDF o una imagen que ya recibiste digital (se reconocen por su cabecera, hasta 15 MB; de un PDF se lee la primera página con pdf.js vendorizado en `app/vendor/pdfjs/`, pintada en el propio móvil). Sigue exigiendo el GPS, pasa por el mismo anonimizado (aquí **sin detector automático de caras**, que confundía las columnas de cifras con caras y las pixelaba sin poder destaparlas: revisión manual, declarada como `detector_version: manual`) y obliga a pulsar «Rellenar desde la foto»; un analizador propio de tickets (`parsearTicket`) separa cantidades, importes de línea, servicio y total e ignora mesa, IVA y forma de pago. Como no se puede comprobar con la cámara en directo, el registro lleva `metodo_obtencion.origen = digital` (campo opcional del núcleo; solo para módulos con `captura.admite_digital`): se muestra con una marca «ticket digital · sin cámara», pesa la mitad en el algoritmo de referencia y no vale como corroboración de otra evidencia (`docs/CONFIANZA.md`). La imagen no se guarda: solo su huella. Pruebas: `app/test/documento.test.mjs`, `app/test/extraer.test.mjs`, `tools/test_referencia.py`.
- **Rellenar una carta desde la foto:** en `carta.restaurante`, el botón «Rellenar platos y precios desde la foto» lee la imagen **ya anonimizada** y rellena el formulario para que lo revises (nunca publica solo). Dos motores, con respaldo: un **modelo de visión de Ollama** si el servidor de desarrollo se arranca con `--ollama` (mejor lectura; la imagen anonimizada va a tu propio ordenador a través de `/ollama/`) y, si no hay o falla, **OCR Tesseract en el móvil** (vendorizado en `app/vendor/tesseract/`, unos 10 MB, la imagen no sale del dispositivo). La lectura automática se equivoca (p. ej. el OCR leyó «1,60» como «1,00»): hay que revisar siempre. Probado con una carta sintética: 9/9 con el modelo de visión (`qwen3.5:9b`) y 9/9 con OCR (con un precio mal leído). También copia los **ingredientes o la descripción** que la carta escribe bajo cada plato (campo opcional `descripcion` de `carta.restaurante.v1`, solo con el modelo de visión; el OCR no los separa del nombre). Mientras lee, la entrada de datos queda deshabilitada y se muestra una animación de lectura con botón «Cancelar». Los productos se editan como **tarjetas con desplazamiento horizontal**.
- **Anonimización:** caras detectadas con MediaPipe BlazeFace (en el navegador, vendorizado en `app/vendor/`) y tapadas con mosaico; **matrículas, carteles y nombres se tapan a mano** (no hay detector de matrículas en el MVP). Una cara en primer plano bloquea la publicación y no se puede publicar mientras el detector aún corre. **No hay garantía:** el detector no ve caras pequeñas, de perfil, parciales ni tapadas, ni personas sin cara visible; el original no sale del móvil, pero una cara no detectada y no tapada a mano sí saldría en la imagen publicada. Si el detector no carga, el registro declara `detector_version: manual` y no declara difuminado automático.
- **Desde el móvil:** la cámara y el GPS exigen HTTPS (salvo `localhost`); sin GPS se escriben las coordenadas a mano. **Demo desde el móvil con un solo túnel HTTPS.** `dev_servidor.py` sirve además todo por el puerto de la app (`/relay` para el relay y `/blossom/` para las imágenes), y cuando la app se abre desde otro origen que `localhost` usa por defecto esos mismos caminos (`wss://<host>/relay`, `https://<host>/blossom`). Basta exponer el puerto 8080 con un túnel HTTPS, por ejemplo `tailscale serve --bg 8080` (solo tu red Tailscale, el móvil necesita Tailscale) o `tailscale funnel 8080` / Cloudflare Tunnel (público). Al terminar, para el túnel y borra `.dev-datos/`: nada se queda en servidores de terceros. Con túnel público cualquiera con la URL puede publicar en tu relay mientras esté abierto.

Para una demo permanente hay que alojar `app/` por HTTPS y apuntar Ajustes a un relay `wss://` y un servidor Blossom accesibles (el servidor de desarrollo solo escucha en `127.0.0.1`: para el móvil hace falta un túnel HTTPS). Publicar en servidores públicos es irreversible: la app lo avisa. La app solo descarga imágenes de los servidores de tus Ajustes (no de los `mirrors` de un registro ajeno) y aplica una CSP.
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
2. Asignar *kinds* de Nostr definitivos (propuesta de NIP). Prototipo con Blossom hecho en el MVP (kinds provisionales).
3. Definir el primer módulo real (planificado: `alan.farola`) y comprobar la generalidad con módulos muy distintos.
4. Detector de matrículas y mejores caras en el filtro de privacidad del móvil (el MVP ya detecta caras y deja matrículas a mano).
5. Constituir la entidad titular (asociación o fundación) y revisar el marco legal.

## Licencias

Ver `LICENCIAS.md`: Apache-2.0 para código, esquemas y módulos; CC BY 4.0 para la documentación. Cada evidencia declara su propia licencia.


### Interfaz sin desplazamiento
La app cabe siempre en la pantalla: la captura es un asistente de seis pasos (foto, revisar, tipo, dónde y cuándo, datos, publicar) con botones «Atrás/Siguiente» fijos, y Explorar muestra una evidencia por pantalla (deslizar o usar ‹ ›, con caras «Foto» y «Datos»). Las listas largas se paginan.


**Aspecto (v63):** tokens de diseño en `app/css/estilo.css` (radios, sombras con tinte de marca, estados con contraste AA en claro y oscuro), un color por sector en mapa, filtros, baldosas y filas, iconos SVG en la barra de Explorar y mascota con identidad propia. La revisión que lo motivó está en `docs/propuestas/revision-estetica.md`.

### Red de nodos (prototipo)
`python3 tools/nodo.py --datos mi-nodo [--semilla URL] [--tunel]` levanta un nodo (relay + imágenes + app) que se anuncia con una firma, descubre a los demás por gossip y replica eventos e imágenes. La app, al arrancar, elige un nodo según su carga y latencia, y cambia sola si cae. Probado en local con tres nodos; ver [docs/NODOS.md](docs/NODOS.md) para el protocolo, lo probado y los límites (carga autodeclarada, sin ejecutable único ni túnel probado).


### Privacidad frente a los nodos
- **La foto se descarta tras leerla (minimización de datos):** solo se publica su huella (hash) y la versión del extractor. *(Antes: imágenes selladas.)* Las evidencias antiguas con foto sellada se siguen mostrando. Detalle del sellado anterior: la foto nunca es pública. Se cifra en el móvil, se trocea entre 7 nodos y su clave se reparte entre custodios (3 de 5); solo se abre con orden judicial o auditoría, y cada acceso queda en un registro público (`tools/custodio.py`, docs/PRIVACIDAD.md). Lo público son los datos firmados y el hash de la foto. Nada sale directo del móvil: relé cifrado y subida diferida con horas aleatorias y señuelos ocultan tu IP y el momento de la subida (`tools/oculto.py`, `app/js/envio.js`). En Explorar hay un mapa deslizable (teselas servidas por los nodos y evidencias por zona) además de las tarjetas. Capturar empieza por una rejilla en dos niveles (urbanismo, negocios, restaurantes, supermercado → obras, abierto, cerrado, carta, precio…): lo de un toque va sin foto, y cuando hay datos (carta, precios) se escriben a mano o, como opción de tercer plano, se leen de una foto que se descarta. Los nodos replican registros de texto por zona (prefijos de geohash; fijos y móviles; auditoría contra anuncios falsos; `docs/NODOS.md`). Cada evidencia tiene un identificador de lugar (geohash + nombre normalizado, con fusión de duplicados corroborada; `docs/LUGARES.md`). Un chat con IA (💬, si el nodo tiene un modelo en Ollama) responde sobre las evidencias de la zona citando cuáles usa; el filtrado y el orden por fecha los hace el código y no el modelo, que se eligió con un banco de pruebas (`tools/banco_modelos.py`). Queda el modelo local del teléfono y enviar la pregunta por el relé cifrado.
- **Operadores:** cada nodo puede llevar un certificado de operador; el modo privado solo reparte trozos entre operadores de confianza, proveedores distintos y como mucho 2 por país (`tools/operadores.py`, docs/PRIVACIDAD.md).
- **Retirar:** el botón «Retirar» de tus evidencias pide a todos los nodos que borren el evento y su imagen (NIP-09); los moderadores que reconoce un nodo pueden retirar con un registro `retirada`. Se propaga entre nodos.
- **Modo privado:** «Enviar en privado» cifra la foto en el móvil (AES-GCM), la reparte en 7 trozos (cualesquiera 4 la recomponen) entre 7 nodos distintos y te da un enlace con la clave en el `#`. Ningún nodo tiene nada completo. Probado con 7 nodos reales: tolera 3 caídos. Límites y lo que no protege en [docs/PRIVACIDAD.md](docs/PRIVACIDAD.md).

**Trabajitos por cercanía:** si lo activas en Ajustes, la app propone actualizar datos de sitios cercanos (carta, horario, precios) calculando la cercanía en tu móvil; ver `docs/TRABAJOS.md`.

**Sin conexión:** la app guarda en tu móvil lo último que viste de tu zona y lo muestra (verificado de nuevo) si ningún nodo responde. Todavía no es un nodo que sirva a otros.

**Pestaña «Añadir» (rediseño de diciembre de 2026):** arriba, lo que se ve en la calle (Urbanismo, Mobiliario urbano, Naturaleza, Servicios públicos y Movilidad) y debajo los tipos de sitio que se pueden dar de alta (bar o restaurante, alojamiento, tienda, supermercado, turismo, servicio público; los dos últimos con subcategorías). Negocios, restaurantes y supermercados ya no están en Añadir: sus datos (horario, carta, precios…) se aportan desde la ficha de cada sitio. Los elementos de la calle (banco, farola, semáforo, fuente, papelera, contenedores, parque infantil, árbol…) se crean con un solo gesto: minimapa con la precisión del GPS y «Confirmar» con <20 m; después se abre su ficha y desde ahí se marca una avería. Los avisos que no son objetos (obras, calle cortada, desperfecto con descripción obligatoria, peligro, obstáculo, accesibilidad) quedan en Urbanismo. Dar de alta un sitio ya no pide foto del rótulo: tipo, nombre y GPS <10 m con los botones ✕ y ✓; la prueba es que nadie lo denuncie. Explorar tiene mapa y lista (la vista de retos se eliminó) y las filas de la lista tienen relieve 3D.

**Modo de pruebas (solo desarrollo):** con un nodo arrancado con `python tools/nodo.py --modo-pruebas …`, deslizar una fila de la lista a la izquierda la elimina de verdad (evento 7779). No lo actives en un nodo público. En la app, el modo de pruebas publica al momento y desde tu IP (sin el envío anónimo diferido).

**Revisión de seguridad y UX (20-12-2026):** el relay rechaza filtros `REQ` mal formados (antes uno solo podía cortar la difusión en vivo a todos los suscriptores, y un `limit` negativo devolvía casi todo); los nodos ignoran propuestas, denuncias y movimientos de sitio con tipos raros (antes uno firmado con un nombre que no era texto dejaba `/puntos` caído para todos); el servidor ya no lista carpetas. En la app: los ajustes de casillas y desplegables se guardan al cambiarlos, el secreto del dispositivo no se queda a la vista, importar uno pide confirmación, las pestañas de Ajustes son accesibles (`aria-selected`, flechas), deslizar en la lista ya no reinicia la paginación, el service worker no guarda `/puntos`, `/uso` ni teselas (rastro de posición y crecimiento sin límite) y precarga todos los módulos, y Explorar ya no recalcula cientos de claves de sesión por tarjeta.

**Corroborar sin clics, y retos:** un dato pendiente de más confirmaciones se corrobora volviendo a capturarlo; la app compara las dos lecturas (platos y precios, horario, contacto) y firma la verificación según coincidan o no. En la ficha de un sitio puedes aceptar un «reto de 1 hora» (completar lo que falta) y ganar insignias simbólicas, solo en tu móvil.

**MCP:** los nodos fijos exponen `POST /mcp` (solo lectura) para que cualquier asistente de IA (Claude, ChatGPT, Gemini…) responda con datos de Moondo; ver `docs/MCP.md`. Ya no hay chat de IA integrado.

- **Contenedores** (urbanismo): marca con un toque y el GPS dónde hay un contenedor de vidrio, papel, envases, ropa, aceite, compostaje o resto (módulo `contenedor/v1`, sin foto).
