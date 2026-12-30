import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'
import { renderWithBackend } from '@/features/settings/testing'
import { mockMatches } from '@/lib/mockMatches'
import { highlightsOf, mistakesOf } from '../highlights'
import type { Recording } from './decode'
import { ReplayView, type Start } from './ReplayView'
import { ALIVE, recordingOf } from './testing'

const recorded = vi.hoisted(() => ({ current: null as Recording | null }))
vi.mock('./decode', async (load) => ({ ...(await load<typeof import('./decode')>()), decode: async () => recorded.current }))
vi.mock('@/lib/queries', async (load) => ({ ...(await load<typeof import('@/lib/queries')>()), useReplay: () => ({ data: 'aufzeichnung', error: null }) }))

const details = mockMatches({ now: 0, empty: false, changed: () => {} }).get_match({ id: 'demo-1' })
const { report } = details
const [me, mate] = [report.players[0]!.name, report.players[1]!.name]

beforeEach(() => {
  localStorage.clear()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  recorded.current = recordingOf({
    players: 10,
    loads: [[7, 4, 43, 43]],
    rounds: report.rounds.map(({ start }) => ({ from: start, frames: 1_600 })),
    frameAt: (round, player, frame) => ({ x: player * 90, y: frame, weapon: player % 2, ammo: 20 + player, reserve: player === 1 ? 255 : 60, health: 100 - player * 10, flags: player === 2 && round === 0 ? 0 : ALIVE }),
  })
})

const open = (start: Start = { round: 1 }, used = report) => {
  const onClose = vi.fn()
  renderWithBackend(<ReplayView details={{ ...details, report: used, card: { ...details.card, me: 0 } }} start={start} onClose={onClose} />)
  return onClose
}

test('shows health, armour and ammo of the own player first', async () => {
  open()
  expect(await screen.findByLabelText('100 Leben')).toBeInTheDocument()
  expect(screen.getByLabelText('100 Rüstung mit Helm')).toBeInTheDocument()
  expect(screen.getByLabelText('20 Schuss, 60 in Reserve')).toBeInTheDocument()
  expect(screen.getByRole('radio', { name: 'Augen' })).toBeChecked()
  expect(vi.mocked(console.error).mock.calls.flat().join()).not.toContain('same key')
})

test('number keys and arrows change the player, an unknown reserve shows the full one', async () => {
  open()
  await screen.findByLabelText('100 Leben')
  await userEvent.keyboard('2')
  expect(await screen.findByLabelText('90 Leben')).toBeInTheDocument()
  expect(screen.getByLabelText('21 Schuss, 80 in Reserve')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Voriger Spieler' }))
  expect(await screen.findByLabelText('100 Leben')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: new RegExp(`^${mate}, 90 Leben`) }))
  expect(await screen.findByLabelText('90 Leben')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Nächster Spieler' }))
  expect(await screen.findByLabelText('70 Leben')).toBeInTheDocument()
})

test('the digits belong to the places of each team and work without focus', async () => {
  open({ round: 1 }, { ...report, players: report.players.map((player, index) => (index === 4 ? { ...player, team: 1 } : player)) })
  await screen.findByLabelText('100 Leben')
  ;(document.activeElement as HTMLElement).blur()
  fireEvent.keyDown(document.body, { key: '6' })
  expect(await screen.findByLabelText('60 Leben')).toBeInTheDocument()
  fireEvent.keyDown(document.body, { key: '5' })
  expect(screen.getByLabelText('60 Leben')).toBeInTheDocument()
})

test('typing in another window on top does not steer the match', async () => {
  const onClose = open()
  await screen.findByLabelText('100 Leben')
  const search = document.body.appendChild(document.createElement('input'))
  await userEvent.type(search, 'm4v{Escape}')
  expect(search).toHaveValue('m4v')
  expect(screen.getByRole('button', { name: 'Ton aus (M)' })).toBeInTheDocument()
  expect(screen.getByRole('radio', { name: 'Augen' })).toBeChecked()
  expect(onClose).not.toHaveBeenCalled()
  search.remove()
})

test('the camera, sound and rounds follow the keys', async () => {
  const onClose = open()
  await screen.findByLabelText('100 Leben')
  await userEvent.keyboard('vv')
  expect(screen.getByRole('radio', { name: 'Flug' })).toBeChecked()
  expect(screen.queryByLabelText('100 Leben')).not.toBeInTheDocument()
  await userEvent.keyboard('m')
  expect(screen.getByRole('button', { name: 'Ton an (M)' })).toBeInTheDocument()
  expect(localStorage.getItem('skinwatch.replay.quiet')).toBe('1')
  await userEvent.keyboard('n')
  expect(screen.getByRole('button', { name: /^Runde 2,/ })).toHaveAttribute('aria-current', 'true')
  await userEvent.keyboard('p')
  expect(screen.getByRole('button', { name: /^Runde 1,/ })).toHaveAttribute('aria-current', 'true')
  expect(screen.queryByText(/gewinnt die Runde/)).not.toBeInTheDocument()
  await userEvent.keyboard('{Escape}')
  expect(onClose).toHaveBeenCalled()
})

test('kills and the winner of the round appear at their moment', async () => {
  open()
  await screen.findByLabelText('100 Leben')
  const first = report.kills[0]!
  const last = report.rounds[0]!
  const slider = screen.getByRole('slider', { name: 'Stelle in der Runde' })
  await userEvent.click(screen.getByRole('button', { name: 'Anhalten' }))
  const jump = (tick: number) => fireEvent.change(slider, { target: { value: String(tick) } })
  jump(first.tick + 40)
  expect(await within(await screen.findByRole('list', { name: 'Ausgeschaltet' })).findByText(report.players[first.victim]!.name)).toBeInTheDocument()
  jump(last.end + 40)
  expect(await screen.findByText('T gewinnt die Runde')).toBeInTheDocument()
})

