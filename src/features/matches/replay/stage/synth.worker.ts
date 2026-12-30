import { type Order, waveOf } from './synth'

self.onmessage = ({ data: { orders, rate } }: MessageEvent<{ orders: Order[]; rate: number }>) => {
  for (const order of orders) {
    const wave = waveOf(order, rate)
    self.postMessage({ order, wave }, { transfer: [wave.buffer] })
  }
}
