import { ArrowUpRight, Check, ChevronDown, Copy, Hammer, Repeat2 } from 'lucide-react'
import { motion } from 'motion/react'
import { type ReactNode, useId, useState } from 'react'
import type { BidTip } from '@/bindings/BidTip'
import type { SkinInsight } from '@/bindings/SkinInsight'
import { Button } from '@/components/ui/Button'
import { CompareBar } from '@/components/ui/CompareBar'
import { Toggle } from '@/components/ui/Controls'
import { Badge, Card, ItemImage, MarketMark } from '@/components/ui/Display'
import { Reveal, Rise } from '@/components/ui/Motion'
import { formatAgo, formatMoney } from '@/lib/format'
import { useHistory } from '@/lib/queries'
import { alternativeText, bidPrice, daysReached, reachText, typedPrice } from './tips'

const HISTORY_DAYS = 30
const HOP = { type: 'spring', visualDuration: 0.3, bounce: 0.5 } as const

interface SavingTipsProps {
  insight: SkinInsight | undefined
  name: string
  buildable: boolean
  onSelect: (name: string) => void
  onTake: ((name: string) => void) | null
  onOpen: (url: string) => void
  onBuild: () => void
}

export function SavingTips({ insight, name, buildable, onSelect, onTake, onOpen, onBuild }: SavingTipsProps) {
  const alternatives = insight?.alternatives ?? []
  const canBid = Boolean(insight && (insight.bid ?? insight.bidWithBalance))
  if (!alternatives.length && !canBid && !buildable) return null
  return (
    <Rise>
      <Card className="p-2">
        <section aria-label="So zahlst du weniger">
          <h3 className="px-2 pt-2 pb-1.5 font-semibold">So zahlst du weniger</h3>
          <ul>
            {alternatives.map((alternative) => {
              const { item } = alternative.variant
              const { title, text } = alternativeText(alternative)
              return (
                <li key={item.name} className="flex items-center gap-1">
                  <Tip picture={<ItemImage src={item.imageUrl} glow={item.rarityColor} className="size-full" />} title={title} text={text} onClick={() => onSelect(item.name)} />
                  {onTake && (
                    <Button className="mr-1 px-3!" title="Auf deiner Liste austauschen" onClick={() => onTake(item.name)}>
                      <Repeat2 className="size-3.5" aria-hidden />
                      Übernehmen
                    </Button>
                  )}
                </li>
              )
            })}
            {insight && canBid && (
              <li>
                <BidTipRow key={name} insight={insight} name={name} onOpen={onOpen} />
              </li>
            )}
            {buildable && (
              <li>
                <Tip
                  picture={<Hammer className="text-soft size-4.5" aria-hidden />}
                  title="Selbst bauen statt kaufen?"
                  text="Trade-Up durchrechnen: Kosten und Chance"
                  onClick={onBuild}
                />
              </li>
            )}
          </ul>
        </section>
      </Card>
    </Rise>
  )
}

function Tip({ picture, title, text, onClick, open, controls }: {
  picture: ReactNode
  title: ReactNode
  text: ReactNode
  onClick: () => void
  open?: boolean
  controls?: string
}) {
  return (
    <motion.button
      type="button"
      aria-expanded={open}
      aria-controls={open ? controls : undefined}
      onClick={onClick}
      initial="rest"
      whileHover="hover"
      whileFocus="hover"
      whileTap={{ scale: 0.99 }}
      className="hover:bg-raised flex min-h-13 w-full min-w-0 flex-1 items-center gap-3 rounded-xl px-2 py-1.5 text-left"
    >
      <motion.span
        aria-hidden
        variants={{ rest: { rotate: 0, scale: 1 }, hover: { rotate: -5, scale: 1.08 } }}
        transition={HOP}
        className="bg-raised flex h-10 w-13 shrink-0 items-center justify-center rounded-lg"
      >
        {picture}
      </motion.span>
      <span className="min-w-0 flex-1">
        <span className="money block font-medium">{title}</span>
        <span className="text-dim block text-[11px] leading-4">{text}</span>
      </span>
      <motion.span aria-hidden animate={{ rotate: open === undefined ? -90 : open ? 180 : 0 }} className="text-dim mr-1">
        <ChevronDown className="size-4" />
      </motion.span>
    </motion.button>
  )
}

