import type { Strip } from 'viewer/lib/viewer/textures'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { Pictures } from './pictures'
import { floatsOf, rowsOf } from './strips'

class Helper {
  static all: Helper[] = []
  onmessage: ((event: { data: unknown }) => void) | null = null
  readonly asked: { id: number; url: string; largest: number }[] = []

  constructor() {
    Helper.all.push(this)
  }

  postMessage(order: { id: number; url: string; largest: number }) {
    this.asked.push(order)
  }

  terminate() {}
}

let frames: (() => void)[] = []
let fetched: string[] = []
const frame = () => {
  for (const run of frames.splice(0)) run()
}
const strip = (size: number) => ({ width: size, height: size }) as Strip
const settled = () => new Promise((done) => setTimeout(done))

beforeEach(() => {
  Helper.all = []
  frames = []
  fetched = []
  vi.stubGlobal('Worker', Helper)
  vi.stubGlobal('fetch', async (url: string) => {
    fetched.push(url)
    return { ok: url !== 'fehlt', status: 404, blob: async () => new Blob([url]) }
  })
  vi.stubGlobal('requestAnimationFrame', (run: () => void) => frames.push(run))
})
afterEach(() => vi.unstubAllGlobals())

test('kleine Bilder überholen große, die noch warten', async () => {
  const pictures = new Pictures()
  const large = Array.from({ length: 13 }, (_, index) => pictures.load(`gross-${index}`, 2048))
  const small = pictures.load('klein', 512)
  const asked = () => Helper.all.flatMap((helper) => helper.asked)
  await settled()
  expect(asked()).toHaveLength(12)
  const [first] = Helper.all
  first!.onmessage!({ data: { id: first!.asked[0]!.id, strips: [strip(1)] } })
  await expect(large[0]).resolves.toHaveLength(1)
  await settled()
  expect(asked().at(-1)).toMatchObject({ url: 'gross-11' })
  expect(first!.asked.at(-1)).toMatchObject({ url: 'klein' })
  first!.onmessage!({ data: { id: first!.asked.at(-1)!.id, error: 'kaputt' } })
  await expect(small).rejects.toThrow('kaputt')
})

test('dieselbe Datei kommt gleichzeitig nur einmal aus dem Netz, eine fehlende macht Platz für die nächste', async () => {
  const pictures = new Pictures()
  const missing = Array.from({ length: 12 }, () => pictures.load('fehlt', 512))
  const same = [pictures.load('rost', 512), pictures.load('rost', 1024)]
  for (const load of missing) await expect(load).rejects.toThrow('HTTP 404')
  await settled()
  expect(fetched).toEqual(['fehlt', 'rost'])
  for (const helper of Helper.all) for (const { id } of helper.asked) helper.onmessage!({ data: { id, strips: [strip(1)] } })
  await expect(Promise.all(same)).resolves.toHaveLength(2)
  void pictures.load('rost', 512)
  await settled()
  expect(fetched).toEqual(['fehlt', 'rost', 'rost'])
})

test('je Bild bekommt die Grafikkarte nur kurz Nachschub, danach geht es im nächsten Bild weiter', async () => {
  const clock = vi.spyOn(performance, 'now').mockReturnValue(0)
  const pictures = new Pictures()
  pictures.isHurried = false
  let done = 0
  const fill = async () => {
    for (let index = 0; index < 5; index++) {
      await pictures.turn(strip(128))
      clock.mockReturnValue(performance.now() + 1)
      done++
    }
  }
  const filled = fill()
  const seen: number[] = []
  while (done < 5) {
    frame()
    await settled()
    seen.push(done)
  }
  await filled
  expect(seen).toEqual([2, 4, 5])
  expect(frames).toHaveLength(0)
  clock.mockRestore()
})

test('Streifen sind immer ähnlich groß, egal wie breit das Bild ist', () => {
  expect([256, 512, 1024, 2048, 4096].map((width) => width * rowsOf(width))).toEqual(Array(5).fill(2048 * 128))
  expect(rowsOf(2 ** 20)).toBe(1)
})

test('je Bild wandert nur eine begrenzte Menge auf die Grafikkarte, Kleines zuerst', async () => {
  const pictures = new Pictures()
  pictures.isHurried = false
  const done: string[] = []
  for (const [name, size] of [['a', 1024], ['b', 1024], ['c', 256]] as const) void pictures.turn(strip(size)).then(() => done.push(name))
  await settled()
  expect(done).toEqual([])
  frame()
  await settled()
  expect(done).toEqual(['c', 'a'])
  frame()
  await settled()
  expect(done).toEqual(['c', 'a', 'b'])
  expect(frames).toHaveLength(0)
})

test('hinter dem Ladebild wandert mehr auf einmal auf die Grafikkarte', async () => {
  const pictures = new Pictures()
  const done: string[] = []
  for (const name of ['a', 'b', 'c']) void pictures.turn(strip(1024)).then(() => done.push(name))
  frame()
  await settled()
  expect(done).toEqual(['a', 'b', 'c'])
})

test('beim Schließen bleibt nichts hängen', async () => {
  const pictures = new Pictures()
  const loads = Array.from({ length: 14 }, (_, index) => pictures.load(`${index}`, 512))
  const turn = pictures.turn(strip(2048))
  pictures.close()
  for (const load of loads) await expect(load).rejects.toThrow('closed')
  await expect(turn).resolves.toBeUndefined()
})

test('Positionskarten werden gedreht, ausgedünnt und in Streifen geteilt', () => {
  const wide = 512
  const rows = rowsOf(wide * 4)
  const high = rows + 2
  const data = new Float32Array(wide * high * 4).map((_, at) => Math.floor(at / 4))
  const full = floatsOf(data, wide, high, 4096)
  expect(full.map(({ width, height }) => [width, height])).toEqual([[wide, rows], [wide, 2]])
  expect((full[0]!.data as Float32Array)[0]).toBe((high - 1) * wide)
  expect((full[1]!.data as Float32Array).at(-1)).toBe(wide - 1)
  const [half] = floatsOf(data, wide, high, wide / 2)
  expect([half!.width, half!.height]).toEqual([wide / 2, high / 2])
  expect([...(half!.data as Float32Array).subarray(0, 8)]).toEqual([...Array(4).fill((high - 1) * wide), ...Array(4).fill((high - 1) * wide + 2)])
})
