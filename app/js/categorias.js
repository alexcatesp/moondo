// Categorías de la captura rápida (issue #6): una rejilla de iconos de un toque, al estilo de las incidencias de un mapa.
// El `id` es estable (queda dentro de los registros firmados: `datos.categoria`); el icono, el color y la etiqueta
// pertenecen a la categoría y pueden cambiar sin tocar nada firmado. Las 8 primeras de cada sector son fijas (memoria
// muscular); las demás, cuando las haya, se ordenan por uso EN ESTE MÓVIL (nada sale de él).
export const FIJAS = 8; // dentro de un sector, las 8 primeras categorías no se reordenan

const T = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;

// Categorías con `fuera_captura` no salen en la rejilla de Capturar (son averías de un elemento: «Marcar avería» en su tarjeta), pero siguen existiendo para leer lo ya publicado.
// `tareas` de un sector: qué datos se pueden actualizar en un sitio de ese sector (los «trabajitos», app/js/trabajos.js); vacío = no son sitios.
// Dos niveles: SECTOR (urbanismo, negocios, restaurantes, supermercado) → CATEGORÍA. Cada categoría declara su módulo y cómo
// se aporta (`aporte`): 'toque' = sin foto, un toque (módulo `incidencia`); 'datos' = hay que dar datos (productos y
// precios): la foto es una opción de tercer plano (lee los datos y se descarta) y escribirlos a mano, la otra.
const cat = (id, etiqueta, familia, modulo, aporte, icono, extra = {}) => ({ id, etiqueta, familia, modulo, aporte, icono: T(icono), ...extra });

