import { ACESFilmicToneMapping, AdditiveBlending, Color, CustomBlending, Frustum, GridHelper, Group, type Material, Matrix4, OneFactor, OneMinusSrcAlphaFactor, PCFShadowMap, PerspectiveCamera, PMREMGenerator, PointLight, Scene, SkinnedMesh, Sphere, SrcAlphaFactor, type Texture, Vector3, WebGLRenderer, ZeroFactor } from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { SunLight } from 'three/addons/lights/SunLight.js'
import type { MatchReport } from '@/bindings/MatchReport'
import { markOf, PLAIN, readCrosshair, unsteady } from '../crosshair'
import { agentAt, crosshairAt, glovesAt, type Pose, poseAt, type Recording, seatAt, type Skin } from '../decode'
import { Witness } from '../original/deeds'
import { Blaze, type Grip } from '../original/blaze'
import { Cast, type Outside } from '../original/cast'
import { gripOf } from '../original/fire'
import { FirstPerson, leanOf } from '../original/first'
import type { Things } from '../original/score'
import { type Piece, Wardrobe } from '../original/wardrobe'
import { inWorld, newAround, newDyes, SOLID, thingMaterial } from '../world/shading'
import { newSky } from '../world/sky'
import type { News, Task } from '../world/worker'
import { World } from '../world/world'
import { chance } from './chance'
import { Effects } from './effects'
import { type Fall, fallen, simulate } from './fall'
import { Figure, type Holding, OVERHEAD } from './figure'
import { factsOf, type GunLook, heldOf } from './guns'
import { Lens } from './lens'
import { Pace } from './pace'
import { lifted, type Name } from './names'
import { aimOf, type Doing, eyesOf, type Posture, RADIANS, smooth, standing } from './posture'
import { Puffs } from './puffs'
import { recoilAt } from './recoil'
import { HITS, Screen } from './screen'
import { Smokes } from './smoke'
import { floorOf } from './spread'
import { lastBefore, type Story } from './story'
import { steelMaterial } from './steel'
import { STRAIGHT, type Swing, swingOf } from './swing'
import { type Moves, ViewModel } from './view'

export type CameraMode = 'eyes' | 'follow' | 'fly' | 'above'

export interface Wish {
  round: number
  tick: number
  mode: CameraMode
  focus: number | null
  seesThrough: boolean
  foes?: readonly number[]
  isHeld?: boolean
}

interface Jolt {
  pitch: number
  yaw: number
  roll: number
  gun: readonly [pitch: number, yaw: number]
}

export interface Progress {
  part: number
  isDone: boolean
  hasFailed: boolean
}

const FOV = 73.74
const FOV_HANDS = 62
const FOV_ABOVE = 42
const NARROW = 1.25
const WIDEST = 104
const EXPOSURE = 0.54
const CUT_ABOVE = 112
const THROW = [-22, 10] as const
const SWING = 28
const PLANT = 205
const JUMP = 48
const HURT = 58
const ALL_ROUND = 4
const FLY = 620
const FLASH_LIGHT = 2.6
const FLASH_POWER = 720
const NEVER = Infinity
const WISP = 26
const TICKS = 64
const LANDING = 18
const ROUGH = 303
const STILL: Jolt = { pitch: 0, yaw: 0, roll: 0, gun: [0, 0] }
const OVERVIEW = 3_800
const BACK = new Vector3(0, -1_900, 3_300).normalize()
const UP = new Vector3(0, 0, 1)
const UPWARD = new Vector3(0, 3_300, 1_900).normalize()
const ROOM = { side: 0.8, top: 0.66, bottom: 0.72 }
const SHARP = { small: 1.5, large: 2 }
const SHOWN = { small: 3, large: 2 }
const MOST_PIXELS = { fine: 1_900_000, coarse: 3_300_000 } as const
const FINE = 1.5
const MOST_SHOWN = 8_300_000
const WIDE = 0.72
const BEHIND = Math.hypot(112, 22)
const INSIDE = 34
const DOLLY = 12
const SHADING = 0.8
const CHEST = 54
const PATIENCE = 9_000
const STAND_IN = 1_500
const TURNED = 0.02
const LAGGING = 6
const EMPTY = new Color(...SOLID)
const SCOPING = [4, 8, 12, 16] as const
const BURNING = 4
const PAIR = 'weapon_elite'
const AROUND = { up: 36, reach: 170 } as const
const [TALL, LARGE] = [72, 480]
const AGENTS = { t: 5036, ct: 5037 } as const
const HARD = { blending: CustomBlending, blendSrc: OneFactor, blendDst: ZeroFactor, blendSrcAlpha: ZeroFactor, blendDstAlpha: ZeroFactor } as const
const CLEAR = { ...HARD, blendSrc: SrcAlphaFactor, blendDst: OneMinusSrcAlphaFactor } as const
const GLOWING = { ...HARD, blendDst: OneFactor } as const
const FLIGHT = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'ShiftLeft', 'ShiftRight'])

const nearest = (from: number, to: number, share: number) => from + (to - from) * share

export function overview(seen: readonly Pose[], fov: number, aspect: number) {
  const middle = seen.reduce((sum, { x, y, z }) => sum.add(new Vector3(x, y, z)), new Vector3()).divideScalar(seen.length)
  const tall = Math.tan((fov / 2) * RADIANS)
  const needs = seen.map(({ x, y, z }) => {
    const from = new Vector3(x, y, z).sub(middle)
    const up = from.dot(UPWARD)
    return from.dot(BACK) + Math.max(Math.abs(from.x) / (ROOM.side * tall * aspect), up / (ROOM.top * tall), -up / (ROOM.bottom * tall))
  })
  return { middle, eye: middle.clone().addScaledVector(BACK, Math.max(OVERVIEW, ...needs)) }
}

function standAt(pitch: number, yaw: number, roll: number, eyes: Vector3) {
  const { ahead, left, up } = aimOf(yaw, pitch)
  const tilt = new Matrix4().makeRotationAxis(ahead, -roll * RADIANS)
  return new Matrix4().makeBasis(ahead, left.applyMatrix4(tilt), up.applyMatrix4(tilt)).setPosition(eyes)
}

