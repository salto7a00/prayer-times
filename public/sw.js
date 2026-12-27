/* Service worker: shows push notifications and opens the app on click. */

self.addEventListener('install', () => {
  self.skipWaiting()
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
  const options = {
    body: data.body || '',
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    dir: 'rtl',
    lang: 'ar',
    tag,
    renotify: true,
    requireInteraction: true,
    timestamp: Date.now(),
    silent: false,
    vibrate: [400, 150, 400, 150, 400, 150, 800],
    data: { url: data.url || '/', tag },
  }
  event.waitUntil(self.registration.showNotification(title, options))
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
