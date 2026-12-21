// Service worker mínimo: guarda el cascarón de la app y los recursos propios para uso sin conexión.
// No intercepta peticiones a relays ni a servidores de imágenes (otros orígenes).
const VERSION = 'moondo-mvp-86';
const CASCARON = ['./', './index.html', './css/estilo.css', './js/app.js', './js/nucleo.js', './js/esquema.js', './js/nostr.js', './js/imagen.js', './js/formulario.js', './js/red.js', './js/privado.js', './js/anonimato.js', './js/oculto.js', './js/mapa.js', './js/trabajos.js', './js/completud.js', './js/comparar.js', './js/retos.js', './js/cache.js', './js/categorias.js', './js/lugar.js', './js/geohash.js', './js/envio.js', './js/camara.js', './js/escena.js', './js/mascota.js', './js/extraer.js', './js/idiomas.js', './js/documento.js', './vendor/noble.js', './data/indice.json', './manifest.webmanifest', './icono.svg', './icono-180.png'];

self.addEventListener('install', (e) => { e.waitUntil(caches.open(VERSION).then((c) => c.addAll(CASCARON)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  // La red de nodos no se cachea: cambia a cada segundo. Tampoco /puntos ni /uso (llevan en la URL las celdas de tu posición:
  // guardarlas dejaría un rastro de dónde estuviste) ni las teselas (crecerían sin límite; ya las guarda la caché HTTP).
  if (/^\/(nodo|blossom|relay|ollama|puntos|uso|tiles|mcp)(\/|$)/.test(u.pathname)) return;
  e.respondWith(
    fetch(e.request).then((r) => {
      if (r.ok && r.status === 200) { const copia = r.clone(); caches.open(VERSION).then((c) => c.put(e.request, copia)); }
      return r;
    }).catch(() => caches.match(e.request)),
  );
});

// Aviso local de un «trabajito» cercano (lo muestra la propia app con showNotification; no hay servidor de push): al tocarlo se abre la app.
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((cs) => (cs.length ? cs[0].focus() : self.clients.openWindow('./'))));
});
