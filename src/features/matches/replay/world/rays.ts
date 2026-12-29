const LEAF = 4
const BINS = 12
const NODE = 8
const TRIANGLE = 9
const NEAR = 1e-3
const FLAT = 1e-9
const TINY = 1e-20
const DEEPEST = 128

export interface RayData {
  nodes: Float32Array<ArrayBuffer>
  triangles: Float32Array<ArrayBuffer>
}

export type Point3 = [number, number, number]

export function buildRays(places: Float32Array, corners: Uint32Array): RayData {
  const count = corners.length / 3
  const boxes = new Float32Array(count * 6)
  for (let face = 0; face < count; face++) {
    const a = corners[face * 3]! * 3
    const b = corners[face * 3 + 1]! * 3
    const c = corners[face * 3 + 2]! * 3
    for (let axis = 0; axis < 3; axis++) {
      boxes[face * 6 + axis] = Math.min(places[a + axis]!, places[b + axis]!, places[c + axis]!)
      boxes[face * 6 + 3 + axis] = Math.max(places[a + axis]!, places[b + axis]!, places[c + axis]!)
    }
  }
  const order = new Uint32Array(count)
  for (let face = 0; face < count; face++) order[face] = face
  const nodes = new Float32Array(Math.max(1, count * 2) * NODE)
  const links = new Uint32Array(nodes.buffer)
  const bins = new Float32Array(BINS * 6)
  const sizes = new Uint32Array(BINS)
  const costs = new Float64Array(BINS)
  const grown = new Float32Array(6)
  const middles = new Float32Array(6)
  const empty = (box: Float32Array, at: number) => {
    box[at] = box[at + 1] = box[at + 2] = Infinity
    box[at + 3] = box[at + 4] = box[at + 5] = -Infinity
  }
  const join = (box: Float32Array, at: number, other: Float32Array, from: number) => {
    if (other[from]! < box[at]!) box[at] = other[from]!
    if (other[from + 1]! < box[at + 1]!) box[at + 1] = other[from + 1]!
    if (other[from + 2]! < box[at + 2]!) box[at + 2] = other[from + 2]!
    if (other[from + 3]! > box[at + 3]!) box[at + 3] = other[from + 3]!
    if (other[from + 4]! > box[at + 4]!) box[at + 4] = other[from + 4]!
    if (other[from + 5]! > box[at + 5]!) box[at + 5] = other[from + 5]!
  }
  const surface = (box: Float32Array) => {
    const x = box[3]! - box[0]!
    const y = box[4]! - box[1]!
    const z = box[5]! - box[2]!
    return x < 0 ? 0 : x * y + y * z + z * x
  }
  const total = new Float32Array(6)
  const open = new Uint32Array(DEEPEST * 6)
  let waiting = 3
  open[2] = count
  let used = 1
  while (waiting) {
    waiting -= 3
    const at = open[waiting]! * NODE
    const first = open[waiting + 1]!
    const length = open[waiting + 2]!
    empty(total, 0)
    empty(middles, 0)
    for (let index = first; index < first + length; index++) {
      const from = order[index]! * 6
      join(total, 0, boxes, from)
      for (let axis = 0; axis < 3; axis++) {
        const middle = boxes[from + axis]! + boxes[from + 3 + axis]!
        if (middle < middles[axis]!) middles[axis] = middle
        if (middle > middles[axis + 3]!) middles[axis + 3] = middle
      }
    }
    for (let axis = 0; axis < 3; axis++) {
      nodes[at + axis] = total[axis]!
      nodes[at + 4 + axis] = total[axis + 3]!
    }
    let axis = 0
    if (middles[4]! - middles[1]! > middles[3]! - middles[0]!) axis = 1
    if (middles[5]! - middles[2]! > middles[axis + 3]! - middles[axis]!) axis = 2
    const least = middles[axis]!
    const spread = middles[axis + 3]! - least
    if (length <= LEAF || !(spread > 0)) {
      links[at + 3] = first
      links[at + 7] = length
      continue
    }
    const scale = (BINS * 0.9999) / spread
    sizes.fill(0)
    for (let bin = 0; bin < BINS; bin++) empty(bins, bin * 6)
    for (let index = first; index < first + length; index++) {
      const from = order[index]! * 6
      const bin = ((boxes[from + axis]! + boxes[from + 3 + axis]! - least) * scale) | 0
      sizes[bin]!++
      join(bins, bin * 6, boxes, from)
    }
    empty(grown, 0)
    let counted = 0
    for (let bin = BINS - 1; bin > 0; bin--) {
      join(grown, 0, bins, bin * 6)
      counted += sizes[bin]!
      costs[bin] = surface(grown) * counted
    }
    empty(grown, 0)
    counted = 0
    let best = Infinity
    let cut = 1
    for (let bin = 1; bin < BINS; bin++) {
      join(grown, 0, bins, bin * 6 - 6)
      counted += sizes[bin - 1]!
      const cost = surface(grown) * counted + costs[bin]!
      if (counted > 0 && counted < length && cost < best) {
        best = cost
        cut = bin
      }
    }
    let left = first
    let end = first + length - 1
    while (left <= end) {
      const face = order[left]!
      if ((((boxes[face * 6 + axis]! + boxes[face * 6 + 3 + axis]! - least) * scale) | 0) < cut) left++
      else {
        order[left] = order[end]!
        order[end--] = face
      }
    }
    if (left === first || left === first + length) left = first + (length >> 1)
    links[at + 3] = used
    links[at + 7] = 0
    open[waiting] = used
    open[waiting + 1] = first
    open[waiting + 2] = left - first
    open[waiting + 3] = used + 1
    open[waiting + 4] = left
    open[waiting + 5] = first + length - left
    if (left - first < first + length - left) {
      open.copyWithin(waiting + 6, waiting, waiting + 3)
      open.copyWithin(waiting, waiting + 3, waiting + 9)
    }
    waiting += 6
    used += 2
  }
  const triangles = new Float32Array(count * TRIANGLE)
  for (let index = 0; index < count; index++) {
    const face = order[index]! * 3
    const a = corners[face]! * 3
    const b = corners[face + 1]! * 3
    const c = corners[face + 2]! * 3
    for (let axis = 0; axis < 3; axis++) {
      triangles[index * TRIANGLE + axis] = places[a + axis]!
      triangles[index * TRIANGLE + 3 + axis] = places[b + axis]! - places[a + axis]!
      triangles[index * TRIANGLE + 6 + axis] = places[c + axis]! - places[a + axis]!
    }
  }
  return { nodes: nodes.slice(0, used * NODE), triangles }
}

