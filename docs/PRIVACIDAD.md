# Requisitos de privacidad y responsabilidad legal (borrador 0.2)

> No es asesoramiento jurídico. Revisar con un abogado antes de lanzar.

## Contexto legal

- El TJUE (sentencia de 2-12-2025, asunto C-492/23, Russmedia) declaró que el operador de un mercado en línea es responsable del tratamiento, en el sentido del RGPD, de los datos personales de los anuncios publicados por usuarios. Su lógica se extendería a plataformas de fotos: "solo alojo" no es defensa segura.
- La AEPD considera tratamiento de datos personales incluir fotografías en una plataforma.
- La DSA exige a los alojadores un mecanismo de notificación y retirada (art. 16) y motivar decisiones (art. 17) *(verificar artículos con el asesor)*.
- Descentralizar no elimina la responsabilidad: cada operador de nodo es responsable de lo que aloja.

## Requisitos funcionales

1. **Anonimización en origen** (móvil): caras, matrículas, texto personal. Difuminado fuerte o recuadro opaco; tapar ante la duda.
2. **Rechazo directo:** menores, documentos, interiores privados (la app ya no rechaza el primer plano de una persona: tapa su cara con mosaico y la revisión humana comprueba el resultado).
3. **Recomprobación en cada nodo** con los mismos detectores; guardar qué detectó y con qué versión.
4. **Solo circula la imagen anonimizada.** El original no sale del móvil, sin excepciones. Esto vale para cada imagen de una evidencia con varias (`imagenes_adicionales`); `pii_detectado` suma las de todas y la detección y el visto bueno de privacidad son por imagen.
5. **Revisión comunitaria** (`revision.schema.json`) solo sobre imágenes ya difuminadas; asimétrica (1 "no seguro" bloquea; 5 aprobaciones para publicar en riesgo medio). Revisores aleatorios, independientes, con imágenes trampa para medir calidad.
6. **Contenido grave** (menores, desnudez, ilegal): nunca por la comunidad; rechazo o moderadores de confianza.
7. **Denuncia** en cada evidencia (`denuncia.schema.json`: cualquiera puede denunciar, con clave desechable; sin datos de contacto en el registro público), plazo de respuesta corto y decisión motivada (campos `notas` y `denuncias_sha256` de la retirada).
8. **Retirada** por tombstone multifirma; los nodos la respetan y bloquean el hash.
9. **Ubicación:** publicar solo posición redondeada (~100 m por defecto). Un módulo puede afinarla (p. ej. 5 m en `urbano.desperfecto`) solo si ubica un objeto en espacio público. La exacta, si existe, es privada y caduca.
10. **Usuario:** seudónimo y clave pública; mínimo de datos; versión de términos aceptados (`perfil.schema.json`: sin correo, nombre real ni ubicación).
10b. **Sensores:** los módulos de medición guardan la magnitud, nunca la señal en bruto (p. ej. audio de un sonómetro).
11. **Retención:** plazos fijos y borrado automático de datos privados.
12. **Derechos:** canal de acceso y supresión para el autor y para terceros fotografiados.

## Análisis en directo en la cámara

La app analiza el vídeo en el propio móvil con MediaPipe (caras, personas, vehículos) y **avisa** de lo que ve (ya no pixela la vista previa: molestaba); la foto se hace igualmente, sin bloquear nunca el disparador, y las caras se tapan en la imagen al revisarla. Ahí el detector mira también por recortes para ver caras más pequeñas (`docs/CARAS-MATRICULAS.md`); las matrículas se tapan a mano. Es una capa extra, **no** sustituye a la anonimización de la imagen ya hecha: un detector en directo falla con caras pequeñas, de perfil o tapadas. El fotograma se toma de un canvas (sin metadatos) y ningún fotograma ni resultado del análisis sale del dispositivo.

## Riesgos de diseño abiertos (revisión 0.2)

- **Seguimiento por clave persistente:** la misma clave de autor con ubicación fina y hora exacta permite reconstruir los desplazamientos de una persona; con ubicación a 100 m y horas repetidas se puede inferir su domicilio. Hecho: la clave rota por sesión de 1 hora. Por diseñar: redondear la hora y no publicar `orientacion_camara_grados` ni `dispositivo` salvo necesidad.
- **Huella del dispositivo:** `captura.firma_dispositivo` y campos libres como `dispositivo` pueden ser identificadores únicos en un registro público.
- **Denuncias públicas e inmutables:** sin límite ni autenticación, pueden ser spam o citar los datos que denuncian. Por eso `explicacion` pide no repetirlos y se limita a 1000 caracteres; el contacto y la respuesta van por el canal del nodo, no por el registro.
- **Perfiles:** no hay unicidad de seudónimos (suplantación posible) y publicar uno más reciente no borra el anterior en una red de solo añadir.
- **Retiradas:** una retirada por `datos_personales` publica que esa imagen los contenía. El nodo debe borrar además el registro de evidencia y la imagen, no solo bloquear el hash.
- **Privacidad efectiva:** el riesgo que se aplica es el mayor entre el declarado, el `riesgo_base` del módulo y «medio» si hay PII detectada (`tools/privacidad.py`). El autor no puede rebajarlo.

