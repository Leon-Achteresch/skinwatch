import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AnimatePresence, motion, MotionGlobalConfig } from 'motion/react'
import { useState } from 'react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

const boxOf = (left: number, width: number) => new DOMRect(left, 10, width, (width * 3) / 4)
const pause = (ms: number) => act(() => new Promise((resolve) => setTimeout(resolve, ms)))

beforeEach(() => {
  vi.resetModules()
  MotionGlobalConfig.skipAnimations = false
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return this.matches('[data-item=small]') ? boxOf(10, 120) : boxOf(300, 400)
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  MotionGlobalConfig.skipAnimations = true
  Reflect.deleteProperty(HTMLElement.prototype, 'showPopover')
})

async function place() {
  const { Landing } = await import('./Flight')
  function Place() {
    const [open, setOpen] = useState(false)
    return (
      <>
        <button type="button" onClick={() => setOpen(!open)}>
          Karte
          <img data-item="small" data-testid="card" src="skin.png" alt="" />
        </button>
        <AnimatePresence>
          {open && (
            <motion.div key="view" exit={{ opacity: 0, transition: { duration: 0.15 } }}>
              <Landing>
                <img data-item="full" data-testid="hero" src="skin.png" alt="" />
              </Landing>
            </motion.div>
          )}
        </AnimatePresence>
      </>
    )
  }
  render(<Place />)
  return screen.getByRole('button')
}

const frame = () => screen.getByTestId('hero').parentElement!

test('opens and closes without a flight where the browser cannot do one', async () => {
  const card = await place()
  await userEvent.click(card)
  expect(frame()).toBeVisible()
  await userEvent.click(card)
  await pause(400)
  expect(screen.queryByTestId('hero')).not.toBeInTheDocument()
  expect(screen.getByTestId('card')).toBeVisible()
})

test('shows the picture again when it is reopened while still closing', async () => {
  HTMLElement.prototype.showPopover = () => {}
  const card = await place()
  await userEvent.click(card)
  await pause(60)
  await userEvent.click(card)
  expect(frame().style.visibility).toBe('hidden')
  await userEvent.click(card)
  expect(frame().style.visibility).toBe('')
  expect(screen.getByTestId('card').style.visibility).toBe('')
  expect(document.querySelectorAll('img[popover], body > img')).toHaveLength(0)
})

test('keeps the card picture away until the returning one has landed', async () => {
  HTMLElement.prototype.showPopover = () => {}
  const card = await place()
  await userEvent.click(card)
  await pause(60)
  await userEvent.click(card)
  await pause(230)
  expect(screen.queryByTestId('hero')).not.toBeInTheDocument()
  expect(screen.getByTestId('card').style.visibility).toBe('hidden')
  await pause(900)
  expect(screen.getByTestId('card').style.visibility).toBe('')
  expect(document.querySelectorAll('body > img')).toHaveLength(0)
})
