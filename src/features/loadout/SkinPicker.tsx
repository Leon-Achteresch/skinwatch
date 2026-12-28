import { ArrowLeft, SearchX } from 'lucide-react'
import { motion } from 'motion/react'
import { useMemo, useState } from 'react'
import type { InventoryItem } from '@/bindings/InventoryItem'
import type { Loadout } from '@/bindings/Loadout'
import type { LoadoutOption } from '@/bindings/LoadoutOption'
import type { LoadoutSlot } from '@/bindings/LoadoutSlot'
import { Button } from '@/components/ui/Button'
import { MoneyInput, TextInput, Toggle } from '@/components/ui/Controls'
import { EmptyState, ItemImage, MarketName, Skeleton } from '@/components/ui/Display'
import { AnimatedMoney, Rise } from '@/components/ui/Motion'
import { Dialog, DialogHeader } from '@/components/ui/Overlay'
import { rarityName } from '@/features/compare/rarity'
import { EditionPicker, PhasePicker, WearPicker } from '@/features/skin/Pickers'
import { errorMessage } from '@/lib/api'
import { formatCount, formatRoundMoney } from '@/lib/format'
import { useLoadoutOptions, useSkin } from '@/lib/queries'
import { counterpart, filterOptions, type Names, type OptionFilter, place, type Sort, startVariant, typeOf } from './model'
import { fitsSlot, isShared, otherTeam, skinParts, slotName, TEAMS, weaponsFor } from './slots'

const PAGE_SIZE = 60

interface PickerProps {
  loadout: Loadout
  index: number
  items: InventoryItem[]
  ownedNames: Names
  leftCents: number | null
  saving: boolean
  onSave: (slots: LoadoutSlot[]) => void
  onClose: () => void
  openItem: (name: string) => void
}

const sideName = (team: LoadoutSlot['team']) => TEAMS.find(({ value }) => value === team)!.label

export const SkinPicker = ({ open, ...props }: Omit<PickerProps, 'index'> & { open: number | null }) => (
  <Dialog
    open={open !== null}
    onClose={props.onClose}
    label="Skin wählen"
    className="h-[min(680px,90%)] w-[min(940px,94vw)] overflow-hidden! max-md:h-[calc(100%-env(safe-area-inset-top)-0.75rem)] max-md:max-h-none!"
  >
    {open !== null && <Picker key={open} {...props} index={open} />}
  </Dialog>
)

function Picker(props: PickerProps) {
  const { loadout, index, leftCents, onClose } = props
  const slot = loadout.slots[index]!
  const [weapon, setWeapon] = useState(slot.weapon)
  const [picked, setPicked] = useState(slot.skin === null ? null : { name: slot.skin, exact: true })
  const [filter, setFilter] = useState<OptionFilter>({
    query: '',
    type: '',
    rarity: '',
    maxCents: leftCents !== null && leftCents > 0 ? leftCents : null,
    sort: 'priciest',
  })
  const title = `${slotName({ ...slot, weapon })}, ${sideName(slot.team)}`
  return (
    <div className="flex h-full flex-col">
      <DialogHeader title={title} onClose={onClose}>
        {picked && (
          <Button variant="ghost" className="px-3!" onClick={() => setPicked(null)}>
            <ArrowLeft className="size-3.5" aria-hidden /> {slot.skin ? 'Anderer Skin' : 'Alle Skins'}
          </Button>
        )}
      </DialogHeader>
      {picked ? (
        <Condition key={picked.name} {...props} weapon={weapon} picked={picked} maxCents={filter.maxCents} />
      ) : (
        <SkinList
          {...props}
          slot={{ ...slot, weapon }}
          filter={filter}
          onFilter={(patch) => setFilter({ ...filter, ...patch })}
          onWeapon={setWeapon}
          onPick={(name, exact) => setPicked({ name, exact })}
        />
      )}
    </div>
  )
}

const SORTS: { value: Sort; label: string }[] = [
  { value: 'priciest', label: 'Teuerste zuerst' },
  { value: 'cheapest', label: 'Günstigste zuerst' },
  { value: 'name', label: 'Name' },
]

