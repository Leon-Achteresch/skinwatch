import {
  AdditiveBlending, AmbientLight, BufferAttribute, BufferGeometry, CanvasTexture, CapsuleGeometry, Color, ConeGeometry, DirectionalLight, DoubleSide, Fog, GridHelper, Group, HemisphereLight, Line, LineBasicMaterial, LineSegments, Mesh, MeshBasicMaterial, MeshStandardMaterial, PerspectiveCamera, Plane, RingGeometry, Scene, SphereGeometry, Sprite, SpriteMaterial, SRGBColorSpace, Vector3, WebGLRenderer,
} from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import type { MatchReport } from '@/bindings/MatchReport'
import { type MapPlace, RADAR_SIZE } from '../maps'
import { type Flight, type Pose, poseAt, type Recording } from './decode'

export type CameraMode = 'free' | 'follow' | 'eyes'

export interface Ground {
  walls: ArrayBuffer | null
  place: MapPlace | undefined
  pictures: string[]
}

export const SIDE_COLORS = { t: '#f5a524', ct: '#60a5fa' } as const
const ME = '#b8f03c'
const SKY = 0x101012
const EYES = 64
const EYES_DUCKED = 46
const BODY = 56
const FOV = 74
const FOV_FREE = 50
const FOV_SCOPED = 30
const CUT_ABOVE = 110
const SMOKE_RADIUS = 144
const FIRE_RADIUS = 130
const POP_TICKS = 24
const SHOT_TICKS = 5
const SHOT_LENGTH = 1_400
const MOST_SHOTS = 40
const TRAIL_TICKS = 60
const RADIANS = Math.PI / 180
const HEAD_BYTES = 16

interface Actor {
  root: Group
  body: Mesh<CapsuleGeometry, MeshStandardMaterial>
  gun: Group
  label: Sprite
  ring: Mesh<RingGeometry, MeshBasicMaterial>
  cross: LineSegments
}

const direction = (yaw: number, pitch: number) =>
  new Vector3(Math.cos(yaw * RADIANS) * Math.cos(pitch * RADIANS), Math.sin(yaw * RADIANS) * Math.cos(pitch * RADIANS), -Math.sin(pitch * RADIANS))

function parseWalls(buffer: ArrayBuffer) {
  const view = new DataView(buffer)
  const [vertices, triangles] = [view.getUint32(8, true), view.getUint32(12, true)]
  const wanted = HEAD_BYTES + vertices * 12 + triangles * 12
  if (view.getUint32(0, false) !== 0x41574d48 || buffer.byteLength < wanted) return null
  return {
    places: new Float32Array(buffer.slice(HEAD_BYTES, HEAD_BYTES + vertices * 12)),
    corners: new Uint32Array(buffer.slice(HEAD_BYTES + vertices * 12, wanted)),
  }
}

async function floorTexture(url: string): Promise<CanvasTexture> {
  const image = new Image()
  image.src = url
  await image.decode()
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = RADAR_SIZE
  const paint = canvas.getContext('2d')!
  paint.fillStyle = '#26262b'
  paint.fillRect(0, 0, RADAR_SIZE, RADAR_SIZE)
  paint.drawImage(image, 0, 0, RADAR_SIZE, RADAR_SIZE)
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  texture.anisotropy = 8
  return texture
}

function nameSprite(name: string, color: string): Sprite {
  const canvas = document.createElement('canvas')
  canvas.width = 512
  canvas.height = 96
  const paint = canvas.getContext('2d')!
  paint.font = '600 52px "Inter Variable", system-ui, sans-serif'
  paint.textAlign = 'center'
  paint.textBaseline = 'middle'
  paint.lineWidth = 10
  paint.strokeStyle = 'rgba(16,16,18,0.85)'
  paint.strokeText(name, 256, 48, 490)
  paint.fillStyle = color
  paint.fillText(name, 256, 48, 490)
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  const sprite = new Sprite(new SpriteMaterial({ map: texture, transparent: true, depthTest: false, sizeAttenuation: false }))
  sprite.scale.set(0.13, 0.0245, 1)
  sprite.renderOrder = 10
  return sprite
}

