import { MoreVertical } from 'lucide-react'
import type { ReactNode } from 'react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
  DropdownMenuItem,
} from '@/components/ui/dropdown-menu'

export function ReviewMenu({ label, children }: { label: string; children: ReactNode }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={label}
        title={label}
        className="grid size-9 shrink-0 place-items-center rounded-lg hover:bg-muted focus-visible:ring-2 focus-visible:ring-primary"
      >
        <MoreVertical size={20} aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        collisionPadding={10}
        className="max-w-[90vw] p-2 [&_[role=menuitem]]:min-h-10 [&_[role=menuitem]]:cursor-pointer"
      >
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
export { DropdownMenuItem as Action }
