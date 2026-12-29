import { QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'
import { type Commands, setBackend } from '@/lib/api'
import { createMockBackend } from '@/lib/mock'
import { createQueryClient } from '@/lib/queries'
import { FloatsCard } from './FloatsCard'

const REDLINE = 'AK-47 | Redline (Field-Tested)'

beforeEach(() => {
  history.replaceState(null, '', '/')
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.open = true
  }
})

function show(overrides: { [K in keyof Commands]?: () => never } = {}) {
  const mock = createMockBackend()
  const calls = vi.fn()
  setBackend({
    on: mock.on,
    call: async (command, ...args) => {
      calls(command, args[0])
      overrides[command]?.()
      return mock.call(command, ...args)
    },
  })
  const onOpen = vi.fn()
  render(
    <QueryClientProvider client={createQueryClient()}>
      <FloatsCard name={REDLINE} onOpen={onOpen} />
    </QueryClientProvider>,
  )
  return { calls, onOpen }
}

const rows = async () => (await screen.findAllByRole('button', { name: /^Float .*ansehen$/ })).map((row) => row.getAttribute('aria-label')!)

test('starts with the lowest float, asks again for a filter and opens one piece', async () => {
  const { calls, onOpen } = show()
  const floats = (await rows()).map((label) => Number(label.match(/Float ([\d,]+), /)![1]!.replace(',', '.')))
  expect(floats).toEqual([...floats].sort((a, b) => a - b))
  await userEvent.click(screen.getByRole('button', { name: 'Filter' }))
  await userEvent.type(screen.getByLabelText('Float von'), '0,3{Enter}')
  await waitFor(() => expect(calls).toHaveBeenLastCalledWith('float_offers', { query: expect.objectContaining({ minFloat: 0.3, order: 'lowestFloat' }) }))
  await waitFor(async () => expect((await rows())[0]).toMatch(/^Float 0,3/))
  await userEvent.click(screen.getAllByRole('button', { name: /^Float 0,3.*ansehen$/ })[0]!)
  await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Auf CSFloat öffnen' }))
  expect(onOpen).toHaveBeenCalledWith(expect.stringMatching(/^https:\/\/csfloat\.com\/item\//))
})

test('shows sold pieces without a key and asks the owner for one', async () => {
  history.replaceState(null, '', '/?nokey')
  const { calls } = show()
  await rows()
  expect(calls).toHaveBeenCalledWith('float_sales', { name: REDLINE })
  await userEvent.click(screen.getByRole('radio', { name: 'Angebote' }))
  expect(await screen.findByText('Ein Schlüssel fehlt noch')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: /Schlüssel bei CSFloat holen/ })).toBeInTheDocument()
  expect(calls).not.toHaveBeenCalledWith('float_offers', expect.anything())
})

test('says why CSFloat gave nothing', async () => {
  show({
    float_offers: () => {
      throw { code: 'key_refused', message: 'CSFloat nimmt den Schlüssel nicht an.' }
    },
  })
  expect(await screen.findByRole('alert')).toHaveTextContent('CSFloat nimmt den Schlüssel nicht an.')
})
