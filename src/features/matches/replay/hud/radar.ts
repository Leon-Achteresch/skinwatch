import type { MapPlace } from '../../maps'
import { onRadar, RADAR_SIZE } from '../../maps'
import type { Flight, Pose } from '../decode'
import { burstOf } from '../stage/effects'
import type { BombState } from '../stage/story'

export const SIDE_COLORS = { t: '#f5a524', ct: '#4b93ff' } as const

const SEEN = 1_150
const WHOLE = 0.98
const DEGREES = Math.PI / 180
const CLOUD = 150
const BLAZE = 130
const SHOT_TICKS = 10

export interface RadarScene {
  tick: number
  poses: readonly (Pose | null)[]
  sideOf: (player: number) => 't' | 'ct'
  focus: number | null
  me: number | null
  isTurning: boolean
  place: MapPlace | undefined
  top: HTMLImageElement | null
  lower: HTMLImageElement | null
  flights: readonly Flight[]
  bomb: BombState | null
  sinceShot: (player: number) => number
}

export function drawRadar(canvas: HTMLCanvasElement, { tick, poses, sideOf, focus, me, isTurning, place, top, lower, flights, bomb, sinceShot }: RadarScene) {
  const paint = canvas.getContext('2d')
  const size = canvas.clientWidth
  if (!paint || !place || !size) return
  const sharp = Math.min(2, window.devicePixelRatio || 1)
  if (canvas.width !== Math.round(size * sharp)) canvas.width = canvas.height = Math.round(size * sharp)
  const half = size / 2
  const pose = focus === null ? null : poses[focus]
  const isClose = isTurning && !!pose
  const units = place.scale * RADAR_SIZE
  const scale = isClose ? half / SEEN : (size * WHOLE) / units
  const at = (x: number, y: number) => {
    const { left, top: down } = onRadar(place, [x, y])
    return [left * units * scale, down * units * scale] as const
  }
  const [cx, cy] = isClose ? at(pose.x, pose.y) : [(units * scale) / 2, (units * scale) / 2]
  const turn = isClose ? (pose.yaw - 90) * DEGREES : 0
  paint.setTransform(sharp, 0, 0, sharp, 0, 0)
  paint.clearRect(0, 0, size, size)
  paint.save()
  paint.translate(half, isClose ? half * 1.18 : half)
  paint.rotate(turn)
  paint.translate(-cx, -cy)
  const height = pose?.z ?? poses.find((each) => each?.alive)?.z ?? 0
  const picture = place.below !== null && height < place.below ? lower : top
  if (picture?.complete) {
    paint.globalAlpha = 0.92
    paint.drawImage(picture, 0, 0, units * scale, units * scale)
    paint.globalAlpha = 1
  }
  for (const flight of flights) {
    const burst = burstOf(flight)
    if ((flight.kind !== 'smoke' && flight.kind !== 'fire') || tick < burst || tick > (flight.until ?? burst)) continue
    const [, x, y] = flight.path.at(-1)!
    const [px, py] = at(x, y)
    paint.fillStyle = flight.kind === 'smoke' ? 'rgba(205,208,214,0.62)' : 'rgba(255,120,30,0.62)'
    paint.beginPath()
    paint.arc(px, py, (flight.kind === 'smoke' ? CLOUD : BLAZE) * scale, 0, 7)
    paint.fill()
  }
  const mark = isClose ? 5 : 4
  for (const [player, each] of poses.entries()) {
    if (!each) continue
    const [px, py] = at(each.x, each.y)
    const color = SIDE_COLORS[sideOf(player)]
    paint.save()
    paint.translate(px, py)
    if (!each.alive) {
      paint.rotate(-turn)
      paint.globalAlpha = 0.6
      paint.strokeStyle = color
      paint.lineWidth = 1.6
      paint.beginPath()
      for (const side of [-1, 1]) {
        paint.moveTo(-mark * 0.6, -mark * 0.6 * side)
        paint.lineTo(mark * 0.6, mark * 0.6 * side)
      }
      paint.stroke()
      paint.restore()
      continue
    }
    paint.rotate(-each.yaw * DEGREES)
    const since = sinceShot(player)
    if (since < SHOT_TICKS) {
      paint.strokeStyle = `rgba(255,236,170,${(1 - since / SHOT_TICKS).toFixed(2)})`
      paint.lineWidth = 1.4
      paint.beginPath()
      paint.moveTo(mark * 2, 0)
      paint.lineTo(mark * 2 + 16, 0)
      paint.stroke()
    }
    paint.fillStyle = color
    paint.beginPath()
    paint.moveTo(mark * 1.95, 0)
    paint.arc(0, 0, mark, 0.72, Math.PI * 2 - 0.72)
    paint.closePath()
    paint.fill()
    if (player === focus || player === me) {
      paint.strokeStyle = player === me ? '#b8f03c' : '#fff'
      paint.lineWidth = 1.6
      paint.stroke()
    }
    paint.restore()
  }
  if (bomb && bomb.kind !== 'carried') {
    const [px, py] = at(bomb.at.x, bomb.at.y)
    paint.translate(px, py)
    paint.rotate(-turn)
    paint.fillStyle = bomb.kind === 'planted' ? '#ef4444' : '#f5a524'
    paint.beginPath()
    paint.roundRect(-4.5, -4.5, 9, 9, 2.5)
    paint.fill()
    paint.strokeStyle = '#fff'
    paint.lineWidth = 1.2
    paint.stroke()
  }
  paint.restore()
}
