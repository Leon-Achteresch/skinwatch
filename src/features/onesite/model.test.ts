import { describe, expect, it } from 'vitest'
import type { PlanStep } from '@/bindings/PlanStep'
import type { SiteDeal } from '@/bindings/SiteDeal'
import type { UnplacedEntry } from '@/bindings/UnplacedEntry'
import { actionOf, factsOf, headlineOf, reasonOf } from './model'

const deal = (trades: boolean, stuckCents = 0, netCents = 0) =>
  ({ trades, payoutPossible: false, balanceReusable: true, plan: { unplaced: [], stuckCents, netCents } }) as unknown as SiteDeal
const texts = (found: SiteDeal) => factsOf(found, true, true).map(({ text }) => text)
const step = (side: PlanStep['side'], instant = false) => ({ side, offer: { instant } }) as PlanStep
const missing = (side: UnplacedEntry['side']) => ({ side, reason: 'noOffer' }) as UnplacedEntry

describe('everything on one site', () => {
  it('calls a swap a swap and says how much stays there', () => {
    expect(texts(deal(true))).toEqual(['Alles auf dieser Seite', 'Direkt tauschen'])
    expect(headlineOf(deal(true, 150), true)).toEqual({ cents: 150, text: 'Bleibt dir als Guthaben' })
    expect(headlineOf(deal(true, 0, -820), true)).toEqual({ cents: 820, text: 'Du zahlst noch dazu' })
    expect(headlineOf(deal(false, 0, 500), true)).toEqual({ cents: 500, text: 'Du bekommst raus' })
    expect(texts(deal(false))).toEqual(['Alles auf dieser Seite', 'Erlös zahlt den Kauf', 'Nur Guthaben'])
  })

  it('names each step and each gap by its side', () => {
    expect([actionOf(step('sell'), true), actionOf(step('buy'), true)]).toEqual(['Eintauschen', 'Dafür bekommst du'])
    expect([actionOf(step('sell', true), false), actionOf(step('sell'), false)]).toEqual(['Sofort verkaufen', 'Einstellen'])
    expect(reasonOf(missing('sell'))).not.toBe(reasonOf(missing('buy')))
  })
})
