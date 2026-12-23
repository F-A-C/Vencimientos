'use strict';

// Permite instalar la app, usarla sin conexión y mostrar los avisos.
// Siempre se pide primero la versión del servidor; la copia guardada se usa solo si no responde.

const PREFIJO = 'vencimientos-app-';
const CACHE = `${PREFIJO}5`;
const COMPARTIDO = 'vencimientos-compartido'; // archivo recibido con Compartir, hasta que la app lo lee
const ARCHIVOS = [
  './', 'styles.css', 'app.js', 'firebase-config.js', 'sync.js', 'factura.js', 'gcalendar.js', 'manifest.json',
  'iconos/icono-192.png', 'iconos/icono-512.png', 'iconos/icono-apple.png',
];

self.addEventListener('install', (ev) => {
  ev.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(ARCHIVOS.map((a) => new Request(a, { cache: 'no-cache' })));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (ev) => {
  ev.waitUntil((async () => {
    // Otras páginas del mismo dominio pueden tener sus cachés: solo se borran los de esta app.
    const viejos = (await caches.keys()).filter((c) => c.startsWith(PREFIJO) && c !== CACHE);
    await Promise.all(viejos.map((c) => caches.delete(c)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (ev) => {
  const pedido = ev.request;
  if (pedido.method === 'POST' && pedido.url === `${self.registration.scope}compartir`) {
    ev.respondWith(recibirCompartido(pedido));
    return;
  }
  if (pedido.method !== 'GET' || !pedido.url.startsWith(self.registration.scope)) return;
  if (pedido.url.endsWith('app.js?version')) return; // consulta de versión: va directo al servidor y no se guarda
  ev.respondWith(responder(ev));
});

// El archivo compartido desde otra app no sale del dispositivo: se deja a mano y se abre la app para leerlo.
async function recibirCompartido(pedido) {
  try {
    const archivo = (await pedido.formData()).getAll('archivos').find((a) => a.size);
    const cache = await caches.open(COMPARTIDO);
    await cache.put('archivo', new Response(archivo, {
      headers: { 'content-type': archivo.type || 'application/octet-stream', 'x-nombre': encodeURIComponent(archivo.name) },
    }));
  } catch (error) {
    console.error('No se pudo recibir el archivo', error);
  }
  return Response.redirect(`${self.registration.scope}?compartido`, 303);
}

async function responder(ev) {
  const cache = await caches.open(CACHE);
  try {
    const respuesta = await fetch(ev.request, { cache: 'no-cache' });
    if (respuesta.ok) ev.waitUntil(cache.put(ev.request, respuesta.clone()));
    return respuesta;
  } catch (error) {
    const guardada = await cache.match(ev.request, { ignoreSearch: true })
      || (ev.request.mode === 'navigate' && await cache.match('./'));
    if (guardada) return guardada;
    throw error;
  }
}

self.addEventListener('notificationclick', (ev) => {
  ev.notification.close();
  ev.waitUntil((async () => {
    const ventanas = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const abierta = ventanas.find((v) => v.url.startsWith(self.registration.scope));
    return abierta ? abierta.focus() : self.clients.openWindow(self.registration.scope);
  })());
});
