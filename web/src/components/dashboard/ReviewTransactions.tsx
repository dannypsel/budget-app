// Review Transactions — Simplifi-style dashboard review widget: cards for the
// queues that need eyeballs (unreviewed in the last 30 days, uncategorized
// this month, large amounts), each with a count and a signed total, linking
// into the Transactions tab with the matching quick filter preselected.

import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { useTransactionsMonth, useTransactionsRange } from '@/data/hooks'
import { LARGE_THRESHOLD, last30Days, matchesQueue, reviewLink } from '@/lib/reviewQueues'
import { formatCurrency } from '@/lib/money'

export default function ReviewTransactions() {
  const today = useMemo(() => new Date(), [])
  const { start, end } = last30Days(today)
  const { data: last30 = [] } = useTransactionsRange(start, end)
  const { data: monthTxns = [] } = useTransactionsMonth(today)

  const cards = useMemo(() => {
    const unreviewed = last30.filter((t) => !t.hidden && !t.reviewed)
    const uncategorized = monthTxns.filter((t) => matchesQueue(t, 'uncategorized'))
    const large = last30.filter((t) => matchesQueue(t, 'large'))
    // Signed net in PocketLens display convention: spend shows negative.
    const net = (rows: typeof last30) => -rows.reduce((s, t) => s + t.amount, 0)
    return [
      {
        key: 'unreviewed',
        title: 'Unreviewed · last 30 days',
        count: unreviewed.length,
        total: net(unreviewed),
        to: reviewLink('unreviewed'),
      },
      {
        key: 'uncategorized',
        title: 'Uncategorized · this month',
        count: uncategorized.length,
        total: net(uncategorized),
        to: reviewLink('uncategorized'),
      },
      {
        key: 'large',
        title: `Large amounts ($${LARGE_THRESHOLD.toLocaleString()}+) · last 30 days`,
        count: large.length,
        total: net(large),
        to: reviewLink('large'),
      },
    ]
  }, [last30, monthTxns])

  return (
    <section className="card-surface p-4 md:p-6">
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-xl font-medium leading-7 text-foreground">Review transactions</h2>
        <Link to="/transactions" className="text-sm font-semibold text-primary hover:underline">
          View all
        </Link>
      </div>
      <Link to="/transactions/review" className="mb-2 flex min-h-12 items-center justify-between rounded-xl bg-primary px-4 py-3 font-semibold text-primary-foreground">
        Start review <span>{cards[0].count} left →</span>
      </Link>
      <ul className="divide-y divide-border">
        {cards.map((c) => (
          <li key={c.key}>
            <Link
              to={c.to}
              className="flex items-center gap-3 py-3 transition-colors hover:bg-accent rounded-lg px-1 -mx-1"
            >
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-foreground">{c.title}</p>
                <p className="text-xs text-muted-foreground">
                  {c.count} transaction{c.count === 1 ? '' : 's'} to review
                </p>
              </div>
              <span className="shrink-0 text-sm font-semibold tabular-nums text-foreground">
                {formatCurrency(c.total)}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}
