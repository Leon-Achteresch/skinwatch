import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Bell } from 'lucide-react'
import { expect, test, vi } from 'vitest'
import { Menu, MenuItem } from './Menu'

function show() {
  const choose = vi.fn()
  render(
    <>
      <Menu label="Mehr" face="Mehr">
        <MenuItem icon={Bell} onSelect={() => choose('first')}>
          Erstes
        </MenuItem>
        <MenuItem icon={Bell} onSelect={() => choose('second')}>
          Zweites
        </MenuItem>
      </Menu>
      <button type="button">Draußen</button>
    </>,
  )
  return { choose, button: screen.getByRole('button', { name: 'Mehr' }) }
}
const isClosed = () => waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument())

test('walks through the entries with the arrow keys, goes around and chooses', async () => {
  const { choose, button } = show()
  await userEvent.click(button)
  expect(button).toHaveAttribute('aria-expanded', 'true')
  expect(screen.getByRole('menuitem', { name: 'Erstes' })).toHaveFocus()
  await userEvent.keyboard('{ArrowUp}')
  expect(screen.getByRole('menuitem', { name: 'Zweites' })).toHaveFocus()
  await userEvent.keyboard('{ArrowDown}{ArrowDown}{Enter}')
  expect(choose.mock.calls).toEqual([['second']])
  await isClosed()
})

test('closes with Escape and gives the focus back, a click outside closes it too', async () => {
  const { choose, button } = show()
  await userEvent.click(button)
  await userEvent.keyboard('{Escape}')
  await isClosed()
  expect(button).toHaveFocus()
  await userEvent.click(button)
  await userEvent.click(screen.getByRole('button', { name: 'Draußen' }))
  await isClosed()
  expect(choose).not.toHaveBeenCalled()
})
