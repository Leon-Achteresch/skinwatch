import type { Strip } from 'viewer/lib/viewer/textures'

export const STRIP = 512
const PARTS = 4

export function floatsOf(data: Float32Array, wide: number, high: number, largest: number): Strip[] {
  const step = Math.max(1, Math.ceil(Math.max(wide, high) / largest))
  const [width, height] = [Math.floor(wide / step), Math.floor(high / step)]
  return Array.from({ length: Math.ceil(height / STRIP) }, (_, strip) => {
    const tall = Math.min(STRIP, height - strip * STRIP)
    const floats = new Float32Array(width * tall * PARTS)
    for (let y = 0; y < tall; y++) {
      const row = (high - 1 - (strip * STRIP + y) * step) * wide * PARTS
      if (step === 1) floats.set(data.subarray(row, row + wide * PARTS), y * width * PARTS)
      else for (let x = 0; x < width; x++) for (let part = 0; part < PARTS; part++) floats[(y * width + x) * PARTS + part] = data[row + x * step * PARTS + part]!
    }
    return { width, height: tall, data: floats }
  })
}
