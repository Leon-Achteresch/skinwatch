import type { PerspectiveCamera } from 'three'

export interface View {
  zoom: number
  x: number
  y: number
}

export const WHOLE: View = { zoom: 1, x: 0, y: 0 }
export const MOST = 8
const WHEEL = 0.002
const PINCH = 10
const LINE = 16
const EASE = 14
const GLIDE = 9
const SETTLED = 0.002
const STRAIGHT = 0.02
const DEGREES = 180 / Math.PI

const within = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value))

export function held({ zoom, x, y }: View): View {
  const kept = within(zoom, 1, MOST)
  const room = 1 - 1 / kept
  return { zoom: kept, x: within(x, -room, room), y: within(y, -room, room) }
}

export const spotAt = ({ zoom, x, y }: View, atX: number, atY: number): [number, number] => [x + atX / zoom, y + atY / zoom]

export function zoomedAt(view: View, factor: number, atX = 0, atY = 0): View {
  const zoom = within(view.zoom * factor, 1, MOST)
  const [x, y] = spotAt(view, atX, atY)
  return held({ zoom, x: x - atX / zoom, y: y - atY / zoom })
}

export function moved(view: View, dx: number, dy: number): { view: View; over: [number, number] } {
  const wanted = { zoom: view.zoom, x: view.x - dx / view.zoom, y: view.y - dy / view.zoom }
  const kept = held(wanted)
  return { view: kept, over: [wanted.x - kept.x, wanted.y - kept.y] }
}

export function eased(from: View, to: View, share: number): View {
  const isNear = Math.abs(Math.log(to.zoom / from.zoom)) < SETTLED && Math.abs(to.x - from.x) < SETTLED / to.zoom && Math.abs(to.y - from.y) < SETTLED / to.zoom
  if (share >= 1 || isNear) return to
  const zoom = from.zoom * (to.zoom / from.zoom) ** share
  const gone = to.zoom === from.zoom ? share : (1 / zoom - 1 / from.zoom) / (1 / to.zoom - 1 / from.zoom)
  return { zoom, x: from.x + (to.x - from.x) * gone, y: from.y + (to.y - from.y) * gone }
}

export const windowOf = ({ zoom, x, y }: View, aspect: number) => [aspect, 1, ((x + 1) / 2 - 0.5 / zoom) * aspect, (1 - y) / 2 - 0.5 / zoom, aspect / zoom, 1 / zoom] as const

type Pinch = Event & { scale: number; clientX: number; clientY: number }

export class Lens {
  view = WHOLE
  readonly turn = { yaw: 0, pitch: 0 }
  readonly reach = { x: 1, y: 1 }
  isOn = false
  canTurn = false
  private wanted = WHOLE
  private isHoming = false
  private scale = 1
  private readonly fingers = new Map<number, [number, number]>()

  constructor(private readonly canvas: HTMLCanvasElement, private readonly onPinch: (factor: number, x: number, y: number) => void, private readonly isStill: boolean) {
    canvas.addEventListener('wheel', this.roll, { passive: false })
    canvas.addEventListener('pointerdown', this.down)
    canvas.addEventListener('pointermove', this.drag)
    canvas.addEventListener('pointerup', this.lift)
    canvas.addEventListener('pointercancel', this.lift)
    canvas.addEventListener('gesturestart', this.squeeze as EventListener)
    canvas.addEventListener('gesturechange', this.squeeze as EventListener)
  }

  get level() {
    return this.wanted.zoom
  }

  get isMoving() {
    return this.view !== this.wanted || this.fingers.size > 0 || (this.isHoming && (this.turn.yaw !== 0 || this.turn.pitch !== 0))
  }

  private place(clientX: number, clientY: number): [number, number] {
    const { left, top, width, height } = this.canvas.getBoundingClientRect()
    return [((clientX - left) / Math.max(1, width)) * 2 - 1, 1 - ((clientY - top) / Math.max(1, height)) * 2]
  }

