import { Vector2 } from 'three'
import { expect, it } from 'vitest'
import { onSticker, readStickers } from './stickers'

const spot = { at: [0.1, -0.2] as [number, number], size: 0.25, turn: 0 }
const place = (x: number, y: number, moved: Parameters<typeof onSticker>[1], from = spot) => {
  const at = new Vector2(x, y).applyMatrix3(onSticker(from, moved))
  return [Number(at.x.toFixed(4)), Number(at.y.toFixed(4))]
}

it('puts the middle of a sticker on its spot and moves it along', () => {
  expect(place(0.6, 0.3, { x: 0, y: 0, rotation: 0 })).toEqual([0.5, 0.5])
  expect(place(0.65, 0.28, { x: 0.05, y: -0.02, rotation: 0 })).toEqual([0.5, 0.5])
  expect(place(0.725, 0.3, { x: 0, y: 0, rotation: 0 })).toEqual([1, 0.5])
})

it('turns a sticker the same way as its spot', () => {
  const turned = place(0.725, 0.3, { x: 0, y: 0, rotation: 90 })
  expect(turned).not.toEqual([1, 0.5])
  expect(place(0.725, 0.3, { x: 0, y: 0, rotation: 0 }, { ...spot, turn: 0.25 })).toEqual(turned)
})

it('ignores what is not a sticker', () => {
  const crown = { name: 'Sticker | Crown (Foil)', slot: 0, x: 0, y: 0, rotation: 0, wear: 0 }
  expect(readStickers(JSON.stringify([crown, { name: 'x' }, null, { ...crown, x: '1' }]))).toEqual([crown])
  expect(readStickers(JSON.stringify(Array(30).fill(crown)))).toHaveLength(10)
  expect([readStickers(undefined), readStickers('{}')]).toEqual([[], []])
})
