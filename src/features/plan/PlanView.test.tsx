import { QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { Comparison } from '@/bindings/Comparison'
import type { Plan } from '@/bindings/Plan'
import type { SkinInsight } from '@/bindings/SkinInsight'
import type { Specimen } from '@/bindings/Specimen'
import type { Swap } from '@/bindings/Swap'
import type { WatchEntry } from '@/bindings/WatchEntry'
import { ToastProvider } from '@/components/ui/Overlay'
import { type Backend, setBackend } from '@/lib/api'
import { formatMoney } from '@/lib/format'
import { createMockBackend } from '@/lib/mock'
import { createQueryClient } from '@/lib/queries'
import { stepKey } from './useDoneSteps'
import { groupByMarket } from './model'
import { PlanView } from './PlanView'

const BLAZE = 'Desert Eagle | Blaze (Factory New)'
const REDLINE = 'AK-47 | Redline (Field-Tested)'
const KARAMBIT = '★ Karambit | Doppler Phase 2 (Factory New)'

type Overrides = Partial<Record<string, (args: never, original: () => Promise<never>) => unknown>>

function backendWith(overrides: Overrides) {
  const base = createMockBackend()
  const call = vi.fn(async (name: string, args?: unknown) => {
    const original = () => (base.call as (name: string, args?: unknown) => Promise<never>)(name, args)
    return overrides[name] ? overrides[name](args as never, original) : original()
  })
  return { call, backend: { on: base.on, call: call as unknown as Backend['call'] } }
}

function renderPlan(overrides: Overrides = {}) {
  const { call, backend } = backendWith(overrides)
  setBackend(backend)
  const props = { openItem: vi.fn(), openSearch: vi.fn(), goTo: vi.fn() }
  render(
    <QueryClientProvider client={createQueryClient()}>
      <ToastProvider>
        <PlanView {...props} />
      </ToastProvider>
    </QueryClientProvider>,
  )
  return { call, user: userEvent.setup(), ...props }
}

const planWith = (change: (plan: Plan) => Partial<Plan>): Overrides => ({
  compute_plan: async (_, original) => {
    const plan: Plan = await original()
    return { ...plan, ...change(plan) }
  },
})
const lastUpdate = (call: ReturnType<typeof backendWith>['call']) =>
  (call.mock.calls.findLast(([name]) => name === 'update_entry')?.[1] as { entry: WatchEntry } | undefined)?.entry

const openSettings = async (user: ReturnType<typeof userEvent.setup>, name: string) =>
  user.click(await screen.findByRole('button', { name: `Einstellen, ${name}` }))

describe('PlanView', () => {
  it.each([
    [-12_345, 'Du zahlst noch', '123,45'],
    [12_345, 'Dir bleiben', '123,45'],
    [0, 'Geht genau auf', '0,00'],
  ])('says what a net of %i cents means', async (netCents, label, amount) => {
    renderPlan(planWith(() => ({ netCents })))
    expect((await screen.findByText(label)).parentElement).toHaveTextContent(amount)
  })

  it('names unproven results, missing skins and hides unknown savings', async () => {
    renderPlan(
      planWith((plan) => ({
        provenOptimal: false,
        gapCents: 115,
        stuckCents: 320,
        savedVsSingleMarketCents: null,
        steps: plan.steps.slice(1),
        unplaced: [{ entryId: 1, side: 'sell', item: plan.steps[0]!.item, reason: 'targetNotReached' }],
      })),
    )
    expect(await screen.findByText(/^Gute Lösung, höchstens 1,15\s€ besser möglich$/)).toBeVisible()
    expect(screen.getByText(/^3,20\s€ liegen unter der Mindestauszahlung$/)).toBeVisible()
    expect(screen.getByText('1 Skin ist nicht eingerechnet')).toBeVisible()
    expect(screen.getByText('Ziel noch nicht erreicht')).toBeVisible()
    expect(screen.queryByText(/gespart/)).not.toBeInTheDocument()
  })

  it('names sell prices that no sale confirms and payouts below the minimum', async () => {
    renderPlan(
      planWith((plan) => ({
        steps: plan.steps.slice(1).map((step) => ({ ...step, offer: { ...step.offer, warnings: ['askingPriceOnly'] } })),
        unplaced: [{ entryId: 1, side: 'sell', item: plan.steps[0]!.item, reason: 'belowPayoutMinimum' }],
      })),
    )
    expect(await screen.findByText('2 Verkaufspreise sind unsicher')).toBeVisible()
    expect(screen.getByText('Unter der Mindestauszahlung')).toBeVisible()
    expect(screen.getAllByText('Unsicher: keine Verkaufsdaten').length).toBeGreaterThan(0)
  })

  it('does not present store credit as a good cash sale', async () => {
    renderPlan(
      planWith(({ steps, cashFlows }) => ({
        steps: steps.map((step) =>
          step.side === 'sell'
            ? {
                ...step,
                offer: { ...step.offer, marketId: 'steam', marketName: 'Steam Market', warnings: ['noPayoutToGermany'] },
              }
            : step,
        ),
        cashFlows: [
          ...cashFlows.filter((flow) => flow.purchasesCents > 0),
          { marketId: 'steam', marketName: 'Steam Market', proceedsCents: 80_000, purchasesCents: 0, depositCents: 0, payoutCents: 0, feesCents: 0 },
        ],
      })),
    )
    const steam = await screen.findByRole('region', { name: 'Steam Market' })
    expect(steam).toHaveTextContent('Bleibt als Guthaben')
    expect(steam).not.toHaveTextContent('Auszahlen')
    expect(screen.getByText(/nur als Guthaben, nicht auszahlbar$/)).toBeVisible()
    expect(screen.getByRole('button', { name: `Details zu ${BLAZE}` }).closest('li')).not.toHaveTextContent('Ziel erreicht')
  })

  it('does not call a goal reached by an offer below the minimum of the page', async () => {
    renderPlan({
      ...planWith(({ steps, unplaced }) => {
        const missing = steps.find(({ side }) => side === 'buy')!
        return {
          steps: steps.filter(({ entryId }) => entryId !== missing.entryId),
          unplaced: [...unplaced, { entryId: missing.entryId, side: missing.side, item: missing.item, quantity: 1, reason: 'noOffer' }],
        }
      }),
      list_entries: async (_, original) => ((await original()) as WatchEntry[]).map((entry) => ({ ...entry, targetCents: entry.side === 'buy' ? 99_999_999 : null })),
      compare_item: async (_, original) => {
        const comparison: Comparison = await original()
        return { ...comparison, buy: comparison.buy.map((offer) => ({ ...offer, warnings: ['belowMinimum'] })), bestBuy: null }
      },
    })
    const badge = await screen.findByText('Kein passendes Angebot')
    expect(badge.closest('li')).not.toHaveTextContent('Ziel erreicht')
    expect(badge.closest('li')).toHaveTextContent('Kein Preis')
  })

  it('tells the realistic price to list for, not the lowest ask', async () => {
    renderPlan(
      planWith(({ steps: [first] }) => ({
        steps: [{ ...first!, offer: { ...first!.offer, priceCents: 40_000, askCents: 70_000, totalCents: 39_000, warnings: [] } }],
        cashFlows: [
          { marketId: first!.offer.marketId, marketName: 'Site', proceedsCents: 39_000, purchasesCents: 0, depositCents: 0, payoutCents: 39_000, feesCents: 1_000 },
        ],
      })),
    )
    expect(await screen.findByText(/^Für 400,00\s€ einstellen, du bekommst 390,00\s€$/)).toBeVisible()
  })

  it('says that the price of a purchase only holds for the first unit', async () => {
    renderPlan(planWith(({ steps }) => ({ steps: steps.map((step) => ({ ...step, quantity: 3 })) })))
    const purchases = await screen.findAllByText('Weitere Stücke können mehr kosten', { exact: false })
    expect(purchases).toHaveLength(2)
  })

  it('says at the row and at the step when a skin cannot be traded yet', async () => {
    renderPlan()
    const row = (await screen.findByRole('button', { name: 'Details zu M4A1-S | Printstream (Minimal Wear)' })).closest('li')!
    await waitFor(() => expect(row).toHaveTextContent(/Handelbar ab \d\d\.\d\d\./))
    const step = screen.getByRole('button', { name: /^Öffnen, M4A1-S/ }).closest('li')!
    expect(step).toHaveTextContent(/Handelbar ab \d\d\.\d\d\. · Für/)
    expect(screen.getByRole('button', { name: /^Öffnen, Desert Eagle/ }).closest('li')).not.toHaveTextContent('Handelbar ab')
  })

  it('keeps a wrong target in the field and says what is expected', async () => {
    const { call, user } = renderPlan()
    await openSettings(user, BLAZE)
    const target = await screen.findByRole('textbox', { name: `Mindestens pro Stück nach Gebühren, ${BLAZE}` })
    await user.clear(target)
    await user.type(target, 'abc{Enter}')
    expect(target).toHaveValue('abc')
    expect(screen.getByRole('alert')).toHaveTextContent('Betrag wie 12,50')
    expect(lastUpdate(call)).toBeUndefined()
    await user.clear(target)
    await user.type(target, '1.000{Enter}')
    await waitFor(() => expect(lastUpdate(call)?.targetCents).toBe(100_000))
  })

  it('never invents an amount when nothing can be placed', async () => {
    renderPlan(planWith(() => ({ steps: [], cashFlows: [], netCents: 0 })))
    expect(await screen.findByText('Noch kein Ergebnis')).toBeVisible()
    expect(screen.queryByText('Geht genau auf')).not.toBeInTheDocument()
    expect(screen.queryByText('Vorab nötig')).not.toBeInTheDocument()
  })

  it('shows quick quantity clicks at once and saves the last value while the plan still computes', async () => {
    let plans = 0
    const { call, user } = renderPlan({
      compute_plan: (_, original) => (plans++ ? new Promise(() => undefined) : original()),
    })
    await openSettings(user, REDLINE)
    const more = await screen.findByRole('button', { name: `Menge erhöhen, ${REDLINE}` })
    await user.click(more)
    await user.click(more)
    await user.click(more)
    const quantity = screen.getByRole('textbox', { name: `Menge, ${REDLINE}` })
    await waitFor(() => expect(quantity).toHaveValue('4'))
    await waitFor(() => expect(lastUpdate(call)?.quantity).toBe(4))
    expect(quantity).toHaveValue('4')
  })

  it('saves a typed quantity and target one right after the other', async () => {
    const { call, user } = renderPlan()
    await openSettings(user, BLAZE)
    const quantity = await screen.findByRole('textbox', { name: `Menge, ${BLAZE}` })
    await user.clear(quantity)
    await user.type(quantity, '25{Enter}')
    expect(quantity).toHaveValue('25')
    const target = screen.getByRole('textbox', { name: `Mindestens pro Stück nach Gebühren, ${BLAZE}` })
    await user.clear(target)
    await user.type(target, '30{Enter}')
    await waitFor(() => expect(lastUpdate(call)).toMatchObject({ quantity: 25, targetCents: 3000 }))
    await user.clear(quantity)
    await user.tab()
    expect(quantity).toHaveValue('25')
  })

  it('keeps a half typed target while another entry is saved', async () => {
    const { call, user } = renderPlan()
    await openSettings(user, KARAMBIT)
    await openSettings(user, REDLINE)
    const target = await screen.findByRole('textbox', { name: new RegExp(`Mindestens.*${REDLINE.replace(/[|()]/g, '\\$&')}`) })
    await user.type(target, '12,5')
    screen.getByRole('switch', { name: `Im Plan mitrechnen, ${KARAMBIT}` }).click()
    await waitFor(() => expect(lastUpdate(call)?.inPlan).toBe(false))
    await screen.findByText('Nicht im Plan')
    expect(target).toHaveValue('12,5')
    await user.keyboard('{Enter}')
    await waitFor(() => expect(lastUpdate(call)).toMatchObject({ targetCents: 1250, item: { name: REDLINE } }))
  })

  it('rolls back and tells the user when saving fails', async () => {
    const { user } = renderPlan({ update_entry: () => Promise.reject({ code: 'db', message: 'Datenbank gesperrt' }) })
    await openSettings(user, REDLINE)
    await user.click(await screen.findByRole('button', { name: `Menge erhöhen, ${REDLINE}` }))
    expect(await screen.findByText('Nicht gespeichert: Datenbank gesperrt')).toBeVisible()
    expect(screen.getByRole('textbox', { name: `Menge, ${REDLINE}` })).toHaveValue('1')
  })

  it('brings a removed entry back with its settings', async () => {
    const { user } = renderPlan()
    await openSettings(user, BLAZE)
    await user.click(await screen.findByRole('switch', { name: `Alarm, ${BLAZE}` }))
    await waitFor(() => expect(screen.getByRole('switch', { name: `Alarm, ${BLAZE}` })).not.toBeChecked())
    await user.click(screen.getByRole('button', { name: `Entfernen, ${BLAZE}` }))
    await waitFor(() => expect(screen.queryByRole('button', { name: `Details zu ${BLAZE}` })).not.toBeInTheDocument())
    await user.click(await screen.findByRole('button', { name: 'Rückgängig' }))
    await openSettings(user, BLAZE)
    expect(await screen.findByRole('switch', { name: `Alarm, ${BLAZE}` })).not.toBeChecked()
    expect(screen.getByRole('textbox', { name: `Mindestens pro Stück nach Gebühren, ${BLAZE}` })).toHaveValue(formatMoney(58_000))
  })

  it('stores options and computes the plan with them', async () => {
    const { call, user } = renderPlan()
    await user.click(await screen.findByRole('radio', { name: 'Sofort verkaufen' }))
    await user.click(screen.getByRole('button', { name: /^Regeln/ }))
    await user.click(screen.getByRole('radio', { name: '2' }))
    await user.click(screen.getByRole('switch', { name: 'Nur bestätigte Gebühren' }))
    const planOptions = { maxMarkets: 2, instantOnly: true, confirmedFeesOnly: true, onlyRegistered: false }
    await waitFor(() => expect(call).toHaveBeenCalledWith('compute_plan', { options: planOptions }))
    expect(call.mock.calls.findLast(([name]) => name === 'update_settings')?.[1]).toMatchObject({ settings: { planOptions } })
  })

  it('opens the item from the row and the offer from the step', async () => {
    const { call, user, openItem, goTo } = renderPlan()
    await user.click(await screen.findByRole('button', { name: `Details zu ${BLAZE}` }))
    expect(openItem).toHaveBeenCalledWith(BLAZE)
    await user.click(await screen.findByRole('button', { name: new RegExp('^Öffnen, Desert Eagle') }))
    await waitFor(() => expect(call).toHaveBeenCalledWith('open_url', { url: 'https://marketcsgo.example/item' }))
    await user.click(screen.getByRole('button', { name: 'Inventar' }))
    expect(goTo).toHaveBeenCalledWith('inventory')
  })

  it('offers one action when there are no entries', async () => {
    const { user, openSearch } = renderPlan({ list_entries: () => [] })
    await user.click(await screen.findByRole('button', { name: 'Skin suchen' }))
    expect(openSearch).toHaveBeenCalled()
  })

  it('can retry a failed plan', async () => {
    let fail = true
    const { user } = renderPlan({
      compute_plan: (_, original) => (fail ? Promise.reject({ code: 'x', message: 'Preise fehlen' }) : original()),
    })
    expect(await screen.findByText('Preise fehlen')).toBeVisible()
    fail = false
    await user.click(screen.getByRole('button', { name: 'Nochmal versuchen' }))
    expect(await screen.findByText('Du zahlst noch')).toBeVisible()
  })
})

it('shows each row with the span over all pages and keeps its settings closed', async () => {
  const { user } = renderPlan()
  const row = (await screen.findByRole('button', { name: `Details zu ${BLAZE}` })).closest('li')!
  await waitFor(() => expect(row).toHaveTextContent('Ziel erreicht'))
  expect(screen.queryByRole('textbox', { name: `Menge, ${BLAZE}` })).not.toBeInTheDocument()
  const settings = screen.getByRole('button', { name: `Einstellen, ${BLAZE}` })
  expect(settings).toHaveTextContent(/^1 Stück · mind\. 580,00\s€$/)
  await user.click(settings)
  expect(settings).toHaveAttribute('aria-expanded', 'true')
  expect(screen.getByRole('textbox', { name: `Menge, ${BLAZE}` })).toBeVisible()
  expect(row).toHaveTextContent(/von 535,81\s€ bis 596,52\s€/)
})

it('ticks off steps, remembers them and leads to the next one', async () => {
  localStorage.clear()
  const { user } = renderPlan()
  const mark = await screen.findByRole('checkbox', { name: `Erledigt, ${BLAZE}` })
  await user.click(mark)
  expect(mark).toBeChecked()
  expect(screen.getByText(/^1 von \d erledigt$/)).toBeVisible()
  cleanup()
  renderPlan()
  expect(await screen.findByRole('checkbox', { name: `Erledigt, ${BLAZE}` })).toBeChecked()
  await userEvent.click(screen.getByRole('checkbox', { name: `Erledigt, ${BLAZE}` }))
  expect(screen.queryByText(/erledigt$/)).not.toBeInTheDocument()
  localStorage.clear()
})

it('keeps a tick to its own entry and way of selling', async () => {
  const { steps } = await createMockBackend().call('compute_plan', {
    options: { maxMarkets: null, instantOnly: false, confirmedFeesOnly: false, onlyRegistered: false },
  })
  const step = steps[0]!
  const instant = { ...step, offer: { ...step.offer, instant: !step.offer.instant } }
  const later = { ...step, entryId: step.entryId + 100 }
  expect(new Set([step, instant, later].map(stepKey)).size).toBe(3)
})

describe('groupByMarket', () => {
  it('lists sales before the purchases they pay for and numbers all steps', async () => {
    const plan = await createMockBackend().call('compute_plan', {
      options: { maxMarkets: null, instantOnly: false, confirmedFeesOnly: false, onlyRegistered: false },
    })
    const [sellA, sellB, , buyA, buyB] = plan.steps
    const at = (step: typeof sellA, marketId: string) => ({ ...step!, offer: { ...step!.offer, marketId } })
    const groups = groupByMarket({
      ...plan,
      steps: [at(buyA, 'only-buys'), at(buyB, 'both'), at(sellA, 'both'), at(sellB, 'only-sells')],
    })
    expect(groups.map(({ marketId, firstNumber, steps }) => [marketId, firstNumber, steps.map((step) => step.side)])).toEqual([
      ['only-sells', 1, ['sell']],
      ['both', 2, ['sell', 'buy']],
      ['only-buys', 4, ['buy']],
    ])
  })

  it('offers to swap directly when that is cheaper and stays short when it is not', async () => {
    const { call, user } = renderPlan()
    const card = await screen.findByRole('region', { name: 'Tauschen statt verkaufen' })
    expect(card).toHaveTextContent('Du sparst')
    await user.click(within(card).getByRole('button', { name: /LOOT\.Farm/ }))
    expect(call).toHaveBeenCalledWith('open_url', { url: 'https://loot.farm/' })
    cleanup()
    renderPlan({
      swap_options: async (_, original) => ((await original()) as Swap[]).map((swap) => ({ ...swap, lossCents: swap.buyCents + 500 })),
    })
    expect(await screen.findByText(/Tauschen bei LOOT\.Farm ist geprüft: Es wäre 5,00\s€ schlechter/)).toBeVisible()
    expect(screen.queryByRole('region', { name: 'Tauschen statt verkaufen' })).toBeNull()
  })

  it('warns before a special copy is sold for the normal price', async () => {
    const signal = async (_: never, original: () => Promise<never>) =>
      ((await original()) as SkinInsight[]).map((insight) => ({ ...insight, signal: { ...insight.signal, advice: 'sellNow', trendBps: 100 } }))
    renderPlan({ skin_insights: signal })
    expect((await screen.findAllByText('Sofort verkaufen')).length).toBeGreaterThan(0)
    cleanup()
    renderPlan({ skin_insights: signal, specimen: async (_, original) => ({ ...((await original()) as Specimen), worthMore: true }) })
    const [special] = await screen.findAllByText('Dein Exemplar ist wohl mehr wert')
    expect(special!.closest('li')).not.toHaveTextContent('Sofort verkaufen')
  })
})
