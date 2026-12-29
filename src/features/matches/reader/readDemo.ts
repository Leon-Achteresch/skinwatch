import type { MatchReport } from '@/bindings/MatchReport'
import type { AppError } from '@/lib/api'
import { loadWalls } from '../maps'
import type { Answer, Order } from './worker'

export interface ReadDemo {
  report: MatchReport
  replay: string
}

const LARGEST_FILE = 1_500_000_000
const CHUNK = 0x8000

export function encode(bytes: Uint8Array): string {
  let text = ''
  for (let at = 0; at < bytes.length; at += CHUNK) text += String.fromCharCode(...bytes.subarray(at, at + CHUNK))
  return btoa(text)
}

export async function readDemo(file: File, onStep: (step: 'open' | 'read') => void): Promise<ReadDemo> {
  if (file.size > LARGEST_FILE) {
    throw { code: 'demo_memory', message: 'Diese Datei ist zu groß. Eine Demo hat höchstens 1,5 GB.' } satisfies AppError
  }
  const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
  const ask = (order: Order, moved: Transferable[]) =>
    new Promise<Answer>((resolve, reject) => {
      worker.onmessage = ({ data }: MessageEvent<Answer>) => ('error' in data ? reject(data.error) : resolve(data))
      worker.onerror = () => reject({ code: 'demo_worker', message: 'Dein Browser kann die Demo nicht auswerten. Lade Skinwatch neu.' } satisfies AppError)
      worker.postMessage(order, moved)
    })
  try {
    onStep('open')
    const demo = await file.arrayBuffer()
    const opened = await ask({ demo }, [demo])
    onStep('read')
    const walls = 'map' in opened ? await loadWalls(opened.map).catch(() => null) : null
    const read = await ask({ walls }, walls ? [walls] : [])
    if (!('report' in read)) throw { code: 'demo_damaged', message: 'Die Demo ist beschädigt oder unvollständig.' } satisfies AppError
    return { report: read.report, replay: encode(new Uint8Array(read.replay)) }
  } finally {
    worker.terminate()
  }
}