  private readonly roll = (event: WheelEvent) => {
    event.preventDefault()
    if (!this.isOn) return
    const far = event.deltaY * (event.deltaMode === 1 ? LINE : 1) * (event.ctrlKey ? PINCH : 1)
    this.zoom(Math.exp(-far * WHEEL), ...this.place(event.clientX, event.clientY))
  }

  private readonly squeeze = (event: Pinch) => {
    event.preventDefault()
    const before = event.type === 'gesturestart' ? event.scale : this.scale
    this.scale = event.scale
    if (!this.fingers.size && before > 0) this.onPinch(event.scale / before, ...this.place(event.clientX, event.clientY))
  }

  private readonly down = ({ pointerId, clientX, clientY }: PointerEvent) => {
    if (!this.isOn) return
    this.fingers.set(pointerId, [clientX, clientY])
    this.canvas.setPointerCapture(pointerId)
  }

  private readonly lift = ({ pointerId }: PointerEvent) => void this.fingers.delete(pointerId)

  private middle() {
    const all = [...this.fingers.values()]
    const [x, y] = all.reduce(([sumX, sumY], [atX, atY]) => [sumX + atX / all.length, sumY + atY / all.length], [0, 0])
    return { x, y, wide: all.length > 1 ? Math.hypot(all[0]![0] - all[1]![0], all[0]![1] - all[1]![1]) : 0 }
  }

  private readonly drag = ({ pointerId, clientX, clientY }: PointerEvent) => {
    if (!this.fingers.has(pointerId)) return
    const before = this.middle()
    this.fingers.set(pointerId, [clientX, clientY])
    const after = this.middle()
    const [fromX, fromY] = this.place(before.x, before.y)
    const [toX, toY] = this.place(after.x, after.y)
    if (before.wide > 0 && after.wide > 0) this.view = this.wanted = zoomedAt(this.wanted, after.wide / before.wide, fromX, fromY)
    this.move(toX - fromX, toY - fromY)
  }

  private move(dx: number, dy: number) {
    const { view, over } = moved(this.wanted, dx, dy)
    this.view = held({ zoom: this.view.zoom, x: this.view.x + view.x - this.wanted.x, y: this.view.y + view.y - this.wanted.y })
    this.wanted = view
    if (!this.canTurn) return
    this.isHoming = false
    this.turn.yaw = ((this.turn.yaw - over[0] * this.reach.x * DEGREES + 540) % 360) - 180
    this.turn.pitch = within(this.turn.pitch - over[1] * this.reach.y * DEGREES, -179, 179)
  }

  zoom(factor: number, x = 0, y = 0) {
    this.wanted = zoomedAt(this.wanted, factor, x, y)
  }

  home() {
    this.wanted = WHOLE
    this.isHoming = true
  }

  reset() {
    this.view = this.wanted = WHOLE
    this.straighten()
  }

  straighten() {
    this.turn.yaw = this.turn.pitch = 0
    this.isHoming = false
  }

  step(seconds: number, isFree: boolean) {
    if (this.view !== this.wanted) this.view = eased(this.view, this.wanted, this.isStill ? 1 : 1 - Math.exp(-seconds * EASE))
    if (!isFree && !this.isHoming) return
    const kept = this.isStill ? 0 : Math.exp(-seconds * GLIDE)
    this.turn.yaw *= kept
    this.turn.pitch *= kept
    if (Math.hypot(this.turn.yaw, this.turn.pitch) < STRAIGHT) this.straighten()
  }

  frame(...cameras: PerspectiveCamera[]) {
    for (const camera of cameras) {
      if (this.view.zoom > 1) camera.setViewOffset(...windowOf(this.view, camera.aspect))
      else if (camera.view?.enabled) camera.clearViewOffset()
    }
  }

  dispose() {
    const { canvas } = this
    canvas.removeEventListener('wheel', this.roll)
    canvas.removeEventListener('pointerdown', this.down)
    canvas.removeEventListener('pointermove', this.drag)
    canvas.removeEventListener('pointerup', this.lift)
    canvas.removeEventListener('pointercancel', this.lift)
    canvas.removeEventListener('gesturestart', this.squeeze as EventListener)
    canvas.removeEventListener('gesturechange', this.squeeze as EventListener)
  }
}
