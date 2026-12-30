export type Swing = readonly [turn: number, lift: number]

export const STRAIGHT: Swing = [0, 0]
const SWINGS: readonly Swing[] = [[0, 0.45], [0.6, 0.2], [-0.6, 0.2], [0.5, 0.7], [-0.5, 0.7], [1.2, 0.35], [-1.2, 0.35], [0, 1.1], [1.9, 0.35], [-1.9, 0.35]]
const ROOMY = 78
const RETURN = 106

export function swingOf(roomAt: (swing: Swing) => number, last: Swing, far: number): Swing {
  const isStraight = last === STRAIGHT
  if (roomAt(STRAIGHT) >= Math.min(far, isStraight ? ROOMY : RETURN)) return STRAIGHT
  const ways = isStraight ? SWINGS : [last, ...SWINGS]
  const rooms = ways.map(roomAt)
  const roomy = rooms.findIndex((room) => room >= Math.min(far, ROOMY))
  return ways[roomy >= 0 ? roomy : rooms.indexOf(Math.max(...rooms))]!
}
