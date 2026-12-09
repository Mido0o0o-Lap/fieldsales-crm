/**
 * sw.js — Service Worker
 * يخزن ملفات الواجهة على الجهاز حتى يفتح التطبيق بسرعة وبدون إنترنت.
 * طلبات الـ API (Apps Script) لا تمر بالـ Cache أبداً.
 * عند نشر نسخة جديدة: غيّر CACHE_VERSION ليحمّل الجهاز الملفات الجديدة.
 */
const CACHE_VERSION = 'fs-crm-v1.2.0';

const APP_SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/app.css',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './js/app.js',
  './js/api.js',
  './js/config.js',
  './js/session.js',
  './js/ui.js',
  './js/pages/login.js',
  './js/pages/change-password.js',
  './js/pages/home.js',
  './js/pages/users.js',
  './js/pages/lookups.js',
  './js/pages/settings.js',
  './js/pages/logs.js',
  './js/pages/profile.js',
  './js/data.js',
  './js/map.js',
  './js/pages/customers.js',
  './js/pages/customer-details.js',
  './js/pages/customer-form.js',
  './js/pages/customers-map.js',
  './js/pages/nearby.js',
  './js/pages/change-requests.js',
  './js/visit-actions.js',
  './js/charts.js',
  './js/export.js',
  './js/store.js',
  './js/outbox.js',
  './js/tracker.js',
  './js/pages/tracking.js',
  './js/pages/live.js',
  './js/pages/route.js',
  './js/pages/dashboard.js',
  './js/pages/targets.js',
  './js/pages/sync.js',
  './js/pages/plan.js',
  './js/photo.js',
  './js/pages/visit.js',
  './js/pages/visits.js',
  './js/pages/followups.js',
  './vendor/leaflet/leaflet.js',
  './vendor/leaflet/leaflet.css',
  './vendor/markercluster/leaflet.markercluster.js',
  './vendor/markercluster/MarkerCluster.css',
  './vendor/markercluster/MarkerCluster.Default.css'
];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE_VERSION).then(cache => cache.addAll(APP_SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE_VERSION).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // الـ API والخرائط تمر مباشرة للشبكة

  // ملفات الواجهة: من الشبكة أولاً (لأخذ التحديثات)، ومن الـ Cache عند انقطاع الإنترنت
  event.respondWith(
    fetch(req)
      .then(res => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE_VERSION).then(cache => cache.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req).then(hit => hit || caches.match('./index.html')))
  );
});
