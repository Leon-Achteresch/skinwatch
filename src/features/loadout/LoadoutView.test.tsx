import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { Loadout } from '@/bindings/Loadout'
import { renderWithBackend } from '@/features/settings/testing'
import { LoadoutView } from './LoadoutView'
import { place } from './model'
import { emptySlots } from './slots'

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.open = true
  }
})
afterEach(() => vi.unstubAllGlobals())

const PHONE = 24
const DESKTOP = 90
const windowWidth = (rem: number) =>
  vi.stubGlobal('matchMedia', (query: string) => {
    const [, side, value, unit] = /(min|max)-width: ([\d.]+)(px|rem)/.exec(query) ?? []
    const limit = Number(value) / (unit === 'px' ? 16 : 1)
    return {
      matches: side === 'min' ? rem >= limit : side === 'max' && rem <= limit,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }
  })

const REDLINE = 'AK-47 | Redline (Field-Tested)'
const only = (skin: string | null): Loadout => {
  const slots = emptySlots()
  const index = slots.findIndex(({ weapon }) => weapon === 'AK-47')
  return { id: 7, name: 'Klein', budgetCents: null, slots: place(slots, index, { weapon: 'AK-47', skin }, false), skins: [] }
}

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

test('an owned skin keeps its real price in the picker and says that it costs nothing more', async () => {
  windowWidth(PHONE)
  const { user } = show()
  const tile = await screen.findByRole('button', { name: /^AK-47: .*hast du schon/ })
  const price = tile.getAttribute('aria-label')!.match(/[\d.,]+\s€/)![0].replace(/\s/, ' ')
  await user.click(tile)
  const dialog = within(await screen.findByRole('dialog'))
  const note = await dialog.findByText('Hast du schon, kostet dich nichts extra')
  expect(note.parentElement).toHaveTextContent(price)
  await user.click(dialog.getByRole('button', { name: 'Anderer Skin' }))
  expect(dialog.getByRole('region', { name: 'Skins' })).toHaveFocus()
  expect(await dialog.findByRole('button', { name: /^Redline.*Deins$/ })).toHaveTextContent(price)
  expect(screen.getByRole('dialog')).not.toHaveTextContent(/(^|\D)0(,00)?\s€/)
})

test('an empty loadout talks about empty places instead of 0 €', async () => {
  show({ list_loadouts: async () => [only(null)] })
  expect(await screen.findByText('Dein Loadout ist noch leer')).toBeVisible()
  expect(screen.getByText('0 von 40 Plätzen belegt')).toBeVisible()
  expect(document.body).not.toHaveTextContent('0,00')
})

test('a loadout you own completely has nothing left to buy', async () => {
  show({ list_loadouts: async () => [only(REDLINE)] })
  expect(await screen.findByRole('button', { name: /^Noch zu kaufen\s*Nichts$/ })).toBeDisabled()
  expect(screen.getByText('Du musst nichts mehr kaufen')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /auf die Kaufliste$/ })).toBeNull()
  expect(document.body).not.toHaveTextContent('0,00')
})

test('the budget slider saves when you let go, its right end means no limit', async () => {
  const { call } = show()
  const saved = () => call.mock.calls.flatMap(([name, args]) => (name === 'save_loadout' ? [(args as { loadout: Loadout }).loadout.budgetCents] : []))
  const slider = await screen.findByRole('slider', { name: 'Budget einstellen' })
  fireEvent.change(slider, { target: { value: '15000' } })
  expect(saved()).toEqual([])
  fireEvent.pointerUp(slider)
  expect(screen.getByLabelText('Budget')).toHaveValue('150,00\u00a0€')
  fireEvent.change(slider, { target: { value: slider.getAttribute('max') } })
  fireEvent.pointerUp(slider)
  await waitFor(() => expect(saved()).toEqual([15000, null]))
})

test('a new budget survives while the one before is still being saved', async () => {
  let budgetCents: number | null = null
  let finish = () => {}
  const { call } = show({
    list_loadouts: async () => [{ ...only(null), budgetCents }],
    save_loadout: ({ loadout }) =>
      new Promise((resolve) => {
        finish = () => {
          budgetCents = loadout.budgetCents
          resolve({ ...only(null), budgetCents })
        }
      }),
  })
  const slider = await screen.findByRole('slider', { name: 'Budget einstellen' })
  fireEvent.change(slider, { target: { value: '5000' } })
  fireEvent.pointerUp(slider)
  const add = screen.getByRole('button', { name: 'Neues Loadout' })
  await waitFor(() => expect(add).toBeDisabled())
  fireEvent.change(slider, { target: { value: '8000' } })
  finish()
  await waitFor(() => expect(add).toBeEnabled())
  expect(slider).toHaveValue('8000')
  fireEvent.pointerUp(slider)
  await waitFor(() => expect(call).toHaveBeenLastCalledWith('save_loadout', { loadout: expect.objectContaining({ budgetCents: 8000 }) }))
})

