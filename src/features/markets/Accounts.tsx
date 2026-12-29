import { Check, UserCheck } from 'lucide-react'
import { motion } from 'motion/react'
import { useState } from 'react'
import type { MarketStatus } from '@/bindings/MarketStatus'
import { Button } from '@/components/ui/Button'
import { Badge, MarketMark } from '@/components/ui/Display'
import { Rise } from '@/components/ui/Motion'
import { Dialog, DialogHeader, useToast } from '@/components/ui/Overlay'
import { errorMessage } from '@/lib/api'
import { cx } from '@/lib/cx'
import { useAppState, useCommand, useRegistered } from '@/lib/queries'

const POP = { type: 'spring', visualDuration: 0.35, bounce: 0.55 } as const

export function useAccountToggle({ info, registered }: MarketStatus) {
  const command = useCommand('set_market_registered')
  const toast = useToast()
  return {
    registered: command.isPending ? command.variables.registered : registered,
    set: (next: boolean) =>
      command.mutate({ id: info.id, registered: next }, { onError: (error) => toast({ tone: 'error', text: errorMessage(error) }) }),
  }
}

export function AccountsButton({ primary = false, short = false }: { primary?: boolean; short?: boolean }) {
  const [open, setOpen] = useState(false)
  const count = useRegistered().size
  return (
    <>
      <Button variant={primary && !count ? 'accent' : 'secondary'} aria-label={count ? `Meine Konten, ${count}` : 'Meine Konten'} onClick={() => setOpen(true)}>
        <UserCheck className="size-3.5" aria-hidden /> <span className={cx(short && 'max-md:hidden')}>Meine Konten</span>
        {count > 0 && <span className="money text-dim">{count}</span>}
      </Button>
      <AccountsDialog open={open} onClose={() => setOpen(false)} />
    </>
  )
}

export function AccountsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const markets = useAppState().data?.markets ?? []
  const sites = markets.toSorted((a, b) => a.info.name.localeCompare(b.info.name, 'de'))
  return (
    <Dialog open={open} onClose={onClose} label="Meine Konten" className="w-[560px]">
      <DialogHeader title="Wo hast du schon ein Konto?" onClose={onClose} />
      <div className="p-4">
        <p className="text-soft mb-4">Tipp deine Seiten an. Pläne und Vorschläge nehmen sie dann zuerst.</p>
        <ul className="grid grid-cols-3 gap-2 max-md:grid-cols-2">
          {sites.map((market, index) => (
            <li key={market.info.id}>
              <Rise index={index}>
                <SiteTile market={market} />
              </Rise>
            </li>
          ))}
        </ul>
        <Button variant="primary" className="mt-4 w-full" onClick={onClose}>
          Fertig
        </Button>
      </div>
    </Dialog>
  )
}

function SiteTile({ market }: { market: MarketStatus }) {
  const { info } = market
  const account = useAccountToggle(market)
  return (
    <motion.button
      type="button"
      aria-pressed={account.registered}
      onClick={() => account.set(!account.registered)}
      whileTap={{ scale: 0.95 }}
      className={cx(
        'relative flex h-12 w-full items-center gap-2 rounded-xl border px-2.5 text-left',
        account.registered ? 'border-accent bg-accent/5' : 'border-line bg-canvas text-soft hover:border-idle hover:text-ink',
      )}
    >
      <motion.span animate={{ scale: account.registered ? 1.08 : 1 }} transition={POP} className={cx('flex', !account.registered && 'opacity-60 grayscale')}>
        <MarketMark id={info.id} name={info.name} className="size-7 rounded-lg!" />
      </motion.span>
      <span className="min-w-0 flex-1 truncate font-medium">{info.name}</span>
      {account.registered && (
        <motion.span
          initial={{ scale: 0, rotate: -90 }}
          animate={{ scale: 1, rotate: 0 }}
          transition={POP}
          className="bg-accent text-on-accent flex size-4.5 shrink-0 items-center justify-center rounded-full"
        >
          <Check className="size-3" strokeWidth={3} aria-hidden />
        </motion.span>
      )}
    </motion.button>
  )
}

export const HasAccount = () => (
  <Badge tone="accent" title="Du hast hier schon ein Konto">
    <UserCheck className="size-3" aria-hidden /> Dein Konto
  </Badge>
)