export class Stage {
  readonly ears = { at: new Vector3(), ahead: new Vector3(1, 0, 0), up: new Vector3(0, 0, 1) }
  private readonly recording: Recording
  private readonly report: MatchReport
  private readonly renderer: WebGLRenderer
  private readonly scene = new Scene()
  private readonly inner = new Scene()
  private readonly front = new Scene()
  private readonly camera = new PerspectiveCamera(FOV, 1, 2, 30_000)
  private readonly close = new PerspectiveCamera(FOV_HANDS, 1, 0.4, 400)
  private readonly orbit = new PerspectiveCamera()
  private readonly above: OrbitControls
  private readonly around: OrbitControls
  private readonly world: World
  private readonly figures: Figure[]
  private readonly effects: Effects
  private readonly view: ViewModel
  private readonly first: FirstPerson
  private readonly witness: Witness
  private readonly cast: Cast
  private readonly blaze: Blaze
  private readonly outsides: (Outside | null)[] = []
  private readonly burning = new Set<number>()
  private readonly eyes = new Matrix4()
  private readonly stand = new Matrix4()
  private readonly lift = new Matrix4()
  private readonly muzzle = new Vector3()
  private wardrobe: Wardrobe | 'opening' | null = null
  private ready: (() => void) | null = null
  private isArmed = false
  private isOpen = false
  private isGone = false
  private patience = 0
  private wanted = { what: '', since: 0 }
  private swing: Swing = STRAIGHT
  private killer: number | null = null
  private readonly swung: [number, number] = [0, 0]
  private handsFov = FOV_HANDS
  private readonly flash: Puffs
  private readonly light = new PointLight(0xffc27a, 0, 420, 1.6)
  private readonly lit = newAround()
  private readonly near = newAround()
  private readonly screen: Screen
  private readonly glass: Lens
  private readonly pace = new Pace(() => (this.isStale = true))
  private readonly sight = new Frustum()
  private readonly ball = new Sphere(new Vector3(), AROUND.reach)
  private environment!: Texture
  private readonly resize: ResizeObserver
  private readonly keys = new Set<string>()
  private readonly falls = new Map<number, Fall>()
  private readonly postures: (Posture | null)[] = []
  private looks: ReadonlyMap<Skin, GunLook> = new Map()
  private readonly helpers: Worker[] = []
  private onProgress: ((progress: Progress) => void) | null = null
  private mode: CameraMode | null = null
  private focus: number | null = null
  private round = -1
  private tick = -NEVER
  private last = 0
  private yaw = 0
  private fov = FOV
  private cut = NaN
  private poses: (Pose | null)[] = []
  private reach = 0
  private isFlat = false
  private isStale = false
  private unit = 1
  private isRaised = false
  private isLooking = false
  private dolly = 1
  private high = OVERVIEW
  private readonly isStill = matchMedia('(prefers-reduced-motion: reduce)').matches

  constructor(private readonly canvas: HTMLCanvasElement, private readonly story: Story, private readonly me: number | null, private readonly isSmall: boolean) {
    const { recording, report } = story
    this.recording = recording
    this.report = report
    this.renderer = new WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' })
    this.screen = new Screen(this.renderer, !isSmall)
    const { renderer, scene, inner } = this
    renderer.debug.checkShaderErrors = import.meta.env.DEV
    renderer.toneMapping = ACESFilmicToneMapping
    renderer.toneMappingExposure = EXPOSURE
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = PCFShadowMap
    for (const camera of [this.camera, this.close, this.orbit]) camera.up.set(0, 0, 1)
    this.world = new World(report.map, scene, Math.min(isSmall ? 4 : 8, renderer.capabilities.getMaxAnisotropy()), !isSmall)
    const { mood, air, detail } = this.world
    const front = this.screen.behind.uDepth.value ? this.front : scene
    this.reflect()
    canvas.addEventListener('webglcontextrestored', this.reflect)
    this.figures = report.players.map(({ name }, index) => new Figure(scene, front, air, name, index === me))
    const { away, behind } = this.screen
    this.effects = new Effects(air, detail, this.story, (x, y, z, into) => this.world.around(x, y, z, into), mood.sun, behind, away && new Smokes(renderer, air, away, behind))
    scene.add(this.effects.group, this.light)
    front.add(this.effects.front)
    const dyes = newDyes()
    const things = thingMaterial(HARD, air, this.lit, dyes)
    this.view = new ViewModel(things, steelMaterial(air, this.lit, true, HARD), dyes)
    this.first = new FirstPerson()
    this.witness = new Witness(story)
    this.cast = new Cast(story, this.witness)
    this.blaze = new Blaze(this.screen.behind, (material) => inWorld(material, air, this.lit, false))
    scene.add(this.blaze.world)
    front.add(this.blaze.front)
    this.flash = new Puffs(air, detail, 24)
    const sun = new SunLight(new Color(...mood.sunlight), Math.PI)
    sun.position.set(...mood.sun)
    inner.add(this.view.root, this.first.root, this.blaze.close, this.flash.mesh, sun)
    this.glass = new Lens(canvas, (factor, x, y) => this.zoom(factor, x, y), this.isStill)
    this.above = new OrbitControls(this.camera, canvas)
    Object.assign(this.above, { enableDamping: true, dampingFactor: 0.12, maxPolarAngle: 1.45, minDistance: 160, maxDistance: 9_000, zoomToCursor: true })
    this.around = new OrbitControls(this.orbit, canvas)
    Object.assign(this.around, { enableDamping: true, dampingFactor: 0.14, enablePan: false, minPolarAngle: 0.08, maxPolarAngle: 3.06 })
    canvas.ownerDocument.addEventListener('keydown', this.press)
    canvas.ownerDocument.addEventListener('keyup', this.press)
    window.addEventListener('blur', this.release)
    this.resize = new ResizeObserver(() => (this.isStale = true))
    this.resize.observe(canvas.parentElement ?? canvas)
    if (this.isFine) this.pace.level = 1
    this.fit()
    this.ask({ paint: true })
  }

  private readonly reflect = () => {
    const { renderer, scene, inner, world } = this
    const heaven = new Scene()
    heaven.add(newSky(world.mood, world.air, { value: null }, { value: 0 }))
    const maker = new PMREMGenerator(renderer)
    this.environment = maker.fromScene(heaven, 0, 1, 30_000).texture
    maker.dispose()
    scene.environment = inner.environment = this.environment
  }

  private readonly release = () => this.keys.clear()

  private readonly press = ({ type, code, metaKey, ctrlKey }: KeyboardEvent) => {
    if (metaKey || ctrlKey) this.release()
    else if (type === 'keydown' && FLIGHT.has(code)) this.keys.add(code)
    else this.keys.delete(code)
  }

  get isSteered() {
    return (this.mode === 'fly' && this.keys.size > 0) || this.glass.isMoving || this.dolly !== 1
  }

  private get far() {
    return this.above.enabled ? this.camera.position.distanceTo(this.above.target) : this.orbit.position.length()
  }

  get zoomed() {
    if (this.above.enabled) return this.high / this.far
    return this.mode === 'follow' ? BEHIND / this.far : this.glass.level
  }

  zoom(factor: number, x = 0, y = 0) {
    if (this.above.enabled || this.mode === 'follow') this.dolly *= factor
    else this.glass.zoom(factor, x, y)
  }

  unzoom() {
    this.glass.home()
    this.dolly = this.above.enabled || this.mode === 'follow' ? 1 / this.zoomed : 1
  }

  private pull(seconds: number) {
    const { dolly } = this
    if (dolly === 1) return 1
    const step = this.isStill || Math.abs(Math.log(dolly)) < 0.004 ? dolly : dolly ** (1 - Math.exp(-seconds * DOLLY))
    this.dolly = dolly / step
    return 1 / step
  }

  private get isFine() {
    return !this.isSmall && devicePixelRatio >= FINE
  }

  private fit() {
    this.isStale = false
    const { clientWidth, clientHeight } = this.canvas.parentElement ?? this.canvas
    if (!clientWidth || !clientHeight) return
    const { screen, pace, renderer, isFine } = this
    const size = this.isSmall ? 'small' : 'large'
    const shown = Math.min(devicePixelRatio, SHOWN[size], Math.sqrt(MOST_SHOWN / (clientWidth * clientHeight)))
    const sharp = Math.min(shown, SHARP[size], Math.sqrt(MOST_PIXELS[isFine ? 'fine' : 'coarse'] / (clientWidth * clientHeight))) * pace.look.share
    renderer.setDrawingBufferSize(clientWidth, clientHeight, shown)
    renderer.getDrawingBufferSize(screen.look.uSize.value)
    screen.resize(clientWidth * sharp, clientHeight * sharp, isFine)
    screen.hasExtras = pace.look.hasExtras
    this.camera.aspect = this.close.aspect = clientWidth / clientHeight
    this.close.fov = this.widened(this.handsFov)
    this.close.updateProjectionMatrix()
    this.camera.updateProjectionMatrix()
  }

