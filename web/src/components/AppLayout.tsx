import {PageBanner} from '@/appearance/Appearance'
import { useEffect, useState } from 'react'
import { Outlet, useLocation, useNavigate } from 'react-router-dom'
import TopAppBar from '@/components/TopAppBar'
import { SidebarContent } from '@/components/Sidebar'
import { InstallBanner } from '@/components/InstallBanner'
import { PageTransition } from '@/lib/motion'
import { sidebarNav } from '@/lib/nav'

// Drives document.title everywhere. Titles default to the nav labels in
// lib/nav.ts (the single nav config); entries below are only non-nav routes
// and overrides. Every page now owns its visible heading.
const pageMeta: Record<string, { title: string }> = {
  ...Object.fromEntries(sidebarNav.map((item) => [item.to, { title: item.label }])),
  '/transactions/statements': { title: 'Statements' },
  '/accounts/archive': { title: 'Manage accounts' },
  '/import': { title: 'Import CSV' },
  '/add-transaction': { title: 'Transactions' },
  '/transfer': { title: 'Transactions' },
  '/transfers/review': { title: 'Transactions' },
  '/recurring': { title: 'Recurring charges' },
  '/churning': { title: 'Churning' },
}

export default function AppLayout() {
  const [shield, setShield] = useState(false)
  const location = useLocation()
  const navigate = useNavigate()

  // Fresh signup (flag set by LoginPage): route straight to Settings with the
  // bank-connection wizard highlighted, instead of an empty dashboard.
  useEffect(() => {
    if (sessionStorage.getItem('fresh-signup')) {
      sessionStorage.removeItem('fresh-signup')
      navigate('/settings?setup=1', { replace: true })
    }
  }, [navigate])

  const meta =
    pageMeta[location.pathname] ??
    (location.pathname.startsWith('/accounts/') ? { title: 'Account' } : { title: '' })

  useEffect(() => {
    document.title = meta.title ? `${meta.title} — PocketLens` : 'PocketLens'
  }, [meta.title])

  return (
    <div className="min-h-svh bg-background">
      {shield && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[9999] flex items-center justify-center bg-background"
        >
          <button
            autoFocus
            className="rounded-lg bg-primary p-4 text-primary-foreground"
            onClick={() => setShield(false)}
          >
            Privacy screen · Show PocketLens
          </button>
        </div>
      )}
      <div hidden={shield}>
        {/* Persistent sidebar rail on desktop; the TopAppBar hamburger opens the
          slide-over version on mobile. */}
        <aside className="fixed inset-y-0 left-0 group/rail z-40 hidden w-16 overflow-hidden transition-[width] duration-150 hover:w-56 hover:shadow-xl focus-within:w-56 focus-within:shadow-xl motion-reduce:transition-none border-r border-border/60 bg-card md:block">
          <SidebarContent />
        </aside>

        <div className="md:pl-16">
          <TopAppBar title={meta.title} onHide={() => setShield(true)} />
          <InstallBanner />
          <main className="page-container flex-1 pb-10 pt-2">
            <PageTransition key={location.pathname}>
              {['/transactions','/accounts','/spending-plan'].includes(location.pathname) && <PageBanner title={meta.title}/>}
              <Outlet />
            </PageTransition>
          </main>
        </div>
      </div>
    </div>
  )
}
