// Comparar dos extracciones del mismo dato (la evidencia que ya existe y la captura nueva de otra persona) para decidir si se
// corroboran. Nadie «confirma» con un clic: la verificación sale de volver a capturar y que los datos coincidan (o no).
// Funciones puras. Devuelven {resultado: 'confirma' | 'contradice' | 'no_concluyente', similitud: 0..1, detalle}.

const norm = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const digitos = (s) => String(s ?? '').replace(/\D+/g, '');
const host = (s) => { try { return new URL(String(s)).hostname.replace(/^www\./, '').toLowerCase(); } catch { return norm(s); } };
const res = (resultado, similitud, detalle) => ({ resultado, similitud: Math.round(similitud * 100) / 100, detalle: detalle.slice(0, 300) });

const CON_LINEAS = new Set(['carta.restaurante', 'supermercado.precios', 'restaurante.ticket']);
const OPUESTAS = [['abierto', 'cerrado'], ['abierto', 'cerrado_def']];

function compararLineas(a, b) {
  const mapa = (d) => { const m = new Map(); for (const i of d?.items || []) { const k = norm(i.nombre); if (k && Number.isFinite(i.precio)) m.set(k, i.precio); } return m; };
  const A = mapa(a), B = mapa(b);
  const comunes = [...A.keys()].filter((k) => B.has(k));
  if (!A.size || !B.size) return res('no_concluyente', 0, 'Falta alguna lectura.');
  if (!comunes.length) return res('no_concluyente', 0, 'No hay productos en común: puede ser otra parte de la carta.');
  const iguales = comunes.filter((k) => Math.abs(A.get(k) - B.get(k)) < 0.005);
  const distintos = comunes.length - iguales.length;
  const sim = iguales.length / Math.min(A.size, B.size);
  if (distintos / comunes.length > 0.3) return res('contradice', sim, `${distintos} de ${comunes.length} productos comunes tienen otro precio.`);
  if (sim >= 0.8) return res('confirma', sim, `${iguales.length} de ${Math.min(A.size, B.size)} productos coinciden con el mismo precio.`);
  return res('no_concluyente', sim, `Coinciden ${iguales.length} productos; no basta para decidir.`);
}

function compararIncidencia(a, b) {
  const x = a?.categoria, y = b?.categoria;
  if (!x || !y) return res('no_concluyente', 0, 'Falta la categoría.');
  if (x === y) {
    if (x === 'horario' && (a.nota || b.nota)) return norm(a.nota) === norm(b.nota) ? res('confirma', 1, 'El horario coincide.') : res('contradice', 0, 'El horario anotado es distinto.');
    return res('confirma', 1, 'Misma observación.');
  }
  if (OPUESTAS.some(([p, q]) => (x === p && y === q) || (x === q && y === p))) return res('contradice', 0, `Antes «${x}», ahora «${y}».`);
  return res('no_concluyente', 0, 'Observaciones distintas.');
}

function compararContacto(a, b) {
  const campos = { telefono: digitos, web: host, email: norm, direccion: norm };
  let comunes = 0, iguales = 0;
  for (const [c, f] of Object.entries(campos)) {
    if (!a?.[c] || !b?.[c]) continue;
    comunes++;
    if (f(a[c]) === f(b[c])) iguales++;
  }
  if (!comunes) return res('no_concluyente', 0, 'No hay campos en común.');
  return iguales === comunes ? res('confirma', 1, `${iguales} campo(s) coinciden.`) : res('contradice', iguales / comunes, `${comunes - iguales} de ${comunes} campos son distintos.`);
}

function compararHorario(a, b) {
  const D = ['lun', 'mar', 'mie', 'jue', 'vie', 'sab', 'dom'];
  const dias = (f) => { const i = D.indexOf(f.dia), j = f.hasta_dia ? D.indexOf(f.hasta_dia) : i, r = []; for (let k = i, n = 0; n < 7; k = (k + 1) % 7, n++) { r.push(D[k]); if (k === j) break; } return r; }; // «lun a sab» = 6 días
  const k = (d) => new Set((d?.franjas || []).flatMap((f) => dias(f).map((x) => `${x} ${f.desde}-${f.hasta}`)));
  const x = k(a), y = k(b);
  if (!x.size || !y.size) return res('no_concluyente', 0, 'Falta un horario.');
  const comunes = [...x].filter((f) => y.has(f)).length, total = new Set([...x, ...y]).size, sim = comunes / total;
  return sim >= 0.8 ? res('confirma', sim, `${comunes} de ${total} franjas coinciden.`) : sim <= 0.5 ? res('contradice', sim, `Solo ${comunes} de ${total} franjas coinciden.`) : res('no_concluyente', sim, 'Los horarios se parecen pero no coinciden.');
}

export function compararDatos(tipo, antiguos, nuevos) {
  if (tipo === 'horario') return compararHorario(antiguos, nuevos);
  if (CON_LINEAS.has(tipo)) return compararLineas(antiguos, nuevos);
  if (tipo === 'incidencia') return compararIncidencia(antiguos, nuevos);
  if (tipo === 'negocio.contacto') return compararContacto(antiguos, nuevos);
  return res('no_concluyente', 0, 'Este tipo de dato aún no se compara automáticamente.');
}
