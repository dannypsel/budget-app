import { ArrowDown, ArrowUp, EllipsisVertical } from 'lucide-react'
import { useState } from 'react'
import {
  Dialog,
  DialogTitle,
  DialogDescription,
  DialogContent,
  DialogTrigger,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from '@/components/ui/dropdown-menu'

const labels: Record<string, string> = {
  Activity: 'Recent transactions',
  Review: 'Review transactions',
  Categories: 'Top spending categories',
  Deadlines: 'Card deadlines',
}
export function reorder(ids: string[], index: number, offset: number) {
  const next = [...ids]
  if (index >= 0 && index < ids.length && index + offset >= 0 && index + offset < ids.length)
    next.splice(index + offset, 0, ...next.splice(index, 1))
  return next
}
type Props = { ids: string[]; save: (ids: string[]) => void }
export function WidgetActions({ id, ids, save }: { id: string } & Props) {
  const i = ids.indexOf(id)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={labels[id] + ' options'}
        className="absolute right-1 top-1 rounded-lg p-1 hover:bg-muted"
      >
        <EllipsisVertical size={17} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem disabled={!i} onSelect={() => save(reorder(ids, i, -1))}>
          Move up
        </DropdownMenuItem>
        <DropdownMenuItem disabled={i === ids.length - 1} onSelect={() => save(reorder(ids, i, 1))}>
          Move down
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => save(ids.filter((k) => k !== id))}>
          Hide from dashboard
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
export function CustomizeWidgets({ ids, save }: Props) {
  const [draft, setDraft] = useState(ids)
  const [open, setOpen] = useState(false)
  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        setOpen(v)
        if (v) setDraft(ids)
      }}
    >
      <DialogTrigger className="font-semibold text-primary">Customize dashboard</DialogTrigger>
      <DialogContent>
        <DialogTitle>Customize dashboard</DialogTitle>
        <DialogDescription>
          Choose what appears beside Accounts and move the cards into reading order in your account.
        </DialogDescription>
        {[...draft, ...Object.keys(labels).filter((x) => !draft.includes(x))].map((id, i) => (
          <div key={id} className="flex gap-2 items-center border-b py-2 text-sm">
            <label className="flex items-center flex-1 gap-3">
              <input
                type="checkbox"
                checked={draft.includes(id)}
                onChange={(e) =>
                  setDraft(e.target.checked ? [...draft, id] : draft.filter((k) => k !== id))
                }
              />
              {labels[id] ?? id}
            </label>
            <Button
              size="icon"
              variant="ghost"
              aria-label={'Move ' + labels[id] + ' up'}
              disabled={!i || i >= draft.length}
              onClick={() => setDraft(reorder(draft, i, -1))}
            >
              <ArrowUp size={18} />
            </Button>
            <Button
              size="icon"
              variant="ghost"
              aria-label={'Move ' + labels[id] + ' down'}
              disabled={i >= draft.length - 1}
              onClick={() => setDraft(reorder(draft, i, 1))}
            >
              <ArrowDown size={18} />
            </Button>
          </div>
        ))}
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button
            onClick={() => {
              save(draft)
              setOpen(false)
            }}
          >
            Save changes
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
