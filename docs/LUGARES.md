# Lugares (issue #2)

Para agrupar las evidencias de un mismo sitio (un restaurante, un paso de peatones) hace falta un identificador que
cualquiera calcule sin red y sin coordinarse. Vive en la **capa de consulta**, no en el esquema: así no se tocan
evidencias ya firmadas e inmutables. Implementación: `app/js/lugar.js` y `tools/lugar.py` (mismos vectores en
`tools/lugar_vectores.json`; pruebas `app/test/lugar.test.mjs` y `tools/test_lugar.py`).

## Identificador

`<geohash de 8 caracteres>:<nombre normalizado>` — p. ej. `ezksuw80:bar sol`.

- **Geohash de 8** (celdas de ≈ 40 × 20 m): hay locales a ~20 m. Con 9 (≈ 5 m) el ruido del GPS móvil partiría un mismo
  local en celdas distintas. Las evidencias nuevas llevan etiquetas `['g', prefijo]` de 1 a 8 caracteres.
- **Nombre normalizado** (determinista, sin IA): Unicode NFD sin marcas (tildes), minúsculas, todo lo que no sea letra o
  número pasa a un espacio y se colapsan los espacios. Los artículos no se quitan. Sin nombre, el identificador acaba en `:`.
- **Celdas límite:** al mirar un lugar se consultan también las 8 celdas vecinas (`celdasDeLugar`); dos evidencias en
  celdas vecinas con el mismo nombre no vacío son del mismo lugar (`mismoLugar`). El identificador no cambia.

## Fusión de duplicados (`fusion`)

Para nombres escritos de otra forma o lugares que ninguna regla une: un registro firmado `fusion`
(`schemas/fusion.schema.json`) declara «estos dos lugares son el mismo». Viaja en eventos kind **7775** (provisional)
con etiquetas `['l', <lugar>]` por cada lugar, y se consulta con `#l`.

- Nadie decide por autoridad: una fusión **cuenta solo si ≥ 2 autores distintos** (claves distintas) declaran el mismo par.
  La misma clave repetida no suma. Es la misma lógica de corroboración que el resto de datos.
- No se reescribe el historial: la fusión es otro dato. El representante de un grupo es el menor identificador en orden
  alfabético (`fusionar` → `canonico(id)`), estable y sin ciclos.
- Una fusión no vale si no lleva la firma de su autor (`firma` BIP-340 sobre el canónico sin `firma`) o si el autor del
  evento no es el del registro.

## Estado

Hecho: identificador, vecinas, fusión y agrupado (JS y Python), esquema, ejemplos firmados (las dos evidencias del
desperfecto caen en celdas vecinas y las declaran sus dos autoras), botón «Ver el lugar» en la tarjeta.
También hecho: **declarar** una fusión desde la ficha del sitio («Es el mismo sitio que…», candidatos a ≤200 m; `declararFusion`
en `app.js`), la **página de lugar** con testigos y el estado de cada dato (`pintarLugar`) y la herramienta `lugar` del MCP, que
une las fusiones con dos autores. Pendiente: historial de valores anteriores en la página de lugar.
