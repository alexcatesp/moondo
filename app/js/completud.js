// Estado de compleción de una evidencia, para colorear el mapa y guiar los retos de completar lo que falta:
//   'cad'  (rojo)    el dato ya caducó: hay que volver a comprobarlo;
//   'pend' (naranja) vigente pero con menos confirmaciones independientes de las que pide su módulo: falta confianza;
//   'ok'   (verde)   vigente y con las confirmaciones suficientes: completo.
// Función pura: `t` es una tarjeta {registro, modulo, confirman, contradicen}.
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
