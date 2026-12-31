const SURFACES = ['Concrete', 'Dirt', 'Wood', 'SolidMetal', 'Tile']
const KINDS = ['HEGrenade', 'Flashbang', 'SmokeGrenade', 'Molotov', 'IncGrenade']
const SPOTS = ['Body', 'BodyArmor', 'HeadShot', 'HeadShotArmor']
const EARS = ['AttackerFeedback', 'Victim', 'Onlooker']

export const WORLD = [
  ...SURFACES.flatMap((surface) => [`CT_${surface}.StepLeft`, `T_${surface}.StepLeft`, `Land_${surface}.StepLeft`, `${surface}.BulletImpact`]),
  'Gear.CT', 'Gear.T', 'Default.WalkJump', 'BulletBy.Supersonic.Crack', 'BulletBy.Subsonic', 'Weapon_Knife.HitWall',
  ...SPOTS.flatMap((spot) => EARS.flatMap((ear) => [`Player.Damage${spot}.${ear}`, `Player.Death${spot}.${ear}`])),
  'Player.DamageBody.Knife.AttackerFeedback', 'Player.DamageBodyArmor.Knife.AttackerFeedback', 'Player.Death', 'Player.DeathFem', 'Player.BurnDamage', 'Player.BurnDamageKevlar', 'Player.DamageFall', 'body_fall_1',
  ...KINDS.map((kind) => `${kind}.Bounce`), 'BaseGrenade.Explode', 'Flashbang.Explode', 'Flashbang.Ring.Short', 'Flashbang.Ring.Medium', 'Flashbang.Ring.Long', 'BaseSmokeEffect.Sound',
  'Molotov.Start', 'IncGrenade.Start', 'Molotov.StartFailed', 'IncGrenade.StartFailed', 'Molotov.Throw.Loop', 'IncGrenade.Throw.Loop', 'Molotov.Extinguish', 'Inferno.Fire.Ignite', 'Inferno.Loop', 'Inferno.FadeOut',
  'C4.PlantSound', 'C4.PlantSoundB', 'C4.PlantSound_10sec', 'C4.PlantSoundB_10sec', 'C4.Plant', 'C4.ExplodeWarning', 'C4.ExplodeTriggerTrip', 'c4.explode', 'c4.shockwave.boom', 'c4.disarmstart', 'c4.disarmfinish',
  'Event.BombPlanted', 'Event.BombDefused', 'Event.TERWin', 'Event.CTWin',
]

export const SHARED = 'world'
const SHOTS = { WEAPON_SOUND_SINGLE: 'shot', WEAPON_SOUND_SPECIAL1: 'quiet', WEAPON_SOUND_NEARLYEMPTY: 'low', WEAPON_SOUND_ZOOM_IN: 'zoomIn', WEAPON_SOUND_ZOOM_OUT: 'zoomOut' }
const neat = (value) => Math.round(value * 1e6) / 1e6
const listOf = (value) => [value ?? []].flat().filter(Boolean)

export const gunSounds = (weapons, names) =>
  Object.fromEntries(names.map((name) => [name, {
    rounds: weapons[name].m_iMaxClip1,
    sounds: Object.fromEntries(Object.entries(weapons[name].m_aShootSounds ?? {}).flatMap(([kind, sound]) => (SHOTS[kind] ? [[SHOTS[kind], sound.toLowerCase()]] : []))),
  }]))

export function movesOf(pack) {
  const { clips } = JSON.parse(pack.subarray(8, 8 + pack.readUInt32LE(4)).toString('utf8'))
  return Object.fromEntries(clips.map(({ name, duration, events = [], sync }) => [name, { duration, cues: events.flatMap(([at, kind, sound]) => (kind === 'Sound' ? [[at, sound.toLowerCase()]] : [])), sync }]))
}

export const cuesOf = (moves) => [...new Set(Object.values(moves).flatMap(({ cues }) => cues.map(([, name]) => name)))]

export function sharesOf(sounds, namesOf) {
  const owners = new Map()
  const claim = (name, item) => {
    for (const file of sounds[name].files) owners.set(file, owners.has(file) && owners.get(file) !== item ? SHARED : item)
    for (const child of sounds[name].children ?? []) claim(child, item)
  }
  for (const [item, names] of namesOf) for (const name of names) claim(name.toLowerCase(), item)
  return Map.groupBy([...owners.keys()].sort(), (file) => owners.get(file))
}

export function book(events, mix, namesOf) {
  const groups = Object.fromEntries(mix.map(({ mixgroup, vol, dsp }) => [mixgroup.toLowerCase(), { vol, dsp }]))
  const out = {}
  const take = (name, by) => {
    const key = name.toLowerCase()
    if (out[key]) return
    const event = events[key]
    if (!event) throw new Error(`Das Ton-Ereignis ${name} gibt es nicht (${by})`)
    const group = groups[event.mixgroup?.toLowerCase()] ?? { vol: 1, dsp: 1 }
    const curve = (field) => event[`use_${field}`] !== false && event[field]?.length ? event[field].map((point) => point.slice(0, 4).map(neat)) : undefined
    const span = (field) => {
      const both = [event[`${field}_random_min`] ?? 0, event[`${field}_random_max`] ?? 0].map(neat)
      return both.some(Boolean) ? both : undefined
    }
    const children = event.enable_child_events ? listOf(event.soundevent_01).map((child) => child.toLowerCase()).filter((child) => events[child]) : []
    out[key] = {
      files: listOf(event.vsnd_files_track_01).map((file) => file.replace(/^sounds\/|\.vsnd$/g, '')),
      volume: neat((event.volume ?? 1) * group.vol), volumes: span('volume')?.map((value) => neat(value * group.vol)),
      pitch: event.pitch ?? 1, pitches: span('pitch'),
      far: curve('distance_volume_mapping_curve'), wide: event.use_distance_unfiltered_stereo_mapping_curve ? curve('distance_unfiltered_stereo_mapping_curve') : undefined,
      swell: event.use_time_volume_mapping_curve ? curve('time_volume_mapping_curve') : undefined,
      delay: event.delay || undefined, up: event.position_offset?.[2] || undefined,
      wall: event.occlusion_intensity || undefined, room: neat((event.reverb_wet ?? 0) * group.dsp) || undefined,
      gap: event.block_duration > 0 ? [event.block_duration, event.block_distance || 0, event.block_match_entity ? 1 : 0] : undefined,
      most: event.instance_limit || undefined, children: children.length ? children : undefined,
    }
    for (const child of children) take(child, name)
  }
  for (const [item, names] of namesOf) for (const name of names) take(name, item)
  return out
}
