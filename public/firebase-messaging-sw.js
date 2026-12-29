importScripts('https://www.gstatic.com/firebasejs/13.5.1/firebase-app-compat.js')
importScripts('https://www.gstatic.com/firebasejs/13.5.1/firebase-messaging-compat.js')

self.addEventListener('install', () => {
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim())
})

const firebaseConfig = Object.fromEntries(new URL(self.location.href).searchParams.entries())
if (firebaseConfig.apiKey && firebaseConfig.projectId && firebaseConfig.appId && firebaseConfig.messagingSenderId) {
  firebase.initializeApp(firebaseConfig)
  const messaging = firebase.messaging()

  messaging.onBackgroundMessage((payload) => {
    const data = payload.data || {}
    const url = new URL(data.url || '/', self.location.origin)
    if (url.origin !== self.location.origin) return
    const iconUrl = new URL('./pingr-icon.png', self.registration.scope).toString()
    self.registration.showNotification(data.title || 'Pingr', {
      body: data.body || 'You have a new update.',
      icon: iconUrl,
      badge: iconUrl,
      tag: data.notificationId || undefined,
      data: { url: url.toString() },
    })
  })
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const rawUrl = event.notification.data?.url || '/'
  let targetUrl
  try {
    targetUrl = new URL(rawUrl, self.location.origin)
  } catch {
    targetUrl = new URL('/', self.location.origin)
  }
  if (targetUrl.origin !== self.location.origin) targetUrl = new URL('/', self.location.origin)
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    for (const client of windows) {
      if (new URL(client.url).origin !== self.location.origin) continue
      await client.navigate(targetUrl.toString())
      return client.focus()
    }
    return self.clients.openWindow(targetUrl.toString())
  })())
})
