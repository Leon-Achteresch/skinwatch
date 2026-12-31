import { Vector3 } from 'three'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { type Loop, type Note, type SoundBook, type SoundEvent, Voices } from './voices'

class Param {
  value = 1
  setTargetAtTime() {}
  setValueAtTime(value: number) {
    this.value = value
  }
  setValueCurveAtTime() {}
  exponentialRampToValueAtTime() {}
  cancelScheduledValues() {}
}

class Node {
  gain = new Param()
  frequency = new Param()
  positionX = new Param()
  positionY = new Param()
  positionZ = new Param()
  constructor(_: unknown, { gain, frequency }: { gain?: number; frequency?: number } = {}) {
    this.gain.value = gain ?? 1
    this.frequency.value = frequency ?? 350
  }
  connect(next: Node) {
    return next
  }
}

class Source extends Node {
  static all: Source[] = []
  stopped: number | null = null
  onended = () => undefined
  constructor(context: unknown, readonly options: { buffer: { file: number }; loop: boolean }) {
    super(context)
    Source.all.push(this)
  }
  start() {}
  stop(at = 0) {
    this.stopped = at
  }
}

const EVENTS: Record<string, Partial<SoundEvent>> = {
  step: { files: ['1'], gap: [0.2, 40, 1] },
  bang: { files: ['2'], gap: [1, 0, 0], most: 1, children: ['crack'] },
  crack: { files: ['3'] },
  throw: { files: ['4'], children: ['crack'] },
  'flashbang.ring.long': { files: ['5'], own: true, swell: [[0, 1, 0, 0], [4, 0, 0, 0]] },
}
const FILES = ['1', '2', '3', '4', '5']
const BOOK = { guns: {}, moves: {}, packs: { world: FILES.map((file) => [file, 1]) }, sounds: Object.fromEntries(Object.entries(EVENTS).map(([name, event]) => [name, { volume: 1, pitch: 1, ...event }])) } as unknown as SoundBook

beforeEach(() => {
  Source.all = []
  for (const name of ['GainNode', 'BiquadFilterNode', 'PannerNode']) vi.stubGlobal(name, Node)
  vi.stubGlobal('AudioBufferSourceNode', Source)
  vi.stubGlobal('fetch', async () => new Response(Uint8Array.from(FILES, Number)))
})
afterEach(() => void vi.unstubAllGlobals())

async function stand() {
  const context = { currentTime: 0, decodeAudioData: async (bytes: ArrayBuffer) => ({ file: new Uint8Array(bytes)[0], duration: 1 }) }
  const out = new Node(null)
  const voices = new Voices(context as unknown as AudioContext, out as unknown as AudioNode, out as unknown as AudioNode, BOOK, false)
  expect(await voices.ready).toBe(true)
  const play = async (notes: Note[], { loops = [] as Loop[], own = 0 as number | null, speed = 1, after = 0 } = {}) => {
    const before = Source.all.length
    context.currentTime += after
    voices.play({ notes, loops, items: new Set() }, { ear: new Vector3(), own, rays: null, speed })
    await new Promise((done) => setTimeout(done))
    return Source.all.slice(before).map(({ options }) => options.buffer.file)
  }
  return play
}
const at = new Vector3(100, 0, 0)

it('keeps playing steps when the picture slows down', async () => {
  const play = await stand()
  const step = [{ sound: 'step', player: 1, at }]
  expect(await play(step, { after: 10, speed: 2 })).toEqual([1])
  expect(await play(step, { after: 0.05, speed: 2 })).toEqual([])
  expect(await play(step, { after: 0.3, speed: 1 })).toEqual([1])
  expect(await play(step, { after: 0.3, speed: 0.3 })).toEqual([])
  expect(await play(step, { after: 0.5, speed: 0.3 })).toEqual([1])
})

it('lets two grenades burst side by side', async () => {
  const play = await stand()
  expect(await play([{ sound: 'bang', player: -1, at }, { sound: 'bang', player: -2, at }])).toEqual([2, 2, 3, 3])
  expect(Source.all.every(({ stopped }) => stopped === null)).toBe(true)
})

it('starts what belongs to a loop only once', async () => {
  const play = await stand()
  const loops = [{ key: 'a', sound: 'throw', player: -1, at }]
  void play([], { loops })
  expect(await play([], { loops })).toEqual([4, 3])
  expect(await play([], { loops })).toEqual([])
  await play([])
  expect(Source.all[0]!.stopped).not.toBeNull()
})

it('ends the ringing of a flash with the look at another player', async () => {
  const play = await stand()
  expect(await play([{ sound: 'flashbang.ring.long', player: 0, at: null }])).toEqual([5])
  expect(Source.all[0]!.stopped).toBe(4)
  await play([], { own: 1, after: 1 })
  expect(Source.all[0]!.stopped).toBeLessThan(1.1)
})
