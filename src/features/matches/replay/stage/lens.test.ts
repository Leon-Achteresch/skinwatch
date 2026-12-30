import { PerspectiveCamera } from 'three'
import { expect, it } from 'vitest'
import { eased, held, Lens, MOST, moved, spotAt, WHOLE, windowOf, zoomedAt } from './lens'

const near = (got: readonly number[], wanted: readonly number[]) => got.forEach((value, index) => expect(value).toBeCloseTo(wanted[index]!, 6))

it('keeps the point under the pointer where it is', () => {
  const first = zoomedAt(WHOLE, 3, 0.4, -0.6)
  near(spotAt(first, 0.4, -0.6), [0.4, -0.6])
  const second = zoomedAt(first, 1.7, -0.2, 0.3)
  near(spotAt(second, -0.2, 0.3), spotAt(first, -0.2, 0.3))
})

it('zooms onto the crosshair without a pointer and shows it in the middle', () => {
  const view = zoomedAt(WHOLE, 4)
  expect(view).toEqual({ zoom: 4, x: 0, y: 0 })
  near(spotAt(view, 0, 0), [0, 0])
  const aside = zoomedAt(WHOLE, 2, 1, 1)
  near(spotAt(aside, -aside.x * aside.zoom, -aside.y * aside.zoom), [0, 0])
})

it('stays between once and eight times and inside the picture', () => {
  expect(zoomedAt(WHOLE, 100, 1, 1)).toEqual({ zoom: MOST, x: 1 - 1 / MOST, y: 1 - 1 / MOST })
  const back = zoomedAt(zoomedAt(WHOLE, 4, 1, -1), 0.01, -1, 1)
  near([back.zoom, back.x, back.y], [1, 0, 0])
  expect(held({ zoom: 2, x: 3, y: -3 })).toEqual({ zoom: 2, x: 0.5, y: -0.5 })
})

it('drags the cut-out with the pointer and tells what is left at the edge', () => {
  const { view, over } = moved({ zoom: 2, x: 0, y: 0 }, 0.4, -0.2)
  near([view.x, view.y, ...over], [-0.2, 0.1, 0, 0])
  const edge = moved({ zoom: 2, x: -0.4, y: 0 }, 0.6, 0)
  near([edge.view.x, edge.over[0]], [-0.5, -0.2])
  near(moved(WHOLE, 0.3, 0.1).over, [-0.3, -0.1])
})

it('glides to the wanted zoom with the same point under the pointer all the way', () => {
  const to = zoomedAt(WHOLE, 6, 0.5, 0.25)
  for (const share of [0.2, 0.5, 0.9]) near(spotAt(eased(WHOLE, to, share), 0.5, 0.25), [0.5, 0.25])
  expect(eased(WHOLE, to, 1)).toBe(to)
  expect(eased({ zoom: 6.001, x: to.x, y: to.y }, to, 0.1)).toBe(to)
})

it('cuts the window of the camera from the top left', () => {
  near(windowOf({ zoom: 2, x: 0.5, y: 0.5 }, 1.6), [1.6, 1, 0.8, 0, 0.8, 0.5])
  const camera = new PerspectiveCamera(74, 1.6)
  const lens = new Lens(document.createElement('canvas'), () => undefined, true)
  lens.zoom(2, 1, 1)
  lens.step(0.016, false)
  lens.frame(camera)
  expect(camera.view).toMatchObject({ enabled: true, offsetX: 0.8, offsetY: 0, width: 0.8, height: 0.5 })
  expect(camera.aspect).toBe(1.6)
  lens.home()
  lens.step(0.016, false)
  lens.frame(camera)
  expect(camera.view?.enabled).toBe(false)
})

it('turns the head only while it may and comes back on its own', () => {
  const canvas = document.createElement('canvas')
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 100 }) as DOMRect
  canvas.setPointerCapture = () => undefined
  const lens = new Lens(canvas, () => undefined, false)
  const drag = (type: string, clientX: number, clientY: number) => canvas.dispatchEvent(Object.assign(new Event(type), { pointerId: 1, clientX, clientY }))
  drag('pointerdown', 100, 50)
  drag('pointermove', 150, 50)
  expect(lens.turn.yaw).toBe(0)
  Object.assign(lens, { isOn: true, canTurn: true })
  drag('pointerdown', 100, 50)
  drag('pointermove', 150, 25)
  expect(lens.turn.yaw).toBeCloseTo((0.5 * 180) / Math.PI)
  expect(lens.turn.pitch).toBeCloseTo((0.5 * 180) / Math.PI)
  drag('pointerup', 150, 25)
  lens.step(0.016, false)
  expect(lens.turn.yaw).toBeCloseTo((0.5 * 180) / Math.PI)
  for (let frame = 0; frame < 120; frame++) lens.step(0.016, true)
  expect(lens.turn).toEqual({ yaw: 0, pitch: 0 })
  expect(lens.isMoving).toBe(false)
})
