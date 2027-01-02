import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { deleteRewardPoints } from '@/data/discretionary'
import type { RewardPoints } from '@/types/domain'

export function DeletePointsDialog({ program, balances, onClose, onRemoved }: {
  program: string
  balances: RewardPoints[]
  onClose: () => void
  onRemoved: () => void
}) {
  const client = useQueryClient()
  const [ids, setIds] = useState(() => balances.map(p => p.id))
  const empty = balances.length === 0
  const remove = useMutation({
    mutationFn: async () => {
      if (!empty) await deleteRewardPoints(program, ids)
    },
    onSuccess: async () => {
      if (ids.length === balances.length) onRemoved()
      if (!empty) await client.invalidateQueries({ queryKey: ['sb', 'rewards', 'points'] })
      toast.success(empty ? program + ' removed from Points by program' : ids.length === 1 ? 'Balance deleted' : 'Balances deleted')
      onClose()
    },
  })

  return (
    <Dialog open onOpenChange={open => { if (!open && !remove.isPending) onClose() }}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle className="break-words">{empty ? `Remove ${program} from the list?` : `Delete ${program} ${balances.length === 1 ? "balance" : "balances"}?`}</DialogTitle>
          <DialogDescription>
            {empty
              ? 'No balances will be deleted. To add this program again, select + Program and enter its name and a balance.'
              : 'PocketLens will permanently delete the selected balances. Deleting the last balance removes the program from this list. Your cards and actual rewards are unaffected.'}
          </DialogDescription>
        </DialogHeader>
        {!empty && (
          <div className="max-h-[40dvh] overflow-y-auto">
            {balances.map(p => (
              <label key={p.id} className="flex items-center gap-3 p-2 text-sm">
                <Checkbox checked={ids.includes(p.id)} disabled={remove.isPending}
                  onCheckedChange={checked => setIds(prev => checked ? [...prev, p.id] : prev.filter(id => id !== p.id))} />
                <span className="min-w-0 flex-1 break-words">{p.holder}</span>
                <strong>{Number(p.balance).toLocaleString()} pts</strong>
              </label>
            ))}
          </div>
        )}
        {remove.isError && <p role="alert">Could not remove {program}. Please try again.</p>}
        <DialogFooter>
          <Button variant="outline" disabled={remove.isPending} onClick={onClose}>Cancel</Button>
          <Button variant={empty ? 'default' : 'destructive'} disabled={remove.isPending || (!empty && !ids.length)}
            onClick={() => remove.mutate()}>
            {remove.isPending ? 'Removing…' : empty ? 'Remove program' : ids.length === 1 ? 'Delete balance' : `Delete ${ids.length} balances`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
