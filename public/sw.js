// Keeps this site's own files so it opens offline. It never stores accounts or codes.
const CACHE = "tick-shell-v2";
const SHELL = [
  "/", "/how-it-works/", "/privacy/", "/terms/", "/disclaimer/", "/about/", "/404.html",
  "/css/style.css",
  "/js/app.js", "/js/site.js", "/js/config.js", "/js/base32.js", "/js/totp.js", "/js/otpauth.js", "/js/vault.js", "/js/scanner.js",
  "/vendor/jsQR.js",
  "/fonts/bricolage-grotesque-latin-wdth.woff2", "/fonts/martian-mono-latin-wght.woff2",
  "/manifest.webmanifest", "/robots.txt", "/icons/icon.svg", "/icons/icon-180.png", "/icons/icon-192.png", "/icons/icon-512.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== self.location.origin) return;
  event.respondWith(networkFirst(req));
});

async function networkFirst(req) {
  const cache = await caches.open(CACHE);
  try {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 4000);
    const res = await fetch(req, { signal: ctl.signal });
    clearTimeout(timer);
    if (res.ok) cache.put(req, res.clone());
    return res;
  } catch {
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
    if (req.mode === "navigate") {
      const home = await cache.match("/");
      if (home) return home;
    }
    return new Response("Offline", { status: 503, headers: { "Content-Type": "text/plain" } });
  }
}
