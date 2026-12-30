import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'
import { App, type ViewProps } from '@/App'
import { renderWithBackend } from '@/features/settings/testing'
import { useLiveUpdates } from '@/lib/queries'
import { LookRenderer } from './LookRenderer'
import { SuggestionsView } from './SuggestionsView'

const VICE = '★ Sport Gloves | Vice (Field-Tested)'
const SNAKE = '★ Driver Gloves | King Snake (Field-Tested)'
const VIEWER = async () => ({ url: 'http://localhost:3000/3d/index.html' })

beforeEach(() => localStorage.clear())

function Live(props: ViewProps) {
  useLiveUpdates()
  return <SuggestionsView {...props} />
}

function LiveRenderer() {
  useLiveUpdates()
  return <LookRenderer />
}

function show(overrides: Parameters<typeof renderWithBackend>[1] = {}) {
  const goTo = vi.fn()
  return { ...renderWithBackend(<Live goTo={goTo} openItem={vi.fn()} openSearch={vi.fn()} />, overrides), goTo, user: userEvent.setup() }
}

const argsOf = (call: ReturnType<typeof show>['call'], name: string) => call.mock.calls.filter(([called]) => called === name).map(([, args]) => args)

test('verdicts and comments reach the AI in one answer', async () => {
  const { user, call } = show()
  expect(await screen.findByRole('heading', { name: 'Pink und Schwarz' })).toBeVisible()
  await user.click(screen.getByRole('button', { name: `${SNAKE} gefällt mir` }))
  expect(screen.getByText('Neo-Noir + King Snake')).toBeVisible()
  await user.click(screen.getByRole('button', { name: `${VICE} gefällt mir nicht` }))
  await user.type(screen.getByRole('textbox', { name: 'Kommentar zu Vice' }), 'Zu bunt')
  await user.type(screen.getByRole('textbox', { name: 'Was soll anders werden?' }), 'Mehr Schwarz')
  await user.click(screen.getByRole('button', { name: 'An Claude schicken' }))
  expect(await screen.findByRole('button', { name: 'Bei Claude angekommen' })).toBeDisabled()
  const [{ answer }] = argsOf(call, 'answer_look') as [{ answer: { comment: string; pieces: object[] } }]
  expect(answer.comment).toBe('Mehr Schwarz')
  expect(answer.pieces).toContainEqual({ name: SNAKE, liked: true, comment: null })
  expect(answer.pieces).toContainEqual({ name: VICE, liked: false, comment: 'Zu bunt' })
  await user.click(screen.getByRole('button', { name: 'Der ganze Look gefällt mir' }))
  expect(screen.getByRole('button', { name: 'An Claude schicken' })).toBeEnabled()
})

test('a second press takes a verdict back', async () => {
  const { user } = show()
  const like = await screen.findByRole('button', { name: `${VICE} gefällt mir` })
  await user.click(like)
  expect(like).toHaveAttribute('aria-pressed', 'true')
  await user.click(like)
  expect(like).toHaveAttribute('aria-pressed', 'false')
})

test('the chosen skins become a loadout', async () => {
  const { user, call } = show()
  await user.click(await screen.findByRole('button', { name: `${SNAKE} gefällt mir` }))
  await user.click(screen.getByRole('button', { name: 'Als Loadout' }))
  await waitFor(() => expect(argsOf(call, 'save_loadout')).toHaveLength(1))
  const [{ loadout }] = argsOf(call, 'save_loadout') as [{ loadout: { name: string; slots: { skin: string | null }[] } }]
  expect(loadout.name).toBe('Pink und Schwarz')
  expect(loadout.slots.filter(({ skin }) => skin === SNAKE)).toHaveLength(2)
  expect(loadout.slots.some(({ skin }) => skin === VICE)).toBe(false)
})

test('one site is found for what is missing and what is given away', async () => {
  const { user, call } = show()
  await user.click(await screen.findByRole('button', { name: 'Alles auf einer Seite' }))
  const dialog = within(await screen.findByRole('dialog', { name: 'Pink und Schwarz auf einer Seite' }))
  const sites = within(await dialog.findByRole('list', { name: 'Seiten im Vergleich' }))
  const first = sites.getAllByRole('region')[0]!
  expect(first).toHaveAccessibleName('CSFloat')
  expect(within(first).getByText('Dein Konto')).toBeVisible()
  await user.click(dialog.getByRole('button', { name: 'Desert Eagle | Blaze (Factory New) abgeben' }))
  await waitFor(() => expect(argsOf(call, 'one_site_deals').at(-1)).toMatchObject({ sell: [{ name: 'Desert Eagle | Blaze (Factory New)', quantity: 1 }] }))
  expect((await dialog.findAllByText('Erlös zahlt den Kauf')).length).toBeGreaterThan(0)
})

