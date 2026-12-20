// Validador mínimo de JSON Schema (2020-12) para el subconjunto que usan los esquemas de Moondo.
// Devuelve una lista de errores en español; vacía si el valor es válido.

function tipoDe(v) {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  if (typeof v === 'number') return Number.isInteger(v) ? 'integer' : 'number';
  return typeof v;
}

function cumpleTipo(v, t) {
  const real = tipoDe(v);
  return t === real || (t === 'number' && real === 'integer');
}

function resolver(raiz, ref) {
  if (!ref.startsWith('#/')) throw new Error('$ref no soportado: ' + ref);
  return ref.slice(2).split('/').reduce((o, k) => o[k], raiz);
}

import { fechaReal } from './nucleo.js';

// Palabras clave que este mini validador NO implementa: si un esquema las usa, se falla en cerrado.
const NO_SOPORTADAS = ['oneOf', 'anyOf', 'not', 'patternProperties', 'propertyNames', 'exclusiveMinimum', 'exclusiveMaximum',
  'multipleOf', 'dependentRequired', 'dependentSchemas', 'contains', 'minContains', 'maxContains', 'prefixItems', 'unevaluatedProperties',
  'unevaluatedItems', 'maxProperties', '$dynamicRef'];

export function validar(esquema, valor, raiz = esquema, ruta = '') {
  const e = [];
  const en = ruta || '(raíz)';
  if (esquema === true) return e;
  if (esquema === false) return [`${en}: no permitido`];
  const rara = NO_SOPORTADAS.find((k) => k in esquema);
  if (rara) return [`${en}: el esquema usa '${rara}', que este validador no soporta`];
  if (esquema.$ref) return validar(resolver(raiz, esquema.$ref), valor, raiz, ruta);

  if (esquema.type) {
    const tipos = Array.isArray(esquema.type) ? esquema.type : [esquema.type];
    if (!tipos.some((t) => cumpleTipo(valor, t))) return [`${en}: debe ser ${tipos.join(' o ')}`];
  }
  if ('const' in esquema && JSON.stringify(valor) !== JSON.stringify(esquema.const)) e.push(`${en}: debe ser ${JSON.stringify(esquema.const)}`);
  if (esquema.enum && !esquema.enum.some((x) => JSON.stringify(x) === JSON.stringify(valor))) e.push(`${en}: debe ser uno de ${esquema.enum.join(', ')}`);

  if (typeof valor === 'string') {
    if (esquema.minLength != null && [...valor].length < esquema.minLength) e.push(`${en}: demasiado corto`);
    if (esquema.maxLength != null && [...valor].length > esquema.maxLength) e.push(`${en}: máximo ${esquema.maxLength} caracteres`);
    if (esquema.pattern && !new RegExp(esquema.pattern).test(valor)) e.push(`${en}: formato inválido`);
    if (esquema.format === 'date-time' && !fechaReal(valor)) e.push(`${en}: fecha y hora inválidas`);
    if (esquema.format === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(valor)) e.push(`${en}: fecha inválida`);
    if (esquema.format === 'uri' && !/^[A-Za-z][A-Za-z0-9+.-]*:\S+$/.test(valor)) e.push(`${en}: URI inválida`);
  }
  if (typeof valor === 'number') {
    if (esquema.minimum != null && valor < esquema.minimum) e.push(`${en}: mínimo ${esquema.minimum}`);
    if (esquema.maximum != null && valor > esquema.maximum) e.push(`${en}: máximo ${esquema.maximum}`);
  }
  if (Array.isArray(valor)) {
    if (esquema.minItems != null && valor.length < esquema.minItems) e.push(`${en}: al menos ${esquema.minItems} elemento(s)`);
    if (esquema.maxItems != null && valor.length > esquema.maxItems) e.push(`${en}: como máximo ${esquema.maxItems} elementos`);
    if (esquema.uniqueItems && new Set(valor.map((x) => JSON.stringify(x))).size !== valor.length) e.push(`${en}: elementos repetidos`);
    if (esquema.items) valor.forEach((x, i) => e.push(...validar(esquema.items, x, raiz, `${ruta}[${i}]`)));
  }
  if (valor !== null && typeof valor === 'object' && !Array.isArray(valor)) {
    const props = esquema.properties || {};
    if (esquema.minProperties != null && Object.keys(valor).length < esquema.minProperties) e.push(`${en}: al menos ${esquema.minProperties} campo(s)`);
    for (const r of esquema.required || []) if (!Object.hasOwn(valor, r)) e.push(`${ruta ? ruta + '.' : ''}${r}: obligatorio`);
    for (const k of Object.keys(valor)) {
      const sub = ruta ? `${ruta}.${k}` : k;
      if (Object.hasOwn(props, k)) e.push(...validar(props[k], valor[k], raiz, sub));
      else if (esquema.additionalProperties === false) e.push(`${sub}: campo no permitido`);
      else if (typeof esquema.additionalProperties === 'object') e.push(...validar(esquema.additionalProperties, valor[k], raiz, sub));
    }
  }
  for (const s of esquema.allOf || []) e.push(...validar(s, valor, raiz, ruta));
  if (esquema.if) {
    if (validar(esquema.if, valor, raiz, ruta).length === 0) {
      if (esquema.then) e.push(...validar(esquema.then, valor, raiz, ruta));
    } else if (esquema.else) e.push(...validar(esquema.else, valor, raiz, ruta));
  }
  return e;
}
