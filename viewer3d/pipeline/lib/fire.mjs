const FIELDS = { 1: 'life', 3: 'radius', 4: 'turn', 7: 'alpha', 9: 'row', 10: 'long', 16: 'veil', 18: 'share', 26: 'force', 38: 'frame' }
const SOURCES = { CONTROL_POINT_COMPONENT: 'point', PARTICLE_NUMBER: 'index', PARTICLE_NUMBER_NORMALIZED: 'order', PARTICLE_FLOAT: 'field', PARTICLE_AGE_NORMALIZED: 'part', PARTICLE_AGE: 'age', COLLECTION_AGE: 'age' }
const METHODS = { PARTICLE_SET_SCALE_INITIAL_VALUE: 'times', PARTICLE_SET_SCALE_CURRENT_VALUE: 'times', PARTICLE_SET_ADD_TO_INITIAL_VALUE: 'plus', PARTICLE_SET_ADD_TO_CURRENT_VALUE: 'plus' }
export const CASING = /^weapons\/models\/shared\/shells\/.*_casing\.vmdl_c$/
const SHOT = /^(ironsight_)?shoot(_left|_right)?1?$/

const base = (file) => file.replace(/.*\/|\.v\w+$/g, '')
export const neat = (value) => Math.round(value * 1e4) / 1e4
const field = (index) => FIELDS[index ?? 3]
const kept = (entries) => Object.fromEntries(Object.entries(entries).filter(([, value]) => value !== undefined && value !== false && !(Array.isArray(value) && !value.length)))

function number(value) {
  if (value === undefined || typeof value === 'number') return value
  const kind = value.m_nType.slice('PF_TYPE_'.length)
  if (kind === 'LITERAL') return neat(value.m_flLiteralValue)
  if (kind === 'PARTICLE_DETAIL_LEVEL') return Math.max(value.m_flLOD0, value.m_flLOD1)
  if (kind.startsWith('RANDOM')) return kept({ from: neat(value.m_flRandomMin), to: neat(value.m_flRandomMax), bias: kind.endsWith('BIASED') && value.m_flBiasParameter ? neat(value.m_flBiasParameter) : undefined })
  if (!SOURCES[kind]) throw new Error('unknown number ' + kind)
  const map = value.m_nMapType.slice('PF_MAP_TYPE_'.length)
  return kept({
    of: SOURCES[kind],
    at: kind === 'CONTROL_POINT_COMPONENT' ? [value.m_nControlPoint, value.m_nVectorComponent] : kind === 'PARTICLE_FLOAT' ? field(value.m_nScalarAttribute) : undefined,
    times: map === 'MULT' ? neat(value.m_flMultFactor) : undefined,
    map: map.startsWith('REMAP') ? [value.m_flInput0, value.m_flInput1, value.m_flOutput0, value.m_flOutput1].map(neat) : undefined,
    curve: map === 'CURVE' ? value.m_Curve.m_spline.map(({ x, y }) => [neat(x), neat(y)]) : undefined,
  })
}

function vector(value, otherwise) {
  if (value === undefined) return otherwise
  if (Array.isArray(value)) return value.slice(0, 3)
  if (value.m_nType === 'PVEC_TYPE_LITERAL') return value.m_vLiteralValue.slice(0, 3)
  if (value.m_nType === 'PVEC_TYPE_FLOAT_COMPONENTS') return [value.m_FloatComponentX, value.m_FloatComponentY, value.m_FloatComponentZ].map(number)
  if (value.m_nType === 'PVEC_TYPE_LITERAL_COLOR') return value.m_LiteralColor.slice(0, 3)
  throw new Error('unknown vector ' + value.m_nType)
}

