import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'
import type { Loadout } from '@/bindings/Loadout'
import { renderWithBackend } from '@/features/settings/testing'
import { LoadoutView } from './LoadoutView'

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.open = true
  }
})

function show(overrides: Parameters<typeof renderWithBackend>[1] = {}) {
  const goTo = vi.fn()
  return { ...renderWithBackend(<LoadoutView goTo={goTo} openItem={vi.fn()} openSearch={vi.fn()} />, overrides), goTo, user: userEvent.setup() }
}

const savedSlots = (call: ReturnType<typeof show>['call']) => {
  const args = call.mock.calls.filter(([name]) => name === 'save_loadout').at(-1)![1] as { loadout: Loadout }
  return args.loadout.slots
}

test('picks a skin for a shared weapon on both sides', async () => {
  const { call, user } = show()
  await user.click(await screen.findByRole('button', { name: 'Zeus x27, Skin wählen' }))
  await user.click(await screen.findByRole('button', { name: /Olympus/ }))
  expect(await screen.findByRole('switch', { name: 'Auch auf der CT-Seite' })).toBeChecked()
  await user.click(screen.getByRole('button', { name: 'Ins Loadout' }))
  expect(await screen.findByRole('button', { name: /^Zeus x27: Zeus x27 \| Olympus.*auf beiden Seiten/ })).toBeVisible()
  expect(savedSlots(call).filter(({ skin }) => skin?.startsWith('Zeus x27')).map(({ team }) => team)).toEqual(['t', 'ct'])
})

test('fits the budget and takes it back', async () => {
  const { call, user } = show()
  const budget = await screen.findByLabelText('Budget')
  const before = (await call.mock.results.find((_, index) => call.mock.calls[index]![0] === 'list_loadouts')!.value) as Loadout[]
  await user.type(budget, '150{Enter}')
  await user.click(await screen.findByRole('button', { name: 'Ins Budget bringen' }))
  await user.click(await screen.findByRole('button', { name: 'Rückgängig' }))
  await waitFor(() => expect(savedSlots(call)).toEqual(before[0]!.slots))
  expect(await screen.findByRole('button', { name: 'Ins Budget bringen' })).toBeVisible()
})

test('taking the budget fit back keeps a new name', async () => {
  const { call, user } = show()
  await user.type(await screen.findByLabelText('Budget'), '150{Enter}')
  await user.click(await screen.findByRole('button', { name: 'Ins Budget bringen' }))
  await screen.findByRole('button', { name: 'Rückgängig' })
  await user.click(screen.getByRole('button', { name: 'Loadout bearbeiten' }))
  const name = await screen.findByRole('textbox', { name: 'Name' })
  await user.clear(name)
  await user.type(name, 'Neuer Name{Enter}')
  await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Name' })).toBeNull())
  await user.click(screen.getByRole('button', { name: 'Rückgängig' }))
  await screen.findByRole('button', { name: 'Ins Budget bringen' })
  const saved = call.mock.calls.filter(([command]) => command === 'save_loadout').at(-1)![1] as { loadout: Loadout }
  expect(saved.loadout.name).toBe('Neuer Name')
})

test('puts only missing skins on the buy list that are not there yet', async () => {
  const { call, user, goTo, mock } = show()
  await mock.call('add_entry', { entry: { side: 'buy', name: 'AWP | Neo-Noir (Factory New)', quantity: 1, targetCents: null } })
  await user.click(await screen.findByRole('button', { name: /auf die Kaufliste$/ }))
  await user.click(await screen.findByRole('button', { name: 'Auf der Kaufliste, zum Tauschplan' }))
  expect(goTo).toHaveBeenCalledWith('plan')
  const added = call.mock.calls.flatMap(([name, args]) => (name === 'add_entry' ? [(args as { entry: { name: string } }).entry.name] : []))
  expect(added.sort()).toEqual(['Desert Eagle | Printstream (Factory New)', 'MAC-10 | Neon Rider (Factory New)'])
})

test('creates the first loadout from the inventory', async () => {
  let loadouts: Loadout[] = []
  const { call, user } = show({
    list_loadouts: async () => loadouts,
    save_loadout: async ({ loadout }) => {
      const saved = { ...loadout, id: 7, skins: [] }
      loadouts = [saved]
      return saved
    },
  })
  const create = await screen.findByRole('button', { name: 'Loadout anlegen' })
  await waitFor(() => expect(create).toBeEnabled())
  await user.click(create)
  expect(await screen.findByRole('button', { name: /^Messer: ★ Karambit/ })).toBeVisible()
  expect(savedSlots(call)).toHaveLength(40)
})

test('a failed save keeps the picker open and says why', async () => {
  const { user } = show({ save_loadout: () => Promise.reject(new Error('Platte voll')) })
  await user.click(await screen.findByRole('button', { name: 'Zeus x27, Skin wählen' }))
  await user.click(await screen.findByRole('button', { name: /Olympus/ }))
  await user.click(await screen.findByRole('button', { name: 'Ins Loadout' }))
  expect(await screen.findByText(/Nicht gespeichert: Platte voll/)).toBeVisible()
  expect(within(screen.getByRole('dialog')).getByRole('button', { name: 'Ins Loadout' })).toBeEnabled()
})

test('deleting can be undone', async () => {
  const { call, user } = show()
  await user.click(await screen.findByRole('button', { name: 'Loadout bearbeiten' }))
  await user.click(screen.getByRole('button', { name: 'Löschen' }))
  expect(await screen.findByRole('button', { name: 'Loadout anlegen' })).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Rückgängig' }))
  expect(await screen.findByRole('button', { name: /^AK-47: / })).toBeVisible()
  expect(call).toHaveBeenCalledWith('remove_loadout', { id: 1 })
})
