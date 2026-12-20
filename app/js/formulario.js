// Genera el formulario de 'datos' a partir del esquema_datos de un módulo.

const el = (tag, attrs = {}, ...hijos) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) e.setAttribute(k, v === true ? '' : v);
  }
  for (const h of hijos.flat()) if (h != null) e.append(h.nodeType ? h : document.createTextNode(h));
  return e;
};

const etiqueta = (nombre) => nombre.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

function campo(nombre, esquema, requerido) {
  const id = 'f_' + Math.random().toString(36).slice(2, 8);
  const lab = el('label', { for: id }, (esquema.title || etiqueta(nombre)) + (requerido ? ' *' : ''));
  const ayuda = esquema.description ? el('small', {}, esquema.description) : null;
  let entrada;
  if (esquema.enum) {
    entrada = el('select', { id, 'data-campo': nombre }, !requerido ? el('option', { value: '' }, '—') : null,
      esquema.enum.map((o) => el('option', { value: o }, String(o))));
    if (requerido) entrada.insertBefore(el('option', { value: '', selected: true, disabled: true }, 'Elige…'), entrada.firstChild);
  } else if (esquema.type === 'boolean') {
    entrada = el('input', { id, type: 'checkbox', 'data-campo': nombre });
  } else if (esquema.type === 'number' || esquema.type === 'integer') {
    entrada = el('input', { id, type: 'number', inputmode: 'decimal', step: esquema.type === 'integer' ? '1' : 'any', min: esquema.minimum, max: esquema.maximum, 'data-campo': nombre });
  } else {
    const largo = (esquema.maxLength || 0) > 120;
    entrada = el(largo ? 'textarea' : 'input', { id, type: largo ? null : 'text', maxlength: esquema.maxLength, rows: largo ? 3 : null, 'data-campo': nombre, ...(esquema.pattern === HORA ? { autocomplete: 'off' } : {}) });
    if (esquema.pattern === HORA) entrada.type = 'time'; // selector nativo de hora: en el móvil trae sus propios números y los «:», y da siempre HH:MM
  }
  return { nodo: el('div', { class: 'campo' + (esquema.type === 'boolean' ? ' check' : '') }, lab, entrada, ayuda), entrada, esquema };
}

const HORA = '^([01][0-9]|2[0-3]):[0-5][0-9]$';
/** «9», «9:00», «9.00», «9h», «930» → «09:00»; si no se entiende, se deja tal cual (el validador lo dirá). */
export function normalizarHora(t) {
  const m = /^\s*(\d{1,2})\s*(?:[:.hH]?\s*(\d{2}))?\s*$/.exec(String(t ?? ''));
  if (!m) return t;
  const h = Number(m[1]), n = Number(m[2] ?? 0);
  return h <= 23 && n <= 59 ? `${String(h).padStart(2, '0')}:${String(n).padStart(2, '0')}` : t;
}

function leer(entrada, esquema) {
  if (esquema.type === 'boolean') return entrada.checked ? true : undefined;
  let v = entrada.value;
  if (v === '' || v == null) return undefined;
  if (esquema.pattern === HORA) v = normalizarHora(v);
  if (esquema.type === 'number' || esquema.type === 'integer') return Number(v);
  return v;
}

