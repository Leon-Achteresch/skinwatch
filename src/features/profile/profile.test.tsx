import { cleanup, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test, vi } from 'vitest'
import type { InventoryItem } from '@/bindings/InventoryItem'
import type { Loadout } from '@/bindings/Loadout'
import { renderWithBackend } from '@/features/settings/testing'
import { createMockBackend } from '@/lib/mock'
import { earnedNow, type Known, mostFilled } from './badges'
import { ProfileEditor } from './ProfileEditor'
import { ProfileView } from './ProfileView'
import { useEarnBadges } from './useEarnBadges'
import { nameOf, pictureOf } from './useMe'

const owned = (patch: Partial<InventoryItem>): InventoryItem =>
  ({ item: { name: 'A', imageUrl: null, category: null, rarityColor: null }, quantity: 1, bestSellCents: null, instantSellCents: null, purchase: null, ...patch }) as InventoryItem
const nothing: Known = { connected: false, entries: [], alerts: [], items: [], loadouts: [] }
const steam = { name: 'Steamname', avatarUrl: 'https://pictures.example/me.jpg' } as never

afterEach(() => vi.unstubAllGlobals())

test('nothing is earned while nothing is known', () => {
  expect(earnedNow(nothing)).toEqual([])
})

test('badges follow the own data', () => {
  const knife = owned({ item: { name: '★ Karambit', imageUrl: null, category: 'Messer', rarityColor: null }, bestSellCents: 100_000 })
  const known: Known = { ...nothing, connected: true, entries: [{ targetCents: null }, { targetCents: 0 }] as never, items: [knife, owned({ quantity: 49, bestSellCents: 1 })] }
  expect(earnedNow(known)).toEqual(['steam', 'goal', 'knife', 'collector', 'thousand'])
  expect(earnedNow({ ...known, items: [owned({ quantity: 49, bestSellCents: 1 })] })).toEqual(['steam', 'goal'])
})

test('a loadout counts by its fuller side', () => {
  const slots = (team: string, count: number) => Array.from({ length: count }, (_, index) => ({ slot: `slot-${index}`, team, item: { name: 'A' } }))
  expect(mostFilled([])).toBe(0)
  expect(mostFilled([{ slots: [...slots('t', 3), ...slots('ct', 5)] }, { slots: slots('t', 4) }] as never as Loadout[])).toBe(5)
})

test('name and picture fall back step by step', () => {
  expect(nameOf({ name: 'Eigen' }, steam, 'x@y.de')).toBe('Eigen')
  expect(nameOf({ name: '' }, steam, 'x@y.de')).toBe('Steamname')
  expect(nameOf(undefined, null, 'x@y.de')).toBe('x')
  expect(nameOf(undefined, null, null)).toBe('Du')
  expect(pictureOf(undefined, steam)).toBe('https://pictures.example/me.jpg')
  expect(pictureOf({ picture: 'initials', photo: null, favorite: null }, steam)).toBeNull()
  expect(pictureOf({ picture: 'photo', photo: 'data:image/jpeg;base64,', favorite: null }, steam)).toBe('data:image/jpeg;base64,')
})

test('saves name, picture and favourite skin together', async () => {
  const onClose = vi.fn()
  const { call } = renderWithBackend(<ProfileEditor open onClose={onClose} />)
  const name = await screen.findByRole('textbox', { name: 'Name' })
  await userEvent.clear(name)
  await userEvent.type(name, '  Karl  ')
  await userEvent.click(screen.getByRole('radio', { name: 'Skin' }))
  await userEvent.type(screen.getByRole('searchbox', { name: 'Lieblingsskin suchen' }), 'awp asiimov')
  await userEvent.click(await screen.findByRole('button', { name: /^AWP \| Asiimov/ }))
  await userEvent.click(screen.getByRole('button', { name: 'Speichern' }))
  await waitFor(() => expect(onClose).toHaveBeenCalled())
  expect(call).toHaveBeenCalledWith('save_profile', {
    profile: { name: 'Karl', picture: 'skin', photo: null, favorite: expect.stringMatching(/^AWP \| Asiimov/) },
  })
})

test('says what is wrong and keeps what was typed', async () => {
  const onClose = vi.fn()
  renderWithBackend(<ProfileEditor open onClose={onClose} />, {
    save_profile: () => Promise.reject({ code: 'invalid_profile', message: 'Dieser Name geht nicht.' }),
  })
  const name = await screen.findByRole('textbox', { name: 'Name' })
  await userEvent.clear(name)
  await userEvent.type(name, 'Karl{Enter}')
  expect(await screen.findByText('Dieser Name geht nicht.')).toBeInTheDocument()
  expect(name).toHaveValue('Karl')
  vi.stubGlobal('createImageBitmap', () => Promise.reject(new Error('broken')))
  await userEvent.upload(screen.getByLabelText('Foto wählen'), new File(['no picture'], 'a.png', { type: 'image/png' }))
  expect(await screen.findByText('Dieses Bild lässt sich nicht öffnen. Nimm ein JPG oder PNG.')).toBeInTheDocument()
  expect(onClose).not.toHaveBeenCalled()
})

test('asks once for all new badges together and says so', async () => {
  const goTo = vi.fn()
  const mock = createMockBackend()
  const Earner = () => {
    useEarnBadges(goTo, true)
    return null
  }
  const { call } = renderWithBackend(<Earner />, { get_profile: async () => ({ ...(await mock.call('get_profile')), badges: {} }) })
  expect(await screen.findByText(/^\d+ Abzeichen verdient$/)).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Ansehen' }))
  expect(goTo).toHaveBeenCalledWith('profile')
  const asked = call.mock.calls.filter(([name]) => name === 'earn_badges')
  expect(asked).toEqual([['earn_badges', { ids: expect.arrayContaining(['steam', 'goal', 'hit']) }]])
})

test('claims neither an empty inventory nor zero goals while both are unknown, and hides how much is missing for a badge', async () => {
  const mock = createMockBackend()
  const inventory = await mock.call('get_inventory')
  const view = <ProfileView openItem={vi.fn()} openSearch={vi.fn()} goTo={vi.fn()} />
  const missing = () => Promise.reject({ code: 'offline', message: 'Gerade nicht.' })
  renderWithBackend(view, { get_inventory: missing, list_entries: missing })
  for (const label of ['Skins', 'Ziele gesetzt']) expect((await screen.findByText(label)).nextSibling).toHaveTextContent('offen')
  cleanup()
  renderWithBackend(view, { get_inventory: async () => ({ ...inventory, items: inventory.items.slice(0, 1) }) })
  await userEvent.click(await screen.findByRole('button', { name: 'Alle' }))
  expect((await screen.findByText(/ von 1\.000 €$/)).closest('.own-money')).toBeInTheDocument()
})
