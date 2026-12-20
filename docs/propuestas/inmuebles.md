# Propuesta: categoría «Inmuebles en venta o alquiler»

Estado: **propuesta**, sin implementar. Esto es orientación técnica, no asesoría jurídica: antes de publicar la categoría hay que contrastarlo con la AEPD o con una persona especialista.

## Qué aporta
Un cartel de «se vende» o «se alquila» es información útil y de corta vida (el inmueble se vende o se retira): encaja con la caducidad y el «Ya no está» que ya tiene la app. Permite un mapa colaborativo de oferta real, incluida la que no está en portales.

## La duda: ¿el teléfono del cartel es un dato personal?
Lo que se sabe (RGPD art. 4.1: «toda información sobre una persona física identificada o identificable»):
- La AEPD trata un número de teléfono como dato personal cuando permite identificar a su titular, y más si va junto a un nombre (varias resoluciones, p. ej. [PA 00031/2024](https://www.aepd.es/documento/pa-00031-2024.pdf)).
- Un número de una **persona jurídica** (inmobiliaria, sociedad) no es dato personal, pero el de un autónomo o un particular sí.
- No he encontrado una resolución que trate el caso concreto de fotografiar un cartel y publicar su teléfono. La excepción doméstica (uso puramente personal) no cubre **publicar** el número en una red abierta.

Conclusión prudente: **tratar el teléfono de un cartel como dato personal**, porque en un cartel de particular no se puede saber si lo es.

## Decisión de diseño propuesta (minimización, coherente con el resto de Moondo)
1. **No se publica ni se guarda el teléfono.** La foto ya se descarta tras leerla (`imagen.descartada`); el formulario no tendrá campo de teléfono ni de nombre de la persona.
2. Datos del módulo `inmueble.oferta`: `tipo` (piso, casa, local, solar, garaje), `operacion` (venta, alquiler, traspaso), `superficie_m2` (opcional), `estado_cartel` (vigente, ya no está), `anunciante_tipo` (inmobiliaria | particular | no se ve) y, si es inmobiliaria, su **nombre comercial** (persona jurídica, dato público de empresa). Sin precio salvo que figure en el cartel (dato del inmueble, no de la persona).
3. Caducidad corta (30 días) y estados `vigente` / `retirado`, como las incidencias; «Ya no está» sin foto.
4. El motor de anonimización ya tapa texto personal: el teléfono es la excepción nueva, así que hay que **tapar los números de teléfono en la foto antes de nada** (detector sencillo de secuencias de 9 dígitos) aunque se vaya a descartar.
5. Quien quiera contactar usa el cartel en la calle: la app informa de que el inmueble existe y dónde, no de quién lo vende.

## Qué falta decidir
- ¿Se admite el nombre comercial de la inmobiliaria? (Propongo sí; es persona jurídica. Si el cartel pone un nombre de persona, no se guarda.)
- ¿Sector propio («Inmuebles») o dentro de «Negocios»? Propongo sector propio con 3 categorías: Piso/casa, Local, Solar/otros.
- Consultar con la AEPD (canal de consultas) si basta con descartar la foto y no guardar el teléfono. Es el paso previo a publicar.

## Decisión pendiente: el teléfono (anotado el 2026-12-20)
Argumento del usuario: los carteles suelen mostrar solo «se vende/alquila» y un número, a veces el nombre de la inmobiliaria, sin nombre de persona, así que no se identifica a nadie.

Valoración: es cierto para inmobiliarias (persona jurídica), pero el RGPD pide solo que la persona sea *identificable*, no que aparezca su nombre; un teléfono suelto permite contactar y rastrear al titular, y en Moondo iría ligado a unas coordenadas exactas. Los carteles de particulares son el caso dudoso.

Opciones: (A) guardarlo solo si el cartel muestra nombre comercial de empresa (la persona marca «inmobiliaria»/«particular»); (B) no guardarlo nunca; (C) guardarlo siempre, tras consultar a la AEPD. Recomendación: A. **Sin decidir**; hasta entonces la categoría no se implementa y, si se hiciera, sería sin teléfono (B).
