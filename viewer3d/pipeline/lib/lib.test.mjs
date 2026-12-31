import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { packClips } from './clippack.mjs'
import { BLAST, blastOf, fireBook, groundFires, GROUNDS, holdsOf, lastsOf } from './fire.mjs'
import { halve } from './halve.mjs'
import { bodyClips, moveClips, sharedEnds } from './replay.mjs'
import { SHARED, book, cuesOf, gunSounds, movesOf, sharesOf } from './sounds.mjs'
import { stickerSpots } from './stickers.mjs'
import { readVpk } from './vpk.mjs'

test('liest Pfad, Prüfsumme und Lage aus einem VPK-Index', () => {
  const entry = (crc, archive, offset, length) => {
    const bytes = Buffer.alloc(18)
    bytes.writeUInt32LE(crc, 0)
    bytes.writeUInt16LE(archive, 6)
    bytes.writeUInt32LE(offset, 8)
    bytes.writeUInt32LE(length, 12)
    bytes.writeUInt16LE(0xffff, 16)
    return bytes
  }
  const text = (value) => Buffer.from(value + '\0')
  const tree = Buffer.concat([
    text('vmat_c'), text('weapons/ak47'), text('a'), entry(0xab, 3, 10, 20), text('b'), entry(0xffffffff, 4, 30, 40), text(''), text(''),
    text('txt'), text(' '), text('readme'), entry(1, 5, 0, 1), text(''), text(''), text(''),
  ])
  const header = Buffer.alloc(28)
  header.writeUInt32LE(0x55aa1234, 0)
  header.writeUInt32LE(2, 4)
  header.writeUInt32LE(tree.length, 8)
  const folder = mkdtempSync(path.join(tmpdir(), 'vpk-'))
  const file = path.join(folder, 'pak01_dir.vpk')
  writeFileSync(file, Buffer.concat([header, tree]))
  try {
    assert.deepEqual(readVpk(file), [
      { path: 'weapons/ak47/a.vmat_c', crc: '000000ab', archive: 3, offset: 10, length: 20 },
      { path: 'weapons/ak47/b.vmat_c', crc: 'ffffffff', archive: 4, offset: 30, length: 40 },
      { path: 'readme.txt', crc: '00000001', archive: 5, offset: 0, length: 1 },
    ])
  } finally {
    rmSync(folder, { recursive: true })
  }
})

test('halbiert ein Bild über den Mittelwert von vier Punkten', () => {
  const data = Buffer.from([
    [0, 0, 0, 255], [4, 8, 12, 255], [10, 10, 10, 0], [10, 10, 10, 0],
    [8, 0, 0, 255], [4, 8, 12, 255], [10, 10, 10, 0], [14, 10, 10, 0],
  ].flat())
  assert.deepEqual(halve({ width: 4, height: 2, data }), { width: 2, height: 1, data: Buffer.from([4, 4, 6, 255, 11, 10, 10, 0]) })
})

test('liest die Stickerplätze je Modell und in ihrer Reihenfolge', () => {
  const text = `<!-- kv3 encoding:text:version{e21c7f3c-8a33-41c5-9977-a76d3a32aa0d} format:generic:version{7412167c-06e9-4698-aff2-e63eb59037e7} -->
{
  StickerMarkup =
  [
    { Index = 1 Mesh = "body_hd" Offset = [ 0.25, -0.125 ] Scale = 4.0 Rotation = 0.5 },
    { Index = 0 Mesh = "body_hd" Offset = [ 0.0, 0.1 ] Scale = 8.0 },
  ]
}`
  assert.deepEqual(stickerSpots(text), { body_hd: [{ at: [0, 0.1], size: 0.125, turn: 0 }, { at: [0.25, -0.125], size: 0.25, turn: 0.5 }] })
  assert.deepEqual(stickerSpots(undefined), {})
})

