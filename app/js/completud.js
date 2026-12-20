// Estado de compleción de una evidencia, para colorear el mapa y guiar los retos de completar lo que falta:
//   'cad'  (rojo)    el dato ya caducó: hay que volver a comprobarlo;
//   'pend' (naranja) vigente pero con menos confirmaciones independientes de las que pide su módulo: falta confianza;
//   'ok'   (verde)   vigente y con las confirmaciones suficientes: completo.
// Función pura: `t` es una tarjeta {registro, modulo, confirman, contradicen}.
import { TAREAS } from './trabajos.js';

/**
 * Ficha de un sitio: para cada dato que se puede tener de él (carta, horario, contacto…), su semáforo.
 *   'ok' verde (vigente y con las confirmaciones que pide su módulo) · 'pend' naranja («1 de 2») · 'cad' rojo (caducado) · 'falta' (sin datos).
 * `tarjetas` son las tarjetas de las evidencias del sitio. Si hay varias del mismo dato manda la más reciente.
 */
export function fichaLugar(tareas, tarjetas, ahora = Date.now()) {
  return (tareas || []).filter((t) => TAREAS[t]).map((tarea) => {
    const cubren = (tarjetas || []).filter((t) => t.registro && TAREAS[tarea].cubre(t.registro))
      .sort((a, b) => (Date.parse(b.registro.fecha_observacion) || 0) - (Date.parse(a.registro.fecha_observacion) || 0));
    const t = cubren[0];
    if (!t) return { tarea, estado: 'falta', confirman: 0, minimo: 0, fecha: null };
    return { tarea, estado: estadoCompletud(t, ahora), confirman: t.confirman ?? 0, minimo: t.modulo?.verificacion?.corroboraciones_minimas ?? 2, fecha: t.registro.fecha_observacion };
  });
}

export function estadoCompletud(t, ahora = Date.now()) {
  const r = t?.registro;
  if (!r) return 'pend';
  let limite = r.valido_hasta ? Date.parse(r.valido_hasta) : NaN;
  if (!Number.isFinite(limite) && t.modulo?.caducidad_dias) limite = Date.parse(r.fecha_observacion) + t.modulo.caducidad_dias * 86400000;
  if (Number.isFinite(limite) && ahora > limite) return 'cad';
  if ((t.contradicen ?? 0) > (t.confirman ?? 0)) return 'pend';
  const minimo = t.modulo?.verificacion?.corroboraciones_minimas ?? 2;
  return (t.confirman ?? 0) >= minimo ? 'ok' : 'pend';
}
