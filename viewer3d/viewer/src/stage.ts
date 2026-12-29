import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import type { GloveItem, WeaponItem } from '@/lib/data/catalog'
import { MAX_PIXEL_RATIO } from '@/lib/limits'
import { GloveFinish } from '@/lib/materials/glove'
import { GloveTargets } from '@/lib/materials/glove-shared'
import { loadAgent } from '@/lib/viewer/agent-view'
import { disposeMaterials } from '@/lib/viewer/dispose'
import { ModelLoader, type LoadSink } from '@/lib/viewer/model-loader'
import { TextureSource } from '@/lib/viewer/textures'
import { handsFov, loadHands } from './hands'
import { addNameTag } from './nametag'
import { addStatTrak } from './stattrak'
import { addStickers, type Sticker } from './stickers'
import { studioLight } from './studio'

export interface Part<T> {
  item: T
  float: number
  seed: number
}

export interface Plan {
  view: 'orbit' | 'hands' | 'agent'
  weapon: Part<WeaponItem> | null
  glove: Part<GloveItem> | null
  agent: string
  kills: number | null
  stickers: Sticker[]
  nametag: string
}

interface Shown {
  view: Plan['view']
  root: THREE.Object3D
  sink: LoadSink
  animate?: (now: number) => void
  inspect?: () => void
  count?: (kills: number) => void
}

const FOV = 30
const MARGIN = 1.12
const KNIFE_TILT = 0.95
const KEY_TURN = Math.PI / 12
const TURN_MS = 1100
const SPIN_MS = 3200
const KEY_LIGHT = new THREE.Vector3(3, 4, 5)
const PICTURE_WIDTH = 960
const PICTURE_BACKGROUND = '#191b20'
const RIM_LIGHT = new THREE.Vector3(-4, 2, -3)

const calm = matchMedia('(prefers-reduced-motion: reduce)')
const keyOf = ({ view, weapon, glove, agent, kills, stickers, nametag }: Plan) =>
  JSON.stringify([view, weapon?.item.id, glove?.item.id, view === 'orbit' ? '' : agent, kills !== null, stickers, nametag])
const clampFloat = ({ item, float }: Part<GloveItem | WeaponItem>) => Math.min(item.floatMax, Math.max(item.floatMin, float))

export class Stage {
  private readonly renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' })
  private readonly scene = new THREE.Scene()
  private readonly camera = new THREE.PerspectiveCamera(FOV, 1, 0.01, 100)
  private readonly controls: OrbitControls
  private readonly holder = new THREE.Group()
  private readonly gltf = new GLTFLoader()
  private readonly lights = [KEY_LIGHT, RIM_LIGHT].map((from, i) => ({ from, light: new THREE.DirectionalLight(0xffffff, [2.2, 1.2][i]) }))
  private plan: Plan | null = null
  private job: { key: string; done: Promise<void> } | null = null
  private shown: Shown | null = null
  private size = new THREE.Vector3(1, 1, 1)
  private readonly home = new THREE.Vector3()
  private turn: { since: number; length: number; angle: number } | null = null
  private swing = 0
  private frame = 0

  constructor(private readonly container: HTMLElement) {
    const { renderer, camera, scene } = this
    renderer.toneMapping = THREE.NeutralToneMapping
    renderer.toneMappingExposure = 1
    container.append(renderer.domElement)
    scene.environment = studioLight(renderer)
    scene.add(this.holder, ...this.lights.flatMap(({ light }) => [light, light.target]))
    this.controls = new OrbitControls(camera, renderer.domElement)
    Object.assign(this.controls, { enableDamping: true, dampingFactor: 0.07, rotateSpeed: 0.8, zoomToCursor: true, enablePan: false })
    this.controls.addEventListener('change', this.draw)
    renderer.domElement.addEventListener('dblclick', () => this.reset())
    new ResizeObserver(() => this.resize()).observe(container)
    this.resize()
  }

  show(plan: Plan): Promise<void> {
    this.plan = plan
    const key = keyOf(plan)
    if (this.job?.key === key) {
      if (this.shown) this.applyLook(this.shown)
      return this.job.done
    }
    const job = { key, done: Promise.resolve() }
    this.job = job
    job.done = this.load(plan, () => this.job !== job).catch((error: unknown) => {
      if (this.job === job) this.job = null
      throw error
    })
    return job.done
  }

