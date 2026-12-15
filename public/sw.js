const CACHE_NAME = 'lc-shell-v22';
const SHELL_ASSETS = [
  '/',
  '/index.html',
  '/staff.html',
  '/ops.html',
  '/manifest.webmanifest',
  '/app-icon.png',
  '/styles/tokens.css',
  '/app.css',
  '/styles/paper-ink.css',
  '/fx.js',
  '/app.js',
  '/staff.js',
  '/ops.js',
  '/lib/http-client.js',
  '/lib/core.js',
  '/lib/icons.js',
  '/lib/theme.js',
  '/lib/motion.js',
  '/lib/interactive-lab.js',
  '/lib/qr-svg.js',
  '/lib/deploy-hub.js',
  '/lib/share-unlock.js',
  '/views/today.js',
  '/views/courses.js',
  '/views/library.js',
  '/views/mastery.js',
  '/views/review.js',
  '/views/ai-config.js',
  '/views/ask.js',
  '/actions/lab-actions.js',
  '/actions/ai-actions.js',
  '/actions/study-flow-actions.js',
  '/staff/helpers.js',
  '/staff/panels.js',
  '/vendor/katex/katex.min.css',
  '/vendor/katex/katex.min.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(SHELL_ASSETS).catch(() => {}))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;

  // Network-first with strict asset-type fallback: never return HTML for JS/CSS modules
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.ok && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
        }
        return res;
      })
      .catch(async () => {
        const hit = await caches.match(req, { ignoreSearch: true });
        if (hit) return hit;
        if (req.mode === 'navigate') {
          const fallbackDoc = url.pathname.startsWith('/staff') ? '/staff.html'
            : url.pathname.startsWith('/ops') ? '/ops.html'
              : '/index.html';
          const docHit = await caches.match(fallbackDoc);
          if (docHit) return docHit;
        }
        return new Response('Offline resource unavailable', { status: 503, headers: { 'content-type': 'text/plain; charset=utf-8' } });
      }),
  );
});