export const SECTORES = [
  { id: 'urbanismo', etiqueta: 'Urbanismo', familia: 'violeta', tareas: [], icono: T('<path d="M4 20V9l5-3v14"/><path d="M9 20V4l7 3v13"/><path d="M16 20v-9l4 2v7"/><path d="M3 20h18"/>'), categorias: [
    cat('obras', 'Obras', 'violeta', 'incidencia', 'toque', '<path d="M5 20h14"/><path d="M7 20l2-12h6l2 12"/><path d="M8 14h8"/><path d="M9 8l-1-3h8l-1 3"/>'),
    cat('calle_cortada', 'Calle cortada', 'violeta', 'lugar.publico', 'toque', '<circle cx="12" cy="12" r="8.5"/><path d="M7 12h10"/>', { aviso_temporal: true, caducidad_dias: 14 }),
    cat('roto', 'Desperfecto', 'violeta', 'incidencia', 'toque', '<path d="M14.5 6.5a4 4 0 0 0-5 5L4 17l3 3 5.5-5.5a4 4 0 0 0 5-5l-2.5 2.5-2.5-.5-.5-2.5z"/>', { nota_obligatoria: true }),
    cat('iluminacion', 'Mala iluminación', 'violeta', 'incidencia', 'toque', '<path d="M9 18h6"/><path d="M10 21h4"/><path d="M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z"/>', { fuera_captura: true }),
    cat('peligro', 'Peligro', 'violeta', 'incidencia', 'toque', '<path d="M12 4l9 16H3z"/><path d="M12 10v4"/><path d="M12 17.2v.1"/>'),
    cat('obstaculo', 'Obstáculo', 'violeta', 'incidencia', 'toque', '<path d="M4 8h16v5H4z"/><path d="M6 13l-1 7M18 13l1 7"/><path d="M8 8l4 5M13 8l4 5"/>'),
    cat('contenedor', 'Contenedor lleno', 'violeta', 'incidencia', 'toque', '<path d="M6 8h12l-1 12H7z"/><path d="M4 8h16"/><path d="M9 8V5h6v3"/><path d="M10 12v5M14 12v5"/>', { fuera_captura: true }),
    cat('semaforo', 'Semáforo roto', 'violeta', 'incidencia', 'toque', '<rect x="8" y="3" width="8" height="15" rx="2.5"/><circle cx="12" cy="7" r="1.2"/><circle cx="12" cy="10.5" r="1.2"/><circle cx="12" cy="14" r="1.2"/><path d="M12 18v3"/>', { fuera_captura: true }),
    cat('accesibilidad', 'Accesibilidad', 'violeta', 'lugar.publico', 'toque', '<circle cx="12" cy="4.5" r="1.8"/><path d="M12 8v6h5l2 5"/><path d="M12 11H8"/><path d="M8 11a5 5 0 1 0 7 6"/>', { opciones: [['falta_rampa', 'Falta rampa o acera sin rebajar'], ['ascensor', 'Ascensor o escalera mecánica averiados'], ['semaforo_sonoro', 'Semáforo sin aviso sonoro'], ['paso_bloqueado', 'Paso o acceso bloqueado']] }),
  ] },
  { id: 'mobiliario', etiqueta: 'Mobiliario urbano', agrupa: 'urbanismo', familia: 'rosa', tareas: [], icono: T('<path d="M4 11h16v3H4z"/><path d="M6 14v5M18 14v5"/><path d="M5 11V7h14v4"/>'), categorias: [
    cat('banco', 'Banco', 'rosa', 'lugar.publico', 'toque', '<path d="M4 11h16v3H4z"/><path d="M6 14v5M18 14v5"/><path d="M5 11V7h14v4"/>'),
    cat('farola', 'Farola', 'rosa', 'lugar.publico', 'toque', '<path d="M12 21V9"/><path d="M9 21h6"/><path d="M12 9c0-3 2-5 6-5"/><path d="M16 4.5h4l-1 2.5h-2z"/>'),
    cat('semaforo_elemento', 'Semáforo', 'rosa', 'lugar.publico', 'toque', '<rect x="8" y="3" width="8" height="15" rx="2.5"/><circle cx="12" cy="7" r="1.2"/><circle cx="12" cy="10.5" r="1.2"/><circle cx="12" cy="14" r="1.2"/><path d="M12 18v3"/>'),
    cat('fuente', 'Fuente de agua', 'rosa', 'lugar.publico', 'toque', '<path d="M12 3c3 4 6 6.5 6 10a6 6 0 0 1-12 0c0-3.5 3-6 6-10z"/><path d="M9.5 14a2.5 2.5 0 0 0 2.5 2.5"/>'),
    cat('papelera', 'Papelera', 'rosa', 'lugar.publico', 'toque', '<path d="M6 8h12l-1 12H7z"/><path d="M4 8h16"/><path d="M9 8V5h6v3"/>'),
    cat('contenedores', 'Contenedores', 'rosa', 'contenedor', 'toque', '<path d="M6 8h12l-1 12H7z"/><path d="M4 8h16"/><path d="M9 8V5h6v3"/><path d="M10 12v5M14 12v5"/><path d="M12 11.5v6"/>', { opciones: [['vidrio', 'Vidrio'], ['papel', 'Papel y cartón'], ['envases', 'Envases'], ['ropa', 'Ropa'], ['aceite', 'Aceite usado'], ['compost', 'Compostaje'], ['resto', 'Resto (basura general)']] }),
    cat('parque_infantil', 'Parque infantil', 'rosa', 'lugar.publico', 'toque', '<path d="M4 20V8l8-4 8 4v12"/><path d="M4 20h16"/><path d="M9 20v-6h6v6"/><path d="M12 9v2"/>'),
  ] },
  { id: 'naturaleza', etiqueta: 'Naturaleza', agrupa: 'urbanismo', familia: 'verde', tareas: [], icono: T('<path d="M12 21v-6"/><path d="M12 15c-4 0-6-3-6-6 0-4 3-6 6-6s6 2 6 6c0 3-2 6-6 6z"/>'), categorias: [
    cat('arbol', 'Árbol', 'verde', 'lugar.publico', 'toque', '<path d="M12 21v-6"/><path d="M12 15c-4 0-6-3-6-6 0-4 3-6 6-6s6 2 6 6c0 3-2 6-6 6z"/>'),
    cat('planta', 'Planta o jardín', 'verde', 'lugar.publico', 'toque', '<path d="M12 21v-9"/><path d="M12 12c0-4-3-6-7-6 0 4 3 6 7 6z"/><path d="M12 14c0-3 2-5 6-5 0 3-2 5-6 5z"/>'),
    cat('sendero', 'Sendero', 'verde', 'lugar.publico', 'toque', '<path d="M8 21c4-3-2-6 2-9s-2-6 2-9"/><path d="M14 21c3-3-1-5 2-8"/>'),
    cat('huerto', 'Huerto urbano', 'verde', 'lugar.publico', 'toque', '<path d="M3 20h18"/><path d="M6 20v-5M12 20v-8M18 20v-5"/><path d="M6 15c-2-1-2-3 0-4 2 1 2 3 0 4zM12 12c-2-1-2-4 0-5 2 1 2 4 0 5zM18 15c-2-1-2-3 0-4 2 1 2 3 0 4z"/>'),
  ] },
  { id: 'servicios', etiqueta: 'Servicios públicos', agrupa: 'urbanismo', familia: 'verde', tareas: [], icono: T('<path d="M12 3c3 4 6 6.5 6 10a6 6 0 0 1-12 0c0-3.5 3-6 6-10z"/><path d="M9.5 14a2.5 2.5 0 0 0 2.5 2.5"/>'), categorias: [
    cat('bano', 'Baño público', 'verde', 'lugar.publico', 'toque', '<circle cx="8" cy="5" r="1.6"/><circle cx="16" cy="5" r="1.6"/><path d="M6 21v-8l-1.5-3.5h7L10 13v8"/><path d="M14 21v-5h-1.5l1.5-6h4l1.5 6H18v5"/>'),
    cat('desfibrilador', 'Desfibrilador', 'rojo', 'lugar.publico', 'toque', '<path d="M12 20s-7-4.5-7-10a4 4 0 0 1 7-2.5A4 4 0 0 1 19 10c0 5.5-7 10-7 10z"/><path d="M8 11h2l1.5-2.5 2 4L15 11h1"/>'),
    cat('punto_limpio', 'Punto limpio', 'verde', 'lugar.publico', 'toque', '<path d="M7 7l3-4h4l3 4"/><path d="M5 12l2-5M19 12l-2-5"/><path d="M8 21l-3-6 3-3M16 21l3-6-3-3M10 17h4"/>'),
    cat('wifi', 'Wifi libre', 'verde', 'lugar.publico', 'toque', '<path d="M4 9a12 12 0 0 1 16 0"/><path d="M7 12.5a8 8 0 0 1 10 0"/><path d="M10 16a4 4 0 0 1 4 0"/><path d="M12 19.5v.1"/>'),
  ] },
  { id: 'movilidad', etiqueta: 'Movilidad', agrupa: 'urbanismo', familia: 'naranja', tareas: [], icono: T('<circle cx="6" cy="17" r="3.5"/><circle cx="18" cy="17" r="3.5"/><path d="M6 17l4-8h5l3 8"/><path d="M10 9L8.5 6H7"/>'), categorias: [
    cat('cargador', 'Cargador eléctrico', 'naranja', 'lugar.publico', 'toque', '<path d="M13 3L6 13h5l-1 8 7-10h-5z"/>'),
    cat('aparcabicis', 'Aparcabicis', 'naranja', 'lugar.publico', 'toque', '<circle cx="6" cy="17" r="3.5"/><circle cx="18" cy="17" r="3.5"/><path d="M6 17l4-8h5l3 8"/><path d="M10 9L8.5 6H7"/>'),
    cat('parada_bus', 'Parada de bus', 'naranja', 'lugar.publico', 'toque', '<rect x="4" y="4" width="16" height="13" rx="3"/><path d="M4 11h16"/><circle cx="8" cy="14.5" r=".8"/><circle cx="16" cy="14.5" r=".8"/><path d="M7 17v3M17 17v3"/>'),
    cat('plaza_pmr', 'Plaza accesible', 'naranja', 'lugar.publico', 'toque', '<circle cx="12" cy="4.5" r="1.8"/><path d="M12 8v6h5l2 5"/><path d="M12 11H8"/><path d="M8 11a5 5 0 1 0 7 6"/>'),
  ] },
  { id: 'negocios', etiqueta: 'Negocios', oculto: true, familia: 'turquesa', tareas: ['horario', 'contacto'], icono: T('<path d="M4 10l1.5-5h13L20 10"/><path d="M5 10v9h14v-9"/><path d="M9 19v-5h6v5"/><path d="M4 10a2.7 2.7 0 0 0 5.3 0 2.7 2.7 0 0 0 5.4 0A2.7 2.7 0 0 0 20 10"/>'), categorias: [
    cat('cerrado', 'Cerrado por un tiempo', 'rojo', 'incidencia', 'toque', '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/><path d="M12 15v2"/>'),
    cat('horario', 'Horario', 'turquesa', 'horario', 'datos', '<circle cx="12" cy="12" r="8"/><path d="M12 7.5V12l3 2"/>'),
    cat('contacto', 'Contacto', 'turquesa', 'negocio.contacto', 'datos', '<path d="M6 4h4l1.5 4-2 1.2a10 10 0 0 0 5.3 5.3L16 12.5l4 1.5v4a2 2 0 0 1-2 2A14 14 0 0 1 4 6a2 2 0 0 1 2-2z"/>', { solo_manual: true }),
  ] },
  { id: 'restaurantes', etiqueta: 'Restaurantes', oculto: true, familia: 'rosa', tareas: ['carta', 'ticket'], icono: T('<path d="M7 3v8a2 2 0 0 0 2 2v8"/><path d="M5 3v6M9 3v6"/><path d="M17 3c-2 2-2.5 5-2.5 8h2.5v10"/>'), categorias: [
    cat('carta', 'Carta', 'rosa', 'carta.restaurante', 'datos', '<path d="M6 3h9l3 3v15H6z"/><path d="M9 10h6M9 14h6M9 18h3"/>'),
    cat('ticket', 'Ticket', 'rosa', 'restaurante.ticket', 'datos', '<path d="M6 3h12v18l-2-1.5-2 1.5-2-1.5-2 1.5-2-1.5L6 21z"/><path d="M9 8h6M9 12h6"/>', { etiqueta_dato: 'ticket', digital: true }), // `digital`: además de la foto en directo, admite un PDF o una captura del ticket (módulo con captura.admite_digital)
  ] },
  { id: 'supermercado', etiqueta: 'Supermercado', oculto: true, familia: 'azul', tareas: ['precio', 'oferta'], icono: T('<path d="M3 4h2l2.4 11h10.2L20 8H6.2"/><circle cx="9" cy="19.5" r="1.3"/><circle cx="17" cy="19.5" r="1.3"/>'), categorias: [
    cat('precio', 'Precio', 'azul', 'supermercado.precios', 'datos', '<path d="M20 12l-8 8-9-9V4h7z"/><circle cx="7.5" cy="8.5" r="1.2"/>'),
    cat('oferta', 'Oferta', 'rojo', 'supermercado.precios', 'datos', '<path d="M5 19L19 5"/><circle cx="7.5" cy="7.5" r="2.2"/><circle cx="16.5" cy="16.5" r="2.2"/>', { etiqueta_dato: 'oferta' }),
  ] },
];

