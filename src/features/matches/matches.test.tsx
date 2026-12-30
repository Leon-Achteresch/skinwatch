import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test } from 'vitest'
import { useLiveUpdates } from '@/lib/queries'
import { mockMatches } from '@/lib/mockMatches'
import { renderWithBackend } from '@/features/settings/testing'
import { MatchesView } from './MatchesView'
import { mapName, onRadar } from './maps'
import { clock, outcomeOf, ownScore, placeName, scenesOf } from './model'
import { practice } from './ProsPanel'
import { encode } from './reader/readDemo'

const props = { openItem: () => {}, openSearch: () => {}, goTo: () => {} }

test('scores are shown from the own side', () => {
  expect(ownScore({ score: [13, 7], team: 1 })).toEqual([7, 13])
  expect(outcomeOf({ score: [13, 7], team: 1 })).toBe('lost')
  expect(outcomeOf({ score: [13, 7], team: null })).toBeNull()
  expect(outcomeOf({ score: [12, 12], team: 0 })).toBe('draw')
  expect(clock(65.4)).toBe('1:05')
})

test('a point of the game lands on the map picture', () => {
  expect(onRadar({ x: -3_230, y: 1_713, scale: 5, below: null }, [-3_230 + 512 * 5, 1_713 - 256 * 5])).toEqual({ left: 0.5, top: 0.25 })
  expect(mapName('de_dust2')).toBe('Dust II')
  expect(mapName('de_neue_karte')).toBe('Neue karte')
})

test('large recordings are packed as text without loss', () => {
  const bytes = Uint8Array.from({ length: 70_000 }, (_, index) => index % 251)
  expect(Uint8Array.from(atob(encode(bytes)), (letter) => letter.charCodeAt(0))).toEqual(bytes)
})

test('scenes join what Skinwatch and the assistant noticed', () => {
  const games = mockMatches({ now: Date.now(), empty: false, changed: () => {} })
  games.save_match_review({ id: 'demo-1', review: { summary: 'Gut', notes: [{ round: 1, second: 10, title: 'Zu früh', text: 'Warte.', better: null, good: false }], drills: [], author: null, at: 0 } })
  const details = games.get_match({ id: 'demo-1' })
  const [first, ...rest] = scenesOf(details, 0)
  expect(first).toMatchObject({ title: 'Zu früh', fromAi: true, round: 1, tick: details.report.rounds[0]!.live + 640 })
  expect(rest.length).toBeGreaterThan(0)
  expect(scenesOf(details, 3)).toEqual([])
})

test('a lineup becomes a command for the console', () => {
  const lineup = mockMatches({ now: 0, empty: false, changed: () => {} }).study_map({ map: 'de_mirage' }).pro!.lineups[0]!
  expect(practice({ ...lineup, from: [1.234, -5, 6], pitch: -20.555, yaw: 90 })).toBe('sv_cheats 1; setpos 1.23 -5 6; setang -20.55 90 0')
})

test('a match opens with highlights, mistakes, rounds and questions for the assistant', async () => {
  renderWithBackend(<MatchesView {...props} />)
  await userEvent.click(await screen.findByRole('button', { name: 'Auswertung öffnen' }))
  expect(await screen.findAllByRole('table')).toHaveLength(2)
  expect(screen.getByRole('button', { name: 'Vierfachkill Palace' })).toBeInTheDocument()
  expect(screen.getAllByRole('button', { name: /Allein gestorben|Im Laufen geschossen/ }).length).toBeGreaterThan(1)
  await userEvent.click(screen.getByRole('radio', { name: 'Runden' }))
  expect(within(screen.getByRole('button', { name: 'Runde 4 in 3D ansehen' }).closest('article')!).getByText('Du hast getragen')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'KI-Trainer' }))
  const dialog = screen.getByRole('dialog')
  expect(within(dialog).getByRole('button', { name: /Ganzes Match auswerten/ })).toBeInTheDocument()
  await userEvent.click(within(dialog).getByRole('button', { name: 'Schließen' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  await userEvent.click(screen.getByRole('button', { name: 'Match löschen' }))
  await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Löschen' }))
  expect(await within(await screen.findByRole('list', { name: 'Deine Matches' })).findAllByRole('listitem')).toHaveLength(2)
})

test('training names what to work on and the pros show their grenades', async () => {
  renderWithBackend(<MatchesView {...props} />)
  await userEvent.click(await screen.findByRole('radio', { name: 'Training' }))
  expect(await screen.findByRole('heading', { name: 'Granaten vor dem Tod werfen' })).toBeInTheDocument()
  await userEvent.click(await screen.findByRole('button', { name: 'Zu zweit statt allein' }))
  expect(screen.getByText(/in zwei Sekunden rächen/)).toBeInTheDocument()
  await userEvent.click(screen.getByRole('radio', { name: 'Profis' }))
  expect(await screen.findByRole('heading', { name: 'Granaten, die Profis werfen' })).toBeInTheDocument()
  expect(screen.getByText('kannst du')).toBeInTheDocument()
})

test('place names of the game are readable', () => {
  expect(['TopofMid', 'SnipersNest', 'CTSpawn', 'TSpawn', 'BombsiteA', 'Ladder', ''].map(placeName)).toEqual(['Top Of Mid', 'Snipers Nest', 'CT Spawn', 'T Spawn', 'Bombsite A', 'Ladder', ''])
})

test('a computer loads new matches of Steam without a click', async () => {
  const { call } = renderWithBackend(<MatchesView {...props} />)
  await screen.findByRole('button', { name: 'Von Steam holen' })
  expect(call).toHaveBeenCalledWith('load_steam_matches', { ask: false })
  await userEvent.click(screen.getByRole('button', { name: 'Von Steam holen' }))
  expect(call).toHaveBeenCalledWith('load_steam_matches', { ask: true })
})

test('finished matches can be opened while others are still loading', async () => {
  function Live() {
    useLiveUpdates()
    return <MatchesView {...props} />
  }
  const { emit } = renderWithBackend(<Live />)
  await screen.findByRole('button', { name: 'Auswertung öffnen' })
  emit('steam-matches', { ready: 3, total: 14 })
  expect(await screen.findByText('3 von 14 Matches geladen')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Auswertung öffnen' })).toBeEnabled()
  emit('steam-matches', null)
  await waitFor(() => expect(screen.queryByText('3 von 14 Matches geladen')).not.toBeInTheDocument())
})