const NONE = [0, 0, 0]
const START = {
  CreateWithinSphereTransform: (o) => ({ do: 'ball', radius: [o.m_fRadiusMin ?? 0, o.m_fRadiusMax ?? 0].map(number), bias: vector(o.m_vecDistanceBias, [1, 1, 1]), half: vector(o.m_vecDistanceBiasAbs, NONE), speed: [o.m_fSpeedMin ?? 0, o.m_fSpeedMax ?? 0].map(number), from: vector(o.m_LocalCoordinateSystemSpeedMin, NONE), to: vector(o.m_LocalCoordinateSystemSpeedMax, NONE) }),
  RingWave: (o) => ({ do: 'ring', count: number(o.m_flParticlesPerOrbit), radius: number(o.m_flInitialRadius ?? 0), speed: [o.m_flInitialSpeedMin ?? 0, o.m_flInitialSpeedMax ?? 0].map(number) }),
  InitFloat: (o) => field(o.m_nOutputField) && { do: 'set', what: field(o.m_nOutputField), to: number(o.m_InputValue), how: METHODS[o.m_nSetMethod] },
  InitFloatCollection: (o) => field(o.m_nOutputField) && { do: 'set', what: field(o.m_nOutputField), to: number(o.m_InputValue), isShared: true },
  CreationNoise: (o) => field(o.m_nFieldOutput) && { do: 'set', what: field(o.m_nFieldOutput), to: { from: o.m_flOutputMin ?? 0, to: o.m_flOutputMax ?? 1 } },
  RandomColor: (o) => ({ do: 'dye', from: vector(o.m_ColorMin, [255, 255, 255]), to: vector(o.m_ColorMax, [255, 255, 255]) }),
  RandomSequence: (o) => ({ do: 'row', most: o.m_nSequenceMax ?? 0 }),
  RemapScalarToVector: (o) => ({ do: 'line', from: vector(o.m_vecOutputMin, NONE), to: vector(o.m_vecOutputMax, NONE) }),
  VelocityRandom: (o) => ({ do: 'push', from: vector(o.m_LocalCoordinateSystemSpeedMin, NONE), to: vector(o.m_LocalCoordinateSystemSpeedMax, NONE) }),
  InitialVelocityNoise: (o) => ({ do: 'push', from: vector(o.m_vecOutputMin, NONE), to: vector(o.m_vecOutputMax, NONE) }),
  PositionOffset: (o) => ({ do: 'shift', from: vector(o.m_OffsetMin, NONE), to: vector(o.m_OffsetMax, NONE) }),
  GlobalScale: (o) => ({ do: 'scale', point: o.m_nScaleControlPointNumber }),
}
const RUN = {
  BasicMovement: (o) => ({ do: 'move', drag: number(o.m_fDrag ?? 0), fall: vector(o.m_Gravity, NONE) }),
  PositionLock: (o) => ({ do: 'lock', until: o.m_flStartTime_min }),
  FadeOut: (o) => ({ do: 'fade', time: [o.m_flFadeOutTimeMin ?? 0.25, o.m_flFadeOutTimeMax ?? 0.25], isShare: o.m_bProportional ?? true }),
  FadeIn: (o) => ({ do: 'rise', time: [o.m_flFadeInTimeMin ?? 0.25, o.m_flFadeInTimeMax ?? 0.25], isShare: o.m_bProportional ?? true }),
  RampScalarLinearSimple: (o) => field(o.m_nField) && { do: 'ramp', what: field(o.m_nField), rate: o.m_Rate, end: o.m_flEndTime ?? 1 },
  InterpolateRadius: (o) => ({ do: 'grow', from: number(o.m_flStartScale ?? 1), to: number(o.m_flEndScale ?? 1), bias: number(o.m_flBias ?? 0.5) }),
  SetFloat: (o) => field(o.m_nOutputField) && { do: 'set', what: field(o.m_nOutputField), to: number(o.m_InputValue), how: METHODS[o.m_nSetMethod] },
  SetFloatCollection: (o) => field(o.m_nOutputField) && { do: 'set', what: field(o.m_nOutputField), to: number(o.m_InputValue), how: METHODS[o.m_nSetMethod] },
  ColorInterpolate: (o) => ({ do: 'tint', to: vector(o.m_ColorFade, [255, 255, 255]), start: o.m_flFadeStartTime ?? 0, end: o.m_flFadeEndTime ?? 1 }),
  LerpScalar: (o) => field(o.m_nFieldOutput) && { do: 'lerp', what: field(o.m_nFieldOutput), to: number(o.m_flOutput ?? 1), end: o.m_flEndTime ?? 1 },
  Cull: (o) => ({ do: 'cull', part: o.m_flCullPerc ?? 0.5, start: o.m_flCullStart ?? 0, end: o.m_flCullEnd ?? 1 }),
  RotateVector: (o) => ({ do: 'whirl', rate: [o.m_flRotRateMin ?? 180, o.m_flRotRateMax ?? 360] }),
}

