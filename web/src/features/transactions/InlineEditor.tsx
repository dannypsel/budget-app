import { useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Anchor } from '@radix-ui/react-popover'
import { ArrowRightLeft, Check, ChevronDown, ChevronRight, Flag, Plus, X } from 'lucide-react'
import { Popover, PopoverContent } from '@/components/ui/popover'
import { CategoryIcon } from '@/components/finance/CategoryIcon'
import { categoryForest, categoryPath, type CategoryNode } from '@/lib/categoryTree'
import { transferAccount, transferLabel } from '@/lib/transferRoute'
import { cn } from '@/lib/utils'
import {
  displayName, hasSplits, isTransfer, txnTags, USER_FLAG_COLORS, USER_FLAGS,
  type Account, type Category, type Tag, type Transaction,
} from '@/types/domain'

interface EditorProps {
  txn: Transaction
  field: string
  display: ReactNode
  transactions: Transaction[]
  accounts: Account[]
  categories: Category[]
  onEdit: (txn: Transaction, patch: Partial<Transaction>) => void
  onCreateCategory: (name: string, txn: Transaction) => void
  onDetails: (txn: Transaction) => void
  onTransfer: (txn: Transaction, account: Account) => void
}

const labels: Record<string, string> = {
  date: 'Date', category: 'Category', payee: 'Payee', customTags: 'Tags', notes: 'Notes', flag: 'Flag',
}

// Mount only the active editor. In particular, never compute suggestions for every row.
export function InlineEditor(props: EditorProps) {
  const { txn, field, display, onDetails } = props
  const [editing, setEditing] = useState(false)
  const host = useRef<HTMLDivElement>(null)
  const label = labels[field] + ' for ' + displayName(txn)

  const done = useRef(false)
  function close(step?: number, change?: () => void) {
    if (done.current) return
    done.current = true
    change?.()
    setEditing(false)
    if (step === undefined) return
    const cell = host.current
    const table = cell?.closest('table') ?? cell?.parentElement
    const cells = step ? [...(table?.querySelectorAll<HTMLElement>('[data-register-cell]') ?? [])] : []
    const target = cell && step ? cells[cells.indexOf(cell) + step] : cell
    requestAnimationFrame(() => {
      if (document.activeElement !== document.body) return
      const button = target?.querySelector('button')
      if (step && button && !button.hasAttribute('data-split')) button.click()
      else button?.focus({ preventScroll: true })
    })
  }

  return (
    <div ref={host} data-register-cell={field} className="min-w-0" onClick={e => e.stopPropagation()}>
      {editing ? <ActiveEditor {...props} label={label} close={close} /> : (
        <button
          type="button"
          className="group/edit flex min-h-6 w-full min-w-0 items-center justify-between gap-1 rounded px-1 text-left hover:bg-muted focus-visible:ring-2 focus-visible:ring-primary"
          aria-label={label}
          data-split={field === 'category' && hasSplits(txn) ? '' : undefined}
          onClick={() => {
            if (field === 'category' && hasSplits(txn)) return onDetails(txn)
            done.current = false
            setEditing(true)
          }}
        >
          <span className="min-w-0 truncate">{display}</span>
          {field === 'category' && !hasSplits(txn) &&
            <ChevronDown aria-hidden size={13} className="shrink-0 text-muted-foreground opacity-50 group-hover/edit:opacity-100" />}
        </button>
      )}
    </div>
  )
}

interface Choice {
  label: string
  section?: string
  icon?: ReactNode
  selected?: boolean
  depth?: number
  expanded?: boolean
  toggle?: () => void
  select: (step?: number) => void
}

