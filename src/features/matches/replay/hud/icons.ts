import type { Recording } from '../decode'
import { isKnown, modelOf } from '../stage/guns'

export interface Icon {
  src: string
  width: number
  height: number
}

const LONGEST = 74
const TALLEST = 21
const CLOSEST = 2.9
const SHARP = 3
const PAD = 1
const SAME: Record<string, string> = { Feuer: 'Brandgranate' }

export const ITEMS: Record<number, string> = {
  1: 'Desert Eagle', 2: 'Dual Berettas', 3: 'Five-SeveN', 4: 'Glock-18', 7: 'AK-47', 8: 'AUG', 9: 'AWP', 10: 'FAMAS', 11: 'G3SG1', 13: 'Galil AR', 14: 'M249', 16: 'M4A4', 17: 'MAC-10',
  19: 'P90', 23: 'MP5-SD', 24: 'UMP-45', 25: 'XM1014', 26: 'PP-Bizon', 27: 'MAG-7', 28: 'Negev', 29: 'Sawed-Off', 30: 'Tec-9', 31: 'Zeus x27', 32: 'P2000', 33: 'MP7', 34: 'MP9', 35: 'Nova',
  36: 'P250', 38: 'SCAR-20', 39: 'SG 553', 40: 'SSG 08', 43: 'Blendgranate', 44: 'Splittergranate', 45: 'Rauchgranate', 46: 'Brandgranate', 47: 'Köder', 48: 'Brandgranate', 49: 'Bombe',
  60: 'M4A1-S', 61: 'USP-S', 63: 'CZ75-Auto', 64: 'R8 Revolver',
}
const PISTOLS = new Set([1, 2, 3, 4, 30, 32, 36, 61, 63, 64])
const GRENADES = new Set([43, 44, 45, 46, 47, 48])
const KEPT = new Set([31, 49])

export function bagOf(load: readonly number[]) {
  const named = (has: (id: number) => boolean) => load.filter(has).map((id) => ITEMS[id]!)
  return {
    main: named((id) => !!ITEMS[id] && !PISTOLS.has(id) && !GRENADES.has(id) && !KEPT.has(id))[0] ?? null,
    pistol: named((id) => PISTOLS.has(id))[0] ?? null,
    grenades: named((id) => GRENADES.has(id)),
  }
}

const icons = new Map<string, Icon | null>()

function draw(name: string): Icon | null {
  if (!isKnown(name)) return null
  const { body, mag, slide } = modelOf(name)
  const shapes = [body, mag, slide].filter((geometry) => geometry !== null)
  let [left, right, low, high] = [Infinity, -Infinity, Infinity, -Infinity]
  for (const geometry of shapes) {
    geometry.computeBoundingBox()
    const { min, max } = geometry.boundingBox!
    ;[left, right, low, high] = [Math.min(left, min.x), Math.max(right, max.x), Math.min(low, min.z), Math.max(high, max.z)]
  }
  const scale = Math.min(LONGEST / (right - left), TALLEST / (high - low), CLOSEST)
  const [width, height] = [(right - left) * scale + PAD * 2, (high - low) * scale + PAD * 2]
  const canvas = document.createElement('canvas')
  canvas.width = Math.ceil(width * SHARP)
  canvas.height = Math.ceil(height * SHARP)
  const paint = canvas.getContext('2d')
  if (!paint) return null
  paint.scale(SHARP, SHARP)
  paint.fillStyle = '#fff'
  paint.beginPath()
  for (const geometry of shapes) {
    const place = geometry.getAttribute('position')
    const index = geometry.getIndex()
    const corners = index?.count ?? place.count
    for (let at = 0; at < corners; at += 3) {
      const [ax, ay, bx, by, cx, cy] = [0, 1, 2].flatMap((corner) => {
        const vertex = index ? index.getX(at + corner) : at + corner
        return [(place.getX(vertex) - left) * scale + PAD, (high - place.getZ(vertex)) * scale + PAD]
      }) as [number, number, number, number, number, number]
      const turn = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)
      if (Math.abs(turn) < 0.001) continue
      paint.moveTo(ax, ay)
      if (turn > 0) paint.lineTo(bx, by)
      paint.lineTo(cx, cy)
      if (turn < 0) paint.lineTo(bx, by)
      paint.closePath()
    }
  }
  paint.fill()
  return { src: canvas.toDataURL(), width, height }
}

export function iconOf(weapon: string): Icon | null {
  const name = SAME[weapon] ?? weapon
  let icon = icons.get(name)
  if (icon === undefined) {
    icon = draw(name)
    icons.set(name, icon)
  }
  return icon
}

export async function drawAhead({ weapons, loads = [] }: Recording) {
  for (const weapon of new Set([...weapons, ...loads.flat().map((id) => ITEMS[id] ?? '')])) {
    iconOf(weapon)
    await new Promise((done) => setTimeout(done))
  }
}