function SkinList({ loadout, slot, items, filter, onFilter, onWeapon, onPick }: PickerProps & {
  slot: LoadoutSlot
  filter: OptionFilter
  onFilter: (patch: Partial<OptionFilter>) => void
  onWeapon: (weapon: string) => void
  onPick: (name: string, exact: boolean) => void
}) {
  const [shown, setShown] = useState(PAGE_SIZE)
  const options = useLoadoutOptions(slot.group, slot.weapon)
  const fitting = useMemo(() => options.data?.filter(({ item }) => fitsSlot(slot, item)) ?? [], [options.data, slot])
  const found = useMemo(() => filterOptions(fitting, filter), [fitting, filter])
  const words = filter.query.toLowerCase().split(/\s+/)
  const owned = [...new Map(items.map(({ item }) => [item.name, item])).values()].filter(
    (item) =>
      fitsSlot(slot, item) && (!filter.type || typeOf(item) === filter.type) && words.every((word) => item.name.toLowerCase().includes(word)),
  )
  const used = loadout.slots.filter((other) => other.team === slot.team && other !== slot).map(({ weapon }) => weapon)
  const weapons = weaponsFor(slot.group, slot.team).filter((weapon) => weapon === slot.weapon || !used.includes(weapon))
  const types = slot.weapon === null && slot.group !== 'agent' && slot.group !== 'musicKit' ? [...new Set(fitting.map(({ item }) => typeOf(item)))].sort() : []
  const rarities = [...new Set(fitting.flatMap(({ item }) => rarityName(item) ?? []))]
  const patch = (change: Partial<OptionFilter>) => {
    setShown(PAGE_SIZE)
    onFilter(change)
  }
  return (
    <>
      <div className="flex flex-wrap items-center gap-2 p-4 pb-3">
        <div className="min-w-40 flex-1 max-md:basis-full">
          <TextInput
            type="search"
            aria-label="Name oder Kollektion"
            placeholder="Name oder Kollektion"
            value={filter.query}
            onChange={(event) => patch({ query: event.target.value })}
          />
        </div>
        {weapons.length > 1 && (
          <Select label="Waffe" value={slot.weapon!} options={weapons.map((value) => ({ value, label: value }))} onChange={onWeapon} />
        )}
        {types.length > 1 && (
          <Select
            label="Modell"
            value={filter.type}
            options={[{ value: '', label: 'Alle Modelle' }, ...types.map((value) => ({ value, label: value }))]}
            onChange={(type) => patch({ type })}
          />
        )}
        {rarities.length > 1 && (
          <Select
            label="Seltenheit"
            value={filter.rarity}
            options={[{ value: '', label: 'Alle Seltenheiten' }, ...rarities.map((value) => ({ value, label: value }))]}
            onChange={(rarity) => patch({ rarity })}
          />
        )}
        <Select label="Sortierung" value={filter.sort} options={SORTS} onChange={(sort) => patch({ sort })} />
        <div className="w-32 max-md:w-auto max-md:flex-1">
          <MoneyInput label="Höchstpreis" placeholder="Höchstens" cents={filter.maxCents} onCommit={(maxCents) => patch({ maxCents })} />
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pt-1 pb-4">
        {owned.length > 0 && (
          <Section title="In deinem Inventar">
            {owned.map((item) => (
              <SkinCard key={item.name} item={item} onClick={() => onPick(item.name, true)}>
                <span className="text-dim font-mono">{skinParts(item.name).wear}</span>
                <span className="text-accent font-medium">Deins, 0 €</span>
              </SkinCard>
            ))}
          </Section>
        )}
        {options.isError ? (
          <EmptyState icon={<SearchX />} title="Skins nicht geladen" text={errorMessage(options.error)}>
            <Button variant="primary" onClick={() => void options.refetch()}>
              Nochmal versuchen
            </Button>
          </EmptyState>
        ) : options.isPending ? (
          <div role="status" aria-label="Skins werden geladen" className={GRID}>
            {Array.from({ length: 12 }, (_, index) => (
              <Skeleton key={index} className="h-44 rounded-2xl!" />
            ))}
          </div>
        ) : found.length ? (
          <Section title={`${formatCount(found.length)} ${found.length === 1 ? 'Skin' : 'Skins'}`}>
            {found.slice(0, shown).map((option) => (
              <SkinCard key={option.item.name} item={option.item} onClick={() => onPick(option.item.name, false)}>
                <OptionPrice {...option} />
              </SkinCard>
            ))}
          </Section>
        ) : (
          <EmptyState icon={<SearchX />} title="Nichts gefunden" text="Kein Skin passt zu deinen Filtern.">
            <Button onClick={() => patch({ query: '', type: '', rarity: '', maxCents: null })}>Filter zurücksetzen</Button>
          </EmptyState>
        )}
        {found.length > shown && (
          <Button className="mx-auto mt-3 flex!" onClick={() => setShown(shown + PAGE_SIZE)}>
            Mehr zeigen
          </Button>
        )}
      </div>
    </>
  )
}

