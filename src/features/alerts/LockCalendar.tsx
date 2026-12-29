import { CloudOff, LockKeyhole, LockKeyholeOpen } from 'lucide-react'
import { motion } from 'motion/react'
import type { ViewProps } from '@/App'
import { Button } from '@/components/ui/Button'
import { Card, EmptyState, ItemImage, ItemName, Skeleton } from '@/components/ui/Display'
import { Ring } from '@/components/ui/Effects'
import { Rise } from '@/components/ui/Motion'
import { hiddenText } from '@/features/inventory/model'
import { errorMessage } from '@/lib/api'
import { formatPayout } from '@/lib/format'
import { useStoredInventory } from '@/lib/queries'
import { type LockDay, lockDays, openingText } from './locks'
import { ROW_BUTTON } from './logic'

const RATTLE = { rest: { rotate: 0 }, hover: { rotate: [0, -12, 10, -7, 4, 0], transition: { duration: 0.5 } } }

export function LockCalendar({ openItem, goTo }: Pick<ViewProps, 'openItem' | 'goTo'>) {
  const inventory = useStoredInventory()
  if (inventory.isError && !inventory.data) {
    return (
      <EmptyState icon={<CloudOff />} title="Inventar nicht geladen" text={errorMessage(inventory.error)}>
        <Button variant="primary" onClick={() => void inventory.refetch()}>
          Erneut versuchen
        </Button>
      </EmptyState>
    )
  }
  if (!inventory.data) return <Skeleton className="h-56 rounded-2xl" />
  const { items, hiddenCount } = inventory.data
  const days = lockDays(items)
  return (
    <div className="flex flex-col gap-3">
      {days.length ? (
        days.map((day, index) => <OpeningDay key={day.day} day={day} index={index} openItem={openItem} />)
      ) : (
        <Card>
          <EmptyState
            icon={<LockKeyholeOpen />}
            title="Nichts gesperrt"
            text="Gekaufte und getauschte Skins sind 7 Tage gesperrt. Hier siehst du dann, wann sie frei werden."
          />
        </Card>
      )}
      {hiddenCount > 0 && (
        <Rise index={days.length} className="border-line flex flex-wrap items-center gap-3 rounded-2xl border border-dashed px-4 py-3">
          <p className="text-soft min-w-0 flex-1 basis-60">{hiddenText(hiddenCount)}. Mit dem Import siehst du auch diese.</p>
          <Button onClick={() => goTo('inventory')}>Zum Inventar</Button>
        </Rise>
      )}
    </div>
  )
}

function OpeningDay({ day, index, openItem }: { day: LockDay; index: number; openItem: (name: string) => void }) {
  const { items, pieces, valueCents, unpriced, daysLeft, progress } = day
  const title = openingText(day)
  return (
    <Rise index={index} role="region" aria-label={title} initial="rest" whileHover="hover">
      <Card>
        <header className="flex items-center gap-4 px-4 py-3.5">
          <Ring value={progress} className="size-13">
            <motion.span variants={RATTLE} className="flex origin-top">
              <LockKeyhole className="text-soft size-5" aria-hidden />
            </motion.span>
          </Ring>
          <div className="min-w-0 flex-1">
            <h3 className="font-semibold">{title}</h3>
            <p className="text-soft">
              {daysLeft <= 1 ? 'In höchstens einem Tag' : `In ${daysLeft} Tagen`} · {pieces} {pieces === 1 ? 'Skin' : 'Skins'} frei
            </p>
          </div>
          <p className="money text-right">
            <span className="block text-lg leading-6 font-semibold">{unpriced < pieces ? formatPayout(valueCents) : 'Preis offen'}</span>
            <span className="text-dim block text-[11px] leading-4">bester Erlös</span>
          </p>
        </header>
        <ul className="divide-line border-line divide-y border-t">
          {items.map(({ assetId, item, quantity, bestSellCents, ...owned }) => (
            <li key={assetId} className="hover:bg-raised/60 relative flex items-center gap-3 px-4 py-2 last:rounded-b-2xl">
              <ItemImage src={item.imageUrl} glow={item.rarityColor} decor={owned} className="h-10 w-13" />
              <span className="min-w-0 flex-1">
                <button type="button" className={ROW_BUTTON} onClick={() => openItem(item.name)}>
                  <ItemName item={item} nameTag={owned.nameTag} />
                </button>
              </span>
              <span className="money text-soft">
                {quantity > 1 && `${quantity} × `}
                {bestSellCents === null ? 'ohne Preis' : formatPayout(bestSellCents)}
              </span>
            </li>
          ))}
        </ul>
      </Card>
    </Rise>
  )
}