const isAdded = ({ m_nOutputBlendMode: mode = '' }) => /_(ADD|LIGHTEN)$/.test(mode)
const rampOf = ({ m_vecTexturesInput: all = [] }) => all.find(({ m_bReplaceTextureWithGradient: isRamp }) => isRamp)?.m_Gradient.m_Stops.map(({ m_flPosition: at, m_Color: color }) => [neat(at), ...color.slice(0, 3)])
const less = (value) => typeof value === 'number' ? neat(1 - value) : { ...value, map: [...value.map.slice(0, 2), ...value.map.slice(2).map((each) => neat(1 - each))] }
const pictures = ({ m_vecTexturesInput: all = [] }) => all.filter(({ m_nTextureType: type, m_bEnabled: isOn, m_hTexture: file }) => !type && isOn !== false && file)
const look = (o) => {
  const [{ m_hTexture: sheet }, ...layers] = pictures(o)
  const ramp = rampOf(o)
  const isBright = isAdded(o) || !!ramp
  const cover = ramp && layers.find(({ m_hTexture: file }) => file.endsWith('_tile_inv.vtex'))
  return { sheet: base(sheet), ramp, fit: o.m_nAnimationType === 'ANIMATION_TYPE_FIT_LIFETIME' ? number(o.m_flAnimationRate) : undefined, isAdded: isBright, isOwn: !isBright && number(o.m_flDiffuseAmount) === 0, isGlow: o.m_bOnlyRenderInEffectsBloomPass, power: number(o.m_flOverbrightFactor ?? 1), size: number(o.m_flRadiusScale), alpha: cover ? less(number(cover.m_flTextureBlend)) : number(o.m_flAlphaScale), color: vector(o.m_vecColorScale) }
}
const limits = (o) => ({ most: number(o.m_flMaxSize) || undefined, least: number(o.m_flMinSize), gone: o.m_flEndFadeSize === undefined ? undefined : [o.m_flStartFadeSize ?? 0, o.m_flEndFadeSize].map(number) })
const flow = (o) => {
  const { m_flFinalTextureScaleV: scale = 1, m_flFinalTextureOffsetV: offset = 0 } = pictures(o)[0].m_TextureControls ?? {}
  return [number(scale), number(offset)]
}
const FRAME = 1 / 60
const DRAW = {
  RenderSprites: (o) => ({ draw: 'sprite', ...look(o), ...limits(o) }),
  RenderTrails: (o) => ({ draw: 'trail', ...look(o), ...(o.m_bEnableFadingAndClamping && limits(o)), flow: flow(o), head: vector(o.m_vecHeadColorScale), tail: number(o.m_flTailAlphaScale) === 0 ? NONE : vector(o.m_vecTailColorScale), taper: [o.m_flRadiusHeadTaper ?? 1, o.m_flRadiusTaper ?? 1].map(number), long: number(o.m_flLengthScale), slow: o.m_flLengthFadeInTime, limit: [o.m_flMinLength ?? 0, o.m_flMaxLength ?? 2000] }),
  RenderStandardLight: (o) => ({ draw: 'light', color: vector(o.m_vecColorScale), power: number(o.m_flIntensity ?? 1), reach: number(o.m_flRadiusMultiplier ?? 1) }),
  RenderModels: (o) => ({ draw: 'model', model: base(o.m_ModelList[0].m_model), size: number(o.m_flRadiusScale) }),
}

const pass = (table, all = []) => all.flatMap((one) => {
  const made = table[one._class.replace(/^C_(OP|INIT)_/, '')]?.(one)
  return made ? [kept(made)] : []
})

