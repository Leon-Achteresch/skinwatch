import { CanvasTexture, Color, type DataArrayTexture, Group, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, type MeshStandardMaterial, PlaneGeometry, Quaternion, SRGBColorSpace, Vector3 } from 'three'
import type { Point3, Rays } from '../world/rays'
import { type Air, type Around, newAround, thingMaterial } from '../world/shading'
import type { Flight, Pose } from '../decode'
import { Blasts, type Powder } from '../original/blast'
import { Carpet, type Ground } from '../original/ground'
import { Beams } from './beams'
import { chance } from './chance'
import { Cloud, type Light, type Puff } from './cloud'
import { type Facts, modelOf } from './guns'
import { smooth } from './posture'
import { type Behind, Puffs, type Rgb } from './puffs'
import { grownBy, type Hole, leftOf, type Smokes } from './smoke'
import { type Cell, floorOf, spreadFire } from './spread'
import type { Hit, Story } from './story'

const MARKS = 900
const HOLE = 96
const BURNS = 720
const BURNT = 640
const TRACER = 150
const LONG = 110
const EACH = 3
const FLARE = 2.4
const DUSTY = 24
const CHIPS = 5
const SKYWARD = 8_000
const SHOWN = 6
const DENSE = 58
const THICK = 0.034
const [FINE, COARSE] = [26, 38]
const TINTS = { t: new Color(1.08, 0.98, 0.76), ct: new Color(0.79, 0.93, 1.06) } as const
const TUNNEL = [16, 92] as const
const CRATER = [96, 236] as const
const NEARBY = 330
const PELLETS = 3
const NEVER = 1e9
const TICKS = 64
const READY = 32
const SPREADS = 3.4
const SMOKING = 200
const LIT = 5
const GLOWING = 0.125
const BOOM = [[0, 3.4, 0, 25], [170, 3, 5, 51]] as const
const SHOCK = 24
const SOOT: Rgb = [0.03, 0.028, 0.026]
const DUST: Rgb = [0.92, 0.82, 0.66]
const BLOOD: Rgb = [0.34, 0.03, 0.02]
const STONE: Rgb = [0.3, 0.26, 0.21]
const DARKEST = 0.22
const FLASH: Rgb = [5.2, 3.4, 1.4]
const STREAK: Rgb = [6, 4.2, 1.8]
const GUNSMOKE: Rgb = [0.7, 0.7, 0.72]
const POP = 16
const WARM: Rgb = [9, 6.2, 5.2]
const ORANGE: Rgb = [4.2, 1.6, 0.34]
const NAMES: Record<Flight['kind'], string> = { smoke: 'Rauchgranate', flash: 'Blendgranate', he: 'Splittergranate', fire: 'Brandgranate', decoy: 'Köder' }
const Z = new Vector3(0, 0, 1)

interface Standing {
  cloud: Cloud
  reach: number
  left: number
}

const slowed = (time: number) => Math.min(time, SHOCK) / 2 + Math.max(0, time - SHOCK) / 4.4

export interface Scenery {
  round: number
  tick: number
  poses: readonly (Pose | null)[]
  burning: ReadonlySet<number>
  muzzleOf: (player: number) => Vector3 | null
  focus: number | null
  eye: Vector3
  isInside: boolean
  isAbove: boolean
  isDeep: boolean
}

function soot(): CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 128
  const paint = canvas.getContext('2d')!
  for (let spot = 0; spot < 90; spot++) {
    const [turn, out, size] = [chance(spot) * 6.283, chance(spot * 1.7) ** 0.7 * 40, 8 + chance(spot * 2.9) * 16]
    const [x, y] = [64 + Math.cos(turn) * out, 64 + Math.sin(turn) * out]
    const blot = paint.createRadialGradient(x, y, 0, x, y, size)
    blot.addColorStop(0, 'rgba(10,8,7,0.1)')
    blot.addColorStop(1, 'rgba(10,8,7,0)')
    paint.fillStyle = blot
    paint.fillRect(0, 0, 128, 128)
  }
  return new CanvasTexture(canvas)
}

