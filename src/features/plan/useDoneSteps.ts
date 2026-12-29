import { useState } from 'react'
import type { PlanStep } from '@/bindings/PlanStep'

const KEY = 'skinwatch.plan.done'

export const stepKey = ({ side, item, offer, quantity }: PlanStep) => [side, item.name, offer.marketId, quantity].join('|')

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
    const next = done.includes(key) ? done.filter((other) => other !== key) : [...done, key]
    localStorage.setItem(KEY, JSON.stringify(next))
    setMarked(next)
  }
  return { done, toggle }
}
