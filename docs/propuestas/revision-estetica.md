# Revisión estética y de usabilidad visual (v63)

Revisión con Playwright (Chromium, `colorScheme` claro y oscuro) a 390×844 y 360×640 sobre el nodo local. Capturas en
`C:/Users/aleja/AppData/Local/Temp/claude/s/664003036683/scratchpad/revision/` (prefijos `l390_`, `d390_`, `l360_`, `d360_`; números 01–31). Las capturas «antes» se sobrescribieron al rediseñar; los hallazgos quedan descritos aquí.

## Crítico

1. **Mascota sin océano en Capturar** (todos los viewports, claro y oscuro; `*_08_capturar`, `*_20_rapida`). `crearMascota` repetía los ids `mo-oceano`/`mo-clip` en cada instancia; la de `#mascota-vacio` vive en un contenedor `[hidden]` (display:none) y, al ser la primera del documento, los `url(#mo-oceano)` de la otra quedaban sin degradado: la mascota se veía como un círculo pálido con manchas verdes. Además el SVG (86 px) se salía de su caja de 56 px y el bocadillo le tapaba media cara. Corrección: ids únicos por instancia (`mascota.js`), `#mascota-grande svg{width:100%}` y cola del bocadillo.
2. **Contraste del texto de acento en modo oscuro** (`d390_*`, `d360_*`). `#6a5cff` sobre `#1f1c3d` da ~3,5:1 (AA exige 4,5:1) en todos los botones secundarios, «Filtros», flechas del paginador, «Ya no está», «Llevarme aquí». Corrección: token `--acento-txt` (`#5143e8` en claro, `#b4acff` en oscuro).
3. **Baldosas de Urbanismo cortadas por la barra de pestañas a 360×640** (`l360_09_sector`): 8 baldosas en 2 columnas = 4 filas, la última quedaba bajo la barra. Corrección: a ≤700 px de alto, rejillas con ≥6 elementos pasan a 3 columnas con baldosas de 64 px.
4. **Panel de Filtros a 360×640 sin pista de scroll** (`l360_02_filtros`): la sección «Estado de los datos» quedaba oculta sin ninguna señal. Causa: `input{min-height:46px}` global hacía cada casilla de 46 px. Corrección: `.cb input{min-height:0}`, filas de 40/36 px, `max-height: calc(100dvh - 9.5rem)` y sombras de scroll (fondo `local`/`scroll`).
5. **Paso «Dónde» recortado a 360×640** (`d360_23_horario_form`): «Cuándo hiciste la foto» quedaba tapado por la barra de pasos. Corrección: a ≤700 px se ocultan las casillas de latitud/longitud (la «posición publicada» ya muestra lo que importa).

## Importante

6. **Dos paletas de sector**: el mapa/filtros usaban violeta/turquesa/rosa/azul y las baldosas y filas naranja/verde/azul/verde (Negocios, Supermercado y «Añadir un sitio» eran idénticos). Corrección: familias `violeta`, `turquesa`, `rosa` y `azul` en `categorias.js` (y `.fam-*`); cada categoría hereda el color de su sector, salvo las semánticas en rojo (cerrado, oferta, agotado). «Añadir un sitio» conserva el verde (acción de alta).
7. **Bordes de estado con poco contraste** (naranja `#e8890c` sobre blanco ≈ 2,5:1; texto de estado sin variante accesible). Tokens `--ok/--pend/--cad` (borde ≥3:1) y `--*-t` (texto ≥4,5:1), distintos en oscuro; los anillos del mapa y la leyenda usan los mismos.
8. **Barra superior de Explorar**: emojis a color (🗺 ☰ 🎯 📍 ↻) incoherentes con los iconos de trazo de las pestañas; «Filtros: todo ▾» se truncaba a 360 px. Corrección: iconos SVG de trazo, etiqueta «Filtros» (con `Filtros · n/N` si hay filtro), icono de embudo y chevrón que gira.
9. **Paginación incoherente**: «1 de 3» en negrita en lista y retos pero «29 de 38» gris y fino en avisos. Unificado (`.pg-info`, `.nav-tarjetas .meta`), flechas de 48 px.
10. **Texto obsoleto en Retos** (`l390_04_retos`): quedaba «Consultando…» en el pie con una sola página. `mostrarRetos` ahora escribe el resumen.
11. **Ficha del sitio**: tinte azul propio distinto del resto de tarjetas; 5 píldoras desiguales en escalera; «Denunciar» sin distinción; mini-mapa fijo de 180 px que empujaba el contenido a 360×640. Corrección: tarjeta de superficie con halos suaves, rejilla 2×N de botones tonales de 42 px, «Denunciar» en rojo y a todo el ancho, mini-mapa `clamp(104px, 17dvh, 170px)`, textos de estado de los botones de datos coloreados por estado, y sombras de scroll interno.
12. **Mapa en oscuro**: leyenda y controles blancos puros; fondo `#dfe6ea` visible al cargar. Ahora cristal con `--superficie`, fondo oscuro en `prefers-color-scheme: dark`. (Queda pendiente: el filtro `invert` deja el mapa casi negro; una tinta azulada mejoraría la legibilidad.)

