import { setRefundPreview } from '@/lib/refundPreview'
import { bonusState, monitorFor } from '@/lib/bonusMonitor'
import { BonusPush, previewPush } from './BonusPush'
import { useReviewPrefs } from '@/lib/reviewPrefs'
import { cardIsClosed } from '@/lib/cardStatus'
import { periodLabel } from '@/lib/creditPeriods'
import {
  benefitsForCard,
  cardRules,
  creditInventory,
  feedOnly,
  inferredRule,
} from '@/lib/creditInventory'
import { SignupOffer, type Setup } from './SignupOffer'
import { newFeeds, subTrackers } from '@/lib/subTrackers'
import { subPreview } from '@/data/subPreview'
import {
  useCreateChurnCredit,
  useUpdateChurnBonus,
  useUpdateChurnCredit,
} from '@/data/hooks'
import { cardAccountLabel, cardLinkConflict } from '@/lib/cardLinks'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import {
  useCardAccounts,
  useAllChurnBonuses,
  useChurnCards,
  useSaveCardSetup,
  useChurnBonuses,
} from '@/data/hooks'
import { useEffect, useState, type ReactNode } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useQueries, useQuery } from '@tanstack/react-query'
import { cardActivity, fetchAllChurnCredits, benefitPostings } from '@/data/churning'
import { sbKeys } from '@/data/hooks'
import { Trash2 } from 'lucide-react'
import { DeletePointsDialog } from './DeletePointsDialog'
import { fetchRewardPoints } from '@/data/discretionary'
import { ReviewMenu, Action } from '@/components/ReviewMenu'
import { ChurningMoneyCard } from '@/components/reports/ChurningReport'
import { PointDialog } from './RewardsPage'
import { useDocuments } from '@/lib/documents'
import { bonusWindow, daysUntil, buildChurnDeadlines } from '@/lib/churning'
import { toISODate, parseLocalDate } from '@/lib/dates'
import {
  creditGroup,
  benefitKey,
  optionalBenefit,
  day90,
  renewal,
  byOpening,
  holder,
  product,
  latestBonus,
  periodStart,
  type Benefit,
  type Charge,
} from '@/lib/churnActivity'
import type { ChurnCard, ChurnCardInsert, ChurnCredit, RewardPoints } from '@/types/domain'
import './churning.css'

const date = (d?: string | null) =>
  d
    ? parseLocalDate(d).toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      })
    : 'Unknown'
const money = (n: number) =>
  n.toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: Number.isInteger(n) ? 0 : 2,
  })
const path = (c: ChurnCard) => (feedOnly(c) ? '/accounts/' + c.account_id : '/churning/' + c.id)
const cardFinish = (card: ChurnCard) =>
  /\bgold\b/i.test(product(card))
    ? 'sub-gold'
    : /\bplatinum\b/i.test(product(card))
      ? 'sub-platinum'
      : 'sub-neutral'
const identity = (c: ChurnCard) => product(c) + (c.last4 ? ' · •' + c.last4 : '')
type Preferences = {
  creditProduct?: string
  showOptional?: boolean
  dismissed?: string[]
  hiddenPointSuggestions?: string[]
  includeCurrent?: boolean
  patterns?: Record<string, string>
}
type View = { title: string; body: ReactNode }
function entry(t: Charge, label: string, statement = false) {
  return (
    <div className="flex items-center gap-3 border-t py-2 text-sm" key={t.id}>
      <div className="min-w-0 flex-1 break-words">
        {(statement && (t.original_description || t.description)) ||
          t.merchant_name ||
          t.description ||
          'Transaction'}
        <div className="text-xs text-muted-foreground">
          {date(t.date)} · {label}
        </div>
      </div>
      <b>
        {statement && Number(t.amount) < 0
          ? '+' + money(-Number(t.amount))
          : money(Number(t.amount))}
      </b>
    </div>
  )
}

