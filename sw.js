'use strict';

// Solo se usa para mostrar los avisos (en Android es obligatorio) y abrir la app al tocarlos.
// No guarda archivos en caché.

self.addEventListener('notificationclick', (ev) => {
  ev.notification.close();
  ev.waitUntil((async () => {
    const ventanas = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const abierta = ventanas.find((v) => v.url.startsWith(self.registration.scope));
    return abierta ? abierta.focus() : self.clients.openWindow(self.registration.scope);
  })());
});