test('packt Bewegungen mit Skelett, festen und bewegten Knochen', () => {
  const part = { skeleton: 'body', bones: ['root', 'hand'], parents: [-1, 0], pos: [[0, 0, 0], [2, 0, 0]], rot: [[0, 0, 0, 1], [0, 0, 0, 1]], tracks: [[[0, 0, 0], [0, 0, 0, 1]], [[2, 0, 0, 4, 0, 0], [0, 0, 0, 1, 0, 0, 1, 0]]] }
  const packed = packClips([['wave', { duration: 1, frames: 2, additive: true, events: [], sync: [], speed: 0, parts: [part] }]])
  assert.equal(packed.subarray(0, 4).toString('latin1'), 'SKM1')
  const size = packed.readUInt32LE(4)
  const { rigs, clips } = JSON.parse(packed.subarray(8, 8 + size).toString())
  assert.deepEqual(rigs, [{ name: 'body', bones: ['root', 'hand'], parents: [-1, 0], rest: [[0, 0, 0, 0, 0, 0, 1], [2, 0, 0, 0, 0, 0, 1]] }])
  assert.deepEqual({ ...clips[0], parts: clips[0].parts.map(({ rig, at, moves }) => ({ rig, at, moves })) }, { name: 'wave', duration: 1, frames: 2, additive: true, parts: [{ rig: 0, at: 0, moves: '03' }] })
  const values = new Int16Array(packed.buffer, packed.byteOffset + 8 + size, 21)
  assert.deepEqual([...values.subarray(7, 13)].map((value) => Math.round(value * clips[0].parts[0].scale)), [2, 0, 0, 4, 0, 0])
  assert.deepEqual([...values.subarray(13)], [0, 0, 0, 32767, 0, 0, 32767, 0])
})

test('wählt die Bewegungen des Körpers und kürzt ihre Namen', () => {
  const files = new Map([
    'rifle/rifle_ak/idle_ak', 'rifle/rifle_ak/idle_ak.vnmclip+non_additive', 'rifle/rifle_ak/reload_crouch_ak', 'rifle/rifle_ak/reload_ak_silent', 'rifle/rifle_ak/shoot_ak',
    'rifle/_default_rifle/run_ne_rifle', 'rifle/_default_rifle/run_ne_bck_rifle', 'rifle/_default_rifle/planted_e2w_rifle', 'knife/_default_knife/frontstab_crouching_knife',
    'shared/death_chest_a', 'shared/death_lowviolence', 'shared/defuse/defuse_enter_rifle', 'shared/flinch_head_knife', 'equipment/c4/planting', 'equipment/c4/idle_c4', 'equipment/c4/draw_c4',
  ].map((name) => [`animation/anims/world/${name}.vnmclip_c`, {}]))
  const short = (clips) => clips.map(([name]) => name)
  assert.deepEqual(sharedEnds(['draw_usp', 'idle_usp', 'draw_crouch_pistol', 'reload_crouch', 'idle_crouch']), ['default_ct', 'default_t', 'rifle', 'pistol', 'knife', 'grenade', 'usp'])
  assert.deepEqual(short(bodyClips(files, 'weapon_ak47', 'weapons/models/ak47/weapon_rif_ak47.vmdl')), ['idle', 'reload_crouch', 'shoot'])
  assert.deepEqual(short(bodyClips(files, 'weapon_c4', 'weapons/models/c4/weapon_c4.vmdl')), ['planting', 'idle', 'draw'])
  assert.deepEqual(moveClips(files).map(([name, clips]) => [name, short(clips)]), [['rifle', ['run_ne']], ['pistol', []], ['knife', ['frontstab_crouching']], ['shared', ['death_chest_a', 'defuse_enter_rifle']]])
})

