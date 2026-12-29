import { expect, test } from 'vitest'
import type { Look } from '@/bindings/Look'
import type { LookPiece } from '@/bindings/LookPiece'
import { answerOf, chosenIn, draftVerdicts, NO_DRAFT, placesOf, shotsOf, slotsOf, verdictsOf } from './model'

const VICE = '★ Sport Gloves | Vice (Field-Tested)'
const SNAKE = '★ Driver Gloves | King Snake (Field-Tested)'
const AWP = 'AWP | Neo-Noir (Field-Tested)'
const KNIFE = '★ Karambit | Doppler Phase 2 (Factory New)'
const WORN = ['Messer', 'Handschuhe']

const piece = (name: string, category: string, more: Partial<LookPiece> = {}): LookPiece => ({
  item: { name, category, imageUrl: null, rarityColor: null },
  place: WORN.includes(category) ? category : name.split(' | ')[0]!,
  floatValue: null,
  paintSeed: null,
  stickers: [],
  buy: null,
  owned: false,
  liked: null,
  comment: null,
  ...more,
})

const look = (pieces: LookPiece[], more: Partial<Look> = {}): Look => ({
  id: 3,
  name: 'Pink',
  note: null,
  author: 'Claude',
  updatedAt: 1_000,
  answeredAt: null,
  liked: null,
  comment: null,
  pictures: [],
  pieces,
  past: [],
  ...more,
})

const PINK = [piece(KNIFE, 'Messer'), piece(VICE, 'Handschuhe'), piece(AWP, 'Gewehr'), piece(SNAKE, 'Handschuhe')]

test('weapons come first and several skins of one place are choices', () => {
  const places = placesOf(look(PINK))
  expect(places.map(({ id, held, pieces }) => [id, held, pieces.length])).toEqual([
    ['AWP', true, 1],
    ['Messer', true, 1],
    ['Handschuhe', false, 2],
  ])
})

test('the liked choice wins, a disliked one steps back', () => {
  const gloves = placesOf(look(PINK)).at(-1)!
  const none = verdictsOf(look(PINK))
  const chosen = (change: object, worn = {}) => chosenIn(gloves, { ...none, ...change }, worn).item.name
  expect(chosen({})).toBe(VICE)
  expect(chosen({ [VICE]: { liked: false, comment: '' } })).toBe(SNAKE)
  expect(chosen({ [SNAKE]: { liked: true, comment: '' } })).toBe(SNAKE)
  expect(chosen({ [SNAKE]: { liked: true, comment: '' } }, { Handschuhe: VICE })).toBe(VICE)
})

test('every weapon and every pair of gloves gets a picture until it is there', () => {
  const shots = shotsOf(look(PINK))
  expect(shots.map(({ picture }) => picture)).toEqual([AWP, KNIFE, VICE, SNAKE])
  expect(shots[0]!.scene).toMatchObject({ name: AWP, options: { view: 'fpv', loadout_gloves: VICE } })
  expect(shots[3]!.scene).toMatchObject({ name: AWP, options: { loadout_gloves: SNAKE } })
  expect(shotsOf(look(PINK, { pictures: [AWP, KNIFE, VICE, SNAKE] }))).toEqual([])
  expect(shotsOf(look(PINK, { answeredAt: 2_000 }))[0]!.version).toBe(2_000)
  expect(shotsOf(look([piece(VICE, 'Handschuhe')]))).toEqual([])
})

test('an answer carries every verdict and no empty comments', () => {
  const verdicts = { [VICE]: { liked: true, comment: ' ' }, [SNAKE]: { liked: false, comment: ' Zu grün ' } }
  expect(answerOf(look(PINK), verdicts, { liked: null, comment: '' })).toEqual({
    id: 3,
    updatedAt: 1_000,
    liked: null,
    comment: null,
    pieces: [
      { name: VICE, liked: true, comment: null },
      { name: SNAKE, liked: false, comment: 'Zu grün' },
    ],
  })
})

test('a look becomes a loadout on both sides, also with a weapon that has no fixed place', () => {
  const famas = 'FAMAS | Roll Cage (Field-Tested)'
  const slots = slotsOf([...PINK.slice(0, 3), piece(famas, 'Gewehr')])
  const at = (team: string, skin: string) => slots.filter((slot) => slot.team === team && slot.skin === skin).length
  expect([at('t', AWP), at('ct', AWP), at('t', KNIFE), at('ct', VICE)]).toEqual([1, 1, 1, 1])
  expect([at('t', famas), at('ct', famas)]).toEqual([0, 1])
})

test('each side has its own agent and a weapon is shown with the fitting one', () => {
  const [darryl, ava] = ['Sir Bloody Miami Darryl | The Professionals', 'Special Agent Ava | FBI']
  const agents = [piece(darryl, 'Agent', { place: 'Agent T' }), piece(ava, 'Agent', { place: 'Agent CT' })]
  const both = look([piece('AK-47 | Redline (Field-Tested)', 'Gewehr'), piece('M4A1-S | Printstream (Minimal Wear)', 'Gewehr'), ...agents])
  expect(placesOf(both).map(({ id }) => id)).toEqual(['AK-47', 'M4A1-S', 'Agent T', 'Agent CT'])
  expect(shotsOf(both).map(({ scene }) => scene.options.loadout_agent)).toEqual([darryl, ava])
  const slots = slotsOf(both.pieces).filter(({ group }) => group === 'agent')
  expect(slots.map(({ team, skin }) => [team, skin])).toEqual([['t', darryl], ['ct', ava]])
})

test('unsent verdicts stay when the AI changes other skins', () => {
  const draft = { ...NO_DRAFT, verdicts: { [VICE]: { liked: false, comment: 'Zu bunt' }, [SNAKE]: { liked: true, comment: '' } } }
  const changed = look([piece(AWP, 'Gewehr', { liked: true }), piece(VICE, 'Handschuhe')])
  expect(draftVerdicts(changed, draft)).toEqual({ [AWP]: { liked: true, comment: '' }, [VICE]: { liked: false, comment: 'Zu bunt' } })
})
