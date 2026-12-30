import { BoxGeometry, InstancedMesh, Matrix4, MeshBasicMaterial, type PointLight, Texture, Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { nothingBehind } from '../stage/puffs'
import { newAround } from '../world/shading'
import { Blaze, type Volley } from './blaze'
import { burn, type FireBook, gripOf, type Shot, shotsOf, type Spark } from './fire'

const flash = { most: 10, start: [{ do: 'set', what: 'life', to: 0.5 }], draw: [{ draw: 'sprite', sheet: 'soot', power: 1 }] } as const
const book = {
  guns: {
    rifle: {
      hands: { shoot1: [{ effect: 'all', hold: 'muzzle', lasts: 0.5 }, { effect: 'shell', hold: 'shell_eject', lasts: 3 }] },
      body: { shoot: [{ effect: 'loud', hold: 'muzzle', lasts: 1, tag: 'unsilenced' }, { effect: 'hush', hold: 'muzzle2', lasts: 1, tag: 'silenced' }] },
      holds: { muzzle: { bone: 'tip', at: [10, 0, 0], turn: [0, 0, 0, 1] }, shell_eject: { bone: 'port', at: [0, 0, 0], turn: [0, 0, 0, 1] } },
    },
    pair: { hands: { shoot_left1: [{ effect: 'left', hold: 'muzzle', lasts: 1 }], shoot_right1: [{ effect: 'right', hold: 'muzzle', lasts: 1 }] }, body: {}, holds: {} },
  },
  systems: {
    all: { kids: ['smoke', 'one', 'two', 'three', 'four'], pick: [[1, 1], [2, 1]] },
    smoke: { ...flash, count: 1, radius: 1, start: [...flash.start, { do: 'push', from: [10, 0, 0], to: [10, 0, 0] }], run: [{ do: 'move', drag: 0, fall: [0, 0, -100] }] },
    one: { ...flash, group: 1, count: 1, radius: 11, run: [{ do: 'lock' }] },
    two: { ...flash, group: 1, count: 1, radius: 12, run: [{ do: 'lock' }] },
    three: { ...flash, group: 2, count: 1, radius: 21 },
    four: { ...flash, group: 2, count: 1, radius: 22 },
    lamp: { most: 1, count: 1, radius: 100, start: [{ do: 'set', what: 'life', to: 1 }], draw: [{ draw: 'light', color: [255, 0, 0], power: 1, reach: 0.5 }] },
    shell: { most: 1, count: 1, radius: 2, start: [{ do: 'set', what: 'life', to: 3 }, { do: 'push', from: [0, -50, 60], to: [0, -50, 60] }], run: [{ do: 'move', drag: 0.05, fall: [0, 0, -600] }], draw: [{ draw: 'model', model: 'brass' }] },
  },
  sheets: { soot: { file: 'soot.png', rows: [[[0, 0, 1, 1]]] } },
  casings: {},
} as unknown as FireBook

const still = new Matrix4()
function seen(shot: Partial<Shot>, since: number, seed: number, now = still, then = still) {
  const [sparks, lamps]: [Spark[], number[][]] = [[], []]
  burn(book, { effect: 'all', hold: 'muzzle', lasts: 1, ...shot }, since, seed, now, then, { spark: (spark) => sparks.push(spark), lamp: (at, color, power, reach) => lamps.push([...at.toArray(), ...color, power, reach]), casing: () => {} })
  return { sparks, lamps }
}

describe('burn', () => {
  it('shows the same picture for the same shot and moment', () => {
    expect(seen({}, 0.1, 7).sparks).toEqual(seen({}, 0.1, 7).sparks)
  })

  it('plays one variant of every group and all the rest', () => {
    const picks = Array.from({ length: 30 }, (_, seed) => seen({}, 0.1, seed).sparks.map(({ head }) => head))
    for (const [smoke, first, second, ...more] of picks) {
      expect([smoke, more.length]).toEqual([1, 0])
      expect([11, 12]).toContain(first)
      expect([21, 22]).toContain(second)
    }
    expect(new Set(picks.map((all) => all.join())).size).toBeGreaterThan(2)
  })

  it('leaves smoke where the shot was and keeps locked fire at the muzzle', () => {
    const { sparks: [smoke, fire] } = seen({}, 0.2, 7, new Matrix4().makeTranslation(500, 0, 0), still)
    expect(smoke!.at.toArray()).toEqual([2, 0, expect.closeTo(-2, 5)])
    expect(fire!.at.toArray()).toEqual([500, 0, 0])
  })

  it('waits for its moment and ends with its life', () => {
    expect(seen({ wait: 0.2 }, 0.1, 7).sparks).toHaveLength(0)
    expect(seen({ wait: 0.2 }, 0.3, 7).sparks).toHaveLength(3)
    expect(seen({}, 0.6, 7).sparks).toHaveLength(0)
  })

  it('lights the gun with the color of the flash', () => {
    const [[x, , , red, green, blue, power, reach]] = seen({ effect: 'lamp' }, 0.1, 7).lamps as [number[]]
    expect([x, red, green, blue, reach]).toEqual([0, 1, 0, 0, 50])
    expect(power).toBeGreaterThan(100)
  })
})

describe('shotsOf', () => {
  it('picks the pistol that fires and the right end of the barrel', () => {
    const effects = (...ask: [string, 'hands' | 'body', boolean, boolean]) => shotsOf(book, ...ask).map(({ effect }) => effect)
    expect([effects('pair', 'hands', true, false), effects('pair', 'hands', false, false)]).toEqual([['left'], ['right']])
    expect([effects('rifle', 'body', false, true), effects('rifle', 'body', false, false)]).toEqual([['hush'], ['loud']])
    expect(effects('nothing', 'hands', false, false)).toEqual([])
  })
})

describe('gripOf', () => {
  it('places the attachment on its bone and knows when the bone is missing', () => {
    const world = new Float32Array([0, 0, 0, 0, 0, 0, 1, 5, 6, 7, 0, 0, 0, 1])
    const { muzzle, shell_eject } = book.guns.rifle!.holds
    expect(new Vector3().setFromMatrixPosition(gripOf(['root', 'tip'], world, muzzle!)!).toArray()).toEqual([15, 6, 7])
    expect(gripOf(['root', 'tip'], world, shell_eject!)).toBeNull()
  })
})

describe('Blaze', () => {
  const blaze = new Blaze(nothingBehind(), (material) => material)
  const hearth = { book, names: ['soot'], sheets: [new Texture()], casings: new Map([['brass', { geometry: new BoxGeometry(2, 0.4, 0.4), material: new MeshBasicMaterial() }]]), ground: null, powder: null }
  const volley: Volley = { key: 'a', item: 'rifle', view: 'hands', isLeft: false, isSilenced: false, since: 0, seed: 5, floor: 0, clear: 1 }
  const grip = () => new Matrix4().makeTranslation(0, 0, 50)
  const shells = () => {
    const mesh = blaze.world.children[0] as InstancedMesh
    return Array.from({ length: mesh.count }, (_, index) => {
      const matrix = new Matrix4()
      mesh.getMatrixAt(index, matrix)
      return new Vector3().setFromMatrixPosition(matrix)
    })
  }
  const at = (since: number, isHeld = true) => {
    blaze.begin(hearth, newAround())
    blaze.fire({ ...volley, since }, isHeld ? grip : null, () => new Matrix4())
    blaze.end()
    return shells()
  }

  it('knows which guns have an original fire', () => {
    blaze.begin(hearth, newAround())
    expect([blaze.has('rifle'), blaze.has('knife'), blaze.has(null)]).toEqual([true, false, false])
  })

  it('throws the shell to the side, lets it bounce and leaves it on the ground', () => {
    const path = [0.05, 0.2, 0.5, 0.8, 1.5].map((since) => at(since)[0]!)
    expect(path.map(({ y }) => y)).toEqual([...path.map(({ y }) => y)].sort((one, two) => two - one))
    expect(path[0]!.z).toBeGreaterThan(50)
    for (const { z } of path) expect(z).toBeGreaterThan(0)
    expect(path.at(-1)!.z).toBeLessThan(1)
  })

  it('keeps the shell in the air after the player changed the weapon', () => {
    const [shell] = at(0.2)
    expect(at(0.2, false)[0]).toEqual(shell)
    expect((blaze.close.children[0] as PointLight).intensity).toBe(0)
  })
})
