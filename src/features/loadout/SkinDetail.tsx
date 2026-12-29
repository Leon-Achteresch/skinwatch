import { CircleAlert, Plus, Store, Trash2, Wallet } from 'lucide-react'
import { motion } from 'motion/react'
import { useState } from 'react'
import type { CatalogItem } from '@/bindings/CatalogItem'
import type { Loadout } from '@/bindings/Loadout'
import type { LoadoutSlot } from '@/bindings/LoadoutSlot'
import { Button, IconButton } from '@/components/ui/Button'
import { Toggle } from '@/components/ui/Controls'
import { Badge, Skeleton } from '@/components/ui/Display'
import { AnimatedMoney } from '@/components/ui/Motion'
import { rarityName } from '@/features/compare/rarity'
import { EditionPicker, PhasePicker, WearPicker } from '@/features/skin/Pickers'
import { errorMessage } from '@/lib/api'
import { cx } from '@/lib/cx'
import { formatMoney } from '@/lib/format'
import { useSkin } from '@/lib/queries'
import { budgetLeft, type Choice, counterpart, type Names, place, startVariant } from './model'
import { Backdrop, PriceStatus, Showcase } from './Showcase'
import { familyOf, isShared, otherTeam, skinParts, slotName, TEAMS } from './slots'

export interface Picked {
  item: CatalogItem
  variant: string | null
}

interface SkinDetailProps {
  loadout: Loadout
  index: number
  slot: LoadoutSlot
  picked: Picked | null
  sideBySide: boolean
  maxCents: number | null
  choices: Choice[]
  ownedNames: Names
  saving: boolean
  onVariant: (name: string) => void
  onSave: (slots: LoadoutSlot[]) => void
  openItem: (name: string) => void
}

export const SkinDetail = ({ picked, ...props }: SkinDetailProps) => (
  <section
    aria-label="Vorschau"
    className={cx('relative flex min-h-0 min-w-0 flex-col', props.sideBySide ? 'border-line w-[400px] shrink-0 border-r' : 'flex-1')}
  >
    <Backdrop color={picked?.item.rarityColor ?? null} />
    {picked ? <Chosen {...props} picked={picked} /> : <Nothing slot={props.slot} />}
  </section>
)

const Nothing = ({ slot }: { slot: LoadoutSlot }) => (
  <>
    <div className="relative flex-1">
      <Showcase id={slotName(slot)} imageUrl={null} slot={slot} className="absolute inset-8" />
    </div>
    <div className="relative px-8 pb-12 text-center">
      <h3 className="text-xl font-semibold tracking-tight">Welcher Skin soll es sein?</h3>
      <p className="text-soft mt-1">Klick rechts einen an, dann siehst du ihn hier groß.</p>
    </div>
  </>
)

const focusOnMount = (element: HTMLElement | null) => element?.focus()