  private widened(fov: number) {
    const { aspect } = this.camera
    return aspect >= NARROW ? fov : Math.min(WIDEST, (2 * Math.atan((Math.tan((fov / 2) * RADIANS) * NARROW) / aspect)) / RADIANS)
  }

  trace(walls: ArrayBuffer) {
    this.ask({ walls })
  }

  build(walls: ArrayBuffer | null, world: ArrayBuffer | null, onProgress: (progress: Progress) => void) {
    this.onProgress = onProgress
    if (!walls || this.isFlat) return this.giveUp()
    onProgress({ part: 0, isDone: false, hasFailed: false })
    this.ask({ map: this.report.map, walls, world })
  }

  private ask(task: Task) {
    const worker = new Worker(new URL('../world/worker.ts', import.meta.url), { type: 'module' })
    this.helpers.push(worker)
    worker.onerror = () => this.giveUp()
    worker.onmessage = ({ data }: MessageEvent<News>) => {
      if (!('part' in data)) worker.terminate()
      if ('failed' in data) this.giveUp()
      else this.learn(data)
    }
    worker.postMessage(task)
  }

  private learn(news: Exclude<News, { failed: true }>) {
    this.world.take(news)
    if ('rays' in news) {
      this.falls.clear()
      this.effects.setRays(this.world.rays)
    }
    if (this.world.isShown && this.world.rays !== null) {
      this.heat()
      this.patience = performance.now() + PATIENCE
      this.ready = () => this.onProgress?.({ part: 1, isDone: true, hasFailed: false })
    }
    if ('part' in news || this.ready) this.onProgress?.({ part: 'part' in news ? news.part : 1, isDone: false, hasFailed: false })
  }

  private giveUp() {
    this.isOpen = true
    this.flat()
    this.onProgress?.({ part: 1, isDone: true, hasFailed: true })
  }

  private heat() {
    const { renderer, screen, camera } = this
    renderer.setRenderTarget(screen.world)
    renderer.compile(this.scene, camera)
    renderer.compile(this.front, camera)
    renderer.compile(this.inner, this.close)
    renderer.setRenderTarget(null)
    this.effects.smoke?.warm(camera)
  }

  private flat() {
    if (this.isFlat) return
    this.isFlat = true
    const grid = new GridHelper(8_000, 80, 0x525252, 0x2a2a2d)
    const first = this.recording.rounds[0]?.tracks[0]
    grid.rotation.x = Math.PI / 2
    grid.position.set(first?.x[0] ?? 0, first?.y[0] ?? 0, (first?.z[0] ?? 0) - 1)
    this.scene.add(grid)
  }

  private sideOf(player: number) {
    return this.report.rounds[this.round]?.sides[this.report.players[player]!.team] ?? 't'
  }

  private outfitOf(player: number, helmet: boolean) {
    return { side: this.sideOf(player), helmet, isMe: player === this.me }
  }

  private holdingOf(player: number, pose: Pose, tick: number): Holding {
    const gloves = glovesAt(this.recording, player, tick)
    return {
      name: heldOf(pose),
      look: (pose.skin && this.looks.get(pose.skin)) ?? null,
      gloves: (gloves && this.looks.get(gloves)) ?? null,
    }
  }

  private throwOf(player: number, tick: number): number | null {
    for (const { path } of this.story.throws[player]!) {
      const since = tick - path[0]![0]
      if (since >= THROW[0] && since <= THROW[1]) return since
    }
    return null
  }

  private doingOf(player: number, pose: Pose, tick: number): Doing {
    const { story } = this
    const facts = factsOf(pose.weapon)
    const shot = story.since(story.shots[player]!, tick)
    const loading = story.since(story.reloads[player]!, tick)
    const swing = story.since(story.swings[player]!, tick) / SWING
    const thrown = facts.hold === 'throw' ? this.throwOf(player, tick) : null
    const isLoading = loading <= pose.drawn && loading <= shot && loading < facts.reload * 64
    return {
      facts,
      sinceShot: shot <= pose.drawn ? shot : NEVER,
      reload: isLoading ? loading / (facts.reload * 64) : null,
      throwing: thrown === null ? null : (thrown - THROW[0]) / (THROW[1] - THROW[0]),
      stab: swing < 1 ? swing : null,
    }
  }

  private fallOf(player: number, end: number): Fall | null {
    const key = this.round * 100 + player
    let fall = this.falls.get(key)
    if (!fall) {
      const pose = poseAt(this.recording, this.round, player, end)
      if (!pose) return null
      const kill = this.story.deathOf(this.round, player, end + 32)
      const killer = kill && kill.killer !== null && kill.killer !== player ? poseAt(this.recording, this.round, kill.killer, end) : null
      const push = killer ? new Vector3(pose.x - killer.x, pose.y - killer.y, (pose.z - killer.z) * 0.4).normalize().multiplyScalar(1.7).setZ(0.25) : new Vector3(chance(end) - 0.5, chance(end + 1) - 0.5, 0.6)
      fall = simulate(standing(pose, this.doingOf(player, pose, end), this.world.rays), end, new Vector3(pose.vx, pose.vy, pose.vz), push, !!kill?.headshot, pose.z, this.world.rays)
      this.falls.set(key, fall)
    }
    return fall
  }

  private figure(player: number, tick: number, { mode, focus, seesThrough, foes }: Wish, isAbove: boolean, pace: number) {
    const figure = this.figures[player]!
    const pose = this.poses[player] ?? null
    this.postures[player] = this.outsides[player] = null
    const [first, end] = this.story.spanOf(this.round, player)
    if (!pose || tick < first) return figure.hide()
    const isAlive = pose.alive || tick <= end
    const last = isAlive ? pose : (poseAt(this.recording, this.round, player, end) ?? pose)
    const isSeen = !this.isOpen || player === focus || player === this.killer || this.isInSight(last)
    const isOwn = player === focus && (mode === 'eyes' || (mode === 'fly' && this.camera.position.distanceTo(eyesOf(pose)) < INSIDE))
    const isLarge = isSeen && !isOwn && TALL / (this.unit * this.camera.position.distanceTo(eyesOf(last))) > LARGE / devicePixelRatio
    const outside = this.wardrobe instanceof Wardrobe ? this.cast.show(this.wardrobe, this.round, player, last, tick, isAlive ? null : end, this.sideOf(player), this.world.rays, isSeen, isLarge) : null
    if (!isSeen) return figure.hide()
    this.outsides[player] = outside
    const fall = isAlive || outside ? null : this.fallOf(player, end)
    if (!isAlive && !fall && !outside) return figure.hide()
    const posture = outside?.posture ?? (fall ? fallen(fall, tick) : standing(pose, this.doingOf(player, pose, tick), this.world.rays))
    this.postures[player] = posture
    const { x, y, z } = posture.at.chest
    this.world.around(x, y, z, figure.near, figure.root.visible ? pace : 1)
    const isFoe = isAlive && player !== focus && (!!foes?.includes(player) || player === this.killer)
    figure.show(posture, { side: this.sideOf(player), helmet: pose.helmet }, this.holdingOf(player, last, tick), {
      isAlive, isUnseen: isOwn && (isAlive || this.isAt(posture)), hasLabel: isAbove || isFoe || (player !== focus && (seesThrough || mode !== 'eyes')), hasRing: isAbove, isFocused: player === focus, isFoe, isGhost: (seesThrough || isAbove || isFoe) && !isOwn,
      unit: this.unit, away: this.camera.position.distanceTo(posture.at.pelvis), yaw: pose.yaw * RADIANS,
    }, outside)
  }

