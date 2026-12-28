import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { halve } from './halve.mjs'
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
