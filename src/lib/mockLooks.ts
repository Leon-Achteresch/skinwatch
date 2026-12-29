import type { CatalogItem } from '@/bindings/CatalogItem'
import type { Look } from '@/bindings/Look'
import type { LookPick } from '@/bindings/LookPick'
import type { PriceRange } from '@/bindings/PriceRange'
import type { Commands } from './api'
import { mockStickers } from './mockFloats'

type LookCommands = 'list_looks' | 'save_look' | 'answer_look' | 'remove_look' | 'save_look_picture' | 'look_picture'

const HOUR = 3_600_000

const pick = (name: string, more: Partial<LookPick> = {}): LookPick => ({ name, floatValue: null, paintSeed: null, stickers: [], ...more })

const CT_FACTIONS = /FBI|SWAT|SAS|KSK|SEAL|TACP|Gendarmerie|Brazilian/

function placeOf({ name, category }: CatalogItem): string {
  if (category === 'Messer' || category === 'Handschuhe') return category
  if (category === 'Agent') return CT_FACTIONS.test(name) ? 'Agent CT' : 'Agent T'
  return name.replace(/^(StatTrak™|Souvenir) /, '').split(' | ')[0]!
}

const STARTS = [
  {
    name: 'Pink und Schwarz',
    note: 'Dein Karambit leuchtet pink und schwarz. Die Vice greifen das Pink auf, die King Snake bleiben ruhiger. Welche gefallen dir besser?',
    author: 'Claude',
    skins: [
      pick('AWP | Neo-Noir (Field-Tested)', { floatValue: 0.17, stickers: ['a', 'b'] }),
      pick('AK-47 | Neon Rider (Minimal Wear)'),
      pick('★ Karambit | Doppler Phase 2 (Factory New)', { paintSeed: 412 }),
      pick('★ Sport Gloves | Vice (Field-Tested)'),
      pick('★ Driver Gloves | King Snake (Field-Tested)'),
    ],
  },
  {
    name: 'Schwarz-Weiß',
    note: 'Ruhig und edel, passt zu deiner Printstream.',
    author: 'Codex',
    skins: [
      pick('M4A1-S | Printstream (Minimal Wear)'),
      pick('Desert Eagle | Printstream (Field-Tested)'),
      pick('★ Driver Gloves | King Snake (Field-Tested)'),
    ],
  },
]

export function mockLooks({ byName, rangeOf, isOwned, changed, empty }: {
  byName: (name: string) => CatalogItem
  rangeOf: (name: string) => PriceRange | null
  isOwned: (name: string) => boolean
  changed: () => void
  empty: boolean
}): { [K in LookCommands]: (args: Commands[K]['args']) => Commands[K]['result'] } {
  const pictures = new Map<string, string>()
  const lookOf = (id: number, { name, note, author, skins }: Pick<Look, 'name' | 'note' | 'author'> & { skins: LookPick[] }, at: number, known?: Look): Look => ({
    id,
    name,
    note,
    author,
    updatedAt: at,
    answeredAt: null,
    liked: null,
    comment: null,
    pictures: [],
    pieces: skins.map(({ stickers, ...skin }) => {
      const old = known?.pieces.find(({ item }) => item.name === skin.name)
      const item = byName(skin.name)
      return {
        item,
        place: placeOf(item),
        floatValue: skin.floatValue,
        paintSeed: skin.paintSeed,
        stickers: mockStickers(stickers.length),
        buy: rangeOf(skin.name),
        owned: isOwned(skin.name),
        liked: old?.liked ?? null,
        comment: old?.comment ?? null,
      }
    }),
    past: [],
  })
  let looks = empty ? [] : STARTS.map((start, index) => lookOf(index + 1, start, Date.now() - (1 + index * 30) * HOUR))
  if (looks[1]) looks[1] = { ...looks[1], answeredAt: looks[1].updatedAt + HOUR, liked: true, comment: 'Genau so' }
  const find = (id: number) => {
    const look = looks.find((known) => known.id === id)
    if (!look) throw { code: 'not_found', message: 'Diesen Vorschlag gibt es nicht mehr.' }
    return look
  }
  const put = (look: Look) => {
    looks = [look, ...looks.filter(({ id }) => id !== look.id)].sort((a, b) => b.updatedAt - a.updatedAt)
    changed()
    return look
  }
  return {
    list_looks: () => structuredClone(looks),
    save_look: ({ look: { id, ...draft } }) => put(lookOf(id ?? Math.max(0, ...looks.map((look) => look.id)) + 1, draft, Date.now(), id === null ? undefined : find(id))),
    answer_look: ({ answer: { id, updatedAt, liked, comment, pieces } }) => {
      const look = find(id)
      if (look.updatedAt !== updatedAt) throw { code: 'changed', message: 'Der Vorschlag hat sich gerade geändert. Sieh ihn dir an und schick dann deine Bewertung.' }
      const answers = new Map(pieces.map((piece) => [piece.name, piece]))
      return put({ ...look, liked, comment, answeredAt: Date.now(), pieces: look.pieces.map((piece) => ({ ...piece, ...answers.get(piece.item.name), item: piece.item })) })
    },
    remove_look: ({ id }) => {
      looks = looks.filter((look) => look !== find(id))
      changed()
      return null
    },
    save_look_picture: ({ id, weapon, picture }) => {
      const look = find(id)
      pictures.set(`${id}:${weapon}`, picture)
      put({ ...look, pictures: [...new Set([...look.pictures, weapon])] })
      return null
    },
    look_picture: ({ id, weapon }) => pictures.get(`${id}:${weapon}`) ?? null,
  }
}