## Pulido

13. «Añadir un sitio» huérfano en una fila: ahora es un botón ancho con borde discontinuo verde.
14. Selects nativos con flecha del sistema distinta por plataforma: flecha propia (SVG en data URI, permitido por `img-src data:`).
15. Foco: halo de 4 px de acento en campos; pulsación con rebote suave en botones y baldosas; entrada de vista de 0,3 s (desactivada con `prefers-reduced-motion`).
16. Estados vacíos con carácter (borde discontinuo, mascota con sombra). Bocadillo con cola y recorte de líneas sin asomar la tercera línea (margen por `border` transparente, no `padding`).
17. Alineación de baldosas con etiquetas de 1 y 2 líneas (`align-items:start`).
18. Cabecera: logo con brillo y marca con degradado; fondo con dos halos de color.

## Las 5 mejoras de mayor impacto por esfuerzo

1. Ids únicos en la mascota (3 líneas): recupera la identidad visual en Capturar.
2. `--acento-txt`: un token que arregla el contraste de todo el texto de acento en oscuro.
3. Un solo color por sector en mapa, filtros, baldosas y filas.
4. Iconos SVG en la barra de Explorar y etiqueta corta «Filtros».
5. Sombras de scroll y compactación a 360×640 (filtros, ficha, baldosas, paso «Dónde»).

## Lo que está bien y no se debe tocar

- Pestañas flotantes inferiores, `[hidden]{display:none!important}` y el sistema sin scroll.
- Estado como borde/anillo (verde/naranja/rojo) con el texto del estado siempre presente (no depende solo del color).
- Baldosas con degradado y iconos propios; paginación centrada «‹ 1 de N ›»; tarjeta de aviso mínima (título, mapa, acciones).
- Mini-mapa con pin que se mueve con el mapa; modo claro/oscuro automáticos.

## Tokens de diseño (en `:root` de `app/css/estilo.css`)

| Familia | Tokens |
|---|---|
| Radios | `--r-xs 10`, `--r-s 14`, `--r-m 20`, `--r-l 26`, `--r-pill 999` (px) |
| Sombras | `--sombra-s` (filas, botones), `--sombra` (tarjetas, paneles), `--sombra-brillo` (primarios, tinte de marca) |
| Espaciado | `--e1 .25`, `--e2 .5`, `--e3 .75`, `--e4 1`, `--e5 1.5` (rem) |
| Tipografía | `--t-xs .72`, `--t-s .82`, `--t-m .95`, `--t-l 1.1`, `--t-xl 1.4` (rem); pesos 560/650/750/800 |
| Estado | `--ok/--pend/--cad` (bordes, ≥3:1) y `--ok-t/--pend-t/--cad-t` (texto, ≥4,5:1) |
| Marca | `--acento`, `--acento2`, `--acento-txt`, `--grad`; sectores: violeta, turquesa, rosa, azul |