/** Devuelve {nodo, obtener()}; obtener() da el objeto 'datos' (sin campos vacíos). */
export function formularioDatos(esquema) {
  const cont = el('div', { class: 'formulario' });
  const req = new Set(esquema.required || []);
  const lectores = [];
  const rellenadores = {};
  const hayFilasRellenas = {};
  for (const [nombre, sub] of Object.entries(esquema.properties || {})) {
    if (sub.type === 'array' && sub.items?.type === 'object') {
      // Lista de tarjetas con desplazamiento horizontal (la página no se desplaza): una tarjeta por producto (o franja, en los horarios).
      const [unidad, unidades] = nombre === 'franjas' ? ['franja', 'franjas'] : ['producto', 'productos'];
      const carril = el('div', { class: 'carril', tabindex: '0', role: 'group', 'aria-label': (sub.title || etiqueta(nombre)) });
      const lecturas = [];
      const nodos = [];
      const info = el('span', { class: 'meta' });
      const actual = () => Math.min(nodos.length - 1, Math.max(0, Math.round(carril.scrollLeft / Math.max(1, nodos[0]?.offsetWidth + 10 || 1))));
      const pintarInfo = () => { info.textContent = `${nodos.length} ${nodos.length === 1 ? unidad : unidades} · ${actual() + 1} de ${nodos.length} · desliza ↔`; };
      carril.addEventListener('scroll', pintarInfo, { passive: true });
      const irA = (i) => requestAnimationFrame(() => { carril.scrollTo({ left: i * ((nodos[0]?.offsetWidth || 0) + 10), behavior: 'smooth' }); pintarInfo(); });
      const anadir = (valores, enfocar = true) => {
        const fila = el('div', { class: 'fila' + (unidad === 'franja' ? ' fila-franja' : '') });
        const campos = Object.entries(sub.items.properties).map(([n, s]) => ({ n, ...campo(n, s, (sub.items.required || []).includes(n)) }));
        const cab = el('div', { class: 'fila-cab' }, el('b', {}, unidad[0].toUpperCase() + unidad.slice(1)),
          el('button', { type: 'button', class: 'secundario', 'aria-label': `Quitar ${unidad === 'franja' ? 'esta' : 'este'} ${unidad}`, onclick: () => { const k = nodos.indexOf(fila); fila.remove(); nodos.splice(k, 1); lecturas.splice(k, 1); if (!nodos.length) anadir(undefined, false); pintarInfo(); } }, 'Quitar'));
        fila.append(cab);
        campos.forEach((c) => { fila.append(c.nodo); c.nodo.dataset.cp = c.n; if (valores?.[c.n] != null) c.entrada.value = String(valores[c.n]); });
        const obtener = () => {
          const o = {};
          for (const c of campos) { const v = leer(c.entrada, c.esquema); if (v !== undefined) o[c.n] = v; }
          return o;
        };
        lecturas.push(obtener);
        nodos.push(fila);
        carril.append(fila);
        pintarInfo();
        if (enfocar) irA(nodos.length - 1);
      };
      anadir(undefined, false);
      // El «+» va a la derecha de las tarjetas (y no abajo con el texto «Añadir», que se confundía con «añadir este horario al negocio»).
      const mas = el('button', { type: 'button', class: 'redondo mas', 'aria-label': `Añadir otra ${unidad === 'franja' ? 'franja' : unidad}`, title: `Añadir otra ${unidad}`, onclick: () => anadir() }, '+');
      cont.append(el('fieldset', {}, el('legend', {}, (sub.title || etiqueta(nombre)) + (req.has(nombre) ? ' *' : '')),
        el('div', { class: 'carril-caja' }, carril, mas), info));
      lectores.push([nombre, () => lecturas.map((f) => f()).filter((o) => Object.keys(o).length)]);
      rellenadores[nombre] = (lista) => { carril.replaceChildren(); lecturas.length = 0; nodos.length = 0; (lista.length ? lista : [undefined]).forEach((v) => anadir(v, false)); carril.scrollLeft = 0; pintarInfo(); };
      hayFilasRellenas[nombre] = () => lecturas.some((f) => Object.keys(f()).length);
    } else {
      const c = campo(nombre, sub, req.has(nombre));
      cont.append(c.nodo);
      lectores.push([nombre, () => leer(c.entrada, c.esquema)]);
    }
  }
  return {
    nodo: cont,
    /** Pone valores en el formulario (lo que no exista en el esquema se ignora); las listas sustituyen a las filas. */
    rellenar(datos) {
      for (const [n, v] of Object.entries(datos)) {
        if (rellenadores[n] && Array.isArray(v)) rellenadores[n](v);
        else { const e = cont.querySelector(`[data-campo="${n}"]`); if (e && !Array.isArray(v)) e.value = String(v); }
      }
    },
    tieneDatos(nombre) { return !!hayFilasRellenas[nombre]?.(); },
    obtener() {
      const datos = {};
      for (const [n, f] of lectores) { const v = f(); if (v !== undefined && !(Array.isArray(v) && !v.length)) datos[n] = v; }
      return datos;
    },
  };
}
