import { animate, useMotionValue } from 'motion/react'
import { type TouchEvent, useRef } from 'react'

export const PULL_DISTANCE = 72
const RESISTANCE = 0.45
const MOST = 110

const isAtTop = (from: EventTarget, root: Element) => {
  for (let node = from instanceof Element ? from : null; node; node = node.parentElement) {
    if (node.scrollTop > 0 || node.localName === 'dialog') return false
    if (node === root) return true
  }
  return false
}

export function usePull(onRelease: () => void) {
  const pull = useMotionValue(0)
  const start = useRef<{ x: number; y: number; pulling: boolean } | null>(null)
  const settle = () => {
    start.current = null
    animate(pull, 0, { duration: 0.25 })
  }
  return {
    pull,
    handlers: {
      onTouchStart: (event: TouchEvent<HTMLElement>) => {
        const [touch, second] = [event.touches[0]!, event.touches[1]]
        start.current = !second && isAtTop(event.target, event.currentTarget) ? { x: touch.clientX, y: touch.clientY, pulling: false } : null
      },
      onTouchMove: (event: TouchEvent) => {
        const from = start.current
        if (!from) return
        const { clientX, clientY } = event.touches[0]!
        const [down, aside] = [clientY - from.y, Math.abs(clientX - from.x)]
        if (!from.pulling && (down < 0 || aside > down)) start.current = null
        else {
          from.pulling ||= down > 8
          pull.set(from.pulling ? Math.min(MOST, down * RESISTANCE) : 0)
        }
      },
      onTouchEnd: () => {
        if (start.current && pull.get() >= PULL_DISTANCE) onRelease()
        settle()
      },
      onTouchCancel: settle,
    },
  }
}
