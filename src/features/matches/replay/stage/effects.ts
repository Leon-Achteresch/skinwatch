import { CanvasTexture, type DataArrayTexture, Group, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, type MeshStandardMaterial, PlaneGeometry, Quaternion, Vector3 } from 'three'
import type { Point3, Rays } from '../world/rays'
import { type Air, type Around, newAround, thingMaterial } from '../world/shading'
import type { Flight, Pose } from '../decode'
import { Beams } from './beams'
import { modelOf } from './guns'
import { chance, Puffs, type Rgb } from './puffs'
import { type Cell, floorOf, spreadCloud, spreadFire } from './spread'
import type { Story } from './story'

const MARKS = 900
const TRACER = 150
const LONG = 230
const SHOWN = 6
const GROWS = 26
const FADES = 110
const NEVER = 1e9
const DUST: Rgb = [0.92, 0.82, 0.66]
const BLOOD: Rgb = [0.34, 0.03, 0.02]
const FLASH: Rgb = [5.2, 3.4, 1.4]
const WHITE: Rgb = [7, 7, 7.4]
const ORANGE: Rgb = [4.2, 1.6, 0.34]
const NAMES: Record<Flight['kind'], string> = { smoke: 'Rauchgranate', flash: 'Blendgranate', he: 'Splittergranate', fire: 'Brandgranate', decoy: 'Köder' }
const Z = new Vector3(0, 0, 1)

export interface Scenery {
  round: number
  tick: number
  poses: readonly (Pose | null)[]
  muzzleOf: (player: number) => Vector3 | null
  focus: number | null
  eye: Vector3
  isInside: boolean
  isAbove: boolean
}

function holeTexture(): CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 64
  const paint = canvas.getContext('2d')!
  const ring = paint.createRadialGradient(32, 32, 4, 32, 32, 30)
  ring.addColorStop(0, 'rgba(8,7,6,0.98)')
  ring.addColorStop(0.24, 'rgba(14,12,10,0.95)')
  ring.addColorStop(0.36, 'rgba(120,108,92,0.62)')
  ring.addColorStop(0.62, 'rgba(70,62,52,0.3)')
  ring.addColorStop(1, 'rgba(40,36,30,0)')
  paint.fillStyle = ring
  paint.fillRect(0, 0, 64, 64)
  return new CanvasTexture(canvas)
}

export const burstOf = (flight: Flight) => flight.burst ?? flight.path.at(-1)?.[0] ?? NEVER

export class Effects {
  readonly group = new Group()
  readonly bombAt = new Vector3()
  readonly lamp = { at: new Vector3(), power: 0 }
  private readonly puffs: Puffs
  private readonly glows: Puffs
  private readonly beams = new Beams()
  private readonly marks: InstancedMesh<PlaneGeometry, MeshBasicMaterial>
  private readonly markTicks: number[] = []
  private readonly around: Around = newAround()
  private readonly material: MeshStandardMaterial
  private readonly throwns = new Map<Flight, Mesh>()
  private readonly clouds = new Map<Flight, Cell[]>()
  private readonly bomb: Mesh
  private readonly eye = new Vector3()
  private readonly towards = new Vector3()
  private markedRound = -1
  private rays: Rays | null = null

  constructor(air: Air, detail: { value: DataArrayTexture | null }, private readonly story: Story, private readonly lightAt: (x: number, y: number, z: number, into: Around) => void, private readonly sun: Point3) {
    this.puffs = new Puffs(air, detail)
    this.glows = new Puffs(air, detail, 160, false)
    this.material = thingMaterial({}, air, this.around)
    this.marks = new InstancedMesh(new PlaneGeometry(1, 1), new MeshBasicMaterial({ map: holeTexture(), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }), MARKS)
    this.marks.frustumCulled = false
    this.marks.count = 0
    this.bomb = new Mesh(modelOf('Bombe').body, this.material)
    this.bomb.castShadow = this.bomb.receiveShadow = true
    this.bomb.visible = false
    this.group.add(this.marks, this.bomb, this.puffs.mesh, this.glows.mesh, this.beams.mesh)
  }

