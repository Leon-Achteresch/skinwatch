import { dehydrate } from '@tanstack/react-query'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { App } from './App'
import { renderWithBackend } from './features/settings/testing'
import { showLastKnown } from './lib/lastKnown'
import { createMockBackend } from './lib/mock'
import { setOnline } from './lib/platform'

const offline = () => Promise.reject({ code: 'offline', message: 'Der Server ist nicht erreichbar.' })
const startAt = (address: string) => history.replaceState(null, '', address)
const network = (event: 'online' | 'offline') => act(() => void window.dispatchEvent(new Event(event)))

beforeEach(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true
  }
})
afterEach(async () => {
  vi.useRealTimers()
  cleanup()
  await settled()
  startAt('/')
})

test('keeps the last data while the server is away and reloads everything afterwards', async () => {
  startAt('/#plan')
  const { call } = renderWithBackend(<App />)
  expect(await screen.findByText('Du zahlst noch')).toBeInTheDocument()
  network('offline')
  expect(screen.queryByText(/^Offline seit/)).not.toBeInTheDocument()
  expect(await screen.findByText(/^Offline seit \d\d:\d\d\.$/, {}, { timeout: 4_000 })).toBeInTheDocument()

  await userEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }))
  expect(await screen.findByText('Immer noch nicht erreichbar.')).toBeInTheDocument()
  expect(screen.getByText('Du zahlst noch')).toBeInTheDocument()

  call.mockClear()
  network('online')
  await waitFor(() => expect(call.mock.calls.map(([name]) => name)).toEqual(expect.arrayContaining(['get_state', 'list_entries', 'compute_plan'])))
  expect(screen.queryByText(/^Offline seit/)).not.toBeInTheDocument()
})

test('an old inventory is loaded again when the app is opened, a fresh one is not', async () => {
  const stored = await createMockBackend().call('get_inventory')
  const openWith = (hours: number) =>
    renderWithBackend(<App />, { get_inventory: async () => ({ ...stored, fetchedAt: Date.now() - hours * 3_600_000 }) })
  const old = openWith(7)
  await waitFor(() => expect(old.call).toHaveBeenCalledWith('refresh_inventory'))
  cleanup()
  const recent = openWith(5)
  await waitFor(() => expect(recent.call).toHaveBeenCalledWith('get_inventory'))
  await settled()
  expect(recent.call).not.toHaveBeenCalledWith('refresh_inventory')
})

const back = async () => {
  await act(() => new Promise<void>((resolve) => {
    window.addEventListener('popstate', () => setTimeout(resolve), { once: true })
    history.back()
  }))
}
const goTo = (name: string) => userEvent.click(screen.getAllByRole('button', { name })[0]!)
const settled = () => act(() => new Promise((resolve) => setTimeout(resolve, 20)))

test('goes back through the dialog and then through the views', async () => {
  renderWithBackend(<App />)
  await screen.findByRole('heading', { name: 'Für dich' })
  await goTo('Marktplätze')
  await userEvent.click(await screen.findByRole('button', { name: 'CSFloat' }))
  expect(screen.getByRole('dialog')).toBeInTheDocument()
  await settled()

  await back()
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(screen.getByRole('heading', { name: 'Marktplätze' })).toBeInTheDocument()
  await back()
  expect(screen.getByRole('heading', { name: 'Dashboard' })).toBeInTheDocument()
})

test('a dialog closed by hand leaves no extra step back and the address keeps the view', async () => {
  renderWithBackend(<App />)
  await screen.findByRole('heading', { name: 'Für dich' })
  await goTo('Marktplätze')
  await userEvent.click(await screen.findByRole('button', { name: 'Skinport' }))
  await settled()
  await userEvent.click(screen.getByRole('button', { name: 'Schließen' }))
  await settled()
  expect(location.hash).toBe('#markets')
  await back()
  expect(screen.getByRole('heading', { name: 'Dashboard' })).toBeInTheDocument()
})

test('starts in the view of the address', async () => {
  startAt('/#alerts')
  renderWithBackend(<App />)
  expect(await screen.findByRole('heading', { name: 'Alarme' })).toBeInTheDocument()
})

