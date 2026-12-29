import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'
import { renderWithBackend } from '@/features/settings/testing'
import { createMockBackend } from '@/lib/mock'
import { setConnection } from '@/lib/platform'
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

const shownItems = () => within(screen.getByRole('list', { name: 'Inventar' })).getAllByRole('listitem')

test('names what a knife without a finish is', async () => {
  renderWithBackend(<InventoryView {...props} />)
  expect(await screen.findByRole('button', { name: '★ Butterfly Knife ansehen' })).toHaveTextContent('Messer, ohne Lackierung')
  expect(screen.getByRole('button', { name: 'Kilowatt Case ansehen' })).toHaveTextContent('Behälter')
})

test('shows the cautious and the patient price with both markets', async () => {
  const mock = createMockBackend()
  renderWithBackend(<InventoryView {...props} />, {
    get_inventory: async () => {
      const inventory = (await mock.call('get_inventory'))!
      const [first] = inventory.items.filter((owned) => owned.item.name === 'Kilowatt Case')
      return {
        ...inventory,
        items: [{ ...first!, quantity: 2, bestSellCents: 100, bestSellMarket: 'Skinport', patientSellCents: 150, patientSellMarket: 'CSFloat' }],
      }
    },
  })
  for (const layout of ['Raster', 'Tabelle']) {
    await userEvent.click(await screen.findByRole('radio', { name: layout }))
    const list = await screen.findByRole(layout === 'Raster' ? 'list' : 'table', { name: 'Inventar' })
    expect(list).toHaveTextContent(/2,00\s€/)
    expect(list).toHaveTextContent('Skinport')
  }
  expect(screen.getByRole('table', { name: 'Inventar' })).toHaveTextContent(/bis 3,00\s€ · CSFloat/)
  await userEvent.click(screen.getByRole('button', { name: 'Kilowatt Case ansehen' }))
  expect(await screen.findByRole('group', { name: 'Bester Verkauf' })).toHaveTextContent(/1,00\s€.*Skinport.*1,50\s€ · CSFloat/)
})

test('a skin that brings nothing after fees says so instead of 0,00 €', async () => {
  const mock = createMockBackend()
  renderWithBackend(<InventoryView {...props} />, {
    get_inventory: async () => {
      const inventory = (await mock.call('get_inventory'))!
      const [first] = inventory.items.filter((owned) => owned.item.name === 'Kilowatt Case')
      const [second] = inventory.items.filter((owned) => owned.item.name === 'Sticker | Crown (Foil)')
      return {
        ...inventory,
        items: [
          { ...first!, bestSellCents: 0, patientSellCents: null },
          { ...second!, bestSellCents: 13, patientSellCents: null },
        ],
      }
    },
  })
  for (const layout of ['Raster', 'Tabelle']) {
    await userEvent.click(await screen.findByRole('radio', { name: layout }))
    const list = await screen.findByRole(layout === 'Raster' ? 'list' : 'table', { name: 'Inventar' })
    expect(list).toHaveTextContent('unter 1 Cent')
    expect(list).toHaveTextContent(/0,13\s€/)
    expect(list).not.toHaveTextContent('0,00')
  }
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
  await userEvent.click(screen.getByRole('button', { name: 'Glock-18 | Fade (Factory New) ansehen' }))
  const dialog = within(await screen.findByRole('dialog', { name: 'Dein Glock-18 | Fade (Factory New)' }))
  expect(dialog.getByText('Nicht verkaufbar')).toBeInTheDocument()
  expect(dialog.getByText('Muster zählt für den Preis')).toBeInTheDocument()
  expect(props.openItem).not.toHaveBeenCalled()
})

test('a click shows everything about exactly this piece', async () => {
  renderWithBackend(<InventoryView {...props} />)
  await userEvent.click(await screen.findByRole('button', { name: 'AK-47 | Redline (Field-Tested) ansehen' }))
  const dialog = within(await screen.findByRole('dialog', { name: 'Dein AK-47 | Redline (Field-Tested)' }))
  expect(dialog.getByRole('group', { name: 'Float' })).toHaveTextContent(/0,\d{4,}.*Muster \d+/)
  expect(dialog.getByRole('group', { name: 'Darauf' })).toHaveTextContent(/Bis der Arzt kommt.*verkratzt.*Anhänger/)
  expect(dialog.getByRole('group', { name: 'Bester Verkauf' })).toHaveTextContent(/Mit Geduld/)
  const price = dialog.getByRole('textbox', { name: /^Kaufpreis AK-47/ })
  await userEvent.clear(price)
  await userEvent.type(price, '1{Enter}')
  await waitFor(() => expect(dialog.getByRole('group', { name: 'Bezahlt' })).toHaveTextContent(/\+22,19/))
  await userEvent.click(dialog.getByRole('button', { name: 'Alle Preise' }))
  expect(props.openItem).toHaveBeenLastCalledWith('AK-47 | Redline (Field-Tested)')
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
})

