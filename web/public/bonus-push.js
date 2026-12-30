// Keep the payload generic on shared devices and lock screens.
self.addEventListener('push', (event) => {
  if (event.data?.text() !== 'bonus_refund') return
  event.waitUntil(self.registration.showNotification('PocketLens', {
    body: 'Open PocketLens to review a signup bonus alert.',
    icon: '/icons/icon-192.png',
    data: { type: 'bonus_refund' },
  }))
})
self.addEventListener('notificationclick', (event) => {
  if (event.notification.data?.type !== 'bonus_refund') return
  event.notification.close()
  event.waitUntil(self.clients.openWindow('/churning'))
})
