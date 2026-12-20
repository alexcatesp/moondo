// Idiomas del OCR según DÓNDE estás (la posición se usa solo en el móvil, nunca se envía). Cada modelo de Tesseract pesa 0,6–2,2 MB:
// se carga únicamente el de tu zona. Español e inglés van siempre (turismo, carteles bilingües). Las cajas son aproximadas a propósito.
const ZONAS = [
  { id: 'cat', caja: { sur: 38.6, norte: 42.95, oeste: -0.9, este: 4.4 } },      // Cataluña, Comunidad Valenciana, Baleares y Andorra
  { id: 'glg', caja: { sur: 41.8, norte: 43.8, oeste: -9.4, este: -6.7 } },      // Galicia
  { id: 'eus', caja: { sur: 42.4, norte: 43.5, oeste: -3.5, este: -1.7 } },      // País Vasco y norte de Navarra
  { id: 'por', caja: { sur: 36.9, norte: 42.2, oeste: -9.6, este: -6.2 } },      // Portugal
  { id: 'fra', caja: { sur: 43.4, norte: 51.2, oeste: -5.0, este: 8.3 } },       // Francia (el sur pirenaico queda fuera a propósito: la frontera es irregular y ahí pesa más el español)
];
const dentro = (c, lat, lon) => lat >= c.sur && lat <= c.norte && lon >= c.oeste && lon <= c.este;

/** Códigos de idioma de Tesseract para unas coordenadas: siempre `spa` y `eng` (en ese orden) y, si procede, los de la zona. */
export function idiomasDeZona(lat, lon) {
  const base = ['spa', 'eng'];
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return base;
  return [...base, ...ZONAS.filter((z) => dentro(z.caja, lat, lon)).map((z) => z.id)];
}
