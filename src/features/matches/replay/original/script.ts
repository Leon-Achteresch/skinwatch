import { blend, type Clip, type Motion, type Pose, sample } from './motion'

export interface Play {
  clip: Clip
  time: number
  weight: number
  since?: number
  shells?: number
}

export interface Deeds {
  time: number
  drawn: number
  ammo: number | null
  reserve: number | null
  shot: { since: number; left: number | null } | null
  load: { since: number; shells: number; wasEmpty: boolean } | null
  stab: { since: number; kind: Stab; turn: number } | null
  pin: { since: number; power: number; thrown: number | null } | null
  plant: number | null
  isSilenced: boolean
}

export type Stab = `${'light' | 'heavy'}_${'miss' | 'hit' | 'backstab'}`

interface Manner {
  into?: number
  lead?: number
  out?: number
  at?: number
  long?: number
  shells?: number
}

const UNDERHAND = 0.34
const NEAT = 1e-4

const section = ({ sync }: Clip, name: string) => sync.find(([each]) => each === `WPN_RELOAD_${name}`)

function partsOf(clip: Clip, shells: number) {
  const [intro, loop, outro] = [section(clip, 'INTRO'), section(clip, 'LOOP'), section(clip, 'OUTRO')]
  if (!intro || !loop || !outro) return null
  const parts = [intro]
  for (let left = shells; left > 0; left--) parts.push(section(clip, `${left}SHELL${left > 1 ? 'S' : ''}`) ?? loop)
  parts.push(outro)
  return parts
}

export function loading(clip: Clip, since: number, shells: number) {
  const parts = partsOf(clip, shells)
  if (!parts) return { at: since, long: clip.duration }
  const long = parts.reduce((sum, [, , share]) => sum + share, 0) * clip.duration
  let left = since / clip.duration
  for (const [, from, share] of parts) {
    if (left < share) return { at: (from + left) * clip.duration, long }
    left -= share
  }
  return { at: clip.duration, long }
}

export function soundsIn({ clip, since = -1, shells }: Play, passed: number): string[] {
  const names: string[] = []
  let before = 0
  for (const [, from, share] of (shells === undefined ? null : partsOf(clip, shells)) ?? [['', 0, 2] as const]) {
    for (const [at, kind, name] of clip.cues) {
      const inside = at + NEAT - from
      const seconds = (before + at - from) * clip.duration
      if (kind === 'Sound' && inside >= 0 && inside < share && seconds > since - passed && seconds <= since) names.push(name)
    }
    before += share
  }
  return names
}

export function playsOf({ clips }: Pick<Motion, 'clips'>, { time, drawn, ammo, reserve, shot, load, stab, pin, plant, isSilenced }: Deeds): Play[] {
  const pick = (...names: string[]) => names.map((name) => clips.get(name)).find((clip) => clip !== undefined)
  const plays: (Play & { since: number })[] = []
  const play = (clip: Clip | undefined, since: number, { into = 0, lead = 0, out = 0.2, at = since, long = clip?.duration ?? 0, shells }: Manner = {}) => {
    if (!clip || since < 0) return
    const weight = Math.min(1, into ? since / into : 1, 1 - (since - long + lead) / out)
    if (weight > 0) plays.push({ clip, time: Math.min(at, clip.duration), weight, since, shells })
  }
  const isBare = ammo === 0
  const isKnife = clips.has('light_miss1')
  const isPair = clips.has('shoot_left1')

  play(pick(...(isSilenced ? ['draw_silenced'] : []), ...(reserve === 0 && clips.has('reload2') ? ['draw2'] : []), 'draw'), drawn, { lead: isKnife ? 0.2 : 0.1, out: 0.3 })

  if (load && load.since <= drawn && !(shot && shot.since <= load.since)) {
    const clip = pick(...(load.wasEmpty ? ['reload_empty', 'empty_reload'] : []), 'reload')
    if (clip) play(clip, load.since, { into: 0.2, out: 0.3, shells: load.shells, ...loading(clip, load.since, load.shells) })
  }

  if (shot && shot.since <= drawn) {
    const { since, left } = shot
    const side = left !== null && left % 2 ? 'left' : 'right'
    const names = isPair ? [...(left !== null && left < 2 ? [`shoot_${side}last`] : []), `shoot_${side}1`] : [...(left === 0 ? ['shoot_empty'] : []), 'shoot1']
    play(pick(...names), since, { lead: 0.1, out: 0.1 })
  }

  if (stab && stab.since <= drawn) {
    const { since, kind, turn } = stab
    const more = [1, 2, 3, 4, 5].map((each) => clips.get(`${kind}${each}`)).filter((clip) => clip !== undefined)
    play(more[turn % Math.max(1, more.length)] ?? pick(kind, `${kind.split('_')[0]}_miss1`), since, { lead: 0.2, out: 0.3 })
  }

  if (pin && pin.since <= drawn) {
    const { since, power, thrown } = pin
    const pull = pick('pullpin')
    const wait = (pull?.duration ?? 0) - 0.2
    play(pull, since, { long: Infinity })
    play(pick(`throwcharge_${power > 0.66 ? 'high' : power > UNDERHAND ? 'mid' : 'low'}`), since - wait, { into: 0.2, long: Infinity })
    if (thrown !== null) play(pick(power > UNDERHAND ? 'throw_overhand' : 'throw_underhand'), thrown)
  }

  if (plant !== null) play(pick('plant'), plant, { into: 0.2 })

  const idle = pick(...(isPair && ammo === 0 ? ['idle_leftrightempty'] : isPair && ammo === 1 ? ['idle_leftempty'] : isBare ? ['idle_slide_back'] : []), 'idle', 'idle1')
  const base = idle ? [{ clip: idle, time: idle.duration ? time % idle.duration : 0, weight: 1 }] : []
  const all = [...base, ...plays.sort((one, two) => two.since - one.since)]
  return all.slice(Math.max(0, all.findLastIndex(({ weight }) => weight >= 1)))
}

export function perform(motion: Motion, plays: readonly Play[], out: Pose, spare: Pose, part = 0): Pose {
  for (const [index, { clip, time, weight }] of plays.entries()) {
    if (!index) sample(motion, clip, time, out, part)
    else blend(out, sample(motion, clip, time, spare, part), weight, out)
  }
  return out
}
