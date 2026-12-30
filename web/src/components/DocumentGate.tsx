import { useEffect, useState, useReducer, type ReactNode } from 'react'
import { supabase } from '@/lib/supabase'
import { Documents, DocumentContext, type DocumentRow } from '@/lib/documents'

function download(payload: unknown) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(
    new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }),
  )
  a.download = 'PocketLens-private-backup.json'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}
function legacy(user: string) {
  const keys: Record<string, string> = {
    plan: 'pl-plan-v1:' + user,
    review: 'pl-review-v1:' + user,
    wealth: 'pocketlens.wealth.v1.' + user,
    balance: 'pocketlens.balanceMode',
    reports: 'pocketlens.savedReports',
    retirement: 'pocketlens.retirementDraft',
  }
  return Object.entries(keys).flatMap(([name, key]) => {
    const raw = localStorage.getItem(key)
    return raw ? [{ name, key, raw }] : []
  })
}
const names = ['plan', 'review', 'wealth', 'reports', 'retirement', 'balance','churnPreferences']
export default function DocumentGate({ user, children }: { user: string; children: ReactNode }) {
  const [docs, setDocs] = useState<Documents>()
  const [failure, fail] = useState(false)
  const [old, setOld] = useState<ReturnType<typeof legacy>>([])
  const [blocked, setBlocked] = useState(false)
  const [ready, start] = useState(false)
  const [, refresh] = useReducer((n) => n + 1, 0)
  useEffect(() => {
    let live = true
    async function load() {
      const { data, error } = await supabase
        .from('user_documents')
        .select('name,payload,revision')
        .eq('user_id', user)
        .in('name', names)
      if (error || !data) throw Error()
      if (!live) return
      const cache = new Documents(
        data as DocumentRow[],
        async (name, payload, revision) => {
          const table = supabase.from('user_documents')
          const query = revision
            ? table
                .update({ payload, revision: revision + 1 })
                .eq('user_id', user)
                .eq('name', name)
                .eq('revision', revision)
            : table.insert({ user_id: user, name, payload })
          const result = await query.select('revision').single()
          if (result.error || result.data?.revision !== revision + 1) throw Error()
        },
        () => {
          if (live) refresh()
        },
      )
      setDocs(cache)
      try {
        const found = legacy(user)
        setOld(found)
        start(!found.length)
      } catch {
        setBlocked(true)
      }
    }
    void load().catch(() => {
      if (live) fail(true)
    })
    return () => {
      live = false
    }
  }, [user])
  useEffect(() => {
    function prevent(e: BeforeUnloadEvent) {
      if (docs?.dirty) {
        e.preventDefault()
        e.returnValue = true
      }
    }
    window.addEventListener('beforeunload', prevent)
    return () => window.removeEventListener('beforeunload', prevent)
  }, [docs])
  if (failure)
    return (
      <div role="alert" className="p-8">
        Could not load your saved data. Editing is paused to protect your plan.{' '}
        <button onClick={() => location.reload()}>Retry</button> ·{' '}
        <button onClick={() => void supabase.auth.signOut()}>Sign out</button>
      </div>
    )
  if (!docs)
    return (
      <p role="status" className="p-8">
        Loading your saved plans and preferences…
      </p>
    )
  if (docs.failed)
    return (
      <div role="alert" className="p-8">
        Changes have not been saved. Check your connection. If another device edited this data,
        export your changes before reloading.{' '}
        <button onClick={() => download(docs.exportPending())}>Export unsaved changes</button> ·{' '}
        <button onClick={() => void docs.retry()}>Retry save</button> ·{' '}
        <button onClick={() => location.reload()}>Reload</button>
      </div>
    )
  if (!ready)
    return (
      <div className="mx-auto max-w-xl space-y-4 p-8">
        <h1 className="text-xl font-bold">Review earlier browser records</h1>
        {blocked && (
          <p>Browser records are inaccessible. Check browser storage before continuing.</p>
        )}
        <p>
          Import only your own data. Display preferences, reports and retirement drafts from older
          versions may belong to another person on this device. Existing cloud records are
          protected. Original browser records are retained until you remove them.
        </p>
        {old.map(({ name, key, raw }) => {
          let valid = false
          try {
            const v = name === 'balance' ? raw : JSON.parse(raw)
            valid =
              name === 'reports'
                ? Array.isArray(v)
                : !!v && typeof v === 'object' && !Array.isArray(v)
            if (name === 'balance') valid = v === 'bank' || v === 'include-pending'
            if (name === 'plan')
              valid =
                valid &&
                Array.isArray(v.series) &&
                !!v.months &&
                !!v.exceptions &&
                Array.isArray(v.goals)
            if (name === 'wealth')
              valid = valid && !!v.cards && !!v.trades && Array.isArray(v.assets)
          } catch {
            valid = false
          }
          return (
            <div key={key} className="flex flex-wrap gap-3 border-b py-2">
              <b>{name}</b>
              {!valid ? (
                'Unreadable'
              ) : docs.getItem(name) ? (
                'Cloud copy exists'
              ) : (
                <button
                  disabled={docs.dirty}
                  onClick={() => docs.setItem(name, name === 'balance' ? JSON.stringify(raw) : raw)}
                >
                  Import to my account
                </button>
              )}
              <button onClick={() => download({ [name]: raw })}>Export original</button>
              <button
                disabled={docs.dirty}
                onClick={() => {
                  if (
                    confirm(
                      'Remove this old browser copy? Save a backup first. Cloud data will be kept.',
                    ) &&
                    localStorage.getItem(key) === raw
                  ) {
                    localStorage.removeItem(key)
                    setOld(old.filter((o) => o.key !== key))
                  }
                }}
              >
                Remove browser copy
              </button>
            </div>
          )
        })}
        <button
          className="rounded bg-violet-700 px-4 py-2 text-white"
          disabled={docs.dirty}
          onClick={() => start(true)}
        >
          {docs.dirty ? 'Saving…' : 'Continue with cloud data'}
        </button>
      </div>
    )
  return (
    <DocumentContext.Provider value={docs}>
      {docs.dirty && (
        <div
          role="status"
          className="fixed bottom-4 right-4 z-[100] rounded bg-violet-800 p-2 text-white"
        >
          Saving to PocketLens…
        </div>
      )}
      {children}
    </DocumentContext.Provider>
  )
}
