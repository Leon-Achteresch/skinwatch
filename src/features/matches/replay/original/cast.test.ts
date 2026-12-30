import { describe, expect, it } from 'vitest'
import { outfitOf } from './cast'
import type { Motion } from './motion'
import type { Dressed } from './wardrobe'

const piece = (name: string) => ({ name }) as unknown as Dressed
const stock = ({ bodies = [] as number[], moves = [] as string[], guns = [] as string[], lost = [] as string[] }) => ({
  body: (agent: number) => (bodies.includes(agent) ? piece(`body ${agent}`) : null),
  motion: (item: string) => (moves.includes(item) ? ({ clips: new Map() } as unknown as Motion) : null),
  carried: (item: string) => (guns.includes(item) ? piece(item) : null),
  lacks: (item: string) => lost.includes(item),
  isMissing: (item: string) => lost.includes(item),
})
const wanted = { agent: 7, standIn: 3, item: 'weapon_ak47', skin: null, isDown: false }

describe('outfitOf', () => {
  it('is whole once figure, moves and weapon are there', () => {
    const outfit = outfitOf(stock({ bodies: [7], moves: ['weapon_ak47'], guns: ['weapon_ak47'] }), wanted)
    expect(outfit).toMatchObject({ body: { name: 'body 7' }, gun: { name: 'weapon_ak47' }, isFitting: true, isWhole: true })
  })

  it('shows another original figure while the right one still loads', () => {
    const outfit = outfitOf(stock({ bodies: [3], moves: ['weapon_ak47'], guns: ['weapon_ak47'] }), wanted)
    expect(outfit).toMatchObject({ body: { name: 'body 3' }, isFitting: false, isWhole: false })
    expect(outfitOf(stock({ bodies: [3] }), { ...wanted, standIn: undefined }).body).toBeNull()
  })

  it('keeps the weapon away until its moves are there', () => {
    expect(outfitOf(stock({ bodies: [7], guns: ['weapon_ak47'] }), wanted)).toMatchObject({ gun: null, isWhole: false })
    expect(outfitOf(stock({ bodies: [7], moves: ['weapon_ak47'] }), wanted)).toMatchObject({ gun: null, isWhole: false })
  })

  it('does not wait for what the server does not have or a dead player does not hold', () => {
    expect(outfitOf(stock({ bodies: [7], lost: ['weapon_ak47'] }), wanted).isWhole).toBe(true)
    expect(outfitOf(stock({ bodies: [7], moves: ['weapon_ak47'] }), { ...wanted, isDown: true })).toMatchObject({ gun: null, isWhole: true })
    expect(outfitOf(stock({ bodies: [7] }), { ...wanted, item: null }).isWhole).toBe(true)
  })
})