  setRays(rays: Rays | null) {
    this.rays = rays
    this.markedRound = -1
    this.clouds.clear()
  }

  private mark(round: number) {
    this.markedRound = round
    this.markTicks.length = 0
    const turn = new Quaternion()
    const matrix = new Matrix4()
    for (const { tick, hits } of this.story.shotsIn(round, this.rays)) {
      for (const [index, { at, normal, isWall }] of hits.entries()) {
        if (!isWall || this.markTicks.length >= MARKS) continue
        const size = 2.6 + chance(tick + index * 3.7) * 1.5
        turn.setFromUnitVectors(Z, normal).multiply(new Quaternion().setFromAxisAngle(Z, chance(tick * 1.7 + index) * 6.3))
        matrix.compose(at.clone().addScaledVector(normal, 0.12), turn, new Vector3(size, size, 1))
        this.marks.setMatrixAt(this.markTicks.length, matrix)
        this.markTicks.push(tick)
      }
    }
    this.marks.instanceMatrix.needsUpdate = true
  }

  update(scenery: Scenery) {
    const { round, tick } = scenery
    if (this.markedRound !== round) this.mark(round)
    let count = 0
    while (count < this.markTicks.length && this.markTicks[count]! <= tick) count++
    this.marks.count = count
    this.marks.visible = count > 0 && !scenery.isAbove
    this.puffs.begin(tick)
    this.glows.begin(tick)
    this.eye.copy(scenery.eye)
    this.lamp.power = 0
    this.beams.begin()
    this.shots(scenery)
    this.grenades(scenery)
    this.charge(scenery)
  }

  fogAt({ x, y, z }: Vector3, tick: number): number {
    let most = 0
    for (const flight of this.story.recording.grenades) {
      if (flight.kind !== 'smoke') continue
      const burst = burstOf(flight)
      const until = flight.until ?? burst
      if (tick < burst || tick > until) continue
      const reach = 205 * (1 - Math.exp(-(tick - burst) / GROWS))
      const fade = Math.min(1, (until - tick) / FADES)
      for (const cell of this.clouds.get(flight) ?? []) {
        if (cell.far > reach) continue
        const away = Math.hypot(cell.x - x, cell.y - y, cell.z - z)
        if (away < 58) most = Math.max(most, Math.min(1, (58 - away) / 26) * fade)
      }
    }
    return most
  }

  finish(camera: Parameters<Puffs['end']>[0]) {
    this.puffs.end(camera)
    this.glows.end(camera)
    this.beams.end()
  }

  private glow(x: number, y: number, z: number, size: number, color: Rgb, alpha: number) {
    if (alpha <= 0.01) return
    const way = this.towards.set(x, y, z).sub(this.eye)
    const far = way.length()
    way.divideScalar(far || 1)
    if (this.rays && !this.rays.open(this.eye.x, this.eye.y, this.eye.z, way.x, way.y, way.z, far - 6)) return
    this.glows.add('glow', x, y, z, size, 0, color, alpha, 0)
  }

  private shed(x: number, y: number, z: number, power: number) {
    const away = Math.hypot(x - this.eye.x, y - this.eye.y, z - this.eye.z)
    if (away > 1_600 || power <= this.lamp.power) return
    this.lamp.power = power
    this.lamp.at.set(x, y, z)
  }

