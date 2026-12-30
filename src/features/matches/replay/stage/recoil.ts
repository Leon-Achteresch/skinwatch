import type { Recording } from '../decode'

type Turn = [pitch: number, yaw: number]

export interface Recoil {
  camera: Turn
  gun: Turn
}

const STEP = 1 / 256
const LASTING = 1.5
const FADE = 8
const LINEAR = 18
const SLOWING = 4.5
const SHAKE = 18
const SCALE = 2
const TRACKED = 0.45

function eased(pitch: number, yaw: number, up: number, side: number, seconds: number): Turn {
  const steps = Math.ceil(seconds / STEP)
  if (!steps) return [pitch, yaw]
  const step = seconds / steps
  const keep = Math.exp(-FADE * step)
  const slow = Math.exp(-SLOWING * step)
  for (let index = 0; index < steps; index++) {
    const size = Math.hypot(pitch, yaw) * keep
    const left = size > LINEAR * step ? keep * (1 - (LINEAR * step) / size) : 0
    pitch = pitch * left + (up * step) / 2
    yaw = yaw * left + (side * step) / 2
    up *= slow
    side *= slow
    pitch += (up * step) / 2
    yaw += (side * step) / 2
  }
  return [pitch, yaw]
}

export function strayAt({ kicks }: Recording, player: number, tick: number): Turn | null {
  const [, , turn] = kicks?.find(([at, by]) => by === player && Math.abs(at - tick) <= 2) ?? []
  return turn ? [turn[0] * SCALE, turn[1] * SCALE] : null
}

export function recoilAt({ kicks, flinches = [], ticksPerSecond }: Recording, player: number, tick: number): Recoil | null {
  if (!kicks?.length) return null
  const newest = <T extends [number, number, ...unknown[]]>(all: T[]) => {
    const found = all.findLast(([at, by]) => by === player && at <= tick)
    const since = found ? (tick - found[0]) / ticksPerSecond : LASTING
    return since < LASTING ? { found: found!, since } : null
  }
  const [kick, flinch] = [newest(kicks), newest(flinches)]
  let [pitch, yaw, nod, shake] = [0, 0, 0, 0]
  if (kick) {
    const [, , [down, left, up, side, bent, turned]] = kick.found
    ;[pitch, yaw] = eased(down, left, up, side, kick.since)
    const shaken = Math.exp(-SHAKE * kick.since)
    ;[nod, shake] = [bent * shaken, turned * shaken]
  }
  if (flinch) pitch += eased(flinch.found[2], 0, 0, 0, flinch.since)[0]
  const seen = SCALE * TRACKED
  const rest = SCALE * (1 - TRACKED)
  return { camera: [pitch * seen + nod, yaw * seen + shake], gun: [pitch * rest, yaw * rest] }
}
