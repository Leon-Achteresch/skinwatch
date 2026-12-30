import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { beforeEach, expect, test } from 'vitest'
import { renderWithBackend } from '@/features/settings/testing'
import { NewsDialog, useNews } from './News'

beforeEach(() => localStorage.clear())

const Mark = () => (useNews().fresh ? <p>Neu</p> : null)

function Place() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Öffnen
      </button>
      <NewsDialog open={open} onClose={() => setOpen(false)} />
    </>
  )
}

test('is new everywhere until someone opens it, and stays read', async () => {
  renderWithBackend(
    <>
      <Mark />
      <Mark />
      <Place />
    </>,
  )
  expect(screen.getAllByText('Neu')).toHaveLength(2)
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Öffnen' }))
  const dialog = screen.getByRole('dialog', { name: 'Neuigkeiten' })
  expect(dialog).toHaveTextContent('0.10.0')
  expect(dialog).toHaveTextContent('0.8.1')
  expect(dialog).toHaveTextContent('0.7.0')
  expect(dialog).toHaveTextContent('0.3.0')
  expect(dialog).toHaveTextContent('0.2.0')
  expect(screen.queryByText('Neu')).not.toBeInTheDocument()
  expect(localStorage.getItem('skinwatch.news')).toBe('0.10.0')
})
