import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test } from 'vitest'
import { version } from '../../../package.json'
import { renderWithBackend } from './testing'
import { RestartButton, Updates } from './Updates'

test('searches for an update and restarts into it', async () => {
  const { call } = renderWithBackend(<Updates />)
  expect(await screen.findByText(`Version ${version}, Updates kommen von selbst`)).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Jetzt suchen' }))
  expect(await screen.findByText('Version 9.9.9 ist bereit')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Neu starten' }))
  expect(call).toHaveBeenCalledWith('update_restart', undefined)
})

test('says when the search failed', async () => {
  renderWithBackend(<Updates />, { update_status: async () => ({ checking: false, failed: true, ready: null }) })
  expect(await screen.findByText('Hat gerade nicht geklappt')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Jetzt suchen' })).toBeEnabled()
})

test('offers no restart without an update', async () => {
  const { call } = renderWithBackend(<RestartButton />)
  await waitFor(() => expect(call).toHaveBeenCalledWith('update_status'))
  expect(screen.queryByRole('button')).not.toBeInTheDocument()
})

test('a self-built app does not mention updates', async () => {
  const { call } = renderWithBackend(<Updates />, { update_status: async () => null })
  await waitFor(() => expect(call).toHaveBeenCalledWith('update_status'))
  expect(screen.queryByText('Updates')).not.toBeInTheDocument()
})
