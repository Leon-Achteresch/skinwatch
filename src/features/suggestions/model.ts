import type { LoadoutSlot } from '@/bindings/LoadoutSlot'
import type { Look } from '@/bindings/Look'
import type { LookAnswer } from '@/bindings/LookAnswer'
import type { LookPiece } from '@/bindings/LookPiece'
import type { SlotGroup } from '@/bindings/SlotGroup'
import type { Team } from '@/bindings/Team'
import { emptySlots, fitsSlot, skinParts, weaponsFor } from '@/features/loadout/slots'
import { floatOf, type Look as View, type Piece, pieceOf, type Scene, sceneOf } from '@/features/tryon/model'
import { groupBy } from '@/lib/group'

export interface Verdict {
  liked: boolean | null
  comment: string
}
export type Verdicts = Readonly<Record<string, Verdict>>
export type Worn = Readonly<Record<string, string>>

export interface Place {
  id: string
  held: boolean
  pieces: LookPiece[]
}

export interface Draft {
  verdicts: Verdicts
  whole: Verdict | null
  worn: Worn
}

export const NO_DRAFT: Draft = { verdicts: {}, whole: null, worn: {} }

const KNIFE = 'Messer'
const GLOVES = 'Handschuhe'
const AGENTS: Record<string, Team> = { 'Agent T': 't', 'Agent CT': 'ct' }
const WORN_PLACES = [KNIFE, GLOVES, ...Object.keys(AGENTS)]
const WEAPON_GROUPS: SlotGroup[] = ['startPistol', 'pistol', 'midTier', 'rifle', 'zeus']

export function placesOf({ pieces }: Look): Place[] {
  const places = [...groupBy(pieces, ({ place }) => place)].map(([id, choices]) => ({ id, held: id !== GLOVES && !(id in AGENTS), pieces: choices }))
  return places.sort((a, b) => WORN_PLACES.indexOf(a.id) - WORN_PLACES.indexOf(b.id))
}

export const verdictsOf = ({ pieces }: Look): Verdicts =>
  Object.fromEntries(pieces.map(({ item, liked, comment }) => [item.name, { liked, comment: comment ?? '' }]))

export function draftVerdicts(look: Look, { verdicts }: Draft): Verdicts {
  const known = verdictsOf(look)
  return { ...known, ...Object.fromEntries(Object.entries(verdicts).filter(([name]) => name in known)) }
}

export function chosenIn({ id, pieces }: Place, verdicts: Verdicts, worn: Worn = {}): LookPiece {
  const verdict = ({ item }: LookPiece) => verdicts[item.name]?.liked
  return (
    pieces.find(({ item }) => worn[id] === item.name) ??
    pieces.find((piece) => verdict(piece) === true) ??
    pieces.find((piece) => verdict(piece) !== false) ??
    pieces[0]!
  )
}

const tried = ({ item, floatValue, paintSeed, stickers }: LookPiece): Piece => ({ ...pieceOf(item.name, floatValue, paintSeed), stickers })
const shown = (piece: LookPiece) => ({ ...tried(piece), float: floatOf(tried(piece), null) })

const carries = (team: Team, weapon: string) => weapon === KNIFE || WEAPON_GROUPS.some((group) => weaponsFor(group, team).includes(weapon))

export function wornWith(places: Place[], held: LookPiece): Place[] {
  const agent = places.find(({ id }) => id in AGENTS && carries(AGENTS[id]!, held.place))
  return places.filter((place) => place.id === GLOVES || place === agent)
}

export function sceneFor(view: View, places: Place[], held: LookPiece, choose: (place: Place) => LookPiece): Scene {
  const worn = wornWith(places, held).map(choose)
  const gloves = worn.find(({ place }) => place === GLOVES)
  const agent = worn.find(({ place }) => place in AGENTS)
  return sceneOf(view, shown(held), gloves ? shown(gloves) : null, agent?.item.name ?? null)
}

export interface Shot {
  key: string
  id: number
  version: number
  picture: string
  scene: Scene
}

const MOST_SHOTS = 8

export function shotsOf(look: Look): Shot[] {
  const places = placesOf(look)
  const verdicts = verdictsOf(look)
  const held = places.filter((place) => place.held)
  const first = held[0]
  const gloves = places.find(({ id }) => id === GLOVES)
  if (!first) return []
  const shot = (picture: string, piece: LookPiece, worn: Worn = {}): Shot => {
    const version = look.answeredAt ?? look.updatedAt
    const scene = sceneFor('hand', places, piece, (place) => chosenIn(place, verdicts, worn))
    return { key: `${look.id}:${version}:${picture}`, id: look.id, version, picture, scene }
  }
  const choices = gloves && gloves.pieces.length > 1 ? gloves.pieces : []
  const all = [
    ...held.flatMap(({ pieces }) => pieces.map((piece) => shot(piece.item.name, piece))),
    ...choices.map(({ item }) => shot(item.name, chosenIn(first, verdicts), { [GLOVES]: item.name })),
  ]
  return all.slice(0, MOST_SHOTS).filter(({ picture }) => !look.pictures.includes(picture))
}

export function answerOf({ id, updatedAt }: Look, verdicts: Verdicts, whole: Verdict): LookAnswer {
  const pieces = Object.entries(verdicts).map(([name, { liked, comment }]) => ({ name, liked, comment: comment.trim() || null }))
  return { id, updatedAt, liked: whole.liked, comment: whole.comment.trim() || null, pieces }
}

export function slotsOf(pieces: LookPiece[]): LoadoutSlot[] {
  const slots = emptySlots().map((slot) => ({ ...slot, skin: pieces.find(({ item }) => fitsSlot(slot, item))?.item.name ?? null }))
  for (const piece of pieces) {
    const { item: { name }, place: weapon } = piece
    if (slots.some(({ skin }) => skin === name)) continue
    for (const slot of slots) {
      const isFree = slot.skin === null && WEAPON_GROUPS.includes(slot.group) && weaponsFor(slot.group, slot.team).includes(weapon)
      if (isFree && !slots.some(({ team, skin }) => team === slot.team && skin === name)) Object.assign(slot, { weapon, skin: name })
    }
  }
  return slots
}

export const shortName = ({ item }: LookPiece) => skinParts(item.name).title
