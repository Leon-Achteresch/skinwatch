import { Check, Plus, ShoppingCart, Tag } from 'lucide-react'
import { motion } from 'motion/react'
import type { LoadoutSlot } from '@/bindings/LoadoutSlot'
import type { Team } from '@/bindings/Team'
import { Burst, useTilt } from '@/components/ui/Effects'
import { cx } from '@/lib/cx'
import { formatMoney, formatRoundMoney } from '@/lib/format'
import { type Choice, countFilled, counterpart, type Names } from './model'
import { BothSides } from './SideSwitch'
import { Silhouette } from './Silhouette'
import { SECTIONS, skinParts, slotName, weaponsFor } from './slots'
import { LIFT, SelectionFrame, TILE, TileGlow, TileImage } from './Tile'

export type Highlight = 'owned' | 'missing' | null

export interface Celebration {
  id: number
  index: number
}

interface BoardProps {
  slots: LoadoutSlot[]
  team: Team
  choices: Choice[]
  selling: Names
  selected: number | null
  highlight: Highlight
  celebration: Celebration | null
  onOpen: (index: number) => void
}

export function Board({ slots, team, choices, selling, selected, highlight, celebration, onOpen }: BoardProps) {
  const places = slots.map((slot, index) => ({ slot, index })).filter(({ slot }) => slot.team === team)
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3.5">
      {SECTIONS.map(({ title, places: groups }, row) => {
        const own = places.filter(({ slot }) => groups.some(([group]) => group === slot.group))
        const filled = countFilled(own.map(({ slot }) => slot))
        const [group] = groups[0]!
        return (
          <section key={title} aria-label={title} className="flex min-h-[150px] flex-1 flex-col max-md:min-h-0 max-md:flex-none">
            <h2 className="mb-1.5 flex h-6 items-center gap-1.5 font-medium">
              <Silhouette size="small" slot={{ team, group, weapon: weaponsFor(group, team)[0] ?? null }} className="-ml-1 h-6 w-8 opacity-70" />
              {title}
              <span className="sr-only">
                , {filled} von {own.length} Plätzen belegt
              </span>
              <span aria-hidden className="ml-auto flex gap-1">
                {own.map(({ index }, at) => (
                  <motion.span
                    key={index}
                    initial={false}
                    animate={{ backgroundColor: at >= filled ? 'var(--color-active)' : filled === own.length ? 'var(--color-accent)' : 'var(--color-dim)' }}
                    className="h-1 w-3.5 rounded-full"
                  />
                ))}
              </span>
            </h2>
            <ul className="max-md:scroll-row grid min-h-0 flex-1 grid-cols-5 gap-2 max-md:-mx-4 max-md:-my-5 max-md:flex max-md:snap-x max-md:scroll-px-4 max-md:px-4 max-md:py-5">
              {own.map(({ slot, index }, column) => (
                <Place
                  key={`${team}${index}`}
                  order={row * 2 + column}
                  slot={slot}
                  choice={choices.find(({ item }) => item.name === slot.skin)}
                  both={slot.skin !== null && slots[counterpart(slots, index, slot.weapon)]?.skin === slot.skin}
                  selling={slot.skin !== null && selling.has(slot.skin)}
                  selected={index === selected}
                  highlight={highlight}
                  burst={celebration?.index === index ? celebration.id : null}
                  onOpen={() => onOpen(index)}
                />
              ))}
            </ul>
          </section>
        )
      })}
    </div>
  )
}

interface PlaceProps {
  order: number
  slot: LoadoutSlot
  choice: Choice | undefined
  both: boolean
  selling: boolean
  selected: boolean
  highlight: Highlight
  burst: number | null
  onOpen: () => void
}