function BidTipRow({ insight, name, onOpen }: { insight: SkinInsight; name: string; onOpen: (url: string) => void }) {
  const [open, setOpen] = useState(false)
  const [hasBalance, setHasBalance] = useState(insight.bid === null)
  const id = useId()
  const shown = (hasBalance ? insight.bidWithBalance : insight.bid) ?? insight.bidWithBalance ?? insight.bid!
  const saved = shown.buyNowCents - shown.costCents
  return (
    <>
      <Tip
        picture={<MarketMark id={shown.marketId} name={shown.marketName} className="size-7!" />}
        title={<>Biete {bidPrice(shown)} statt sofort zu kaufen</>}
        text={
          <>
            {shown.marketName}, spart etwa <span className="text-accent font-medium">{formatMoney(saved)}</span>
          </>
        }
        onClick={() => setOpen(!open)}
        open={open}
        controls={id}
      />
      <Reveal show={open}>
        <div id={id} className="space-y-3.5 px-2 pt-2 pb-2.5">
          <BidDetails tip={hasBalance ? insight.bidWithBalance : insight.bid} hasBalance={hasBalance} onBalance={setHasBalance} name={name} onOpen={onOpen} />
        </div>
      </Reveal>
    </>
  )
}

function BidDetails({ tip, hasBalance, onBalance, name, onOpen }: {
  tip: BidTip | null
  hasBalance: boolean
  onBalance: (hasBalance: boolean) => void
  name: string
  onOpen: (url: string) => void
}) {
  const history = useHistory(name, HISTORY_DAYS)
  const [copied, setCopied] = useState(false)
  const reach = tip && history.data ? reachText(daysReached(history.data.points, tip.bidCents)) : null
  const copy = async (price: string) => {
    await navigator.clipboard.writeText(price).then(() => setCopied(true), () => setCopied(false))
  }
  return (
    <>
      <div className="flex items-center gap-3">
        <span className="flex-1">Ich habe dort schon Guthaben</span>
        <Toggle label="Ich habe dort schon Guthaben" checked={hasBalance} onChange={onBalance} />
      </div>
      {tip ? (
        <>
          <dl className="space-y-1.5">
            <CompareBar label="Sofort kaufen" cents={tip.buyNowCents} most={tip.buyNowCents} best={false} />
            <CompareBar label="Mit Gebot" cents={tip.costCents} most={tip.buyNowCents} best />
          </dl>
          <p className="text-soft">
            {reach ? `${reach} ` : ''}
            Ob und wann jemand verkauft, weiß man vorher nicht.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="primary" onClick={() => onOpen(tip.url)}>
              {tip.marketName} öffnen <ArrowUpRight className="size-3.5" aria-hidden />
            </Button>
            <Button onClick={() => void copy(typedPrice(tip))}>
              {copied ? <Check className="text-accent size-3.5" aria-hidden /> : <Copy className="size-3.5" aria-hidden />}
              {copied ? 'Kopiert' : 'Preis kopieren'}
            </Button>
            {!tip.stepKnown && <Badge tone="warn">Höchstes Gebot dort prüfen</Badge>}
          </div>
          <p className="text-dim text-[11px] leading-4">Gebote geholt {formatAgo(tip.fetchedAt)}. Sie können bis zu 24 Stunden alt sein.</p>
        </>
      ) : (
        <p className="text-soft">Mit der Einzahlgebühr lohnt sich das Bieten nicht. Kauf lieber sofort.</p>
      )}
    </>
  )
}
