import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { LoginGate } from '@/features/login/LoginGate'
import { renderWithBackend } from '@/features/settings/testing'
import { setConnection } from '@/lib/platform'
import { Entrance } from './Entrance'

const prepare = vi.fn(async () => undefined)
const button = (name: string) => screen.getByRole('button', { name })
const headline = () => screen.findByRole('heading', { level: 1, name: /Tausch deine Skins/ })

async function visit(landing = true) {
  setConnection({ device: 'browser', mode: 'none', online: true })
  const backend = renderWithBackend(<LoginGate login={<Entrance landing={landing} prepare={prepare} />}>Angemeldet</LoginGate>)
  if (landing) await headline()
  return backend
}

const header = () => within(screen.getAllByRole('banner')[0]!)

beforeEach(() => {
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  vi.stubGlobal('scrollTo', vi.fn())
})
afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
  history.replaceState(null, '', '/')
})

test('a visitor sees the start page before any form and loads nothing from other servers', async () => {
  const { call } = await visit()
  expect(screen.queryByLabelText('Passwort')).not.toBeInTheDocument()
  expect(screen.queryByText('Angemeldet')).not.toBeInTheDocument()
  await waitFor(() => expect(document.title).toBe('Skinwatch · CS2-Skins günstiger tauschen'))
  const pictures = [...document.images].map(({ src }) => new URL(src, location.href).origin)
  expect(pictures.length).toBeGreaterThan(5)
  expect(new Set(pictures)).toEqual(new Set([location.origin]))
  expect(call).not.toHaveBeenCalled()
  expect(prepare).not.toHaveBeenCalled()
})

test('every picture has a text or is marked as decoration, and links lead where they say', async () => {
  await visit()
  for (const picture of document.images) expect(picture).toHaveAttribute('alt')
  const address = (name: string | RegExp) => screen.getAllByRole('link', { name }).map((link) => link.getAttribute('href'))
  expect(address('Mac-App laden')).toEqual(['https://github.com/Leon-Achteresch/skinwatch/releases/latest'])
  expect(address('Impressum')).toEqual(['/impressum'])
  expect(address('Datenschutz')).toEqual(['/datenschutz'])
  const jumps = [...document.querySelectorAll<HTMLAnchorElement>('a[href^="#"]')]
  expect(jumps.length).toBeGreaterThan(2)
  for (const { hash } of jumps) expect(document.querySelector(hash)).toBeInTheDocument()
})

test.each([
  ['Anmelden', 'Melde dich an'],
  ['Kostenlos starten', 'Erstelle dein Konto'],
])('„%s“ opens the form, and both ways back lead to the same place', async (action, title) => {
  await visit()
  const opener = header().getByRole('button', { name: action })
  await userEvent.click(opener)
  expect(screen.getByRole('heading', { name: title })).toBeInTheDocument()
  expect(prepare).toHaveBeenCalledOnce()

  await userEvent.click(button('Startseite'))
  expect(screen.queryByRole('heading', { name: title })).not.toBeInTheDocument()
  await waitFor(() => expect(opener).toHaveFocus())

  await userEvent.click(opener)
  expect(screen.getByRole('heading', { name: title })).toBeInTheDocument()
  await waitFor(() => expect(history.state).toEqual({ depth: 1 }))
  history.back()
  await waitFor(() => expect(screen.queryByRole('heading', { name: title })).not.toBeInTheDocument())
  expect(screen.getByRole('heading', { level: 1, name: /Tausch deine Skins/ })).toBeVisible()
})

test('goes from the start page into the app', async () => {
  const { call } = await visit()
  await userEvent.click(header().getByRole('button', { name: 'Kostenlos starten' }))
  await userEvent.type(screen.getByLabelText('E-Mail'), 'ich@example.org')
  await userEvent.type(screen.getByLabelText('Passwort'), 'streng geheim{Enter}')
  expect(await screen.findByText('Angemeldet')).toBeInTheDocument()
  expect(call).toHaveBeenCalledWith('connection_register', expect.objectContaining({ email: 'ich@example.org' }))
  expect(document.title).not.toBe('Skinwatch · CS2-Skins günstiger tauschen')
})

test('an installed app and the programs start with the form', async () => {
  await visit(false)
  expect(screen.getByRole('heading', { name: 'Melde dich an' })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Startseite' })).not.toBeInTheDocument()
  expect(screen.queryByRole('heading', { name: /Tausch deine Skins/ })).not.toBeInTheDocument()
  expect(prepare).toHaveBeenCalledOnce()
})

test('the loadout sample shows the skin that was picked', async () => {
  await visit()
  const choices = within(screen.getByRole('group', { name: 'Skin zeigen' })).getAllByRole('button')
  expect(choices.filter((choice) => choice.getAttribute('aria-pressed') === 'true')).toHaveLength(1)
  const next = choices.find((choice) => choice.getAttribute('aria-pressed') === 'false')!
  await userEvent.click(next)
  expect(choices.filter((choice) => choice.getAttribute('aria-pressed') === 'true')).toEqual([next])
  expect(await screen.findByRole('img', { name: new RegExp(next.getAttribute('aria-label')!) })).toBeInTheDocument()
})
