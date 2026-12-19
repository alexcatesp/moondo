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
    entrada = el(largo ? 'textarea' : 'input', { id, type: largo ? null : 'text', maxlength: esquema.maxLength, rows: largo ? 3 : null, 'data-campo': nombre });
  }
  return { nodo: el('div', { class: 'campo' + (esquema.type === 'boolean' ? ' check' : '') }, lab, entrada, ayuda), entrada, esquema };
}

function leer(entrada, esquema) {
  if (esquema.type === 'boolean') return entrada.checked ? true : undefined;
  const v = entrada.value;
  if (v === '' || v == null) return undefined;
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
      // Lista de filas paginada (sin scroll): se ven pocas a la vez y se pasa de página con ‹ ›.
      const filas = el('div', { class: 'filas' });
      const lecturas = [];
      const nodos = [];
      let pagina = 0;
      const porPagina = () => (window.innerHeight < 700 ? 1 : 2);
      const info = el('span', { class: 'meta' });
      const ant = el('button', { type: 'button', class: 'secundario redondo', 'aria-label': 'Página anterior', onclick: () => { pagina--; pintarPagina(); } }, '‹');
      const sig = el('button', { type: 'button', class: 'secundario redondo', 'aria-label': 'Página siguiente', onclick: () => { pagina++; pintarPagina(); } }, '›');
      const pintarPagina = () => {
        const total = Math.max(1, Math.ceil(nodos.length / porPagina()));
        pagina = Math.min(Math.max(0, pagina), total - 1);
        nodos.forEach((n, i) => { n.hidden = Math.floor(i / porPagina()) !== pagina; });
        info.textContent = `${nodos.length} ${nodos.length === 1 ? 'elemento' : 'elementos'} · página ${pagina + 1} de ${total}`;
        ant.disabled = pagina === 0;
        sig.disabled = pagina >= total - 1;
      };
      const anadir = (valores, irAlFinal = true) => {
        const fila = el('div', { class: 'fila' });
        const campos = Object.entries(sub.items.properties).map(([n, s]) => ({ n, ...campo(n, s, (sub.items.required || []).includes(n)) }));
        campos.forEach((c) => { fila.append(c.nodo); if (valores?.[c.n] != null) c.entrada.value = String(valores[c.n]); });
        const quitar = el('button', { type: 'button', class: 'secundario', onclick: () => { fila.remove(); nodos.splice(nodos.indexOf(fila), 1); lecturas.splice(lecturas.indexOf(obtener), 1); pintarPagina(); } }, 'Quitar');
        fila.append(quitar);
        const obtener = () => {
          const o = {};
          for (const c of campos) { const v = leer(c.entrada, c.esquema); if (v !== undefined) o[c.n] = v; }
          return o;
        };
        lecturas.push(obtener);
        nodos.push(fila);
        filas.append(fila);
        if (irAlFinal) pagina = Math.floor((nodos.length - 1) / porPagina());
        pintarPagina();
      };
      anadir();
      cont.append(el('fieldset', {}, el('legend', {}, (sub.title || etiqueta(nombre)) + (req.has(nombre) ? ' *' : '')), filas,
        el('div', { class: 'pager' }, ant, info, sig, el('button', { type: 'button', class: 'secundario', onclick: () => anadir() }, '+ Añadir'))));
      lectores.push([nombre, () => lecturas.map((f) => f()).filter((o) => Object.keys(o).length)]);
      rellenadores[nombre] = (lista) => { filas.replaceChildren(); lecturas.length = 0; nodos.length = 0; pagina = 0; (lista.length ? lista : [undefined]).forEach((v) => anadir(v, false)); pintarPagina(); };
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
