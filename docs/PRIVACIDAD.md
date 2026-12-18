# Requisitos de privacidad y responsabilidad legal (borrador 0.2)

> No es asesoramiento jurídico. Revisar con un abogado antes de lanzar.

## Contexto legal

- El TJUE (sentencia de 2-12-2025, asunto C-492/23, Russmedia) declaró que el operador de un mercado en línea es responsable del tratamiento, en el sentido del RGPD, de los datos personales de los anuncios publicados por usuarios. Su lógica se extendería a plataformas de fotos: "solo alojo" no es defensa segura.
- La AEPD considera tratamiento de datos personales incluir fotografías en una plataforma.
- La DSA exige a los alojadores un mecanismo de notificación y retirada (art. 16) y motivar decisiones (art. 17) *(verificar artículos con el asesor)*.
- Descentralizar no elimina la responsabilidad: cada operador de nodo es responsable de lo que aloja.

## Requisitos funcionales

1. **Anonimización en origen** (móvil): caras, matrículas, texto personal. Difuminado fuerte o recuadro opaco; tapar ante la duda.
2. **Rechazo directo:** primer plano de persona, menores, documentos, interiores privados.
3. **Recomprobación en cada nodo** con los mismos detectores; guardar qué detectó y con qué versión.
4. **Solo circula la imagen anonimizada.** El original no sale del móvil, sin excepciones.
5. **Revisión comunitaria** (`revision.schema.json`) solo sobre imágenes ya difuminadas; asimétrica (1 "no seguro" bloquea; 5 aprobaciones para publicar en riesgo medio). Revisores aleatorios, independientes, con imágenes trampa para medir calidad.
6. **Contenido grave** (menores, desnudez, ilegal): nunca por la comunidad; rechazo o moderadores de confianza.
7. **Denuncia** en cada evidencia (`denuncia.schema.json`: cualquiera puede denunciar, con clave desechable; sin datos de contacto en el registro público), plazo de respuesta corto y decisión motivada (campos `notas` y `denuncias_sha256` de la retirada).
8. **Retirada** por tombstone multifirma; los nodos la respetan y bloquean el hash.
9. **Ubicación:** publicar solo posición redondeada (~100 m). La exacta, si existe, es privada y caduca.
10. **Usuario:** seudónimo y clave pública; mínimo de datos; versión de términos aceptados (`perfil.schema.json`: sin correo, nombre real ni ubicación).
10b. **Sensores:** los módulos de medición guardan la magnitud, nunca la señal en bruto (p. ej. audio de un sonómetro).
11. **Retención:** plazos fijos y borrado automático de datos privados.
12. **Derechos:** canal de acceso y supresión para el autor y para terceros fotografiados.

## Documentación obligatoria antes del lanzamiento

- Política de privacidad y términos de uso (licencia, reglas de subida, confidencialidad de revisores).
- Registro de actividades de tratamiento.
- Evaluación de impacto (EIPD): probablemente exigible por IA + fotos a escala.
- Punto de contacto público y canal de notificación y retirada.

## Estructura recomendada

Constituir una asociación o fundación sin ánimo de lucro como titular del proyecto, en lugar de hacerlo a título personal. Valorar seguro de responsabilidad civil.

## Límite honesto

Es imposible garantizar cero datos personales en fotos del público. El objetivo es **diligencia demostrable**: prevención automática, retirada rápida y documentación.