const sub = (lista, familia) => lista.map(([id, etiqueta, icono]) => ({ id, etiqueta, familia, icono: T(icono) }));
const SUB_TURISMO = sub([['museo', 'Museo', '<path d="M3 9l9-5 9 5"/><path d="M5 9v9M9 9v9M15 9v9M19 9v9"/><path d="M3 20h18"/>'], ['monumento', 'Monumento', '<path d="M12 3l2 5h-4z"/><path d="M10 8l-1 13M14 8l1 13"/><path d="M7 21h10"/>'], ['mirador', 'Mirador', '<path d="M3 19l6-9 4 5 3-4 5 8z"/><circle cx="17" cy="6" r="2"/>'], ['oficina_turismo', 'Oficina de turismo', '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5M12 8v.1"/>'], ['parque', 'Parque o jardín', '<path d="M12 21v-6"/><path d="M12 15c-4 0-6-3-6-6 0-4 3-6 6-6s6 2 6 6c0 3-2 6-6 6z"/>'], ['paraje', 'Playa o paraje', '<path d="M3 17c3-2 6 2 9 0s6 2 9 0"/><path d="M3 21c3-2 6 2 9 0s6 2 9 0"/><circle cx="16" cy="7" r="2.5"/>']], 'naranja');
const SUB_SERVICIO = sub([['ayuntamiento', 'Ayuntamiento', '<path d="M4 20V9l8-5 8 5v11"/><path d="M9 20v-6h6v6"/><path d="M3 20h18"/>'], ['farmacia', 'Farmacia', '<path d="M12 5v14M5 12h14"/><rect x="3.5" y="3.5" width="17" height="17" rx="4"/>'], ['salud', 'Centro de salud', '<path d="M12 20s-7-4.5-7-10a4 4 0 0 1 7-2.5A4 4 0 0 1 19 10c0 5.5-7 10-7 10z"/>'], ['correos', 'Correos', '<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M3 8l9 6 9-6"/>'], ['biblioteca', 'Biblioteca', '<path d="M4 5h6a2 2 0 0 1 2 2v13a2 2 0 0 0-2-2H4z"/><path d="M20 5h-6a2 2 0 0 0-2 2v13a2 2 0 0 1 2-2h6z"/>'], ['policia', 'Policía o bomberos', '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/>'], ['colegio', 'Colegio', '<path d="M2 9l10-5 10 5-10 5z"/><path d="M6 11v5c0 1.5 3 3 6 3s6-1.500 6-3v-5"/>'], ['otro_servicio', 'Otro servicio', '<circle cx="6" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="18" cy="12" r="1.3"/>']], 'verde');
// «Añadir un sitio»: tipos de sitio que se pueden dar de alta con la ubicación actual y un nombre; cada uno dice qué datos se podrán pedir allí.
export const TIPOS_SITIO = [
  { id: 'comida', corta: 'Bar o restaurante', etiqueta: 'Bar, restaurante o cafetería', familia: 'rosa', icono: T('<path d="M7 3v8a2 2 0 0 0 2 2v8"/><path d="M5 3v6M9 3v6"/><path d="M17 3c-2 1.5-3 4-3 7h3v11"/>'), tareas: ['carta', 'ticket', 'horario', 'contacto'] },
  { id: 'alojamiento', corta: 'Alojamiento', etiqueta: 'Hotel, casa rural o alojamiento', familia: 'violeta', icono: T('<path d="M3 18V8"/><path d="M3 14h18v4"/><path d="M21 14v-2a3 3 0 0 0-3-3h-7v5"/><circle cx="7" cy="11" r="1.5"/>'), tareas: ['horario', 'contacto'] },
  { id: 'comercio', corta: 'Tienda', etiqueta: 'Tienda o negocio', familia: 'turquesa', icono: T('<path d="M4 10l1.5-5h13L20 10"/><path d="M5 10v9h14v-9"/><path d="M9 19v-5h6v5"/><path d="M4 10a2.7 2.7 0 0 0 5.3 0 2.7 2.7 0 0 0 5.4 0A2.7 2.7 0 0 0 20 10"/>'), tareas: ['horario', 'contacto'] },
  { id: 'supermercado', corta: 'Supermercado', etiqueta: 'Supermercado o alimentación', familia: 'azul', icono: T('<path d="M3 4h2l2.4 11h10.2L20 8H6.2"/><circle cx="9" cy="19.5" r="1.4"/><circle cx="17" cy="19.5" r="1.4"/>'), tareas: ['precio', 'oferta', 'horario', 'contacto'] },
  { id: 'turismo', subtipos: SUB_TURISMO, corta: 'Turismo', etiqueta: 'Museo, monumento o lugar turístico', familia: 'naranja', icono: T('<path d="M3 9l9-5 9 5"/><path d="M5 9v9M9 9v9M15 9v9M19 9v9"/><path d="M3 20h18"/>'), tareas: ['horario', 'contacto'] },
  { id: 'servicio', subtipos: SUB_SERVICIO, corta: 'Servicio público', etiqueta: 'Servicio público (ayuntamiento, farmacia…)', familia: 'verde', icono: T('<path d="M4 20V9l8-5 8 5v11"/><path d="M12 10v6M9 13h6"/><path d="M4 20h16"/>'), tareas: ['horario', 'contacto'] },
];
/** Categoría (id de `CATEGORIAS`, o 'sitios' para las altas) a la que pertenece una evidencia; null si no encaja en ninguna. */
export function categoriaDeEvidencia(r) {
  switch (r?.tipo) {
    case 'incidencia': return r.datos?.categoria === 'abierto' || r.datos?.categoria === 'cerrado_def' ? 'cerrado' : r.datos?.categoria ?? null;
    case 'contenedor': return 'contenedores';
    case 'lugar.publico': { const k = r.datos?.categoria; return CATEGORIAS.find((c) => c.id === k || c.opciones?.some(([o]) => o === k))?.id ?? null; }
    case 'horario': return 'horario';
    case 'negocio.contacto': return 'contacto';
    case 'carta.restaurante': return 'carta';
    case 'restaurante.ticket': return 'ticket';
    case 'supermercado.precios': return (r.etiquetas || []).includes('oferta') ? 'oferta' : 'precio';
    case 'sitio.alta': return 'sitios';
    default: return null;
  }
}
export const tipoSitioPorId = (id) => TIPOS_SITIO.find((t) => t.id === id);