  inspect(): void {
    if (this.shown?.inspect) this.shown.inspect()
    else if (!calm.matches) this.turn = { since: performance.now(), length: SPIN_MS, angle: -Math.PI * 2 }
    this.draw()
  }

  rotate(direction: number): void {
    if (!this.controls.enabled) return
    this.swing = THREE.MathUtils.clamp(this.swing + direction * KEY_TURN, -2 * KEY_TURN, 2 * KEY_TURN)
    this.draw()
  }

  reset(): void {
    this.swing = 0
    this.camera.position.copy(this.home)
    this.controls.target.set(0, 0, 0)
    this.controls.update()
    this.draw()
  }

  private async load(plan: Plan, stale: () => boolean): Promise<void> {
    const sink: LoadSink = { finishes: [], pending: [], disposables: [], hands: [] }
    const loader = new ModelLoader(this.renderer, new TextureSource(this.renderer, sink.disposables, stale), this.gltf, sink)
    let next: Shown | null = null
    try {
      next = await this.build(plan, loader, sink)
      await Promise.all(sink.pending)
      if (stale()) return this.release(next.root, sink)
      this.applyLook(next)
      next.animate?.(performance.now())
      await this.renderer.compileAsync(next.root, this.camera, this.scene)
      if (stale()) return this.release(next.root, sink)
    } catch (error) {
      this.release(next?.root ?? null, sink)
      throw error
    }
    const old = this.shown
    this.holder.clear()
    this.holder.add(next.root)
    this.shown = next
    if (old) this.release(old.root, old.sink)
    this.applyLook(next)
    this.enter(next)
  }

  private async build(plan: Plan, loader: ModelLoader, sink: LoadSink): Promise<Shown> {
    const { view, weapon, glove, agent, kills } = plan
    if (view === 'agent') {
      const { held, ...agentView } = await loadAgent(loader, agent, glove?.item ?? null, weapon?.item ?? null)
      if (held && weapon) await this.decorate(loader, held, weapon.item, plan)
      return { view, sink, ...agentView }
    }
    if (view === 'hands' && weapon) {
      const hands = await loadHands(loader, weapon.item, glove?.item ?? null, agent)
      await this.decorate(loader, hands.weapon, weapon.item, plan)
      return { view, sink, ...hands, count: await this.counter(loader, hands.weapon, weapon.item, kills) }
    }
    if (weapon) {
      const root = await loader.weapon(weapon.item)
      await this.decorate(loader, root, weapon.item, plan)
      return { view, root, sink, count: await this.counter(loader, root, weapon.item, kills) }
    }
    const root = await loader.gloves(glove!.item)
    for (const { side, mesh } of sink.hands) mesh.rotation.set(0, side === 'right' ? -Math.PI / 2 : Math.PI / 2, Math.PI)
    return { view, root, sink }
  }

  private async decorate(loader: ModelLoader, root: THREE.Object3D, { spots, nametag }: WeaponItem, plan: Plan): Promise<void> {
    await addStickers(loader, root, spots, plan.stickers)
    if (nametag && plan.nametag) await addNameTag(loader, root, nametag, plan.nametag).catch(() => undefined)
  }

  private counter(loader: ModelLoader, root: THREE.Object3D, { stattrak }: WeaponItem, kills: number | null) {
    return stattrak && kills !== null ? addStatTrak(loader, root, stattrak).catch(() => undefined) : undefined
  }

  private applyLook({ sink, count }: Shown): void {
    const { weapon, glove, kills } = this.plan!
    for (const finish of sink.finishes) {
      const part = finish instanceof GloveFinish ? glove : weapon
      if (part) finish.update(this.renderer, clampFloat(part), part.seed)
    }
    if (kills !== null) count?.(kills)
    this.draw()
  }

