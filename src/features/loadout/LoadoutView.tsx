import { CircleAlert, Copy, Crosshair, PencilLine, Plus, Trash2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import { flushSync } from 'react-dom'
import type { ViewProps } from '@/App'
import type { Loadout } from '@/bindings/Loadout'
import type { LoadoutDraft } from '@/bindings/LoadoutDraft'
import type { Team } from '@/bindings/Team'
import { Button, IconButton } from '@/components/ui/Button'
import { Segmented, TextInput } from '@/components/ui/Controls'
import { EmptyState, Skeleton } from '@/components/ui/Display'
import { Rise } from '@/components/ui/Motion'
import { Dialog, DialogHeader, useToast } from '@/components/ui/Overlay'
import { errorMessage } from '@/lib/api'
import { useCommand, useEntries, useLoadouts, useStoredInventory } from '@/lib/queries'
import { Board } from './Board'
import { applyChanges, choicesOf, prefill, sellingOwned, summarize, toBuy } from './model'
import { SkinPicker } from './SkinPicker'
import { emptySlots, TEAMS } from './slots'
import { type FitResult, Summary } from './Summary'
import { useAddMissing } from './useAddMissing'

const PAGE = 'mx-auto max-w-[1200px] space-y-4 p-5 max-md:p-4'
const MAX_NAME = 40

const draftOf = ({ id, name, budgetCents, slots }: Loadout): LoadoutDraft => ({ id, name, budgetCents, slots })

export function LoadoutView(props: ViewProps) {
  const loadouts = useLoadouts()
  const inventory = useStoredInventory()
  const entries = useEntries()
  const save = useCommand('save_loadout')
  const toast = useToast()
  const [chosenId, setChosenId] = useState<number | null>(null)
  const [editing, setEditing] = useState(false)
  const remove = useCommand('remove_loadout')
  const failed = (error: unknown) => toast({ tone: 'error', text: `Nicht gespeichert: ${errorMessage(error)}` })

  if (!loadouts.data) {
    if (!loadouts.isError) return <LoadingLoadout />
    return (
      <EmptyState icon={<CircleAlert />} title="Loadouts nicht geladen" text={errorMessage(loadouts.error)}>
        <Button variant="primary" onClick={() => void loadouts.refetch()}>
          Nochmal versuchen
        </Button>
      </EmptyState>
    )
  }

  const list = loadouts.data
  const loadout = list.find(({ id }) => id === chosenId) ?? list[0]
  const store = (draft: LoadoutDraft, onDone?: (saved: Loadout) => void) =>
    save.mutate({ loadout: draft }, { onSuccess: onDone, onError: failed })
  const add = (draft: LoadoutDraft) => store({ ...draft, id: null }, ({ id }) => setChosenId(id))
  const create = () => {
    const selling = new Set(entries.data?.filter(({ side }) => side === 'sell').map(({ item }) => item.name))
    const slots = prefill(emptySlots(), inventory.data?.items ?? [], selling)
    add({ id: null, name: `Loadout ${list.length + 1}`, budgetCents: null, slots })
  }

  if (!loadout) {
    return (
      <div className="flex h-full items-center justify-center">
        <EmptyState
          icon={<Crosshair />}
          title="Plan dein Loadout"
          text="Such dir für jede Waffe einen Skin aus. Was du schon besitzt, ist gleich drin. Dann siehst du, was der Rest kostet."
        >
          <Button variant="primary" busy={save.isPending} disabled={inventory.isPending} onClick={create}>
            Loadout anlegen
          </Button>
        </EmptyState>
      </div>
    )
  }

  const drop = () =>
    remove.mutate({ id: loadout.id }, {
      onSuccess: () => {
        setEditing(false)
        toast({ tone: 'info', text: `${loadout.name} gelöscht`, action: { label: 'Rückgängig', run: () => add(draftOf(loadout)) } })
      },
      onError: failed,
    })
  return (
    <div className={PAGE}>
      <Rise className="flex items-center gap-1">
        <div className="scroll-row min-w-0">
          <Segmented
            label="Loadout"
            value={String(loadout.id)}
            options={list.map(({ id, name }) => ({ value: String(id), label: <span className="block max-w-40 truncate">{name}</span> }))}
            onChange={(id) => setChosenId(Number(id))}
          />
        </div>
        <IconButton label="Neues Loadout" disabled={save.isPending} onClick={create}>
          <Plus />
        </IconButton>
        <IconButton label="Loadout bearbeiten" onClick={() => setEditing(true)}>
          <PencilLine />
        </IconButton>
      </Rise>
      <LoadoutContent key={loadout.id} loadout={loadout} saving={save.isPending} onStore={store} {...props} />
      <Dialog open={editing} onClose={() => setEditing(false)} label="Loadout bearbeiten" className="w-[380px]">
        <DialogHeader title="Loadout bearbeiten" onClose={() => setEditing(false)} />
        <form
          className="space-y-4 p-4"
          onSubmit={(event) => {
            event.preventDefault()
            const name = String(new FormData(event.currentTarget).get('name')).trim()
            if (name) store({ ...draftOf(loadout), name }, () => setEditing(false))
          }}
        >
          <label className="block">
            <span className="text-soft mb-1.5 block">Name</span>
            <TextInput name="name" defaultValue={loadout.name} maxLength={MAX_NAME} required />
          </label>
          <div className="flex flex-wrap gap-2">
            <Button
              onClick={() => {
                add({ ...draftOf(loadout), name: `${loadout.name.slice(0, MAX_NAME - 6)} Kopie` })
                setEditing(false)
              }}
            >
              <Copy className="size-3.5" aria-hidden /> Kopieren
            </Button>
            <Button variant="danger" busy={remove.isPending} onClick={drop}>
              <Trash2 className="size-3.5" aria-hidden /> Löschen
            </Button>
            <Button type="submit" variant="primary" className="ml-auto" busy={save.isPending}>
              Speichern
            </Button>
          </div>
        </form>
      </Dialog>
    </div>
  )
}

function LoadoutContent({ loadout, saving, onStore, openItem, goTo }: Pick<ViewProps, 'openItem' | 'goTo'> & {
  loadout: Loadout
  saving: boolean
  onStore: (draft: LoadoutDraft, onDone?: () => void) => void
}) {
  const inventory = useStoredInventory()
  const entries = useEntries()
  const removeEntry = useCommand('remove_entry')
  const addMissing = useAddMissing(() => goTo('plan'))
  const [team, setTeam] = useState<Team>('t')
  const [open, setOpen] = useState<number | null>(null)
  const [fit, setFit] = useState<FitResult | null>(null)

  const items = useMemo(() => inventory.data?.items ?? [], [inventory.data])
  const ownedNames = useMemo(() => new Set(items.map(({ item }) => item.name)), [items])
  const choices = useMemo(() => choicesOf(loadout, ownedNames), [loadout, ownedNames])
  const { owned, missing, missingCents } = summarize(choices)
  const listed = entries.data ?? []
  const selling = sellingOwned(owned, items, listed)

  const change = (patch: Partial<LoadoutDraft>, onDone?: () => void) => {
    setFit(null)
    onStore({ ...draftOf(loadout), ...patch }, onDone)
  }
  const openChoice = missing.find(({ item }) => open !== null && item.name === loadout.slots[open]!.skin)
  const leftCents = loadout.budgetCents === null ? null : loadout.budgetCents - missingCents + (openChoice?.buy?.lowCents ?? 0)
  return (
    <>
      <Rise index={1}>
        <Summary
          loadout={loadout}
          choices={choices}
          ownedNames={ownedNames}
          toBuyCount={toBuy(missing, listed).length}
          selling={selling}
          fit={fit}
          saving={saving}
          adding={addMissing.isPending}
          onBudget={(budgetCents) => change({ budgetCents })}
          onFit={(changes, savedCents) =>
            change({ slots: applyChanges(loadout.slots, changes) }, () => setFit({ changes, savedCents, slots: loadout.slots }))
          }
          onUndo={({ slots }) => change({ slots })}
          onAddMissing={() => addMissing.mutate(missing)}
          stopping={removeEntry.isPending}
          onStopSelling={() => selling.forEach(({ id }) => removeEntry.mutate({ id }))}
          onShowPlan={() => goTo('plan')}
        />
      </Rise>
      <Rise index={2}>
        <Segmented label="Seite" value={team} options={TEAMS} onChange={setTeam} />
      </Rise>
      <Board slots={loadout.slots} team={team} choices={choices} onOpen={setOpen} />
      <SkinPicker
        open={open}
        loadout={loadout}
        items={items}
        ownedNames={ownedNames}
        leftCents={leftCents}
        saving={saving}
        onSave={(slots) => change({ slots }, () => setOpen(null))}
        onClose={() => setOpen(null)}
        openItem={(name) => {
          flushSync(() => setOpen(null))
          openItem(name)
        }}
      />
    </>
  )
}

const LoadingLoadout = () => (
  <div role="status" aria-label="Loadouts werden geladen" className={PAGE}>
    <Skeleton className="h-8 w-40 rounded-full!" />
    <Skeleton className="h-52 rounded-2xl!" />
    <Skeleton className="h-8 w-44 rounded-full!" />
    <div className="desk:grid-cols-4 grid grid-cols-2 gap-3">
      {Array.from({ length: 12 }, (_, index) => (
        <Skeleton key={index} className="h-14 rounded-2xl!" />
      ))}
    </div>
  </div>
)
