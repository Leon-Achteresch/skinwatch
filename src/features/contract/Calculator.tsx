import { Bot, CircleAlert, Plus, Search, Trash2 } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useId, useState } from 'react'
import type { Contract } from '@/bindings/Contract'
import type { ContractPick } from '@/bindings/ContractPick'
import type { ContractSkin } from '@/bindings/ContractSkin'
import type { TradeUp } from '@/bindings/TradeUp'
import { Button, IconButton } from '@/components/ui/Button'
import { TextInput } from '@/components/ui/Controls'
import { ItemImage, ItemName, Skeleton } from '@/components/ui/Display'
import { useTilt } from '@/components/ui/Effects'
import { ErrorText, Reveal } from '@/components/ui/Motion'
import { PriceBar } from '@/components/ui/PriceBar'
import { formatFloat } from '@/features/inventory/model'
import { errorMessage } from '@/lib/api'
import { cx } from '@/lib/cx'
import { formatMoney } from '@/lib/format'
import { groupBy } from '@/lib/group'
import { useContract } from '@/lib/insights'
import { usePriceSource } from '@/lib/prices'
import { useSearch } from '@/lib/queries'
import { CONTRACT_SIZE, fillUp, isContractSkin, parseFloatInput, pickOf, type Slot, slotOf } from './model'
import { type Goal, Result } from './Result'
import { SaveBar } from './SaveBar'

const DROP = { type: 'spring', visualDuration: 0.35, bounce: 0.45 } as const
const MOST_HITS = 6

export function Calculator({ start, goal, saved, onSaved }: { start: ContractPick[]; goal?: Goal; saved?: TradeUp; onSaved: () => void }) {
  const [slots, setSlots] = useState<Slot[]>(() => start.map(slotOf))
  const [selected, setSelected] = useState<number | null>(null)
  const picks = slots.map(pickOf)
  const chosenPrices = usePriceSource()
  const prices = goal ? 'markets' : chosenPrices
  const contract = useContract(picks, prices)
  const data = slots.length && !contract.isError ? contract.data : undefined
  const size = data?.size ?? CONTRACT_SIZE
  const inputs = slots.map(({ name }, index) => (data?.inputs[index]?.item.name === name ? data.inputs[index] : undefined))
  const position = slots.findIndex(({ id }) => id === selected)
  const chosen = slots[position]
  const isImpossible = (index: number) => !contract.isPlaceholderData && slots[index]?.floatValue != null && inputs[index]?.floatKnown === false
  const free = size - slots.length
  const change = (floatValue: number | null) => setSlots(slots.map((slot) => (slot.id === selected ? { ...slot, floatValue } : slot)))
  const remove = (id: number) => {
    setSlots(slots.filter((slot) => slot.id !== id))
    setSelected(null)
  }
  return (
    <>
      <div className="grid min-h-0 flex-1 gap-5 overflow-y-auto p-4 md:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-3">
          <section aria-label="Eingesetzte Skins" className="border-line bg-canvas relative rounded-2xl border p-3">
            <p className="mb-2.5 flex items-baseline justify-between">
              <span className="label-mono">Du gibst ab</span>
              <span className="money text-dim text-xs">
                {slots.length} von {size}
              </span>
            </p>
            <ul className="grid grid-cols-5 gap-2 max-[359px]:gap-1.5">
              {Array.from({ length: Math.max(size, slots.length) }, (_, index) => (
                <li key={index} className="relative aspect-[4/5]">
                  <Place number={index + 1} />
                  <AnimatePresence>
                    {slots[index] && (
                      <Filled
                        key={slots[index].id}
                        index={index}
                        slot={slots[index]}
                        input={inputs[index]}
                        impossible={isImpossible(index)}
                        selected={slots[index].id === selected}
                        onSelect={() => setSelected(slots[index]!.id === selected ? null : slots[index]!.id)}
                      />
                    )}
                  </AnimatePresence>
                </li>
              ))}
            </ul>
            {data && <Shopping contract={data} />}
            <Reveal show={Boolean(chosen)}>
              {chosen && (
                <Editor
                  key={chosen.id}
                  slot={chosen}
                  free={free}
                  impossible={isImpossible(position)}
                  onFloat={change}
                  onRemove={() => remove(chosen.id)}
                  onFill={() => setSlots(fillUp(slots, pickOf(chosen), size))}
                />
              )}
            </Reveal>
          </section>
          <Reveal show={free > 0}>
            <Finder onAdd={(name) => setSlots([...slots, slotOf({ name, floatValue: null, owned: false })])} />
          </Reveal>
        </div>
        <div className="min-w-0">
          {!goal && <PriceBar className="mb-4" />}
          {saved?.note && <Note tradeUp={saved} />}
          {contract.isError ? (
            <ErrorText className="border-line text-warn flex items-start gap-2 rounded-2xl border px-4 py-3">
              <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden /> {errorMessage(contract.error)}
            </ErrorText>
          ) : data ? (
            <Result contract={data} filled={slots.length === size} goal={goal} />
          ) : slots.length ? (
            <Skeleton className="h-64 rounded-2xl" />
          ) : (
            <Explanation />
          )}
        </div>
      </div>
      <SaveBar picks={contract.isError ? [] : picks} prices={prices} saved={saved} onSaved={onSaved} />
    </>
  )
}

