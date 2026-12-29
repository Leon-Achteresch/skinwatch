import { useState } from 'react'
import type { PlanStep } from '@/bindings/PlanStep'

const KEY = 'skinwatch.plan.done'
const MOST = 200

export const stepKey = ({ entryId, item, offer, quantity }: PlanStep) => [entryId, item.name, offer.marketId, offer.instant ? 'now' : 'listed', quantity].join('|')

function read(): string[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return Array.isArray(stored) ? stored.filter((key) => typeof key === 'string') : []
  } catch {
    return []
  }
}

export function useDoneSteps(steps: PlanStep[]) {
  const [marked, setMarked] = useState(read)
  const known = steps.map(stepKey)
  const done = marked.filter((key) => known.includes(key))
  const toggle = (key: string) => {
    const next = marked.includes(key) ? marked.filter((other) => other !== key) : [...marked, key].slice(-MOST)
    setMarked(next)
    try {
      localStorage.setItem(KEY, JSON.stringify(next))
    } catch {
      return
    }
  }
  return { done, toggle }
}
