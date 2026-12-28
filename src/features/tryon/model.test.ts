import { beforeEach, describe, expect, test } from 'vitest'
import type { SkinVariant } from '@/bindings/SkinVariant'
import { WEARS } from '@/lib/skins'
import { floatOf, pieceOf, readOutfit, rememberOutfit, sceneOf, START, withFloat } from './model'

const LIMITS = { minFloat: 0.1, maxFloat: 0.7 }

const variants = WEARS.slice(1).flatMap(({ name }) =>
  (['normal', 'statTrak'] as const).map(
    (edition): SkinVariant => ({
      item: { name: `${edition === 'statTrak' ? 'StatTrak™ ' : ''}AK-47 | Redline (${name})`, imageUrl: null, category: 'Gewehr', rarityColor: null },
      wear: name,
      edition,
      phase: null,
      buy: null,
    }),
  ),
)
const named = (name: string) => variants.find(({ item }) => item.name === name)!

describe('float', () => {
  test('starts inside the chosen wear and the limits of the skin', () => {
    expect(floatOf(pieceOf('AK-47 | Redline (Minimal Wear)'), LIMITS)).toBeCloseTo(0.1125)
    expect(floatOf(pieceOf('AK-47 | Redline (Minimal Wear)', 0.3), LIMITS)).toBe(0.3)
  })

  test('comes from the name while the skin itself is unknown', () => {
    expect(floatOf(pieceOf('AK-47 | Redline (Field-Tested)'), null)).toBeCloseTo(0.2075)
    expect(floatOf(pieceOf('★ Karambit'), null)).toBeCloseTo(0.0175)
  })

  test('sliding changes the wear and keeps the edition', () => {
    const current = named('StatTrak™ AK-47 | Redline (Field-Tested)')
    const piece = pieceOf(current.item.name, null, 7)
    expect(withFloat(piece, current, variants, LIMITS, 0.5)).toEqual({ name: 'StatTrak™ AK-47 | Redline (Battle-Scarred)', float: 0.5, seed: 7 })
    expect(withFloat(piece, current, variants, LIMITS, 0.38).name).toContain('Well-Worn')
  })

  test('stops at the limits of the skin', () => {
    const current = named('AK-47 | Redline (Field-Tested)')
    expect(withFloat(pieceOf(current.item.name), current, variants, LIMITS, 0)).toMatchObject({ float: 0.1, name: 'AK-47 | Redline (Minimal Wear)' })
    expect(withFloat(pieceOf(current.item.name), current, variants, LIMITS, 1)).toMatchObject({ float: 0.7, name: 'AK-47 | Redline (Battle-Scarred)' })
  })
})

describe('scene for the viewer', () => {
  const held = { name: 'AK-47 | Redline (Field-Tested)', float: 0.2, seed: 7 }
  const gloves = { name: '★ Sport Gloves | Vice (Field-Tested)', float: 0.25, seed: 412 }

  test('the weapon in the hand wears the gloves and the sleeves of the agent', () => {
    expect(sceneOf('hand', held, gloves, 'Rezan the Redshirt | Sabre')).toEqual({
      name: held.name,
      options: {
        view: 'fpv',
        float: '0.200',
        seed: '7',
        loadout_agent: 'Rezan the Redshirt | Sabre',
        loadout_gloves: gloves.name,
        loadout_gloves_float: '0.250',
        loadout_gloves_seed: '412',
      },
    })
  })

  test('the agent holds the weapon', () => {
    const { name, options } = sceneOf('agent', held, gloves, 'Rezan the Redshirt | Sabre')
    expect(name).toBe('Rezan the Redshirt | Sabre')
    expect(options).toMatchObject({ view: 'orbit', loadout_weapon: held.name, loadout_weapon_seed: '7', loadout_gloves: gloves.name })
  })
})

describe('remembered outfit', () => {
  beforeEach(() => localStorage.clear())

  test('comes back as it was', () => {
    const outfit = { ...START, held: 'knife' as const, pieces: { ...START.pieces, gloves: pieceOf('★ Sport Gloves | Vice (Field-Tested)', 0.2, 0) } }
    rememberOutfit(outfit)
    expect(readOutfit()).toEqual(outfit)
  })

  test('broken entries fall back to the start', () => {
    localStorage.setItem('skinwatch.tryon', '{')
    expect(readOutfit()).toEqual(START)
    localStorage.setItem('skinwatch.tryon', JSON.stringify({ held: 'agent', pieces: { weapon: { name: '' }, knife: { name: 'x', float: 4, seed: 1001 } } }))
    expect(readOutfit()).toEqual({ held: 'weapon', pieces: { ...START.pieces, knife: { name: 'x', float: null, seed: 1 } } })
  })
})