const Note = ({ tradeUp: { note, byAi } }: { tradeUp: TradeUp }) => (
  <figure className="border-line bg-canvas mb-4 rounded-2xl border px-4 py-3">
    {byAi && (
      <figcaption className="label-mono text-accent flex items-center gap-1.5">
        <Bot className="size-3.5" aria-hidden /> Von deiner KI
      </figcaption>
    )}
    <blockquote className="text-soft mt-1 break-words whitespace-pre-line select-text">{note}</blockquote>
  </figure>
)

function Shopping({ contract: { inputs } }: { contract: Contract }) {
  const groups = groupBy(inputs, ({ item }) => item.name)
  return (
    <ul className="text-soft mt-3 space-y-0.5 text-xs">
      {[...groups].map(([name, skins]) => {
        const costs = skins.flatMap(({ costCents }) => costCents ?? [])
        const cents = costs.reduce((sum, cost) => sum + cost, 0)
        return (
          <li key={name} className="money flex gap-3">
            <span className="min-w-0 flex-1 truncate" title={name}>
              {skins.length} × {name}
            </span>
            {costs.length === skins.length ? formatMoney(cents) : costs.length ? 'Zu wenig Angebote' : 'Kein Preis'}
          </li>
        )
      })}
    </ul>
  )
}

const Place = ({ number }: { number: number }) => (
  <span
    aria-hidden
    className="border-line text-dim money absolute inset-0 flex items-center justify-center rounded-xl border border-dashed text-xs"
  >
    {number}
  </span>
)

function Filled({ slot, input, impossible, index, selected, onSelect }: {
  slot: Slot
  input: ContractSkin | undefined
  impossible: boolean
  index: number
  selected: boolean
  onSelect: () => void
}) {
  const { style, ...tilt } = useTilt(14)
  const given = impossible ? null : slot.floatValue
  const float = given ?? input?.floatValue
  return (
    <motion.button
      type="button"
      aria-pressed={selected}
      aria-label={`Platz ${index + 1}: ${slot.name}`}
      onClick={onSelect}
      initial={{ opacity: 0, scale: 1.5, rotate: index % 2 ? 9 : -9 }}
      animate={{ opacity: 1, scale: 1, rotate: 0, transition: { ...DROP, delay: Math.min(index, 9) * 0.04 } }}
      exit={{ opacity: 0, scale: 0.6 }}
      style={style}
      {...tilt}
      className={cx(
        'bg-surface absolute inset-0 flex flex-col overflow-hidden rounded-xl border',
        selected ? 'border-accent' : 'border-line hover:border-idle',
      )}
    >
      <ItemImage src={input?.item.imageUrl ?? null} className="min-h-0 w-full flex-1 rounded-none! bg-transparent!" />
      <span className={cx('money w-full px-1 pb-1 text-center text-[10px] leading-4', impossible ? 'text-warn' : 'text-soft')}>
        {float === undefined ? ' ' : `${given === null ? '~' : ''}${formatFloat(float)}`}
      </span>
      <span aria-hidden className="h-0.5 w-full shrink-0" style={{ backgroundColor: input?.item.rarityColor ?? undefined }} />
    </motion.button>
  )
}