test('macht aus Schussclip und Effektdateien ein Feuerbuch', () => {
  const literal = (value) => ({ m_nType: 'PF_TYPE_LITERAL', m_flLiteralValue: value })
  const files = {
    'anims/shoot1.vnmclip': { m_events: [
      { _class: 'CNmParticleEvent', m_hParticleSystem: 'particles/flash.vpcf', m_config: 'fps', m_tags: 'unsilenced', m_flStartTime: { m_flValue: 0.125 } },
      { _class: 'CNmSoundEvent' },
    ] },
    'particles/flash.vpcf': {
      m_controlPointConfigurations: [{ m_name: 'fps', m_drivers: [{ m_attachmentName: 'muzzle_flash' }, { m_iControlPoint: 3, m_vecOffset: [1, 0, 0] }] }],
      m_Children: [{ m_ChildRef: 'particles/spark.vpcf' }, { m_ChildRef: 'particles/off.vpcf', m_bDisableChild: true }],
      m_PreEmissionOperators: [{ _class: 'C_OP_ChooseRandomChildrenInGroup', m_flNumberOfChildren: literal(2) }],
    },
    'particles/spark.vpcf': {
      m_nMaxParticles: 8, m_flConstantRadius: 2, m_nGroupID: 1,
      m_Emitters: [{ m_nParticlesToEmit: literal(6), m_nMaxEmittedPerFrame: 2 }],
      m_Initializers: [{ _class: 'C_INIT_InitFloat', m_nOutputField: 1, m_InputValue: { m_nType: 'PF_TYPE_RANDOM_UNIFORM', m_flRandomMin: 0.1, m_flRandomMax: 0.4 } }, { _class: 'C_INIT_Unknown' }],
      m_Operators: [{ _class: 'C_OP_BasicMovement', m_Gravity: [0, 0, -600] }],
      m_Renderers: [{ _class: 'C_OP_RenderSprites', m_vecTexturesInput: [{ m_hTexture: 'materials/fire.vtex' }], m_nOutputBlendMode: 'PARTICLE_OUTPUT_BLEND_MODE_ADD' }],
    },
    'particles/off.vpcf': {},
  }
  const book = fireBook([['gun', { hands: [['shoot1', 'anims/shoot1.vnmclip'], ['reload', 'anims/reload.vnmclip']] }]], (wanted) => wanted.map((file) => [file, files[file]]))
  assert.deepEqual(book.guns, { gun: { hands: { shoot1: [{ effect: 'flash', hold: 'muzzle_flash', wait: 0.125, tag: 'unsilenced', points: { 3: [1, 0, 0] }, lasts: 0.4 }] } } })
  assert.deepEqual(book.systems.flash, { pick: [[1, 2]], kids: ['spark'] })
  assert.deepEqual(book.systems.spark, {
    group: 1, most: 8, count: 6, pace: [2, 0.0167], radius: 2, start: [{ do: 'set', what: 'life', to: { from: 0.1, to: 0.4 } }],
    run: [{ do: 'move', drag: 0, fall: [0, 0, -600] }], draw: [{ draw: 'sprite', sheet: 'fire', isAdded: true, power: 1 }],
  })
  assert.deepEqual(book.sheets, ['materials/fire.vtex'])
  assert.equal(lastsOf({ long: { draw: [{}], wait: 1, start: [{ do: 'set', what: 'life', to: 9 }] } }, 'long'), 3)
  assert.deepEqual(holdsOf({ attachments: [[{ key: 'muzzle_flash', value: { m_influenceNames: ['tip'], m_vInfluenceOffsets: [[1, 2, 3]], m_vInfluenceRotations: [[0, 0, 0, 1]] } }, { key: 'stattrak' }]] }), { muzzle_flash: { bone: 'tip', at: [1, 2, 3], turn: [0, 0, 0, 1] } })
})

const ramp = (red) => ({ m_bReplaceTextureWithGradient: true, m_Gradient: { m_Stops: [{ m_flPosition: 0, m_Color: [0, 0, 0] }, { m_flPosition: 0.50004, m_Color: [red, 2, 3, 255] }] } })

test('liest Bilder und Farbverläufe der Bodenfeuer', () => {
  const { ramps, sheets } = groundFires((files) => files.map((file) => [file, { m_Renderers: [{ m_vecTexturesInput: [{ m_hTexture: file.replace('.vpcf', '.vtex') }, ramp(file.includes('incendiary') ? 9 : 1)] }] }]))
  assert.deepEqual(ramps.t.rim, [[0, 0, 0, 0], [0.5, 1, 2, 3]])
  assert.deepEqual(ramps.ct.core[1], [0.5, 9, 2, 3])
  assert.equal(sheets.core, GROUNDS.t.core.replace('.vpcf', '.vtex'))
  assert.equal(sheets.rim, sheets.tongue)
})

test('liest die Explosion mit ihren Glutfarben und lässt Unsichtbares weg', () => {
  const part = (name) => BLAST.replace('.vpcf', `_${name}.vpcf`)
  const draws = (sheet, ...inputs) => ({ _class: 'C_OP_RenderSprites', m_vecTexturesInput: [{ m_hTexture: `materials/${sheet}.vtex` }, ...inputs] })
  const emits = { m_Emitters: [{ m_nParticlesToEmit: 4 }], m_Initializers: [{ _class: 'C_INIT_RingWave', m_flInitialRadius: 20 }] }
  const files = {
    [BLAST]: { m_ConstantColor: [254, 158, 94, 255], m_Children: ['smoke', 'embers', 'distort', 'decal', 'debris'].map((name) => ({ m_ChildRef: part(name) })) },
    [part('smoke')]: { ...emits, m_Renderers: [{ ...draws('smoke'), m_nAnimationType: 'ANIMATION_TYPE_FIT_LIFETIME', m_flAnimationRate: 2 }, draws('heat', ramp(9)), draws('heat', ramp(1))] },
    [part('embers')]: { ...emits, m_Renderers: [draws('flame', ramp(1)), draws('flame', { m_hTexture: 'materials/wisp_tile_inv.vtex', m_flTextureBlend: { m_nType: 'PF_TYPE_COLLECTION_AGE', m_nMapType: 'PF_MAP_TYPE_REMAP', m_flInput0: 0, m_flInput1: 0.375, m_flOutput0: 0.25, m_flOutput1: 1 } }, ramp(1))] },
  }
  const { effect, systems, sheets, ramps } = blastOf((wanted) => wanted.map((file) => [file, files[file]]))
  assert.deepEqual(Object.keys(systems), [effect, `${effect}_smoke`, `${effect}_embers`, 'flash'])
  assert.deepEqual([systems[effect].kids.at(-1), systems.flash.color], ['flash', [254, 158, 94]])
  assert.deepEqual(systems[`${effect}_smoke`].start, [{ do: 'ring', radius: 20, speed: [0, 0], isFlat: true }])
  assert.deepEqual(systems[`${effect}_smoke`].draw.map(({ ramp, isAdded, fit }) => [ramp, isAdded, fit]), [[undefined, undefined, 2], [1, true, undefined], [2, true, undefined]])
  assert.deepEqual(systems[`${effect}_embers`].draw.map(({ ramp, alpha }) => [ramp, alpha]), [[2, undefined], [2, { of: 'age', map: [0, 0.375, 0.75, 0] }]])
  assert.deepEqual(ramps.map((ramp) => ramp[1][1]), [9, 1])
  assert.deepEqual(sheets, ['flame', 'heat', 'smoke'].map((sheet) => `materials/${sheet}.vtex`))
})