  private isInSight({ x, y, z }: Pose) {
    this.ball.center.set(x, y, z + AROUND.up)
    return this.sight.intersectsSphere(this.ball)
  }

  private isAt({ at }: Posture) {
    return [at.head, at.chest].some((part) => this.camera.position.distanceTo(part) < INSIDE)
  }

  private label(tick: number, isOpen: boolean, pace: number) {
    const { camera, canvas } = this
    const shown = this.figures.filter((figure) => {
      const { label, root } = figure
      if (!root.visible) return false
      if (label.visible) figure.clear = nearest(figure.clear, isOpen || figure.isFoe || this.sees(label.position, tick) ? 1 : 0, pace)
      return (label.visible = label.visible && figure.clear > 0.02)
    })
    const lifts = lifted(shown.map(({ label, half, rise }): Name => {
      const { x, y } = label.position.clone().project(camera)
      return { x: (x * canvas.clientWidth) / 2, y: (-y * canvas.clientHeight) / 2 - rise, half, far: camera.position.distanceTo(label.position) }
    }))
    for (const [index, figure] of shown.entries()) figure.raise(figure.rise + lifts[index]!)
  }

  private sees({ x, y, z }: Vector3, tick: number) {
    const { x: fromX, y: fromY, z: fromZ } = this.camera.position
    const open = [OVERHEAD, OVERHEAD + 24].some((down) => this.world.rays?.open(fromX, fromY, fromZ, x - fromX, y - fromY, z - down - fromZ, 1) ?? true)
    return open && this.effects.clearTo(x, y, z - OVERHEAD, this.camera.position, tick) > 0.35
  }

  private landedOf(player: number, tick: number): number | null {
    const { frameTicks, rounds } = this.recording
    const since = tick - rounds[this.round]!.from
    for (let end = Math.floor(since / frameTicks) * frameTicks; since - end < LANDING && end > 0; end -= frameTicks) {
      if (poseAt(this.recording, this.round, player, tick - since + end - frameTicks)?.airborne) return since - end
    }
    return null
  }

  private movesOf(player: number, pose: Pose, tick: number, doing: Doing): Moves {
    const { story } = this
    const shots = story.shots[player]!
    const index = lastBefore(shots, tick)
    const turn = [3, 6, 9].reduce((sum, back) => {
      const old = poseAt(this.recording, this.round, player, tick - back)
      return [sum[0]! + (old ? pose.yaw - old.yaw : 0) / 3, sum[1]! + (old ? pose.pitch - old.pitch : 0) / 3]
    }, [0, 0])
    const held = (value: number) => Math.max(-14, Math.min(14, value))
    const planting = story.since(story.plants[player]!, tick) / PLANT
    const { sinceShot, reload, throwing, stab, facts } = doing
    return {
      sinceShot, reload, throwing, swing: stab,
      shots: sinceShot === NEVER ? 0 : story.spray(player, tick, facts.gap) + 1,
      thrown: throwing !== null && throwing >= -THROW[0] / (THROW[1] - THROW[0]),
      planting: planting < 1 && facts.hold === 'bomb' ? planting : null,
      landed: pose.airborne ? null : this.landedOf(player, tick),
      time: tick / TICKS,
      lagYaw: held(-turn[0]!), lagPitch: held(turn[1]!),
      shells: Array.from({ length: 5 }, (_, back) => shots[index - back]).filter((at) => at !== undefined && tick - at <= pose.drawn).map((at) => ({ since: tick - at!, seed: chance(at!) })),
    }
  }

  async furnish(page: () => Promise<string>) {
    this.wardrobe = 'opening'
    const { renderer, screen, scene, inner, camera, close } = this
    const light = (material: Material, isClose: boolean) => {
      if (isClose) Object.assign(material, material.blending === AdditiveBlending ? GLOWING : material.transparent ? CLEAR : HARD)
      return inWorld(material, this.world.air, this.lit, isClose)
    }
    const warm = (pieces: readonly Piece[], isClose: boolean) => {
      const group = new Group()
      group.add(...pieces.map(({ geometry, material }) => new SkinnedMesh(geometry, material)))
      renderer.setRenderTarget(screen.world)
      const warmed = renderer.compileAsync(group, isClose ? close : camera, isClose ? inner : scene)
      renderer.setRenderTarget(null)
      return warmed
    }
    const opened = await page().then((address) => Wardrobe.open(address, renderer, { light, warm }, this.isSmall)).catch(() => null)
    if (this.isGone) opened?.close()
    else this.wardrobe = opened
  }

  get things(): Things | null {
    const { wardrobe, world } = this
    if (!(wardrobe instanceof Wardrobe)) return null
    return {
      itemOf: (pose) => wardrobe.itemOf(heldOf(pose), pose.skin, pose.load),
      itemBy: (index) => wardrobe.itemBy(index),
      layerAt: (at, isFloor) => world.layerAt(at, isFloor),
    }
  }

  private isDressed(tick: number) {
    const { wardrobe, effects, poses, outsides, focus } = this
    if (!wardrobe || wardrobe === 'opening') return !wardrobe
    if (!wardrobe.isLit && effects.isThere(tick, 'fire')) return false
    return poses.every((pose, player) => !pose?.alive || player === focus || outsides[player]?.isWhole)
  }

  private original(player: number, pose: Pose, tick: number, moves: Moves): boolean {
    const { wardrobe, first, recording, eyes } = this
    first.root.visible = false
    if (!wardrobe) return false
    if (wardrobe === 'opening') return true
    const item = wardrobe.itemOf(heldOf(pose), pose.skin, pose.load)
    if (!item || wardrobe.isMissing(item, pose.skin, 'quick')) return false
    const agent = agentAt(recording, player, tick) ?? AGENTS[this.sideOf(player)]
    const [motion, gun, hands] = [wardrobe.motion(item), wardrobe.held(item, pose.skin), wardrobe.hands(agent, glovesAt(recording, player, tick))]
    if (!motion || !gun || !hands) return !this.isLate(`${player}/${item}`)
    this.wanted.what = ''
    const seat = seatAt(recording, player, tick)
    const before = poseAt(recording, this.round, player, tick - LAGGING) ?? pose
    first.show({ motion, gun, hands }, eyes, seat, leanOf(pose, before, this.isStill ? null : moves.landed), this.witness.deedsOf(this.round, player, pose, tick, factsOf(pose.weapon).hold === 'throw'))
    first.root.visible = this.isArmed = true
    this.muzzle.copy(first.muzzle)
    this.focal((2 * Math.atan(Math.tan((seat.fov / 2) * RADIANS) * 0.75)) / RADIANS)
    this.stockUp(wardrobe, player, pose, tick)
    return true
  }

  private isLate(what: string) {
    const now = performance.now()
    if (this.wanted.what !== what) this.wanted = { what, since: now }
    return !this.ready && now - this.wanted.since > STAND_IN
  }

