// AI OFFICE 서비스 워커 — 푸시 알림(FCM) 표시 + 오프라인 화면 캐시
const CACHE = "ai-office-v2";
const SHELL = ["./", "index.html", "style.css", "app.js", "config.js", "manifest.webmanifest", "icon.svg"];

self.addEventListener("install", (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener("activate", (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  e.respondWith(fetch(e.request).then((r) => { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); return r; }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});

// FCM 데이터 메시지: { data: { title, body, priority, tag, url, type } }
self.addEventListener("push", (e) => {
  let j = {};
  try { j = e.data ? e.data.json() : {}; } catch { j = { data: { title: "AI OFFICE", body: e.data?.text() || "" } }; }
  const d = j.data || j;
  const priority = Number(d.priority || 3);
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const visible = wins.find((w) => w.visibilityState === "visible");
    // 앱을 보고 있을 때 보통·낮은 알림은 화면 안에서만 표시
    if (visible && priority >= 3) { visible.postMessage({ type: "push", title: d.title }); return; }
    await self.registration.showNotification(d.title || "AI OFFICE", {
      body: d.body || "",
      tag: d.tag || d.alertId,          // 같은 tag 는 기기에서 하나로 합쳐짐 (중복 방지)
      renotify: priority <= 2,
      requireInteraction: priority <= 1,
      icon: "icon.svg",
      badge: "icon.svg",
      data: { url: d.url || "./" },
    });
  })());
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = e.notification.data?.url || "./";
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const w of wins) { if ("focus" in w) { await w.focus(); if (url.includes("#")) w.navigate?.(url); return; } }
    await self.clients.openWindow(url);
  })());
});