## Documentación obligatoria antes del lanzamiento

- Política de privacidad y términos de uso (licencia, reglas de subida, confidencialidad de revisores).
- Registro de actividades de tratamiento.
- Evaluación de impacto (EIPD): probablemente exigible por IA + fotos a escala.
- Punto de contacto público y canal de notificación y retirada.

## Estructura recomendada

Constituir una asociación o fundación sin ánimo de lucro como titular del proyecto, en lugar de hacerlo a título personal. Valorar seguro de responsabilidad civil.

## Límite honesto

Es imposible garantizar cero datos personales en fotos del público. El objetivo es **diligencia demostrable**: prevención automática, retirada rápida y documentación.


## Frente a los nodos: qué protege y qué no

**Evidencias públicas.** Son públicas a propósito: cualquiera (personas, agentes de IA) debe poder verlas y verificarlas. Por eso
no se cifran ni se trocean: si la clave o los trozos están al alcance de cualquier lector, quien quiera extraerlas las extrae
igual. La protección está *antes* de publicar (anonimización en el móvil: caras con mosaico, zonas tapadas a mano, original que
nunca sale, imagen limitada a 1280 px) y *después* (retirada).

**Retirada propagada** (kinds provisionales, `docs/NOSTR.md`). La autora o el autor retira lo suyo con un evento de borrado
(kind 5, NIP-09, botón «Retirar» en la app). Los moderadores que un nodo reconoce (`--moderador`) retiran con un registro
`retirada` del núcleo (kind 7773, política de firmas por motivo de `tools/confianza.py`). Cada nodo borra el evento y bloquea
la imagen por hash (no la vuelve a aceptar ni a replicar), y los vecinos replican la propia retirada, así que se propaga. Límites:
un nodo malicioso puede ignorarla, y quien ya copió la imagen la conserva; la retirada pide, no garantiza.

**Modo privado — RETIRADO de la app** (quedan el código `app/js/privado.js` y sus pruebas; se conserva la descripción por compatibilidad). La imagen se cifra en el móvil con
AES-256-GCM y el texto cifrado se reparte en 7 trozos con un código Reed-Solomon (cualesquiera 4 recomponen): cada trozo va a un
nodo distinto. Ningún nodo tiene la clave, la imagen ni el texto cifrado completo. La clave y la lista de trozos viajan solo en el
fragmento `#` del enlace, que el navegador no envía a ningún servidor. Se exigen 7 nodos distintos o no se envía nada. Tolera la
caída de 3 nodos.
- **No protege** de que los nodos vean *que* alguien subió algo, cuándo y desde qué IP; ni de quien tenga el enlace (puede abrirlo
  y reenviarlo); ni de que 4 nodos en connivencia junten el texto cifrado (inútil sin la clave, pero lo tendrían).
- Los trozos no se replican (no hay evento que los cite): cada uno vive en un solo nodo y, si ese nodo lo borra, se pierde uno
  de los 7. No caducan ni se pueden retirar todavía (sin evento, la retirada no tiene a qué apuntar).
- Los nodos aceptan `application/octet-stream` para guardar trozos opacos: es espacio de almacenamiento gratuito para cualquiera
  que firme la subida; falta cuota por clave.
- La fragmentación **no se aplica** a las evidencias públicas: protegería de un único operador curioso, pero cualquiera
  recompondría la imagen pidiendo los trozos a varios nodos igual que un lector normal.


## Anonimato de quien sube: sin cuentas, claves de un solo uso