test('stays quiet about a short drop', () => {
  vi.useFakeTimers()
  renderWithBackend(<App />)
  act(() => setOnline(false))
  act(() => void vi.advanceTimersByTime(1_500))
  act(() => setOnline(true))
  act(() => void vi.advanceTimersByTime(5_000))
  expect(screen.queryByText(/^Offline seit/)).not.toBeInTheDocument()
})

test('starts without a connection, still lets you sign out and recovers', async () => {
  let reachable = false
  const { mock } = renderWithBackend(<App />, { get_state: () => (reachable ? mock.call('get_state') : offline()) })
  expect(await screen.findByRole('alert')).toHaveTextContent('Keine Verbindung')
  await userEvent.click(screen.getByRole('button', { name: 'Dein Konto' }))
  await userEvent.click(screen.getByRole('menuitem', { name: 'Abmelden' }))
  expect(await screen.findByRole('dialog', { name: /abmelden/i })).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Schließen' }))

  await userEvent.click(screen.getAllByRole('button', { name: 'Tauschplan' })[0]!)
  reachable = true
  await userEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }))
  expect(await screen.findByText('Du zahlst noch')).toBeInTheDocument()
})

test('starts without a connection with what was known last and says so', async () => {
  startAt('/#plan')
  const { client } = renderWithBackend(<App />)
  await screen.findByText('Du zahlst noch')
  localStorage.setItem('skinwatch.last', JSON.stringify(dehydrate(client)))
  cleanup()
  startAt('/?offline#plan')
  const later = renderWithBackend(<App />)
  expect(await screen.findByRole('alert')).toHaveTextContent('Keine Verbindung')
  act(() => showLastKnown(later.client))
  expect(await screen.findByText('Du zahlst noch')).toBeInTheDocument()
  expect(await screen.findByText(/^Offline seit/, {}, { timeout: 4_000 })).toBeInTheDocument()
  localStorage.clear()
})

test('opens a skin as its own page, names the way back and returns to the row', async () => {
  startAt('/#plan')
  renderWithBackend(<App />)
  const row = (await screen.findAllByRole('button', { name: /^Details zu/ }))[0]!
  await userEvent.click(row)
  expect(await screen.findByRole('region', { name: /^Skin Desert Eagle/ })).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Zurück zu Tauschplan' }))
  await waitFor(() => expect(screen.queryByRole('region', { name: /^Skin/ })).not.toBeInTheDocument())
  expect(row).toHaveFocus()
})

test('closes a sheet with a swipe down on a phone', async () => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('max-width'),
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }))
  startAt('/#plan')
  renderWithBackend(<App />)
  await userEvent.click((await screen.findAllByRole('button', { name: /^Details zu/ }))[0]!)
  await userEvent.click(await screen.findByRole('button', { name: 'Bild groß ansehen' }))
  const sheet = await screen.findByRole('dialog', { name: /^Bild von/ })
  const swipe = (distance: number) => {
    fireEvent.touchStart(sheet, { touches: [{ clientY: 20 }] })
    fireEvent.touchMove(sheet, { changedTouches: [{ clientY: 20 + distance }] })
    fireEvent.touchEnd(sheet, { changedTouches: [{ clientY: 20 + distance }] })
  }
  swipe(40)
  expect(sheet).toBeInTheDocument()
  expect(sheet.style.translate).toBe('')
  swipe(200)
  await waitFor(() => expect(sheet).not.toBeInTheDocument())
  vi.unstubAllGlobals()
})

test('tells a guest that newer prices come on their own', async () => {
  const { mock } = renderWithBackend(<App />, {
    get_state: async () => ({ ...(await mock.call('get_state')), isOwner: false, lastRefreshAt: Date.now() - 6 * 60_000 }),
    refresh_prices: async () => null,
  })
  await screen.findByRole('heading', { name: 'Für dich' })
  await userEvent.click(screen.getByRole('button', { name: 'Preise aktualisieren' }))
  expect(await screen.findByText('Preise vor 6 Minuten geladen. Neue kommen von selbst.')).toBeInTheDocument()
})

