// Minimaler Service Worker — wird nur benötigt, damit Chrome/Android
// die Seite als installierbare PWA erkennt (Voraussetzung für "Zum
// Startbildschirm hinzufügen" / beforeinstallprompt).
// WICHTIG: Bei jeder Änderung an index.html diese Version erhöhen,
// damit alte Caches beim nächsten Besuch gelöscht werden.
const CACHE_NAME = 'groupio-shell-v2';

self.addEventListener('install', (event) => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Netzwerk-zuerst-Strategie NUR für Anfragen der eigenen Domain.
// Externe Anfragen (slimtrade.app/track.php, Firebase, Google Fonts, Tailwind-CDN,
// WhatsApp-Proxy ...) werden bewusst NICHT abgefangen, damit Tracker und APIs
// immer direkt und frisch vom Server geladen werden und nie aus dem Cache kommen.
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    fetch(req)
      .then((response) => {
        // Nur erfolgreiche Antworten cachen (kein 404.html für /group/join/... usw.)
        if (response && response.status === 200 && response.type === 'basic') {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
        }
        return response;
      })
      .catch(() =>
        caches.match(req).then((cached) =>
          cached || (req.mode === 'navigate' ? caches.match('/') : undefined) || Response.error()
        )
      )
  );
});

// ================== LOKALE BENACHRICHTIGUNGEN (ohne Push-Server) ==================
// Die Seite selbst ruft registration.showNotification(...) auf, sobald sie im
// Hintergrund/Vordergrund läuft (Tab offen oder kürzlich geöffnete PWA) und eine
// neue Admin-Mitteilung oder eine Gruppen-Freischaltung erkennt. Ein echter
// Push, der auch bei vollständig geschlossener App ankommt, würde zusätzlich
// einen Server (z. B. Firebase Cloud Functions) benötigen.

// Klick auf die Benachrichtigung: App-Fenster fokussieren oder öffnen.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) return client.focus();
      }
      if (self.clients.openWindow) return self.clients.openWindow('/');
    })
  );
});
