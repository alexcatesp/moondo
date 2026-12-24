# Cómo añadir un módulo (vertical)

El núcleo no cambia cuando aparece un dominio nuevo (baldosas rotas, cartas de precios, farolas, árboles de Navidad...). Cada dominio es un archivo JSON en `modulos/`.

## Pasos

1. Copia `modulos/_plantilla.v1.json` a `modulos/<id>.v<N>.json` (`id` en minúsculas, con puntos: `dominio.subtipo`).
2. Define `esquema_datos` (JSON Schema) con solo lo que necesita ese dominio.
3. Incluye al menos un ejemplo en `ejemplos` (el validador lo comprueba).
4. Declara el perfil de privacidad: riesgo base, qué se rechaza y, si hace falta, `precision_ubicacion_m` (por defecto 100 m).
5. Define cómo se verifica (corroboraciones mínimas, fuentes oficiales) y, si el dominio tiene ciclo de vida, la lista `estados`.
6. Si el módulo es de medición, declara el bloque `medicion` (`magnitudes` con campo, unidad y rango; `requiere_calibracion`). El validador exige entonces `metodo: medicion`, `incertidumbre` para cada magnitud y, si procede, `calibracion_id`.
7. Si usas `expresion` en una regla, escríbela en JSONLogic sobre `datos`; el validador la evalúa contra tus ejemplos.
8. Ejecuta `python3 tools/validar.py`.

## Reglas

- **Una versión publicada es inmutable.** Un cambio incompatible es `v2`; la `v1` sigue siendo válida para lo ya publicado.
- **Espacios de nombres:** `dominio.subtipo`. Para colisiones, gana el primero que entra en `modulos/` de este repositorio (hasta que exista un registro de esquemas); el resto elige otro subtipo.
- **Sin dominio, no hay módulo:** lo que aún no encaja usa el tipo genérico `otro` con etiquetas. Cuando un patrón se repite, se promociona a módulo.
- **El módulo no puede relajar el núcleo:** no puede desactivar la anonimización, la firma ni la retirada. Solo puede endurecerlas o ajustar parámetros declarados (p. ej. precisión de ubicación).
- **¿Lleva imagen?** Lo declara `captura.imagen`: `obligatoria` (por defecto), `opcional` o `ausente`.
- **Varias imágenes:** por defecto una evidencia lleva una imagen. Un módulo puede admitir más con `captura.max_imagenes` (1-10; la principal `imagen` más hasta 9 en `imagenes_adicionales`), p. ej. las páginas de una carta. Añadir o subir ese máximo es compatible con lo ya publicado.
- **Los consumidores (ayuntamientos, asociaciones, agentes de IA) no son módulos:** son clientes con filtros sobre los mismos datos.

## Módulos incluidos

| id | Para qué | Estado |
|---|---|---|
| `carta.restaurante` | Precios de cartas y menús (foto opcional) | borrador |
| `restaurante.ticket` | Lo que costó una comida (foto opcional; admite ticket digital) | borrador |
| `supermercado.precios` | Precios y ofertas (foto opcional) | borrador |
| `horario` | Horario por tramos de días (foto opcional) | borrador |
| `negocio.contacto` | Teléfono, web, correo o dirección del local (sin foto) | borrador |
| `sitio.alta` | Dar de alta un sitio (foto opcional; la app no la pide) | borrador |
| `incidencia` | Aviso de un toque: obras, peligro, cierre temporal… (sin foto) | borrador |
| `lugar.publico` | Banco, fuente, baño, parada, árbol… (sin foto) | borrador |
| `contenedor` | Contenedor y su tipo (sin foto) | borrador |
| `urbano.desperfecto` | Baldosas rotas, baches, señales... con ciclo de vida | borrador |
| `ambiente.ruido` | Nivel sonoro medido (con incertidumbre y calibración) | borrador |
| `otro` | Tipo genérico (descripción libre + etiquetas) | borrador |
| `alan.farola` | Alumbrado y contaminación lumínica | planificado, sin definir |