test('without a look there are ideas to ask the AI for', async () => {
  const { user, goTo } = show({ list_looks: async () => [] })
  expect(await screen.findByRole('heading', { name: 'Deine KI zieht dir Looks an' })).toBeVisible()
  await user.click(screen.getByRole('button', { name: /Handschuhe zum Messer/ }))
  expect(await navigator.clipboard.readText()).toContain('AWP')
  const connect = screen.queryByRole('button', { name: /KI verbinden/ })
  if (connect) {
    await user.click(connect)
    expect(goTo).toHaveBeenCalledWith('settings', 'ai')
  }
})

test('a new look is announced and opens from there', async () => {
  const user = userEvent.setup()
  const { mock } = renderWithBackend(<App />)
  const openFrom = async (text: string) => {
    const note = (await screen.findByText(text)).closest<HTMLElement>('[role=status]')!
    expect(note).toBeVisible()
    await user.click(within(note).getByRole('button', { name: 'Ansehen' }))
  }
  expect(await screen.findByRole('img', { name: '1 noch nicht bewertet' })).toBeInTheDocument()
  const skins = [{ name: 'AWP | Neo-Noir (Field-Tested)', floatValue: null, paintSeed: null, stickers: [] }]
  await act(async () => void (await mock.call('save_look', { look: { id: null, name: 'Ganz neu', note: null, author: 'Claude', skins } })))
  await openFrom('Claude schlägt vor: Ganz neu')
  expect(await screen.findByRole('heading', { name: 'Ganz neu' })).toBeVisible()
  await user.click(screen.getByRole('radio', { name: /Pink und Schwarz/ }))
  const { id } = (await mock.call('list_looks')).find(({ name }) => name === 'Ganz neu')!
  await act(async () => void (await mock.call('save_look', { look: { id, name: 'Noch besser', note: null, author: 'Claude', skins } })))
  await openFrom('Claude schlägt vor: Noch besser')
  expect(await screen.findByRole('heading', { name: 'Noch besser' })).toBeVisible()
  history.replaceState(null, '', '/')
})

test('missing pictures are taken one after the other and a broken one is skipped', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('48rem'), addEventListener: vi.fn(), removeEventListener: vi.fn() }))
  const { call } = renderWithBackend(<LookRenderer />, { viewer_link: VIEWER })
  await act(() => vi.advanceTimersByTimeAsync(3_000))
  const frame = () => screen.getByTitle<HTMLIFrameElement>('Bild für die KI')
  await waitFor(() => expect(frame()).toBeInTheDocument())
  const viewer = frame().contentWindow!
  const sent = vi.spyOn(viewer, 'postMessage').mockImplementation(() => undefined)
  const say = (data: object) => act(async () => void window.dispatchEvent(new MessageEvent('message', { source: viewer, data })))
  const last = () => sent.mock.calls.at(-1)![0] as { type: string; name?: string; id?: string }
  await say({ type: 'cs3d:ready' })
  const first = last().name!
  expect(first).toBe('AWP | Neo-Noir (Field-Tested)')
  await say({ type: 'cs3d:loaded', id: first })
  await act(() => vi.advanceTimersByTimeAsync(2_000))
  expect(last()).toMatchObject({ type: 'cs3d:capture', id: first })
  await say({ type: 'cs3d:picture', id: first, data: 'data:image/jpeg;base64,AAAA' })
  await waitFor(() => expect(last().name).toBe('AK-47 | Neon Rider (Minimal Wear)'))
  const saved = argsOf(call as never, 'save_look_picture')
  expect(saved).toMatchObject([{ weapon: first, picture: 'data:image/jpeg;base64,AAAA' }])
  await say({ type: 'cs3d:loaded', id: last().name })
  await act(() => vi.advanceTimersByTimeAsync(2_000))
  expect(last()).toMatchObject({ type: 'cs3d:capture', id: 'AK-47 | Neon Rider (Minimal Wear)' })
  await say({ type: 'cs3d:error', id: last().id, code: 'files' })
  await waitFor(() => expect(frame().contentWindow).not.toBe(viewer))
  const next = frame().contentWindow!
  const asked = vi.spyOn(next, 'postMessage').mockImplementation(() => undefined)
  await act(async () => void window.dispatchEvent(new MessageEvent('message', { source: next, data: { type: 'cs3d:ready' } })))
  expect(asked.mock.calls.at(-1)![0]).toMatchObject({ name: '★ Karambit | Doppler Phase 2 (Factory New)' })
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

