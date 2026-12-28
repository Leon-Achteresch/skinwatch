import { readFileSync } from 'node:fs'

export function readVpk(file) {
  const bytes = readFileSync(file)
  if (bytes.readUInt32LE(0) !== 0x55aa1234) throw new Error(`${file} is not a VPK index`)
  let at = bytes.readUInt32LE(4) === 2 ? 28 : 12
  const text = () => {
    const end = bytes.indexOf(0, at)
    const value = bytes.toString('utf8', at, end)
    at = end + 1
    return value
  }
  const files = []
  for (let type = text(); type; type = text()) {
    for (let folder = text(); folder; folder = text()) {
      for (let name = text(); name; name = text()) {
        files.push({
          path: `${folder === ' ' ? '' : folder + '/'}${name}.${type}`,
          crc: bytes.readUInt32LE(at).toString(16).padStart(8, '0'),
          archive: bytes.readUInt16LE(at + 6),
          offset: bytes.readUInt32LE(at + 8),
          length: bytes.readUInt32LE(at + 12),
        })
        at += 18 + bytes.readUInt16LE(at + 4)
      }
    }
  }
  return files
}