test('practice mode stops before a mistake and asks', async () => {
  const lesson = details.lessons.find(({ kind }) => kind === report.moments[0]!.kind)!
  open({ round: report.moments[0]!.round, tick: report.moments[0]!.tick + 3 * 64, quiz: true })
  const question = await waitFor(() => screen.getByRole('group', { name: 'Frage' }), { timeout: 12_000 })
  await userEvent.click(within(question).getByRole('button', { name: lesson.better }))
  expect(await within(question).findByText('Genau richtig.')).toBeInTheDocument()
  await userEvent.click(within(question).getByRole('button', { name: /Szene ansehen/ }))
  await waitFor(() => expect(screen.queryByRole('group', { name: 'Frage' })).not.toBeInTheDocument())
  expect(screen.getByRole('button', { name: 'Anhalten' })).toBeInTheDocument()
})

test('a match without an own player starts with the eyes of the first one', async () => {
  renderWithBackend(<ReplayView details={{ ...details, card: { ...details.card, me: null } }} start={{ round: 1 }} onClose={() => {}} />)
  expect(await screen.findByRole('radio', { name: 'Augen' })).toBeChecked()
  expect(await screen.findByLabelText('100 Leben')).toBeInTheDocument()
  expect(screen.getAllByText(me).length).toBeGreaterThan(0)
})

const short = (clips: ReturnType<typeof mistakesOf>) => clips.map((clip) => ({ ...clip, end: clip.start + 32 }))

test('highlights play one after the other and end with a choice', async () => {
  const [best] = short(highlightsOf(report, 0))
  const { live } = report.rounds[0]!
  const clips = [best!, { ...best!, round: 1, title: 'Durch die Wand', start: live, end: live + 32 }]
  open({ round: clips[0]!.round, player: 0, list: { kind: 'good', clips, at: 0 } })
  expect(await screen.findByText(`Highlight 1 von 2, Runde ${clips[0]!.round}`)).toBeInTheDocument()
  expect(await screen.findByRole('button', { name: 'Weiter' }, { timeout: 4_000 })).toBeInTheDocument()
  await userEvent.keyboard('.')
  expect(await screen.findByText(`Highlight 2 von 2, Runde ${clips[1]!.round}`)).toBeInTheDocument()
  await userEvent.click(await screen.findByRole('button', { name: 'Fertig' }, { timeout: 4_000 }))
  const end = screen.getByRole('group', { name: 'Ende' })
  expect(within(end).getByText('Das waren 2 Highlights')).toBeInTheDocument()
  await userEvent.click(within(end).getByRole('button', { name: 'Fehler ansehen' }))
  expect(await screen.findByText(new RegExp(`^Fehler 1 von ${mistakesOf(details, 0).length}, `))).toBeInTheDocument()
})

test('a mistake ends with the better way, escape leaves the list before the match', async () => {
  const clips = short(mistakesOf(details, 0))
  const onClose = open({ round: clips[0]!.round, player: 0, list: { kind: 'bad', clips, at: 0 } })
  expect(await screen.findByText(clips[0]!.better!, undefined, { timeout: 4_000 })).toBeInTheDocument()
  await userEvent.keyboard('{Escape}')
  expect(onClose).not.toHaveBeenCalled()
  expect(screen.queryByRole('group', { name: 'Fehler' })).not.toBeInTheDocument()
  await userEvent.keyboard('h')
  expect(await screen.findByRole('group', { name: 'Highlights' })).toBeInTheDocument()
  await userEvent.keyboard('{Escape}{Escape}')
  expect(onClose).toHaveBeenCalled()
})

test('the end of a round says what decided it and leads on', async () => {
  open()
  await screen.findByLabelText('100 Leben')
  await userEvent.click(screen.getByRole('button', { name: 'Anhalten' }))
  fireEvent.change(screen.getByRole('slider', { name: 'Stelle in der Runde' }), { target: { value: String(report.rounds[0]!.end + 40) } })
  const decided = (await screen.findByText('T gewinnt die Runde')).closest<HTMLElement>('[role=status]')!
  await userEvent.click(within(decided).getByRole('button', { name: 'Nächste Runde' }))
  expect(screen.getByRole('button', { name: /^Runde 2,/ })).toHaveAttribute('aria-current', 'true')
})

test('the real skin of the weapon in hand is shown and opens all skins of the player', async () => {
  recorded.current = recordingOf({
    players: 10, rounds: [{ from: report.rounds[0]!.start, frames: 1_600 }], skins: [{ weapon: 'AK-47', item: 7, paint: 282, seed: 661, wear: 0.25 }], worn: [[0, 0, 0, 0]], frameAt: () => ({ flags: ALIVE }),
  })
  open()
  await userEvent.click(await screen.findByRole('button', { name: /^AK-47 \| .+ ansehen$/ }))
  const dialog = screen.getByRole('dialog', { name: `Skins von ${me}` })
  expect(within(dialog).getByText('0,2500')).toBeInTheDocument()
  expect(within(dialog).getByText('661')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Abspielen' })).toBeInTheDocument()
  await userEvent.click(within(dialog).getByRole('button', { name: 'Schließen' }))
  expect(await screen.findByRole('button', { name: 'Anhalten' })).toBeInTheDocument()
  await userEvent.keyboard('2i')
  expect(screen.queryByRole('dialog', { name: `Skins von ${mate}` })).not.toBeInTheDocument()
})
