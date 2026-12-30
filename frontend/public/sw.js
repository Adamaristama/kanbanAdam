const CACHE_NAME = 'kanban-shell-v1';
const SHELL_ASSETS = ['/', '/manifest.webmanifest', '/icons/icon-192.svg', '/icons/icon-512.svg'];

function isAllowedPath(pathname) {
  if (!pathname || pathname.includes('%') || pathname.includes('//')) return false;
  if (SHELL_ASSETS.includes(pathname)) return true;
  return pathname.startsWith('/assets/') || pathname.startsWith('/icons/');
}

function isCacheableRequest(request, url) {
  if (request.method !== 'GET') return false;
  if (url.origin !== self.location.origin) return false;
  if (url.search !== '') return false;
  return isAllowedPath(url.pathname);
}

function isShellNavigation(request, url) {
  if (request.method !== 'GET') return false;
  if (request.mode !== 'navigate') return false;
  if (url.origin !== self.location.origin) return false;
  return url.pathname === '/' || url.pathname === '/index.html';
}

function isAllowedResponseUrl(responseUrl) {
  try {
    const parsed = new URL(responseUrl);
    if (parsed.origin !== self.location.origin) return false;
    if (parsed.search !== '') return false;
    return isAllowedPath(parsed.pathname);
  } catch {
    return false;
  }
}

function hasRestrictedCacheControl(response) {
  const headers = response && response.headers;
  if (!headers || typeof headers.get !== 'function') return false;
  const value = headers.get('Cache-Control') || '';
  const lower = String(value).toLowerCase();
  return lower.includes('no-store') || lower.includes('private');
}

function isCacheableResponse(response) {
  if (!response || !response.ok || response.type !== 'basic' || response.redirected) return false;
  if (response.url && !isAllowedResponseUrl(response.url)) return false;
  if (hasRestrictedCacheControl(response)) return false;
  return true;
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);

  if (isShellNavigation(request, url)) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE_NAME);
        try {
          return await fetch(request);
        } catch (err) {
          const fallback = (await cache.match('/')) || (await cache.match('/index.html'));
          if (fallback) return fallback;
          throw err;
        }
      })()
    );
    return;
  }

  if (!isCacheableRequest(request, url)) return;

  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      const cached = await cache.match(request);
      if (cached) return cached;
      const response = await fetch(request);
      if (!isCacheableResponse(response)) return response;
      await cache.put(request, response.clone());
      return response;
    })()
  );
});
