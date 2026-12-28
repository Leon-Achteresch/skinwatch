import { readFileSync, writeFileSync } from 'node:fs'
import { crc32, deflateSync, inflateSync } from 'node:zlib'

const CHANNELS = 4
const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])

export function readPng(file) {
  const parts = []
  let width = 0, height = 0
  for (let at = 8; at < file.length;) {
    const length = file.readUInt32BE(at)
    const tag = file.toString('latin1', at + 4, at + 8)
    const body = file.subarray(at + 8, at + 8 + length)
    if (tag === 'IHDR') {
      width = body.readUInt32BE(0)
      height = body.readUInt32BE(4)
      if (body[8] !== 8 || body[9] !== 6 || body[12]) throw new Error('only plain 8 bit RGBA pictures are supported')
    } else if (tag === 'IDAT') parts.push(body)
    at += 12 + length
  }
  const raw = inflateSync(Buffer.concat(parts))
  const stride = width * CHANNELS
  const data = Buffer.alloc(stride * height)
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]
    const line = y * (stride + 1) + 1, row = y * stride, above = row - stride
    for (let x = 0; x < stride; x++) {
      const a = x >= CHANNELS ? data[row + x - CHANNELS] : 0
      const b = y ? data[above + x] : 0
      let guess = 0
      if (filter === 1) guess = a
      else if (filter === 2) guess = b
      else if (filter === 3) guess = (a + b) >> 1
      else if (filter === 4) {
        const c = x >= CHANNELS && y ? data[above + x - CHANNELS] : 0
        const toA = Math.abs(b - c), toB = Math.abs(a - c), toC = Math.abs(a + b - 2 * c)
        guess = toA <= toB && toA <= toC ? a : toB <= toC ? b : c
      }
      data[row + x] = raw[line + x] + guess
    }
  }
  return { width, height, data }
}

export function halve({ width, height, data }) {
  const half = { width: width >> 1, height: height >> 1, data: Buffer.alloc((width >> 1) * (height >> 1) * CHANNELS) }
  const stride = width * CHANNELS
  for (let y = 0, out = 0; y < half.height; y++) for (let x = 0; x < half.width; x++) for (let c = 0; c < CHANNELS; c++) {
    const at = 2 * y * stride + 2 * x * CHANNELS + c
    half.data[out++] = (data[at] + data[at + CHANNELS] + data[at + stride] + data[at + stride + CHANNELS] + 2) >> 2
  }
  return half
}

export function writePng({ width, height, data }) {
  const stride = width * CHANNELS
  const raw = Buffer.alloc((stride + 1) * height)
  for (let y = 0; y < height; y++) data.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride)
  const header = Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, 8, 6, 0, 0, 0])
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  const chunk = (tag, body) => {
    const out = Buffer.alloc(body.length + 12)
    out.writeUInt32BE(body.length, 0)
    out.write(tag, 4, 'latin1')
    body.copy(out, 8)
    out.writeUInt32BE(crc32(out.subarray(4, 8 + body.length)), 8 + body.length)
    return out
  }
  return Buffer.concat([SIGNATURE, chunk('IHDR', header), chunk('IDAT', deflateSync(raw, { level: 1 })), chunk('IEND', Buffer.alloc(0))])
}

if (import.meta.main) {
  const [input, output, limit] = process.argv.slice(2)
  let picture = readPng(readFileSync(input))
  while (Math.max(picture.width, picture.height) > Number(limit)) picture = halve(picture)
  writeFileSync(output, writePng(picture))
}