  private focal(fov: number) {
    if (Math.abs(fov - this.handsFov) < 0.01) return
    this.handsFov = fov
    this.close.fov = this.widened(fov)
    this.close.updateProjectionMatrix()
  }

  private stockUp(wardrobe: Wardrobe, player: number, { load }: Pose, tick: number) {
    if (wardrobe.isBusy) return
    for (const pose of this.story.soon(this.round, player, tick)) {
      const item = wardrobe.itemOf(heldOf(pose), pose.skin, pose.load)
      if (!item) continue
      wardrobe.motion(item)
      if (!wardrobe.held(item, pose.skin)) return
    }
    if (!this.isOpen) return
    const { worn = [], skins = [] } = this.recording
    for (const index of load) {
      const skin = worn.findLast(([at, by, , each]) => by === player && at <= tick && each !== null && skins[each]?.item === index)?.[3]
      const item = wardrobe.itemBy(index)
      if (!item) continue
      wardrobe.motion(item)
      if (!wardrobe.spare(item, skins[skin ?? -1] ?? null)) return
    }
  }

  private hands(player: number, pose: Pose, tick: number) {
    const doing = this.doingOf(player, pose, tick)
    const { facts, sinceShot } = doing
    const moves = this.movesOf(player, pose, tick, doing)
    const { shells } = moves
    const ahead = new Vector3().setFromMatrixColumn(this.eyes, 0)
    this.view.root.visible = !this.original(player, pose, tick, moves)
    if (this.view.root.visible) {
      this.view.show(pose, this.holdingOf(player, pose, tick), this.outfitOf(player, pose.helmet), moves)
      this.muzzle.copy(this.view.muzzle)
      this.focal(FOV_HANDS)
      this.isArmed = true
    }
    this.flash.begin(tick)
    if (facts.hold === 'zap' || !facts.spare || (this.hearth && !this.view.root.visible)) return
    const at = this.muzzle.clone().applyMatrix4(this.eyes)
    for (const [index, { since, seed }] of shells.entries()) {
      if (since < 1 || since > WISP || index > 2) continue
      const drift = at.clone().addScaledVector(ahead, 1 + since * 0.06)
      this.flash.add('dust', drift.x, drift.y, drift.z + since * 0.05, 1.2 + since * 0.14, seed * 6.3, [0.8, 0.8, 0.82], 0.16 * (1 - since / WISP), seed)
    }
    if (sinceShot > 2.2 || facts.quiet) return
    const seed = chance(tick - sinceShot)
    const bright = 1 - sinceShot / 2.6
    const size = 1.9 + facts.kick * 0.65 + seed * 0.7
    for (const [step, share] of [[0, 1], [0.8, 0.7], [1.5, 0.42]] as const) {
      const spot = at.clone().addScaledVector(ahead, size * step)
      this.flash.add('star', spot.x, spot.y, spot.z, size * share, chance(seed + step) * 6.3, [5.2, 3.4, 1.4], bright * 0.9, chance(seed * 3 + step))
    }
    this.flash.add('glow', at.x, at.y, at.z, size * 2.5, 0, [4.2, 1.6, 0.34], bright * 0.2, 0)
    for (const side of ['uAbove', 'uBelow'] as const) this.lit[side].value.add(new Color(0.62, 0.4, 0.14).multiplyScalar(bright))
  }

  private get hearth() {
    return this.wardrobe instanceof Wardrobe ? this.wardrobe.hearth : null
  }

  private gripFor(player: number, isOwn: boolean): Grip | null {
    if (!isOwn) {
      const outside = this.outsides[player]
      return outside?.gun ? (hold) => gripOf(outside.names, outside.world, hold)?.premultiply(outside.at) ?? null : null
    }
    if (!this.first.root.visible) return null
    const wider = Math.tan((this.camera.fov / 2) * RADIANS) / Math.tan((this.close.fov / 2) * RADIANS)
    return (hold, isShell) => {
      const grip = this.first.grip(hold)
      if (!grip || !isShell) return grip && grip.premultiply(this.eyes)
      grip.premultiply(this.lift)
      grip.elements[13] *= wider
      grip.elements[14] *= wider
      return grip.premultiply(this.stand)
    }
  }

  private placeAt(player: number, isOwn: boolean, tick: number): Matrix4 {
    const pose = poseAt(this.recording, this.round, player, tick)!
    if (!isOwn) return new Matrix4().makeRotationZ(pose.yaw * RADIANS).setPosition(pose.x, pose.y, pose.z)
    const eyes = eyesOf(pose)
    const { pitch, yaw, roll } = this.isStill ? STILL : this.jolt(player, pose, eyes, tick)
    return standAt(pose.pitch + pitch, pose.yaw + yaw, roll, eyes)
  }

  private burn(tick: number, isInside: boolean) {
    const { blaze, burning, camera, effects, focus, hearth, poses, recording, round, screen, story, wardrobe } = this
    blaze.begin(hearth, this.lit)
    if (hearth?.ground && effects.kindle(hearth.ground, this.isSmall ? 0.5 : 1, screen.isDeep)) this.heat()
    if (hearth?.powder && effects.arm(hearth.powder)) this.heat()
    burning.clear()
    for (const { tick: at, player } of hearth ? story.shotsIn(round, this.world.rays) : []) {
      if (at > tick) break
      const since = (tick - at) / recording.ticksPerSecond
      const now = poses[player]
      const pose = since > BURNING || !now ? null : poseAt(recording, round, player, at)
      if (!pose || !now) continue
      const item = (wardrobe as Wardrobe).itemOf(heldOf(pose), pose.skin, pose.load)
      if (!item || !blaze.has(item)) continue
      const isOwn = isInside && player === focus
      const grip = now.alive && tick - at <= now.drawn ? this.gripFor(player, isOwn) : null
      if (grip) burning.add(player)
      const isLeft = item === PAIR && (this.witness.deedsOf(round, player, pose, at, false).shot?.left ?? 0) % 2 === 1
      const clear = isOwn ? 1 : effects.clearTo(pose.x, pose.y, pose.z + CHEST, camera.position, tick)
      blaze.fire({ key: `${isOwn}/${round}/${player}/${at}`, item, view: isOwn ? 'hands' : 'body', isLeft, isSilenced: pose.silenced, since, seed: at * 10 + player, floor: pose.z, clear }, grip, (later) => {
        const before = this.placeAt(player, isOwn, Math.min(tick, at + later * recording.ticksPerSecond))
        return before.multiply((isOwn ? this.stand.clone() : this.placeAt(player, false, tick)).invert())
      })
    }
    blaze.end()
  }

  private aim(at: Vector3, yaw: number, pitch: number, roll = 0) {
    const { ahead, left, up } = aimOf(yaw, Math.max(-89.9, Math.min(89.9, pitch)))
    this.camera.position.copy(at)
    this.camera.quaternion.setFromRotationMatrix(new Matrix4().makeBasis(left.negate(), up, ahead.negate()))
    if (roll) this.camera.rotateZ(roll * RADIANS)
  }

  private lens(fov: number, pace = 1) {
    this.fov = nearest(this.fov, fov, pace)
    const wanted = this.widened(this.fov)
    const tall = Math.tan((wanted / 2) * RADIANS)
    this.unit = (2 * tall) / Math.max(1, this.canvas.clientHeight) / this.glass.view.zoom
    Object.assign(this.glass.reach, { x: tall * this.camera.aspect, y: tall })
    if (Math.abs(this.camera.fov - wanted) < 0.01) return
    this.camera.fov = wanted
    this.camera.updateProjectionMatrix()
  }

