import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { App } from './App'
import { renderWithBackend } from './features/settings/testing'
import { setConnection, setOnline } from './lib/platform'

const offline = () => Promise.reject({ code: 'offline', message: 'Der Server ist nicht erreichbar.' })
const network = (event: 'online' | 'offline') => act(() => void window.dispatchEvent(new Event(event)))

beforeEach(() => {
  history.replaceState(null, '', '/?remote')
  setConnection({ device: 'mac', mode: 'remote', server: 'skinwatch.example.de', online: true })
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true
  }
})
afterEach(() => {
  vi.useRealTimers()
  history.replaceState(null, '', '/')
})

test('keeps the last data while the server is away and reloads everything afterwards', async () => {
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
  await screen.findByText('Du zahlst noch')
  await goTo('Marktplätze')
  await userEvent.click(await screen.findByRole('button', { name: 'CSFloat' }))
  expect(screen.getByRole('dialog')).toBeInTheDocument()
  await settled()

  await back()
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(screen.getByRole('heading', { name: 'Marktplätze' })).toBeInTheDocument()
  await back()
  expect(screen.getByRole('heading', { name: 'Tauschplan' })).toBeInTheDocument()
})

test('a dialog closed by hand leaves no extra step back and the address keeps the view', async () => {
  renderWithBackend(<App />)
  await screen.findByText('Du zahlst noch')
  await goTo('Marktplätze')
  await userEvent.click(await screen.findByRole('button', { name: 'Skinport' }))
  await settled()
  await userEvent.click(screen.getByRole('button', { name: 'Schließen' }))
  await settled()
  expect(location.hash).toBe('#markets')
  await back()
  expect(screen.getByRole('heading', { name: 'Tauschplan' })).toBeInTheDocument()
})

test('starts in the view of the address', async () => {
  history.replaceState(null, '', '/?remote#alerts')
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

test('starts without a connection, offers the way to the server settings and recovers', async () => {
  let reachable = false
  const { mock } = renderWithBackend(<App />, { get_state: () => (reachable ? mock.call('get_state') : offline()) })
  expect(await screen.findByRole('alert')).toHaveTextContent('Keine Verbindung zu skinwatch.example.de')
  await userEvent.click(screen.getByRole('button', { name: 'Server ändern' }))
  expect(await screen.findByRole('button', { name: 'Abmelden' })).toBeEnabled()

  await userEvent.click(screen.getAllByRole('button', { name: 'Tauschplan' })[0]!)
  reachable = true
  await userEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }))
  expect(await screen.findByText('Du zahlst noch')).toBeInTheDocument()
})

test('opens a skin as its own page, names the way back and returns to the row', async () => {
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

test('says that fresh prices are up to date instead of doing nothing visible', async () => {
  let loadedAt = Date.now() - 3 * 60_000
  const { mock, call } = renderWithBackend(<App />, {
    get_state: async () => ({ ...(await mock.call('get_state')), lastRefreshAt: loadedAt }),
    refresh_prices: async () => null,
  })
  await screen.findByText('Du zahlst noch')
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
