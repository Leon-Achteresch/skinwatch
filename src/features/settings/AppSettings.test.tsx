import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'
import type { Install } from '@/lib/install'
import { setConnection } from '@/lib/platform'
import { AppSettings } from './AppSettings'
import { renderWithBackend } from './testing'

const offered = vi.hoisted((): Install => ({ installed: false, way: null, install: async () => true }))
vi.mock('@/lib/install', () => ({ useInstall: () => offered }))

beforeEach(() => {
  Object.assign(offered, { installed: false, way: null, install: vi.fn(async () => true) })
  setConnection({ device: 'browser', mode: 'remote', online: true })
})

test('installs with one click where the browser offers it', async () => {
  offered.way = 'prompt'
  renderWithBackend(<AppSettings />)
  await userEvent.click(screen.getByRole('button', { name: 'Installieren' }))
  expect(offered.install).toHaveBeenCalledOnce()
})

test.each([
  ['ios', ['Teilen', 'Zum Home-Bildschirm', 'Hinzufügen']],
  ['safari', ['Ablage', 'Zum Dock hinzufügen']],
] as const)('shows the steps on %s', (way, steps) => {
  offered.way = way
  renderWithBackend(<AppSettings />)
  const shown = within(screen.getByRole('list', { name: 'So legst du Skinwatch ab' })).getAllByRole('listitem')
  expect(shown).toHaveLength(steps.length)
  steps.forEach((step, index) => expect(shown[index]).toHaveTextContent(`„${step}“`))
  expect(screen.queryByRole('button', { name: 'Installieren' })).not.toBeInTheDocument()
})

test('says when it is installed or not possible here', () => {
  renderWithBackend(<AppSettings />)
  expect(screen.getByText(/^Dein Browser bietet es hier nicht an\./)).toBeInTheDocument()
  offered.installed = true
  renderWithBackend(<AppSettings />)
  expect(screen.getByText('Installiert')).toBeInTheDocument()
})

test('a program on the computer looks for updates instead', async () => {
  setConnection({ device: 'mac', mode: 'remote', online: true })
  renderWithBackend(<AppSettings />)
  expect(await screen.findByText('Updates')).toBeInTheDocument()
  expect(screen.queryByText('Skinwatch als App')).not.toBeInTheDocument()
})
