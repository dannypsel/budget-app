import { Greeting } from '@/appearance/Appearance'
import { Link } from 'react-router-dom'
import { useReviewPrefs } from '@/lib/reviewPrefs'
import { useThresholdAlerts } from '@/lib/thresholdAlerts'
import { CustomizeWidgets, WidgetActions } from '@/components/dashboard/CustomizeWidgets'
import { useTransactionsRange } from '@/data/hooks'
import { toISODate } from '@/lib/dates'
import { flowTotals } from '@/lib/classify'
import { formatCurrency } from '@/lib/money'
import { useMemo } from 'react'
import AccountsOverview from '@/components/dashboard/AccountsOverview'
import ChurnDeadlinesWidget from '@/components/dashboard/ChurnDeadlinesWidget'
import RecentTransactions from '@/components/dashboard/RecentTransactions'
import ReviewTransactions from '@/components/dashboard/ReviewTransactions'
import TopCategories from '@/components/dashboard/TopCategories'
import { useMyProfile } from '@/data/hooks'
import { getGreeting } from '@/lib/greeting'

function dateLabel(today: Date) {
  return today.toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  })
}

export default function DashboardPage() {
  const today = useMemo(() => new Date(), [])
  const { data: profile } = useMyProfile()
  // Time-of-day greeting addressed to the household display name ("Good
  // morning, Dara"). Falls back to "Dara" when no name is set; the name is
  // editable in Settings → General.
  const displayName = profile?.first_name?.trim() || 'Dara'

  const [prefs, save] = useReviewPrefs()
  const recent = useTransactionsRange(
    toISODate(new Date(today.getFullYear(), today.getMonth(), today.getDate() - 29)),
    toISODate(today),
  )
  const { warnings } = useThresholdAlerts(false)
  const saveOrder = (widgets: string[]) => save({ widgets })
  const widgets: Record<string, React.ReactNode> = {
    Review: <ReviewTransactions />,
    Activity: <RecentTransactions />,
    Categories: <TopCategories />,
    Deadlines: <ChurnDeadlinesWidget />,
  }
  return (
    <div className="flex flex-col gap-3 pt-2">
      <Greeting>
        <h1 className="text-lg font-semibold tracking-tight text-foreground">
          {getGreeting(displayName)}
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">{dateLabel(today)}</p>
      </Greeting>

      <div className="flex flex-wrap justify-between gap-3 text-sm">
        <CustomizeWidgets ids={prefs.widgets} save={saveOrder} />
        {recent.data && (
          <span>
            Spent in 30 days · <b>{formatCurrency(flowTotals(recent.data).spend)}</b>
          </span>
        )}
        <Link className="text-primary" to="/spending-plan?view=calendar">
          Bills &amp; income →
        </Link>
      </div>
      {warnings.length > 0 && (
        <details className="card-surface px-4 py-3 text-sm">
          <summary className="cursor-pointer font-semibold">
            {warnings.length} active alert{warnings.length === 1 ? '' : 's'} · {warnings[0].label}
          </summary>
          {warnings.slice(1).map((w) => (
            <p key={w.id} className="my-2">
              {w.label}
            </p>
          ))}
          <Link className="text-primary" to="/settings?section=notifications">
            Manage alerts
          </Link>
        </details>
      )}
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(310px,28%)_minmax(0,1fr)]">
        <AccountsOverview
          compact
          closed={prefs.closed}
          className="min-w-0 max-lg:max-h-[43svh] max-lg:overflow-auto lg:sticky lg:top-20 lg:max-h-[calc(100svh-6rem)] lg:overflow-y-auto lg:!p-4"
        />
        <div className="grid grid-cols-1 gap-4 items-start xl:grid-cols-2">
          {prefs.widgets.map((w) => (
            <div key={w} className="relative min-w-0 [&_section>div:first-child]:pr-5">
              {widgets[w]}
              <WidgetActions ids={prefs.widgets} id={w} save={saveOrder} />
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
