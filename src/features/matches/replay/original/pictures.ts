import type { Pictures as Source, Strip } from 'viewer/lib/viewer/textures'

const HELPERS = 3
const AT_ONCE = 4
const HURRIED = { pixels: 2048 * 4096, time: 60 }
const GENTLE = { pixels: 2048 * 256, time: 2 }

interface Order {
  id: number
  url: string
  largest: number
  resolve: (strips: Strip[]) => void
  reject: (error: Error) => void
}

interface Turn {
  width: number
  size: number
  go: () => void
}

function smallest<T>(list: T[], sizeOf: (each: T) => number): T {
  const found = list.reduce((one, two) => (sizeOf(two) < sizeOf(one) ? two : one))
  list.splice(list.indexOf(found), 1)
  return found
}

export class Pictures implements Source {
  private readonly helpers = Array.from({ length: HELPERS }, () => {
    const orders = new Map<number, Order>()
    const worker = new Worker(new URL('./pictures.worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = ({ data: { id, strips, error } }: MessageEvent<{ id: number; strips?: Strip[]; error?: string }>) => {
      const order = orders.get(id)
      orders.delete(id)
      if (strips) order?.resolve(strips)
      else order?.reject(new Error(error))
      this.hand()
    }
    return { worker, orders }
  })
  private readonly files = new Map<string, Promise<Blob>>()
  private readonly waiting: Order[] = []
  private readonly turns: Turn[] = []
  private count = 0
  private isPouring = false
  isHurried = true

  load(url: string, largest: number): Promise<Strip[]> {
    return new Promise((resolve, reject) => {
      this.waiting.push({ id: this.count++, url, largest, resolve, reject })
      this.hand()
    })
  }

  private hand() {
    while (this.waiting.length) {
      const { worker, orders } = (this.isHurried ? this.helpers : this.helpers.slice(0, 1)).reduce((one, two) => (two.orders.size < one.orders.size ? two : one))
      if (orders.size >= AT_ONCE) return
      const order = smallest(this.waiting, ({ largest }) => largest)
      const { id, url, largest, reject } = order
      orders.set(id, order)
      this.file(url).then(
        (file) => worker.postMessage({ id, file, url, largest }),
        (error) => {
          orders.delete(id)
          reject(error)
          this.hand()
        },
      )
    }
  }

  private file(url: string): Promise<Blob> {
    let file = this.files.get(url)
    if (!file) {
      file = fetch(url).then((answer) => (answer.ok ? answer.blob() : Promise.reject(new Error(`HTTP ${answer.status}`))))
      const drop = () => this.files.delete(url)
      file.then(drop, drop)
      this.files.set(url, file)
    }
    return file
  }

  readonly turn = ({ width, height, data }: Strip): Promise<void> =>
    new Promise((go) => {
      this.turns.push({ width, size: width * height * (data instanceof Float32Array ? 4 : 1), go })
      if (!this.isPouring) requestAnimationFrame(this.pour)
      this.isPouring = true
    })

  private readonly pour = async () => {
    const { pixels, time } = this.isHurried ? HURRIED : GENTLE
    const end = performance.now() + time
    for (let left = pixels; this.turns.length && left > 0 && performance.now() < end;) {
      const { size, go } = smallest(this.turns, ({ width }) => width)
      left -= size
      go()
      await null
    }
    this.isPouring = this.turns.length > 0
    if (this.isPouring) requestAnimationFrame(this.pour)
  }

  close() {
    for (const { worker } of this.helpers) worker.terminate()
    for (const { reject } of [...this.waiting.splice(0), ...this.helpers.flatMap(({ orders }) => [...orders.values()])]) reject(new Error('closed'))
    for (const { go } of this.turns.splice(0)) go()
  }
}
