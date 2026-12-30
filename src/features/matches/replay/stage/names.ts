export interface Name {
  x: number
  y: number
  half: number
  far: number
}

const TALL = 18
const GAP = 6

export function lifted(names: readonly Name[]): number[] {
  const lifts = names.map(() => 0)
  const placed: { x: number; y: number; half: number }[] = []
  const order = names.map((_, index) => index).sort((a, b) => names[a]!.far - names[b]!.far)
  for (const index of order) {
    const { x, y, half } = names[index]!
    let top = y
    for (;;) {
      const other = placed.find((other) => Math.abs(other.x - x) < other.half + half + GAP && Math.abs(other.y - top) < TALL)
      if (!other) break
      top = other.y - TALL - 0.01
    }
    placed.push({ x, y: top, half })
    lifts[index] = y - top
  }
  return lifts
}