  private shots({ round, tick, muzzleOf, focus, isInside }: Scenery) {
    for (const { tick: at, player, facts, eyes, ahead, hits, struck } of this.story.shotsIn(round, this.rays)) {
      const time = tick - at
      if (time < 0) break
      if (time > 30) continue
      const isOwn = isInside && player === focus
      const muzzle = (time < SHOWN && muzzleOf(player)) || eyes.clone().addScaledVector(ahead, 24).addScaledVector(Z, -5)
      if (time < 2.4 && !isOwn && !facts.quiet && facts.hold !== 'zap') {
        this.puffs.add('star', muzzle.x, muzzle.y, muzzle.z, 8 + facts.kick * 2.4, chance(at) * 6, FLASH, 1 - time / 2.6, chance(at + 1))
        this.glow(muzzle.x, muzzle.y, muzzle.z, 34, ORANGE, 0.26 * (1 - time / 2.6))
      }
      if (time < 26 && !isOwn) {
        const rise = muzzle.clone().addScaledVector(ahead, 4 + time * 0.5)
        if (time < SHOWN) this.puffs.add('dust', rise.x, rise.y, rise.z + time * 0.12, 5 + time * 0.5, chance(at) * 6, [0.7, 0.7, 0.72], 0.14 * (1 - time / 26), chance(at + 2))
      }
      const [first] = hits
      if (time < SHOWN && first && facts.hold !== 'zap') {
        const target = struck ?? first.at
        const far = muzzle.distanceTo(target)
        const way = target.clone().sub(muzzle).normalize()
        const head = Math.min(far, TRACER * (time + 0.35))
        const tail = Math.max(isOwn ? 40 : 10, head - LONG)
        if (tail < far) this.beams.add(muzzle.clone().addScaledVector(way, tail), muzzle.clone().addScaledVector(way, head), isOwn ? 0.45 : 0.6, isOwn ? 0.0006 : 0.0009, [1, 0.86, 0.5], (isOwn ? 0.4 : 0.85) * (facts.quiet ? 0.5 : 1))
      }
      if (facts.hold === 'zap' && time < 8 && first) {
        for (let arc = 0; arc < 5; arc++) {
          const end = muzzle.clone().addScaledVector(ahead, 60 + arc * 26)
          this.beams.add(muzzle, end.add(new Vector3(chance(tick + arc) - 0.5, chance(tick * 2 + arc) - 0.5, chance(tick * 3 + arc) - 0.5).multiplyScalar(18)), 0.5, 0.001, [0.6, 0.8, 1], 0.9)
        }
      }
      for (const [index, hit] of hits.entries()) {
        if (!hit.isWall || index > 4) continue
        const { x, y, z } = hit.at.clone().addScaledVector(hit.normal, 2 + time * 0.35)
        if (time < 26) this.puffs.add('dust', x, y, z - time * time * 0.004, 3 + time * 0.55, chance(at + index) * 6, DUST, 0.55 * (1 - time / 26) ** 1.4, chance(at + index * 2))
        if (time < 5) {
          for (let spark = 0; spark < 3; spark++) {
            const out = hit.normal.clone().multiplyScalar(1.6).add(new Vector3(chance(at + spark) - 0.5, chance(at * 2 + spark) - 0.5, chance(at * 3 + spark) - 0.3)).multiplyScalar(2.6)
            const start = hit.at.clone().addScaledVector(out, time)
            this.beams.add(start, start.clone().add(out), 0.16, 0.0007, [1, 0.72, 0.3], 0.8 * (1 - time / 5))
          }
        }
      }
      if (struck && time < 20) {
        for (let drop = 0; drop < 3; drop++) {
          const out = ahead.clone().multiplyScalar(-0.35 + drop * 0.5)
          this.puffs.add('dust', struck.x + out.x * time * 0.7, struck.y + out.y * time * 0.7, struck.z + (chance(at + drop) - 0.4) * time * 0.3 - time * time * 0.012, 2.6 + time * 0.36, chance(at + drop) * 6, BLOOD, 0.8 * (1 - time / 20), chance(at * 3 + drop))
        }
      }
    }
  }

  private thrown(flight: Flight): Mesh {
    let mesh = this.throwns.get(flight)
    if (!mesh) {
      const side = flight.by === null ? 't' : (this.story.report.rounds.find(({ end }) => end + 640 > flight.path[0]![0])?.sides[this.story.report.players[flight.by]!.team] ?? 't')
      mesh = new Mesh(modelOf(flight.kind === 'fire' && side === 't' ? 'Flasche' : NAMES[flight.kind]).body, this.material)
      mesh.castShadow = true
      this.throwns.set(flight, mesh)
      this.group.add(mesh)
    }
    return mesh
  }

