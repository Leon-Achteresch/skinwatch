import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'
import { renderWithBackend } from '@/features/settings/testing'
import { createMockBackend } from '@/lib/mock'
import { InventoryView } from './InventoryView'

const props = { openItem: vi.fn(), openSearch: vi.fn(), goTo: vi.fn() }
const failWith = (code: string) => () => Promise.reject({ code, message: `Fehler ${code}` })

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true
  }
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(800)
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(2000)
})

test('names what a knife without a finish is', async () => {
  renderWithBackend(<InventoryView {...props} />)
  expect(await screen.findByRole('button', { name: '★ Butterfly Knife vergleichen' })).toHaveTextContent('Messer, ohne Lackierung')
  expect(screen.getByRole('button', { name: 'Kilowatt Case vergleichen' })).toHaveTextContent('Behälter')
})

test('adds selected items and part of a stack to the sell list', async () => {
  const { mock } = renderWithBackend(<InventoryView {...props} />)
  await userEvent.click(await screen.findByRole('checkbox', { name: 'Kilowatt Case auswählen' }))
  const amount = screen.getByRole('spinbutton', { name: 'Anzahl Kilowatt Case' })
  await userEvent.clear(amount)
  await userEvent.type(amount, '5')
  await userEvent.click(screen.getByRole('checkbox', { name: 'AK-47 | Redline (Field-Tested) auswählen' }))
  const bar = screen.getByRole('region', { name: 'Auswahl' })
  expect(bar).toHaveTextContent('6 ausgewählt')

  await userEvent.click(within(bar).getByRole('button', { name: 'In den Verkauf übernehmen' }))
  expect(await screen.findByText('5 Items im Verkauf, 1 schon dabei')).toBeInTheDocument()
  expect(screen.queryByRole('region', { name: 'Auswahl' })).not.toBeInTheDocument()
  const sells = (await mock.call('list_entries')).filter((entry) => entry.side === 'sell')
  expect(sells.filter((entry) => entry.item.name === 'Kilowatt Case')).toMatchObject([{ quantity: 5 }])
  expect(sells.filter((entry) => entry.item.name.startsWith('AK-47 | Redline'))).toMatchObject([{ quantity: 1 }])
})