test('says that fresh prices are up to date instead of doing nothing visible', async () => {
  let loadedAt = Date.now() - 3 * 60_000
  const { mock, call } = renderWithBackend(<App />, {
    get_state: async () => ({ ...(await mock.call('get_state')), lastRefreshAt: loadedAt }),
    refresh_prices: async () => null,
  })
  await screen.findByRole('heading', { name: 'Für dich' })
  const refresh = screen.getByRole('button', { name: 'Preise aktualisieren' })
  await userEvent.click(refresh)
  expect(await screen.findByText('Preise sind aktuell, vor 3 Minuten geladen')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Hinweis schließen' }))

  loadedAt = Date.now() - 6 * 60_000
  network('online')
  await screen.findAllByText('Preise vor 6 Minuten')
  call.mockClear()
  await userEvent.click(refresh)
  await waitFor(() => expect(call).toHaveBeenCalledWith('refresh_prices', undefined))
  expect(screen.queryByText(/^Preise sind aktuell/)).not.toBeInTheDocument()
})

test('greets on the first screen and leads to the profile', async () => {
  renderWithBackend(<App />)
  expect(await screen.findByRole('heading', { name: /^(Noch wach|Guten Morgen|Hallo|Guten Abend), / })).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Dein Konto' }))
  await userEvent.click(screen.getByRole('menuitem', { name: 'Profil' }))
  expect(await screen.findByRole('heading', { name: 'Deine Vitrine' })).toBeInTheDocument()
  expect(location.hash).toBe('#profile')
  expect(document.title).toMatch(/Profil · Skinwatch$/)
})

test('opens the skin of a tapped message and forgets it in the address', async () => {
  startAt(`/?item=${encodeURIComponent('AWP | Asiimov (Field-Tested)')}#alerts`)
  renderWithBackend(<App />)
  expect(await screen.findByRole('region', { name: /^Skin AWP/ })).toBeInTheDocument()
  expect(location.search + location.hash).toBe('#alerts')
  await userEvent.click(screen.getByRole('button', { name: 'Zurück zu Alarme' }))
  expect(screen.getByRole('heading', { name: 'Alarme' })).toBeInTheDocument()
})

test('keeps what belongs together in one place and marks where you are', async () => {
  const scrollTo = vi.fn()
  Element.prototype.scrollTo = scrollTo
  startAt('/#tradeups')
  renderWithBackend(<App />)
  const siblings = within(await screen.findByRole('navigation', { name: 'Handeln' }))
  expect(siblings.getAllByRole('button').map(({ textContent }) => textContent)).toEqual(['Tauschplan', 'Trade-Ups', 'Kisten', 'Alarme', 'Marktplätze'])
  expect(siblings.getByRole('button', { name: 'Trade-Ups' })).toHaveAttribute('aria-current', 'page')
  const [, tabs] = screen.getAllByRole('navigation', { name: 'Hauptnavigation' })
  expect(within(tabs!).getByRole('button', { name: 'Handeln' })).toHaveAttribute('aria-current', 'page')
  await userEvent.click(within(tabs!).getByRole('button', { name: 'Ausrüstung' }))
  expect(location.hash).toBe('#loadout')
  await userEvent.click(within(screen.getByRole('navigation', { name: 'Ausrüstung' })).getByRole('button', { name: 'Anprobe' }))
  await userEvent.click(within(tabs!).getByRole('button', { name: 'Ausrüstung' }))
  expect(location.hash).toBe('#tryon')
  expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'smooth' })
  await userEvent.click(within(tabs!).getByRole('button', { name: 'Start' }))
  expect(screen.queryByRole('navigation', { name: 'Ausrüstung' })).not.toBeInTheDocument()
})

test('reaches views and settings by typing in the search', async () => {
  renderWithBackend(<App />)
  await screen.findByRole('heading', { name: 'Für dich' })
  await userEvent.keyboard('{Meta>}k{/Meta}')
  await userEvent.type(await screen.findByRole('combobox', { name: 'Skin suchen' }), 'inven{Enter}')
  expect(screen.getByRole('heading', { name: 'Inventar' })).toBeInTheDocument()
  expect(screen.queryByRole('combobox', { name: 'Skin suchen' })).not.toBeInTheDocument()
})