function enter(nodes: Float32Array, at: number, x: number, y: number, z: number, ix: number, iy: number, iz: number, far: number): number {
  const x1 = (nodes[at]! - x) * ix
  const x2 = (nodes[at + 4]! - x) * ix
  const y1 = (nodes[at + 1]! - y) * iy
  const y2 = (nodes[at + 5]! - y) * iy
  const z1 = (nodes[at + 2]! - z) * iz
  const z2 = (nodes[at + 6]! - z) * iz
  let from = x1 < x2 ? x1 : x2
  let to = x1 < x2 ? x2 : x1
  const y3 = y1 < y2 ? y1 : y2
  const y4 = y1 < y2 ? y2 : y1
  if (y3 > from) from = y3
  if (y4 < to) to = y4
  const z3 = z1 < z2 ? z1 : z2
  const z4 = z1 < z2 ? z2 : z1
  if (z3 > from) from = z3
  if (z4 < to) to = z4
  if (from < 0) from = 0
  if (far < to) to = far
  return from <= to ? from : Infinity
}

export class Rays {
  private readonly nodes: Float32Array
  private readonly links: Uint32Array
  private readonly triangles: Float32Array
  private readonly stack = new Uint32Array(DEEPEST)
  private readonly depths = new Float64Array(DEEPEST)
  private face = -1

