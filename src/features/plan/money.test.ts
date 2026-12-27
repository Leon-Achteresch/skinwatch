import { expect, test } from 'vitest'
import type { FeeProfile } from '@/bindings/FeeProfile'
import type { Plan } from '@/bindings/Plan'
import type { PlanStep } from '@/bindings/PlanStep'
import { amountOf, cashFlowOf, createMockBackend } from '@/lib/mock'
import { planMoney, siteMoney } from './money'

const { fees: FREE } = (await createMockBackend().call('get_state')).markets.find(({ info }) => info.id === 'lisskins')!
const fees = (change: Partial<FeeProfile>): FeeProfile => ({ ...FREE, ...change })
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0)

const step = (side: PlanStep['side'], priceCents: number, quantity = 1, marketId = 'site', totalCents = priceCents): PlanStep => ({
  side,
  entryId: 1,
  item: { name: 'Skin', imageUrl: null, category: null, rarityColor: null },
  quantity,
  amountCents: priceCents * quantity,
  offer: {
    marketId,
    marketName: marketId,
    priceCents,
    askCents: null,
    totalCents,
    feeCents: Math.abs(priceCents - totalCents),
    count: null,
    instant: false,
    url: '',
    fetchedAt: 0,
    warnings: [],
  },
})

function planOf(sites: { steps: PlanStep[]; fees: FeeProfile }[]) {
  for (const { steps, fees } of sites) {
    for (const own of steps) own.amountCents = amountOf(own.side, own.offer.priceCents, own.quantity, fees)
  }
  const flows = sites.map((site) => cashFlowOf(site.steps, site.fees))
  const plan = {
    steps: sites.flatMap((site) => site.steps),
    cashFlows: flows,
    netCents: sum(flows.map((flow) => flow.payoutCents - flow.depositCents)),
    stuckCents: sum(flows.map((flow) => flow.stuckCents)),
  } as unknown as Plan
  return { plan, flows, money: planMoney(plan) }
}

const cases: [string, Partial<FeeProfile>, PlanStep[], ReturnType<typeof siteMoney>][] = [
  ['a surplus pays the payout fee', { sellBps: 1_000, payoutBps: 200 }, [step('sell', 10_000), step('buy', 4_000)], { earnedCents: 8_900, spentCents: 4_000, creditCents: 0 }],
  ['a shortfall pays the deposit fee', { depositBps: 1_000, depositFixedCents: 30 }, [step('sell', 1_000), step('buy', 5_000)], { earnedCents: 1_000, spentCents: 5_430, creditCents: 0 }],
  ['a rest below the payout minimum stays there', { payoutMinCents: 1_000 }, [step('sell', 1_500), step('buy', 1_000)], { earnedCents: 1_000, spentCents: 1_000, creditCents: 500 }],
  ['a site without payout only pays its purchases', { payoutPossible: false }, [step('sell', 9_000)], { earnedCents: 0, spentCents: 0, creditCents: 9_000 }],
  ['a separate balance pays both ways', { balanceReusable: false, payoutBps: 100, depositBps: 100 }, [step('sell', 10_000), step('buy', 10_000)], { earnedCents: 9_900, spentCents: 10_100, creditCents: 0 }],
  ['a separate balance below the minimum is no help', { balanceReusable: false, payoutMinCents: 5_000 }, [step('sell', 100), step('buy', 100)], { earnedCents: 0, spentCents: 100, creditCents: 100 }],
  ['a small sale lowers a deposit with a high fixed fee', { depositFixedCents: 500 }, [step('sell', 100), step('buy', 300)], { earnedCents: 100, spentCents: 800, creditCents: 0 }],
]

test.each(cases)('%s', (_, change, steps, expected) => {
  expect(siteMoney(cashFlowOf(steps, fees(change)), steps.filter(({ side }) => side === 'sell'))).toEqual(expected)
})

test('units and fees are shared so that the rows add up to the cent', () => {
  const steps = [step('sell', 333, 3, 'site', 300), step('sell', 1_001, 1, 'site', 950), step('sell', 7, 2, 'site', 5)]
  const { money, plan } = planOf([{ steps, fees: fees({ sellBps: 750, payoutBps: 330, payoutFixedCents: 25 }) }])
  expect(sum(steps.map((own) => money.step(own).cents))).toBe(plan.netCents)
})

test('a fixed payout fee is not put on the cheapest skin alone', () => {
  const [cheap, dear] = [step('sell', 90, 1, 'site', 0), step('sell', 2_000, 1, 'site', 1_866)]
  const { money } = planOf([{ steps: [cheap, dear], fees: fees({ sellBps: 200, payoutFixedCents: 94 }) }])
  expect([cheap, dear].map((own) => money.step(own).cents)).toEqual([84, 1_870])
})

function random(seed: number) {
  let state = seed
  return (limit: number) => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648
    return Math.floor((state / 2_147_483_648) * limit)
  }
}

test('every visible sum leads to the result, whatever the sites charge', () => {
  for (let seed = 1; seed <= 2_000; seed++) {
    const next = random(seed)
    const sites = Array.from({ length: 1 + next(3) }, (_, index) => ({
      fees: fees({
        sellBps: next(2_000),
        sellTiers: next(2) ? [{ fromCents: 20_000, bps: next(500) }] : [],
        payoutBps: next(3) * 150,
        payoutFixedCents: next(3) * 40,
        payoutMinCents: next(2) * next(30_000),
        depositBps: next(4) * 95,
        depositFixedCents: next(2) * next(600),
        balanceReusable: next(4) > 0,
        payoutPossible: next(5) > 0,
      }),
      steps: Array.from({ length: 1 + next(5) }, () => {
        const price = 1 + next(60_000)
        return step(next(2) ? 'sell' : 'buy', price, 1 + next(7), `site-${index}`, Math.max(0, price - next(300)))
      }),
    }))
    const { plan, flows, money } = planOf(sites)
    const parts = (side: PlanStep['side'], steps = plan.steps) => steps.filter((own) => own.side === side).map((own) => money.step(own))

    expect(money.earnedCents - money.spentCents).toBe(plan.netCents)
    expect(sum(parts('sell').map(({ cents }) => cents))).toBe(money.earnedCents)
    expect(sum(parts('buy').map(({ cents }) => cents))).toBe(money.spentCents)
    expect(sum(parts('sell').map(({ creditCents }) => creditCents))).toBe(plan.stuckCents)
    for (const flow of flows) {
      const site = money.site(flow.marketId)!
      expect(site.creditCents).toBe(flow.stuckCents)
      expect(site.earnedCents - site.spentCents).toBe(flow.payoutCents - flow.depositCents)
    }
    for (const own of plan.steps) expect(money.step(own).cents).toBeGreaterThanOrEqual(0)
  }
})
