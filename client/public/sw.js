// Trapple service worker: makes the site installable as an app, shows push
// notifications, and opens the right screen when one is tapped.
//
// It deliberately caches nothing: Amplify serves every deploy fresh, and
// travel data must never be shown stale. With no connection at all it shows a
// small built-in offline page.
const OFFLINE_PAGE = `<!doctype html><html lang="en"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0"><meta name="theme-color" content="#0F1A22">
<title>Trapple · offline</title><style>
body{margin:0;min-height:100vh;display:grid;place-items:center;background:#F3F4F1;color:#0F1A22;
font-family:"IBM Plex Sans",system-ui,-apple-system,"Segoe UI",sans-serif;text-align:center;padding:24px}
.mark{width:64px;height:64px;border-radius:14px;background:#F2A93B;display:inline-grid;place-items:center;font-weight:700;font-size:28px}
h1{font-size:20px;margin:16px 0 6px}p{margin:0 0 18px;color:#4A5560;font-size:14px}
a{display:inline-block;background:#F2A93B;color:#0F1A22;border-radius:8px;padding:10px 18px;font-weight:600;font-size:14px;text-decoration:none}
</style></head><body><main><span class="mark">T</span><h1>You're offline</h1>
<p>Trapple needs a connection. Check your signal or Wi-Fi and try again.</p><a href="/">Try again</a></main></body></html>`;

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

// Page loads go to the network; only when that fails is the offline page shown.
self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET" || req.mode !== "navigate") return;
  event.respondWith(fetch(req).catch(() =>
    new Response(OFFLINE_PAGE, { status: 503, headers: { "Content-Type": "text/html; charset=utf-8" } })));
});

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: "Trapple", body: event.data ? event.data.text() : "" };
  }
  const title = data.title || "Trapple";
  const url = typeof data.url === "string" && data.url.startsWith("/") ? data.url : "/";
  event.waitUntil((async () => {
    await self.registration.showNotification(title, {
      body: data.body || "",
      icon: "/icons/icon-192.png",
      badge: "/icons/badge-96.png",
      tag: data.id || undefined,
      renotify: Boolean(data.id),
      vibrate: [200, 100, 200],
      data: { url },
    });
    // Tell open Trapple windows so the bell updates straight away.
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const w of windows) w.postMessage({ type: "trapple-notification" });
  })());
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || "/";
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const w of windows) {
      if (new URL(w.url).origin === self.location.origin) {
        await w.focus();
        if ("navigate" in w) return w.navigate(url);
        return;
      }
    }
    return self.clients.openWindow(url);
  })());
});

// The push service replaced this device's subscription (rare): drop the old one;
// the app registers the new one the next time it opens.
self.addEventListener("pushsubscriptionchange", () => {});
