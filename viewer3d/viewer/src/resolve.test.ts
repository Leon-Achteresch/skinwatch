import { describe, expect, it } from 'vitest'
import type { CatalogIndex } from '@/lib/data/catalog'
import { findAgent, skinFinder } from './resolve'

const index: CatalogIndex = {
  items: {
    weapon_ak47: { displayName: 'AK-47', type: 'Weapon', defindex: 7 },
    weapon_knife_karambit: { displayName: 'Karambit', type: 'Knife', defindex: 507 },
    leather_handwraps: { displayName: 'Hand Wraps', type: 'Gloves', defindex: 5032 },
  },
  skins: [
    { item: 'weapon_ak47', kit: 'aq_oiled', name: 'Case Hardened', paintIndex: 44 },
    { item: 'weapon_knife_karambit', kit: 'vanilla', name: 'Vanilla', paintIndex: 0 },
    { item: 'weapon_knife_karambit', kit: 'am_doppler_phase1', name: 'Doppler (Phase 1)', paintIndex: 418 },
    { item: 'weapon_knife_karambit', kit: 'am_doppler_phase2', name: 'Doppler (Phase 2)', paintIndex: 419 },
    { item: 'weapon_knife_karambit', kit: 'am_ruby_marbleized', name: 'Doppler (Ruby)', paintIndex: 415 },
    { item: 'leather_handwraps', kit: 'handwrap_leathery', name: 'Slaughter', paintIndex: 10021 },
  ],
}
const { byName, byIndex } = skinFinder(index)

describe('Skin aus Name und Nummern', () => {
  it.each([
    ['AK-47 | Case Hardened (Field-Tested)', 'weapon_ak47', 'aq_oiled', false],
    ['StatTrak™ AK-47 | Case Hardened (Factory New)', 'weapon_ak47', 'aq_oiled', true],
    ['Souvenir AK-47 | Case Hardened', 'weapon_ak47', 'aq_oiled', false],
    ['★ StatTrak™ Karambit | Doppler Phase 2 (Factory New)', 'weapon_knife_karambit', 'am_doppler_phase2', true],
    ['★ Karambit | Doppler (Ruby)', 'weapon_knife_karambit', 'am_ruby_marbleized', false],
    ['★ Karambit | Doppler (Factory New)', 'weapon_knife_karambit', 'am_doppler_phase1', false],
    ['★ Karambit', 'weapon_knife_karambit', 'vanilla', false],
    ['★ Hand Wraps | Slaughter (Battle-Scarred)', 'leather_handwraps', 'handwrap_leathery', false],
  ])('%s', (name, item, kit, stattrak) => expect(byName(name)).toEqual({ item, kit, stattrak }))

  it('findet dieselbe Lackierung über def und paint', () => {
    expect(byIndex(7, 44)).toMatchObject({ item: 'weapon_ak47', kit: 'aq_oiled' })
    expect(byIndex(507, 419)).toMatchObject({ kit: 'am_doppler_phase2' })
    expect(byIndex(507, 0)).toMatchObject({ kit: 'vanilla' })
  })

  it('kennt nichts Fremdes', () => {
    expect(byName('Sticker | Crown (Foil)')).toBeNull()
    expect(byIndex(7, 9999)).toBeNull()
  })

  it('findet Agenten auch ohne ihre Einheit', () => {
    const agents = [{ id: 'ava', name: 'Special Agent Ava | FBI' }] as Parameters<typeof findAgent>[0]
    expect(findAgent(agents, 'Special Agent Ava')).toBe(agents[0])
    expect(findAgent(agents, 'Osiris')).toBeNull()
  })
})
