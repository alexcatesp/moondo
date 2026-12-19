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

La app analiza el vídeo en el propio móvil con MediaPipe (caras, personas, vehículos) y **difumina en directo las caras** que ve (vista previa); la foto se hace igualmente y la imagen final se anonimiza con el detector, sin bloquear nunca el disparador. Es una capa extra, **no** sustituye a la anonimización de la imagen ya hecha: un detector en directo falla con caras pequeñas, de perfil o tapadas. El fotograma se toma de un canvas (sin metadatos) y ningún fotograma ni resultado del análisis sale del dispositivo.

## Riesgos de diseño abiertos (revisión 0.2)

- **Seguimiento por clave persistente:** la misma clave de autor con ubicación fina y hora exacta permite reconstruir los desplazamientos de una persona; con ubicación a 100 m y horas repetidas se puede inferir su domicilio. Mitigaciones por diseñar: rotar la clave por evidencia o por sesión, redondear la hora y no publicar `orientacion_camara_grados` ni `dispositivo` salvo necesidad.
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
