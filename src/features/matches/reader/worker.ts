import type { MatchReport } from '@/bindings/MatchReport'
import moduleUrl from './skinwatch_demo.wasm?url'

export type Order = { demo: ArrayBuffer } | { walls: ArrayBuffer | null }
export type Answer = { map: string } | { report: MatchReport; replay: ArrayBuffer } | { error: { code: string; message: string } }

interface Exports {
  memory: WebAssembly.Memory
  _initialize?: () => void
  demo_input: (length: number) => number
  demo_walls: (length: number) => number
  demo_open: () => number
  demo_read: () => number
  demo_text: () => number
  demo_text_length: () => number
  demo_replay: () => number
  demo_replay_length: () => number
}

const NANOS = 1_000_000n
const TOO_LARGE = { code: 'demo_memory', message: 'Diese Demo ist zu groß für dieses Gerät. Öffne sie am Computer.' }
const DAMAGED = { code: 'demo_damaged', message: 'Die Demo ist beschädigt oder unvollständig. Lade sie noch einmal herunter.' }

const answer = (value: Answer, moved: Transferable[] = []) => postMessage(value, { transfer: moved })

async function start(): Promise<Exports> {
  let memory: WebAssembly.Memory
  const view = () => new DataView(memory.buffer)
  const zeros = (count: number, size: number) => {
    view().setUint32(count, 0, true)
    view().setUint32(size, 0, true)
    return 0
  }
  const system = {
    args_get: () => 0,
    args_sizes_get: zeros,
    environ_get: () => 0,
    environ_sizes_get: zeros,
    sched_yield: () => 0,
    proc_exit: () => {
      throw new Error('stopped')
    },
    random_get: (at: number, length: number) => {
      crypto.getRandomValues(new Uint8Array(memory.buffer, at, length))
      return 0
    },
    clock_time_get: (_clock: number, _precision: bigint, at: number) => {
      view().setBigUint64(at, BigInt(Math.round(performance.now())) * NANOS, true)
      return 0
    },
    fd_write: (_file: number, parts: number, count: number, written: number) => {
      let sum = 0
      for (let part = 0; part < count; part++) sum += view().getUint32(parts + part * 8 + 4, true)
      view().setUint32(written, sum, true)
      return 0
    },
  }
  const bytes = await (await fetch(moduleUrl)).arrayBuffer()
  const { instance } = await WebAssembly.instantiate(bytes, { wasi_snapshot_preview1: system })
  const tools = instance.exports as unknown as Exports
  memory = tools.memory
  tools._initialize?.()
  return tools
}

let tools: Exports | undefined

const fill = (at: number, bytes: ArrayBuffer) => new Uint8Array(tools!.memory.buffer, at, bytes.byteLength).set(new Uint8Array(bytes))
const text = () => new TextDecoder().decode(new Uint8Array(tools!.memory.buffer, tools!.demo_text(), tools!.demo_text_length()))

async function work(order: Order) {
  if ('demo' in order) {
    tools = await start()
    fill(tools.demo_input(order.demo.byteLength), order.demo)
    return answer(tools.demo_open() ? { map: text() } : { error: JSON.parse(text()) })
  }
  if (!tools) return
  if (order.walls) fill(tools.demo_walls(order.walls.byteLength), order.walls)
  if (!tools.demo_read()) return answer({ error: JSON.parse(text()) })
  const replay = new Uint8Array(tools.memory.buffer, tools.demo_replay(), tools.demo_replay_length()).slice().buffer
  answer({ report: JSON.parse(text()), replay }, [replay])
}

addEventListener('message', ({ data }: MessageEvent<Order>) => {
  work(data).catch((error: unknown) => answer({ error: error instanceof RangeError ? TOO_LARGE : DAMAGED }))
})