test('shows what happened behind the bell and jumps on from there', async () => {
  const { call } = renderWithBackend(<App />)
  await userEvent.click(await screen.findByRole('button', { name: /^Mitteilungen, \d+ neu$/ }))
  const panel = await screen.findByRole('dialog', { name: 'Mitteilungen' })
  await waitFor(() => expect(call).toHaveBeenCalledWith('mark_alerts_seen', undefined))
  await userEvent.click(within(panel).getByRole('button', { name: 'Schnäppchen' }))
  expect(screen.queryByRole('dialog', { name: 'Mitteilungen' })).not.toBeInTheDocument()
  expect(await screen.findByRole('radio', { name: /^Schnäppchen/ })).toBeChecked()
})

test('a tapped message closes the bell and the search', async () => {
  const { emit } = renderWithBackend(<App />)
  await userEvent.click(await screen.findByRole('button', { name: /^Mitteilungen/ }))
  await userEvent.keyboard('{Meta>}k{/Meta}')
  expect(screen.getAllByRole('dialog')).toHaveLength(2)
  emit('open-item', 'AWP | Asiimov (Field-Tested)')
  expect(screen.getByRole('region', { name: /^Skin AWP/ })).toBeInTheDocument()
  await settled()
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  await back()
  expect(screen.queryByRole('region', { name: /^Skin AWP/ })).not.toBeInTheDocument()

  await userEvent.click(screen.getByRole('button', { name: /^Mitteilungen/ }))
  emit('open-view', 'alerts/bargains')
  expect(await screen.findByRole('radio', { name: /^Schnäppchen/ })).toBeChecked()
  await settled()
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
})

test('going back opens the view as usual, not at the place of the view before', async () => {
  startAt('/#alerts')
  renderWithBackend(<App />)
  await userEvent.click(await screen.findByRole('button', { name: /^Mitteilungen/ }))
  await userEvent.click(await screen.findByRole('button', { name: 'Mitteilungen einstellen' }))
  expect(await screen.findByRole('heading', { name: 'Einstellungen' })).toBeInTheDocument()
  await settled()
  await back()
  expect(await screen.findByRole('radio', { name: /^Ziele/ })).toBeChecked()
})

test('leaves neither a number nor a view in the title after signing out', async () => {
  const [setAppBadge, clearAppBadge] = [vi.fn(async () => undefined), vi.fn(async () => undefined)]
  Object.assign(navigator, { setAppBadge, clearAppBadge })
  const { unmount } = renderWithBackend(<App />)
  await waitFor(() => expect(document.title).toMatch(/^\(\d+\) Dashboard · Skinwatch$/))
  expect(setAppBadge).toHaveBeenCalled()
  clearAppBadge.mockClear()
  unmount()
  expect(document.title).not.toMatch(/Dashboard|\d/)
  expect(clearAppBadge).toHaveBeenCalled()
  Object.assign(navigator, { setAppBadge: undefined, clearAppBadge: undefined })
})

test('a tapped message does not take away a code that is shown only once', async () => {
  startAt('/#settings')
  const { emit } = renderWithBackend(<App />)
  await userEvent.click(await screen.findByRole('button', { name: /^Sicherheit/ }))
  await userEvent.click(await screen.findByRole('button', { name: /^(Erstellen|Erneuern)$/ }))
  await userEvent.type(screen.getByLabelText('Dein Passwort'), 'ein-passwort')
  await userEvent.click(screen.getByRole('button', { name: 'Code erstellen' }))
  await screen.findByText(/^Wir zeigen ihn nur einmal/)
  emit('open-item', 'AWP | Asiimov (Field-Tested)')
  expect(await screen.findByRole('region', { name: /^Skin AWP/ })).toBeInTheDocument()
  await settled()
  expect(screen.getByText(/^Wir zeigen ihn nur einmal/)).toBeInTheDocument()
})