  private enter({ view, root }: Shown): void {
    const { camera, controls, holder } = this
    controls.enabled = view !== 'hands'
    holder.rotation.set(0, 0, 0)
    this.turn = null
    this.swing = 0
    if (view === 'hands') {
      camera.position.set(0, 0, 0)
      camera.lookAt(0, 0, 1)
      this.resize()
      return
    }
    root.updateMatrixWorld(true)
    this.size = new THREE.Box3().setFromObject(root).getSize(this.size)
    if (view === 'orbit' && this.size.y > Math.max(this.size.x, this.size.z)) {
      if (this.size.x <= this.size.z) root.rotation.x = -KNIFE_TILT
      else root.rotation.z = KNIFE_TILT
      root.updateMatrixWorld(true)
    }
    const box = new THREE.Box3().setFromObject(root)
    box.getSize(this.size)
    root.position.sub(box.getCenter(new THREE.Vector3()))
    this.resize()
    this.reset()
    if (!calm.matches) this.turn = { since: performance.now(), length: TURN_MS, angle: -0.7 }
  }

  private placeHome(): void {
    const { size, camera } = this
    const along = size.x <= size.z
    const [across, depth] = along ? [size.z, size.x] : [size.x, size.z]
    const half = Math.tan(THREE.MathUtils.degToRad(FOV / 2))
    const distance = depth / 2 + (Math.max(size.y, across / camera.aspect) / (2 * half)) * MARGIN
    this.home.set(along ? 1 : 0.12, 0.08, along ? 0.12 : 1).setLength(distance)
    this.controls.minDistance = depth / 2 + distance * 0.12
    this.controls.maxDistance = distance * 1.8
  }

  capture(): string {
    cancelAnimationFrame(this.frame)
    this.tick(performance.now())
    const source = this.renderer.domElement
    const scale = Math.min(1, PICTURE_WIDTH / source.width)
    const picture = Object.assign(document.createElement('canvas'), { width: Math.round(source.width * scale), height: Math.round(source.height * scale) })
    const brush = picture.getContext('2d')!
    brush.fillStyle = PICTURE_BACKGROUND
    brush.fillRect(0, 0, picture.width, picture.height)
    brush.drawImage(source, 0, 0, picture.width, picture.height)
    return picture.toDataURL('image/jpeg', 0.85)
  }

  private resize(): void {
    const { renderer, camera, container, controls } = this
    const [width, height] = [container.clientWidth || 1, container.clientHeight || 1]
    const untouched = camera.position.distanceTo(this.home) < 1e-6 && controls.target.lengthSq() < 1e-12
    renderer.setPixelRatio(Math.min(devicePixelRatio, MAX_PIXEL_RATIO))
    renderer.setSize(width, height)
    camera.aspect = width / height
    camera.fov = this.shown?.view === 'hands' ? handsFov(camera.aspect) : FOV
    camera.updateProjectionMatrix()
    if (this.shown?.view !== 'hands') {
      this.placeHome()
      if (untouched) this.reset()
    }
    this.draw()
  }

  private readonly draw = (): void => {
    this.frame ||= requestAnimationFrame(this.tick)
  }

  private readonly tick = (now: number): void => {
    this.frame = 0
    const { shown, holder, camera, controls, turn } = this
    if (turn) {
      const left = 1 - Math.min(1, Math.max(0, now - turn.since) / turn.length)
      holder.rotation.y = turn.angle * left ** 3
      if (!left) this.turn = null
    }
    if (this.swing) {
      const step = calm.matches || Math.abs(this.swing) < 1e-3 ? this.swing : this.swing * 0.15
      this.swing -= step
      camera.position.sub(controls.target).applyAxisAngle(camera.up, step).add(controls.target)
    }
    shown?.animate?.(now)
    if (controls.enabled) controls.update()
    for (const { from, light } of this.lights) {
      if (shown?.view === 'hands') light.position.copy(from).applyQuaternion(camera.quaternion)
      else light.position.copy(from)
    }
    this.renderer.render(this.scene, camera)
    if (this.turn || this.swing || shown?.animate) this.draw()
  }

  private release(root: THREE.Object3D | null, sink: LoadSink): void {
    const materials = new Set<THREE.Material>()
    root?.traverse((node) => {
      if (!(node instanceof THREE.Mesh)) return
      node.geometry.dispose()
      for (const material of [node.material].flat()) materials.add(material)
    })
    disposeMaterials(materials)
    for (const finish of sink.finishes) finish.dispose()
    for (const dispose of sink.disposables) dispose()
    if (!this.shown?.sink.finishes.some((finish) => finish instanceof GloveFinish)) GloveTargets.releaseScratch()
  }
}
