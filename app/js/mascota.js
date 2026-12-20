// Mascota de Moondo: un planeta Tierra con cara y una lunita. Es SVG puro (sin imágenes externas);
// los estados cambian con una clase CSS (ver css/estilo.css).

export const ESTADOS = ['feliz', 'mirando', 'pensando', 'alerta', 'contento'];
const NS = 'http://www.w3.org/2000/svg';

function n(tag, attrs = {}, ...hijos) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  e.append(...hijos);
  return e;
}

/** Crea el SVG de la mascota. `tam` en px. */
let serie = 0; // cada mascota lleva sus propios ids: con ids repetidos, la que está en un contenedor oculto (display:none) deja sin degradado a las demás
export function crearMascota(tam = 64, estado = 'feliz') {
  const oc = `mo-oceano-${++serie}`, cl = `mo-clip-${serie}`;
  const svg = n('svg', { viewBox: '0 0 120 120', width: tam, height: tam, class: 'mascota', role: 'img', 'aria-label': 'Moondo, la mascota' });
  svg.append(
    n('defs', {},
      n('radialGradient', { id: oc, cx: '35%', cy: '30%', r: '85%' },
        n('stop', { offset: '0', 'stop-color': '#9be0ff' }), n('stop', { offset: '.55', 'stop-color': '#3d8bff' }), n('stop', { offset: '1', 'stop-color': '#2740c9' })),
      n('clipPath', { id: cl }, n('circle', { cx: 60, cy: 64, r: 44 }))),
    // luna en órbita
    n('g', { class: 'mo-orbita' }, n('circle', { cx: 60, cy: 9, r: 6, fill: '#e9e6f5' }), n('circle', { cx: 58, cy: 7.5, r: 1.6, fill: '#cfcae6' }), n('circle', { cx: 62.5, cy: 11, r: 1.1, fill: '#cfcae6' })),
    n('g', { class: 'mo-cuerpo' },
      n('circle', { cx: 60, cy: 64, r: 44, fill: `url(#${oc})` }),
      n('g', { 'clip-path': `url(#${cl})` },
        n('path', { d: 'M22 52c8-10 20-12 26-6 5 5 0 11-6 14-7 3-9 10-15 8-6-3-11-9-5-16z', fill: '#5fd48a' }),
        n('path', { d: 'M70 36c9-6 22-3 27 6 4 8-4 12-9 16-6 4-4 12-12 13-8 1-11-9-9-16 2-7-3-14 3-19z', fill: '#47bd77' }),
        n('path', { d: 'M54 92c8-3 18-1 22 6 2 4-4 8-12 9-9 1-17-3-16-9 0-3 2-5 6-6z', fill: '#5fd48a' }),
        n('ellipse', { cx: 44, cy: 40, rx: 16, ry: 8, fill: '#fff', opacity: '.22', transform: 'rotate(-28 44 40)' })),
      n('circle', { cx: 60, cy: 64, r: 44, fill: 'none', stroke: '#1d2f9e', 'stroke-opacity': '.25', 'stroke-width': 2 }),
      // cara
      n('g', { class: 'mo-ojos' },
        n('g', { class: 'mo-ojo' }, n('ellipse', { cx: 46, cy: 62, rx: 8.5, ry: 10.5, fill: '#fff' }), n('circle', { class: 'mo-pupila', cx: 46, cy: 63, r: 4.6, fill: '#14202b' }), n('circle', { cx: 44.5, cy: 60.5, r: 1.4, fill: '#fff' })),
        n('g', { class: 'mo-ojo' }, n('ellipse', { cx: 74, cy: 62, rx: 8.5, ry: 10.5, fill: '#fff' }), n('circle', { class: 'mo-pupila', cx: 74, cy: 63, r: 4.6, fill: '#14202b' }), n('circle', { cx: 72.5, cy: 60.5, r: 1.4, fill: '#fff' }))),
      n('path', { class: 'mo-ojos-felices', d: 'M38 64q8-9 16 0M66 64q8-9 16 0', fill: 'none', stroke: '#14202b', 'stroke-width': 3.4, 'stroke-linecap': 'round' }),
      n('path', { class: 'mo-cejas', d: 'M37 48l16 5M83 48l-16 5', fill: 'none', stroke: '#ffd2cf', 'stroke-width': 3.4, 'stroke-linecap': 'round' }),
      n('circle', { cx: 36, cy: 76, r: 5, fill: '#ff9db1', opacity: '.55' }), n('circle', { cx: 84, cy: 76, r: 5, fill: '#ff9db1', opacity: '.55' }),
      n('path', { class: 'mo-boca mo-boca-feliz', d: 'M50 80q10 9 20 0', fill: 'none', stroke: '#14202b', 'stroke-width': 3.2, 'stroke-linecap': 'round' }),
      n('path', { class: 'mo-boca mo-boca-contenta', d: 'M48 78q12 14 24 0z', fill: '#14202b', stroke: '#14202b', 'stroke-width': 2.4, 'stroke-linejoin': 'round' }),
      n('ellipse', { class: 'mo-boca mo-boca-alerta', cx: 60, cy: 84, rx: 5.5, ry: 6.5, fill: '#14202b' }),
      n('path', { class: 'mo-boca mo-boca-pensando', d: 'M52 83q4-3 8 0t8 0', fill: 'none', stroke: '#14202b', 'stroke-width': 3, 'stroke-linecap': 'round' })),
    n('g', { class: 'mo-puntos' }, n('circle', { cx: 88, cy: 26, r: 3.2 }), n('circle', { cx: 98, cy: 20, r: 3.8 }), n('circle', { cx: 109, cy: 12, r: 4.4 })));
  ponerEstado(svg, estado);
  return svg;
}

export function ponerEstado(svg, estado) {
  for (const e of ESTADOS) svg.classList.toggle('m-' + e, e === estado);
}
