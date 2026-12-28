import { render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { Dialog, DialogHeader } from './Overlay'

it('scrolls nothing while the drawer slides in and receives the focus', () => {
  render(
    <Dialog open onClose={() => undefined} label="Marktplatz" side="right">
      <DialogHeader title="Marktplatz" onClose={() => undefined} />
    </Dialog>,
  )
  const dialog = screen.getByRole('dialog', { name: 'Marktplatz' })
  expect(dialog).toHaveClass('overflow-clip')
  expect(dialog).not.toHaveClass('overflow-hidden')
})