test('the same scene is taken again for the gloves on offer', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('48rem'), addEventListener: vi.fn(), removeEventListener: vi.fn() }))
  const { call, mock } = renderWithBackend(<LiveRenderer />, { viewer_link: VIEWER })
  const looks = await mock.call('list_looks')
  for (const { id } of looks) await mock.call('remove_look', { id })
  const awp = 'AWP | Neo-Noir (Field-Tested)'
  const skins = [awp, VICE, SNAKE].map((name) => ({ name, floatValue: null, paintSeed: null, stickers: [] }))
  await act(async () => void (await mock.call('save_look', { look: { id: null, name: 'Wahl', note: null, author: 'Claude', skins } })))
  await act(() => vi.advanceTimersByTimeAsync(3_000))
  const viewer = (await screen.findByTitle<HTMLIFrameElement>('Bild für die KI')).contentWindow!
  const sent = vi.spyOn(viewer, 'postMessage').mockImplementation(() => undefined)
  const say = (data: object) => act(async () => void window.dispatchEvent(new MessageEvent('message', { source: viewer, data })))
  const captures = () => sent.mock.calls.filter(([message]) => (message as { type: string }).type === 'cs3d:capture').length
  const saved = () => argsOf(call as never, 'save_look_picture').map((args) => (args as { weapon: string }).weapon)
  await say({ type: 'cs3d:ready' })
  await say({ type: 'cs3d:loaded', id: awp })
  await waitFor(() => expect(captures()).toBe(1), { timeout: 4_000 })
  await say({ type: 'cs3d:picture', id: awp, data: 'data:image/jpeg;base64,AAAA' })
  await waitFor(() => expect(captures()).toBe(2), { timeout: 4_000 })
  expect(saved()).toEqual([awp])
  await say({ type: 'cs3d:picture', id: awp, data: 'data:image/jpeg;base64,AAAA' })
  await waitFor(() => expect(saved()).toEqual([awp, VICE]))
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

test('a new look does not take away what is not sent yet', async () => {
  const { user, mock } = show()
  await user.click(await screen.findByRole('button', { name: `${VICE} gefällt mir nicht` }))
  await user.type(screen.getByRole('textbox', { name: 'Was soll anders werden?' }), 'Mehr Schwarz')
  const skins = [{ name: 'AWP | Neo-Noir (Field-Tested)', floatValue: null, paintSeed: null, stickers: [] }]
  await act(async () => void (await mock.call('save_look', { look: { id: null, name: 'Ganz neu', note: null, author: 'Claude', skins } })))
  await user.click(await screen.findByRole('radio', { name: /Ganz neu/ }))
  expect(await screen.findByRole('heading', { name: 'Ganz neu' })).toBeVisible()
  await user.click(screen.getByRole('radio', { name: /Pink und Schwarz/ }))
  expect(await screen.findByRole('textbox', { name: 'Was soll anders werden?' })).toHaveValue('Mehr Schwarz')
  expect(screen.getByRole('button', { name: `${VICE} gefällt mir nicht` })).toHaveAttribute('aria-pressed', 'true')
})

test('a disliked skin is no longer worn', async () => {
  const { user, call } = show()
  await user.click(await screen.findByRole('button', { name: `${SNAKE} gefällt mir` }))
  await user.click(screen.getByRole('button', { name: `${SNAKE} gefällt mir nicht` }))
  expect(screen.getByText('Neo-Noir + Vice')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Als Loadout' }))
  await waitFor(() => expect(argsOf(call, 'save_loadout')).toHaveLength(1))
  const [{ loadout }] = argsOf(call, 'save_loadout') as [{ loadout: { slots: { skin: string | null }[] } }]
  expect(loadout.slots.some(({ skin }) => skin === SNAKE)).toBe(false)
})
