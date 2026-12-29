import type { Contract } from '@/bindings/Contract'
import type { ContractPick } from '@/bindings/ContractPick'
import type { PriceSource } from '@/bindings/PriceSource'
import type { TradeUp } from '@/bindings/TradeUp'
import type { Commands } from './api'

type TradeUpCommands = 'list_trade_ups' | 'save_trade_up' | 'remove_trade_up' | 'find_trade_ups'
type Handlers = { [K in TradeUpCommands]: (args: Commands[K]['args']) => Commands[K]['result'] }

const DAY = 86_400_000
const IDEAS = ['USP-S | Cortex (Well-Worn)', 'AK-47 | Slate (Field-Tested)', 'Glock-18 | Vogue (Battle-Scarred)', 'M4A1-S | Decimator (Field-Tested)']

const ten = (name: string, floatValue: number | null = null): ContractPick[] => Array.from({ length: 10 }, () => ({ name, floatValue, owned: false }))

export function mockTradeUps(check: (args: Commands['check_contract']['args']) => Contract, changed: () => void, empty: boolean): Handlers {
  let saved: Omit<TradeUp, 'contract'>[] = empty
    ? []
    : [
        {
          id: 1,
          name: 'Cortex zu Neo-Noir',
          note: 'Jedes zweite Mal kommt die AWP raus. Kauf die Cortex unter 5,60 €, sonst ist der Vorsprung weg.',
          byAi: true,
          createdAt: Date.now() - DAY,
          picks: ten('USP-S | Cortex (Well-Worn)', 0.39),
        },
        {
          id: 2,
          name: 'Billig testen',
          note: null,
          byAi: false,
          createdAt: Date.now() - 6 * DAY,
          picks: ten('AK-47 | Safari Mesh (Field-Tested)'),
        },
      ]
  let nextId = 3
  const priced = (tradeUp: (typeof saved)[number], prices: PriceSource): TradeUp => ({ ...tradeUp, contract: check({ picks: tradeUp.picks, prices }) })
  return {
    list_trade_ups: ({ prices }) => saved.map((tradeUp) => priced(tradeUp, prices)),
    save_trade_up: ({ prices, tradeUp: { id, byAi, ...draft } }) => {
      const old = saved.find((known) => known.id === id)
      const next = { byAi, createdAt: Date.now(), ...old, ...draft, id: old?.id ?? nextId++ }
      saved = old ? saved.map((known) => (known.id === next.id ? next : known)) : [...saved, next]
      changed()
      return priced(next, prices)
    },
    remove_trade_up: ({ id }) => {
      saved = saved.filter((known) => known.id !== id)
      changed()
      return null
    },
    find_trade_ups: ({ maxCostCents, prices }) =>
      empty ? [] : IDEAS.map((name) => check({ picks: ten(name), prices })).filter(({ costCents }) => maxCostCents === null || costCents! <= maxCostCents),
  }
}
