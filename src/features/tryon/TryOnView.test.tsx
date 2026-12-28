import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'
import { App } from '@/App'
import { renderWithBackend } from '@/features/settings/testing'
import { TryOnView } from './TryOnView'

beforeEach(() => localStorage.clear())

function show(overrides: Parameters<typeof renderWithBackend>[1] = {}) {
  const openItem = vi.fn()
  return {
    ...renderWithBackend(<TryOnView goTo={vi.fn()} openItem={openItem} openSearch={vi.fn()} />, overrides),
    openItem,
    user: userEvent.setup(),
  }
}

const skins = () => within(screen.getByRole('complementary', { name: 'Skins' }))

test('a weapon from the list goes into the hand and stays with the gloves', async () => {
  const { user } = show()
  await user.click(await skins().findByRole('button', { name: /Vulcan/ }))
  expect(await screen.findByRole('radio', { name: /^Waffe: AK-47 \| Vulcan/ })).toBeChecked()
  expect(screen.getByRole('heading', { name: 'Vulcan' })).toBeVisible()
  expect(screen.getByText('mit King Snake')).toBeVisible()
})

test('the list follows the chosen place and the knife is taken into the hand', async () => {
  const { user } = show()
  await user.click(screen.getByRole('radio', { name: /^Handschuhe/ }))
  expect(await skins().findByRole('button', { name: /King Snake/, pressed: true })).toBeVisible()
  expect(skins().queryByRole('button', { name: /AK-47/ })).toBeNull()
  expect(screen.getByRole('heading', { name: 'Redline' })).toBeVisible()
  await user.click(screen.getByRole('radio', { name: /^Messer/ }))
  expect(screen.getByRole('heading', { name: 'Fade' })).toBeVisible()
})

test('one weapon can be chosen from all of them', async () => {
  const { user } = show()
  await user.selectOptions(await skins().findByRole('combobox', { name: 'Waffe' }), 'USP-S')
  const names = skins().getAllByRole('button').map((button) => button.textContent)
  expect(names.length).toBeGreaterThan(0)
  expect(names.every((name) => name?.includes('USP-S'))).toBe(true)
})

test('more wear changes the condition and the price behind the offers button', async () => {
  const { user, openItem } = show()
  fireEvent.change(await screen.findByRole('slider', { name: 'Abnutzung' }), { target: { value: '0.6' } })
  await user.click(await screen.findByRole('button', { name: 'Angebote' }))
  expect(openItem).toHaveBeenCalledWith('AK-47 | Redline (Battle-Scarred)')
})

test('without a known price the sum stays open instead of showing zero', async () => {
  show({ get_skin: () => Promise.reject(new Error('offline')) })
  expect(await screen.findByText('Nicht jeder Preis ist bekannt')).toBeVisible()
  expect(screen.getByText('Zusammen ab').nextElementSibling).toHaveTextContent(/^–$/)
})

test('only real pattern numbers are taken', async () => {
  const { user } = show()
  const seed = await screen.findByRole('textbox', { name: 'Muster' })
  await user.clear(seed)
  await user.type(seed, '1200{Enter}')
  expect(screen.getByRole('textbox', { name: 'Muster' })).toHaveValue('1')
  await user.clear(seed)
  await user.type(seed, '{Enter}')
  expect(screen.getByRole('textbox', { name: 'Muster' })).toHaveValue('1')
  await user.clear(seed)
  await user.type(seed, '0{Enter}')
  expect(screen.getByRole('textbox', { name: 'Muster' })).toHaveValue('0')
})

test('without 3D the pictures stay and nothing offers a 3D view', async () => {
  show()
  await waitFor(() => expect(screen.queryByText('3D wird geladen')).toBeNull())
  expect(screen.queryByRole('radiogroup', { name: 'Ansicht' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Inspizieren' })).toBeNull()
})

test('the viewer gets weapon, gloves and agent together and can inspect or show one alone', async () => {
  const { user } = show({ viewer_link: async () => ({ url: 'http://localhost:3000/3d/index.html' }) })
  const frame = (await screen.findByTitle('Redline in 3D')) as HTMLIFrameElement
  const viewer = frame.contentWindow!
  const sent = vi.spyOn(viewer, 'postMessage').mockImplementation(() => undefined)
  const loads = () => sent.mock.calls.map(([message]) => message).filter(({ type }) => type === 'cs3d:load')
  const say = (data: object) => act(() => void window.dispatchEvent(new MessageEvent('message', { source: viewer, data })))
  say({ type: 'cs3d:ready' })
  await waitFor(() =>
    expect(loads().at(-1)).toMatchObject({
      name: 'AK-47 | Redline (Field-Tested)',
      options: {
        view: 'fpv',
        loadout_gloves: '★ Driver Gloves | King Snake (Field-Tested)',
        loadout_agent: 'Sir Bloody Miami Darryl | The Professionals',
      },
    }),
  )
  say({ type: 'cs3d:loaded', id: 'AK-47 | Redline (Field-Tested)' })
  await user.click(await screen.findByRole('button', { name: 'Inspizieren' }))
  expect(sent.mock.calls.at(-1)![0]).toMatchObject({ type: 'cs3d:inspect' })
  await user.click(screen.getByRole('radio', { name: /^Handschuhe/ }))
  await user.click(screen.getByRole('radio', { name: 'Einzeln' }))
  await waitFor(() => expect(loads().at(-1)).toMatchObject({ name: '★ Driver Gloves | King Snake (Field-Tested)', options: { view: 'orbit' } }))
  expect(screen.queryByRole('button', { name: 'Inspizieren' })).toBeNull()
})

test('behind a skin page the 3D view rests and the choice is still there afterwards', async () => {
  const user = userEvent.setup()
  renderWithBackend(<App />, { viewer_link: async () => ({ url: 'http://localhost:3000/3d/index.html' }) })
  await user.click((await screen.findAllByRole('button', { name: 'Anprobe' }))[0]!)
  await user.click(await skins().findByRole('button', { name: /Vulcan/ }))
  expect(await screen.findByTitle('Vulcan in 3D')).toBeInTheDocument()
  await user.click(await screen.findByRole('button', { name: 'Angebote' }))
  const back = await screen.findByRole('button', { name: 'Zurück zu Anprobe' })
  expect(screen.queryByTitle('Vulcan in 3D')).toBeNull()
  await user.click(back)
  expect(await screen.findByTitle('Vulcan in 3D')).toBeInTheDocument()
  history.replaceState(null, '', '/')
})
