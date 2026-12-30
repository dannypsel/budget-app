import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { subPreview } from '@/data/subPreview'

const publicKey = import.meta.env.VITE_VAPID_PUBLIC_KEY
const canNotify = () => typeof Notification !== 'undefined'

export function previewPush() {
  if (
    subPreview &&
    sessionStorage.getItem('pl-test-bonus-alerts') &&
    canNotify() &&
    Notification.permission === 'granted'
  ) {
    try {
      new Notification('PocketLens', {
        body: 'Preview · Check your signup bonus.',
        tag: 'pl-test-bonus',
      })
    } catch {
      toast.info('Device notifications are unavailable in this browser.')
    }
  }
}

export function BonusPush() {
  const [enabled, setEnabled] = useState(false)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (subPreview) setEnabled(!!sessionStorage.getItem('pl-test-bonus-alerts'))
    else if (publicKey && navigator.serviceWorker && 'PushManager' in window) {
      void navigator.serviceWorker.ready
        .then(async (registration) => {
          const sub = await registration.pushManager.getSubscription()
          if (!sub) return
          const { supabase } = await import('@/lib/supabase')
          const { data } = await supabase
            .from('bonus_push_subscriptions')
            .select('endpoint')
            .eq('endpoint', sub.endpoint)
          setEnabled(!!data?.length)
        })
        .catch(() => {})
    }
  }, [])
  if (!subPreview && !publicKey) return null
  async function toggle() {
    setBusy(true)
    try {
      if (!enabled && (!canNotify() || (await Notification.requestPermission()) !== 'granted')) {
        toast.info('Allow notifications in your browser to receive alerts.')
        return
      }
      if (subPreview) {
        if (enabled) sessionStorage.removeItem('pl-test-bonus-alerts')
        else sessionStorage.setItem('pl-test-bonus-alerts', '1')
      } else {
        if (!navigator.serviceWorker || !('PushManager' in window)) throw Error()
        const { supabase } = await import('@/lib/supabase')
        const registration = await navigator.serviceWorker.ready
        const sub = await registration.pushManager.getSubscription()
        if (enabled) {
          if (sub) {
            const { error } = await supabase
              .from('bonus_push_subscriptions')
              .delete()
              .eq('endpoint', sub.endpoint)
            if (error) throw error
            await sub.unsubscribe()
          }
        } else {
          const subscription =
            sub ||
            (await registration.pushManager.subscribe({
              userVisibleOnly: true,
              applicationServerKey: publicKey,
            }))
          const { endpoint, keys } = subscription.toJSON()
          const { error } = await supabase
            .from('bonus_push_subscriptions')
            .upsert({ endpoint, keys }, { onConflict: 'user_id,endpoint' })
          if (error) throw error
        }
      }
      setEnabled(!enabled)
    } catch {
      toast.error('Could not change device alerts. In-app alerts are still available.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <button
      type="button"
      className="sub-action"
      aria-pressed={enabled}
      disabled={busy}
      onClick={toggle}
    >
      {enabled ? 'Disable' : 'Enable'} {subPreview ? 'test notifications' : 'refund push alerts'}
    </button>
  )
}