export default function ChurningPage() {
  const cardsQuery = useChurnCards(),
    bonusQuery = useAllChurnBonuses()
  const rulesQuery = useQuery({
    queryKey: [...sbKeys.allChurnCredits, 'including-hidden'],
    queryFn: () => fetchAllChurnCredits({ includeHidden: true }),
  })
  const docs = useDocuments(),
    navigate = useNavigate()
  const [prefs, setPrefs] = useState<Preferences>(() =>
    JSON.parse(docs.getItem('churnPreferences') || '{}'),
  )
  function save(change: Preferences) {
    const next = { ...prefs, ...change }
    if (!subPreview) docs.setItem('churnPreferences', JSON.stringify(next))
    setPrefs(next)
  }
  const [edit, setEdit] = useState<ChurnCard | null | undefined>()
  const [cardPrefill, setCardPrefill] = useState<Partial<ChurnCardInsert>>()
  const [view, setView] = useState<View | null>(null)
  const [tab, setTab] = useState('Credits')
  const [expanded, setExpanded] = useState(false)
  const [search, setSearch] = useSearchParams()
  const directProduct = search.get('credits')
  const group = directProduct || prefs.creditProduct || 'Business Platinum'
  const [report, setReport] = useState(false)
  const cards = [...(cardsQuery.data || [])].sort(byOpening)
  const bonuses = bonusQuery.data || [],
    rules = rulesQuery.data || []
  const today = toISODate(new Date())
  function trackFeedCard(c: ChurnCard) {
    const accountId = c.account_id
    if (!accountId) return
    // Digits are only a supporting clue. The selected account's stable ID is
    // the actual link, and the user confirms the proposed card in the dialog.
    const matches = cards.filter(
      (saved) =>
        !saved.account_id &&
        saved.last4 === c.last4 &&
        creditGroup(saved) === creditGroup(c) &&
        holder(saved) === holder(c),
    )
    if (matches.length > 1) {
      toast.error('Several saved cards could match. Open the card list and choose one to link.')
      return
    }
    setCardPrefill({
      card_name: c.card_name,
      last4: c.last4,
      owner_name: c.owner_name,
      account_id: accountId,
    })
    setEdit(matches[0] || null)
  }
  const owners = [...new Set(cards.map(holder))].sort()
  // Scope a cardholder filter to this visit, ignoring older saved owner preferences.
  const [owner, setOwner] = useState('')
  const selected = owners.includes(owner) ? owner : ''
  const visible = selected ? [selected] : owners
  const [{ closed }] = useReviewPrefs()
  const isClosed = (c: ChurnCard) => cardIsClosed(c, closed)
  const visibleCard = (c: ChurnCard) => !selected || holder(c) === selected
  const filtered = cards.filter((c) => visibleCard(c) && !isClosed(c))
  const [editingOffer, setOffer] = useState<Setup>()
  const feeds = useCardAccounts()
  const updateBonus = useUpdateChurnBonus()
  const updateCredit = useUpdateChurnCredit()
  const createCredit = useCreateChurnCredit()
  async function setCreditUsed(credit: ChurnCredit, used: boolean) {
    try {
      if (inferredRule(credit)) {
        await createCredit.mutateAsync({
          card_id: credit.card_id,
          credit_name: credit.credit_name,
          amount: Number(credit.amount),
          frequency: credit.frequency,
          used_amount: used ? Number(credit.amount) : 0,
          reset_date: credit.reset_date,
          period_start_date: credit.period_start_date,
          auto_detect: used ? credit.auto_detect : false,
          detect_merchant_keywords: credit.detect_merchant_keywords || [],
          detect_amount: credit.detect_amount,
          detect_tolerance: credit.detect_tolerance,
          remind_days_before: credit.remind_days_before,
          detection_source: used ? 'manual' : null,
          used_at: used ? new Date().toISOString() : null,
          detection_dismissed_transaction_ids: [],
        })
      } else {
        const dismissed = [
          ...new Set([
            ...(credit.detection_dismissed_transaction_ids || []),
            ...(credit.detected_transaction_ids || []),
            ...(credit.detected_transaction_id ? [credit.detected_transaction_id] : []),
          ]),
        ]
        await updateCredit.mutateAsync({
          id: credit.id,
          patch: used
            ? {
                used_amount: Number(credit.amount),
                detection_source: 'manual',
                used_at: new Date().toISOString(),
              }
            : {
                used_amount: 0,
                used_at: null,
                detected_transaction_id: null,
                detected_transaction_ids: [],
                detection_source: null,
                detection_dismissed_transaction_ids: dismissed,
              },
        })
      }
      toast.success(used ? `${credit.credit_name} marked used` : `${credit.credit_name} usage cleared`)
    } catch (error) {
      const message =
        error && typeof error === 'object' && 'message' in error
          ? String(error.message)
          : 'Could not update credit usage'
      toast.error(message)
    }
  }
  const [simulation, setSimulation] = useState<string | null>(null)
  const { current: running, setup, invalid } = subTrackers(filtered, bonuses, today)
  const current = [
    ...running,
    ...filtered.flatMap((c) =>
      bonuses
        .filter(
          (b) =>
            b.card_id === c.id &&
            c.account_id &&
            b.status !== 'failed' &&
            ((b.status === 'completed' && b.spend_by_date >= today) ||
              (b.spend_by_date < today && monitorFor(c, b)?.at_risk)),
        )
        .map((b) => ({ c, b })),
    ),
  ]
  const suggestions = newFeeds(
    (feeds.data || []).filter((f) => !closed.includes(f.id)),
    cards,
    today,
  )
  const [showIgnored, setShowIgnored] = useState(false)
  const detected = suggestions.filter((a) => showIgnored || !prefs.dismissed?.includes(a.id))
  const activeCards = current.map((row) => row.c)
  const inventory = creditInventory(cards, feeds.data || []).filter(visibleCard)
  const open = inventory.filter((c) => !isClosed(c))
  const visibleRule = (r: { credit_name: string; is_hidden: boolean }) =>
    !r.is_hidden && (prefs.showOptional || !optionalBenefit(r.credit_name))
  const configured = new Set(
    open.filter((c) => cardRules(c, cards, rules, today).some(visibleRule)).map(creditGroup),
  )
  // Products without a rule may still have issuer-labelled statement credits.
  const unknown = open.filter((c) => !configured.has(creditGroup(c)))
  const yearStart = today.slice(0, 4) + '-01-01'
  const ids = unknown.map((c) => c.account_id!).sort()
  const postings = useQuery({
    queryKey: ['sb', 'transactions', 'benefit-postings', ids, yearStart, today],
    enabled: ids.length > 0 && rulesQuery.isSuccess && cardsQuery.isSuccess,
    queryFn: () => benefitPostings(ids, yearStart, today),
  })
  const observed = new Set(
    unknown
      .filter((c) =>
        benefitsForCard(c, cardRules(c, cards, rules, today), postings.data || [], today).some(
          (p) => !p.rule && (prefs.showOptional || !optionalBenefit(p.name)),
        ),
      )
      .map(creditGroup),
  )
  const eligible = open.filter(
    (c) => configured.has(creditGroup(c)) || observed.has(creditGroup(c)),
  )
  const detached = filtered.filter(
    (c) => !c.account_id && rules.some((r) => r.card_id === c.id && !r.is_hidden),
  )
  const groups = [...new Set(eligible.map(creditGroup))]
  const activeGroup = groups.includes(group) ? group : groups[0]
  const columns = eligible.filter((c) => creditGroup(c) === activeGroup)
  const tracked = [...new Map([...activeCards, ...columns].map((c) => [c.id, c])).values()].map(
    (c) => {
      const person = holder(c)
      const windows = current.filter((row) => row.c.id === c.id).map(({ b }) => bonusWindow(c, b))
      const credits = cardRules(c, cards, rules, today)
      const start = [
        today.slice(0, 4) + '-01-01',
        ...windows.map((w) => w?.start),
        ...credits
          .filter((r) => !r.is_hidden)
          .map((r) => periodStart(r, today))
          .map((start) =>
            start && c.opened_date && start < c.opened_date ? c.opened_date : start,
          ),
      ]
        .filter((v): v is string => !!v)
        .sort()[0]
      return { person, c, credits, start }
    },
  )
  const activity = useQueries({
    queries: tracked.map(({ c, start }) => ({
      queryKey: ['sb', 'transactions', 'churning', c.id, c.account_id, start, today],
      enabled: !!c.account_id,
      queryFn: () => cardActivity(c.account_id!, start, today),
    })),
  })
  const summaries = tracked.map((f, i) => {
    const q = activity[i],
      rows = q.data
    return {
      ...f,
      q,
      perks: benefitsForCard(f.c, f.credits, rows || [], today, prefs.patterns),
    }
  })
  const trackers = current.map(({ c, b }) => {
    const summary = summaries.find((s) => s.c.id === c.id)!
    const state = bonusState(c, b, summary.q.data, today, subPreview && b.id === simulation)
    return { ...summary, b, ...state }
  })
  const active = trackers.filter((t) => !t.met && ((!t.received && !t.expired) || t.risk))
  const waiting = trackers.filter((t) => t.met && !t.received && !t.expired)
  const candidate = trackers.find(
    (t) => !t.expired && t.met && t.spend && t.spend.qualifying - t.target < 100,
  )
  useEffect(() => {
    if (!simulation) return
    return () => setRefundPreview(null)
  }, [simulation])
  const featured = [...active, ...waiting].map((t) => t.c).concat(setup)
  const matrix = columns.map((c) => summaries.find((s) => s.c.id === c.id)!)
  const names = [...new Set(matrix.flatMap((s) => s.perks.map((p) => p.name)))].filter(
    (n) => prefs.showOptional || !optionalBenefit(n),
  )
  function priority(name: string) {
    const order = [
      'Flexible Business',
      'Airline Fee',
      'Wireless',
      'Dell',
      'Hilton Resort',
      'Hotel',
      'Airline fee',
    ]
    return order.includes(name) ? order.indexOf(name) : order.length
  }
  names.sort((a, b) => priority(a) - priority(b) || a.localeCompare(b))
  const history = [
    ...cards.filter(visibleCard),
    ...inventory.filter((c) => feedOnly(c) && isClosed(c)),
  ]
    .sort(byOpening)
    .filter(
      (c) =>
        prefs.includeCurrent ||
        !featured.includes(c) ||
        bonuses.some(
          (b) =>
            b.card_id === c.id &&
            !active.some((t) => t.b.id === b.id) &&
            (b.status !== 'in_progress' || b.spend_by_date < today),
        ),
    )
  const deadlines = buildChurnDeadlines(
    filtered,
    bonuses.filter(
      (b) => filtered.some((c) => c.id === b.card_id) && !waiting.some((t) => t.b.id === b.id),
    ),
    rules
      .filter(
        (r) =>
          !r.is_hidden &&
          (prefs.showOptional || !optionalBenefit(r.credit_name)) &&
          filtered.some((c) => c.id === r.card_id),
      )
      .map((r) => {
        const benefit = summaries
          .find((s) => s.c.id === r.card_id)
          ?.perks.find((p) => p.rule?.id === r.id)
        return benefit?.rule ? { ...benefit.rule, used_amount: benefit.used } : r
      }),
  )
  function benefitLabel(name: string) {
    const matches = matrix.flatMap((s) =>
      s.perks
        .filter((p) => p.name === name && p.rule)
        .map(
          (p) =>
            periodLabel(p.rule!) +
            ' · ' +
            money(Number(p.rule!.amount)) +
            ' · ' +
            p.rule!.frequency,
        ),
    )
    return !matches.length
      ? 'Posted this year · schedule unknown'
      : new Set(matches).size === 1
        ? matches[0]
        : 'Limits or periods vary by card'
  }
  async function complete(id: string) {
    try {
      await updateBonus.mutateAsync({ id, patch: { status: 'completed' } })
      toast.success('Bonus received', {
        action: {
          label: 'Undo',
          onClick: () => updateBonus.mutate({ id, patch: { status: 'in_progress' } }),
        },
      })
    } catch {
      toast.error('Could not mark the bonus complete.')
    }
  }
  function inspect(c: ChurnCard, p: Benefit) {
    const r = p.rule
    const feed = feeds.data?.find((f) => f.id === c.account_id)
    setView({
      title: p.name + ' · ' + holder(c) + ' •' + (c.last4 || '••••'),
      body: (
        <div className="space-y-3 text-sm">
          <p>
            {creditGroup(c)} · {money(p.used)} {r ? 'used of ' + money(Number(r.amount)) : 'posted'}
            {p.expected > 0 ? ' · ' + money(p.expected) + ' expected' : ''}
          </p>
          {r && (
            <p>
              {periodLabel(r)} · {r.frequency}{' '}
              {r.reset_date ? ' · Resets ' + date(r.reset_date) : ''} ·{' '}
              {r.detection_source === 'manual'
                ? 'Manually recorded'
                : r.auto_detect
                  ? 'Automatic matching'
                  : 'Automatic matching off'}
            </p>
          )}
          {feed && (
            <p className="text-muted-foreground">
              {feed.name} · •{feed.mask} · Ref {feed.id.slice(0, 6)}
            </p>
          )}
          {r && inferredRule(r) && (
            <p>
              {r.id.startsWith('inferred:product:')
                ? 'Card benefit limit. Check enrollment with Amex.'
                : 'Limit and cycle from matching cards in this household.'}{' '}
              Usage comes from this account only.
            </p>
          )}
          {!c.account_id && (
            <button
              className="text-primary block"
              onClick={() => {
                setView(null)
                setEdit(c)
              }}
            >
              Link this card to check transactions →
            </button>
          )}
          {p.items.map((t) =>
            entry(t, Number(t.amount) < 0 ? 'Posted credit' : 'Matched purchase', true),
          )}
          {!p.items.length && c.account_id && <p>No matching transactions in the loaded period.</p>}
          {r?.auto_detect && r.detection_source !== 'manual' && (
            <form
              className="space-y-2"
              onSubmit={(e) => {
                e.preventDefault()
                save({
                  patterns: {
                    ...prefs.patterns,
                    [r.id]: String(new FormData(e.currentTarget).get('patterns') || ''),
                  },
                })
                setView(null)
              }}
            >
              <Label htmlFor="keywords">Purchase keywords, separated by commas</Label>
              <Input
                id="keywords"
                name="patterns"
                defaultValue={
                  prefs.patterns?.[r.id] ??
                  (r.detect_merchant_keywords || [])
                    .filter((k) => !/credit|reimburs/i.test(k))
                    .join(', ')
                }
              />
              <p>
                Use at least three characters per merchant. Leave blank to disable purchase
                estimates.
              </p>
              <Button size="sm">Save keywords</Button>
            </form>
          )}
          {!feedOnly(c) && (
            <Link className="block text-primary" to={path(c)}>
              Manage card and credits →
            </Link>
          )}
        </div>
      ),
    })
  }
  function renderTracker({
    person,
    c,
    b,
    window,
    q,
    spend,
    target,
    left,
    met,
    risk,
    received,
    lowBuffer,
    expired,
    simulate,
  }: (typeof trackers)[number]) {
    const pct = (n: number) => (target ? Math.min(100, Math.max(0, (n / target) * 100)) : 0)
    const days = b ? daysUntil(b.spend_by_date) : 0
    const status = expired
      ? 'Window ended'
      : risk
        ? 'At risk'
        : met
          ? 'Target reached'
          : days === 0
            ? 'Due today'
            : days + ' days left'
    const badge = b?.bonus_value?.replace(/^([\d,]+) Amex .*/, '$1 pts')
    function details() {
      if (!c.account_id) {
        navigate(path(c))
        return
      }
      if (q.isError) {
        void q.refetch()
        return
      }
      if (!b || !window) {
        navigate(path(c))
        return
      }
      setView({
        title: person + ' · Bonus activity',
        body: (
          <div className="space-y-2 text-sm">
            <p>
              {identity(c)} · {date(window.start)} – {date(window.end)}
            </p>
            <p>
              {b.description} · {b.bonus_value}
            </p>
            <p>
              Estimates use PocketLens categories. Uncategorized charges count provisionally.
              Refunds reduce spend. Card benefits and payments don’t. Pending charges and refunds
              count toward progress.
            </p>
            <Link className="block text-primary" to={path(c)}>
              Review bonus and status →
            </Link>
            {spend && (
              <b className="block">
                {money(spend.qualifying)} of {money(target)} including pending
              </b>
            )}
            {spend && spend.benefitTotal > 0 && (
              <p className="bg-muted p-2 rounded">
                {money(spend.benefitTotal)} in benefit credits excluded from the calculation. Select
                the card to review the bonus status.
              </p>
            )}
            {!spend?.lines.length && <p>No transactions found in this window.</p>}
            {spend?.lines.map(({ t, label }) =>
              entry(
                t,
                (t.categories?.name || 'Uncategorized') +
                  ' · ' +
                  label +
                  (t.date !== t.effective_date ? ' · Effective ' + date(t.effective_date) : ''),
              ),
            )}
          </div>
        ),
      })
    }
    return (
      <article className={met ? 'ch-panel ch-met' : 'ch-panel'} key={b.id}>
        <div className="ch-row">
          <span className={'ch-metal ' + cardFinish(c)}>{c.last4 || '••••'}</span>
          <Link className="flex-1 min-w-0" to={path(c)}>
            <h2>{person}</h2>
            <small>{identity(c)}</small>
          </Link>
          {badge && (
            <span className="ch-badge truncate" title={b.bonus_value || ''}>
              {badge}
            </span>
          )}
          <ReviewMenu label={person + ' card options'}>
            <Action onSelect={() => setEdit(c)}>
              {c.account_id ? 'Edit card or link' : 'Link account or edit card'}
            </Action>
            <Action onSelect={() => navigate(path(c))}>Manage bonuses and credits</Action>
            <Action
              onSelect={() => {
                save({ includeCurrent: true })
                setTab('History')
                setExpanded(true)
              }}
            >
              View card history
            </Action>
          </ReviewMenu>
        </div>
        <button className="ch-spend" onClick={details} disabled={!!c.account_id && q.isLoading}>
          <span className="ch-row">
            <span>
              {spend ? (
                <>
                  <strong>
                    {money(left === 0 ? Math.round((spend.qualifying - target) * 100) / 100 : left)}
                  </strong>{' '}
                  <small>
                    {left === 0
                      ? 'above target'
                      : expired
                        ? 'estimated shortfall'
                        : 'left for bonus'}
                  </small>
                </>
              ) : (
                <b className="text-primary">
                  {!c.account_id
                    ? 'Set up tracking →'
                    : q.isError
                      ? 'Retry activity'
                      : q.isLoading
                        ? 'Loading…'
                        : 'Set up bonus →'}
                </b>
              )}
            </span>
            <span className="text-right">
              <b className="ch-status">
                {met && <span aria-hidden="true">✓ </span>}
                {status}
              </b>
              <small className="block">
                {b && (/estimated/i.test(b.description) ? 'Est. ' : 'Due ') + date(b.spend_by_date)}
              </small>
            </span>
          </span>
          <span className="ch-track">
            <i style={{ width: pct(spend?.qualifying || 0) + '%' }} />
          </span>
          <small className="ch-row">
            {spend
              ? money(spend.qualifying) + ' of ' + money(target) + ' including pending'
              : target
                ? money(target) + ' target · Spend unverified'
                : 'No spend target'}
          </small>
        </button>
        {lowBuffer && (
          <p className="sub-caution">
            Less than $200 above target. A refund could put this bonus at risk.
          </p>
        )}
        {risk && (
          <p role="alert" className="sub-caution">
            {simulate ? 'Preview · $100 refund after bonus receipt. ' : ''}
            {expired
              ? 'Review the shortfall with your issuer. The spending window has ended.'
              : 'Qualifying spend fell below the target. Spend ' +
                money(left) +
                ' more by ' +
                date(b.spend_by_date) +
                '.'}
          </p>
        )}
        <div className="ch-row justify-between">
          <span className="truncate text-muted-foreground">
            {received ? 'Bonus received' : b.description}
          </span>
          {simulate ? (
            <button className="sub-action" onClick={() => setSimulation(null)}>
              Reset preview
            </button>
          ) : (
            !received && (
              <button
                className="text-primary font-semibold"
                disabled={updateBonus.isPending}
                onClick={() => void complete(b.id)}
              >
                Confirm bonus received
              </button>
            )
          )}
        </div>
        {!met && (
          <div className="ch-dates">
            {[
              ['Opened', c.opened_date],
              ['Day 90', day90(c.opened_date)],
              [
                c.cancel_by_date ? 'Cancel by' : c.annual_fee_date ? 'Fee date' : 'Est. renewal',
                renewal(c),
              ],
            ].map(([label, d]) => (
              <div key={label}>
                <small>{label}</small>
                <b>{date(d)}</b>
              </div>
            ))}
          </div>
        )}
      </article>
    )
  }
  const queries = [cardsQuery, bonusQuery, rulesQuery]
  const readyForCredits = queries.every((q) => q.isSuccess) && feeds.isSuccess
  useEffect(() => {
    if (directProduct && readyForCredits)
      document.getElementById('statement-credits')?.scrollIntoView({ block: 'start' })
  }, [directProduct, readyForCredits])
  if (queries.some((q) => q.isError))
    return (
      <Button onClick={() => queries.forEach((q) => void q.refetch())}>
        Couldn’t load cards. Retry
      </Button>
    )
  if (queries.some((q) => q.isLoading)) return <p>Loading cards…</p>
  return (
    <div className="churn" data-tab={tab}>
      <header className="ch-row">
        <h1 id="churn-title">Churning</h1>
        <div className="ch-switch">
          {['', ...owners].map((person) => (
            <button
              key={person}
              aria-pressed={selected === person}
              onClick={() => setOwner(person)}
            >
              {person || 'Household'}
            </button>
          ))}
        </div>
        <Button size="sm" onClick={() => { setCardPrefill(undefined); setEdit(null) }}>
          + Add card
        </Button>
      </header>
      <div className="ch-row sub-title">
        <h2>Signup bonuses</h2>
        <BonusPush />
        <span>
          {active.length} active{setup.length > 0 && ' · ' + setup.length + ' need setup'}
        </span>
        {subPreview && (
          <small>
            Local preview · Card and bonus edits stay in this browser. Account closures stay in this
            tab.
          </small>
        )}
      </div>
      {subPreview && (simulation || candidate) && (
        <div className="ch-row flex-wrap">
          {simulation ? (
            <button className="sub-action" onClick={() => setSimulation(null)}>
              End refund simulation
            </button>
          ) : (
            <button
              className="sub-action"
              onClick={() => {
                if (!candidate?.spend) return
                const body =
                  candidate.person +
                  ' · ' +
                  identity(candidate.c) +
                  ' · $100 refund. Spend ' +
                  money(
                    Math.round((candidate.target + 100 - candidate.spend.qualifying) * 100) / 100,
                  ) +
                  ' more by ' +
                  date(candidate.b.spend_by_date) +
                  '.'
                setSimulation(candidate.b.id)
                setRefundPreview(body)
                previewPush()
                toast.warning('Preview · Signup bonus at risk', { description: body })
              }}
            >
              Test $100 refund after bonus receipt
            </button>
          )}
        </div>
      )}
      {invalid.map(({ c, b }) => (
        <div className="ch-panel flex flex-wrap items-center justify-between gap-3" key={b.id}>
          <div>
            <h2>{identity(c)}</h2>
            <p className="text-sm">The bonus deadline ({b.spend_by_date}) is before the start date ({b.spend_start_date || c.opened_date}).</p>
          </div>
          <Link className="text-primary font-semibold" to={path(c) + '?bonus=' + b.id}>Review dates →</Link>
        </div>
      ))}
      {!featured.length && !invalid.length && (
        <p className="ch-panel">
          No active bonuses. Set up a detected card or add a card to get started.
        </p>
      )}
      <div className="ch-cards">
        {active.map(renderTracker)}
        {setup.map((card) => {
          const feed = feeds.data?.find((a) => a.id === card.account_id)
          return (
            <article key={card.id} className="ch-panel sub-setup">
              <div className="ch-row">
                <span className={'sub-chip ' + cardFinish(card)}>
                  <span>••</span>
                  {card.last4 || '••••'}
                </span>
                <div className="min-w-0 flex-1">
                  <small>{holder(card)}</small>
                  <h2>
                    <Link to={path(card)}>{product(card)}</Link>
                  </h2>
                </div>
                <ReviewMenu label={'Options for ' + identity(card) + ' ' + holder(card)}>
                  <Action onSelect={() => setEdit(card)}>Edit card or link</Action>
                  <Action onSelect={() => navigate(path(card))}>Card details</Action>
                </ReviewMenu>
              </div>
              <div className="ch-row sub-foot">
                <small>
                  {feed?.firstPosted
                    ? 'First posted ' + date(feed.firstPosted)
                    : 'Opening date needed'}
                </small>
                <button className="sub-action" onClick={() => setOffer({ card, feed })}>
                  Set up bonus →
                </button>
              </div>
            </article>
          )
        })}
      </div>
      {waiting.length > 0 && (
        <section aria-label="Spend met" className="grid gap-2">
          <div className="ch-row sub-title">
            <h2>Spend met ({waiting.length})</h2>
            <span>Awaiting bonus confirmation</span>
          </div>
          <div className="ch-cards">{waiting.map(renderTracker)}</div>
        </section>
      )}
      {!selected && feeds.isError && (
        <button onClick={() => void feeds.refetch()}>Couldn’t check for new cards. Retry</button>
      )}
      {!selected && suggestions.length > 0 && (
        <section className="ch-panel sub-new">
          <div className="ch-row">
            <h2>New cards</h2>
            <small>Recent bank activity · Confirm before tracking</small>
            {suggestions.some((a) => prefs.dismissed?.includes(a.id)) && (
              <button className="ml-auto text-primary" onClick={() => setShowIgnored(!showIgnored)}>
                {showIgnored ? 'Hide dismissed' : 'Show dismissed'}
              </button>
            )}
          </div>
          {detected.map((a) => (
            <div className="ch-row sub-detected" key={a.id}>
              <div className="flex-1 min-w-0">
                <b>
                  {a.name} · •{a.mask}
                </b>
                <small className="block">
                  {a.official_name !== a.name && a.official_name ? a.official_name + ' · ' : ''}
                  {a.firstPosted ? 'First posted ' + date(a.firstPosted) : 'No posted activity'} ·
                  Ref {a.id.slice(0, 6)}
                </small>
              </div>
              <button className="sub-action" onClick={() => setOffer({ feed: a })}>
                Set up bonus →
              </button>
              {!prefs.dismissed?.includes(a.id) && (
                <button
                  className="text-muted-foreground"
                  onClick={() => save({ dismissed: [...(prefs.dismissed || []), a.id] })}
                >
                  Dismiss
                </button>
              )}
            </div>
          ))}
        </section>
      )}
      {editingOffer && <SignupOffer {...editingOffer} close={() => setOffer(undefined)} />}
      <nav className="ch-switch md:hidden">
        {['Credits', 'Points', 'History'].map((t) => (
          <button
            key={t}
            aria-pressed={tab === t}
            onClick={() => {
              setTab(t)
              if (t === 'History') setExpanded(true)
            }}
          >
            {t === 'History' ? 'Past cards' : t}
          </button>
        ))}
      </nav>
      <div className="ch-bottom">
        <section id="statement-credits" className="ch-panel ch-credits scroll-mt-20">
          <div className="ch-row">
            <h2>Statement credits</h2>
            <button
              className="text-primary"
              onClick={() =>
                setView({
                  title: 'How matching works',
                  body: (
                    <div className="space-y-3 text-sm">
                      <p>
                        Posted purchases matching one benefit’s merchant keywords show as expected,
                        up to the remaining limit. Refunds reduce the estimate. A merchant match
                        alone cannot verify eligibility.
                      </p>
                      <p>
                        Each connected card has its own ledger, even after a bonus ends. Shared
                        limits come from the household’s saved product rules. Named statement
                        credits count when posted to that account during the benefit period. Other
                        identified credits show year-to-date postings without an assumed limit or
                        schedule.
                      </p>
                    </div>
                  ),
                })
              }
            >
              How matching works
            </button>
          </div>
          <div className="ch-row">
            {groups.length > 0 && (
              <select
                className="bg-transparent font-semibold text-primary max-w-[60%]"
                aria-label="Card product"
                value={activeGroup || ''}
                onChange={(e) => {
                  const creditProduct = e.target.value
                  save({ creditProduct })
                  if (directProduct)
                    setSearch(
                      (prev) => {
                        prev.set('credits', creditProduct)
                        return prev
                      },
                      { replace: true, preventScrollReset: true },
                    )
                }}
              >
                {groups.map((g) => (
                  <option key={g} value={g}>
                    {g} ({eligible.filter((c) => creditGroup(c) === g).length})
                  </option>
                ))}
              </select>
            )}
            <label className="flex items-center gap-1 text-xs">
              <input
                type="checkbox"
                checked={!!prefs.showOptional}
                onChange={(e) => save({ showOptional: e.target.checked })}
              />
              Show CLEAR &amp; TSA
            </label>
          </div>
          {feeds.isError && (
            <button onClick={() => void feeds.refetch()}>
              Unable to load card accounts. Retry
            </button>
          )}
          {feeds.isLoading && <p>Loading connected cards…</p>}
          {names.map((name) => {
            const cells = matrix.flatMap(({ c, perks, q, credits }) => {
              const p = perks.find((x) => x.name === name)
              if (p) return [{ c, p, q }]
              if (
                credits.some((r) => r.is_hidden && benefitKey(r.credit_name) === benefitKey(name))
              )
                return []
              // Show every card even when only a sibling has a named posting.
              const empty: Benefit = { name, used: 0, expected: 0, items: [] }
              return [{ c, p: empty, q }]
            })
            const used = cells.reduce((total, { p }) => total + Math.round(p.used * 100), 0) / 100
            const limit =
              cells.reduce(
                (total, { p }) => total + Math.round(Number(p.rule?.amount || 0) * 100),
                0,
              ) / 100
            const ready = cells.every(({ q }) => q.isSuccess)
            const failed = cells.some(({ q }) => q.isError)
            return (
              <details
                className="credit-ledger"
                key={activeGroup + name}
                open={
                  activeGroup === 'Business Platinum'
                    ? ['Airline Fee', 'Wireless'].includes(name)
                    : names.length === 1 || name === names[0]
                }
              >
                <summary>
                  <span className="min-w-0">
                    <b>{name}</b>
                    <small className="block">{benefitLabel(name)}</small>
                  </span>
                  <b className={limit && used >= limit && ready ? 'text-income' : ''}>
                    {ready
                      ? money(used) + (limit ? ' / ' + money(limit) : ' posted')
                      : failed
                        ? 'Incomplete'
                        : 'Checking…'}
                  </b>
                </summary>
                {cells.map(({ c, p, q }) => {
                  const r = p.rule
                  const full = r && p.used >= Number(r.amount)
                  const latest = p.items
                    .filter(
                      (t) =>
                        Number(t.amount) < 0 &&
                        !t.pending &&
                        (!r ||
                          r.detected_transaction_ids?.includes(t.id) ||
                          r.detected_transaction_id === t.id ||
                          /credit|reimbursement/i.test(
                            t.original_description || t.description || '',
                          )),
                    )
                    .sort((a, b) => b.date.localeCompare(a.date))[0]
                  const duplicate = cells.some(
                    (row) =>
                      row.c.id !== c.id && row.c.last4 === c.last4 && holder(row.c) === holder(c),
                  )
                  return (
                    <div
                      key={c.id}
                      className="credit-line"
                    >
                      <button
                        type="button"
                        className="credit-line-inspect"
                        onClick={() => (q.isError ? void q.refetch() : inspect(c, p))}
                      >
                        <span>
                          <b>
                            {holder(c)} · •{c.last4 || '••••'}
                          </b>
                          {duplicate && (
                            <small className="block">Ref {c.account_id?.slice(0, 6)}</small>
                          )}
                        </span>
                        <small>
                          {q.isError
                            ? 'Activity unavailable'
                            : q.isLoading
                              ? 'Checking…'
                              : r?.detection_source === 'manual'
                                ? 'Manual entry'
                                : r && !r.auto_detect
                                  ? 'Auto off'
                                  : latest && p.used
                                    ? date(latest.date)
                                    : r?.reset_date && r.reset_date <= today
                                      ? 'Review cycle'
                                      : p.used
                                        ? 'Recorded'
                                        : p.expected
                                          ? 'Purchase found'
                                          : 'No credit yet'}
                        </small>
                        <span
                          className={
                            'ch-pill ' +
                            (q.isError
                              ? 'unknown'
                              : full || (!r && p.used > 0)
                                ? 'used'
                                : p.expected
                                  ? 'waiting'
                                  : '')
                          }
                        >
                          {q.isError
                            ? 'Retry'
                            : q.isLoading
                              ? '…'
                              : p.used
                                ? '+' + money(p.used)
                                : p.expected
                                  ? money(p.expected) + ' expected'
                                  : r
                                    ? money(Number(r.amount)) + ' left'
                                    : '$0 posted'}
                        </span>
                      </button>
                      {r && !q.isLoading && !q.isError &&
                        (feedOnly(c) ? (
                          <span
                            className="credit-used-unavailable"
                            title={
                              p.used > 0
                                ? 'A posted statement credit was detected in this linked account. Save the card to Churning to manually override its usage.'
                                : 'Save this card to Churning before recording credit usage manually.'
                            }
                          >
                            <span>{p.used > 0 ? 'Posted credit detected' : 'Track card first'}</span>
                            <button
                              type="button"
                              className="credit-track-card"
                              onClick={() => trackFeedCard(c)}
                              title={`Link ${c.card_name}${c.last4 ? ` ending in ${c.last4}` : ''} to a saved card`}
                            >
                              Track card
                            </button>
                          </span>
                        ) : (
                          <label className="credit-used-toggle">
                            <input
                              type="checkbox"
                              aria-label={`${full ? 'Clear' : 'Mark'} ${name} used for ${holder(c)}`}
                              checked={!!full}
                              disabled={updateCredit.isPending || createCredit.isPending}
                              onChange={(event) => void setCreditUsed(r, event.target.checked)}
                            />
                            Used
                          </label>
                        ))}
                    </div>
                  )
                })}
              </details>
            )
          })}
          {postings.isError && <p>Couldn’t check additional products for statement credits.</p>}
          {!names.length && !feeds.isLoading && !feeds.isError && (
            <p>
              {postings.isLoading || rulesQuery.isLoading || matrix.some((s) => s.q.isLoading)
                ? 'Checking statement credits…'
                : matrix.some((s) => s.q.isError)
                  ? 'Could not load activity.'
                  : 'No configured benefits or identified credits this year.'}
            </p>
          )}
          <small className="ch-row">
            <span>Select a row for the statement evidence.</span>
          </small>
          {detached.length > 0 && (
            <details className="border-t pt-2">
              <summary>Saved cards without account links ({detached.length})</summary>
              <p className="text-muted-foreground my-2">
                Connected accounts above are tracked independently. Link a saved card to apply its
                individual settings.
              </p>
              {detached.map((c) => (
                <button
                  key={c.id}
                  className="text-primary text-left block py-1"
                  onClick={() => setEdit(c)}
                >
                  {holder(c)} · {identity(c)} · {date(c.opened_date)} →
                </button>
              ))}
            </details>
          )}
        </section>
        <Points
          owners={visible}
          household={!selected}
          hidden={prefs.hiddenPointSuggestions ?? []}
          hideSuggestion={program => save({
            hiddenPointSuggestions: [...new Set([...(prefs.hiddenPointSuggestions ?? []), program])],
          })}
        />
      </div>
      <details
        className="ch-panel ch-history"
        open={expanded}
        onToggle={(e) => setExpanded(e.currentTarget.open)}
      >
        <summary>
          <b>
            {prefs.includeCurrent ? 'All cards' : 'Past cards'} ({history.length})
          </b>{' '}
          <small>
            {' '}
            {history[0] &&
              ' · Latest ' +
                holder(history[0]) +
                ' · ' +
                identity(history[0]) +
                ' · ' +
                date(history[0].opened_date)}
          </small>
        </summary>
        <label className="flex items-center gap-2 my-3">
          <input
            type="checkbox"
            checked={!!prefs.includeCurrent}
            onChange={(e) => save({ includeCurrent: e.target.checked })}
          />
          Include current cards
        </label>
        <div className="overflow-x-auto">
          <table>
            <thead>
              <tr>
                <th aria-sort="descending">Opened ↓</th>
                <th>Card</th>
                <th>Owner</th>
                <th>Day 90</th>
                <th>Bonus</th>
                <th>Details</th>
              </tr>
            </thead>
            <tbody>
              {history.map((c) => {
                const b = latestBonus(
                  prefs.includeCurrent
                    ? bonuses
                    : bonuses.filter((b) => b.status !== 'in_progress' || b.spend_by_date < today),
                  c,
                  today,
                )
                return (
                  <tr key={c.id}>
                    <td>
                      <b>{date(c.opened_date)}</b>
                    </td>
                    <td>
                      <Link to={path(c)} className="text-primary">
                        {identity(c)}
                      </Link>
                      {isClosed(c) && (
                        <span className="ml-2 text-xs text-muted-foreground">Closed</span>
                      )}
                    </td>
                    <td>{holder(c)}</td>
                    <td>{date(day90(c.opened_date))}</td>
                    <td>
                      {b?.status === 'completed' ? (
                        <>
                          <b className="text-income">✓ Bonus received</b>
                          {trackers.some((t) => t.b.id === b.id && t.lowBuffer) && (
                            <small className="block">Under $200 above target</small>
                          )}
                          {active.some((t) => t.b.id === b.id && t.risk) && (
                            <small className="block">Spend at risk</small>
                          )}
                        </>
                      ) : isClosed(c) ? (
                        '—'
                      ) : b?.status === 'in_progress' && b.spend_by_date < today ? (
                        'Review'
                      ) : (
                        b?.status.replaceAll('_', ' ') || '—'
                      )}
                    </td>
                    <td>
                      <Link to={path(c)} className="text-primary">
                        View card →
                      </Link>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </details>
      <footer className="ch-row">
        <small>Day 90 is a planning reminder. Check your offer for exact dates.</small>
        <button
          className="text-primary"
          onClick={() =>
            setView({
              title: 'Upcoming deadlines',
              body: (
                <>
                  {!deadlines.length && 'No upcoming deadlines.'}
                  {deadlines.map((d, i) => (
                    <Link
                      className="block border-t py-2 text-sm"
                      to={'/churning/' + d.cardId}
                      key={i}
                    >
                      <b>
                        {date(d.date)} · {d.label}
                      </b>
                      <br />
                      {d.cardName}
                    </Link>
                  ))}
                </>
              ),
            })
          }
        >
          Deadlines ({deadlines.length})
        </button>
        <button className="text-primary" aria-expanded={report} onClick={() => setReport(!report)}>
          {report ? 'Hide' : 'Show'} earnings report
        </button>
      </footer>
      {report && <ChurningMoneyCard />}
      {edit !== undefined && (
        <CardDialog
          open
          card={edit}
          prefill={cardPrefill}
          onOpenChange={(o) => {
            if (!o) {
              setEdit(undefined)
              setCardPrefill(undefined)
            }
          }}
        />
      )}
      {view && (
        <Dialog
          open
          onOpenChange={(o) => {
            if (!o) setView(null)
          }}
        >
          <DialogContent aria-describedby={undefined} className="max-h-[85dvh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>{view.title}</DialogTitle>
            </DialogHeader>
            {view.body}
          </DialogContent>
        </Dialog>
      )}
    </div>
  )
}
const suggestedPrograms = ['Amex MR', 'Chase UR', 'United', 'Hyatt']

function Points({ owners, household, hidden, hideSuggestion }: {
  owners: string[]
  household: boolean
  hidden: string[]
  hideSuggestion: (program: string) => void
}) {
  const [removing, setRemoving] = useState<{ program: string; balances: RewardPoints[] } | null>(null)
  const {
    data = [],
    isError,
    isLoading,
    refetch,
  } = useQuery({ queryKey: ['sb', 'rewards', 'points'], queryFn: fetchRewardPoints })
  const [dialog, setDialog] = useState<{
    point: RewardPoints | null
    initialHolder?: string
    initialProgram?: string
  } | null>(null)
  const columns = [...new Set([...owners, ...(household ? data.map((p) => p.holder) : [])])]
  const programs = [
    ...new Set([
      ...data.filter((p) => columns.includes(p.holder)).map((p) => p.program),
      ...suggestedPrograms.filter(name => !hidden.includes(name)),
    ]),
  ]
  return (
    <section className="ch-panel ch-points">
      <div className="ch-row">
        <h2>Points by program</h2>
        <button
          className="text-primary"
          onClick={() =>
            setDialog({ point: null, initialHolder: owners.length === 1 ? owners[0] : '' })
          }
        >
          + Program
        </button>
      </div>
      {isError ? (
        <button onClick={() => void refetch()}>Retry balances</button>
      ) : isLoading ? (
        'Loading…'
      ) : !programs.length ? (
        <p className="text-sm text-muted-foreground">Use + Program to add a points balance.</p>
      ) : (
        <div className="overflow-auto">
          <table>
            <thead>
              <tr>
                <th>Program</th>
                {columns.map((person) => (
                  <th key={person}>{person}</th>
                ))}
                <th><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {programs.map((program) => (
                <tr key={program}>
                  <td>{program}</td>
                  {columns.map((person) => {
                    const balances = data.filter(
                      (p) => p.program === program && p.holder === person,
                    )
                    return (
                      <td key={person}>
                        {balances.length ? (
                          balances.map((point) => (
                            <button
                              key={point.id}
                              className="block ml-auto font-semibold"
                              title={'Updated ' + date(point.last_updated)}
                              onClick={() => setDialog({ point })}
                            >
                              {Number(point.balance).toLocaleString()}
                            </button>
                          ))
                        ) : (
                          <button
                            className="text-primary"
                            aria-label={'Add ' + program + ' for ' + person}
                            onClick={() =>
                              setDialog({
                                point: null,
                                initialHolder: person,
                                initialProgram: program,
                              })
                            }
                          >
                            Add balance
                          </button>
                        )}
                      </td>
                    )
                  })}
                  <td>
                    <button
                      type="button"
                      aria-label={'Remove ' + program}
                      title={'Remove ' + program}
                      className="inline-flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                      onClick={() => setRemoving({
                        program,
                        balances: data.filter(p => p.program === program && columns.includes(p.holder)),
                      })}
                    >
                      <Trash2 size={15} aria-hidden />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <small className="ch-row">
        Manual balances
      </small>
      {removing && (
        <DeletePointsDialog
          {...removing}
          onClose={() => setRemoving(null)}
          onRemoved={() => {
            if (suggestedPrograms.includes(removing.program)) hideSuggestion(removing.program)
          }}
        />
      )}
      {dialog && <PointDialog {...dialog} onClose={() => setDialog(null)} />}
    </section>
  )
}
function trackingPanel(active: boolean) {
  return 'rounded-xl border p-3 ' + (active ? 'border-primary/50 bg-primary/5' : 'border-border bg-card')
}

/** Create / edit a card. Used by both the list and the detail page. */
export function CardDialog({
  open,
  onOpenChange,
  card,
  prefill,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  card: ChurnCard | null
  prefill?: Partial<ChurnCardInsert>
}) {
  const { data: accounts = [], isError, isLoading } = useCardAccounts(open)
  const { data: cards = [] } = useChurnCards()
  const [name, setName] = useState(card?.card_name ?? prefill?.card_name ?? '')
  const [issuer, setIssuer] = useState(card?.issuer ?? prefill?.issuer ?? '')
  const [last4, setLast4] = useState(card?.last4 ?? prefill?.last4 ?? '')
  const [last5, setLast5] = useState(card?.last5 ?? '')
  const [ownerName, setOwnerName] = useState(card?.owner_name ?? prefill?.owner_name ?? '')
  const [openedDate, setOpenedDate] = useState(card?.opened_date ?? '')
  const [annualFee, setAnnualFee] = useState(
    card?.annual_fee != null ? String(card.annual_fee) : '',
  )
  const [annualFeeDate, setAnnualFeeDate] = useState(card?.annual_fee_date ?? '')
  const [cancelBy, setCancelBy] = useState(card?.cancel_by_date ?? '')
  const [accountId, setAccountId] = useState<string>(card?.account_id ?? prefill?.account_id ?? '')
  const [notes, setNotes] = useState(card?.notes ?? '')
  const matchingMasks = accounts.filter((a) => a.mask && a.mask === last4.trim())
  const saveSetup = useSaveCardSetup()
  const bonuses = useChurnBonuses(card?.id ?? null)
  const active = (bonuses.data || []).filter(b => b.status === 'in_progress')
  const existing = active.length === 1 ? active[0] : undefined
  const [addBonus, setAddBonus] = useState(false)
  const [draft, setDraft] = useState<{ amount?: string; value?: string; start?: string; end?: string }>({})
  const track = !!existing || addBonus
  const amount = draft.amount ?? String(existing?.spend_required ?? '')
  const reward = draft.value ?? existing?.bonus_value ?? ''
  const start = draft.start ?? existing?.spend_start_date ?? openedDate
  const end = draft.end ?? existing?.spend_by_date ?? ''
  const invalid = track && (!start || !end || end < start || !/^\d+(\.\d{1,2})?$/.test(amount) || Number(amount) <= 0)
  const pending = saveSetup.isPending
  const [createManual, setCreateManual] = useState(false)
  const selected = accounts.find((a) => a.id === accountId)
  const linkedManual = !!selected?.plaid_account_id?.startsWith('manual:card:')
  const manual = createManual || linkedManual
  const original = accounts.find(a => a.id === card?.account_id)
  const manualBlocked = !!(card?.account_id && !original?.plaid_account_id?.startsWith('manual:card:')) ||
    (!!accountId && !linkedManual)
  const loadingBonus = !!card && (bonuses.isLoading || bonuses.isError)
  const conflict = selected && cardLinkConflict(selected, openedDate, last4.trim(), last5.trim())
  const claimed = new Map(
    cards.filter((c) => c.id !== card?.id && c.account_id).map((c) => [c.account_id, c.card_name]),
  )

  async function save() {
    if (pending || invalid || loadingBonus || conflict || (accountId && claimed.has(accountId))) return
    if (!name.trim()) {
      toast.error('Give the card a name.')
      return
    }
    const fee = annualFee.trim() === '' ? undefined : Number(annualFee)
    if (fee != null && (!Number.isFinite(fee) || fee < 0)) {
      toast.error('Annual fee must be a non-negative number.')
      return
    }
    const input: ChurnCardInsert = {
      card_name: name.trim(),
      issuer: issuer.trim() || null,
      last4: last4.trim() || null,
      last5: last5.trim() || null,
      owner_name: ownerName.trim() || null,
      opened_date: openedDate || null,
      annual_fee: fee ?? null,
      annual_fee_date: annualFeeDate || null,
      cancel_by_date: cancelBy || null,
      notes: notes.trim() || null,
      account_id: accountId || null,
    }
    // Create or update the card; the detail page reuses this dialog for edits.
    try {
      await saveSetup.mutateAsync({
        target: card?.id ?? null,
        expected_account: card?.account_id ?? null,
        fields: input,
        manual: createManual,
        offer: track && (!existing || Object.keys(draft).length > 0) ? {
          id: existing?.id ?? null,
          spend_required: Number(amount),
          spend_start_date: draft.start ?? existing?.spend_start_date ?? null,
          spend_by_date: end,
          bonus_value: reward.trim() || null,
        } : null,
      })
      toast.success(input.card_name + (card ? ' updated' : ' added'))
      onOpenChange(false)
    } catch (error) {
      const e = error as { code?: string; message?: string }
      toast.error(
        e.code === '23505'
          ? 'This account is already linked to another card.'
          : e.message || 'Could not save the card.',
      )
    }
  }

  return (
    <Dialog open={open} onOpenChange={v => { if (!pending) onOpenChange(v) }}>
      <DialogContent
        aria-describedby={undefined}
        className="max-h-[94dvh] sm:max-w-xl"
      >
        <DialogHeader>
          <DialogTitle>{card ? 'Edit card' : 'Add card'}</DialogTitle>
        </DialogHeader>
        <div className="grid min-h-0 grid-cols-2 gap-4 overflow-y-auto overscroll-contain px-1 py-2">
          <div className="col-span-2 space-y-1.5">
            <Label htmlFor="card-name">Card name *</Label>
            <Input
              id="card-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Sapphire Preferred"
              autoFocus
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="card-issuer">Issuer</Label>
            <Input
              id="card-issuer"
              value={issuer}
              onChange={(e) => setIssuer(e.target.value)}
              placeholder="e.g. Chase"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="card-last4">Last 4</Label>
            <Input
              id="card-last4"
              value={last4}
              onChange={(e) => setLast4(e.target.value)}
              inputMode="numeric"
              maxLength={4}
              placeholder="1234"
            />
            <p className="text-xs text-muted-foreground">
              Enter the digits printed on the card to verify the link.
            </p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="card-last5">Last 5</Label>
            <Input
              id="card-last5"
              value={last5}
              onChange={(e) => setLast5(e.target.value)}
              inputMode="numeric"
              maxLength={5}
              placeholder="12345"
            />
            <p className="text-xs text-muted-foreground">
              Plaid only exposes 4 — enter the 5th digit once, manually.
            </p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="card-owner">Owner (full name)</Label>
            <Input
              id="card-owner"
              value={ownerName}
              onChange={(e) => setOwnerName(e.target.value)}
              placeholder="e.g. Daniel"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="card-opened">Opened date</Label>
            <Input
              id="card-opened"
              type="date"
              value={openedDate}
              onChange={(e) => setOpenedDate(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="card-account">Linked account</Label>
            <select
              id="card-account" disabled={manual}
              value={accountId}
              onChange={(e) => setAccountId(e.target.value)}
              className="h-10 w-full rounded-md border border-border bg-card px-3 text-sm text-foreground focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
            >
              <option value="">{createManual ? 'Create manual account' : 'Not linked'}</option>
              {accountId && !selected && (
                <option value={accountId}>
                  {isLoading ? 'Loading linked account…' : 'Linked account unavailable'}
                </option>
              )}
              {accounts
                .filter((a) => a.plaid_item_id || a.plaid_account_id?.startsWith('manual:card:') || a.id === accountId)
                .map((a) => (
                  <option key={a.id} value={a.id} disabled={claimed.has(a.id)}>
                    {cardAccountLabel(a)}
                    {claimed.has(a.id) && ' · Linked to ' + claimed.get(a.id)}
                  </option>
                ))}
            </select>
            {selected && <p className="text-xs break-words">{cardAccountLabel(selected)}</p>}
            {isError && <p role="alert">Could not load account history.</p>}
            {conflict && (
              <p role="alert" className="text-sm text-destructive">
                {conflict}
              </p>
            )}
            {matchingMasks.length > 1 && (
              <p className="text-xs text-amber-700">
                {matchingMasks.length} accounts share these digits. Check the owner and account name
                before linking.
              </p>
            )}
          </div>
          <div className="col-span-2 space-y-3">
            <div className={trackingPanel(manual)}>
              <label className="flex items-start gap-3">
                <Checkbox className="mt-0.5" checked={manual} disabled={manualBlocked || subPreview}
                  onCheckedChange={checked => {
                    if (!checked) {
                      setCreateManual(false)
                      setAccountId('')
                    } else if (original) setAccountId(original.id)
                    else setCreateManual(true)
                  }} />
                <span>
                  <span className="block text-sm font-semibold">Enable manual transaction tracking</span>
                  <span className="block mt-1 text-xs text-muted-foreground">
                    {manualBlocked ? 'Unlink the bank account and save first to switch to manual tracking.'
                      : original && !manual ? 'Saving will unlink this account. Its transactions will be kept.'
                      : 'Add purchases or import CSVs without Plaid. Qualifying spend updates your signup bonus.'}
                  </span>
                </span>
              </label>
            </div>
            <div className={trackingPanel(track)}>
              {loadingBonus ? <p role="status">{bonuses.isError ? 'Could not load bonuses. Reopen the card to retry.' : 'Loading bonuses…'}</p>
                : existing ? <p className="text-sm font-semibold">Edit tracker · {existing.description}</p>
                : <label className="flex items-start gap-3">
                    <Checkbox className="mt-0.5" checked={addBonus} disabled={subPreview}
                      onCheckedChange={v => setAddBonus(v === true)} />
                    <span>
                      <span className="block text-sm font-semibold">{active.length ? 'Add another signup bonus tracker' : 'Add signup bonus tracker'}</span>
                      <span className="block mt-1 text-xs text-muted-foreground">Track qualifying spend, the deadline and the reward.</span>
                    </span>
                  </label>}
              {track && <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="space-y-1 text-sm">Spend required ($) *
                  <Input inputMode="decimal" placeholder="4000" value={amount}
                    onChange={e => setDraft({ ...draft, amount: e.target.value })} />
                </label>
                <label className="space-y-1 text-sm">Bonus value
                  <Input placeholder="e.g. 60,000 points" value={reward}
                    onChange={e => setDraft({ ...draft, value: e.target.value })} />
                </label>
                <label className="space-y-1 text-sm">Spend start *
                  <Input type="date" value={start} onChange={e => setDraft({ ...draft, start: e.target.value })} />
                </label>
                <label className="space-y-1 text-sm">Spend by *
                  <Input type="date" min={start || undefined} value={end} onChange={e => setDraft({ ...draft, end: e.target.value })} />
                </label>
                {end && end < start && <p className="col-span-full text-sm text-destructive" role="alert">Deadline must be on or after {start}. Check the year.</p>}
                {end && end >= start && end < toISODate(new Date()) && <p className="col-span-full text-xs">This deadline has passed. The offer will appear under Past cards.</p>}
                {!manual && !accountId && <p className="col-span-full text-xs">Enable manual tracking or link an account to calculate spend.</p>}
              </div>}
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="card-fee">Annual fee ($)</Label>
            <Input
              id="card-fee"
              inputMode="decimal"
              value={annualFee}
              onChange={(e) => setAnnualFee(e.target.value)}
              placeholder="0"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="card-fee-date">Fee date</Label>
            <Input
              id="card-fee-date"
              type="date"
              value={annualFeeDate}
              onChange={(e) => setAnnualFeeDate(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="card-cancel">Cancel by</Label>
            <Input
              id="card-cancel"
              type="date"
              value={cancelBy}
              onChange={(e) => setCancelBy(e.target.value)}
            />
          </div>
          <div className="col-span-2 space-y-1.5">
            <Label htmlFor="card-notes">Notes</Label>
            <Input
              id="card-notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. downgrade to no-fee after year 1"
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={pending}>
            Cancel
          </Button>
          <Button onClick={save} disabled={pending || invalid || loadingBonus || !!conflict || claimed.has(accountId)}>
            {pending ? 'Saving…' : card ? 'Save' : 'Add card'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
