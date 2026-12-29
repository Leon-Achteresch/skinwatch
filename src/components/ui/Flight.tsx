import { animate, useIsPresent, useReducedMotion } from 'motion/react'
import { type ReactNode, useEffect, useLayoutEffect, useRef } from 'react'
import { cx } from '@/lib/cx'
import { isPadded } from '@/lib/images'

const CARD = 'button, a, li, article, [role=listitem], [role=row]'
const PICTURE = 'img[data-item]'
const PLACED = '[data-placed]'
const FRESH_MS = 800
const LOAD_LIMIT_MS = 1_500
const EMPTY_INSET = 20
const THERE = { type: 'spring', visualDuration: 0.42, bounce: 0.18 } as const
const BACK = { type: 'spring', visualDuration: 0.32, bounce: 0.08 } as const

const canFly = typeof HTMLElement !== 'undefined' && 'showPopover' in HTMLElement.prototype
let takeoff: { image: HTMLImageElement; at: number } | null = null

if (canFly) {
  document.addEventListener(
    'click',
    ({ target }) => {
      const card = target instanceof Element ? target.closest(CARD) : null
      const image = card?.querySelector<HTMLImageElement>(PICTURE) ?? card?.parentElement?.closest(CARD)?.querySelector<HTMLImageElement>(PICTURE)
      takeoff = image ? { image, at: performance.now() } : null
    },
    true,
  )
}

interface Box {
  left: number
  top: number
  width: number
  height: number
}

export function settledBox(node: Element): Box {
  let { left, top, width, height } = node.getBoundingClientRect()
  for (let mover: Element | null = node; mover; mover = mover.parentElement) {
    const { transform } = getComputedStyle(mover)
    if (transform === 'none' || mover.matches(PLACED)) continue
    const { a: scale, e: x, f: y } = new DOMMatrix(transform)
    if (!scale) continue
    const box = mover === node ? { left, top, width, height } : mover.getBoundingClientRect()
    const center = { x: box.left + box.width / 2, y: box.top + box.height / 2 }
    left = center.x - x + (left - center.x) / scale
    top = center.y - y + (top - center.y) / scale
    width /= scale
    height /= scale
  }
  return { left, top, width, height }
}

function pictureBox(node: Element, inset = Number.parseFloat(getComputedStyle(node).paddingLeft) || 0): Box {
  const box = settledBox(node)
  const width = Math.max(1, Math.min(box.width - 2 * inset, ((box.height - 2 * inset) * 4) / 3))
  const height = (width * 3) / 4
  return { left: box.left + (box.width - width) / 2, top: box.top + (box.height - height) / 2, width, height }
}

function launch(source: string, from: Box, to: Box, transition: typeof THERE | typeof BACK) {
  const ghost = new Image()
  ghost.src = source
  ghost.alt = ''
  ghost.ariaHidden = 'true'
  ghost.popover = 'manual'
  Object.assign(ghost.style, {
    position: 'fixed',
    inset: 'auto',
    left: `${to.left}px`,
    top: `${to.top}px`,
    width: `${to.width}px`,
    height: `${to.height}px`,
    maxWidth: 'none',
    margin: '0',
    padding: '0',
    border: '0',
    background: 'none',
    overflow: 'visible',
    objectFit: isPadded(source) ? 'cover' : 'contain',
    pointerEvents: 'none',
    transformOrigin: '0 0',
    willChange: 'transform',
  })
  document.body.append(ghost)
  ghost.showPopover()
  const flight = animate(ghost, { x: [from.left - to.left, 0], y: [from.top - to.top, 0], scale: [from.width / to.width, 1] }, transition)
  return { ghost, flight }
}

const isOnScreen = ({ left, top, width, height }: Box) => width > 1 && top + height > 0 && left + width > 0 && top < innerHeight && left < innerWidth

const loaded = async (frame: Element) => {
  const limit = performance.now() + LOAD_LIMIT_MS
  while (performance.now() < limit) {
    if (frame.querySelector<HTMLImageElement>(PICTURE)?.complete) return
    await new Promise((resolve) => setTimeout(resolve, 60))
  }
}

export function Landing({ home, className, children }: { home?: () => Element | null | undefined; className?: string; children: ReactNode }) {
  const frame = useRef<HTMLSpanElement>(null)
  const origin = useRef<HTMLImageElement | null>(null)
  const outbound = useRef<{ ghost?: HTMLElement; stop: () => void } | null>(null)
  const inbound = useRef<(() => void) | null>(null)
  const isPresent = useIsPresent()
  const reduced = useReducedMotion()

  useLayoutEffect(() => {
    const target = frame.current
    if (!target || !takeoff || reduced || performance.now() - takeoff.at > FRESH_MS) return
    const { image } = takeoff
    const from = pictureBox(image)
    if (target.contains(image) || !isOnScreen(from)) return
    origin.current = image
    target.style.opacity = '0'
    let shown = false
    const show = () => {
      if (shown) return
      shown = true
      target.style.opacity = ''
      image.style.visibility = ''
    }
    const start = requestAnimationFrame(() => {
      const hero = target.querySelector(PICTURE)
      const to = hero ? pictureBox(hero) : pictureBox(target, EMPTY_INSET)
      if (!isOnScreen(to)) return show()
      const { ghost, flight } = launch(image.currentSrc || image.src, from, to, THERE)
      trip.ghost = ghost
      image.style.visibility = 'hidden'
      void flight.then(async () => {
        await loaded(target)
        show()
        await animate(ghost, { opacity: 0 }, { duration: 0.18 })
        ghost.remove()
      })
    })
    const trip: { ghost?: HTMLElement; stop: () => void } = {
      stop: () => {
        cancelAnimationFrame(start)
        show()
        trip.ghost?.remove()
      },
    }
    outbound.current = trip
    return trip.stop
  }, [reduced])

  useEffect(() => {
    if (isPresent) {
      inbound.current?.()
      inbound.current = null
      return
    }
    const image = home ? home()?.querySelector<HTMLImageElement>(PICTURE) : origin.current
    const target = frame.current
    if (!canFly || inbound.current || !image?.isConnected || !target || reduced) return
    const to = pictureBox(image)
    if (!isOnScreen(to)) return
    const hero = target.querySelector<HTMLImageElement>(PICTURE)
    const airborne = outbound.current?.ghost
    const from = airborne?.isConnected ? airborne.getBoundingClientRect() : hero ? pictureBox(hero) : pictureBox(target, EMPTY_INSET)
    outbound.current?.stop()
    const { ghost, flight } = launch(image.currentSrc || image.src, from, to, BACK)
    target.style.visibility = 'hidden'
    image.style.visibility = 'hidden'
    let landed = false
    const land = () => {
      if (landed) return
      landed = true
      image.style.visibility = ''
      ghost.remove()
    }
    inbound.current = () => {
      target.style.visibility = ''
      land()
    }
    void flight.then(land)
  }, [isPresent, reduced, home])

  return (
    <span ref={frame} className={cx('block', className)}>
      {children}
    </span>
  )
}
