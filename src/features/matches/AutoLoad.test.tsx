import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test } from 'vitest'
import { enter, expectKeptNowhere, renderWithBackend } from '@/features/settings/testing'
import type { MatchLoading } from '@/lib/api'
import { useLiveUpdates } from '@/lib/queries'
import { AutoLoad } from './AutoLoad'

const NAME = 'Neue Matches von selbst laden'
const ACCESS = 'ABCD-EFGHJ-KLMN'
const STATUS: MatchLoading = { available: true, active: true, loading: false, since: 1, lookedAt: null, loaded: 0, problem: null, matches: 60, replays: 15 }

function Live() {
  useLiveUpdates()
  return <AutoLoad />
}

test('loading starts only with consent and stops with one click', async () => {
  const { call, client } = renderWithBackend(<AutoLoad />)
  await userEvent.click(await screen.findByRole('switch', { name: NAME }))
  const dialog = within(screen.getByRole('dialog', { name: NAME }))
  expect(dialog.getByText(/Die Demo wird nie gespeichert/)).toHaveTextContent('60 Matches, die neuesten 15 in 3D')
  enter(await dialog.findByLabelText('Zugangscode'), 'falsch')
  enter(dialog.getByLabelText('Match-Code'), 'CSGO-GADqf-jjyJ8-cSP2r-smZRo-TO2xK')
  const start = dialog.getByRole('button', { name: 'Einschalten' })
  expect(start).toBeDisabled()
  await userEvent.click(dialog.getByRole('switch', { name: 'Ich bin einverstanden' }))
  await userEvent.click(start)
  expect(await dialog.findByText(/hat die Form/)).toBeInTheDocument()
  expect(dialog.getByLabelText('Zugangscode')).toBeInvalid()

  enter(dialog.getByLabelText('Zugangscode'), ` ${ACCESS} `)
  await userEvent.click(start)
  await waitFor(() => expect(screen.getByRole('switch', { name: NAME })).toBeChecked())
  expect(call).toHaveBeenCalledWith('start_match_loading', { access: ACCESS, code: 'CSGO-GADqf-jjyJ8-cSP2r-smZRo-TO2xK', agreed: true })
  await waitFor(() => expectKeptNowhere(client, ACCESS))

  await userEvent.click(screen.getByRole('switch', { name: NAME }))
  await waitFor(() => expect(screen.getByRole('switch', { name: NAME })).not.toBeChecked())
  expect(call).toHaveBeenCalledWith('stop_match_loading', undefined)
})

test('the server tells what it is doing', async () => {
  const { emit } = renderWithBackend(<Live />, { match_loading: () => Promise.resolve(STATUS) })
  expect(await screen.findByText(/gleich zum ersten Mal/)).toBeInTheDocument()
  emit('match-loading', { ...STATUS, loading: true })
  expect(await screen.findByText(/Lädt gerade ein Match/)).toBeInTheDocument()
  emit('match-loading', { ...STATUS, problem: 'steam' })
  expect(await screen.findByText(/Steam antwortet gerade nicht/)).toBeInTheDocument()
  emit('match-loading', { ...STATUS, problem: 'access' })
  await userEvent.click(await screen.findByRole('button', { name: 'Code neu eingeben' }))
  expect(await screen.findByLabelText('Zugangscode')).toBeInTheDocument()
})

test('a server without the feature shows nothing', async () => {
  const { call } = renderWithBackend(<AutoLoad />, { match_loading: () => Promise.resolve({ ...STATUS, available: false, active: false }) })
  await waitFor(() => expect(call).toHaveBeenCalledWith('match_loading'))
  expect(screen.queryByRole('switch')).not.toBeInTheDocument()
})