test('keeps failed items selected and says why', async () => {
  renderWithBackend(<InventoryView {...props} />, { add_entry: failWith('io') })
  await userEvent.click(await screen.findByRole('checkbox', { name: 'Sticker | Crown (Foil) auswählen' }))
  await userEvent.click(screen.getByRole('button', { name: 'In den Verkauf übernehmen' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('1 nicht übernommen: Fehler io')
  expect(screen.getByRole('region', { name: 'Auswahl' })).toHaveTextContent('1 ausgewählt')
})

test('shows trade hold, opens an item and cannot select unsellable items', async () => {
  renderWithBackend(<InventoryView {...props} />)
  expect(await screen.findByText(/^Handelbar ab \d\d\.\d\d\.$/)).toBeInTheDocument()
  expect(screen.queryByRole('checkbox', { name: /Glock-18/ })).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Glock-18 | Fade (Factory New) vergleichen' }))
  expect(props.openItem).toHaveBeenCalledWith('Glock-18 | Fade (Factory New)')
})

test('filters in the table and resets the filter', async () => {
  renderWithBackend(<InventoryView {...props} />)
  await userEvent.click(await screen.findByRole('radio', { name: 'Tabelle' }))
  await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Kategorie' }), 'Pistole')
  await userEvent.click(screen.getByRole('switch', { name: 'Nur verkaufbar' }))
  expect(screen.getAllByRole('row')).toHaveLength(4)
  await userEvent.type(screen.getByRole('searchbox'), 'gibt es nicht')
  await userEvent.click(screen.getByRole('button', { name: 'Filter zurücksetzen' }))
  expect(screen.getAllByRole('row')).toHaveLength(15)
})

test('explains how to open a private inventory', async () => {
  const { call } = renderWithBackend(<InventoryView {...props} />, { get_inventory: failWith('private_inventory') })
  await userEvent.click(await screen.findByRole('button', { name: 'Bei Steam freigeben' }))
  expect(call).toHaveBeenCalledWith('open_url', { url: 'https://steamcommunity.com/my/edit/settings' })
})

test('keeps the last inventory when Steam limits the refresh', async () => {
  renderWithBackend(<InventoryView {...props} />, { refresh_inventory: failWith('rate_limited') })
  await userEvent.click(await screen.findByRole('button', { name: 'Neu laden' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Steam bremst gerade')
  expect(screen.getAllByRole('listitem')).toHaveLength(14)
})

test('shows the way out at once when Steam refuses the load after the login', async () => {
  let connected = false
  const { mock, call } = renderWithBackend(<InventoryView {...props} />, {
    get_state: async () => {
      const state = await mock.call('get_state')
      return connected ? state : { ...state, account: null }
    },
    steam_login: async () => {
      connected = true
      return mock.call('steam_login')
    },
    get_inventory: async () => ({ items: [], totalBestCents: 0, hiddenCount: 0, fetchedAt: null }),
    refresh_inventory: failWith('rate_limited'),
  })
  await userEvent.click(await screen.findByRole('button', { name: 'Mit Steam anmelden' }))
  expect(await screen.findByText('Steam bremst gerade')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Im Browser öffnen' })).toBeEnabled()
  expect(call.mock.calls.filter(([name]) => name === 'refresh_inventory')).toHaveLength(1)
})

test('waits for a load that is already running', async () => {
  const mock = createMockBackend()
  const refresh = vi.fn(() => mock.call('refresh_inventory')).mockRejectedValueOnce({ code: 'busy', message: 'Wird gerade geladen.' })
  renderWithBackend(<InventoryView {...props} />, {
    get_inventory: async () => ({ items: [], totalBestCents: 0, hiddenCount: 0, fetchedAt: null }),
    refresh_inventory: refresh,
  })
  await waitFor(() => expect(refresh).toHaveBeenCalledOnce())
  expect(screen.getByRole('status', { name: 'Inventar wird geladen' })).toBeInTheDocument()
  expect(screen.queryByText('Wird gerade geladen.')).not.toBeInTheDocument()
  expect(await screen.findByText('Bestmöglicher Erlös', {}, { timeout: 4_000 })).toBeInTheDocument()
})

test('imports pasted inventory text when Steam refuses the first load', async () => {
  const mock = createMockBackend()
  let imported = false
  const { call } = renderWithBackend(<InventoryView {...props} />, {
    get_inventory: () => (imported ? mock.call('get_inventory') : failWith('rate_limited')()),
    import_inventory: async (args) => {
      const result = await mock.call('import_inventory', args)
      imported = true
      return result
    },
  })
  await userEvent.click(await screen.findByRole('button', { name: 'Im Browser öffnen' }))
  expect(call).toHaveBeenCalledWith('open_inventory_page', undefined)
  const field = screen.getByRole('textbox', { name: 'Kopierten Text einfügen' })
  expect(field).toHaveFocus()
  call.mockClear()
  await userEvent.paste('null')
  expect(await screen.findByRole('alert')).toHaveTextContent('Das ist kein Steam-Inventar')
  expect(field).toHaveValue('null')
  expect(call.mock.calls.map(([name]) => name)).toEqual(['import_inventory'])
  await userEvent.paste('{"assets":[]}')
  await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(14))
  expect(await screen.findByText('Inventar importiert')).toBeInTheDocument()
})

test('imports from the dialog and clears the refresh problem', async () => {
  renderWithBackend(<InventoryView {...props} />, { refresh_inventory: failWith('rate_limited') })
  await userEvent.click(await screen.findByRole('button', { name: 'Neu laden' }))
  await userEvent.click(await screen.findByRole('button', { name: 'Selbst importieren' }))
  await userEvent.click(screen.getByRole('textbox', { name: 'Kopierten Text einfügen' }))
  await userEvent.paste('{"assets":[]}')
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  expect(screen.queryByText('Steam bremst gerade.')).not.toBeInTheDocument()
})

test('marks the total as incomplete when Steam hides items', async () => {
  renderWithBackend(<InventoryView {...props} />)
  expect(await screen.findByText('2 Gegenstände blendet Steam aus (meist Handelssperre)')).toBeInTheDocument()
  expect(screen.getByText('unvollständig')).toBeInTheDocument()
})

test('recovers from a failed first load', async () => {
  const mock = createMockBackend()
  let blocked = true
  renderWithBackend(<InventoryView {...props} />, {
    get_inventory: () => (blocked ? failWith('rate_limited')() : mock.call('get_inventory')),
  })
  expect(await screen.findByText('Steam bremst gerade')).toBeInTheDocument()
  blocked = false
  await userEvent.click(screen.getByRole('button', { name: 'Noch einmal versuchen' }))
  await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(14))
})

test('names a problem at Steam and offers the way around it', async () => {
  const fail = () => Promise.reject({ code: 'steam_unavailable', message: 'Steam ist gestört.' })
  let stored = true
  renderWithBackend(<InventoryView {...props} />, {
    get_inventory: async () => (stored ? createMockBackend().call('get_inventory') : fail()),
    refresh_inventory: fail,
  })
  await userEvent.click(await screen.findByRole('button', { name: 'Neu laden' }))
  const banner = await screen.findByRole('alert')
  expect(banner).toHaveTextContent('Steam antwortet nicht. Steam ist gestört. Du siehst den letzten Stand.')
  expect(within(banner).getByRole('button', { name: 'Selbst importieren' })).toBeEnabled()

  stored = false
  cleanup()
  renderWithBackend(<InventoryView {...props} />, { get_inventory: fail })
  expect(await screen.findByText(/^Steam ist gestört\. Hol dein Inventar kurz selbst oder versuch es/)).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Im Browser öffnen' })).toBeEnabled()
  expect(screen.getByRole('button', { name: 'Noch einmal versuchen' })).toBeEnabled()
})

test('says unknown instead of a zero total', async () => {
  renderWithBackend(<InventoryView {...props} />, {
    get_inventory: async () => {
      const inventory = await createMockBackend().call('get_inventory')
      return { ...inventory, totalBestCents: 0, items: inventory.items.map((item) => ({ ...item, bestSellCents: null })) }
    },
  })
  expect(await screen.findByText('unbekannt')).toBeInTheDocument()
})

test('offers the Steam connection without an account', async () => {
  history.replaceState(null, '', '/?onboarding')
  renderWithBackend(<InventoryView {...props} />)
  history.replaceState(null, '', '/')
  await userEvent.click(await screen.findByRole('button', { name: 'Mit Steam anmelden' }))
  expect(await screen.findByText('Bestmöglicher Erlös')).toBeInTheDocument()
})
