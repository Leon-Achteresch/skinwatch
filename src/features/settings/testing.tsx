import { type QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render } from '@testing-library/react'
import type { ReactNode } from 'react'
import { expect, vi } from 'vitest'
import { ToastProvider } from '@/components/ui/Overlay'
import { type Commands, setBackend } from '@/lib/api'
import { createMockBackend } from '@/lib/mock'
import { createQueryClient } from '@/lib/queries'

type Overrides = { [K in keyof Commands]?: (args: Commands[K]['args']) => Promise<Commands[K]['result']> }

export function renderWithBackend(ui: ReactNode, overrides: Overrides = {}) {
  const mock = createMockBackend()
  const call = vi.fn(async (name: keyof Commands, args?: unknown): Promise<unknown> => {
    const override = overrides[name] as ((args: unknown) => Promise<unknown>) | undefined
    return override ? override(args) : (mock.call as (name: string, args?: unknown) => Promise<unknown>)(name, args)
  })
  setBackend({ call: call as typeof mock.call, on: mock.on })
  const client = createQueryClient()
  render(
    <QueryClientProvider client={client}>
      <ToastProvider>{ui}</ToastProvider>
    </QueryClientProvider>,
  )
  return { call, mock, client }
}

export const enter = (field: HTMLElement, value: string) => fireEvent.change(field, { target: { value } })

export function expectKeptNowhere(client: QueryClient, secret: string) {
  const kept = [client.getMutationCache().getAll(), client.getQueryCache().getAll()].flat().map(({ state }) => state)
  expect(JSON.stringify(kept)).not.toContain(secret)
  expect(JSON.stringify([{ ...localStorage }, { ...sessionStorage }])).not.toContain(secret)
}