function systemOf(settings) {
  const { m_Emitters: [emitter] = [], m_Children: kids = [], m_PreEmissionOperators: before = [], m_nMaxParticles: most = 1000, m_flConstantRadius: radius, m_ConstantColor: color } = settings
  const isEmitting = most > 0 && emitter && !emitter.m_bDisableOperator
  const { m_flEmitRate: rate, m_flEmissionDuration: long = 0, m_nMaxEmittedPerFrame: each = -1 } = emitter ?? {}
  return kept({
    group: settings.m_nGroupID,
    most: isEmitting ? most : undefined,
    count: isEmitting ? (rate === undefined ? number(emitter.m_nParticlesToEmit ?? 100) : Math.round(number(rate) * number(long))) : undefined,
    pace: !isEmitting ? undefined : rate !== undefined ? [1, neat(1 / number(rate))] : each > 0 ? [each, neat(FRAME)] : undefined,
    wait: emitter?.m_flStartTime && number(emitter.m_flStartTime),
    radius,
    color: color?.slice(0, 3),
    start: isEmitting ? pass(START, settings.m_Initializers) : undefined,
    run: isEmitting ? pass(RUN, settings.m_Operators) : undefined,
    draw: isEmitting ? pass(DRAW, settings.m_Renderers) : undefined,
    pick: before.filter(({ _class: kind }) => kind === 'C_OP_ChooseRandomChildrenInGroup').map(({ m_nChildGroupID: group = 1, m_flNumberOfChildren: count = 1 }) => [group, number(count)]),
    kids: kids.filter(({ m_bDisableChild: isOff }) => !isOff).map(({ m_ChildRef: file }) => base(file)),
  })
}

const childFiles = ({ m_Children: kids = [] }) => kids.map(({ m_ChildRef: file }) => file)
const sheetFiles = ({ m_Renderers: all = [] }) => all.flatMap((one) => pictures(one).slice(0, 1).map(({ m_hTexture: file }) => file))
const shotClips = (clips) => clips.filter(([name]) => SHOT.test(name))
const eventsIn = ({ m_events: events = [] }) => events.filter(({ _class: kind, m_hParticleSystem: file }) => /Particle/.test(kind) && file)

function shotOf({ m_hParticleSystem: file, m_flStartTime: start, m_config: setup, m_attachmentPoint0: hold, m_tags: tags = '' }, { m_controlPointConfigurations: setups = [] }) {
  const { m_drivers: drivers = [] } = setups.find(({ m_name: name }) => name === setup) ?? {}
  const points = drivers.filter(({ m_iControlPoint: point, m_vecOffset: at }) => point && at).map(({ m_iControlPoint: point, m_vecOffset: at }) => [point, at.map(neat)])
  const main = drivers.find(({ m_iControlPoint: point = 0 }) => point === 0)
  return kept({
    effect: base(file), hold: main?.m_attachmentName || hold || 'muzzle_flash', wait: start?.m_flValue ? neat(start.m_flValue) : undefined,
    tag: /\b(un)?silenced\b/.exec(tags)?.[0], points: points.length ? Object.fromEntries(points) : undefined,
  })
}

const LONGEST = 3
const highest = (amount) => typeof amount === 'number' ? amount : Math.max(...(amount.curve?.map(([, y]) => y) ?? amount.map?.slice(2) ?? [amount.from ?? LONGEST, amount.to ?? LONGEST]))

export function lastsOf(systems, effect) {
  const { wait = 0, start = [], kids = [], draw } = systems[effect] ?? {}
  const life = start.filter(({ do: kind, what }) => kind === 'set' && what === 'life').reduce((sum, { to, how }) => how === 'times' ? sum * highest(to) : how === 'plus' ? sum + highest(to) : highest(to), 1)
  return neat(Math.min(LONGEST, Math.max(draw ? highest(wait) + life : 0, ...kids.map((kid) => lastsOf(systems, kid)))))
}