function roughEdge(seed: number) {
  const waves = Array.from({ length: 9 }, (_, wave) => [wave + 2, chance(seed + wave) * 6.3, (chance(seed * 1.7 + wave) - 0.2) / (wave + 2)] as const)
  return (turn: number) => waves.reduce((sum, [many, from, strong]) => sum + Math.sin(turn * many + from) * strong, 0)
}

function holeTexture(): CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = HOLE
  const paint = canvas.getContext('2d')!
  const picture = paint.createImageData(HOLE, HOLE)
  const [chipped, sunken, core] = [roughEdge(3), roughEdge(23), roughEdge(11)]
  for (let spot = 0; spot < HOLE * HOLE; spot++) {
    const across = (((spot % HOLE) + 0.5) / HOLE) * 2 - 1
    const up = ((Math.floor(spot / HOLE) + 0.5) / HOLE) * 2 - 1
    const far = Math.hypot(across, up)
    const turn = Math.atan2(up, across)
    const grain = chance(spot * 1.31) - 0.5
    const edge = 0.56 + chipped(turn) * 0.3 + grain * 0.02
    const slope = 0.34 + sunken(turn) * 0.16
    const middle = 0.17 + core(turn) * 0.09
    const chip = 1 - smooth(edge - 0.03, edge + 0.03, far)
    const deep = 1 - smooth(middle - 0.03, middle + 0.05, far)
    const plaster = 0.8 - (1 - smooth(slope - 0.12, slope + 0.1, far)) * 0.34 - smooth(edge - 0.16, edge - 0.02, far) * chip * 0.12 + grain * 0.12
    const tone = (plaster + (0.05 - plaster) * deep) * 255
    const dust = Math.max(0, 1 - far) ** 1.6 * (0.36 + grain * 0.21)
    picture.data.set([tone, tone * 0.95, tone * 0.88, Math.max(chip * 0.96, dust) * 255], spot * 4)
  }
  paint.putImageData(picture, 0, 0)
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  texture.anisotropy = 8
  return texture
}

export const isTraced = ({ hold, quiet, spare, gap }: Facts, order: number) => !quiet && (hold === 'pistol' || spare < 40 || spare > 150 || gap > 8 || order % EACH === 0)

export const burstOf = (flight: Flight) => flight.burst ?? flight.path.at(-1)?.[0] ?? NEVER

export class Effects {
  readonly group = new Group()
  readonly front = new Group()
  readonly bombAt = new Vector3()
  readonly lamp = { at: new Vector3(), power: 0 }
  private readonly puffs: Puffs
  private readonly glows: Puffs
  private readonly beams = new Beams()
  private readonly marks: InstancedMesh<PlaneGeometry, MeshBasicMaterial>
  private readonly markTicks: number[] = []
  private readonly burns: InstancedMesh<PlaneGeometry, MeshBasicMaterial>
  private readonly around: Around = newAround()
  private readonly local: Around = newAround()
  private readonly material: MeshStandardMaterial
  private readonly throwns = new Map<Flight, Mesh>()
  private readonly clouds = new Map<Flight, Cloud>()
  private readonly fires = new Map<Flight, Cell[]>()
  private readonly dims = new WeakMap<Puff, number>()
  private readonly bomb: Mesh
  private readonly eye = new Vector3()
  private readonly towards = new Vector3()
  private readonly middle = new Vector3()
  private readonly turned = new Matrix4()
  private tick = 0
  private markedRound = -1
  private rays: Rays | null = null
  private isDeep = false
  private seen: { tick: number; known: number; list: readonly Standing[] } = { tick: NaN, known: 0, list: [] }
  private carpet: Carpet | null = null
  private blasts: Blasts | null = null

