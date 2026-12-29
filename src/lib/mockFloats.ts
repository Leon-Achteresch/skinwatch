import { arrange } from '@/features/floats/model'
import type { FloatPiece } from '@/bindings/FloatPiece'
import type { ShownSticker } from '@/bindings/ShownSticker'
import type { Commands } from './api'
import { mockImage } from './mockImages'
import { wearNamed } from './skins'

const HOUR = 3_600_000
const PIECES = 24
const NAMES = ['Sticker | Crown (Foil)', 'Sticker | Cloud9 | Copenhagen 2024', 'Sticker | Rainbow Route (Holo)', 'Sticker | Hydro Stream']

export const MOCK_CHARM = 'Charm | Die-cast AK'

export const mockStickers = (count: number): ShownSticker[] =>
  NAMES.slice(0, count).map((name, slot) => ({
    name,
    scraped: slot === 1,
    imageUrl: mockImage(name),
    spot: { slot, x: 0, y: 0, rotation: 0, wear: slot === 1 ? 0.6 : 0 },
  }))

type FloatCommands = 'float_offers' | 'float_sales'

export function mockFloats({ priceOf, imageOf }: { priceOf: (name: string) => number; imageOf: (name: string) => string | null }): {
  [K in FloatCommands]: (args: Commands[K]['args']) => Commands[K]['result']
} {
  const pieces = (name: string, place: string): FloatPiece[] => {
    const { from, to } = wearNamed(name.match(/\(([^()]+)\)$/)?.[1] ?? null) ?? { from: 0, to: 1 }
    const usualCents = priceOf(name)
    return Array.from({ length: PIECES }, (_, index) => {
      const share = ((index * 37) % PIECES) / PIECES
      return {
        id: `${place}-${index}`,
        name,
        url: `https://csfloat.com/item/${index}`,
        priceCents: Math.round(usualCents * (0.9 + 0.35 * (1 - share) + (index % 3) * 0.03)),
        usualCents: index % 6 === 5 ? null : Math.round(usualCents * (1 + 0.3 * (1 - share))),
        at: Date.now() - index * 7 * HOUR,
        auction: place === 'offers' && index === 4,
        floatValue: from + (to - from) * (0.004 + share * 0.98),
        paintSeed: (index * 87 + 13) % 1000,
        lowRank: share === 0 ? 42 : null,
        highRank: null,
        fadePercent: name.includes('Fade') ? 80 + share * 20 : null,
        fadeRank: null,
        blueFrontPercent: name.includes('Case Hardened') ? share * 70 : null,
        blueBackPercent: null,
        imageUrl: imageOf(name),
        photoUrl: index % 2 ? null : imageOf(name),
        stickers: mockStickers(index % 5),
        charm: index % 7 === 1 ? MOCK_CHARM : null,
        charmImageUrl: index % 7 === 1 ? mockImage(MOCK_CHARM) : null,
        nameTag: index % 8 === 2 ? 'Rush B' : null,
      }
    })
  }
  return {
    float_offers: ({ query: { name, ...filter } }) => ({ pieces: arrange(pieces(name, 'offers'), filter), loadedAt: Date.now() }),
    float_sales: ({ name }) => ({ pieces: pieces(name, 'sold'), loadedAt: Date.now() - HOUR }),
  }
}