function Editor({ slot, free, impossible, onFloat, onRemove, onFill }: {
  slot: Slot
  free: number
  impossible: boolean
  onFloat: (value: number | null) => void
  onRemove: () => void
  onFill: () => void
}) {
  const [text, setText] = useState(slot.floatValue === null ? '' : String(slot.floatValue).replace('.', ','))
  const id = useId()
  const invalid = impossible || (text.trim() !== '' && slot.floatValue === null)
  return (
    <div className="border-line mt-3 space-y-2.5 border-t pt-3">
      <p className="truncate font-medium" title={slot.name}>
        {slot.name}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor={id} className="text-soft">
          Float
        </label>
        <TextInput
          id={id}
          value={text}
          inputMode="decimal"
          placeholder="Mitte"
          aria-invalid={invalid}
          aria-describedby={`${id}-hint`}
          className={cx('money w-24!', invalid && 'border-bad!')}
          onChange={(event) => {
            setText(event.target.value)
            onFloat(parseFloatInput(event.target.value))
          }}
        />
        {free > 0 && (
          <Button className="px-3!" onClick={onFill}>
            Restliche {free} füllen
          </Button>
        )}
        <IconButton label="Skin entfernen" className="ml-auto" onClick={onRemove}>
          <Trash2 />
        </IconButton>
      </div>
      <p id={`${id}-hint`} className={cx('text-[11px] leading-4', invalid ? 'text-warn' : 'text-dim')}>
        {invalid ? 'Diesen Float gibt es bei diesem Zustand nicht. Gerechnet wird mit der Mitte.' : 'Ohne Float rechnet Skinwatch mit der Mitte der Abnutzung. Das ist ungenau.'}
      </p>
    </div>
  )
}

function Finder({ onAdd }: { onAdd: (name: string) => void }) {
  const [query, setQuery] = useState('')
  const found = useSearch(query)
  const hits = query.trim().length < 2 ? [] : (found.data ?? []).filter(({ name }) => isContractSkin(name)).slice(0, MOST_HITS)
  return (
    <section aria-label="Skin hinzufügen">
      <div className="relative">
        <Search className="text-dim pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2" aria-hidden />
        <TextInput
          type="search"
          value={query}
          aria-label="Skin hinzufügen"
          placeholder="Skin hinzufügen, zum Beispiel mp9 ft"
          className="rounded-full! pl-8.5!"
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>
      <Reveal show={hits.length > 0}>
        <ul className="mt-2">
          {hits.map((item) => (
            <li key={item.name}>
              <motion.button
                type="button"
                aria-label={`${item.name} einsetzen`}
                onClick={() => onAdd(item.name)}
                whileTap={{ scale: 0.98 }}
                className="hover:bg-raised flex w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left"
              >
                <ItemImage src={item.imageUrl} glow={item.rarityColor} className="h-9 w-12" />
                <span className="min-w-0 flex-1">
                  <ItemName item={item} />
                </span>
                <Plus className="text-soft size-4" aria-hidden />
              </motion.button>
            </li>
          ))}
        </ul>
      </Reveal>
    </section>
  )
}

const RULES = [
  ['10 gleiche Seltenheit', 'Zehn Skins einer Farbe ergeben einen Skin der nächsten Farbe.'],
  ['5 rote', 'Fünf rote Skins ergeben ein Messer oder Handschuhe.'],
  ['StatTrak', 'Alle mit StatTrak oder keiner.'],
]

const Explanation = () => (
  <dl className="border-line divide-line divide-y rounded-2xl border px-4">
    {RULES.map(([title, text]) => (
      <div key={title} className="py-3">
        <dt className="font-medium">{title}</dt>
        <dd className="text-soft">{text}</dd>
      </div>
    ))}
  </dl>
)