  private cellsOf(flight: Flight, x: number, y: number, z: number): Cell[] {
    let cells = this.clouds.get(flight)
    if (!cells) {
      cells = flight.kind === 'smoke' ? spreadCloud(x, y, z, this.rays) : spreadFire(x, y, z, this.rays)
      this.clouds.set(flight, cells)
    }
    return cells
  }

  private grenades({ tick, isAbove }: Scenery) {
    for (const flight of this.story.recording.grenades) {
      const { kind, path } = flight
      const start = path[0]?.[0]
      const burst = burstOf(flight)
      const until = Math.max(flight.until ?? burst, burst + 90)
      const isThere = start !== undefined && tick >= start && tick <= until + 20
      const known = this.throwns.get(flight)
      if (!isThere) {
        if (known) known.visible = false
        continue
      }
      const next = path.findIndex(([at]) => at > tick)
      const last = path[next === -1 ? path.length - 1 : Math.max(0, next - 1)]!
      const then = next === -1 ? last : path[next]!
      const part = then[0] > last[0] ? (tick - last[0]) / (then[0] - last[0]) : 0
      const [x, y, z] = [1, 2, 3].map((axis) => last[axis]! + (then[axis]! - last[axis]!) * part) as [number, number, number]
      const mesh = this.thrown(flight)
      mesh.visible = tick < burst || (kind === 'smoke' && tick < until) || (kind === 'decoy' && tick < until)
      if (mesh.visible) {
        const spin = Math.min(tick, burst) - start
        mesh.position.set(x, y, z + 1.6)
        mesh.rotation.set(spin * 0.19, spin * 0.13, spin * 0.07)
        if (tick >= burst) mesh.rotation.set(1.57, 0, start)
        mesh.scale.setScalar(isAbove ? 3 : 1.25)
      }
      if (isAbove && tick < burst + 60) {
        for (let index = 1; index < path.length; index++) {
          const [one, two] = [path[index - 1]!, path[index]!]
          if (two[0] > tick) break
          this.beams.add(new Vector3(one[1], one[2], one[3]), new Vector3(two[1], two[2], two[3]), 1.4, 0.0012, [0.9, 0.95, 0.8], 0.4)
        }
      }
      if (tick < burst) continue
      const time = tick - burst
      if (kind === 'smoke') this.cloud(flight, x, y, z, time, until - tick)
      else if (kind === 'fire') this.fire(flight, x, y, z, time, until - tick, tick)
      else if (kind === 'flash') this.flash(x, y, z, time)
      else if (kind === 'he') this.blast(x, y, z, time, 1, burst)
      else if (kind === 'decoy' && Math.floor(tick / 23 + chance(burst) * 9) % 3 === 0 && tick % 23 < 3) this.puffs.add('star', x, y, z + 5, 10, tick, FLASH, 0.9, chance(tick))
    }
  }

  private cloud(flight: Flight, x: number, y: number, z: number, time: number, left: number) {
    const reach = 205 * (1 - Math.exp(-time / GROWS))
    const fade = Math.min(1, Math.max(0, left / FADES))
    const cells = this.cellsOf(flight, x, y, z)
    const [sx, sy, sz] = this.sun
    for (const [index, cell] of cells.entries()) {
      const grown = Math.min(1, Math.max(0, (reach - cell.far) / 60))
      if (!grown) continue
      const seed = chance(index * 1.31 + x)
      const drift = Math.sin(time * 0.012 + seed * 6) * 5
      const rim = 1 - Math.max(0, cell.far - 126) / 100
      const bright = 0.98 + ((cell.x - x) * sx + (cell.y - y) * sy + (cell.z - z - 40) * sz) / 760
      this.puffs.add('smoke', cell.x + (seed - 0.5) * 16 + drift, cell.y + (chance(index * 2.7 + y) - 0.5) * 16 - drift * 0.6, cell.z + (chance(index * 3.3) - 0.5) * 12, (46 + seed * 14) * (0.55 + grown * 0.45), seed * 6.28 + time * 0.0016 * (seed - 0.5), [bright, bright * 1.01, bright * 1.04], grown * 0.95 * rim * fade ** 1.5, seed)
    }
  }