function Place({ order, slot, choice, both, selling, selected, highlight, burst, onOpen }: PlaceProps) {
  const { style, ...pointer } = useTilt(11)
  const faded = highlight !== null && (choice ? choice.owned !== (highlight === 'owned') : true)
  return (
    <motion.li
      {...pointer}
      initial={{ opacity: 0, rotateY: -70, scale: 0.9 }}
      animate={{ opacity: faded ? 0.25 : 1, rotateY: 0, scale: 1 }}
      transition={{ type: 'spring', visualDuration: 0.4, bounce: 0.25, delay: order * 0.022, opacity: { duration: 0.25 } }}
      style={{ transformPerspective: 700 }}
      className="relative max-md:h-36 max-md:w-[136px] max-md:shrink-0 max-md:snap-start"
    >
      <motion.div style={style} className="h-full">
        {choice ? (
          <Filled slot={slot} choice={choice} both={both} selling={selling} selected={selected} onOpen={onOpen} />
        ) : (
          <Free slot={slot} selected={selected} onOpen={onOpen} />
        )}
      </motion.div>
      {selected && <SelectionFrame id="loadout-selection" />}
      {burst !== null && <Burst key={burst} colors={[choice?.item.rarityColor ?? '#b8f03c', '#ffffff', '#b8f03c']} />}
    </motion.li>
  )
}

function Free({ slot, selected, onOpen }: { slot: LoadoutSlot; selected: boolean; onOpen: () => void }) {
  const name = slotName(slot)
  return (
    <motion.button
      type="button"
      aria-label={`${name}, Skin wählen`}
      aria-current={selected || undefined}
      onClick={onOpen}
      {...LIFT}
      className={cx(TILE, 'bg-sidebar text-dim hover:text-ink')}
    >
      <span className="flex w-full items-center gap-1 text-[11px] leading-4">
        <span className="min-w-0 flex-1 truncate">{name}</span>
        <motion.span variants={{ rest: { rotate: 0, scale: 1 }, hover: { rotate: 90, scale: 1.25 } }}>
          <Plus className="size-3.5" aria-hidden />
        </motion.span>
      </span>
      <motion.span variants={{ rest: { opacity: 0.15, scale: 1 }, hover: { opacity: 0.42, scale: 1.08 } }} className="relative min-h-0 w-full flex-1">
        <Silhouette slot={slot} className="absolute inset-0" />
      </motion.span>
    </motion.button>
  )
}

function Filled({ slot, choice, both, selling, selected, onOpen }: Pick<PlaceProps, 'slot' | 'both' | 'selling' | 'selected' | 'onOpen'> & { choice: Choice }) {
  const { item, buy, owned } = choice
  const name = slotName(slot)
  const { title, wear } = skinParts(item.name)
  const label = [
    `${name}: ${item.name}`,
    buy ? (owned ? formatMoney(buy.lowCents) : `${formatMoney(buy.lowCents)} auf ${buy.lowMarketName}`) : 'Preis unbekannt',
    owned && 'hast du schon',
    selling && 'steht zum Verkauf',
    both && 'auf beiden Seiten',
  ]
  return (
    <motion.button
      type="button"
      aria-label={label.filter(Boolean).join(', ')}
      aria-current={selected || undefined}
      onClick={onOpen}
      {...LIFT}
      className={cx(TILE, 'bg-surface')}
    >
      <TileGlow color={item.rarityColor} />
      <span className="text-soft relative flex w-full items-center gap-1.5 text-[11px] leading-4">
        <span className="min-w-0 flex-1 truncate">{name}</span>
        {selling && (
          <span title="Steht zum Verkauf">
            <Tag className="text-warn size-3" aria-hidden />
          </span>
        )}
        {owned ? (
          <span title="Hast du schon" className="bg-accent flex size-3.5 shrink-0 items-center justify-center rounded-full text-on-accent">
            <Check className="size-2.5" strokeWidth={3.5} aria-hidden />
          </span>
        ) : (
          <span title="Noch zu kaufen">
            <ShoppingCart className="size-3" aria-hidden />
          </span>
        )}
      </span>
      <TileImage item={item} />
      <span className="relative w-full truncate text-xs leading-4 font-medium">{title}</span>
      <span className="relative flex w-full items-center justify-between gap-1 text-[11px] leading-4">
        <span className="text-dim flex items-center gap-1.5 font-mono">
          {wear}
          {both && <BothSides />}
        </span>
        <span className="money text-soft truncate">{buy ? formatRoundMoney(buy.lowCents) : 'ohne Preis'}</span>
      </span>
    </motion.button>
  )
}
