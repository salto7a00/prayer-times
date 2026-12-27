/* Service worker: shows push notifications, opens the app on click, and keeps
   the app pages available without internet (so offline listening works). */

const SHELL_CACHE = 'app-shell-v1'
// Static files cached first. Everything else goes to the network normally.
const CACHE_FIRST_PREFIXES = ['/_next/static/']
const CACHE_FIRST_EXT = /\.(png|jpg|jpeg|svg|ico|webmanifest|woff2?)$/

// Saves the main pages and the files they need, so the app opens without
// internet after the first visit.
async function precachePages() {
  const cache = await caches.open(SHELL_CACHE)
  for (const page of ['/', '/quran', '/azkar', '/duas']) {
    try {
      const res = await fetch(page, { cache: 'no-store' })
      if (!res.ok) continue
      const html = await res.clone().text()
      await cache.put(page, res)
      const paths = new Set()
      for (const m of html.matchAll(/(?:src|href)="(\/_next\/static\/[^"]+)"/g)) {
        paths.add(m[1].replace(/&amp;/g, '&'))
      }
      await Promise.all(
        [...paths].map(async (p) => {
          try {
            if (await cache.match(p)) return
            const r = await fetch(p)
            if (r.ok) await cache.put(p, r)
          } catch {
            // ignore single file errors
          }
        }),
      )
    } catch {
      // offline during install: the page is cached on the next online visit
    }
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    precachePages()
      .catch(() => {})
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim())
})

self.addEventListener('push', (event) => {
  let data = {}
  try {
    data = event.data ? event.data.json() : {}
  } catch {
    data = { title: 'تذكير', body: event.data ? event.data.text() : '' }
  }
  const title = data.title || 'مواعيد الصلاة'
  const tag = data.tag || 'prayer-reminder'
  const kind = data.kind || ''
  const options = {
    body: data.body || '',
    icon: '/icon-192.png',
    badge: '/badge-96.png',
    dir: 'rtl',
    lang: 'ar',
    tag,
    renotify: true,
    requireInteraction: true,
    timestamp: Date.now(),
    silent: false,
    vibrate: [400, 150, 400, 150, 400, 150, 800],
    data: { url: data.url || '/', tag, kind },
  }
  event.waitUntil(
    (async () => {
      let windows = []
      try {
        windows = await self.clients.matchAll({
          type: 'window',
          includeUncontrolled: true,
        })
      } catch {
        windows = []
      }
      if (windows.length > 0) {
        // The app is open (or still alive in the background): it shows the
        // big popup and plays the sound of this reminder type. Keep the
        // notification itself quiet so the two sounds do not overlap.
        options.silent = true
        const message = {
          type: 'push-alarm',
          title,
          body: data.body || '',
          url: data.url || '/',
          tag,
          kind,
        }
        for (const client of windows) {
          try {
            client.postMessage(message)
          } catch {
            // ignore a closing window
          }
        }
      }
      await self.registration.showNotification(title, options)
    })(),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const targetUrl = new URL(
    (event.notification.data && event.notification.data.url) || '/',
    self.location.origin,
  ).href
  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((clients) => {
        for (const client of clients) {
          if (client.url === targetUrl && 'focus' in client) return client.focus()
        }
        for (const client of clients) {
          if ('focus' in client) {
            if ('navigate' in client) client.navigate(targetUrl)
            return client.focus()
          }
        }
        return self.clients.openWindow(targetUrl)
      }),
  )
})

// Same-origin pages and static files: network first, saved copy as fallback.
// This makes the app (and the Quran page) open without internet after one
// online visit.
self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (url.origin !== self.location.origin) return
  if (url.pathname.startsWith('/api/')) return
  // The Quran page keeps its own text and audio caches.
  if (url.pathname.startsWith('/quran/') && url.pathname.endsWith('.json')) return

  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone()
            caches
              .open(SHELL_CACHE)
              .then((cache) => cache.put(req, copy))
              .catch(() => {})
          }
          return res
        })
        .catch(async () => {
          const cache = await caches.open(SHELL_CACHE)
          const hit =
            (await cache.match(req)) ||
            (await cache.match(url.pathname)) ||
            (await cache.match('/'))
          return hit || Response.error()
        }),
    )
    return
  }

  const cacheFirst =
    CACHE_FIRST_PREFIXES.some((p) => url.pathname.startsWith(p)) ||
    CACHE_FIRST_EXT.test(url.pathname)
  if (!cacheFirst) return

  event.respondWith(
    caches.open(SHELL_CACHE).then((cache) =>
      cache.match(req).then((hit) => {
        if (hit) return hit
        return fetch(req).then((res) => {
          if (res.ok) {
            const copy = res.clone()
            cache.put(req, copy).catch(() => {})
          }
          return res
        })
      }),
    ),
  )
})