  constructor(air: Air, detail: { value: DataArrayTexture | null }, private readonly story: Story, private readonly lightAt: (x: number, y: number, z: number, into: Around) => void, private readonly sun: Point3, private readonly behind: Behind, readonly smoke: Smokes | null) {
    this.puffs = new Puffs(air, detail, undefined, true, behind)
    this.glows = new Puffs(air, detail, 160, false)
    this.material = thingMaterial({}, air, this.around)
    this.marks = new InstancedMesh(new PlaneGeometry(1, 1), new MeshBasicMaterial({ map: holeTexture(), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }), MARKS)
    this.marks.frustumCulled = false
    this.marks.count = 0
    this.burns = new InstancedMesh(new PlaneGeometry(1, 1), new MeshBasicMaterial({ map: soot(), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), BURNS)
    this.burns.frustumCulled = false
    this.burns.count = 0
    this.bomb = new Mesh(modelOf('Bombe').body, this.material)
    this.bomb.castShadow = this.bomb.receiveShadow = true
    this.bomb.visible = false
    this.group.add(this.burns, this.marks, this.bomb)
    if (smoke) this.front.add(smoke.sheet)
    this.front.add(this.puffs.mesh, this.glows.mesh, this.beams.mesh)
  }

  kindle(ground: Ground, share: number, isDeep: boolean): boolean {
    const away = (isDeep && this.smoke?.depth) || null
    if (this.carpet?.away === away) return false
    this.quench()
    const { mesh } = (this.carpet = new Carpet(ground, this.behind, away, share)).flames
    if (away) this.smoke!.host(mesh)
    else this.front.add(mesh)
    return true
  }

  arm(powder: Powder): boolean {
    if (this.blasts) return false
    this.blasts = new Blasts(powder, this.behind)
    this.front.add(this.blasts.flames.mesh)
    return true
  }

  private quench() {
    if (!this.carpet) return
    this.smoke?.host(null)
    this.front.remove(this.carpet.flames.mesh)
    this.carpet.dispose()
    this.carpet = null
  }

  setRays(rays: Rays | null) {
    this.rays = rays
    this.markedRound = -1
    this.clouds.clear()
    this.seen = { tick: NaN, known: 0, list: [] }
    this.fires.clear()
    this.smoke?.clear()
  }

  private mark(round: number) {
    this.markedRound = round
    this.markTicks.length = 0
    const turn = new Quaternion()
    const matrix = new Matrix4()
    const tone = new Color()
    for (const { tick, hits } of this.story.shotsIn(round, this.rays)) {
      for (const [index, hit] of hits.entries()) {
        const { at, normal, isWall } = hit
        if (!isWall || this.markTicks.length >= MARKS) continue
        this.marks.setColorAt(this.markTicks.length, tone.setScalar(this.dimOf(hit)))
        const size = 3.8 + chance(tick + index * 3.7) * 2.2
        turn.setFromUnitVectors(Z, normal).multiply(new Quaternion().setFromAxisAngle(Z, chance(tick * 1.7 + index) * 6.3))
        matrix.compose(at.clone().addScaledVector(normal, 0.12), turn, new Vector3(size, size, 1))
        this.marks.setMatrixAt(this.markTicks.length, matrix)
        this.markTicks.push(tick)
      }
    }
    this.marks.instanceMatrix.needsUpdate = true
    if (this.marks.instanceColor) this.marks.instanceColor.needsUpdate = true
  }

  update(scenery: Scenery) {
    const { round, tick } = scenery
    if (this.markedRound !== round) this.mark(round)
    let count = 0
    while (count < this.markTicks.length && this.markTicks[count]! <= tick) count++
    this.marks.count = count
    this.marks.visible = count > 0 && !scenery.isAbove
    this.burns.count = 0
    this.puffs.begin(tick)
    this.glows.begin(tick)
    this.carpet?.begin()
    this.blasts?.begin()
    this.eye.copy(scenery.eye)
    this.tick = tick
    this.isDeep = scenery.isDeep
    this.smoke?.begin()
    this.lamp.power = 0
    this.beams.begin()
    this.shots(scenery)
    this.grenades(scenery)
    this.charge(scenery)
  }

  private smokesAt(tick: number): readonly Standing[] {
    const { seen, clouds } = this
    if (seen.tick === tick && seen.known === clouds.size) return seen.list
    const list: Standing[] = []
    for (const [flight, cloud] of clouds) {
      const burst = burstOf(flight)
      const until = flight.until ?? burst
      if (tick >= burst && tick <= until) list.push({ cloud, reach: grownBy(cloud, tick - burst), left: leftOf(until - tick) })
    }
    this.seen = { tick, known: clouds.size, list }
    return list
  }

  isThere(tick: number, ...kinds: Flight['kind'][]): boolean {
    return this.story.recording.grenades.some((flight) => kinds.includes(flight.kind) && tick >= burstOf(flight) && tick <= (flight.until ?? 0))
  }

  fogAt(eye: Vector3, tick: number): number {
    if (this.isDeep) return 0
    let most = 0
    for (const { cloud, reach, left } of this.smokesAt(tick)) {
      for (const { x, y, z, far } of cloud.puffs) {
        const away = (x - eye.x) ** 2 + (y - eye.y) ** 2 + (z - eye.z) ** 2
        if (far <= reach && away < DENSE ** 2) most = Math.max(most, Math.min(1, (DENSE - Math.sqrt(away)) / 26) * left)
      }
    }
    return most
  }

  clearTo(x: number, y: number, z: number, eye: Vector3 = this.eye, tick = this.tick): number {
    const smokes = this.smokesAt(tick)
    if (!smokes.length) return 1
    const way = this.middle.set(x, y, z).sub(eye)
    const long = way.length()
    way.divideScalar(long || 1)
    let thick = 0
    for (const { cloud, reach, left } of smokes) thick += cloud.thickness(eye, way, long, reach) * left
    return Math.exp(-thick * THICK)
  }

  private readonly clearHere = (x: number, y: number, z: number) => this.clearTo(x, y, z)

  private singe(cells: readonly Cell[], time: number, reach: number) {
    const strong = smooth(0, 60, time) * (1 - smooth(BURNT * 0.55, BURNT, time))
    if (strong <= 0) return
    for (const [index, { x, y, z, far }] of cells.entries()) {
      if (far > reach || this.burns.count >= BURNS) continue
      const seed = chance(index * 3.7 + x)
      this.turned.makeRotationZ(seed * 6.283).scale(this.middle.setScalar((70 + seed * 34) * (0.55 + 0.45 * strong))).setPosition(x, y, z + 0.4)
      this.burns.setMatrixAt(this.burns.count++, this.turned)
    }
    this.burns.instanceMatrix.needsUpdate = true
  }

  finish(camera: Parameters<Puffs['end']>[0]) {
    if (this.isDeep && this.smokesAt(this.tick).length) this.puffs.veil(this.clearHere)
    this.puffs.end(camera)
    this.glows.end(camera)
    this.carpet?.end()
    this.blasts?.end()
    this.beams.end()
  }

  private glow(x: number, y: number, z: number, size: number, color: Rgb, alpha: number) {
    if (alpha <= 0.01) return
    const way = this.towards.set(x, y, z).sub(this.eye)
    const far = way.length()
    way.divideScalar(far || 1)
    if (this.rays && !this.rays.open(this.eye.x, this.eye.y, this.eye.z, way.x, way.y, way.z, far - 6)) return
    this.glows.add('glow', x, y, z, size, 0, color, alpha * this.clearTo(x, y, z), 0)
  }

  private shed(x: number, y: number, z: number, power: number) {
    const away = Math.hypot(x - this.eye.x, y - this.eye.y, z - this.eye.z)
    if (away > 1_600 || power <= this.lamp.power) return
    this.lamp.power = power
    this.lamp.at.set(x, y, z)
  }

  private dimAt(x: number, y: number, z: number): number {
    this.lightAt(x, y, z, this.local)
    const { r, g, b } = this.local.uAbove.value
    const [sx, sy, sz] = this.sun
    const isSunny = !this.rays || this.rays.open(x, y, z, sx, sy, sz, SKYWARD)
    return Math.min(1, Math.max(DARKEST, (0.3 * r + 0.55 * g + 0.15 * b) * 0.62 + (isSunny ? 0.45 : 0)))
  }

  private dimOf(hit: Hit): number {
    const { x, y, z } = hit.normal
    return (hit.dim ??= this.dimAt(hit.at.x + x * 6, hit.at.y + y * 6, hit.at.z + z * 6))
  }

  private flare(muzzle: Vector3, ahead: Vector3, kick: number, bright: number, seed: number) {
    const { x, y, z } = muzzle
    const size = 4.6 + kick * 1.4
    this.puffs.add('star', x, y, z, size, chance(seed) * 6.3, FLASH, bright, chance(seed + 1))
    this.beams.flame(muzzle, muzzle.clone().addScaledVector(ahead, size * (2.4 + chance(seed + 2))), size * 0.5, FLASH, bright)
    this.glow(x, y, z, size * 3, ORANGE, 0.16 * bright)
  }

  private crater(hit: Hit, time: number, seed: number) {
    if (time > DUSTY + 8) return
    const { at, normal } = hit
    const dim = this.dimOf(hit)
    const [dust, stone] = [DUST, STONE].map((tone) => tone.map((part) => part * dim)) as unknown as [Rgb, Rgb]
    const left = 1 - time / DUSTY
    const spread = 1 - Math.exp(-time / 5)
    for (let puff = 0; left > 0 && puff < 5; puff++) {
      const [a, b, c] = [chance(seed + puff * 1.7) - 0.5, chance(seed * 1.3 + puff) - 0.5, chance(seed * 2.1 + puff) - 0.5]
      const out = (puff < 2 ? 14 - puff * 5 : 4.5) * spread
      const side = (puff < 2 ? 3 : 10) * spread
      this.puffs.add('dust', at.x + normal.x * out + a * side, at.y + normal.y * out + b * side, at.z + normal.z * out + c * side - time * time * 0.004, 1.4 + spread * (3 + puff * 0.8) + time * 0.1, seed + puff * 2.1, dust, 0.62 * left ** 1.5, chance(seed + puff * 5.3))
    }
    for (let chip = 0; chip < CHIPS; chip++) {
      const way = [0, 1, 2].map((axis) => normal.getComponent(axis) * 1.1 + (chance(seed * 3.1 + chip * 7 + axis) - 0.5) * 1.5) as [number, number, number]
      const speed = 1 + chance(seed + chip * 9.1) * 1.4
      this.puffs.add('dust', at.x + way[0] * time * speed, at.y + way[1] * time * speed, at.z + way[2] * time * speed - time * time * 0.045, 0.3 + chance(seed + chip) * 0.34, seed + time * 0.3, stone, 1 - (time / (DUSTY + 8)) ** 3, chance(chip))
    }
  }

  private shots({ round, tick, burning, muzzleOf, focus, isInside }: Scenery) {
    for (const { tick: at, player, facts, eyes, ahead, hits, struck, order } of this.story.shotsIn(round, this.rays)) {
      const time = tick - at
      if (time < 0) break
      if (time > 32) continue
      const isOwn = isInside && player === focus
      const muzzle = (time < SHOWN && muzzleOf(player)) || eyes.clone().addScaledVector(ahead, 24).addScaledVector(Z, -5)
      const isPlain = !isOwn && !burning.has(player)
      if (time < FLARE && isPlain && !facts.quiet && facts.hold !== 'zap') this.flare(muzzle, ahead, facts.kick, 1 - time / 2.6, at)
      if (time < SHOWN && isPlain) {
        const rise = muzzle.clone().addScaledVector(ahead, 4 + time * 0.5)
        this.puffs.add('dust', rise.x, rise.y, rise.z + time * 0.12, 5 + time * 0.5, chance(at) * 6, GUNSMOKE, 0.14 * (1 - time / 26), chance(at + 2))
      }
      const [first] = hits
      if (time < SHOWN && first && facts.hold !== 'zap' && isTraced(facts, order)) {
        const target = struck ?? first.at
        const far = muzzle.distanceTo(target)
        const way = target.clone().sub(muzzle).normalize()
        const head = Math.min(far, TRACER * (time + 0.35))
        const tail = Math.max(isOwn ? 40 : 10, head - LONG)
        const [start, end] = [tail, head].map((at) => muzzle.clone().addScaledVector(way, at)) as [Vector3, Vector3]
        if (tail < far) this.beams.add(start, end, 0.35, isOwn ? 0.0006 : 0.0009, STREAK, (isOwn ? 0.3 : 0.7) * (facts.quiet ? 0.5 : 1) * this.clearTo(end.x, end.y, end.z))
      }
      if (facts.hold === 'zap' && time < 8 && first) {
        for (let arc = 0; arc < 5; arc++) {
          const end = muzzle.clone().addScaledVector(ahead, 60 + arc * 26)
          this.beams.add(muzzle, end.add(new Vector3(chance(tick + arc) - 0.5, chance(tick * 2 + arc) - 0.5, chance(tick * 3 + arc) - 0.5).multiplyScalar(18)), 0.5, 0.001, [0.6, 0.8, 1], 0.9)
        }
      }
      for (const [index, hit] of hits.entries()) {
        if (!hit.isWall || index > 4) continue
        this.crater(hit, time, at + index * 3.3)
        if (time < 5 && chance(at + index * 5.9) > 0.7) {
          for (let spark = 0; spark < 3; spark++) {
            const out = hit.normal.clone().multiplyScalar(1.6).add(new Vector3(chance(at + spark) - 0.5, chance(at * 2 + spark) - 0.5, chance(at * 3 + spark) - 0.3)).multiplyScalar(2.6)
            const start = hit.at.clone().addScaledVector(out, time)
            this.beams.add(start, start.clone().add(out), 0.14, 0.0006, [4, 2.4, 0.9], 0.7 * (1 - time / 5))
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

  private sideOf({ by, path }: Flight) {
    return by === null ? 't' : (this.story.report.rounds.find(({ end }) => end + 640 > path[0]![0])?.sides[this.story.report.players[by]!.team] ?? 't')
  }

  private thrown(flight: Flight): Mesh {
    let mesh = this.throwns.get(flight)
    if (!mesh) {
      mesh = new Mesh(modelOf(flight.kind === 'fire' && this.sideOf(flight) === 't' ? 'Flasche' : NAMES[flight.kind]).body, this.material)
      mesh.castShadow = true
      this.throwns.set(flight, mesh)
      this.group.add(mesh)
    }
    return mesh
  }

  private cellsOf(flight: Flight, x: number, y: number, z: number): Cell[] {
    let cells = this.fires.get(flight)
    if (!cells) this.fires.set(flight, (cells = spreadFire(x, y, z, this.rays)))
    return cells
  }

  private cloudOf(flight: Flight): Cloud {
    let cloud = this.clouds.get(flight)
    const [, x, y, z] = flight.path.at(-1)!
    if (!cloud) this.clouds.set(flight, (cloud = new Cloud(x, y, z, this.smoke ? FINE : COARSE, this.rays)))
    return cloud
  }

  private readonly shineAt = (x: number, y: number, z: number): Light => {
    this.lightAt(x, y, z, this.local)
    const { r, g, b } = this.local.uAbove.value
    const [sx, sy, sz] = this.sun
    return { red: r, green: g, blue: b, sun: !this.rays || this.rays.open(x, y, z, sx, sy, sz, SKYWARD) ? 1 : 0 }
  }

  private holesIn(round: number, tick: number, x: number, y: number, z: number): Hole[] {
    const center = new Vector3(x, y, z)
    const holes: Hole[] = []
    for (const { kind, burst, path } of this.story.recording.grenades) {
      if (kind !== 'he' || burst === null || tick < burst || tick > burst + CRATER[1]) continue
      const [, hx, hy, hz] = path.at(-1)!
      const from = new Vector3(hx, hy, hz + 12)
      if (from.distanceTo(center) > NEARBY) continue
      holes.push({ from, to: from, wide: 150 * (1 - Math.exp(-(tick - burst) / 5)), open: 1 - smooth(...CRATER, tick - burst) })
    }
    const shots = this.story.shotsIn(round, this.rays)
    for (let index = shots.length - 1; index >= 0; index--) {
      const { tick: at, eyes, hits, struck, facts } = shots[index]!
      const since = tick - at
      if (since > TUNNEL[1]) break
      if (since < 0 || facts.hold === 'zap') continue
      for (const hit of hits.slice(0, PELLETS)) {
        const to = struck ?? hit.at
        const way = to.clone().sub(eyes)
        const near = eyes.clone().addScaledVector(way, Math.min(1, Math.max(0, center.clone().sub(eyes).dot(way) / way.lengthSq())))
        if (near.distanceTo(center) < NEARBY) holes.push({ from: eyes, to, wide: 7 + facts.kick * 3, open: 1 - smooth(...TUNNEL, since) })
      }
    }
    return holes
  }

  private grenades({ round, tick, isAbove }: Scenery) {
    for (const flight of this.story.recording.grenades) {
      const { kind, path } = flight
      const start = path[0]?.[0]
      const burst = burstOf(flight)
      const until = Math.max(flight.until ?? burst, burst + 90)
      const isThere = start !== undefined && tick >= start && tick <= (kind === 'fire' ? Math.max(until, burst + BURNT) : kind === 'he' ? burst + SMOKING : until + 20)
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
      if (kind === 'smoke' && burst - tick < TICKS) {
        const cloud = this.cloudOf(flight)
        if (this.isDeep && burst - tick < READY) this.smoke?.brew(cloud, this.shineAt, this.sun)
      }
      if (tick < burst || (flight.until === null && (kind === 'smoke' || kind === 'fire'))) continue
      const time = tick - burst
      if (kind === 'smoke') this.cloud(flight, x, y, z, time, until - tick, round)
      else if (kind === 'fire') this.fire(flight, x, y, z, time, until - tick, tick)
      else if (kind === 'flash') this.flash(x, y, z, time)
      else if (kind === 'he') this.blast(x, y, z, time, 1, burst)
      else if (kind === 'decoy' && Math.floor(tick / 23 + chance(burst) * 9) % 3 === 0 && tick % 23 < 3) this.puffs.add('star', x, y, z + 5, 10, tick, FLASH, 0.9, chance(tick))
    }
  }

  private cloud(flight: Flight, x: number, y: number, z: number, time: number, left: number, round: number) {
    const cloud = this.cloudOf(flight)
    const { smoke } = this
    if (this.isDeep && smoke) {
      smoke.show(smoke.prepare(cloud, this.shineAt, this.sun), { cloud, tint: TINTS[this.sideOf(flight)], time, left, holes: this.holesIn(round, this.tick, x, y, z) }, this.tick)
      return
    }
    const reach = grownBy(cloud, time)
    const fade = leftOf(left)
    const { side } = cloud
    const [sx, sy, sz] = this.sun
    const wide = cloud.size < COARSE ? 1.3 : 1
    const { r, g, b } = TINTS[this.sideOf(flight)]
    for (const [index, cell] of cloud.puffs.entries()) {
      const [i, j, k] = [cell.index % side, Math.floor(cell.index / side) % side, Math.floor(cell.index / side ** 2)]
      if (wide > 1 && ((i ^ j) & 1 || (j ^ k) & 1)) continue
      const grown = Math.min(1, Math.max(0, (reach - cell.far) / 60))
      if (!grown) continue
      let dim = this.dims.get(cell)
      if (dim === undefined) this.dims.set(cell, (dim = 0.36 + 0.68 * this.dimAt(cell.x, cell.y, cell.z)))
      const seed = chance(index * 1.31 + x)
      const drift = Math.sin(time * 0.012 + seed * 6) * 5
      const rim = 1 - Math.max(0, cell.far - 126) / 100
      const bright = (0.98 + ((cell.x - x) * sx + (cell.y - y) * sy + (cell.z - z - 40) * sz) / 760) * dim
      this.puffs.add('smoke', cell.x + (seed - 0.5) * 16 + drift, cell.y + (chance(index * 2.7 + y) - 0.5) * 16 - drift * 0.6, cell.z + (chance(index * 3.3) - 0.5) * 12, (46 + seed * 14) * wide * (0.55 + grown * 0.45), seed * 6.28 + time * 0.0016 * (seed - 0.5), [bright * r, bright * g, bright * b], grown * 0.95 * rim * fade ** 1.5, seed)
    }
  }

  private fire(flight: Flight, x: number, y: number, z: number, time: number, left: number, tick: number) {
    const reachAt = (time: number) => 40 + time * SPREADS
    const reach = reachAt(time)
    const strong = Math.min(1, Math.max(0, left / 60))
    const cells = this.cellsOf(flight, x, y, z)
    this.shed(x, y, z + 40, strong * 1_050 * Math.min(1, reach / 120) * (0.86 + 0.14 * Math.sin(tick * 0.4) * Math.sin(tick * 0.27)))
    if (time < 14) this.glow(x, y, z + 14, 150 * (1 - time / 14), ORANGE, 0.8)
    this.singe(cells, time, reach)
    this.carpet?.burn({ cells, side: this.sideOf(flight), time: time / TICKS, left: left / TICKS, seed: chance(burstOf(flight)) * 900, reachAt: (seconds) => reachAt(seconds * TICKS), clearTo: this.clearHere })
    for (const [index, cell] of cells.entries()) {
      if (cell.far > reach || !strong) continue
      const seed = chance(index * 1.71 + x)
      const flicker = 0.78 + 0.34 * Math.sin(tick * 0.31 + seed * 40) * Math.sin(tick * 0.13 + seed * 17)
      if (!this.carpet) this.tongues(cell, index, seed, (26 + seed * 20) * (1.12 - cell.far / 260) * strong * flicker * Math.min(1, (reach - cell.far) / 26 + 0.3))
      if (index % 3 === 0) this.glow(cell.x, cell.y, cell.z + 6, 52, ORANGE, 0.12 * strong * flicker)
      if (index % 5 === 0) {
        const rise = (tick * 0.7 + seed * 90) % 90
        const away = Math.hypot(cell.x - this.eye.x, cell.y - this.eye.y, cell.z + 40 - this.eye.z)
        this.puffs.add('smoke', cell.x, cell.y, cell.z + 46 + rise, 15 + rise * 0.3, seed * 6, [0.2, 0.19, 0.18], 0.24 * strong * (1 - rise / 90) * smooth(90, 240, away), seed)
      }
    }
  }

  private tongues({ x, y, z }: Cell, index: number, seed: number, size: number) {
    for (const side of [0, 1]) {
      const [dx, dy] = [(chance(index + side * 7.7) - 0.5) * 28, (chance(index * 2 + side * 3.1) - 0.5) * 28]
      this.puffs.add('flame', x + dx, y + dy, z + size * 0.86 - 2, size * (1 - side * 0.24), 0, [1, 1, 1], 0.94, seed + side * 0.37)
    }
  }

  private flash(x: number, y: number, z: number, time: number) {
    if (time >= POP) return
    const left = 1 - time / POP
    this.shed(x, y, z + 20, 16_000 * left)
    this.glow(x, y, z + 6, 256, WARM, left)
  }

  private blast(x: number, y: number, z: number, time: number, scale: number, seed: number) {
    const last = 100 * (0.6 + scale * 0.4)
    if (time < 0 || time > Math.max(last, SMOKING)) return
    const slow = Math.sqrt(scale)
    const hot = 15 * slow
    const left = 1 - time / hot
    if (left > 0) this.shed(x, y, z + 30 * scale, 9_000 * scale * left)
    if (this.blasts) {
      this.lightAt(x, y, z + 40, this.local)
      const [above, below] = [this.local.uAbove.value.toArray(), this.local.uBelow.value.toArray()]
      const light = above.map((value, axis) => (value + below[axis]!) * LIT + GLOWING) as unknown as Rgb
      this.blasts.burst({ at: new Vector3(x, y, z), size: scale, time: time / TICKS, seed, light, clear: this.clearTo(x, y, z + 30) })
      return
    }
    if (time > last) return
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

  private plume(x: number, y: number, z: number, time: number) {
    const left = Math.min(1, (time - 50) / 60, (320 - time) / 90)
    if (left <= 0) return
    for (let piece = 0; piece < 20; piece++) {
      const [turn, b, c] = [chance(piece) * 6.283, chance(piece * 1.3 + 2), chance(piece * 2 + 5)]
      const out = 30 + b * 130
      this.puffs.add('smoke', x + Math.cos(turn) * out, y + Math.sin(turn) * out, z + 70 + c * 330 + time * 0.4, 120 + time * 0.25, turn + time * 0.002, SOOT, 0.95 * left, b)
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
      for (const [rise, scale, wait, seed] of BOOM) this.blast(at.x, at.y, low + rise, slowed(tick - end - wait), scale, seed)
      this.plume(at.x, at.y, low, tick - end)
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
    this.quench()
    this.blasts?.dispose()
    this.smoke?.dispose()
    this.puffs.dispose()
    this.glows.dispose()
    this.beams.dispose()
    for (const { material } of [this.marks, this.burns]) {
      material.map?.dispose()
      material.dispose()
    }
    this.marks.dispose()
    this.burns.dispose()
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
