import { BookmarkPlus } from 'lucide-react'
import { useState } from 'react'
import type { ContractPick } from '@/bindings/ContractPick'
import type { PriceSource } from '@/bindings/PriceSource'
import type { TradeUp } from '@/bindings/TradeUp'
import { Button } from '@/components/ui/Button'
import { TextInput } from '@/components/ui/Controls'
import { useToast } from '@/components/ui/Overlay'
import { errorMessage } from '@/lib/api'
import { useCommand } from '@/lib/queries'
import { titleOf } from './model'

const MOST_LETTERS = 60

export function SaveBar({ picks, prices, saved, onSaved }: { picks: ContractPick[]; prices: PriceSource; saved?: TradeUp; onSaved: () => void }) {
  const [name, setName] = useState(saved?.name ?? '')
  const save = useCommand('save_trade_up')
  const toast = useToast()
  const suggested = titleOf(picks)
  const submit = () =>
    save.mutate(
      { prices, tradeUp: { id: saved?.id ?? null, name: name.trim() || suggested, note: saved?.note ?? null, byAi: false, picks } },
      {
        onSuccess: (stored) => {
          onSaved()
          toast({ tone: 'info', text: `„${stored.name}“ liegt jetzt unter Trade-Ups` })
        },
        onError: (error) => toast({ tone: 'error', text: `Nicht gespeichert: ${errorMessage(error)}` }),
      },
    )
  return (
    <form
      className="border-line flex shrink-0 items-center gap-2 border-t px-4 py-3"
      onSubmit={(event) => {
        event.preventDefault()
        submit()
      }}
    >
      <TextInput
        value={name}
        maxLength={MOST_LETTERS}
        aria-label="Name des Trade-Ups"
        placeholder={suggested || 'Name'}
        className="min-w-0 flex-1"
        onChange={(event) => setName(event.target.value)}
      />
      <Button type="submit" variant="primary" busy={save.isPending} disabled={!picks.length}>
        <BookmarkPlus className="size-3.5" aria-hidden />
        Speichern
      </Button>
    </form>
  )
}