test('the arrows lead from piece to piece and a piece can be put up for sale', async () => {
  const { call } = renderWithBackend(<InventoryView {...props} />)
  await userEvent.click(await screen.findByRole('button', { name: '★ Butterfly Knife ansehen' }))
  await screen.findByRole('dialog', { name: 'Dein ★ Butterfly Knife' })
  await userEvent.keyboard('{ArrowRight}')
  const next = within(await screen.findByRole('dialog', { name: 'Dein ★ Sport Gloves | Vice (Field-Tested)' }))
  await userEvent.click(next.getByRole('button', { name: 'Vorheriger Skin' }))
  const dialog = within(await screen.findByRole('dialog', { name: 'Dein ★ Butterfly Knife' }))
  await userEvent.click(dialog.getByRole('button', { name: 'Verkaufen' }))
  expect(await dialog.findByRole('button', { name: 'Im Verkauf' })).toBeInTheDocument()
  expect(call).toHaveBeenCalledWith('add_entry', { entry: { side: 'sell', name: '★ Butterfly Knife', quantity: 1, targetCents: null } })
})

test('filters in the table and resets the filter', async () => {
  renderWithBackend(<InventoryView {...props} />)
  await userEvent.click(await screen.findByRole('radio', { name: 'Tabelle' }))
  await userEvent.click(screen.getByRole('button', { name: 'Filter' }))
  await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Kategorie' }), 'Pistole')
  await userEvent.click(screen.getByRole('switch', { name: 'Nur verkaufbar' }))
  await userEvent.keyboard('{Escape}')
  expect(screen.getByRole('button', { name: 'Filter, 2 aktiv' })).toHaveFocus()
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
  await userEvent.click(await screen.findByRole('button', { name: 'Inventar neu laden' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Steam bremst gerade')
  expect(shownItems()).toHaveLength(14)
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
  expect(await screen.findByRole('region', { name: 'Dein Depot' }, { timeout: 4_000 })).toBeInTheDocument()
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
  await waitFor(() => expect(shownItems()).toHaveLength(14))
  expect(await screen.findByRole('dialog', { name: 'Gesperrte Skins (2 von 2)' })).toBeInTheDocument()
  expect(screen.queryByText('Inventar importiert')).not.toBeInTheDocument()
})

test('imports from the dialog and clears the refresh problem', async () => {
  renderWithBackend(<InventoryView {...props} />, { refresh_inventory: failWith('rate_limited') })
  await userEvent.click(await screen.findByRole('button', { name: 'Inventar neu laden' }))
  await userEvent.click(await screen.findByRole('button', { name: 'Selbst importieren' }))
  await userEvent.click(screen.getByRole('textbox', { name: 'Kopierten Text einfügen' }))
  await userEvent.paste('{"assets":[]}')
  await screen.findByRole('dialog', { name: 'Gesperrte Skins (2 von 2)' })
  expect(screen.queryByText('Steam bremst gerade.')).not.toBeInTheDocument()
})

test('closing before the second page says what is missing and leads back to it', async () => {
  const mock = createMockBackend()
  const nothingHidden = async () => ({ ...(await mock.call('get_inventory')), hiddenCount: 0 })
  setConnection({ device: 'browser', mode: 'remote', online: true })
  renderWithBackend(<InventoryView {...props} />, { get_inventory: nothingHidden, import_inventory: nothingHidden })
  await userEvent.click(await screen.findByRole('button', { name: 'Mehr zum Inventar' }))
  await userEvent.click(await screen.findByRole('button', { name: 'Gesperrte Skins holen' }))
  await userEvent.click(screen.getByRole('textbox', { name: 'Kopierten Text einfügen' }))
  await userEvent.paste('{"assets":[]}')
  await screen.findByRole('dialog', { name: 'Gesperrte Skins (2 von 2)' })
  await userEvent.click(screen.getByRole('button', { name: 'Schließen' }))
  expect(await screen.findByText('Die Seite mit den gesperrten Skins fehlt noch')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Weiter' }))
  expect(await screen.findByRole('dialog', { name: 'Gesperrte Skins (2 von 2)' })).toBeInTheDocument()
  act(() => setConnection({ device: 'mac', mode: 'remote', online: true }))
})

test('fetches locked skins through the Steam window', async () => {
  const mock = createMockBackend()
  const load = vi
    .fn(() => mock.call('load_own_inventory'))
    .mockRejectedValueOnce({ code: 'login_cancelled', message: 'Die Anmeldung wurde abgebrochen.' })
    .mockRejectedValueOnce({ code: 'other_account', message: 'Das ist ein anderes Steam-Konto.' })
  renderWithBackend(<InventoryView {...props} />, { get_inventory: () => mock.call('get_inventory'), load_own_inventory: load })
  const button = await screen.findByRole('button', { name: 'Gesperrte Skins holen' })
  await userEvent.click(button)
  await waitFor(() => expect(button).toBeEnabled())
  expect(screen.queryByText('Die Anmeldung wurde abgebrochen.')).not.toBeInTheDocument()
  await userEvent.click(button)
  expect(await screen.findByText('Das ist ein anderes Steam-Konto.')).toBeInTheDocument()
  await userEvent.click(button)
  expect(await screen.findByText('Gesperrte Skins sind jetzt dabei')).toBeInTheDocument()
  await waitFor(() => expect(screen.queryByText(/blendet Steam aus/)).not.toBeInTheDocument())
})

test('a browser fetches locked skins from two copied pages', async () => {
  setConnection({ device: 'browser', mode: 'remote', online: true })
  const { call } = renderWithBackend(<InventoryView {...props} />)
  await userEvent.click(await screen.findByRole('button', { name: 'Gesperrte Skins holen' }))
  expect(screen.getByRole('dialog', { name: 'Dein Inventar (1 von 2)' })).toBeInTheDocument()
  await userEvent.click(screen.getByRole('textbox', { name: 'Kopierten Text einfügen' }))
  await userEvent.paste('{"assets":[]}')
  expect(await screen.findByRole('dialog', { name: 'Gesperrte Skins (2 von 2)' })).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Im Browser öffnen' }))
  expect(call).toHaveBeenCalledWith('open_url', { url: 'https://steamcommunity.com/inventory/76561190000000000/730/16?l=english&count=2000' })
  call.mockClear()
  await userEvent.click(screen.getByRole('textbox', { name: 'Kopierten Text einfügen' }))
  await userEvent.paste('{"success":1,"assets":[{"contextid":"2"}]}')
  expect(await screen.findByRole('alert')).toHaveTextContent('nicht die Seite mit den gesperrten Skins')
  expect(call).not.toHaveBeenCalledWith('import_inventory', expect.anything())
  await userEvent.paste('{"success":1,"assets":[{"contextid":"16"}]}')
  await waitFor(() => expect(screen.getByText('Inventar importiert')).toBeInTheDocument())
  expect(call).toHaveBeenCalledWith('import_inventory', { json: '{"assets":[]}\n{"success":1,"assets":[{"contextid":"16"}]}', complete: true })
  await waitFor(() => expect(screen.queryByText(/blendet Steam aus/)).not.toBeInTheDocument())
  act(() => setConnection({ device: 'mac', mode: 'remote', online: true }))
})

test.each([0, 2])('an empty second page is only fine when Steam hides nothing (%i)', async (hiddenCount) => {
  setConnection({ device: 'browser', mode: 'remote', online: true })
  const mock = createMockBackend()
  const { call } = renderWithBackend(<InventoryView {...props} />, {
    import_inventory: async (args) => ({ ...(await mock.call('import_inventory', args)), hiddenCount }),
  })
  await userEvent.click(await screen.findByRole('button', { name: 'Gesperrte Skins holen' }))
  await userEvent.click(screen.getByRole('textbox', { name: 'Kopierten Text einfügen' }))
  await userEvent.paste('{"assets":[]}')
  await screen.findByRole('dialog', { name: 'Gesperrte Skins (2 von 2)' })
  call.mockClear()
  await userEvent.click(screen.getByRole('textbox', { name: 'Kopierten Text einfügen' }))
  await userEvent.paste('null')
  if (hiddenCount) expect(await screen.findByRole('alert')).toHaveTextContent('Steam blendet noch Skins aus')
  else await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  expect(call).not.toHaveBeenCalledWith('import_inventory', expect.anything())
  act(() => setConnection({ device: 'mac', mode: 'remote', online: true }))
})

test('marks the total as incomplete when Steam hides items', async () => {
  renderWithBackend(<InventoryView {...props} />)
  expect(await screen.findByText('2 Gegenstände blendet Steam aus (meist Handelssperre)')).toBeInTheDocument()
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
  await waitFor(() => expect(shownItems()).toHaveLength(14))
})

test('names a problem at Steam and offers the way around it', async () => {
  const fail = () => Promise.reject({ code: 'steam_unavailable', message: 'Steam ist gestört.' })
  let stored = true
  renderWithBackend(<InventoryView {...props} />, {
    get_inventory: async () => (stored ? createMockBackend().call('get_inventory') : fail()),
    refresh_inventory: fail,
  })
  await userEvent.click(await screen.findByRole('button', { name: 'Inventar neu laden' }))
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
  const depot = within(await screen.findByRole('region', { name: 'Dein Depot' }))
  expect(depot.getAllByText('unbekannt')).toHaveLength(2)
  expect(depot.queryByText('0,00 €')).not.toBeInTheDocument()
  expect(depot.queryByRole('slider')).not.toBeInTheDocument()
})

test('offers the Steam connection without an account', async () => {
  history.replaceState(null, '', '/?onboarding')
  renderWithBackend(<InventoryView {...props} />)
  history.replaceState(null, '', '/')
  await userEvent.click(await screen.findByRole('button', { name: 'Mit Steam anmelden' }))
  expect(await screen.findByRole('region', { name: 'Dein Depot' })).toBeInTheDocument()
})

test('checks the chosen skins in the trade-up calculator', async () => {
  renderWithBackend(<InventoryView {...props} />)
  await userEvent.click(await screen.findByRole('checkbox', { name: 'AK-47 | Redline (Field-Tested) auswählen' }))
  await userEvent.click(screen.getByRole('button', { name: 'Trade-Up prüfen' }))
  const dialog = await screen.findByRole('dialog', { name: 'Trade-Up-Rechner' })
  expect(within(dialog).getAllByText(/Redline/).length).toBeGreaterThan(0)
  expect(await within(dialog).findByText(/Durchschnitt, kein Versprechen/)).toBeInTheDocument()

  await userEvent.click(within(dialog).getByRole('button', { name: /^Platz 1:/ }))
  const float = within(dialog).getByRole('textbox', { name: 'Float' })
  await userEvent.clear(float)
  await userEvent.type(float, '0,05')
  expect(await within(dialog).findByText(/^Diesen Float gibt es bei diesem Zustand nicht/)).toBeInTheDocument()
  expect(float).toBeInvalid()
  await userEvent.clear(float)
  await userEvent.type(float, '0,2')
  await waitFor(() => expect(float).toBeValid())
})

test('an empty inventory still asks what the last skins sold for', async () => {
  const empty = { ...(await createMockBackend().call('get_inventory')), items: [], totalBestCents: 0, hiddenCount: 0 }
  const slowly = () => new Promise<typeof empty>((resolve) => setTimeout(resolve, 20, empty))
  const { client } = renderWithBackend(<InventoryView {...props} />, { get_inventory: slowly })
  await userEvent.click(await screen.findByRole('button', { name: 'Eintragen' }))
  expect(screen.getByText('Keine CS2-Items gefunden')).toBeInTheDocument()
  const price = await screen.findByRole('textbox', { name: /^Verkaufspreis/ })
  await userEvent.type(price, '180,50')
  await act(() => client.invalidateQueries({ queryKey: ['inventory'] }))
  expect(price).toBeInTheDocument()
  expect(price).toHaveValue('180,50')
  await userEvent.type(price, '{Enter}')
  expect(await screen.findByText(/^\+6,50.€ Gewinn eingetragen$/)).toBeInTheDocument()
  expect(await screen.findByText(/^Mit verkauften Skins/)).toBeInTheDocument()
  cleanup()
  renderWithBackend(<InventoryView {...props} />, {
    get_inventory: async () => empty,
    get_depot: async () => ({ days: [], earlier: [], gone: [], settledCents: null }),
  })
  expect(await screen.findByText('Keine CS2-Items gefunden')).toBeInTheDocument()
  expect(screen.queryByRole('region', { name: 'Dein Depot' })).not.toBeInTheDocument()
})

test('shows what went up and what a case is worth', async () => {
  renderWithBackend(<InventoryView {...props} />)
  await userEvent.click(await screen.findByRole('button', { name: 'Alle Bewegungen' }))
  expect(await screen.findByRole('heading', { name: /^Gestiegen/ })).toBeInTheDocument()
  const cases = (await screen.findByRole('heading', { name: /^Kisten/ })).closest('li')!
  await userEvent.click(within(cases).getByRole('button', { name: /Kilowatt Case/ }))
  expect(props.openItem).toHaveBeenLastCalledWith('Kilowatt Case')
})

const plain = (element: HTMLElement) => element.textContent?.replaceAll('\u00a0', ' ')

test('shows the depot with profit and walks through its days', async () => {
  renderWithBackend(<InventoryView {...props} />)
  const depot = within(await screen.findByRole('region', { name: 'Dein Depot' }))
  const slider = await depot.findByRole('slider', { name: 'Tag im Depotverlauf' })
  expect(slider).toHaveAttribute('aria-valuetext', expect.stringMatching(/^Heute: /))
  expect(depot.getByText(/heute$/)).toBeInTheDocument()
  slider.focus()
  await userEvent.keyboard('{Home}')
  expect(slider).toHaveAttribute('aria-valuenow', '0')
  await userEvent.click(depot.getByRole('radio', { name: '90 Tage' }))
  await userEvent.type(slider, '{Home}')
  expect(depot.getByText(/· geschätzt$/)).toBeInTheDocument()
  expect(depot.getByText(/^gestrichelt/)).toBeInTheDocument()
  expect(depot.getByRole('button', { name: /^Dein Gewinn/ })).toHaveTextContent('17 von 25 eingetragen')
  await userEvent.click(depot.getByRole('button', { name: /^Größter Posten/ }))
  expect(props.openItem).toHaveBeenLastCalledWith('★ Karambit | Doppler Phase 2 (Factory New)')
})

test('keeps paid prices, dates and settles a skin that left', async () => {
  const { call } = renderWithBackend(<InventoryView {...props} />)
  await userEvent.click(await screen.findByRole('button', { name: /^Dein Gewinn/ }))
  const dialog = within(await screen.findByRole('dialog', { name: 'Kaufpreise' }))
  const gloves = dialog.getByRole('textbox', { name: /^Kaufpreis ★ Sport Gloves/ })
  const row = within(gloves.closest('li')!)
  expect(row.getByLabelText(/^Kaufdatum/)).toBeDisabled()
  await userEvent.type(gloves, '800{Enter}')
  expect(plain(await row.findByText(/^\+/))).toBe('+67,48 €')
  await waitFor(() => expect(row.getByLabelText(/^Kaufdatum/)).toBeEnabled())
  fireEvent.change(row.getByLabelText(/^Kaufdatum/), { target: { value: '2026-01-05' } })
  expect(await row.findByText('1 Jahr ab 05.01.2027')).toBeInTheDocument()
  const boughtAt = new Date(2026, 0, 5, 12).getTime()
  expect(call).toHaveBeenCalledWith('set_purchase', { assetId: '1008', purchase: { priceCents: 80_000, boughtAt } })
  await userEvent.clear(gloves)
  await userEvent.tab()
  await waitFor(() => expect(call).toHaveBeenCalledWith('set_purchase', { assetId: '1008', purchase: null }))

  const gone = within(dialog.getByRole('region', { name: 'Nicht mehr im Inventar' }))
  expect(gone.getByRole('button', { name: 'Fertig' })).toBeDisabled()
  await userEvent.type(gone.getByRole('textbox'), '180,50{Enter}')
  expect(call).toHaveBeenCalledWith('settle_purchase', { id: 1, soldCents: 18_050 })
  expect(await screen.findByText(/^\+6,50.€ Gewinn eingetragen$/)).toBeInTheDocument()
  await waitFor(() => expect(dialog.queryByRole('region', { name: 'Nicht mehr im Inventar' })).not.toBeInTheDocument())
})

test('says why a paid price was not kept', async () => {
  renderWithBackend(<InventoryView {...props} />, { set_purchase: failWith('io') })
  await userEvent.click(await screen.findByRole('button', { name: /^Dein Gewinn/ }))
  const price = () => screen.findByRole('textbox', { name: /^Kaufpreis ★ Butterfly/ })
  await userEvent.type(await price(), '5{Enter}')
  expect(await screen.findByText('Fehler io')).toBeInTheDocument()
  expect(await price()).toHaveValue('')
})

test('starts without a history and without paid prices', async () => {
  renderWithBackend(<InventoryView {...props} />, {
    get_depot: async () => ({ days: [], earlier: [], gone: [], settledCents: null }),
    get_inventory: async () => {
      const inventory = await createMockBackend().call('get_inventory')
      return { ...inventory, items: inventory.items.map((item) => ({ ...item, purchase: null })) }
    },
  })
  const depot = within(await screen.findByRole('region', { name: 'Dein Depot' }))
  expect(await depot.findByText('Dein Verlauf startet heute.')).toBeInTheDocument()
  expect(depot.queryByRole('slider')).not.toBeInTheDocument()
  expect(depot.getByRole('button', { name: /^Dein Gewinn/ })).toHaveTextContent('Was hast du bezahlt?')
})
