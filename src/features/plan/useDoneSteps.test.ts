import { act, renderHook } from '@testing-library/react'
import { beforeEach, expect, test } from 'vitest'
import { createMockBackend } from '@/lib/mock'
import { stepKey, useDoneSteps } from './useDoneSteps'

beforeEach(() => localStorage.clear())

test('keeps the ticks of the other way of selling', async () => {
  const { steps } = await createMockBackend().call('compute_plan', {
    options: { maxMarkets: null, instantOnly: false, confirmedFeesOnly: false, onlyRegistered: false },
  })
  const patient = steps.slice(0, 2)
  const instant = patient.map((step) => ({ ...step, offer: { ...step.offer, instant: !step.offer.instant } }))
  const { result, rerender } = renderHook(useDoneSteps, { initialProps: patient })
  act(() => result.current.toggle(stepKey(patient[0]!)))
  act(() => result.current.toggle(stepKey(patient[1]!)))
  rerender(instant)
  expect(result.current.done).toEqual([])
  act(() => result.current.toggle(stepKey(instant[0]!)))
  rerender(patient)
  expect(result.current.done).toEqual(patient.map(stepKey))
  expect(renderHook(useDoneSteps, { initialProps: patient }).result.current.done).toHaveLength(2)
})
