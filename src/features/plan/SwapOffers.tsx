import { ArrowUpRight, Repeat2 } from 'lucide-react'
import { motion } from 'motion/react'
import type { Swap } from '@/bindings/Swap'
import { Button } from '@/components/ui/Button'
import { CompareBar } from '@/components/ui/CompareBar'
import { Card, ItemImage, MarketMark } from '@/components/ui/Display'
import { useToast } from '@/components/ui/Overlay'
import { OwnImage } from '@/features/inventory/OwnImage'
import { errorMessage } from '@/lib/api'
import { formatMoney } from '@/lib/format'
import { useCommand } from '@/lib/queries'

const SHOWN = 3
const SHOWN_IMAGES = 3
const TURN = { type: 'spring', visualDuration: 0.5, bounce: 0.35 } as const

export const gainOf = ({ buyCents, lossCents }: Swap) => buyCents - lossCents

export function SwapOffers({ swaps }: { swaps: Swap[] }) {
  const openUrl = useCommand('open_url')
  const toast = useToast()
  const [best] = swaps
  if (!best) return null
  const worthIt = swaps.filter((swap) => gainOf(swap) > 0).slice(0, SHOWN)
  if (!worthIt.length) {
    return (
      <p className="text-dim flex items-center gap-2 px-1 text-xs">
        <Repeat2 className="size-3.5 shrink-0" aria-hidden />
        <span className="money">
          Tauschen bei {best.marketName} ist geprüft: Es wäre {formatMoney(-gainOf(best))} schlechter als verkaufen und kaufen.
        </span>
      </p>
    )
  }
  return (
    <Card>
      <section aria-label="Tauschen statt verkaufen">
        <header className="px-4 pt-4 pb-1">
          <h2 className="font-semibold">Tauschen statt verkaufen</h2>
          <p className="text-soft">
            Diese Seiten nehmen deine Skins direkt für den neuen an.{worthIt.length > 1 && ' Jeder Vorschlag gilt für sich.'}
          </p>
        </header>
        <ul className="divide-line divide-y">
          {worthIt.map((swap) => (
            <Offer
              key={swap.wanted.name}
              swap={swap}
              onOpen={() => openUrl.mutate({ url: swap.url }, { onError: (error) => toast({ tone: 'error', text: errorMessage(error) }) })}
            />
          ))}
        </ul>
      </section>
    </Card>
  )
}

function Offer({ swap, onOpen }: { swap: Swap; onOpen: () => void }) {
  const { given, wanted, marketId, marketName, lossCents, buyCents, creditCents, needCents } = swap
  const pieces = given.reduce((sum, { quantity }) => sum + quantity, 0)
  const left = creditCents - needCents
  const most = Math.max(lossCents, buyCents)
  return (
    <motion.li initial="rest" whileHover="hover" className="grid grid-cols-[minmax(0,1fr)] items-center gap-x-6 gap-y-3 px-4 py-3.5 md:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <div className="flex items-center gap-3">
        <span className="flex shrink-0 -space-x-4" title={given.map(({ item, quantity }) => `${quantity} × ${item.name}`).join('\n')}>
          {given.slice(0, SHOWN_IMAGES).map(({ item }, index) => (
            <motion.span key={item.name} variants={{ rest: { x: 0 }, hover: { x: index * -3 } }} className="border-surface flex rounded-xl border-2">
              <OwnImage name={item.name} src={item.imageUrl} glow={item.rarityColor} className="h-13 w-16 rounded-[10px]!" />
            </motion.span>
          ))}
        </span>
        <motion.span aria-hidden variants={{ rest: { rotate: 0 }, hover: { rotate: 180 } }} transition={TURN} className="bg-raised text-accent flex size-8 shrink-0 items-center justify-center rounded-full">
          <Repeat2 className="size-4" />
        </motion.span>
        <motion.span variants={{ rest: { scale: 1 }, hover: { scale: 1.06 } }} className="flex shrink-0">
          <ItemImage src={wanted.imageUrl} glow={wanted.rarityColor} className="h-13 w-16 rounded-xl!" />
        </motion.span>
        <p className="min-w-0 flex-1">
          <span className="block truncate font-medium" title={wanted.name}>
            {wanted.name}
          </span>
          <span className="text-dim money block text-[11px] leading-4">
            für {pieces === 1 ? given[0]!.item.name : `${pieces} deiner Skins`}
          </span>
        </p>
      </div>
      <div className="space-y-2">
        <dl className="space-y-1.5">
          <CompareBar label="Tauschen" cents={lossCents} most={most} best />
          <CompareBar label="Kaufen" cents={buyCents} most={most} best={false} />
        </dl>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <p className="text-soft money min-w-0 flex-1 basis-44 text-xs">
            Du sparst <span className="text-accent font-medium">{formatMoney(gainOf(swap))}</span>
            {left > 0 && `. ${formatMoney(left)} bleiben als Guthaben, nicht auszahlbar`}
          </p>
          <Button className="px-3!" onClick={onOpen}>
            <MarketMark id={marketId} name={marketName} className="size-4!" /> {marketName} <ArrowUpRight className="size-3.5" aria-hidden />
          </Button>
        </div>
      </div>
    </motion.li>
  )
}