  private fire(flight: Flight, x: number, y: number, z: number, time: number, left: number, tick: number) {
    const reach = 40 + time * 3.4
    const strong = Math.min(1, Math.max(0, left / 60))
    this.shed(x, y, z + 40, strong * 620 * Math.min(1, reach / 120) * (0.86 + 0.14 * Math.sin(tick * 0.4) * Math.sin(tick * 0.27)))
    if (time < 14) this.glow(x, y, z + 14, 150 * (1 - time / 14), ORANGE, 0.8)
    for (const [index, cell] of this.cellsOf(flight, x, y, z).entries()) {
      if (cell.far > reach || !strong) continue
      const seed = chance(index * 1.71 + x)
      const flicker = 0.78 + 0.34 * Math.sin(tick * 0.31 + seed * 40) * Math.sin(tick * 0.13 + seed * 17)
      const size = (26 + seed * 20) * (1.12 - cell.far / 260) * strong * flicker * Math.min(1, (reach - cell.far) / 26 + 0.3)
      for (const side of [0, 1]) {
        const [dx, dy] = [(chance(index + side * 7.7) - 0.5) * 28, (chance(index * 2 + side * 3.1) - 0.5) * 28]
        this.puffs.add('flame', cell.x + dx, cell.y + dy, cell.z + size * 0.86 - 2, size * (1 - side * 0.24), 0, [1, 1, 1], 0.94, seed + side * 0.37)
      }
      if (index % 3 === 0) this.glow(cell.x, cell.y, cell.z + 6, 52, ORANGE, 0.12 * strong * flicker)
      if (index % 5 === 0) {
        const rise = (tick * 0.7 + seed * 90) % 90
        this.puffs.add('smoke', cell.x, cell.y, cell.z + 26 + rise, 15 + rise * 0.24, seed * 6, [0.2, 0.19, 0.18], 0.3 * strong * (1 - rise / 90), seed)
      }
    }
  }

  private flash(x: number, y: number, z: number, time: number) {
    if (time < 12) this.shed(x, y, z + 20, 16_000 * (1 - time / 12))
    if (time < 9) {
      this.glow(x, y, z + 6, 420 * (1 - time / 9), WHITE, 1)
      this.puffs.add('star', x, y, z + 6, 120 * (1 - time / 9), time, WHITE, 1, 0.4)
    }
    if (time > 6) for (let wisp = 0; wisp < 5; wisp++) this.puffs.add('smoke', x + (chance(x + wisp) - 0.5) * (10 + time * 0.6), y + (chance(y + wisp) - 0.5) * (10 + time * 0.6), z + 6 + time * 0.22, 12 + time * 0.3, wisp, [0.95, 0.95, 0.97], 0.4 * Math.max(0, 1 - time / 80), chance(wisp))
  }

