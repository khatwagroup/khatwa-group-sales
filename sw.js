// Service worker بسيط: يخلي الأبلكيشن يتثبت ويفتح بسرعة. البيانات نفسها دايماً من Firebase.
const CACHE = "khatwa-sales-v11";
const SHELL = ["./", "index.html", "css/style.css", "js/app.js", "js/config.js", "img/logo.png", "img/icon-192.png"];
self.addEventListener("install", (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener("activate", (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin) return;
  // نجيب أحدث نسخة من النت الأول، ولو مفيش نت نستخدم المتخزن
  e.respondWith(fetch(e.request).then((r) => { const c = r.clone(); caches.open(CACHE).then((x) => x.put(e.request, c)); return r; }).catch(() => caches.match(e.request)));
});
