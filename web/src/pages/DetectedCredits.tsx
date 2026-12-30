import { periodLabel } from '@/lib/creditPeriods'
import { useQuery } from '@tanstack/react-query'
import { cardActivity, fetchAllChurnCredits } from '@/data/churning'
import { sbKeys, useChurnCards } from '@/data/hooks'
import { benefitsForCard, cardRules, inferredRule } from '@/lib/creditInventory'
import { periodStart } from '@/lib/churnActivity'
import { formatShortDate, toISODate } from '@/lib/dates'
import { formatCurrency } from '@/lib/money'
import type { ChurnCard, ChurnCredit } from '@/types/domain'

// Derived benefits have no database row. Keep the edit and delete controls
// on saved rules only.
export function DetectedCredits({
  card,
  saved,
  renderSaved,
}: {
  card: ChurnCard
  saved: ChurnCredit[]
  renderSaved: (credit: ChurnCredit) => React.ReactNode
}) {
  const hasRules = saved.length > 0
  const today = toISODate(new Date())
  const cards = useChurnCards()
  const all = useQuery({
    queryKey: [...sbKeys.allChurnCredits, 'including-hidden'],
    queryFn: () => fetchAllChurnCredits({ includeHidden: true }),
  })
  const rules = cardRules(card, cards.data || [], all.data || [], today)
  const start = rules
    .map((r) => periodStart(r, today) || today)
    .concat(today.slice(0, 4) + '-01-01')
    .sort()[0]
  const rows = useQuery({
    queryKey: ['sb', 'transactions', 'churning', card.id, card.account_id, start, today],
    enabled: !!card.account_id,
    queryFn: () => cardActivity(card.account_id!, start, today),
  })
  const failed = rows.isError || all.isError || cards.isError
  const ready = card.account_id && rows.data && all.data && cards.data && !failed
  const benefits = benefitsForCard(card, rules, rows.data || [], today)
  const entries = benefits.filter((p) => !p.rule || inferredRule(p.rule))
  const message = !card.account_id
    ? hasRules
      ? null
      : 'Link an account to check for statement credits.'
    : failed
      ? 'Couldn’t load statement credits.'
      : !ready
        ? 'Checking statement credits…'
        : !entries.length && !hasRules
          ? 'No identified statement credits this year.'
          : null
  return (
    <>
      {message && <p>{message}</p>}
      {ready && entries.length > 0 && (
        <ul className="space-y-2 mb-3">
          {entries.map((p) => (
            <li key={p.name} className="rounded-lg bg-muted p-3 text-sm">
              <div className="flex justify-between gap-3">
                <b>{p.name}</b>
                <span>
                  {formatCurrency(p.used)}
                  {p.rule
                    ? ' of ' + formatCurrency(Number(p.rule.amount)) + ' · ' + periodLabel(p.rule)
                    : ' posted this year · schedule unknown'}
                </span>
              </div>
              {p.items
                .filter((t) => Number(t.amount) < 0 && !t.pending)
                .map((t) => (
                  <p key={t.id}>
                    {formatShortDate(t.date)} · {t.description || t.merchant_name} · +
                    {formatCurrency(-Number(t.amount))}
                  </p>
                ))}
            </li>
          ))}
        </ul>
      )}
      {hasRules && (
        <ul className="space-y-4">
          {saved.map((c) => {
            const p = benefits.find((b) => b.rule?.id === c.id)
            return renderSaved(ready && p?.rule ? { ...p.rule, used_amount: p.used } : c)
          })}
        </ul>
      )}
    </>
  )
}