export class Arena {
  private readonly renderer: WebGLRenderer
  private readonly scene = new Scene()
  private readonly world = new Group()
  private readonly camera = new PerspectiveCamera(FOV_FREE, 1, 4, 30_000)
  private readonly controls: OrbitControls
  private readonly cut = new Plane(new Vector3(0, -1, 0), 10_000)
  private readonly actors: Actor[]
  private readonly shots: Line[]
  private readonly flights = new Map<Flight, Group>()
  private readonly bomb: Mesh<SphereGeometry, MeshBasicMaterial>
  private readonly resize: ResizeObserver
  private readonly center = new Vector3()
  private round = -1
  private isPlaced = false
  private poses: (Pose | null)[] = []
  private readonly lastAlive: (Pose | null)[] = []

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly recording: Recording,
    private readonly report: MatchReport,
    private readonly me: number | null,
  ) {
    this.renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
    this.renderer.clippingPlanes = []
    this.renderer.localClippingEnabled = true
    this.scene.background = new Color(SKY)
    this.scene.fog = new Fog(SKY, 5_000, 14_000)
    this.world.rotation.x = -Math.PI / 2
    this.scene.add(this.world, new HemisphereLight(0xffffff, 0x3a3a44, 1.6), new AmbientLight(0xffffff, 0.5))
    const sun = new DirectionalLight(0xfff2dd, 1.7)
    sun.position.set(0.5, 1, 0.3)
    this.scene.add(sun)
    this.camera.position.set(0, 2_600, 2_200)
    this.controls = new OrbitControls(this.camera, canvas)
    this.controls.enableDamping = true
    this.controls.dampingFactor = 0.12
    this.controls.maxPolarAngle = Math.PI * 0.49
    this.controls.minDistance = 120
    this.controls.maxDistance = 7_500
    this.actors = report.players.map((_, index) => this.actor(index))
    const shotMaterial = new LineBasicMaterial({ color: 0xfff1b8, transparent: true, opacity: 0.8, blending: AdditiveBlending })
    this.shots = Array.from({ length: MOST_SHOTS }, () => {
      const line = new Line(new BufferGeometry().setFromPoints([new Vector3(), new Vector3()]), shotMaterial)
      line.frustumCulled = false
      line.visible = false
      this.world.add(line)
      return line
    })
    this.bomb = new Mesh(new SphereGeometry(14, 16, 12), new MeshBasicMaterial({ color: 0xef4444 }))
    this.bomb.visible = false
    this.world.add(this.bomb)
    this.resize = new ResizeObserver(() => this.fit())
    this.resize.observe(canvas.parentElement ?? canvas)
    this.fit()
  }

  private fit() {
    const { clientWidth, clientHeight } = this.canvas.parentElement ?? this.canvas
    if (!clientWidth || !clientHeight) return
    this.renderer.setSize(clientWidth, clientHeight, false)
    this.camera.aspect = clientWidth / clientHeight
    this.camera.updateProjectionMatrix()
  }

  private actor(index: number): Actor {
    const color = this.colorOf(index, 0)
    const root = new Group()
    const body = new Mesh(new CapsuleGeometry(13, BODY - 26, 6, 14), new MeshStandardMaterial({ color, roughness: 0.55 }))
    body.rotation.x = Math.PI / 2
    const head = new Mesh(new SphereGeometry(8.5, 18, 14), new MeshStandardMaterial({ color: 0xf5f5f5, roughness: 0.5 }))
    const gun = new Group()
    const barrel = new Mesh(new CapsuleGeometry(1.6, 24, 3, 6), new MeshStandardMaterial({ color: 0x18181b }))
    barrel.rotation.z = Math.PI / 2
    barrel.position.set(22, -6, -9)
    const sight = new Mesh(new ConeGeometry(34, 120, 20, 1, true), new MeshBasicMaterial({ color, transparent: true, opacity: 0.13, depthWrite: false, side: DoubleSide }))
    sight.rotation.z = Math.PI / 2
    sight.position.x = 66
    gun.add(head, barrel, sight)
    const ring = new Mesh(new RingGeometry(20, 25, 28), new MeshBasicMaterial({ color, transparent: true, opacity: 0.85, side: DoubleSide }))
    ring.position.z = 2
    const label = nameSprite(this.report.players[index]!.name, index === this.me ? ME : '#f5f5f5')
    label.position.z = 96
    const cross = new LineSegments(
      new BufferGeometry().setFromPoints([new Vector3(-14, -14, 4), new Vector3(14, 14, 4), new Vector3(-14, 14, 4), new Vector3(14, -14, 4)]),
      new LineBasicMaterial({ color }),
    )
    cross.visible = false
    root.add(body, gun, ring, label)
    this.world.add(root, cross)
    return { root, body, gun, label, ring, cross }
  }

  private colorOf(player: number, round: number) {
    if (player === this.me) return ME
    const side = this.report.rounds[round]?.sides[this.report.players[player]!.team] ?? 't'
    return SIDE_COLORS[side]
  }

  async setGround({ walls, place, pictures }: Ground) {
    const parsed = walls && parseWalls(walls)
    if (!parsed) return this.flatGround()
    const { places, corners } = parsed
    const textures = place ? await Promise.all(pictures.map(floorTexture)) : []
    const count = corners.length / 3
    const groups: number[][] = [[], [], []]
    const [a, b, c, normal] = [new Vector3(), new Vector3(), new Vector3(), new Vector3()]
    for (let triangle = 0; triangle < count; triangle++) {
      a.fromArray(places, corners[triangle * 3]! * 3)
      b.fromArray(places, corners[triangle * 3 + 1]! * 3).sub(a)
      c.fromArray(places, corners[triangle * 3 + 2]! * 3).sub(a)
      normal.crossVectors(b, c).normalize()
      const isFloor = Math.abs(normal.z) > 0.65 && textures.length > 0
      const isBelow = place?.below != null && textures.length > 1 && a.z < place.below
      groups[isFloor ? (isBelow ? 1 : 0) : 2]!.push(triangle)
    }
    const position = new Float32Array(corners.length * 3)
    const uv = new Float32Array(corners.length * 2)
    const geometry = new BufferGeometry()
    let at = 0
    for (const [index, triangles] of groups.entries()) {
      geometry.addGroup(at, triangles.length * 3, index)
      for (const triangle of triangles) {
        for (let corner = 0; corner < 3; corner++, at++) {
          const from = corners[triangle * 3 + corner]! * 3
          const [x, y] = [places[from]!, places[from + 1]!]
          position.set([x, y, places[from + 2]!], at * 3)
          if (place) uv.set([(x - place.x) / place.scale / RADAR_SIZE, 1 - (place.y - y) / place.scale / RADAR_SIZE], at * 2)
        }
      }
    }
    geometry.setAttribute('position', new BufferAttribute(position, 3))
    geometry.setAttribute('uv', new BufferAttribute(uv, 2))
    geometry.computeVertexNormals()
    const shared = { roughness: 1, metalness: 0, side: DoubleSide, clippingPlanes: [this.cut] }
    const wall = new MeshStandardMaterial({ ...shared, color: 0x55555f })
    const floors = textures.map((map) => new MeshStandardMaterial({ ...shared, map }))
    this.world.add(new Mesh(geometry, [floors[0] ?? wall, floors[1] ?? floors[0] ?? wall, wall]))
  }

  private flatGround() {
    const grid = new GridHelper(8_000, 80, 0x525252, 0x2a2a2d)
    const first = this.recording.rounds[0]?.tracks[0]
    grid.rotation.x = Math.PI / 2
    grid.position.set(first?.x[0] ?? 0, first?.y[0] ?? 0, (first?.z[0] ?? 0) - 2)
    this.world.add(grid)
  }

  private flight(flight: Flight): Group {
    const known = this.flights.get(flight)
    if (known) return known
    const color = { smoke: 0xd4d4d8, flash: 0xffffff, he: 0x22c55e, fire: 0xf97316, decoy: 0x8a8a90 }[flight.kind]
    const group = new Group()
    const ball = new Mesh(new SphereGeometry(6, 12, 10), new MeshBasicMaterial({ color }))
    const trail = new Line(
      new BufferGeometry().setFromPoints(flight.path.map(([, x, y, z]) => new Vector3(x, y, z))),
      new LineBasicMaterial({ color, transparent: true, opacity: 0.55 }),
    )
    const radius = { smoke: SMOKE_RADIUS, fire: FIRE_RADIUS, flash: 90, he: 110, decoy: 20 }[flight.kind]
    const cloud = new Mesh(
      new SphereGeometry(radius, 26, 18),
      flight.kind === 'smoke'
        ? new MeshStandardMaterial({ color: 0xb4b4bb, transparent: true, opacity: 0.72, roughness: 1, depthWrite: false })
        : new MeshBasicMaterial({ color, transparent: true, opacity: 0.4, depthWrite: false, blending: AdditiveBlending }),
    )
    if (flight.kind === 'fire') cloud.scale.z = 0.22
    const end = flight.path.at(-1)
    if (end) cloud.position.set(end[1], end[2], end[3] + (flight.kind === 'smoke' ? 50 : 0))
    group.add(ball, trail, cloud)
    this.world.add(group)
    this.flights.set(flight, group)
    return group
  }

  private moveFlights(tick: number) {
    for (const flight of this.recording.grenades) {
      const start = flight.path[0]?.[0]
      const burst = flight.burst ?? flight.path.at(-1)?.[0]
      if (start === undefined || burst === undefined) continue
      const until = flight.until ?? burst + POP_TICKS
      const isShown = tick >= start && tick <= Math.max(until, burst + TRAIL_TICKS)
      if (!isShown) {
        const known = this.flights.get(flight)
        if (known) known.visible = false
        continue
      }
      const group = this.flight(flight)
      const [ball, trail, cloud] = group.children as [Mesh, Line, Mesh]
      group.visible = true
      const next = flight.path.findIndex(([at]) => at > tick)
      const last = flight.path[next === -1 ? flight.path.length - 1 : Math.max(0, next - 1)]!
      const then = next === -1 ? last : flight.path[next]!
      const part = then[0] > last[0] ? (tick - last[0]) / (then[0] - last[0]) : 0
      ball.visible = tick < burst
      ball.position.set(last[1] + (then[1] - last[1]) * part, last[2] + (then[2] - last[2]) * part, last[3] + (then[3] - last[3]) * part)
      trail.visible = tick < burst + TRAIL_TICKS
      cloud.visible = tick >= burst && tick <= until
      if (flight.kind === 'smoke' && cloud.visible) cloud.scale.setScalar(Math.min(1, 0.3 + (tick - burst) / 45))
      if (flight.kind === 'flash' || flight.kind === 'he') cloud.scale.setScalar(Math.max(0.05, 1 - (tick - burst) / POP_TICKS))
    }
  }

  private moveShots(tick: number) {
    let used = 0
    for (const [at, player] of this.recording.shots) {
      if (at > tick) break
      if (at < tick - SHOT_TICKS || used >= this.shots.length) continue
      const pose = poseAt(this.recording, this.round, player, at)
      const line = this.shots[used]!
      if (!pose?.alive) continue
      const from = new Vector3(pose.x, pose.y, pose.z + (pose.ducks ? EYES_DUCKED : EYES) - 6)
      const ahead = direction(pose.yaw, pose.pitch)
      line.geometry.setFromPoints([from.clone().addScaledVector(ahead, 24), from.addScaledVector(ahead, SHOT_LENGTH)])
      line.visible = true
      used += 1
    }
    for (const line of this.shots.slice(used)) line.visible = false
  }

  private moveBomb(tick: number) {
    const { planted, end } = this.report.rounds[this.round] ?? { planted: null, end: 0 }
    const isThere = planted !== null && tick >= planted
    this.bomb.visible = isThere
    if (!isThere) return
    if (this.bomb.userData.round !== this.round) {
      const planter = this.recording.rounds[this.round]!.tracks.findIndex((_, index) => poseAt(this.recording, this.round, index, planted - 8)?.bomb)
      const at = poseAt(this.recording, this.round, planter, planted)
      if (!at) return void (this.bomb.visible = false)
      this.bomb.position.set(at.x, at.y, at.z + 8)
      this.bomb.userData.round = this.round
    }
    const isLit = tick >= end || Math.floor(tick / 24) % 2 === 0
    this.bomb.material.color.set(isLit ? 0xef4444 : 0x5c1a1a)
  }

  show(round: number, tick: number, mode: CameraMode, focus: number | null): (Pose | null)[] {
    if (round !== this.round) {
      this.round = round
      this.lastAlive.length = 0
      for (const [index, { body, gun, ring, cross }] of this.actors.entries()) {
        const color = this.colorOf(index, round)
        body.material.color.set(color)
        ring.material.color.set(color)
        ;((gun.children[2] as Mesh).material as MeshBasicMaterial).color.set(color)
        ;(cross.material as LineBasicMaterial).color.set(color)
      }
    }
    this.poses = this.actors.map((actor, index) => {
      const pose = poseAt(this.recording, round, index, tick)
      const isShown = !!pose?.alive
      actor.root.visible = isShown && !(mode === 'eyes' && index === focus)
      actor.cross.visible = !!pose && !isShown && tick > (this.recording.rounds[round]?.from ?? 0)
      if (!pose) return pose
      if (!isShown) {
        actor.cross.position.set(pose.x, pose.y, pose.z)
        return pose
      }
      const eyes = pose.ducks ? EYES_DUCKED : EYES
      actor.root.position.set(pose.x, pose.y, pose.z)
      actor.body.scale.y = pose.ducks ? 0.7 : 1
      actor.body.position.z = (eyes - 8) / 2
      actor.gun.position.z = eyes
      actor.gun.rotation.set(0, 0, 0)
      actor.gun.rotateZ(pose.yaw * RADIANS)
      actor.gun.rotateY(pose.pitch * RADIANS)
      actor.label.visible = mode !== 'eyes'
      actor.ring.scale.setScalar(index === focus ? 1.5 : 1)
      return pose
    })
    this.moveFlights(tick)
    this.moveShots(tick)
    this.moveBomb(tick)
    this.moveCamera(mode, focus)
    this.renderer.render(this.scene, this.camera)
    return this.poses
  }

  private moveCamera(mode: CameraMode, focus: number | null) {
    const pose = focus === null ? null : this.poses[focus]
    const fov = mode === 'eyes' ? (pose?.scoped ? FOV_SCOPED : FOV) : FOV_FREE
    if (Math.abs(this.camera.fov - fov) > 0.1) {
      this.camera.fov = fov
      this.camera.updateProjectionMatrix()
    }
    this.controls.enabled = mode !== 'eyes'
    if (mode === 'eyes' && pose) {
      const eyes = new Vector3(pose.x, pose.z + (pose.ducks ? EYES_DUCKED : EYES), -pose.y)
      const ahead = direction(pose.yaw, pose.pitch)
      this.camera.position.copy(eyes)
      this.camera.lookAt(eyes.x + ahead.x, eyes.y + ahead.z, eyes.z - ahead.y)
      this.cut.constant = 100_000
      this.isPlaced = false
      return
    }
    const seen = (mode === 'follow' && pose ? [pose] : this.poses.filter((each) => each?.alive)).filter((each) => each !== null && each !== undefined)
    if (seen.length) {
      const sum = seen.reduce((all, { x, y, z }) => all.add(new Vector3(x, z, -y)), new Vector3()).divideScalar(seen.length)
      const highest = Math.max(...seen.map(({ z }) => z))
      this.cut.constant = this.isPlaced ? this.cut.constant + (highest + CUT_ABOVE - this.cut.constant) * 0.08 : highest + CUT_ABOVE
      if (!this.isPlaced) {
        const away = mode === 'follow' ? new Vector3(0, 620, 480) : new Vector3(0, 2_900, 1_700)
        this.controls.target.copy(sum)
        this.camera.position.copy(sum).add(away)
        this.center.copy(sum)
        this.isPlaced = true
      } else if (mode === 'follow') {
        const step = sum.sub(this.controls.target).multiplyScalar(0.14)
        this.controls.target.add(step)
        this.camera.position.add(step)
      }
    }
    this.controls.update()
  }

  recenter() {
    this.isPlaced = false
  }

  dispose() {
    this.resize.disconnect()
    this.controls.dispose()
    this.scene.traverse((part) => {
      const { geometry, material } = part as Partial<Mesh>
      geometry?.dispose()
      for (const each of [material ?? []].flat()) {
        ;(each as MeshBasicMaterial).map?.dispose()
        each.dispose()
      }
    })
    this.renderer.dispose()
  }
}
