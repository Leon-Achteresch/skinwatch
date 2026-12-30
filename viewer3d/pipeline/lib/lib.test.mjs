import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { packClips } from './clippack.mjs'
import { halve } from './halve.mjs'
import { bodyClips, moveClips, sharedEnds } from './replay.mjs'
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
