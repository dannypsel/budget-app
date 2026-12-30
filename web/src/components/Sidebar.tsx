// Simplifi-style sidebar navigation. Rendered twice by AppLayout: as a
// persistent fixed rail on desktop (md+), and inside a slide-over Sheet on
// mobile opened from the TopAppBar hamburger.

import { Link, useLocation } from 'react-router-dom'
import { isNavActive, sidebarNav } from '@/lib/nav'
import { cn } from '@/lib/utils'

export function SidebarContent({ onNavigate }: { onNavigate?: () => void }) {
  const { pathname } = useLocation()

  return (
    <nav
      aria-label="Primary"
      className={cn(
        'flex h-full flex-col gap-1 overflow-x-hidden overflow-y-auto bg-card',
        onNavigate ? 'p-3' : 'p-2',
      )}
    >
      {!onNavigate ? (
        <Link
          to="/"
          aria-label="PocketLens home"
          className="ml-1 my-2 mb-4 grid size-9 shrink-0 place-items-center rounded-xl bg-primary font-bold text-white"
        >
          PL
        </Link>
      ) : (
        <div className="px-3 pb-4 pt-2">
          <span className="font-serif text-2xl font-semibold tracking-normal text-primary">
            PocketLens
          </span>
        </div>
      )}
      {sidebarNav.map((item) => {
        const active = isNavActive(pathname, item.to)
        const Icon = item.icon
        return (
          <Link
            aria-label={item.label}
            key={item.to}
            to={item.to}
            onClick={
              onNavigate ??
              ((event) => {
                if (event.detail) event.currentTarget.blur()
              })
            }
            aria-current={active ? 'page' : undefined}
            className={cn(
              'flex items-center gap-3 rounded-xl px-3 py-2.5 text-[15px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              active
                ? 'bg-secondary-container font-semibold text-on-secondary-container'
                : 'text-muted-foreground hover:bg-surface-container-high hover:text-foreground',
            )}
          >
            <Icon className="h-5 w-5 shrink-0" strokeWidth={active ? 2.25 : 2} aria-hidden />
            <span
              className={
                onNavigate
                  ? ''
                  : 'whitespace-nowrap opacity-0 transition-opacity group-hover/rail:opacity-100 group-focus-within/rail:opacity-100'
              }
            >
              {item.label}
            </span>
          </Link>
        )
      })}
    </nav>
  )
}
