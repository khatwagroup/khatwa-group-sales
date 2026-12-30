// Service worker: يخلي الأبلكيشن يتثبت ويفتح بسرعة، ويستقبل التنبيهات. البيانات نفسها دايماً من Firebase.
const CACHE = "khatwa-sales-v24";
const SHELL = ["./", "index.html", "css/style.css", "js/app.js", "js/config.js", "img/logo.png", "img/icon-192.png"];
self.addEventListener("install", (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener("activate", (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin) return;
  e.respondWith(fetch(e.request).then((r) => { const c = r.clone(); caches.open(CACHE).then((x) => x.put(e.request, c)); return r; }).catch(() => caches.match(e.request)));
});
// التنبيهات (بتيجي من GitHub Actions عن طريق Firebase Cloud Messaging)
self.addEventListener("push", (e) => {
  let d = {}; try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data && e.data.text() }; }
  const p = d.data || d.notification || d;
  const title = p.title || "خطوة جروب - السيلز";
  e.waitUntil(self.registration.showNotification(title, {
    body: p.body || "", icon: "img/icon-192.png", badge: "img/icon-192.png", dir: "rtl", lang: "ar",
    tag: p.tag || "khatwa", renotify: true, data: { link: p.link || "./" },
  }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const link = new URL(e.notification.data?.link || "./", self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((ws) => {
    for (const w of ws) if (w.url.startsWith(self.registration.scope)) { w.navigate(link).catch(() => {}); return w.focus(); }
    return self.clients.openWindow(link);
  }));
});