test('liest aus den Ton-Ereignissen nur, was die Ansicht braucht', () => {
  const events = {
    'gun.single': { volume: 1.1, mixgroup: 'Weapons', reverb_wet: 1, vsnd_files_track_01: ['sounds/gun/a.vsnd', 'sounds/gun/b.vsnd'], enable_child_events: true, soundevent_01: ['Gun.Far', ''], use_distance_volume_mapping_curve: true, distance_volume_mapping_curve: [[25, 0.8, 0.04, 0.04, 1, 1]], use_distance_unfiltered_stereo_mapping_curve: false, distance_unfiltered_stereo_mapping_curve: [[0, 1, 0, 0, 2, 3]], block_duration: 0, position_offset: [0, 0, 60] },
    'gun.far': { volume: 0.5, vsnd_files_track_01: 'sounds/gun/far.vsnd', enable_child_events: false, soundevent_01: 'Gun.Single', pitch_random_min: -0.02, pitch_random_max: 0.02, block_duration: 0.1, block_match_entity: true },
  }
  const sounds = book(events, [{ mixgroup: 'Weapons', vol: 0.6, dsp: 0.5 }], [['weapon_gun', ['Gun.Single']]])
  assert.deepEqual(JSON.parse(JSON.stringify(sounds)), {
    'gun.single': { files: ['gun/a', 'gun/b'], volume: 0.66, pitch: 1, far: [[25, 0.8, 0.04, 0.04]], up: 60, room: 0.5, children: ['gun.far'] },
    'gun.far': { files: ['gun/far'], volume: 0.5, pitch: 1, pitches: [-0.02, 0.02], gap: [0.1, 0, 1] },
  })
  assert.throws(() => book(events, [], [['weapon_gun', ['Gun.Reload']]]), /Gun\.Reload.*weapon_gun/)
  assert.deepEqual(gunSounds({ weapon_gun: { m_iMaxClip1: 30, m_aShootSounds: { WEAPON_SOUND_SINGLE: 'Gun.Single', WEAPON_SOUND_RADIO_USE: 'Radio' } } }, ['weapon_gun']), { weapon_gun: { rounds: 30, sounds: { shot: 'gun.single' } } })
})

test('legt jeden Ton in genau ein Paket und gemeinsame Töne zu den gemeinsamen', () => {
  const sounds = { hit: { files: ['hit'] }, draw: { files: ['draw'], children: ['hit'] }, shot: { files: ['b', 'a'] } }
  assert.deepEqual([...sharesOf(sounds, [['knife', ['Draw']], ['gun', ['Shot', 'Hit']]])], [['gun', ['a', 'b']], ['knife', ['draw']], [SHARED, ['hit']]])
})

test('findet die Töne mit ihrer Zeit in einer Bewegungsdatei', () => {
  const part = { skeleton: 'arm', bones: ['a'], parents: [-1], pos: [[0, 0, 0]], rot: [[0, 0, 0, 1]], tracks: [[[0, 0, 0], [0, 0, 0, 1]]] }
  const moves = movesOf(packClips([['reload', { duration: 2, frames: 1, events: [[0.25, 'Sound', 'Gun.Out'], [0.5, 'Foot', 'left']], sync: [], speed: 0, parts: [part] }]]))
  assert.deepEqual(JSON.parse(JSON.stringify(moves)), { reload: { duration: 2, cues: [[0.25, 'gun.out']] } })
  assert.deepEqual(cuesOf(moves), ['gun.out'])
})
