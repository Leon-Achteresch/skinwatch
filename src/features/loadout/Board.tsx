import { Check, Plus } from 'lucide-react'
import { motion } from 'motion/react'
import type { LoadoutSlot } from '@/bindings/LoadoutSlot'
import type { Team } from '@/bindings/Team'
import { ItemImage, MarketMark, SMALL_MARK } from '@/components/ui/Display'
import { Rise } from '@/components/ui/Motion'
import { cx } from '@/lib/cx'
import { formatMoney, formatRoundMoney } from '@/lib/format'
import { type Choice, counterpart } from './model'
import { SECTIONS, skinParts, slotName } from './slots'

interface BoardProps {
  slots: LoadoutSlot[]
  team: Team
  choices: Choice[]
  onOpen: (index: number) => void
}

export function Board({ slots, team, choices, onOpen }: BoardProps) {
  const places = slots.map((slot, index) => ({ slot, index })).filter(({ slot }) => slot.team === team)
  return (
    <div className="desk:grid-cols-4 grid gap-x-3 gap-y-5">
      {SECTIONS.map(({ title, places: groups }, column) => (
        <Rise key={`${team}${title}`} index={column * 2} className="min-w-0">
          <h2 className="label-mono mb-2">{title}</h2>
          <ul className="desk:grid-cols-1 grid grid-cols-2 gap-2">
            {places
              .filter(({ slot }) => groups.some(([group]) => group === slot.group))
              .map(({ slot, index }) => (
                <li key={index} className="max-desk:first:col-span-2">
                  <Place
                    slot={slot}
                    choice={choices.find(({ item }) => item.name === slot.skin)}
                    both={slot.skin !== null && slots[counterpart(slots, index, slot.weapon)]?.skin === slot.skin}
                    onOpen={() => onOpen(index)}
                  />
                </li>
              ))}
          </ul>
        </Rise>
      ))}
    </div>
  )
}

function Place({ slot, choice, both, onOpen }: { slot: LoadoutSlot; choice: Choice | undefined; both: boolean; onOpen: () => void }) {
  const name = slotName(slot)
  if (!choice) {
    return (
      <motion.button
        type="button"
        aria-label={`${name}, Skin wählen`}
        onClick={onOpen}
        whileTap={{ scale: 0.98 }}
        className="border-line text-dim hover:text-ink flex h-full min-h-14 w-full items-center justify-between gap-2 rounded-2xl border border-dashed px-3 text-left hover:border-neutral-600"
      >
        <span className="min-w-0 truncate">{name}</span>
        <Plus className="size-4 shrink-0" aria-hidden />
      </motion.button>
    )
  }
  const { item, buy, owned } = choice
  const { title, wear } = skinParts(item.name)
  const price = owned ? 'in deinem Inventar' : buy ? `${formatMoney(buy.lowCents)} auf ${buy.lowMarketName}` : 'Preis unbekannt'
  return (
    <motion.button
      type="button"
      aria-label={`${name}: ${item.name}, ${price}${both ? ', auf beiden Seiten' : ''}`}
      onClick={onOpen}
      whileHover={{ y: -2 }}
      whileTap={{ scale: 0.98 }}
      className="border-line bg-surface flex h-40 w-full flex-col rounded-2xl border p-3 text-left hover:border-neutral-600"
    >
      <span className="text-dim flex w-full justify-between gap-2 text-[11px] leading-4">
        <span className="truncate">{name}</span>
        {both && <span className="shrink-0">T + CT</span>}
      </span>
      <ItemImage key={item.name} src={item.imageUrl} size="large" className="min-h-0 w-full flex-1 bg-transparent!" />
      <span className="flex w-full items-center gap-1.5 font-medium">
        {item.rarityColor && <span aria-hidden className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: item.rarityColor }} />}
        <span className="min-w-0 truncate">{title}</span>
      </span>
      <span className="flex w-full items-center justify-between gap-2 text-xs leading-4">
        <span className="text-dim font-mono">{wear}</span>
        {owned ? (
          <span className="text-accent flex items-center gap-1">
            <Check className="size-3" aria-hidden /> Deins
          </span>
        ) : (
          <span className={cx('money flex items-center gap-1.5', buy ? 'text-ink' : 'text-dim')}>
            {buy && <MarketMark id={buy.lowMarketId} name={buy.lowMarketName} className={SMALL_MARK} />}
            {buy ? formatRoundMoney(buy.lowCents) : 'Preis unbekannt'}
          </span>
        )}
      </span>
    </motion.button>
  )
}