  private blast(x: number, y: number, z: number, time: number, scale: number, seed: number) {
    const last = 100 * (0.6 + scale * 0.4)
    if (time < 0 || time > last) return
    const slow = Math.sqrt(scale)
    const hot = 15 * slow
    const left = 1 - time / hot
    if (left > 0) this.shed(x, y, z + 30 * scale, 9_000 * scale * left)
    if (left > 0.4) this.glow(x, y, z + 14 * scale, 210 * scale * (0.4 + left * 0.6), ORANGE, 0.42 * (left - 0.4) / 0.6)
    if (time < 4) this.puffs.add('star', x, y, z + 12 * scale, 80 * scale, seed, FLASH, 1 - time / 4, 0.3)
    for (let piece = 0; piece < 22; piece++) {
      const [turn, b, c] = [chance(seed + piece) * 6.283, chance(seed * 1.3 + piece), chance(seed * 2 + piece)]
      const out = (1 - Math.exp(-time / (7 * slow))) * (12 + b * 74) * scale
      const rise = (1 - Math.exp(-time / (9 * slow))) * (6 + c * (92 - b * 50)) * scale + time * 0.34 * slow
      const size = (17 + (1 - b) * 17) * scale * (1.2 - Math.exp(-time / (4 * slow))) + time * 0.24 * slow
      this.puffs.add('blaze', x + Math.cos(turn) * out, y + Math.sin(turn) * out, z + 8 + rise, size, turn + time * 0.005 * (b - 0.5), [Math.max(0, 1 - time / (hot * (0.8 + c * 0.9))), 0.3 + b * 0.16, 0], 0.94 * (1 - time / last) ** 1.3, b)
    }
    for (let piece = 0; piece < 16; piece++) {
      const [turn, b] = [((piece + chance(seed + piece * 3.1)) / 16) * 6.283, chance(seed * 4.7 + piece)]
      const out = (1 - Math.exp(-time / (12 * slow))) * (92 + b * 40) * scale
      this.puffs.add('dust', x + Math.cos(turn) * out, y + Math.sin(turn) * out, z + 7 + time * 0.1, (13 + b * 7) * slow * scale ** 0.4 + time * 0.3, turn, DUST, 0.5 * Math.max(0, 1 - time / (last * 0.7)) ** 1.6, b)
    }
    if (time < 22) {
      for (let spark = 0; spark < 26; spark++) {
        const way = new Vector3(chance(seed + spark * 1.1) - 0.5, chance(seed + spark * 2.3) - 0.5, chance(seed + spark * 3.7) * 0.75).normalize()
        const far = time * (8 + chance(spark) * 11) * slow
        const spot = new Vector3(x, y, z + 6 - time * time * 0.03 * slow).addScaledVector(way, far)
        this.beams.add(spot, spot.clone().addScaledVector(way, 20 * slow), 0.5 * slow, 0.0008, [1, 0.62, 0.24], 1 - time / 22)
      }
    }
  }

  private charge({ round, tick, isAbove }: Scenery) {
    const state = this.story.bombIn(round, tick)
    const { end, reason, planted } = this.story.report.rounds[round] ?? { end: 0, reason: 'other', planted: null }
    const hasBlown = reason === 'exploded' && tick >= end
    this.bomb.visible = !!state && state.kind !== 'carried' && !hasBlown
    if (!state || state.kind === 'carried') return
    const { at } = state
    const low = floorOf(this.rays, at.x, at.y, at.z + 20) ?? at.z
    this.bombAt.set(at.x, at.y, low)
    if (hasBlown) {
      const time = tick - end
      this.blast(at.x, at.y, low, time * 1.1, 6.2, end)
      this.blast(at.x + 170, at.y - 110, low + 60, (time - 4) * 1.1, 4, end + 1)
      this.blast(at.x - 150, at.y + 130, low + 110, (time - 7) * 1.1, 4, end + 2)
      return
    }
    this.lightAt(at.x, at.y, low + 20, this.around)
    this.bomb.position.set(at.x, at.y, low + 1.5)
    this.bomb.rotation.set(0, 0, chance(round) * 6)
    this.bomb.scale.setScalar(isAbove ? 2.4 : 1.35)
    if (state.kind !== 'planted' || planted === null || state.isOver) return
    const beat = beepSince(tick - planted)
    if (beat < 8) this.glow(at.x, at.y, low + 7, 20 + (isAbove ? 60 : 0), [6, 0.3, 0.2], 1 - beat / 8)
  }

  dispose() {
    this.puffs.dispose()
    this.glows.dispose()
    this.beams.dispose()
    this.marks.material.map?.dispose()
    this.marks.material.dispose()
    this.marks.dispose()
    this.material.dispose()
  }
}

const FUSE = 40 * 64

export function beepAt(index: number): number {
  let at = 0
  for (let beep = 0; beep < index; beep++) at += beepGap(at)
  return at
}

const beepGap = (since: number) => Math.max(9, 64 * (1.05 - Math.min(1, since / FUSE) ** 0.7 * 0.93))

export function beepSince(since: number): number {
  let at = 0
  while (at + beepGap(at) <= since && at < FUSE) at += beepGap(at)
  return since - at
}
