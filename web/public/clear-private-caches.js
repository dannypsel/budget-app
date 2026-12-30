// Retire only the named API caches used by previous PocketLens service workers.
self.addEventListener('activate', (event) => {
  event.waitUntil(Promise.all(
    ['supabase-rest', 'supabase-auth', 'backend-api'].map((name) => caches.delete(name)),
  ))
})
