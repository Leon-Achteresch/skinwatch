import { Bot, CircleAlert, Copy, PencilLine, Plus, Trash2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { ViewProps } from '@/App'
import type { Loadout } from '@/bindings/Loadout'
import type { LoadoutDraft } from '@/bindings/LoadoutDraft'
import { Button, IconButton } from '@/components/ui/Button'
import { Segmented, TextInput } from '@/components/ui/Controls'
import { EmptyState, ItemImage, Skeleton } from '@/components/ui/Display'
import { Rise } from '@/components/ui/Motion'
import { Dialog, DialogHeader, useToast } from '@/components/ui/Overlay'
import { errorMessage } from '@/lib/api'
import { useCommand, useEntries, useLoadouts, useStoredInventory } from '@/lib/queries'
import { choicesOf, draftOf, prefill, priciest } from './model'
import { Planner } from './Planner'
import { emptySlots } from './slots'
import { Welcome } from './Welcome'

const PAGE = 'relative isolate flex min-h-full flex-col overflow-x-clip p-5 max-md:p-4'
const COLUMNS =
  'mx-auto grid w-full max-w-[1440px] flex-1 content-start gap-4 md:grid-cols-2 min-[70rem]:max-h-[940px] min-[70rem]:grid-cols-[minmax(352px,38%)_minmax(0,1fr)] min-[70rem]:grid-rows-[auto_1fr_auto] min-[70rem]:content-stretch min-[70rem]:gap-x-5'
const MAX_NAME = 40
const NOBODY = new Set<string>()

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

  if (!loadout) return <Welcome busy={save.isPending} disabled={inventory.isPending} onCreate={create} onAi={() => props.goTo('settings', 'ai')} />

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
      <div className={COLUMNS}>
        <Rise className="flex min-w-0 items-center gap-1 self-start">
          <div className="scroll-row min-w-0">
            <Segmented
              label="Loadout"
              value={String(loadout.id)}
              options={list.map((entry) => ({ value: String(entry.id), label: <LoadoutTab {...entry} /> }))}
              onChange={(id) => setChosenId(Number(id))}
            />
          </div>
          <IconButton label="Neues Loadout" disabled={save.isPending} onClick={create}>
            <Plus />
          </IconButton>
          <IconButton label="Mit KI bauen" onClick={() => props.goTo('settings', 'ai')}>
            <Bot />
          </IconButton>
          <IconButton label="Loadout bearbeiten" onClick={() => setEditing(true)}>
            <PencilLine />
          </IconButton>
        </Rise>
        <Planner key={loadout.id} loadout={loadout} saving={save.isPending} onStore={store} {...props} />
      </div>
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

function LoadoutTab(loadout: Loadout) {
  const face = useMemo(() => priciest(choicesOf(loadout, NOBODY))?.item.imageUrl, [loadout])
  return (
    <span className="flex max-w-44 items-center gap-1.5">
      {face && <ItemImage src={face} className="-ml-1 h-4 w-6 bg-transparent! [&_img]:p-0" />}
      <span className="truncate">{loadout.name}</span>
    </span>
  )
}

const LoadingLoadout = () => (
  <div role="status" aria-label="Loadouts werden geladen" className={PAGE}>
    <div className={COLUMNS}>
      <Skeleton className="h-9 w-40 rounded-full!" />
      <Skeleton className="h-9 w-64 rounded-full! max-md:w-full" />
      <Skeleton className="min-h-[340px] rounded-2xl!" />
      <div className="grid min-h-[560px] grid-cols-5 grid-rows-4 gap-2 max-md:grid-cols-3 md:col-span-2 min-[70rem]:col-span-1 min-[70rem]:row-span-2">
        {Array.from({ length: 20 }, (_, index) => (
          <Skeleton key={index} className="rounded-2xl!" />
        ))}
      </div>
      <Skeleton className="h-72 rounded-2xl!" />
    </div>
  </div>
)