function Chosen({
  loadout, index, slot, picked, sideBySide, maxCents, choices, ownedNames, saving, onVariant, onSave, openItem,
}: SkinDetailProps & { picked: Picked }) {
  const before = loadout.slots[index]!
  const [wantsBoth, setWantsBoth] = useState<boolean | null>(null)
  const skin = useSkin(picked.item.name)
  const variants = skin.isPlaceholderData ? [] : (skin.data?.variants ?? [])
  const exact = variants.find(({ item }) => item.name === picked.variant)
  const current = exact ?? startVariant(variants, picked.variant ? null : maxCents)
  const item = current?.item ?? picked.item
  const buy = current?.buy ?? null
  const { title, subtitle } = skinParts(item.name)

  const alwaysBoth = slot.group === 'musicKit'
  const other = counterpart(loadout.slots, index, slot.weapon)
  const otherSkin = loadout.slots[other]?.skin ?? null
  const both = alwaysBoth || (other >= 0 && (wantsBoth ?? (otherSkin === null || otherSkin === before.skin)))
  const otherSide = TEAMS.find(({ value }) => value === otherTeam(slot.team))!.label
  const owned = ownedNames.has(item.name)
  const slotsWith = (name: string | null) => place(loadout.slots, index, { weapon: slot.weapon, skin: name }, both)
  const leftCents =
    loadout.budgetCents !== null && buy && !owned ? budgetLeft(loadout.budgetCents, slotsWith(item.name), choices, { item, buy, owned }) : null
  const pickers = { variants, current: current!, onSelect: onVariant }
  return (
    <>
      <div className="relative flex min-h-0 flex-1 flex-col overflow-y-auto">
        <div className="relative min-h-48 flex-1">
          <Showcase id={familyOf(item.name)} name={item.name} imageUrl={item.imageUrl} slot={slot} className="absolute inset-x-4 -bottom-2 top-1" />
        </div>
        <div className="space-y-4 p-4 pt-0">
          <div>
            <h3 ref={sideBySide ? undefined : focusOnMount} tabIndex={-1} className="text-[26px] leading-8 font-semibold tracking-tight outline-none">
              {title}
            </h3>
            <p className="text-soft mt-1 flex items-center gap-2">
              {subtitle ?? item.category}
              {rarityName(item) && (
                <Badge>
                  <span aria-hidden className="size-1.5 rounded-full" style={{ backgroundColor: item.rarityColor ?? undefined }} />
                  {rarityName(item)}
                </Badge>
              )}
            </p>
          </div>
          {current ? (
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="space-y-4">
              <EditionPicker {...pickers} />
              <PhasePicker {...pickers} />
              <WearPicker {...pickers} />
              <div>
                <div className="flex items-center justify-between gap-3">
                  <p className={cx('money font-semibold tracking-tight', buy ? 'text-3xl leading-9' : 'text-lg leading-9')}>
                    {buy ? <AnimatedMoney cents={buy.lowCents} /> : 'Preis unbekannt'}
                  </p>
                  <Button variant="ghost" className="-mr-3 px-3!" onClick={() => openItem(item.name)}>
                    <Store className="size-4" aria-hidden /> Alle Angebote
                  </Button>
                </div>
                <PriceStatus buy={buy} owned={owned} />
                {leftCents !== null && <LeftInBudget cents={leftCents} />}
              </div>
            </motion.div>
          ) : skin.isError ? (
            <div role="alert" className="border-line bg-canvas space-y-2 rounded-xl border p-3">
              <p className="flex items-center gap-1.5">
                <CircleAlert className="text-warn size-4 shrink-0" aria-hidden /> {errorMessage(skin.error)}
              </p>
              <Button onClick={() => void skin.refetch()}>Nochmal versuchen</Button>
            </div>
          ) : (
            <motion.div
              role="status"
              aria-label="Skin wird geladen"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1, transition: { delay: 0.2 } }}
              className="space-y-4"
            >
              <Skeleton className="h-13 rounded-xl!" />
              <Skeleton className="h-14 w-48" />
            </motion.div>
          )}
          {isShared(slot) && !alwaysBoth && (
            <div className="border-line flex items-start gap-3 border-t pt-4">
              <div className="min-w-0 flex-1">
                <p className="font-medium">Auch auf der {otherSide}</p>
                <p className="text-dim text-xs">
                  {other < 0
                    ? 'Dort ist kein Platz mehr frei.'
                    : both && otherSkin && otherSkin !== before.skin && otherSkin !== item.name
                      ? `Ersetzt dort ${skinParts(otherSkin).title}.`
                      : 'Ein Skin reicht für beide Seiten und kostet nur einmal.'}
                </p>
              </div>
              <Toggle label={`Auch auf der ${otherSide}`} checked={both} disabled={other < 0} onChange={setWantsBoth} />
            </div>
          )}
        </div>
      </div>
      <footer className="border-line relative flex gap-2 border-t p-4">
        {before.skin && (
          <IconButton label="Aus dem Loadout nehmen" disabled={saving} className="bg-raised size-10! touch:size-11!" onClick={() => onSave(slotsWith(null))}>
            <Trash2 />
          </IconButton>
        )}
        <Button variant="primary" className="h-10! flex-1 touch:h-11!" busy={saving} disabled={!current} onClick={() => onSave(slotsWith(item.name))}>
          {before.skin === null && <Plus className="size-4" aria-hidden />}
          {before.skin === null ? 'Ins Loadout' : 'Übernehmen'}
        </Button>
      </footer>
    </>
  )
}

const LeftInBudget = ({ cents }: { cents: number }) => (
  <p className={cx('money mt-0.5 flex items-center gap-1.5', cents < 0 ? 'text-alarm' : 'text-soft')}>
    <Wallet className="size-4 shrink-0" aria-hidden />
    {cents < 0 ? `Damit bist du ${formatMoney(-cents)} über deinem Budget` : `Danach sind noch ${formatMoney(cents)} vom Budget übrig`}
  </p>
)