const GRID = 'grid grid-cols-[repeat(auto-fill,minmax(168px,1fr))] gap-2 max-md:grid-cols-2'

const Section = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <section className="mb-5">
    <h3 className="label-mono mb-2">{title}</h3>
    <ul className={GRID}>{children}</ul>
  </section>
)

const OptionPrice = ({ lowCents, highCents }: LoadoutOption) =>
  lowCents === null ? (
    <span className="text-dim">Preis unbekannt</span>
  ) : (
    <span className="money truncate">
      {formatRoundMoney(lowCents)}
      {highCents !== null && highCents !== lowCents && (
        <>
          <span className="text-dim"> bis </span>
          {formatRoundMoney(highCents)}
        </>
      )}
    </span>
  )

function SkinCard({ item, onClick, children }: { item: LoadoutOption['item']; onClick: () => void; children: React.ReactNode }) {
  const { title, subtitle } = skinParts(item.name)
  return (
    <li>
      <motion.button
        type="button"
        onClick={onClick}
        whileHover={{ y: -2 }}
        whileTap={{ scale: 0.98 }}
        className="border-line bg-canvas flex h-44 w-full flex-col rounded-2xl border p-3 text-left hover:border-neutral-600"
      >
        <ItemImage src={item.imageUrl} size="large" className="min-h-0 w-full flex-1 bg-transparent!" />
        <span className="mt-1.5 w-full truncate font-medium">{title}</span>
        <span className="text-dim flex w-full items-center gap-1.5 text-[11px] leading-4">
          {item.rarityColor && <span aria-hidden className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: item.rarityColor }} />}
          <span className="truncate">{subtitle ?? item.category}</span>
        </span>
        <span className="mt-1 flex w-full items-center justify-between gap-2 text-xs">{children}</span>
      </motion.button>
    </li>
  )
}

function Select<T extends string>({ label, value, options, onChange }: {
  label: string
  value: T
  options: { value: T; label: string }[]
  onChange: (value: T) => void
}) {
  return (
    <select
      aria-label={label}
      value={value}
      onChange={(event) => onChange(event.target.value as T)}
      className="border-line bg-canvas text-soft hover:text-ink h-8 max-w-40 rounded-lg border px-2 text-[13px] touch:h-11 max-md:max-w-none max-md:min-w-[calc(50%-0.25rem)] max-md:flex-1"
    >
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  )
}

