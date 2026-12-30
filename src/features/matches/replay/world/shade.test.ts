import { PerspectiveCamera, Vector3, WebGLRenderTarget } from 'three'
import { SunLight } from 'three/addons/lights/SunLight.js'
import { expect, test } from 'vitest'
import { Shade } from './shade'

const SIZE = 1_000
const setup = () => {
  const light = new SunLight('white', 1)
  const shade = (light.shadow = new Shade())
  light.position.set(0.4, 0.3, 0.8)
  light.updateMatrixWorld()
  shade.mapSize.set(SIZE, SIZE)
  shade.camera.far = 1_700
  const map = (shade.map = new WebGLRenderTarget(SIZE * 2, SIZE))
  const camera = new PerspectiveCamera(74, 1.6, 1, 12_000)
  camera.up.set(0, 0, 1)
  const frame = (degrees: number, x = 0) => {
    const turn = (degrees * Math.PI) / 180
    camera.position.set(x, 0, 60)
    camera.lookAt(x + Math.cos(turn), Math.sin(turn), 60)
    camera.updateMatrixWorld()
    shade.updateMatrices(light, camera)
    const drawn = [0, 1].filter((part) => shade.getFrustum(part).intersectsSphere({ center: shade.getCamera(part).position.clone().addScaledVector(light.position.clone().normalize(), -1_800), radius: 1 } as never))
    return { drawn, area: map.scissorTest ? [map.scissor.x, map.scissor.z] : null }
  }
  const placeOf = (spot: Vector3, part: number) => spot.clone().applyMatrix4(shade.getMatrix(part))
  return { shade, camera, frame, placeOf }
}

test('the first picture draws both parts, then they take turns, each in its own half', () => {
  const { frame } = setup()
  expect(frame(0)).toEqual({ drawn: [0, 1], area: null })
  const [one, two, three] = [frame(0.5), frame(1), frame(1.5)]
  expect([one.drawn, two.drawn, three.drawn]).toEqual([[0], [1], [0]])
  expect([one.area, two.area]).toEqual([[0, SIZE], [SIZE, SIZE]])
})

test('the part that waits keeps looking where it was drawn', () => {
  const { frame, placeOf } = setup()
  frame(0)
  const spot = new Vector3(900, 120, 0)
  const before = placeOf(spot, 1)
  expect(frame(2, 6).drawn).toEqual([0])
  expect(placeOf(spot, 1).distanceTo(before)).toBe(0)
  expect(frame(4, 12).drawn).toEqual([1])
  expect(placeOf(spot, 1).distanceTo(before)).toBeGreaterThan(0)
})

test('everything in view has a place in its part of the map, also while that part waits', () => {
  const { frame, camera, placeOf } = setup()
  frame(0)
  for (let step = 1; step < 60; step++) {
    frame(step * 2.5, step * 5)
    for (const [part, far] of [[0, 300], [1, 1_650]] as const) for (const x of [-1, 1]) for (const y of [-1, 1]) {
      const corner = new Vector3(x, y, 0.5).unproject(camera).sub(camera.position)
      const ahead = camera.getWorldDirection(new Vector3())
      const place = placeOf(camera.position.clone().addScaledVector(corner, far / corner.dot(ahead)), part)
      expect(place.x).toBeGreaterThanOrEqual(part / 2)
      expect(place.x).toBeLessThanOrEqual((part + 1) / 2)
      expect(place.y).toBeGreaterThanOrEqual(0)
      expect(place.y).toBeLessThanOrEqual(1)
      expect(place.z).toBeLessThanOrEqual(1)
    }
  }
})

test('a quick turn or a jump to another moment draws both parts at once', () => {
  const { shade, frame } = setup()
  frame(0)
  expect(frame(40)).toEqual({ drawn: [0, 1], area: null })
  expect(frame(41).drawn).toHaveLength(1)
  shade.renew()
  expect(frame(41)).toEqual({ drawn: [0, 1], area: null })
})
