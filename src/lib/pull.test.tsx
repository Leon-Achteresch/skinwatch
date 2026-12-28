import { fireEvent, render, screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { usePull } from './pull'

function show() {
  const refresh = vi.fn()
  const Page = () => (
    <main {...usePull(refresh).handlers}>
      <div data-testid="list">
        <p>Zeile</p>
      </div>
      <dialog open>Fenster</dialog>
    </main>
  )
  render(<Page />)
  const row = screen.getByText('Zeile')
  const swipeOn = (target: HTMLElement, ...moves: [x: number, y: number][]) => {
    fireEvent.touchStart(target, { touches: [{ clientX: 100, clientY: 100 }] })
    for (const [x, y] of moves) fireEvent.touchMove(target, { touches: [{ clientX: 100 + x, clientY: 100 + y }] })
    fireEvent.touchEnd(target, { touches: [] })
  }
  const swipe = (...moves: [x: number, y: number][]) => swipeOn(row, ...moves)
  return { refresh, swipe, swipeOn }
}

test('a long pull at the top loads new prices, a short one does not', () => {
  const { refresh, swipe } = show()
  swipe([0, 20], [0, 90])
  expect(refresh).not.toHaveBeenCalled()
  swipe([0, 20], [4, 200])
  expect(refresh).toHaveBeenCalledOnce()
})

test('scrolling, swiping aside and lists that are scrolled down stay as they are', () => {
  const { refresh, swipe } = show()
  swipe([0, -10], [0, 220])
  swipe([30, 10], [30, 220])
  screen.getByTestId('list').scrollTop = 40
  swipe([0, 20], [0, 220])
  expect(refresh).not.toHaveBeenCalled()
})

test('swiping a window away does not load new prices', () => {
  const { refresh, swipeOn } = show()
  swipeOn(screen.getByText('Fenster'), [0, 20], [0, 220])
  expect(refresh).not.toHaveBeenCalled()
})