  private tremor(at: Vector3, tick: number) {
    let strong = 0
    const feel = (x: number, y: number, z: number, since: number, power: number, reach: number) => {
      if (since < 0 || since > 90) return
      strong = Math.max(strong, power * Math.max(0, 1 - Math.hypot(at.x - x, at.y - y, at.z - z) / reach) * Math.exp(-since / (8 + power * 3)))
    }
    for (const { kind, burst, path } of this.recording.grenades) {
      if (kind === 'he' && burst !== null && path.length) feel(path.at(-1)![1], path.at(-1)![2], path.at(-1)![3], tick - burst, 1.6, 620)
    }
    const { end, reason } = this.report.rounds[this.round]!
    const bomb = reason === 'exploded' && tick >= end ? this.story.bombIn(this.round, tick) : null
    if (bomb && bomb.kind !== 'carried') feel(bomb.at.x, bomb.at.y, bomb.at.z, tick - end, 5, 3_200)
    return strong
  }

  private dropped(player: number, pose: Pose, tick: number) {
    const landed = pose.airborne ? null : this.landedOf(player, tick)
    const speed = landed === null ? 0 : -(poseAt(this.recording, this.round, player, tick - landed - this.recording.frameTicks)?.vz ?? 0)
    return speed > ROUGH ? { speed, left: Math.exp((-18 * landed!) / TICKS) } : null
  }

  private jolt(player: number, pose: Pose, eyes: Vector3, tick: number): Jolt {
    const shaken = this.tremor(eyes, tick)
    let [pitch, yaw, roll] = [-shaken * Math.sin(tick * 1.1), shaken * 0.6 * Math.sin(tick * 0.97 + 2), shaken * Math.sin(tick * 0.83 + 1)]
    const fall = this.dropped(player, pose, tick)
    if (fall) [pitch, roll] = [pitch + 0.75 * fall.left, roll + fall.speed * 0.013 * fall.left]
    const recoil = recoilAt(this.recording, player, tick)
    if (recoil) return { pitch: pitch + recoil.camera[0], yaw: yaw + recoil.camera[1], roll, gun: recoil.gun }
    const shot = this.story.since(this.story.shots[player]!, tick)
    if (shot < 30 && shot <= pose.drawn) pitch -= factsOf(pose.weapon).kick * Math.exp(-shot / 5) * smooth(-0.6, 1.4, shot) * 0.5
    for (const [at, , victim, damage] of this.recording.hurts ?? []) {
      const since = tick - at
      if (victim === player && since >= 0 && since <= 30) pitch -= Math.min(1, damage / 50) * Math.exp(-since / 6) * smooth(-0.5, 2, since) * 1.6
    }
    return { pitch, yaw, roll, gun: [0, 0] }
  }

  private raise({ pitch, yaw, roll, gun: [down, aside] }: Jolt, eyes: Vector3) {
    this.stand.copy(standAt(pitch, yaw, roll, eyes))
    const share = Math.tan((this.handsFov / 2) * RADIANS) / Math.tan((this.fov / 2) * RADIANS)
    this.lift.identity()
    this.lift.elements[1] = Math.tan(aside * RADIANS) * share
    this.lift.elements[2] = -Math.tan(down * RADIANS) * share
    this.eyes.multiplyMatrices(this.stand, this.lift)
  }

  private fromEyes(player: number, pose: Pose, tick: number, pace: number) {
    const facts = factsOf(pose.weapon)
    const eyes = eyesOf(pose)
    const jolt = this.isStill ? STILL : this.jolt(player, pose, eyes, tick)
    const { turn } = this.glass
    const [yaw, pitch] = [pose.yaw + jolt.yaw, pose.pitch + jolt.pitch]
    turn.pitch = Math.max(-89 - pitch, Math.min(89 - pitch, turn.pitch))
    this.isLooking = turn.yaw !== 0 || turn.pitch !== 0
    this.aim(eyes, yaw + turn.yaw, pitch + turn.pitch, jolt.roll)
    const seen = aimOf(yaw, pitch).ahead.applyQuaternion(this.camera.quaternion.clone().invert())
    const { x, y } = this.glass.reach
    if (!this.isLooking) this.screen.look.uAim.value.set(0, 0)
    else if (seen.z < 0) this.screen.look.uAim.value.set(seen.x / (-seen.z * x), seen.y / (-seen.z * y))
    else this.screen.look.uAim.value.set(9, 9)
    this.lens(pose.zoom && facts.zooms && !this.isLooking ? (facts.zooms[pose.zoom - 1] ?? facts.zooms.at(-1)!) : FOV, pace)
    this.raise({ ...jolt, yaw, pitch }, eyes)
  }

  private limited(from: Vector3, way: Vector3, far: number) {
    const free = this.world.rays?.far(from.x, from.y, from.z, way.x, way.y, way.z, far + 12) ?? Infinity
    return Math.max(4, Math.min(far, free - 10))
  }

  private fromDeath(player: number, end: number, tick: number) {
    const posture = this.postures[player]
    const pose = poseAt(this.recording, this.round, player, end)
    if (!posture || !pose) return
    const since = tick - end
    const kill = this.story.deathOf(this.round, player, end + 32)
    const killer = kill && kill.killer !== null && kill.killer !== player ? (this.postures[kill.killer]?.at.head ?? null) : null
    const eyes = eyesOf(pose)
    const body = posture.at.chest.clone()
    const start = aimOf(pose.yaw, pose.pitch).ahead
    const wanted = killer ? killer.clone().sub(body).normalize() : start.clone().setZ(-0.3).normalize()
    const away = wanted.clone().setZ(0).normalize().multiplyScalar(-1).setZ(0.62).normalize()
    const part = smooth(6, 60, since)
    const seat = body.clone().addScaledVector(away, this.limited(body.clone().setZ(body.z + 6), away, 118)).lerp(eyes, 1 - part)
    const look = (killer ? killer.clone().lerp(body, 0.12) : body).sub(seat).normalize()
    const way = start.clone().lerp(look, smooth(10, 70, since)).normalize()
    this.aim(seat, Math.atan2(way.y, way.x) / RADIANS, -Math.asin(way.z) / RADIANS, this.isStill ? 0 : (1 - part) * smooth(0, 14, since) * 9)
    this.lens(FOV)
  }

  private fromBehind(pose: Pose, pace: number, isNew: boolean, seconds: number) {
    const posture = this.focus === null ? null : this.postures[this.focus]
    if (isNew || Math.abs(pose.yaw - this.yaw) > 200) this.yaw = pose.yaw
    this.yaw = nearest(this.yaw, pose.yaw, pace)
    const center = posture ? posture.at.neck.clone() : eyesOf(pose)
    if (pose.alive) center.set(pose.x, pose.y, eyesOf(pose).z + 7).addScaledVector(aimOf(this.yaw, 0).left, -13)
    if (this.dolly !== 1) this.orbit.position.multiplyScalar(this.pull(seconds)).clampLength(this.around.minDistance, this.around.maxDistance)
    const far = this.orbit.position.length()
    const behind = this.orbit.position.clone().divideScalar(far)
    const way = ([turn, lift]: Swing) => behind.clone().setZ(behind.z + lift).normalize().applyAxisAngle(UP, this.yaw * RADIANS + turn)
    this.swing = Math.abs(behind.y) > TURNED ? STRAIGHT : swingOf((swing) => this.limited(center, way(swing), far), isNew ? STRAIGHT : this.swing, far)
    this.swing.forEach((wanted, index) => (this.swung[index] = nearest(this.swung[index]!, wanted, isNew ? 1 : pace * 0.5)))
    const offset = way(this.swung)
    this.camera.position.copy(center).addScaledVector(offset, this.limited(center, offset, far))
    this.camera.lookAt(center)
    this.lens(62, pace)
  }