for (const s of SECTORES) for (const c of s.categorias) c.sector = s.id; // cada categoría sabe de qué sector es

/** Todas las categorías, en el orden de los sectores. */
export const CATEGORIAS = SECTORES.flatMap((s) => s.categorias);

// Colores por familia (degradado suave: propuesta B del issue #6).
export const COLORES = { naranja: ['#ff8a1f', '#ffb24a', '#c85f00'], verde: ['#19b96a', '#52dc90', '#0c8a4a'], rojo: ['#f0443f', '#ff7a72', '#b52420'], azul: ['#3b82f6', '#6fb0ff', '#1f5bc2'], violeta: ['#7a5af8', '#a48bff', '#5238cf'], turquesa: ['#0e9fb3', '#3fd0e0', '#0a6f80'], rosa: ['#e0489a', '#ff82c0', '#a82a73'] };

/** Las `fijas` primeras no se mueven; el resto, de más a menos usadas (empate: orden original). Pura. */
export function ordenar(categorias, uso = {}, fijas = FIJAS) {
  const cabeza = categorias.slice(0, fijas);
  const resto = categorias.slice(fijas).map((c, i) => ({ c, i, n: Number(uso[c.id]) || 0 }));
  resto.sort((a, b) => b.n - a.n || a.i - b.i);
  return [...cabeza, ...resto.map((x) => x.c)];
}

const CLAVE = 'moondo.uso-categorias';
export function leerUso(almacen = globalThis.localStorage) {
  try { const u = JSON.parse(almacen.getItem(CLAVE) || '{}'); return u && typeof u === 'object' && !Array.isArray(u) ? u : {}; } catch { return {}; }
}
/** Cuenta un uso en este móvil (no se publica ni se enlaza con nadie). */
export function registrarUso(id, almacen = globalThis.localStorage) {
  const u = leerUso(almacen);
  u[id] = (Number(u[id]) || 0) + 1;
  try { almacen.setItem(CLAVE, JSON.stringify(u)); } catch { /* sin almacenamiento: no pasa nada */ }
  return u;
}

export const porId = (id) => CATEGORIAS.find((c) => c.id === id);
export const sectorPorId = (id) => SECTORES.find((s) => s.id === id);