const lower = (s: string) => s.toLocaleLowerCase()
function ActiveEditor(props: EditorProps & { label: string; close: (step?: number, change?: () => void) => void }) {
  const { txn, field, label, accounts, transactions, categories, onEdit, onTransfer, onDetails, onCreateCategory, close: finish } = props
  const category = field === 'category'
  const payee = field === 'payee'
  const tags = field === 'customTags'
  const date = field === 'date'
  const plain = date || field === 'notes'
  const transfer = isTransfer(txn)
  const initial = date ? txn.effective_date : payee ? displayName(txn) :
    category ? transfer ? transferLabel(txn) : txn.categories?.name ?? 'Uncategorized' :
      field === 'notes' ? txn.notes ?? '' : ''
  const [value, setValue] = useState(initial)
  const [typed, setTyped] = useState(false)
  const query = typed ? lower(value.trim()) : ''
  const [index, setIndex] = useState(-1)
  const [expanded, setExpanded] = useState(new Set<string>())
  const [chosen, setChosen] = useState(() => txnTags(txn))
  const anchor = useRef<HTMLDivElement>(null)
  const id = useId()

  const suggestions = useMemo(() => {
    const counts = new Map<string, number>()
    const names = new Set<string>()
    const tagMap = new Map<string, Tag>()
    for (const row of transactions) {
      if (category && row.category_id && !isTransfer(row) && !hasSplits(row))
        counts.set(row.category_id, (counts.get(row.category_id) ?? 0) + 1)
      if (payee) names.add(displayName(row))
      if (tags) for (const tag of txnTags(row)) tagMap.set(lower(tag.name), tag)
    }
    const active = category ? categories.filter(c => c.is_active !== false && lower(c.name) !== 'uncategorized') : []
    return {
      byId: new Map(categories.map(c => [c.id, c])),
      popular: active.filter(c => counts.has(c.id)).sort((a, b) => counts.get(b.id)! - counts.get(a.id)!).slice(0, 5),
      tree: categoryForest(active),
      payees: [...names].sort(),
      tags: tagMap,
    }
  }, [categories, transactions, category, payee, tags])

  function edit(patch: Partial<Transaction>, step?: number) {
    finish(step, () => onEdit(txn, patch))
  }

  function commit(step?: number) {
    if (payee && value.trim() && value.trim() !== initial) return edit({ merchant_name: value.trim() }, step)
    if (date && value && value !== initial) return edit({ effective_date: value }, step)
    if (field === 'notes' && value !== initial) return edit({ notes: value.trim() || null }, step)
    if (tags && (chosen.length !== txnTags(txn).length || chosen.some((tag,i) => tag.id !== txnTags(txn)[i]?.id)))
      return edit({ transaction_tags: chosen.map(tag => ({ tag_id: tag.id, tags: tag })) }, step)
    finish(step)
  }

  function toggle(key: string) {
    setExpanded(prev => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
    setIndex(-1)
  }

  const options: Choice[] = []
  if (category) {
    function addCategory(c: Category, section: string, depth = 0, branch = false) {
      const path = categoryPath(c, suggestions.byId, ':')
      if (query && !lower(path).includes(query)) return
      options.push({
        label: query || section === 'Most Used Categories' ? path : c.name,
        section, depth: query ? 0 : depth,
        icon: <CategoryIcon size={21} category={c} className="shrink-0" />,
        selected: c.id === txn.category_id,
        toggle: branch && !query ? () => toggle(c.id) : undefined,
        expanded: expanded.has(c.id),
        select: step => c.id === txn.category_id ? finish(step) : edit({ category_id: c.id, categories: c }, step),
      })
    }

    function visit(node: CategoryNode) {
      addCategory(node.category, 'All Categories', node.depth, node.children.length > 0)
      if (query || expanded.has(node.category.id)) node.children.forEach(visit)
    }

    if (!transfer) {
      if (!query) suggestions.popular.forEach(c => addCategory(c, 'Most Used Categories'))
      suggestions.tree.forEach(visit)
      if (!txn.is_reimbursement && 'uncategorized'.includes(query)) options.push({
        label: 'Uncategorized', section: 'All Categories', selected: !txn.category_id,
        select: step => txn.category_id ? edit({ category_id: null, categories: null }, step) : finish(step),
      })
    } else {
      options.push({ label: 'View or unlink transfer', select: () => finish(undefined, () => onDetails(txn)) })
    }

    const destinations = txn.hidden || txn.is_reimbursement ? [] :
      accounts.filter(a => a.id !== txn.account_id && a.is_active !== false)
    if (!query && !transfer && destinations.length) options.push({
      label: suggestions.tree.some(n => lower(n.category.name) === 'transfer') ? 'Transfer to account' : 'Transfer',
      icon: <ArrowRightLeft size={16} />, select: () => toggle('destinations'),
      toggle: () => toggle('destinations'), expanded: expanded.has('destinations'),
    })
    if (query || transfer || expanded.has('destinations')) {
      for (const account of destinations) {
        const name = transferAccount(account)
        if (![name, account.name, account.official_name, account.mask, 'Transfer:' + name].some(s => s && lower(s).includes(query))) continue
        options.push({
          section: 'Transfer', label: 'Transfer:' + name + (account.mask && !name.includes(account.mask) ? ' •' + account.mask : ''),
          icon: <ArrowRightLeft size={15} className="shrink-0" />,
          select: () => finish(undefined, () => onTransfer(txn, account)),
        })
      }
    }

    if (query && !transfer && !categories.some(c => lower(c.name) === query) && !['uncategorized','transfer'].includes(query)) {
      options.push({
        label: 'Create “' + value.trim() + '”', icon: <Plus size={16} />,
        select: () => finish(undefined, () => onCreateCategory(value.trim(), txn)),
      })
    }
    if (query) options.push({ label: 'See All Categories', select: () => { setValue(''); setTyped(false); setIndex(-1) } })
  } else if (payee) {
    for (const name of suggestions.payees.filter(n => lower(n).includes(query)).slice(0, 50)) {
      options.push({
        label: name, selected: name === initial,
        select: step => name === initial ? finish(step) : edit({ merchant_name: name }, step),
      })
    }
  } else if (tags) {
    function addTag(tag: Tag) {
      const selected = chosen.some(item => item.id === tag.id)
      options.push({
        label: tag.name, selected,
        select: () => {
          setChosen(selected ? chosen.filter(item => item.id !== tag.id) : [...chosen, tag])
          setValue('')
          setIndex(-1)
        },
      })
    }
    const known = new Map(suggestions.tags)
    for (const tag of chosen) known.set(lower(tag.name), tag)
    for (const [name, tag] of known) if (name.includes(query)) addTag(tag)
    if (query && !known.has(query)) {
      options.push({
        label: 'Create “' + value.trim() + '”', icon: <Plus size={16} />,
        select: () => {
          setChosen([...chosen, { id: 'local-' + crypto.randomUUID(), name: value.trim(), color: '#008C89' }])
          setValue('')
          setIndex(-1)
        },
      })
    }
  } else if (field === 'flag') {
    for (const flag of [null, ...USER_FLAGS]) {
      const name = flag ? flag[0] + lower(flag.slice(1)) : 'None'
      if (lower(name).includes(query)) options.push({
        label: name, selected: flag === (txn.user_flag ?? null),
        icon: flag ? <Flag size={16} fill={USER_FLAG_COLORS[flag]} color={USER_FLAG_COLORS[flag]} /> : <X size={16} />,
        select: step => edit({ user_flag: flag }, step),
      })
    }
  }

  function keyDown(e: KeyboardEvent<HTMLInputElement>) {
    e.stopPropagation()
    if (e.nativeEvent.isComposing) return
    const active = options[index]
    if (e.key === 'Escape') {
      e.preventDefault()
      finish(0)
    } else if (e.key === 'Tab' || e.key === 'Enter') {
      e.preventDefault()
      const step = e.key === 'Enter' ? 0 : e.shiftKey ? -1 : 1
      if (active && (!tags || !step)) active.select(step)
      else if (!step && query && (category || tags || field === 'flag')) {
        const match = options.find(o => lower(o.label) === query) ??
          options.find(o => o.section || tags || field === 'flag')
        match?.select(0)
      } else commit(step)
    } else if (!plain && options.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault()
      const next = e.key === 'ArrowDown' ? (index + 1) % options.length :
        index <= 0 ? options.length - 1 : index - 1
      setIndex(next)
      document.getElementById(id + '-' + next)?.scrollIntoView({ block: 'nearest' })
    } else if (active?.toggle && ((e.key === 'ArrowRight' && !active.expanded) || (e.key === 'ArrowLeft' && active.expanded))) {
      e.preventDefault()
      active.toggle()
    }
  }

  const editor = (
    <div ref={anchor} className="relative">
      <input autoFocus type={date ? 'date' : 'text'} value={value}
        className="h-7 w-full min-w-0 rounded border border-primary bg-background px-1 text-sm text-foreground outline-none ring-1 ring-primary"
        aria-label={label}
        placeholder={tags ? 'Find or add tag' : labels[field]}
        autoComplete="off"
        {...(!plain && { role: 'combobox', 'aria-controls': id, 'aria-expanded': true, 'aria-activedescendant': index >= 0 ? id + '-' + index : undefined })}
        onFocus={e => { if (!date && !typed) e.currentTarget.select() }}
        onChange={e => { setTyped(true); setValue(e.target.value); setIndex(-1) }}
        onKeyDown={keyDown}
        onBlur={plain ? () => commit() : undefined}
      />
    </div>
  )
  if (plain) return editor
  return (
    <Popover open onOpenChange={open => { if (!open) commit() }}>
      <Anchor asChild>{editor}</Anchor>
      <PopoverContent align="start" collisionPadding={8} className="w-72 overflow-hidden p-1"
        onOpenAutoFocus={e => e.preventDefault()}
        onCloseAutoFocus={e => e.preventDefault()}
        onEscapeKeyDown={e => { e.preventDefault(); finish(0) }}
        onInteractOutside={e => { if (anchor.current?.contains(e.target as Node)) e.preventDefault() }}
        onMouseDown={e => e.preventDefault()}>
        <div role="listbox" id={id} aria-label={labels[field]} aria-multiselectable={tags}
          className="overflow-y-auto overscroll-contain" style={{ maxHeight: 'min(20rem, calc(var(--radix-popover-content-available-height) - 3rem))' }}>
          {options.map((o, i) => (
            <div key={i}>
              {o.section && options[i - 1]?.section !== o.section &&
                <p className="px-2 pb-1 pt-2 text-xs font-semibold text-muted-foreground">{o.section}</p>}
              <div className={cn('flex items-center rounded-md text-sm hover:bg-muted', index === i && 'bg-muted')}>
                <button type="button" role="option" aria-selected={!!o.selected} id={id + '-' + i}
                  className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-left"
                  style={{ paddingLeft: 8 + (o.depth ?? 0) * 16 }} onClick={() => o.select(0)}>
                  {o.icon}<span className="min-w-0 flex-1 break-words">{o.label}</span>
                  {o.selected && <Check size={15} className="shrink-0 text-primary" />}
                </button>
                {o.toggle && <button type="button" className="rounded p-2 hover:bg-accent" aria-expanded={o.expanded}
                  aria-label={(o.expanded ? 'Collapse ' : 'Expand ') + o.label} onClick={o.toggle}>
                  {o.expanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                </button>}
              </div>
            </div>
          ))}
          {!options.length && <p className="p-2 text-sm text-muted-foreground">{tags ? 'Type to create a tag' : payee ? 'Enter to use this payee' : 'No matches'}</p>}
        </div>
        {tags && <button type="button" className="mt-1 w-full rounded bg-primary py-1 text-sm text-primary-foreground" onClick={() => commit(0)}>Done · {chosen.length}</button>}
      </PopoverContent>
    </Popover>
  )
}
