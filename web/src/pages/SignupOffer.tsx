import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogHeader,
  DialogTitle,
  DialogContent,
  DialogFooter,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { useCreateChurnBonus, useCreateChurnCard, useUpdateChurnCard } from '@/data/hooks'
import { subPreview } from '@/data/subPreview'
import { cardLinkConflict } from '@/lib/cardLinks'
import { parseLocalDate, toISODate } from '@/lib/dates'
import type { Feed } from '@/lib/subTrackers'
import type { ChurnCard } from '@/types/domain'

export type Setup = { card?: ChurnCard; feed?: Feed }
export function SignupOffer({ card, feed, close }: Setup & { close: () => void }) {
  const [opened, setOpened] = useState(card?.opened_date || '')
  const [due, setDue] = useState('')
  const [offer, setOffer] = useState('')
  const [amount, setAmount] = useState('')
  const [owner, setOwner] = useState(card?.owner_name || '')
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(card)
  const add = useCreateChurnCard(),
    edit = useUpdateChurnCard(),
    bonus = useCreateChurnBonus()
  const busy = add.isPending || edit.isPending || bonus.isPending
  const conflict = feed && cardLinkConflict(feed, opened, card?.last4 || '', card?.last5 || '')
  const digits = card?.last4 || feed?.mask
  const product = card?.card_name.split(' — ')[0] || feed?.official_name || feed?.name || ''
  const today = toISODate(new Date())
  async function submit() {
    if (
      busy ||
      conflict ||
      !owner.trim() ||
      !offer.trim() ||
      !opened ||
      !due ||
      due < opened ||
      !(Number(amount) > 0)
    )
      return
    setError('')
    let current = saved
    let savedCard = false
    try {
      const fields = { opened_date: opened, owner_name: owner.trim() }
      if (!current && feed) {
        current = await add.mutateAsync({
          ...fields,
          card_name: product + ' — ' + owner.trim(),
          account_id: feed.id,
          last4: feed.mask,
        })
        setSaved(current)
      } else if (current) await edit.mutateAsync({ id: current.id, patch: fields })
      if (!current) return
      savedCard = true
      await bonus.mutateAsync({
        card_id: current.id,
        description: 'Signup bonus',
        bonus_value: offer.trim(),
        spend_required: Number(amount),
        spend_start_date: opened,
        spend_by_date: due,
        status: 'in_progress',
      })
      toast.success(due < today ? 'Offer saved in Past cards' : 'Signup bonus added')
      close()
    } catch (e) {
      setError(
        (e as { code?: string }).code === '23505'
          ? 'That account already has a card. Refresh to see the current link.'
          : savedCard
            ? 'Card saved. Retry the offer.'
            : 'Could not finish setup. Check the card details and retry.',
      )
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v && !busy) close()
      }}
    >
      <DialogContent
        aria-describedby={undefined}
        className="max-h-[90dvh] overflow-y-auto sm:max-w-md"
      >
        <DialogHeader>
          <DialogTitle>Set up signup bonus</DialogTitle>
        </DialogHeader>
        <div className="rounded-lg bg-muted p-3 text-sm">
          <b>
            {product} · •{digits || '••••'}
          </b>
          <p>
            {feed?.name} {feed?.firstPosted && ' · First posted ' + feed.firstPosted}
          </p>
        </div>
        <form
          className="grid gap-4 text-sm"
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
        >
          <label>
            Cardholder
            <Input required value={owner} onChange={(e) => setOwner(e.target.value)} />
          </label>
          <label>
            Opening date
            <Input
              required
              type="date"
              max={today}
              value={opened}
              onChange={(e) => {
                setOpened(e.target.value)
                setDue('')
              }}
            />
          </label>
          {conflict && (
            <p role="alert" className="text-destructive">
              {conflict}
            </p>
          )}
          <label>
            Signup offer
            <Input
              required
              placeholder="Points, miles or cash back"
              value={offer}
              onChange={(e) => setOffer(e.target.value)}
            />
          </label>
          <label>
            Required spend ($)
            <Input
              required
              type="number"
              inputMode="decimal"
              step="0.01"
              min="0.01"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </label>
          <div>
            <label>
              Spend by
              <Input
                type="date"
                required
                min={opened}
                value={due}
                onChange={(e) => setDue(e.target.value)}
              />
            </label>
            <div className="mt-2 flex gap-2">
              {[90, 120, 180].map((n) => (
                <Button
                  key={n}
                  size="sm"
                  variant="outline"
                  type="button"
                  disabled={!opened}
                  onClick={() => {
                    const d = parseLocalDate(opened)
                    d.setDate(d.getDate() + n)
                    setDue(toISODate(d))
                  }}
                >
                  +{n} days
                </Button>
              ))}
            </div>
          </div>
          <p className="text-xs text-muted-foreground">
            Check the exact deadline on your offer.{' '}
            {subPreview && 'This preview saves card and bonus edits only in this browser.'}
          </p>
          {error && (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="ghost" disabled={busy} onClick={close}>
              Cancel
            </Button>
            <Button disabled={busy || !!conflict || !owner.trim() || !offer.trim()}>
              {busy ? 'Saving…' : 'Save tracker'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
