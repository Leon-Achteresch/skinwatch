import { useMutation, useMutationState, useQueryClient } from '@tanstack/react-query'
import type { WatchEntry } from '@/bindings/WatchEntry'
import { useToast } from '@/components/ui/Overlay'
import { call, errorMessage } from '@/lib/api'
import { splitName } from '@/lib/format'
import { useEntries } from '@/lib/queries'

const UPDATE = ['update-entry']
const REMOVE = ['remove-entry']

export interface EntryChange {
  id: number
  patch: Partial<Pick<WatchEntry, 'quantity' | 'targetCents' | 'alertEnabled' | 'inPlan'>>
}

export function useWatchEntries() {
  const client = useQueryClient()
  const toast = useToast()
  const query = useEntries()
  const updates = useMutationState({
    filters: { mutationKey: UPDATE, status: 'pending' },
    select: (mutation) => mutation.state.variables as EntryChange,
  })
  const removals = useMutationState({
    filters: { mutationKey: REMOVE, status: 'pending' },
    select: (mutation) => mutation.state.variables as WatchEntry,
  })

  const setEntries = (change: (entries: WatchEntry[]) => WatchEntry[]) =>
    client.setQueryData<WatchEntry[]>(['entries'], (entries) => entries && change(entries))
  const shared = {
    networkMode: 'always',
    scope: { id: 'watch-entries' },
    onError: (error: unknown) => toast({ tone: 'error', text: `Nicht gespeichert: ${errorMessage(error)}` }),
    onSettled: () => {
      for (const key of ['entries', 'plan', 'alerts']) void client.invalidateQueries({ queryKey: [key] })
    },
  } as const

  const update = useMutation({
    ...shared,
    mutationKey: UPDATE,
    mutationFn: async ({ id, patch }: EntryChange) => {
      const saved = client.getQueryData<WatchEntry[]>(['entries'])?.find((entry) => entry.id === id)
      if (!saved) throw new Error('Der Eintrag ist nicht mehr da.')
      return call('update_entry', { entry: { ...saved, ...patch } })
    },
    onSuccess: (saved) => setEntries((entries) => entries.map((entry) => (entry.id === saved.id ? saved : entry))),
  })
  const restore = useMutation({
    ...shared,
    mutationFn: async ({ side, item, quantity, targetCents, alertEnabled, inPlan }: WatchEntry) => {
      const created = await call('add_entry', { entry: { side, name: item.name, quantity, targetCents } })
      if (created.alertEnabled !== alertEnabled || created.inPlan !== inPlan) {
        await call('update_entry', { entry: { ...created, alertEnabled, inPlan } })
      }
    },
  })
  const remove = useMutation({
    ...shared,
    mutationKey: REMOVE,
    mutationFn: (entry: WatchEntry) => call('remove_entry', { id: entry.id }),
    onSuccess: (_, removed) => {
      setEntries((entries) => entries.filter((entry) => entry.id !== removed.id))
      toast({
        tone: 'info',
        text: `${splitName(removed.item.name).title} entfernt`,
        action: { label: 'Rückgängig', run: () => restore.mutate(removed) },
      })
    },
  })

  return {
    query,
    entries: query.data
      ?.filter((entry) => !removals.some((removed) => removed.id === entry.id))
      .map((entry) =>
        updates.reduce((shown, { id, patch }) => (id === entry.id ? { ...shown, ...patch } : shown), entry),
      ),
    update: update.mutate,
    remove: remove.mutate,
  }
}
