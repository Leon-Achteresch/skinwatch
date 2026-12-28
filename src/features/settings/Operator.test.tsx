import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'
import type { Legal } from '@/lib/api'
import { Operator } from './Operator'
import { enter, renderWithBackend } from './testing'

test('asks for the legal texts until both are there and shows the public pages', async () => {
  const open = vi.fn(async () => null)
  let stored: Legal = { operator: '', hosting: '' }
  const { call } = renderWithBackend(<Operator />, { open_page: open, get_legal: async () => stored, save_legal: async ({ legal }) => (stored = legal) })
  expect(await screen.findByText(/^Hier fehlt noch etwas\./)).toBeInTheDocument()
  const save = screen.getByRole('button', { name: 'Speichern' })
  expect(save).toBeDisabled()

  enter(screen.getByRole('textbox', { name: 'Impressum' }), 'Erika Muster\nWeg 1\n')
  await userEvent.click(save)
  await waitFor(() => expect(call).toHaveBeenCalledWith('save_legal', { legal: { operator: 'Erika Muster\nWeg 1', hosting: '' } }))
  expect(screen.getByText(/^Hier fehlt noch etwas\./)).toBeInTheDocument()

  enter(screen.getByRole('textbox', { name: 'Hosting' }), 'Beispiel GmbH')
  await userEvent.click(save)
  await waitFor(() => expect(screen.queryByText(/^Hier fehlt noch etwas\./)).not.toBeInTheDocument())
  expect(save).toBeDisabled()

  await userEvent.click(screen.getByRole('button', { name: 'Impressum ansehen' }))
  await userEvent.click(screen.getByRole('button', { name: 'Datenschutz ansehen' }))
  expect(open.mock.calls).toEqual([[{ page: 'impressum' }], [{ page: 'datenschutz' }]])
})

test('keeps what was typed when saving fails', async () => {
  renderWithBackend(<Operator />, { save_legal: () => Promise.reject({ code: 'storage', message: 'Platte voll.' }) })
  enter(await screen.findByRole('textbox', { name: 'Impressum' }), 'Erika Muster')
  await userEvent.click(screen.getByRole('button', { name: 'Speichern' }))
  expect(await screen.findByText('Nicht gespeichert: Platte voll.')).toBeInTheDocument()
  expect(screen.getByRole('textbox', { name: 'Impressum' })).toHaveValue('Erika Muster')
  expect(screen.queryByText(/^Hier fehlt noch etwas\./)).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Speichern' })).toBeEnabled()
})