test('back from the details a phone returns to the skin you looked at', async () => {
  windowWidth(PHONE)
  const { user } = show()
  await user.click(await screen.findByRole('button', { name: 'Zeus x27, Skin wählen' }))
  await user.click(await screen.findByRole('button', { name: /Olympus/ }))
  await user.click(await screen.findByRole('button', { name: 'Alle Skins' }))
  expect(screen.getByRole('button', { name: /Olympus/ })).toHaveFocus()
})

test('the arrows on the stage walk through the filled places, also from an empty one', async () => {
  windowWidth(DESKTOP)
  const { user } = show()
  const stage = within(await screen.findByRole('region', { name: 'Ausgewählter Platz' }))
  await user.click(await screen.findByRole('button', { name: 'Handschuhe, Skin wählen' }))
  await user.click(await screen.findByRole('button', { name: 'Schließen' }))
  await user.click(stage.getByRole('button', { name: 'Vorheriger Skin' }))
  expect(await stage.findByRole('heading', { name: 'Neo-Noir' })).toBeVisible()
  await user.click(stage.getByRole('button', { name: 'Nächster Skin' }))
  expect(await stage.findByRole('heading', { name: 'Printstream' })).toBeVisible()
})

test('the list can show only your own skins and can pick one for you', async () => {
  windowWidth(DESKTOP)
  const { user } = show()
  await user.click(await screen.findByRole('button', { name: /^AK-47: / }))
  await user.click(screen.getByRole('button', { name: 'Skin wechseln' }))
  const dialog = within(await screen.findByRole('dialog'))
  expect(await dialog.findByText('Vulcan')).toBeVisible()
  await user.click(dialog.getByRole('button', { name: /^Nur meine/ }))
  expect(dialog.queryByText('Vulcan')).toBeNull()
  await user.click(dialog.getByRole('button', { name: 'Überrasch mich' }))
  expect(await dialog.findByText('Hast du schon, kostet dich nichts extra')).toBeVisible()
  expect(dialog.getByRole('button', { name: 'Übernehmen' })).toBeEnabled()
})

test('beside the board the first click shows a skin on the stage, the second one opens the picker', async () => {
  windowWidth(DESKTOP)
  const { user } = show()
  const stage = within(await screen.findByRole('region', { name: 'Ausgewählter Platz' }))
  await user.click(await screen.findByRole('button', { name: /^AK-47: / }))
  expect(await stage.findByRole('heading', { name: 'Redline' })).toBeVisible()
  expect(screen.queryByRole('dialog')).toBeNull()
  await user.click(screen.getByRole('button', { name: /^AK-47: / }))
  expect(await screen.findByRole('dialog', { name: 'Skin wählen' })).toBeVisible()
})

test('the stage stays where it is when the budget makes its skin cheaper', async () => {
  const { user } = show()
  const stage = within(await screen.findByRole('region', { name: 'Ausgewählter Platz' }))
  expect(stage.getByRole('heading', { name: 'Neo-Noir' })).toBeVisible()
  await user.type(screen.getByLabelText('Budget'), '150{Enter}')
  await user.click(await screen.findByRole('button', { name: 'Ins Budget bringen' }))
  expect(await screen.findByText(/gespart/)).toBeVisible()
  expect(stage.getByRole('heading', { name: 'Neo-Noir' })).toBeVisible()
})

test('taking a skin out frees both sides and can be undone', async () => {
  const { call, user } = show()
  await user.click(await screen.findByRole('button', { name: 'Neo-Noir herausnehmen' }))
  expect(await screen.findByRole('button', { name: 'AWP, Skin wählen' })).toBeVisible()
  expect(savedSlots(call).filter(({ weapon }) => weapon === 'AWP').map(({ skin }) => skin)).toEqual([null, null])
  await user.click(screen.getByRole('button', { name: 'Rückgängig' }))
  expect(await screen.findByRole('button', { name: /^AWP: AWP \| Neo-Noir.*auf beiden Seiten/ })).toBeVisible()
})
