import { parseKv3 } from './kv3.mjs'

const short = (value) => +value.toFixed(4)

export function stickerSpots(keyValueText) {
  const spots = {}
  for (const { Index, Mesh, Offset, Scale, Rotation = 0 } of (keyValueText && parseKv3(keyValueText).StickerMarkup) || []) {
    ;(spots[Mesh] ??= [])[Index] = { at: Offset.map(short), size: short(1 / Scale), turn: short(Rotation) }
  }
  return spots
}