function library(load) {
  const known = new Map()
  const read = (files) => {
    const fresh = [...new Set(files)].filter((file) => !known.has(file))
    for (const [file, settings] of fresh.length ? load(fresh) : []) known.set(file, settings)
    return fresh
  }
  const family = (first, isWanted = () => true) => {
    const all = []
    for (let next = first; next.length;) {
      const fresh = read(next)
      all.push(...fresh)
      next = fresh.flatMap((file) => childFiles(known.get(file))).filter(isWanted)
    }
    return all
  }
  return { known, read, family }
}

const systemsOf = (files, known) => Object.fromEntries(files.map((file) => [base(file), systemOf(known.get(file))]))
const sheetsOf = (files, known) => [...new Set(files.flatMap((file) => sheetFiles(known.get(file))))].sort()

export function fireBook(guns, load) {
  const { known, read, family } = library(load)
  read(guns.flatMap(([, views]) => Object.values(views).flatMap(shotClips).map(([, file]) => file)))
  const effects = family([...known.values()].flatMap(eventsIn).map(({ m_hParticleSystem: file }) => file))
  const systems = systemsOf(effects, known)
  const shots = ([name, file]) => [name, eventsIn(known.get(file)).map((event) => shotOf(event, known.get(event.m_hParticleSystem))).map((shot) => ({ ...shot, lasts: lastsOf(systems, shot.effect) }))]
  return {
    guns: Object.fromEntries(guns.map(([gun, views]) => [gun, Object.fromEntries(Object.entries(views).map(([view, clips]) => [view, Object.fromEntries(shotClips(clips).map(shots))]))])),
    systems,
    sheets: sheetsOf(effects, known),
  }
}

const GROUND = { core: 'main_center', tongue: 'main_fancy', rim: 'outline', floor: 'snapshot_child_base' }
export const GROUNDS = Object.fromEntries(Object.entries({ t: 'molotov', ct: 'incendiary' }).map(([side, name]) => [side, Object.fromEntries(Object.entries(GROUND).map(([part, file]) => [part, `particles/inferno_fx/${name}_groundfire_${file}.vpcf`]))]))

export function groundFires(load) {
  const known = new Map(load(Object.values(GROUNDS).flatMap((parts) => Object.values(parts))))
  const each = (parts, read) => Object.fromEntries(Object.entries(parts).map(([part, file]) => [part, read(known.get(file))]))
  return {
    ramps: Object.fromEntries(Object.entries(GROUNDS).map(([side, parts]) => [side, each(parts, ({ m_Renderers: all }) => all.map(rampOf).find(Boolean))])),
    sheets: { ...each(GROUNDS.t, (settings) => sheetFiles(settings)[0]), rim: sheetFiles(known.get(GROUNDS.t.tongue))[0] },
  }
}

export const BLAST = 'particles/explosions_fx/explosion_hegrenade_brief.vpcf'
const UNSEEN = /_(decal|distort|debris)\.vpcf$/

export function blastOf(load) {
  const { known, family } = library(load)
  const files = family([BLAST], (file) => !UNSEEN.test(file))
  const systems = systemsOf(files, known)
  const ramps = []
  for (const { start = [], draw = [] } of Object.values(systems)) {
    for (const op of start) if (op.do === 'ring') op.isFlat = true
    for (const one of draw.filter(({ ramp }) => ramp)) {
      const row = ramps.findIndex((ramp) => JSON.stringify(ramp) === JSON.stringify(one.ramp))
      one.ramp = row < 0 ? ramps.push(one.ramp) : row + 1
    }
  }
  const { kids, ...flash } = systems[base(BLAST)]
  Object.assign(systems, { [base(BLAST)]: { kids: [...kids, 'flash'] }, flash })
  return { effect: base(BLAST), systems, ramps, sheets: sheetsOf(files, known) }
}

export const holdsOf = ({ attachments: [all = []] }) => Object.fromEntries(all.filter(({ key }) => /^(muzzle_flash|shell_eject)2?$/.test(key)).map(({ key, value }) => [
  key, { bone: value.m_influenceNames[0], at: value.m_vInfluenceOffsets[0].map(neat), turn: value.m_vInfluenceRotations[0].map(neat) },
]))