  constructor({ nodes, triangles }: RayData) {
    this.nodes = nodes
    this.links = new Uint32Array(nodes.buffer, nodes.byteOffset, nodes.length)
    this.triangles = triangles
  }

  private trace(x: number, y: number, z: number, dx: number, dy: number, dz: number, far: number, any: boolean): number {
    const nodes = this.nodes
    const links = this.links
    const triangles = this.triangles
    const stack = this.stack
    const depths = this.depths
    const ix = 1 / (dx || TINY)
    const iy = 1 / (dy || TINY)
    const iz = 1 / (dz || TINY)
    let nearest = far
    let found = -1
    let top = 0
    let node = 0
    this.face = -1
    if (!triangles.length) return Infinity
    for (;;) {
      const at = node * NODE
      const first = links[at + 3]!
      const length = links[at + 7]!
      if (length) {
        for (let index = first; index < first + length; index++) {
          const from = index * TRIANGLE
          const ax = triangles[from + 3]!
          const ay = triangles[from + 4]!
          const az = triangles[from + 5]!
          const bx = triangles[from + 6]!
          const by = triangles[from + 7]!
          const bz = triangles[from + 8]!
          const px = dy * bz - dz * by
          const py = dz * bx - dx * bz
          const pz = dx * by - dy * bx
          const size = ax * px + ay * py + az * pz
          if (size > -FLAT && size < FLAT) continue
          const part = 1 / size
          const tx = x - triangles[from]!
          const ty = y - triangles[from + 1]!
          const tz = z - triangles[from + 2]!
          const u = (tx * px + ty * py + tz * pz) * part
          if (u < 0 || u > 1) continue
          const qx = ty * az - tz * ay
          const qy = tz * ax - tx * az
          const qz = tx * ay - ty * ax
          const v = (dx * qx + dy * qy + dz * qz) * part
          if (v < 0 || u + v > 1) continue
          const away = (bx * qx + by * qy + bz * qz) * part
          if (away > NEAR && away < nearest) {
            nearest = away
            found = index
            if (any) {
              this.face = found
              return nearest
            }
          }
        }
      } else {
        const one = enter(nodes, first * NODE, x, y, z, ix, iy, iz, nearest)
        const two = enter(nodes, (first + 1) * NODE, x, y, z, ix, iy, iz, nearest)
        const isOneNearer = one <= two
        const near = isOneNearer ? one : two
        const later = isOneNearer ? two : one
        if (later !== Infinity) {
          depths[top] = later
          stack[top++] = isOneNearer ? first + 1 : first
        }
        if (near !== Infinity) {
          node = isOneNearer ? first : first + 1
          continue
        }
      }
      do {
        if (!top) {
          this.face = found
          return found < 0 ? Infinity : nearest
        }
        node = stack[--top]!
      } while (depths[top]! > nearest)
    }
  }

  far(x: number, y: number, z: number, dx: number, dy: number, dz: number, far: number) {
    return this.trace(x, y, z, dx, dy, dz, far, false)
  }

  open(x: number, y: number, z: number, dx: number, dy: number, dz: number, far: number) {
    return this.trace(x, y, z, dx, dy, dz, far, true) === Infinity
  }

  between(from: Point3, to: Point3): boolean {
    return !this.open(from[0], from[1], from[2], to[0] - from[0], to[1] - from[1], to[2] - from[2], 1)
  }

  isBack = false

  normal(dx: number, dy: number, dz: number): Point3 {
    const at = this.face * TRIANGLE
    if (at < 0) return [0, 0, 1]
    const { triangles } = this
    const x = triangles[at + 4]! * triangles[at + 8]! - triangles[at + 5]! * triangles[at + 7]!
    const y = triangles[at + 5]! * triangles[at + 6]! - triangles[at + 3]! * triangles[at + 8]!
    const z = triangles[at + 3]! * triangles[at + 7]! - triangles[at + 4]! * triangles[at + 6]!
    this.isBack = x * dx + y * dy + z * dz > 0
    const length = Math.hypot(x, y, z) * (this.isBack ? -1 : 1) || 1
    return [x / length, y / length, z / length]
  }
}
