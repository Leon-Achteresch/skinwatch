import { QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '@/components/ui/Overlay'
import { type Backend, setBackend } from '@/lib/api'
import { createMockBackend } from '@/lib/mock'
import { createQueryClient } from '@/lib/queries'
import { readRecent, rememberItem } from './recent'
import { SearchPalette } from './SearchPalette'

const REDLINE = 'AK-47 | Redline (Field-Tested)'
const STATTRAK = 'StatTrak™ AK-47 | Redline (Field-Tested)'
const item = (name: string) => ({ name, imageUrl: null, category: null, rarityColor: null })

function show(failSearch: () => boolean = () => false, mock = createMockBackend()) {
  const calls = vi.fn()
  const backend: Backend = {
    on: mock.on,
    call: async (command, ...args) => {
      calls(command, args[0])
      if (command === 'search_items' && failSearch()) throw { code: 'x', message: 'Die Skin-Liste ist noch nicht geladen.' }
      return mock.call(command, ...args)
    },
  }
  setBackend(backend)
  const openItem = vi.fn()
  const onClose = vi.fn()
  render(
    <QueryClientProvider client={createQueryClient()}>
      <ToastProvider>
        <SearchPalette open onClose={onClose} openItem={openItem} />
      </ToastProvider>
    </QueryClientProvider>,
  )
  return { calls, openItem, onClose, input: screen.getByRole('combobox', { name: 'Skin suchen' }) }
}

beforeEach(() => {
  localStorage.clear()
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.open = true
  }
})

describe('SearchPalette', () => {
  it('opens the chosen item with the keyboard and remembers it', async () => {
    const { input, openItem, onClose } = show()
    await userEvent.type(input, 'redline')
    await screen.findByText('2 Treffer')
    await userEvent.keyboard('{ArrowDown}')
    expect(input).toHaveAttribute('aria-activedescendant', screen.getByRole('option', { selected: true }).id)
    await userEvent.keyboard('{Enter}')
    expect(openItem).toHaveBeenCalledWith(STATTRAK)
    expect(onClose).toHaveBeenCalled()
    expect(readRecent().map(({ name }) => name)).toEqual([STATTRAK])
  })

  it('waits for the typing to stop before it searches', async () => {
    const { input, calls } = show()
    await userEvent.type(input, 'redline')
    await screen.findByText('2 Treffer')
    expect(calls.mock.calls.filter(([command]) => command === 'search_items')).toEqual([['search_items', { query: 'redline', limit: 30 }]])
  })

  it('adds to buy and sell without closing and never twice', async () => {
    const { input, calls, onClose } = show()
    await userEvent.type(input, 'glock')
    await screen.findByText('1 Treffer')
    await userEvent.keyboard('{Control>}{Enter}{/Control}')
    await screen.findByText('Steht jetzt auf deiner Kaufliste.')
    await userEvent.keyboard('{Shift>}{Enter}{/Shift}')
    await screen.findByText('Steht jetzt auf deiner Verkaufsliste.')
    await userEvent.keyboard('{Control>}{Enter}{/Control}')
    await screen.findByText('Steht schon auf deiner Kaufliste.')
    const added = calls.mock.calls.filter(([command]) => command === 'add_entry').map(([, args]) => args.entry.side)
    expect(added).toEqual(['buy', 'sell'])
    expect(onClose).not.toHaveBeenCalled()
  })

  it('explains a short query and an empty result', async () => {
    const { input, calls } = show()
    await userEvent.type(input, 'a')
    expect(screen.getByText('Noch ein Zeichen')).toBeVisible()
    await userEvent.type(input, 'xqz')
    await userEvent.click(await screen.findByRole('button', { name: 'Suche leeren' }))
    expect(input).toHaveValue('')
    expect(input).toHaveFocus()
    expect(calls).not.toHaveBeenCalledWith('search_items', { query: 'a', limit: 30 })
  })

  it('waits for the skin list on the first start and then finds the skin by itself', async () => {
    let loaded = false
    const mock = createMockBackend()
    const { call } = mock
    mock.call = async (command, ...args) => (command === 'search_items' && !loaded ? ([] as never) : call(command, ...args))
    show(undefined, mock)
    await userEvent.type(screen.getByRole('combobox'), 'redline')
    expect(await screen.findByText('Die Skin-Liste lädt noch')).toBeInTheDocument()
    expect(screen.queryByText('Kein Skin gefunden')).not.toBeInTheDocument()
    loaded = true
    expect(await screen.findAllByRole('option', {}, { timeout: 4_000 })).not.toHaveLength(0)
  })

  it('recovers when the catalogue was not loaded yet', async () => {
    let failing = true
    const { input } = show(() => failing)
    await userEvent.type(input, 'redline')
    expect(await screen.findByText('Die Skin-Liste ist noch nicht geladen.')).toBeVisible()
    failing = false
    await userEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }))
    await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(2))
  })

  it('shows recent items first', () => {
    rememberItem(item(REDLINE))
    show()
    expect(screen.getByRole('option', { name: /Redline/ })).toBeVisible()
  })
})

describe('recent items', () => {
  it('survives broken content', () => {
    for (const broken of ['{', '{}', 'null', '[null, 3, {"name": 5}, {"name": ""}]']) {
      localStorage.setItem('skinwatch.recent', broken)
      expect(readRecent()).toEqual([])
    }
    localStorage.setItem('skinwatch.recent', '[{"name":"A","imageUrl":7},{"name":"A"}]')
    expect(readRecent()).toEqual([item('A')])
  })

  it('keeps the newest six without duplicates', () => {
    for (const name of ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'c']) rememberItem(item(name))
    expect(readRecent().map(({ name }) => name)).toEqual(['c', 'g', 'f', 'e', 'd', 'b'])
  })
})
