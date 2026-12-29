import { useEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import type { ViewProps } from '@/App'
import type { Loadout } from '@/bindings/Loadout'
import type { LoadoutDraft } from '@/bindings/LoadoutDraft'
import type { LoadoutSlot } from '@/bindings/LoadoutSlot'
import type { Team } from '@/bindings/Team'
import { Rise } from '@/components/ui/Motion'
import { useToast } from '@/components/ui/Overlay'
import { OneSiteDialog } from '@/features/onesite/OneSiteDialog'
import { useMedia } from '@/lib/media'
import { useCommand, useEntries, useStoredInventory } from '@/lib/queries'
import { Board, type Celebration, type Highlight } from './Board'
import { applyChanges, choicesOf, countFilled, counterpart, draftOf, place, sellingOwned, showpiece, summarize, toBuy } from './model'
import { SideGlow, SideSwitch } from './SideSwitch'
import { SkinPicker } from './SkinPicker'
import { skinParts } from './slots'
import { Stage } from './Stage'
import { type FitResult, SellingNotice, Summary } from './Summary'
import { useAddMissing } from './useAddMissing'

interface PlannerProps extends Pick<ViewProps, 'openItem' | 'goTo'> {
  loadout: Loadout
  saving: boolean
  onStore: (draft: LoadoutDraft, onDone?: () => void) => void
}

export function Planner({ loadout, saving, onStore, openItem, goTo }: PlannerProps) {
  const inventory = useStoredInventory()
  const entries = useEntries()
  const removeEntry = useCommand('remove_entry')
  const addMissing = useAddMissing(() => goTo('plan'))
  const toast = useToast()
  const besideBoard = useMedia('(min-width: 70rem)')
  const [team, setTeam] = useState<Team>('t')
  const [chosen, setChosen] = useState<number | null>(null)
  const [open, setOpen] = useState<number | null>(null)
  const [fit, setFit] = useState<FitResult | null>(null)
  const [highlight, setHighlight] = useState<Highlight>(null)
  const [celebration, setCelebration] = useState<Celebration | null>(null)
  const [trading, setTrading] = useState(false)

  const { slots, budgetCents } = loadout
  const items = useMemo(() => inventory.data?.items ?? [], [inventory.data])
  const ownedNames = useMemo(() => new Set(items.map(({ item }) => item.name)), [items])
  const choices = useMemo(() => choicesOf(loadout, ownedNames), [loadout, ownedNames])
  const { owned, missing, missingCents } = summarize(choices)
  const wanted = useMemo(() => choices.filter((choice) => !choice.owned).map(({ item }) => item), [choices])
  const inLoadout = useMemo(() => new Set(choices.map(({ item }) => item.name)), [choices])
  const listed = entries.data ?? []
  const selling = sellingOwned(owned, items, listed)
  const stage = chosen ?? showpiece(slots, team, choices)
  const onStage = slots[stage]!
  const twin = counterpart(slots, stage, onStage.weapon)
  const both = onStage.skin !== null && slots[twin]?.skin === onStage.skin
  const filled = slots.flatMap(({ team: side, skin }, index) => (side === team && skin ? [index] : []))

  const change = (patch: Partial<LoadoutDraft>, onDone?: () => void) => {
    setFit(null)
    setChosen(stage)
    onStore({ ...draftOf(loadout), ...patch }, onDone)
  }
  const latest = useRef({ change, slots })
  useEffect(() => {
    latest.current = { change, slots }
  })
  const show = (index: number | null) => {
    setChosen(index)
    setCelebration(null)
  }
  const switchSide = (next: Team) => {
    setTeam(next)
    show(both ? twin : null)
  }
  const step = (direction: 1 | -1) =>
    show((direction === 1 ? (filled.find((index) => index > stage) ?? filled[0]) : (filled.findLast((index) => index < stage) ?? filled.at(-1)))!)
  const openPlace = (index: number) => {
    const onlyShow = besideBoard && slots[index]!.skin !== null && index !== stage
    show(index)
    if (!onlyShow) setOpen(index)
  }
  const savePlace = (next: LoadoutSlot[]) =>
    change({ slots: next }, () => {
      const index = open!
      setOpen(null)
      if (next[index]!.skin && next[index]!.skin !== slots[index]!.skin) setCelebration({ id: Date.now(), index })
    })
  const takeOut = () => {
    const { weapon, skin } = onStage
    const putBack = () => {
      const now = latest.current
      now.change({ slots: place(now.slots, stage, { weapon, skin }, both) })
    }
    change({ slots: place(slots, stage, { weapon, skin: null }, true) }, () => {
      toast({ tone: 'info', text: `${skinParts(skin!).title} ist raus`, action: { label: 'Rückgängig', run: putBack } })
    })
  }
  const openChoice = missing.find(({ item }) => open !== null && item.name === slots[open]!.skin)
  const leftCents = budgetCents === null ? null : budgetCents - missingCents + (openChoice?.buy?.lowCents ?? 0)
  const perSide = (side: Team) => slots.filter((slot) => slot.team === side)
  return (
    <>
      <SideGlow team={team} />
      <Rise index={1} className="flex min-w-0 items-center justify-between gap-3 max-[69.99rem]:flex-wrap max-md:flex-col max-md:items-stretch">
        <SideSwitch
          value={team}
          filled={{ t: countFilled(perSide('t')), ct: countFilled(perSide('ct')) }}
          total={perSide(team).length}
          onChange={switchSide}
        />
        <SellingNotice selling={selling} stopping={removeEntry.isPending} onStop={() => selling.forEach(({ id }) => removeEntry.mutate({ id }))} />
      </Rise>
      <Rise index={2} className="flex min-w-0 flex-col">
        <Stage
          slot={onStage}
          choice={choices.find(({ item }) => item.name === onStage.skin)}
          both={both}
          pieces={items}
          burst={besideBoard && celebration?.index === stage ? celebration.id : null}
          saving={saving}
          onPick={() => setOpen(stage)}
          onStep={filled.length > 1 ? step : null}
          onOffers={openItem}
          onRemove={takeOut}
        />
      </Rise>
      <div className="flex min-w-0 flex-col md:col-span-2 min-[70rem]:col-span-1 min-[70rem]:row-span-2">
        <Board
          key={team}
          slots={slots}
          team={team}
          choices={choices}
          selling={new Set(selling.map(({ item }) => item.name))}
          selected={besideBoard ? stage : null}
          highlight={highlight}
          celebration={celebration}
          onOpen={openPlace}
        />
      </div>
      <Rise index={3} className="min-w-0 md:max-[69.99rem]:col-start-2 md:max-[69.99rem]:row-start-2">
        <Summary
          loadout={loadout}
          choices={choices}
          ownedNames={ownedNames}
          toBuyCount={toBuy(missing, listed).length}
          fit={fit}
          saving={saving}
          adding={addMissing.isPending}
          highlight={highlight}
          onHighlight={setHighlight}
          onBudget={(cents) => change({ budgetCents: cents })}
          onFit={(changes, savedCents) => change({ slots: applyChanges(slots, changes) }, () => setFit({ changes, savedCents, slots }))}
          onUndo={(before) => change({ slots: before.slots })}
          onAddMissing={() => addMissing.mutate(missing)}
          onShowPlan={() => goTo('plan')}
          onTrade={() => setTrading(true)}
        />
      </Rise>
      <OneSiteDialog open={trading} title={`${loadout.name} auf einer Seite`} buy={wanted} keep={inLoadout} onClose={() => setTrading(false)} />
      <SkinPicker
        open={open}
        loadout={loadout}
        choices={choices}
        items={items}
        ownedNames={ownedNames}
        leftCents={leftCents}
        saving={saving}
        onSave={savePlace}
        onClose={() => setOpen(null)}
        openItem={(name) => {
          flushSync(() => setOpen(null))
          openItem(name)
        }}
      />
    </>
  )
}