function Condition({ loadout, index, weapon, picked, maxCents, ownedNames, saving, onSave, openItem }: PickerProps & {
  weapon: string | null
  picked: { name: string; exact: boolean }
  maxCents: number | null
}) {
  const slot = loadout.slots[index]!
  const [chosen, setChosen] = useState(picked.exact ? picked.name : null)
  const [wantsBoth, setWantsBoth] = useState<boolean | null>(null)
  const skin = useSkin(picked.name)
  const variants = skin.data?.variants ?? []
  const current = chosen ? variants.find(({ item }) => item.name === chosen) : startVariant(variants, maxCents)

  if (skin.isError) {
    return (
      <EmptyState icon={<SearchX />} title="Skin nicht geladen" text={errorMessage(skin.error)}>
        <Button variant="primary" onClick={() => void skin.refetch()}>
          Nochmal versuchen
        </Button>
      </EmptyState>
    )
  }
  if (!current) {
    return (
      <div role="status" aria-label="Skin wird geladen" className="grid flex-1 gap-4 p-4 md:grid-cols-2">
        <Skeleton className="rounded-2xl! max-md:h-52" />
        <div className="space-y-3">
          <Skeleton className="h-7 w-48" />
          <Skeleton className="h-13" />
          <Skeleton className="h-10 w-32" />
        </div>
      </div>
    )
  }

  const { item, buy } = current
  const { title, subtitle } = skinParts(item.name)
  const shared = isShared({ ...slot, weapon })
  const forced = slot.group === 'musicKit'
  const other = counterpart(loadout.slots, index, weapon)
  const otherSkin = loadout.slots[other]?.skin ?? null
  const both = forced || (other >= 0 && (wantsBoth ?? (otherSkin === null || otherSkin === slot.skin)))
  const otherSide = sideName(otherTeam(slot.team))
  const owned = ownedNames.has(item.name)
  const pickers = { variants, current, onSelect: setChosen }
  const save = (next: string | null) => onSave(place(loadout.slots, index, { weapon, skin: next }, both))
  return (
    <Rise className="flex min-h-0 flex-1 flex-col">
      <div className="grid min-h-0 flex-1 gap-5 overflow-y-auto p-4 max-md:content-start md:grid-cols-2">
        <ItemImage key={item.name} src={item.imageUrl} size="full" className="bg-canvas! h-full min-h-0 w-full rounded-2xl! max-md:h-44" />
        <div className="min-w-0 space-y-4">
          <div>
            <h3 className="text-xl font-semibold tracking-tight">{title}</h3>
            <p className="text-dim flex items-center gap-1.5">
              {item.rarityColor && <span aria-hidden className="size-1.5 rounded-full" style={{ backgroundColor: item.rarityColor }} />}
              {[subtitle ?? item.category, rarityName(item)].filter(Boolean).join(' · ')}
            </p>
          </div>
          <EditionPicker {...pickers} />
          <PhasePicker {...pickers} />
          <WearPicker {...pickers} />
          <div className="flex items-end justify-between gap-3">
            <div>
              <p className="money text-3xl leading-9 font-semibold tracking-tight">
                {owned ? <AnimatedMoney cents={0} /> : buy ? <AnimatedMoney cents={buy.lowCents} /> : 'Preis unbekannt'}
              </p>
              <p className="text-soft flex items-center gap-1.5">
                {owned ? 'Liegt in deinem Inventar' : buy ? <>Am günstigsten auf <MarketName id={buy.lowMarketId} name={buy.lowMarketName} /></> : 'Gerade gibt es kein sicheres Angebot'}
              </p>
            </div>
            <Button variant="ghost" className="px-3!" onClick={() => openItem(item.name)}>
              Alle Angebote
            </Button>
          </div>
          {shared && !forced && (
            <label className="border-line flex items-start gap-3 border-t pt-4">
              <span className="min-w-0 flex-1">
                <span className="block font-medium">Auch auf der {otherSide}</span>
                <span className="text-dim block text-xs">
                  {other < 0
                    ? 'Dort ist kein Platz mehr frei.'
                    : both && otherSkin && otherSkin !== slot.skin && otherSkin !== item.name
                      ? `Ersetzt dort ${skinParts(otherSkin).title}.`
                      : 'Ein Skin reicht für beide Seiten und kostet nur einmal.'}
                </span>
              </span>
              <Toggle label={`Auch auf der ${otherSide}`} checked={both} disabled={other < 0} onChange={setWantsBoth} />
            </label>
          )}
        </div>
      </div>
      <footer className="border-line flex gap-2 border-t p-4">
        {slot.skin && (
          <Button variant="danger" disabled={saving} onClick={() => save(null)}>
            Entfernen
          </Button>
        )}
        <Button variant="primary" className="ml-auto max-md:flex-1" busy={saving} onClick={() => save(item.name)}>
          {slot.skin === null ? 'Ins Loadout' : 'Übernehmen'}
        </Button>
      </footer>
    </Rise>
  )
}
