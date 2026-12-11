/* The Orbital service worker (web and installed PWA only; Electron and the
 * Android app never register it, see services/pwa.ts).
 *
 * Built by the orbitalServiceWorker() plugin in vite.config.ts, which fills
 * in the version and the precache list and writes it as /sw.js. nginx must
 * serve /sw.js with no-cache, or updates never reach clients.
 *
 * - App shell: index.html and the entry chunks are precached per build, so
 *   the app opens without a network and hydrates from the IndexedDB offline
 *   cache. Navigations are network-first with a short timeout.
 * - Hashed build files under /assets/ are cache-first. Everything else (the
 *   API, sockets, media, unhashed public files) is left to the network.
 * - Web Push: shows the text message notifications the backend sends
 *   (service/push/webpush.go) and opens the channel on a tap.
 */

const VERSION = __SW_VERSION__
const PRECACHE = __PRECACHE__
const DEV = VERSION === "dev"
const CACHE_PREFIX = "orbital-shell-"
const CACHE = CACHE_PREFIX + VERSION
const SHELL_URL = "/index.html"
// After this long without an answer, a navigation falls back to the cached
// shell (the server may hang rather than fail on bad mobile data).
const NAV_TIMEOUT_MS = 4000
// Vite's output file names: name-<hash>.ext.
const HASHED_ASSET = /^\/assets\/[^/]+-[A-Za-z0-9_-]{8,}\.(?:js|css|woff2?)$/
// Paths the worker never answers, navigations included (OAuth callbacks
// land on /api/...).
const BYPASS = /^\/(?:api|ws|_gallery)(?:\/|$)/

self.addEventListener("install", (event) => {
  if (DEV) return
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(PRECACHE.map((url) => new Request(url, { cache: "reload" })))),
  )
})

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys()
      await Promise.all(
        names
          .filter((name) => name.startsWith(CACHE_PREFIX) && name !== CACHE)
          .map((name) => caches.delete(name)),
      )
      await self.clients.claim()
    })(),
  )
})

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") self.skipWaiting()
})

self.addEventListener("fetch", (event) => {
  const req = event.request
  if (DEV || req.method !== "GET") return
  const url = new URL(req.url)
  if (url.origin !== self.location.origin || BYPASS.test(url.pathname)) return
  if (req.mode === "navigate") {
    event.respondWith(navigate(event))
  } else if (HASHED_ASSET.test(url.pathname)) {
    event.respondWith(cacheFirst(req))
  }
})

async function navigate(event) {
  const network = fetch(event.request).then(async (res) => {
    const type = res.headers.get("content-type") || ""
    if (res.ok && type.includes("text/html")) {
      const cache = await caches.open(CACHE)
      await cache.put(SHELL_URL, res.clone())
    }
    return res
  })
  // Keep the worker alive until the cache is refreshed, even if the
  // cached shell answered first.
  event.waitUntil(network.catch(() => undefined))
  let timer
  const timeout = new Promise((resolve) => {
    timer = setTimeout(resolve, NAV_TIMEOUT_MS)
  })
  try {
    const res = await Promise.race([network, timeout])
    if (res) return res
  } catch {
    // Offline: fall through to the cached shell.
  } finally {
    clearTimeout(timer)
  }
  const cached = await caches.match(SHELL_URL)
  return cached || network
}

async function cacheFirst(req) {
  const cached = await caches.match(req)
  if (cached) return cached
  const res = await fetch(req)
  if (res.ok) {
    const cache = await caches.open(CACHE)
    await cache.put(req, res.clone())
  }
  return res
}

// --- Web Push -------------------------------------------------------------

self.addEventListener("push", (event) => {
  let payload
  try {
    payload = event.data ? event.data.json() : {}
  } catch {
    payload = { body: event.data ? event.data.text() : "" }
  }
  const data = payload.data || {}
  const icon = payload.icon
    ? new URL(payload.icon, self.location.origin).href
    : "/icons/icon-192.png"
  // Every push must show a notification: browsers revoke subscriptions
  // that receive silent ones.
  event.waitUntil(
    self.registration.showNotification(payload.title || "The Orbital", {
      body: payload.body || "",
      tag: payload.tag || undefined,
      // A mention alerts again even when it replaces an earlier one.
      renotify: Boolean(payload.tag) && data.type === "text_mention",
      icon,
      // A presigned thumbnail of a sent image (Chrome/Edge draw it; Safari
      // and Firefox ignore it). It expires after a few minutes.
      image: payload.image || undefined,
      badge: "/icons/badge-96.png",
      data,
      timestamp: Date.now(),
    }),
  )
})

self.addEventListener("notificationclick", (event) => {
  event.notification.close()
  const data = event.notification.data || {}
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true })
      const client = windows.find((c) => new URL(c.url).origin === self.location.origin)
      if (client) {
        try {
          await client.focus()
        } catch {
          // Focus may be refused; the message still opens the channel.
        }
        client.postMessage({
          type: "push-open",
          room_id: data.room_id || null,
          message_id: data.message_id || null,
        })
        return
      }
      const url = new URL("/", self.location.origin)
      if (data.room_id) {
        url.searchParams.set("open_room", data.room_id)
        if (data.message_id) url.searchParams.set("open_message", data.message_id)
      }
      await self.clients.openWindow(url.href)
    })(),
  )
})