Moondo no tiene cuentas ni identidad pública. Con la ubicación y la hora exactas de cada observación, una clave fija dibujaría
la trayectoria de una persona; por eso no hay clave fija (`app/js/anonimato.js`): las **evidencias** se firman con una clave de sesión que dura 1 hora (ver «Clave de sesión») y cada **verificación**, con una clave propia.
- El móvil guarda un único *secreto del dispositivo* que nunca se publica. De él se derivan las claves
  (`sha256(dominio ‖ etiqueta ‖ secreto)`): la de una evidencia sale del inicio de su sesión (antes de la issue #3, del hash de su imagen) y la de una verificación, del `id` de la
  evidencia verificada. Así el móvil recuerda sus claves sin guardar nada por registro: con ellas **retira** lo suyo (kind 5) y
  **rectifica** una verificación (misma clave → sustituye, no suma). Quien lea la red no puede enlazar por la firma registros de sesiones distintas.
- Las autorizaciones de subida a los nodos (Blossom) llevan una clave desechable nueva cada vez.
- Perder el secreto = no poder retirar lo propio (los moderadores sí). Copia de seguridad en Ajustes → Identidad.
- **Spam sin cuentas:** prueba de trabajo NIP-13 en cada evento y cada subida (la app mina 12 bits por defecto; el nodo la pide con
  `--pow N`, y si pide más la app lo rehace). Es un freno, no una garantía.
- **Confianza:** sin identidad no se puede saber si diez confirmaciones son de diez personas; cada firma cuesta trabajo pero nada más.
  La confianza sigue siendo un desglose de firmas, nunca de personas ni de reputación (`docs/CONFIANZA.md`).
- **Límite que no se puede quitar:** con lugar y hora exactos, varios registros de la misma persona pueden enlazarse por movimiento
  (casa a las 8:10, trabajo a las 9:00) aunque lleven claves distintas. Se diluye con más usuarios, no se elimina sin degradar la precisión.
- **IP y momento de la subida (fase 4):** nada sale directo del móvil. Cada evento y cada trozo se cifra para el nodo destino
  (ECIES con la clave de su anuncio) y se entrega a OTRO nodo, el relé (`POST /nodo/retransmitir?a=<destino>`), de otro operador y
  proveedor: el relé ve tu IP pero no el contenido; el destino ve el contenido pero la IP del relé. La respuesta vuelve cifrada.
  Los sobres se rellenan a potencias de 2 (≥ 1 KiB). Además, la app guarda todo en una cola local (IndexedDB) y lo envía a horas
  aleatorias dentro de una ventana (Ajustes: sin retraso, 10 min, 1 h, 6 h; los trozos antes que el evento) y emite sobres
  señuelo mientras está abierta. Código: `tools/oculto.py`, `app/js/oculto.js`, `app/js/envio.js`; `/nodo/oculto` en `tools/nodo.py`.
  **Límites:** si relé y destino colaboran, se unen (por eso se exigen operadores distintos, pero no es una prueba); no frena a quien
  vigile toda la red (correlación de tamaños y horas); la cola solo avanza con la app abierta; el retraso no oculta la hora que
  lleva el propio registro (`creado`, `fecha_observacion`). El «modo de pruebas» sigue enviando directo.
- **Mapa de Explorar:** las teselas las sirve tu nodo (`/tiles/z/x/y.png`, con caché), de modo que la fuente (OpenStreetMap u otra)
  no recibe nada del móvil. **Límite:** tu nodo sí ve tu IP y qué zona miras (las teselas y la consulta `#g` de evidencias por celda
  de geohash revelan el área); no pasa por el relé cifrado. Las evidencias son públicas y llevan su posición exacta (por diseño);
  la etiqueta `g` solo la indexa. Quien monte un nodo debe usar una fuente de teselas con licencia y atribución (`--teselas`).
- **Chat con IA:** eliminado; ahora el asistente que elija cada persona consulta el MCP de los nodos (`docs/MCP.md`): la pregunta no llega a ningún nodo.

## Operadores de nodos: que cuatro nodos no sean de la misma persona
En una red abierta no se puede *impedir* que una persona monte varios nodos; se dificulta (`tools/operadores.py`, `app/js/red.js`):
- Cada operador tiene una clave y emite un **certificado** firmado por nodo (país y proveedor declarados, caducidad ≤ 400 días) que
  el nodo incluye en su anuncio firmado. Sin certificado, el nodo funciona pero el móvil no le reparte trozos.
- La lista firmada que viaja con la app (`app/semillas.json`, campo `operadores`) nombra a los **operadores fundadores**. Otro
  operador entra con **avales de al menos 2 fundadores distintos** (firmados, dirigidos a él).
- Al repartir trozos, el móvil elige solo nodos de operadores de fiar, **sin repetir operador ni proveedor** y con **como mucho 2
  por país** (`elegirDiversos`). Si no hay 7 así, no envía nada.
- **Límites:** los país y proveedor son declarados (falseables); una persona puede conseguir varios operadores si convence a
  fundadores o se los inventa donde no se vigila; la clave de fundadores de esta versión es de desarrollo. Por eso, en la fase 3 la
  clave de la imagen no depende de los nodos sino de custodios con umbral.


## Imágenes selladas y custodios (HISTÓRICO: la app ya no sella imágenes)
> Desde la issue #1 la foto se descarta (ver «Minimización»). Esta sección describe cómo se abren las evidencias selladas antiguas.

Decisión de entonces: **las fotos no son públicas**. Lo público es el resultado (los datos extraídos, firmados) y el hash de la foto, que
la compromete sin revelarla. Las personas y los agentes de IA consumen datos; la foto solo se abre con orden judicial o auditoría.
- **Sellado en el móvil** (`app/js/sellado.js`, `privado.js`): la foto anonimizada se cifra con AES-256-GCM y el texto cifrado se reparte en
  7 trozos (Reed-Solomon, cualesquiera 4 lo recomponen), cada uno en un nodo distinto (operadores diversos, ver arriba). Los nodos no tienen
  ni la clave ni la foto ni el texto cifrado entero.
- **La clave no depende de los nodos:** se reparte con Shamir sobre GF(256) entre los **custodios** (por defecto 3 de 5, lista firmada en
  `app/semillas.json`: `custodios`, `umbral_custodios`) y cada parte viaja cifrada (ECIES sobre secp256k1) para un solo custodio, dentro del
  propio registro (`imagen.sellada`, ver `schemas/evidencia.schema.json`). Con menos del umbral de custodios no se sabe nada de la clave;
  con 4 nodos en connivencia solo se junta texto cifrado.
- **Abrir una imagen** (`tools/custodio.py`): un umbral de custodios firma un registro de **acceso** (`schemas/acceso.schema.json`: motivo
  `orden_judicial` o `auditoria_custodios`, referencia, hash opcional de la orden); la herramienta lo **publica en un relay (kind 7774)
  antes de descifrar** y, si no puede, no abre nada. Comprueba que lo descifrado coincide con el hash del registro. Cualquiera puede ver
  quién accedió (claves de custodios), a qué evidencia, cuándo y con qué motivo.
- **Los datos extraídos siguen siendo públicos y verificables**; la verificación de una evidencia se apoya en sus datos y en corroboraciones
  independientes, no en que todo el mundo vea la foto. Perdemos la auditoría visual abierta: es el precio de la privacidad.
- **Límites:** los custodios de esta versión son claves de DESARROLLO con clave pública conocida (no dan privacidad hasta que se sustituyan
  por custodios reales y se vuelva a firmar `semillas.json`); un umbral de custodios coludidos abre todo (de ahí la diversidad entre
  custodios y el registro público); los trozos no se retiran con la retirada del evento; no hay rotación ni revocación de custodios, y las
  imágenes ya selladas siguen atadas a los custodios de entonces; el registro de acceso lo publica quien abre, un custodio malicioso podría
  usar su parte fuera de la herramienta (por eso hace falta umbral); en «modo de pruebas» (Ajustes, solo desarrollo) no se exige diversidad de nodos.

## Clave de sesión (issue #3)

Las evidencias se firman con una clave de **sesión de 1 hora** (desde la hora de captura de la primera foto; no se renueva),
no con una por evidencia (`app/js/anonimato.js`: `claveParaEvidencia`, `miClave`). Ganancia: varias fotos de la misma
persona cuentan como un solo testigo. Coste de privacidad: dentro de esa hora, sus evidencias son enlazables entre sí
(misma clave) —con lo que ya eran enlazables por lugar y hora—; entre sesiones distintas no hay enlace. La hora de inicio
no se publica; el móvil solo guarda localmente el inicio de sus sesiones (`moondo.sesiones`) para reconocer y retirar lo suyo.
La subida diferida sigue ocultando la hora real de envío, que no depende de la clave.

## Minimización: la foto se descarta tras leerla (issue #1)

Decisión: **la imagen existe solo el tiempo justo y necesario para que un modelo de IA (o el propio usuario) extraiga
la información, y después se descarta.** La foto anonimizada nunca se sube a un nodo:

- La app lee los datos en el móvil (OCR local o un modelo de visión al que la imagen se envía de forma efímera y sin
  guardarla) y publica el registro con `imagen.descartada: true`, el **hash** de la imagen y, si hubo extracción,
  `metodo_obtencion.version_extractor` (obligatorio en ese caso: permite detectar errores sistemáticos de un modelo).
- El hash firmado prueba qué firmó la persona en ese momento (integridad); nadie puede comprobar la foto después.
- Desaparecen los riesgos de caras, matrículas o texto personal en servidores, y no hay nada que sellar, trocear ni
  repartir entre custodios para las evidencias nuevas.
- **Costes asumidos:** sin imagen no hay arbitraje si dos extracciones difieren, y no se puede re-extraer cuando mejore el
  modelo. La verificación descansa en la corroboración independiente (varias personas, claves de sesión distintas, GPS) y
  el consumidor recibe la distribución completa de extracciones, no solo la moda. No habrá versión web de escritorio
  con aportaciones sin foto: la captura sigue siendo solo con cámara en directo y GPS.
- **Lo anterior no se borra:** las evidencias ya publicadas con imagen `sellada` (fases 3-4) siguen siendo válidas y se
  muestran. El código de sellado, custodios y trozos queda como compatibilidad y puede retirarse (issue #4).
