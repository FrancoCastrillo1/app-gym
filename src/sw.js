/* Service worker: cachea la app para usarla sin conexión y recibe las notificaciones push. */
import { precacheAndRoute, cleanupOutdatedCaches, createHandlerBoundToURL } from 'workbox-precaching'
import { NavigationRoute, registerRoute } from 'workbox-routing'

self.skipWaiting()
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()))

cleanupOutdatedCaches()
precacheAndRoute(self.__WB_MANIFEST)

// Todas las rutas de la app (menos /api) devuelven index.html, también offline.
registerRoute(new NavigationRoute(createHandlerBoundToURL('/index.html'), { denylist: [/^\/api\//] }))

self.addEventListener('push', (event) => {
  let data = {}
  try {
    data = event.data ? event.data.json() : {}
  } catch {
    data = { title: 'Gym', body: event.data?.text() }
  }
  const options = {
    body: data.body || '',
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    data,
    tag: data.type || 'gym',
    renotify: true,
  }
  if (data.type === 'checkin') {
    options.actions = [
      { action: 'yes', title: 'Sí, fui 💪' },
      { action: 'no', title: 'No fui' },
    ]
    options.requireInteraction = true
  }
  event.waitUntil(self.registration.showNotification(data.title || 'Gym', options))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const data = event.notification.data || {}
  let url = data.url || '/'
  if (data.type === 'checkin' && (event.action === 'yes' || event.action === 'no')) {
    url = `/checkin?date=${data.date}&went=${event.action}`
  }
  event.waitUntil(
    (async () => {
      const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      for (const client of all) {
        if ('navigate' in client) {
          await client.navigate(url)
          return client.focus()
        }
      }
      return self.clients.openWindow(url)
    })(),
  )
})
