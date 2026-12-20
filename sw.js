'use strict';

// Cache exclusivo desta instalação e versão.
const PREFIX = 'controle-financeiro:' + self.registration.scope + ':';
const CACHE = PREFIX + 'v27';
const OFFLINE = new URL('offline.html', self.registration.scope).href;
const STATIC = new Set([
  "js/vendor/supabase.js",
  "js/dialogos.js?v=1",
  "js/config.js?v=11",
  "js/dados.js?v=13",
  "js/calculos.js?v=15",
  "js/graficos.js?v=30",
  "js/credito.js?v=20",
  "js/investimentos.js?v=16",
  "js/pagamentos.js?v=16",
  "js/mfa.js?v=13",
  "js/saldos.js?v=5",
  "js/assinaturas.js?v=4",
  "js/app.js?v=51",
  "js/audio-ui.js?v=5",
  "js/pwa.js?v=2",
  "js/startup.js?v=3",
  "css/style.css?v=60",
  "manifest.webmanifest",
  "icons/icon-192.png",
  "icons/icon-512.png",
  "icons/icon-maskable.png",
  "offline.html"
].map(path => new URL(path, self.registration.scope).href));

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // Somente a página pública de indisponibilidade é obrigatória.
    const response = await fetch(OFFLINE, {cache: 'reload', credentials: 'omit', redirect: 'error'});
    if (!response.ok || response.type !== 'basic') throw new Error('Offline indisponível');
    await cache.put(OFFLINE, response);
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith(PREFIX) && key !== CACHE) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('message', event => {
  if (event.data?.type === 'PWA_SKIP_WAITING' && event.source?.url?.startsWith(self.registration.scope)) {
    event.waitUntil(self.skipWaiting());
  }
});

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  // Nunca interceptar APIs, autenticação, gravações ou outros sites.
  if (request.method !== 'GET' || url.origin !== self.location.origin ||
      !url.href.startsWith(self.registration.scope) || request.headers.has('Authorization')) return;

  if (request.mode === 'navigate') {
    // Não armazenar HTML de navegação nem URLs de recuperação.
    event.respondWith(fetch(request, {cache: 'no-store'}).catch(async () => {
      const cache = await caches.open(CACHE);
      return (await cache.match(OFFLINE)) || Response.error();
    }));
    return;
  }

  if (!STATIC.has(url.href) || request.headers.has('Range')) return;
  event.respondWith((async () => {
    try {
      const response = await fetch(request, {cache: 'no-cache', credentials: 'omit'});
      if (response.ok && response.type === 'basic' && !response.redirected &&
          response.url === url.href && !/no-store|private/i.test(response.headers.get('Cache-Control') || '')) {
        try { await (await caches.open(CACHE)).put(url.href, response.clone()); } catch (_) {}
      }
      return response;
    } catch (_) {
      return (await (await caches.open(CACHE)).match(url.href)) || Response.error();
    }
  })());
});
