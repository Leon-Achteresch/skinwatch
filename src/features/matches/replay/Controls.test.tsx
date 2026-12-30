import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'
import { renderWithBackend } from '@/features/settings/testing'
import { mockMatches } from '@/lib/mockMatches'
import type { Recording } from './decode'
import { ReplayView } from './ReplayView'
import { ALIVE, recordingOf } from './testing'

const recorded = vi.hoisted(() => ({ current: null as Recording | null }))
vi.mock('./decode', async (load) => ({ ...(await load<typeof import('./decode')>()), decode: async () => recorded.current }))
vi.mock('@/lib/queries', async (load) => ({ ...(await load<typeof import('@/lib/queries')>()), useReplay: () => ({ data: 'aufzeichnung', error: null }) }))
vi.mock('./stage/stage', async () => {
  const { Lens } = await import('./stage/lens')
  const { Vector3 } = await import('three')
  return {
    Stage: class {
      readonly ears = { at: new Vector3(), ahead: new Vector3(1, 0, 0), up: new Vector3(0, 0, 1) }
      readonly rays = null
      readonly isSteered = false
      private readonly glass: InstanceType<typeof Lens>
      constructor(canvas: HTMLCanvasElement, private readonly story: { poseOf: (round: number, player: number, tick: number) => unknown; report: { players: unknown[] } }) {
        this.glass = new Lens(canvas, () => undefined, true)
      }
      get zoomed() {
        return this.glass.level
      }
      zoom = (factor: number) => this.glass.zoom(factor)
      unzoom = () => this.glass.home()
      show({ round, tick, mode, isHeld }: { round: number; tick: number; mode: string; isHeld: boolean }) {
        this.glass.isOn = mode === 'eyes'
        this.glass.step(0.016, !isHeld)
        return this.story.report.players.map((_, player) => this.story.poseOf(round, player, tick))
      }
      build(_walls: unknown, _world: unknown, onProgress: (progress: object) => void) {
        onProgress({ part: 1, isDone: true, hasFailed: false })
      }
      dress() {}
      recenter() {}
      dispose() {
        this.glass.dispose()
      }
    },
  }
})

const details = mockMatches({ now: 0, empty: false, changed: () => {} }).get_match({ id: 'demo-1' })
const { report } = details

beforeEach(() => {
  localStorage.clear()
  recorded.current = recordingOf({ players: 10, rounds: report.rounds.map(({ start }) => ({ from: start, frames: 1_600 })), frameAt: (_, player, frame) => ({ x: player * 90, y: frame, flags: ALIVE }) })
})

const open = async () => {
  renderWithBackend(<ReplayView details={{ ...details, card: { ...details.card, me: 0 } }} start={{ round: 1 }} onClose={() => {}} />)
  const zoom = await screen.findByRole('group', { name: 'Zoom' }, { timeout: 4_000 })
  return { zoom, canvas: screen.getByLabelText('Match in 3D'), slider: screen.getByRole<HTMLInputElement>('slider', { name: 'Stelle in der Runde' }) }
}

test('pausing says so and one picture forward and back moves a fixed step', async () => {
  const { slider } = await open()
  expect(screen.queryByText('Pause')).not.toBeInTheDocument()
  await userEvent.keyboard(' ')
  expect(await screen.findByText('Pause')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Abspielen' })).toBeInTheDocument()
  const at = Math.round(Number(slider.value))
  await userEvent.click(screen.getByRole('button', { name: 'Ein Bild vor' }))
  await waitFor(() => expect(Number(slider.value)).toBe(at + 2))
  await userEvent.keyboard('{Shift>}{ArrowLeft}{ArrowLeft}{/Shift}')
  await waitFor(() => expect(Number(slider.value)).toBe(at - 2))
  await userEvent.click(screen.getByRole('button', { name: 'Abspielen' }))
  await waitFor(() => expect(screen.queryByText('Pause')).not.toBeInTheDocument())
  await userEvent.keyboard('{Shift>}{ArrowRight}{/Shift}')
  expect(await screen.findByRole('button', { name: 'Abspielen' })).toBeInTheDocument()
})

test('wheel, keys and buttons zoom and one key or the number goes back to the whole picture', async () => {
  const { zoom, canvas } = await open()
  const shown = (text: string) => within(zoom).findByRole('button', { name: `Zoom ${text}, zurück auf 1×` })
  expect(await shown('1,0×')).toBeInTheDocument()
  const wheel = new WheelEvent('wheel', { deltaY: -500, bubbles: true, cancelable: true })
  canvas.dispatchEvent(wheel)
  expect(wheel.defaultPrevented).toBe(true)
  expect(await shown('2,7×')).toBeInTheDocument()
  await userEvent.keyboard('z')
  expect(await shown('1,0×')).toBeInTheDocument()
  await userEvent.keyboard('++')
  expect(await shown('2,0×')).toBeInTheDocument()
  await userEvent.keyboard('-')
  expect(await shown('1,4×')).toBeInTheDocument()
  await userEvent.click(within(zoom).getByRole('button', { name: 'Näher (+)' }))
  await userEvent.click(within(zoom).getByRole('button', { name: 'Näher (+)' }))
  expect(await shown('2,8×')).toBeInTheDocument()
  await userEvent.click(within(zoom).getByRole('button', { name: 'Weiter weg (-)' }))
  await userEvent.click(await shown('2,0×'))
  expect(await shown('1,0×')).toBeInTheDocument()
  for (let turn = 0; turn < 12; turn++) fireEvent.keyDown(document.body, { key: '+' })
  expect(await shown('8,0×')).toBeInTheDocument()
})

test('flying up does not open the mistakes and moving while it stands starts the flight', async () => {
  await open()
  await userEvent.keyboard('w')
  expect(screen.getByRole('radio', { name: 'Augen' })).toBeChecked()
  await userEvent.keyboard(' w')
  expect(screen.getByRole('radio', { name: 'Flug' })).toBeChecked()
  await userEvent.keyboard('e')
  expect(screen.queryByRole('group', { name: 'Fehler' })).not.toBeInTheDocument()
  await userEvent.keyboard('1e')
  expect(await screen.findByRole('group', { name: 'Fehler' })).toBeInTheDocument()
})