  private flying(seconds: number) {
    const way = this.orbit.position.clone().normalize().negate()
    const far = this.orbit.position.length()
    const has = (...codes: string[]) => (codes.some((code) => this.keys.has(code)) ? 1 : 0)
    const step = FLY * seconds * (has('ShiftLeft', 'ShiftRight') ? 2.6 : 1)
    const side = new Vector3(way.y, -way.x, 0).normalize()
    this.camera.position
      .addScaledVector(way, (has('KeyW') - has('KeyS')) * step + (this.reach - far) * 5)
      .addScaledVector(side, (has('KeyD') - has('KeyA')) * step)
      .addScaledVector(this.camera.up, (has('KeyE') - has('KeyQ')) * step)
    this.reach = far
    this.camera.lookAt(this.camera.position.clone().add(way))
    this.lens(FOV, 1 - Math.exp(-seconds * 12))
  }

  private fromAbove(isNew: boolean, pace: number, seconds: number) {
    const alive = this.poses.filter((pose) => pose !== null && pose.alive).map((pose) => pose!)
    const seen = alive.length ? alive : this.poses.filter((pose) => pose !== null)
    if (seen.length) {
      const height = Math.max(...seen.map(({ z }) => z)) + CUT_ABOVE
      this.cut = isNew || Number.isNaN(this.cut) ? height : nearest(this.cut, height, pace * 0.5)
      if (isNew) {
        const { middle, eye } = overview(seen, this.widened(FOV_ABOVE), this.camera.aspect)
        this.above.target.copy(middle)
        this.camera.position.copy(eye)
        this.high = eye.distanceTo(middle)
        this.dolly = 1
      }
    }
    const { target, minDistance, maxDistance } = this.above
    if (this.dolly !== 1) this.camera.position.sub(target).multiplyScalar(this.pull(seconds)).clampLength(minDistance, maxDistance).add(target)
    this.lens(FOV_ABOVE)
    this.above.update()
  }

  private enter(mode: CameraMode, before: CameraMode | null) {
    this.around.minDistance = mode === 'fly' ? 20 : 46
    this.around.maxDistance = mode === 'fly' ? 2_000 : 900
    this.dolly = 1
    if (mode !== 'eyes') this.glass.straighten()
    if (mode === 'follow') this.orbit.position.set(-112, 0, 22)
    if (mode === 'fly') {
      const way = this.camera.getWorldDirection(new Vector3())
      if (before === 'above' || before === null) way.setZ(Math.max(way.z, -0.5)).normalize()
      this.orbit.position.copy(way).multiplyScalar(-400)
      this.reach = 400
    }
    this.around.update()
  }

  recenter() {
    this.mode = null
  }

  dress(looks: ReadonlyMap<Skin, GunLook>) {
    this.looks = looks
  }

  show(wish: Wish): (Pose | null)[] {
    const { round, tick, mode, focus } = wish
    const now = performance.now()
    const seconds = Math.min(0.1, (now - this.last) / 1_000)
    if (this.world.isShown && this.isOpen && !(this.wardrobe instanceof Wardrobe && this.wardrobe.isBusy)) this.pace.note(now - this.last)
    if (this.isStale) this.fit()
    this.last = now
    const hasJumped = round !== this.round || Math.abs(tick - this.tick) > JUMP || focus !== this.focus
    if (round !== this.round || focus !== this.focus) this.glass.straighten()
    const isNew = mode !== this.mode
    if (hasJumped || isNew) this.world.renew()
    this.round = round
    this.tick = tick
    this.focus = focus
    if (isNew) this.enter(mode, this.mode)
    this.mode = mode
    const pace = (rate: number) => (hasJumped || isNew ? 1 : 1 - Math.exp(-seconds * rate))
    this.poses = this.figures.map((_, player) => this.story.poseOf(round, player, tick))
    this.world.time.value = tick / 64
    const pose = focus === null ? null : (this.poses[focus] ?? null)
    const isAbove = mode === 'above' || (mode !== 'fly' && !pose)
    const end = focus === null ? NEVER : this.story.spanOf(round, focus)[1]
    this.killer = mode === 'eyes' && tick > end ? (this.story.deathOf(round, focus!, end + 32)?.killer ?? null) : null
    const leads = [...new Set([focus, this.killer])].filter((player) => player !== null)
    for (const player of leads) this.figure(player, tick, wish, isAbove, pace(5))

    const isInside = mode === 'eyes' && !!pose && focus !== null && (pose.alive || tick <= end)
    const isRising = isAbove && (isNew || !this.isRaised)
    this.isRaised = this.above.enabled = isAbove
    this.around.enabled = !isAbove && mode !== 'eyes'
    this.around.update()
    const { glass } = this
    glass.isOn = !isAbove && mode === 'eyes'
    glass.canTurn = isInside && !!wish.isHeld
    if (isAbove || mode === 'follow') glass.reset()
    else this.dolly = 1
    glass.step(seconds, !wish.isHeld)
    if (!isInside) this.isLooking = false
    if (isAbove) this.fromAbove(isRising, pace(5), seconds)
    else if (mode === 'fly') this.flying(seconds)
    else if (mode === 'follow') this.fromBehind(pose!, pace(7), hasJumped || isNew, seconds)
    else if (isInside) this.fromEyes(focus!, pose!, tick, pace(26))
    else this.fromDeath(focus!, end, tick)
    glass.frame(this.camera, this.close)
    this.camera.updateMatrixWorld()
    this.sight.setFromProjectionMatrix(new Matrix4().multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse))
    for (const player of this.figures.keys()) if (!leads.includes(player)) this.figure(player, tick, wish, isAbove, pace(5))
    this.label(tick, isAbove || wish.seesThrough, pace(14))
    this.world.open(isAbove ? this.cut : null)
    this.scene.background = isAbove ? EMPTY : null

