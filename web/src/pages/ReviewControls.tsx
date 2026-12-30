import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, Flag, Plus, Search, X } from 'lucide-react'
import { useCategories } from '@/data/hooks'
import {
  fetchTags,
  addTxnTagByName,
  removeTxnTag,
  setTxnFlag,
} from '@/data/txnExtras'
import { setExcludeFromReports, setExcludeFromTotals } from '@/data/transactions'
import {
  USER_FLAGS,
  USER_FLAG_COLORS,
  txnTags,
  hasSplits,
  isTransfer,
  type Transaction,
} from '@/types/domain'
import { TAG_PALETTE } from '@/lib/tagColors'

export function ReviewControls({
  txn,
  recent,
  busy,
  save,
  pick,
  more,
}: {
  txn: Transaction
  recent: Transaction[]
  busy: boolean
  save: (write: () => Promise<void>) => Promise<boolean>
  pick: (id: string | null) => void
  more: () => void
}) {
  const qc = useQueryClient()
  const { data: categories = [] } = useCategories()
  const { data: tags = [], isError } = useQuery({ queryKey: ['sb', 'tags'], queryFn: fetchTags })
  const [panel, setPanel] = useState<'flags' | 'categories' | 'tags' | null>(null)
  const [search, setSearch] = useState('')
  const [tag, setTag] = useState('')
  const [note, setNote] = useState(txn.user_flag_note ?? '')
  const selected = txnTags(txn)
  const assigned = txn.user_flag
  const special = hasSplits(txn) || isTransfer(txn)
  const counts = new Map<string, number>()
  for (const t of recent)
    if (t.category_id) counts.set(t.category_id, (counts.get(t.category_id) ?? 0) + 1)
  const ranked = [...categories].sort(
    (a, b) =>
      Number(b.id === txn.category_id) - Number(a.id === txn.category_id) ||
      (counts.get(b.id) ?? 0) - (counts.get(a.id) ?? 0),
  )
  const choices =
    panel === 'categories'
      ? ranked.filter((c) => c.name.toLowerCase().includes(search.toLowerCase()))
      : ranked.slice(0, 5)
  const toggle = (name: typeof panel) => setPanel(panel === name ? null : name)
  async function attach(name: string) {
    if (!name.trim()) return
    if (
      await save(async () => {
        await addTxnTagByName(txn.id, name, TAG_PALETTE[selected.length % TAG_PALETTE.length])
        await qc.invalidateQueries({ queryKey: ['sb', 'tags'] })
      })
    )
      setTag('')
  }
  return (
    <fieldset className="review-controls" disabled={busy} aria-label="Transaction settings">
      <div className="review-tools">
        <button aria-expanded={panel === 'flags'} onClick={() => toggle('flags')}>
          <Flag
            size={16}
            color={assigned ? USER_FLAG_COLORS[assigned] : undefined}
            fill={assigned ? USER_FLAG_COLORS[assigned] : 'none'}
          />
          Flag
        </button>
        <span>Exclude</span>
        <button
          aria-pressed={txn.exclude_from_totals}
          disabled={isTransfer(txn)}
          onClick={() => void save(() => setExcludeFromTotals(txn.id, !txn.exclude_from_totals))}
        >
          {txn.exclude_from_totals && <Check size={14} />}Totals
        </button>
        <button
          aria-pressed={!!txn.exclude_from_reports}
          onClick={() => void save(() => setExcludeFromReports(txn.id, !txn.exclude_from_reports))}
        >
          {txn.exclude_from_reports && <Check size={14} />}Reports
        </button>
      </div>
      {panel === 'flags' && (
        <div className="review-colors">
          {USER_FLAGS.map((f) => (
            <button
              key={f}
              aria-label={f.toLowerCase() + ' flag'}
              aria-pressed={assigned === f}
              onClick={() => void save(() => setTxnFlag(txn.id, f, note || null))}
            >
              <span style={{ background: USER_FLAG_COLORS[f] }}>
                {assigned === f && <Check size={15} />}
              </span>
            </button>
          ))}
          {assigned && (
            <>
              <button
                aria-label="Clear flag"
                onClick={async () => {
                  if (await save(() => setTxnFlag(txn.id, null, null))) setNote('')
                }}
              >
                <X size={17} />
              </button>
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  void save(() => setTxnFlag(txn.id, assigned, note || null))
                }}
              >
                <input
                  aria-label="Flag note"
                  placeholder="Flag note"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />
                <button>Save note</button>
              </form>
            </>
          )}
        </div>
      )}
      <div className="review-group">
        <h3>Category</h3>
        <div className="review-chips">
          {special ? (
            <button onClick={more}>
              {isTransfer(txn) ? 'Transfer' : 'Split transaction'} · Details
            </button>
          ) : (
            <>
              {panel === 'categories' && (
                <input
                  autoFocus
                  aria-label="Search categories"
                  placeholder="Search categories"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              )}
              <button aria-pressed={!txn.category_id} onClick={() => pick(null)}>
                {!txn.category_id && <Check size={14} />}Uncategorized
              </button>
              {choices.map((c) => (
                <button
                  key={c.id}
                  aria-pressed={txn.category_id === c.id}
                  onClick={() => {
                    pick(c.id)
                    setPanel(null)
                    setSearch('')
                  }}
                >
                  {txn.category_id === c.id && <Check size={14} />}
                  {c.name}
                </button>
              ))}
              <button aria-expanded={panel === 'categories'} onClick={() => toggle('categories')}>
                <Search size={14} />
                {panel === 'categories' ? 'Less' : 'More'}
              </button>
            </>
          )}
        </div>
      </div>
      <div className="review-group">
        <div className="review-tag-title">
          <h3>Tags</h3>
          <button aria-label="Add tags" aria-expanded={panel === 'tags'} onClick={() => toggle('tags')}>
            {panel === 'tags' ? <X size={17} /> : <Plus size={17} />}
          </button>
        </div>
        <div className="review-chips">
          {selected.map((t) => (
            <button
              key={t.id}
              aria-label={'Remove ' + t.name}
              aria-pressed="true"
              onClick={() => void save(() => removeTxnTag(txn.id, t.id))}
            >
              {t.name}
              <X size={14} />
            </button>
          ))}
          {tags
            .filter((t) => !selected.some((s) => s.id === t.id))
            .slice(0, panel === 'tags' ? undefined : 3)
            .map((t) => (
              <button key={t.id} onClick={() => void attach(t.name)}>
                {t.name}
              </button>
            ))}
          {!selected.length && !tags.length && panel !== 'tags' && (
            <button onClick={() => toggle('tags')}>Add a tag</button>
          )}
        </div>
        {panel === 'tags' && (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              void attach(tag)
            }}
          >
            <input
              autoFocus
              placeholder="New tag"
              aria-label="New tag"
              value={tag}
              onChange={(e) => setTag(e.target.value)}
            />
            <button disabled={!tag.trim()}>Add</button>
          </form>
        )}
        {isError && <small>Could not load saved tags.</small>}
      </div>
    </fieldset>
  )
}