    this.expose(pace(2.2), isAbove)
    if (isInside) this.hands(focus!, pose!, tick)
    if (this.ready && (((this.isArmed || !isInside) && this.isDressed(tick)) || now > this.patience)) {
      this.ready()
      this.ready = null
      this.isOpen = true
    }
    if (this.wardrobe instanceof Wardrobe) {
      if (this.isOpen) this.wardrobe.calm()
      if (this.isOpen || this.effects.isThere(tick, 'fire')) this.wardrobe.kindle()
    }
    this.burn(tick, isInside)
    this.effects.update({ round, tick, poses: this.poses, burning: this.burning, muzzleOf: (player) => this.muzzleOf(player, isInside), focus, eye: this.camera.position, isInside, isAbove, isDeep: this.screen.isDeep })
    this.effects.finish(this.camera)
    this.lighten(round, tick)
    this.overlay(isInside, pose, tick, end)
    this.draw(isInside, pose)
    this.listen()
    return this.poses
  }

  private muzzleOf(player: number, isInside: boolean): Vector3 | null {
    const pose = this.poses[player]
    if (isInside && player === this.focus) {
      const { x, y, z } = this.muzzle.clone().applyMatrix4(this.lift)
      const wider = Math.tan((this.camera.fov / 2) * RADIANS) / Math.tan((this.close.fov / 2) * RADIANS)
      return new Vector3(x, y * wider, z * wider).applyMatrix4(this.stand)
    }
    const posture = this.postures[player]
    return pose && posture ? (posture.muzzle?.clone() ?? new Vector3(...factsOf(pose.weapon).muzzle).applyMatrix4(posture.gun)) : null
  }

  private expose(pace: number, isAbove: boolean) {
    const { x, y, z } = this.camera.position
    if (!isAbove) this.world.around(x, y, z, this.near, pace)
    for (const side of ['uAbove', 'uBelow'] as const) this.lit[side].value.copy(this.near[side].value).multiplyScalar(1.25).addScalar(0.09)
    const { mood, rays } = this.world
    const [sx, sy, sz] = mood.sun
    const isSunny = !rays || rays.open(x, y, z, sx, sy, sz, 8_000) ? 1 : 0
    this.lit.uSunny.value = nearest(this.lit.uSunny.value, isSunny, Math.min(1, pace * 4))
    const { r, g, b } = this.near.uAbove.value
    const bright = 0.3 * r + 0.55 * g + 0.15 * b
    const wanted = isAbove ? EXPOSURE * 1.05 : EXPOSURE * Math.max(0.94, Math.min(1.42, (0.6 / Math.max(0.05, bright)) ** 0.36))
    this.renderer.toneMappingExposure = nearest(this.renderer.toneMappingExposure, wanted, pace)
  }

  private lighten(round: number, tick: number) {
    const { lamp } = this.effects
    this.light.intensity = lamp.power
    this.light.position.copy(lamp.at)
    for (const { tick: at, facts, eyes, ahead } of this.story.shotsIn(round, this.world.rays)) {
      if (at > tick) break
      if (tick - at > FLASH_LIGHT || facts.quiet || facts.hold === 'zap') continue
      const strong = FLASH_POWER * (1 - (tick - at) / FLASH_LIGHT)
      if (eyes.distanceTo(this.camera.position) > 1_400 || strong < this.light.intensity) continue
      this.light.intensity = strong
      this.light.position.copy(eyes).addScaledVector(ahead, 34)
    }
  }

  private overlay(isInside: boolean, pose: Pose | null, tick: number, end: number) {
    const { look } = this.screen
    look.uGrey.value = this.mode === 'above' ? 0 : this.effects.fogAt(this.camera.position, tick) * 0.965
    look.uGrade.value = this.mode === 'above' ? 0.5 : 1
    look.uGrain.value = chance(Math.floor(tick))
    look.uFlash.value = isInside ? this.story.blindness(this.focus!, tick) : 0
    look.uDead.value = this.mode === 'eyes' && !isInside ? smooth(0, 30, tick - end) * 0.55 : 0
    look.uScope.value = look.uSight.value = 0
    for (const hit of look.uHits.value) hit.set(0, 0, 0, 0)
    const { x: middleX, y: middleY, zoom } = this.glass.view
    look.uView.value.set(middleX, middleY, zoom)
    if (!isInside || !pose) return
    const facts = factsOf(pose.weapon)
    const isSniper = (facts.zooms?.length ?? 0) > 1
    if (pose.zoom && facts.zooms && !this.isLooking) {
      look.uScope.value = isSniper ? 1 : 2
      look.uBlur.value = unsteady(pose, SCOPING.find((back) => !poseAt(this.recording, this.round, this.focus!, tick - back)?.zoom) ?? Infinity)
    } else if (!isSniper) look.uSight.value = 1
    if (look.uSight.value) {
      const shot = this.story.since(this.story.shots[this.focus!]!, tick)
      const moving = Math.min(1, Math.hypot(pose.vx, pose.vy) / 250) * 7 * (1 - pose.duck * 0.5) + (pose.airborne ? 11 : 0)
      const shooting = shot < 40 ? facts.kick * 5 * Math.exp(-shot / 9) : 0
      const code = crosshairAt(this.recording, this.focus!, tick)
      const { x, y } = look.uSize.value
      this.screen.mark(markOf((code && readCrosshair(code)) || PLAIN, Math.min(y, x * WIDE), moving, shooting))
    }
    let hits = 0
    for (const wound of this.story.wounds[this.focus!]!.toReversed()) {
      const since = tick - wound[0]
      if (since < 0) continue
      if (since > HURT || hits === HITS) break
      const strong = Math.min(1, 0.62 + wound[3] / 130) * Math.min(1, (1 - since / HURT) * 1.8)
      const source = this.story.sourceOf(this.round, wound)
      const turn = source ? Math.atan2(source[1] - pose.y, source[0] - pose.x) - pose.yaw * RADIANS : 0
      look.uHits.value[hits++]!.set(-Math.sin(turn), Math.cos(turn), source ? strong : strong * 0.6, source ? 0.36 + Math.min(1, wound[3] / 100) * 0.3 : ALL_ROUND)
    }
  }

  private draw(isInside: boolean, pose: Pose | null) {
    const { renderer, screen, close, camera } = this
    const isAbove = this.mode === 'above'
    screen.begin(!isAbove || this.effects.isThere(this.tick, 'smoke', 'fire'))
    renderer.autoClear = true
    screen.add(this.scene, camera)
    screen.darken(camera, isAbove ? 0 : SHADING)
    this.effects.smoke?.draw(camera, screen.world)
    renderer.autoClear = false
    const hasHands = isInside && (this.isLooking || !(pose!.zoom && factsOf(pose!.weapon).zooms))
    if (this.front.children.length) screen.add(this.front, camera)
    if (hasHands) {
      close.position.copy(camera.position)
      close.quaternion.copy(camera.quaternion)
      close.updateMatrixWorld()
      this.flash.end(close)
      renderer.clearDepth()
      screen.add(this.inner, close)
    }
    screen.end()
  }

  private listen() {
    this.ears.at.copy(this.camera.position)
    this.camera.getWorldDirection(this.ears.ahead)
    this.ears.up.set(0, 1, 0).applyQuaternion(this.camera.quaternion)
  }

  floorBelow(x: number, y: number, z: number) {
    return floorOf(this.world.rays, x, y, z)
  }

  get rays() {
    return this.world.rays
  }

  dispose() {
    this.isGone = true
    if (this.wardrobe && this.wardrobe !== 'opening') this.wardrobe.close()
    this.first.dispose()
    this.blaze.dispose()
    for (const helper of this.helpers) helper.terminate()
    this.resize.disconnect()
    this.canvas.ownerDocument.removeEventListener('keydown', this.press)
    this.canvas.ownerDocument.removeEventListener('keyup', this.press)
    window.removeEventListener('blur', this.release)
    this.canvas.removeEventListener('webglcontextrestored', this.reflect)
    this.glass.dispose()
    this.above.dispose()
    this.around.dispose()
    for (const figure of this.figures) figure.dispose()
    this.effects.dispose()
    this.flash.dispose()
    this.screen.dispose()
    this.world.dispose()
    this.environment.dispose()
    this.renderer.dispose()
  }
}
