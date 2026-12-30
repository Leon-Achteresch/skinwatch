import { type BufferGeometry, ClampToEdgeWrapping, DefaultLoadingManager, type Material, Mesh, type Texture, type WebGLRenderer } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { addressOf, dataPath, GAME_ROOT, readFrom } from 'viewer/lib/asset-layout'
import type { AgentModel } from 'viewer/lib/data/agents'
import { type CatalogIndex, type DrawCall, type GloveItem, loadIndex, loadItem, type Paint, readData, VANILLA, type WeaponItem } from 'viewer/lib/data/catalog'
import type { LoadTexture } from 'viewer/lib/materials/composite'
import { WeaponComposite } from 'viewer/lib/materials/composite'
import { gloveFinishes } from 'viewer/lib/materials/glove'
import { plainFinish } from 'viewer/lib/materials/plain'
import { WeaponFinish } from 'viewer/lib/materials/weapon'
import { hiddenPart, LOOSE_PIECES, nameDrawCalls, removeDetachedIslands } from 'viewer/lib/viewer/geometry'
import { adoptAncestors, anchorTorsoToArms, type ArmsSkeleton, CM_INV } from 'viewer/lib/viewer/skeleton'
import { TextureSource } from 'viewer/lib/viewer/textures'
import { skinFinder } from 'viewer/resolve'
import type { Skin } from '../decode'
import { copyOf } from './actor'
import type { Powder } from './blast'
import type { FireBook, Sheet } from './fire'
import type { Ground } from './ground'
import { type Motion, readMotion } from './motion'
import { Pictures } from './pictures'

export interface Piece {
  geometry: BufferGeometry
  material: Material
}

export interface Layer {
  pieces: Piece[]
  skeleton: ArmsSkeleton
}

export interface Dressed {
  layers: Layer[]
  isOld: boolean
  dispose: () => void
}

export interface Studio {
  light: (material: Material, isClose: boolean) => Material
  warm: (pieces: readonly Piece[], isClose: boolean) => Promise<unknown>
}

export interface Hearth {
  book: FireBook
  names: string[]
  sheets: Texture[]
  casings: Map<string, Piece>
  ground: Ground | null
  powder: Powder | null
}

interface Shape {
  geometry: BufferGeometry
  call: DrawCall
}

interface Gear {
  items: Record<string, { index: number; glb: string; meshes: Record<string, DrawCall[]>; skeleton: ArmsSkeleton }>
  agents: { id: string; index: number; model: string }[]
  models: Record<string, AgentModel>
}

interface Agents {
  agents: { id: string; index: number; model: string }[]
  models: Record<string, AgentModel>
}

export type Closeness = 'near' | 'quick' | 'far'

const NAMED: Record<string, string> = { Splittergranate: 'weapon_hegrenade', Blendgranate: 'weapon_flashbang', Rauchgranate: 'weapon_smokegrenade', Köder: 'weapon_decoy', Bombe: 'weapon_c4' }
const [T_KNIFE, MOLOTOV] = [59, 46]
const LARGE = { near: { paint: 2048, glove: 1024, picture: 2048 }, quick: { paint: 512, glove: 512, picture: 512 }, far: { paint: 512, glove: 256, picture: 512 }, body: 1024, fire: 2048 } as const
const SMALL = { near: { paint: 1024, glove: 512, picture: 1024 }, quick: { paint: 512, glove: 256, picture: 512 }, far: { paint: 256, glove: 256, picture: 256 }, body: 512, fire: 1024 } as const
const SHELL = 256
const ROUGH = 512
const SMALLER = [512, 1024] as const
const KEPT = { near: 14, quick: 8, far: 40 } as const
const FRESH = 60

const keyOf = (item: string, skin: Skin | null) => `${item}/${skin ? `${skin.paint}/${skin.seed}/${skin.wear}` : ''}`

class Shelf<T extends { dispose: () => void }> {
  private readonly all = new Map<string, { value: T | null; used: number }>()
  private readonly lost = new Set<string>()

  constructor(private readonly most: number) {}

  take(key: string, make: () => Promise<T>): T | null {
    const known = this.all.get(key)
    if (known) {
      known.used = performance.now()
      this.all.delete(key)
      this.all.set(key, known)
      return known.value
    }
    if (this.lost.has(key)) return null
    const entry = { value: null as T | null, used: performance.now() }
    this.all.set(key, entry)
    make().then(
      (value) => {
        if (this.all.get(key) === entry) entry.value = value
        else value.dispose()
      },
      () => {
        this.all.delete(key)
        this.lost.add(key)
      },
    )
    this.sweep()
    return null
  }

  has(key: string) {
    return !!this.all.get(key)?.value
  }

  misses(key: string) {
    return this.lost.has(key)
  }

  drop(key: string) {
    this.all.get(key)?.value?.dispose()
    this.all.delete(key)
  }

  get isBusy() {
    return [...this.all.values()].some(({ value }) => !value)
  }

  private sweep() {
    for (const [key, { value, used }] of this.all) {
      if (this.all.size <= this.most) return
      if (!value || performance.now() - used < FRESH * 1_000) continue
      this.all.delete(key)
      value.dispose()
    }
  }

  clear() {
    for (const { value } of this.all.values()) value?.dispose()
    this.all.clear()
  }
}

export class Wardrobe {
  private readonly loader = new GLTFLoader()
  private readonly shapes = new Map<string, Promise<Shape[]>>()
  private readonly motions = new Map<string, Motion | 'loading' | 'missing'>()
  private readonly find: ReturnType<typeof skinFinder>
  private readonly byName: ReadonlyMap<string, string>
  private readonly byIndex: ReadonlyMap<number, string>
  private readonly shelves = { near: new Shelf<Dressed>(KEPT.near), quick: new Shelf<Dressed>(KEPT.quick), far: new Shelf<Dressed>(KEPT.far) }
  private readonly pictures = new Pictures()
  private isGone = false
  private hasSmaller: boolean | null = null
  hearth: Hearth | null = null
  private kindling: Promise<void> | null = null
  isLit = false
  private dropSheets = () => {}

  static async open(address: string, renderer: WebGLRenderer, studio: Studio, isSmall: boolean): Promise<Wardrobe> {
    const page = await fetch(address)
    const version = /data-version="(\w*)"/.exec(page.ok ? await page.text() : '')?.[1]
    readFrom(new URL('.', address).href, version || undefined)
    DefaultLoadingManager.setURLModifier(addressOf)
    const [index, gear, agents, skeletons, arms] = await Promise.all([
      loadIndex(), readData<Gear>('replay/gear.json'), readData<Agents>('agents.json'),
      readData<Record<string, ArmsSkeleton>>('firstperson/weapon_skeletons.json'), readData<Record<string, ArmsSkeleton>>('firstperson/arms_models.json'),
    ])
    return new Wardrobe(renderer, studio, isSmall ? SMALL : LARGE, index, gear, agents, skeletons, arms)
  }

  private constructor(
    private readonly renderer: WebGLRenderer,
    private readonly studio: Studio,
    private readonly sizes: typeof LARGE | typeof SMALL,
    index: CatalogIndex,
    private readonly gear: Gear,
    private readonly agents: Agents,
    private readonly skeletons: Record<string, ArmsSkeleton>,
    private readonly arms: Record<string, ArmsSkeleton>,
  ) {
    this.find = skinFinder(index)
    this.byName = new Map(Object.entries(index.items).map(([item, { displayName }]) => [displayName, item]))
    this.byIndex = new Map([...Object.entries(index.items).map(([item, { defindex }]) => [defindex, item] as const), ...Object.entries(gear.items).map(([item, { index: own }]) => [own, item] as const)])
  }

  kindle() {
    this.kindling ??= this.stoke().catch(() => {}).then(() => void (this.isLit = true))
  }

  calm() {
    this.pictures.isHurried = false
  }

  get isHurried() {
    return this.pictures.isHurried
  }

  private async stoke() {
    const book = await readData<FireBook>('replay/fire.json')
    const names = Object.keys(book.sheets)
    const [pictures, skins] = [this.textures('near', this.sizes.fire), this.textures('far', SHELL)]
    const known = new Map<string, Promise<Texture>>()
    const sheetOf = ({ file }: Sheet) => {
      let sheet = known.get(file)
      if (!sheet) known.set(file, (sheet = pictures.load(GAME_ROOT + file, true, [ClampToEdgeWrapping, ClampToEdgeWrapping])))
      return sheet
    }
    const [sheets, casings] = await Promise.all([
      Promise.all(names.map((name) => sheetOf(book.sheets[name]!))),
      Promise.all(Object.entries(book.casings).map(async ([name, { glb, meshes }]) => {
        const [shape] = await this.shapesOf(GAME_ROOT + glb, meshes, glb, (mesh) => mesh === 'high')
        return shape ? [[name, { geometry: shape.geometry, material: await this.plain(shape.call, skins.load, false) }] as const] : []
      })),
    ])
    const drop = () => [pictures, skins].forEach((each) => each.drop())
    if (this.isGone) return drop()
    this.dropSheets = drop
    const hearth: Hearth = (this.hearth = { book, names, sheets, casings: new Map(casings.flat()), ground: null, powder: null })
    const { ground, blast } = book
    const lit = async <K extends string>(all: Record<K, Sheet>) => Object.fromEntries(await Promise.all(Object.entries<Sheet>(all).map(async ([name, sheet]) => [name, await sheetOf(sheet)]))) as Record<K, Texture>
    await Promise.all([
      ground && lit(ground.sheets).then((sheets) => (hearth.ground = { plan: ground, sheets })),
      blast && lit(blast.sheets).then((sheets) => (hearth.powder = { plan: blast, sheets: Object.values(sheets) })),
    ])
  }

  isMissing(item: string, skin: Skin | null, near: Closeness) {
    return this.motions.get(item) === 'missing' || this.shelves[near].misses(keyOf(item, skin))
  }

  get isBusy() {
    return this.shelves.near.isBusy || this.shelves.quick.isBusy
  }

  itemBy(index: number): string | null {
    return this.byIndex.get(index) ?? null
  }

  itemOf(name: string, skin: Skin | null, load: readonly number[]): string | null {
    const found = skin && this.find.byIndex(skin.item, skin.paint)
    if (found) return found.item
    if (skin) return this.itemBy(skin.item)
    if (name === 'Messer') return load.includes(T_KNIFE) ? 'weapon_knife_t' : 'weapon_knife'
    if (name === 'Brandgranate') return load.includes(MOLOTOV) ? 'weapon_molotov' : 'weapon_incgrenade'
    return NAMED[name] ?? this.byName.get(name) ?? null
  }

  motion(item: string, from: 'hands' | 'body' = 'hands'): Motion | null {
    const key = from === 'hands' ? item : `${from}/${item}`
    const known = this.motions.get(key)
    if (known) return typeof known === 'string' ? null : known
    this.motions.set(key, 'loading')
    fetch(addressOf(`extracted/viewer/replay/${from}/${item}.bin`))
      .then((answer) => (answer.ok ? answer.arrayBuffer() : Promise.reject(new Error(item))))
      .then((bytes) => this.motions.set(key, readMotion(bytes)))
      .catch(() => this.motions.set(key, 'missing'))
    return null
  }

  get isSmall() {
    return this.sizes === SMALL
  }

  lacks(item: string) {
    return this.motions.get(`body/${item}`) === 'missing'
  }

  body(agent: number, isLarge = false): Dressed | null {
    const { near, far } = this.shelves
    const [fine, rough] = [`body/${agent}`, `rough/${agent}`]
    const sharp = () => far.take(fine, () => this.dressBody(agent, this.sizes.body))
    if (!this.isSmall && !far.has(fine) && !far.misses(rough)) {
      const early = far.take(rough, () => this.dressBody(agent, ROUGH))
      return (early && isLarge && !this.isHurried && !near.isBusy && !far.isBusy ? sharp() : null) ?? early
    }
    far.drop(rough)
    return sharp()
  }

  carried(item: string, skin: Skin | null): Dressed | null {
    return this.shelves.far.take(keyOf(item, skin), () => this.dressWeapon(item, skin, 'far'))
  }

  held(item: string, skin: Skin | null): Dressed | null {
    return this.sharpening(keyOf(item, skin), (near) => this.dressWeapon(item, skin, near))
  }

  spare(item: string, skin: Skin | null): boolean {
    const key = keyOf(item, skin)
    return this.shelves.near.has(key) || !!this.shelves.quick.take(key, () => this.dressWeapon(item, skin, 'quick'))
  }

  hands(agent: number, gloves: Skin | null): Dressed | null {
    return this.sharpening(`hands/${agent}/${gloves ? `${gloves.item}/${gloves.paint}/${gloves.seed}/${gloves.wear}` : ''}`, (near) => this.dressHands(agent, gloves, near))
  }

  private sharpening(key: string, make: (near: 'near' | 'quick') => Promise<Dressed>): Dressed | null {
    const { near, quick } = this.shelves
    const rough = near.has(key) ? null : quick.take(key, () => make('quick'))
    if (this.isHurried) return rough
    return rough || near.has(key) ? (near.take(key, () => make('near')) ?? rough) : null
  }

  private agentOf(agent: number): AgentModel {
    for (const { agents, models } of [this.gear, this.agents]) {
      const known = agents.find(({ index }) => index === agent)
      if (known) return models[known.model]!
    }
    return this.gear.models[this.gear.agents[0]!.model]!
  }

  private textures(near: Closeness, size: number = this.sizes[near].picture) {
    const kept: (() => void)[] = []
    const source = new TextureSource(this.renderer, kept, () => this.isGone, size, this.pictures)
    const smaller = SMALLER.find((each) => each >= size)
    const load: LoadTexture = async (path, srgb, wrap) => {
      if (path.endsWith('.exr')) return source.exr(path)
      if (!smaller || this.hasSmaller === false) return source.load(path, srgb, wrap)
      try {
        const small = await source.load(path.replace(GAME_ROOT, `extracted/${smaller}/`), srgb, wrap)
        this.hasSmaller = true
        return small
      } catch {
        this.hasSmaller ??= false
        return source.load(path, srgb, wrap)
      }
    }
    return { load, drop: () => kept.splice(0).forEach((dispose) => dispose()) }
  }

  private async warm(pieces: readonly Piece[], isClose: boolean) {
    if (isClose) return this.studio.warm(pieces, true).then(() => () => {})
    const lit = pieces.map(({ geometry, material }) => ({ geometry, material: this.studio.light(copyOf(material), false) }))
    await this.studio.warm(lit, false)
    return () => lit.forEach(({ material }) => material.dispose())
  }

  private async plain(call: DrawCall, load: LoadTexture, isClose: boolean): Promise<Material> {
    const { material, ready } = plainFinish(call, load)
    await ready
    return isClose ? this.studio.light(material, true) : material
  }

  private async paint(paint: Paint, item: WeaponItem, skin: Skin, near: Closeness, kept: LoadTexture): Promise<WeaponFinish> {
    const inputs = this.textures(near)
    const [composite, normal, glitter] = await Promise.all([
      WeaponComposite.create(this.renderer, paint.passes, inputs.load, { size: this.sizes[near].paint, compact: true }),
      paint.normal ? kept(paint.normal, false) : null,
      paint.glitter ? kept(paint.glitter, false) : null,
    ])
    const finish = new WeaponFinish(paint, item.rollPlan, composite, normal, glitter)
    finish.update(this.renderer, skin.wear, skin.seed)
    finish.settle()
    inputs.drop()
    if (near !== 'far') this.studio.light(finish.material, true)
    return finish
  }

  private async dressWeapon(id: string, skin: Skin | null, near: Closeness): Promise<Dressed> {
    const isClose = near !== 'far'
    const kept = this.textures(near)
    const own = this.gear.items[id]
    if (own) {
      const shapes = await this.shapesOf(GAME_ROOT + own.glb, own.meshes, id, () => true)
      const pieces = await Promise.all(shapes.map(async ({ geometry, call }) => ({ geometry, material: await this.plain(call, kept.load, isClose) })))
      const cool = await this.warm(pieces, isClose)
      return { layers: [{ pieces, skeleton: own.skeleton }], isOld: false, dispose: () => this.throwAway(pieces, kept.drop, cool) }
    }
    const kit = (skin && this.find.byIndex(skin.item, skin.paint)?.kit) ?? VANILLA
    const item = (await loadItem(id, kit)) as WeaponItem
    const shapes = await this.shapesOf(item.model, item.drawCalls, `${id}/${item.mesh}`, (mesh, call) => mesh === item.mesh && !hiddenPart(item, mesh, call))
    const finishes: WeaponFinish[] = []
    const pieces = await Promise.all(shapes.map(async ({ geometry, call }) => {
      const paint = item.paints[call.material]
      if (!paint || !skin) return { geometry, material: await this.plain(call, kept.load, isClose) }
      const finish = await this.paint(paint, item, skin, near, kept.load)
      finishes.push(finish)
      return { geometry, material: finish.material }
    }))
    const cool = await this.warm(pieces, isClose)
    const dispose = () => {
      for (const finish of finishes) finish.dispose()
      this.throwAway(pieces, kept.drop, cool)
    }
    return { layers: [{ pieces, skeleton: this.skeletons[dataPath(item.model)]! }], isOld: item.mesh === 'body_legacy', dispose }
  }

  private async dressHands(agent: number, gloves: Skin | null, near: Closeness): Promise<Dressed> {
    const model = this.agentOf(agent)
    const kept = this.textures(near)
    const calls = model.drawCalls.firstperson_default_gloves_arms ?? []
    const skinned = calls.find(({ material }) => material.includes('bare_arm')) ?? calls[0]
    const found = gloves && this.find.byIndex(gloves.item, gloves.paint)
    const worn = found ? ((await loadItem(found.item, found.kit)) as GloveItem) : null
    const groups = worn ? ['firstperson_sleeves'] : ['firstperson_sleeves', 'firstperson_default_gloves_arms']
    const body = await this.shapesOf(GAME_ROOT + model.glb, model.drawCalls, `${model.glb}/${!!worn}`, (mesh) => groups.includes(mesh), (geometry) => anchorTorsoToArms(geometry, model.skeleton))
    const pieces: Piece[] = await Promise.all(body.map(async ({ geometry, call }) => ({ geometry, material: await this.plain(call, kept.load, true) })))
    const layers: Layer[] = [{ pieces, skeleton: model.skeleton }]
    const ends: (() => void)[] = []
    if (worn && gloves) {
      const own = this.arms[dataPath(worn.model).replace(/\.glb$/, '.vmdl')] ?? (await readData<ArmsSkeleton>('firstperson/arms.json'))
      const inputs = this.textures(near)
      const [finishes, shapes] = await Promise.all([
        gloveFinishes(this.renderer, worn, inputs.load, this.sizes[near].glove),
        this.shapesOf(worn.model, worn.drawCalls, worn.model, (mesh, call) => mesh.includes('viewmodel') && /glove_\w+_(left|right)\.vmat$|bare_arm/.test(call.material)),
      ])
      const pair = [finishes.left, finishes.right]
      for (const finish of pair) finish.update(this.renderer, gloves.wear, gloves.seed)
      for (const finish of pair) {
        finish.settle()
        this.studio.light(finish.material, true)
        ends.push(() => finish.dispose())
      }
      inputs.drop()
      const arm = skinned ? await this.plain(skinned, kept.load, true) : null
      const fingers: Piece[] = []
      for (const { geometry, call } of shapes) {
        const side = /glove_\w+_(left|right)\.vmat$/.exec(call.material)?.[1] as 'left' | 'right' | undefined
        if (side) fingers.push({ geometry, material: finishes[side].material })
        else if (arm) fingers.push({ geometry, material: arm })
      }
      layers.push({ pieces: fingers, skeleton: { ...adoptAncestors(own, model.skeleton), twists: model.skeleton.twists } })
    }
    const all = layers.flatMap((layer) => layer.pieces)
    await this.warm(all, true)
    const dispose = () => {
      for (const end of ends) end()
      this.throwAway(all, kept.drop)
    }
    return { layers, isOld: false, dispose }
  }

  private async dressBody(agent: number, size: number): Promise<Dressed> {
    const model = this.agentOf(agent)
    const kept = this.textures('far', size)
    const shapes = await this.shapesOf(GAME_ROOT + model.body, model.drawCalls, `${model.body}/body`, (mesh) => mesh.startsWith('thirdperson_'))
    const pieces = await Promise.all(shapes.map(async ({ geometry, call }) => ({ geometry, material: await this.plain(call, kept.load, false) })))
    const cool = await this.warm(pieces, false)
    return { layers: [{ pieces, skeleton: model.skeleton }], isOld: false, dispose: () => this.throwAway(pieces, kept.drop, cool) }
  }

  private throwAway(pieces: readonly Piece[], ...ends: (() => void)[]) {
    for (const { material } of pieces) material.dispose()
    for (const end of ends) end()
  }

  private shapesOf(
    file: string, calls: Record<string, DrawCall[]>, key: string, wants: (mesh: string, call: DrawCall) => boolean,
    mend?: (geometry: BufferGeometry) => void,
  ): Promise<Shape[]> {
    let known = this.shapes.get(key)
    if (!known) {
      known = this.loader.loadAsync(file).then(({ scene }) => {
        nameDrawCalls(scene, calls)
        scene.updateMatrixWorld(true)
        const found: Shape[] = []
        scene.traverse((node) => {
          if (!(node instanceof Mesh) || /holster/.test(node.name + (node.parent?.name ?? ''))) return
          const { mesh, call } = (node.userData.drawCall ?? {}) as { mesh?: string; call?: DrawCall }
          if (!mesh || !call || !wants(mesh, call)) return
          const geometry = (node.geometry as BufferGeometry).clone()
          if (mesh === 'body_hd' && LOOSE_PIECES.test(`${key.split('/')[0]}|`)) removeDetachedIslands(geometry)
          geometry.applyMatrix4(node.matrixWorld)
          mend?.(geometry)
          geometry.applyMatrix4(CM_INV)
          found.push({ geometry, call })
        })
        return found
      })
      known.catch(() => this.shapes.delete(key))
      this.shapes.set(key, known)
    }
    return known
  }

  close() {
    this.isGone = true
    this.pictures.close()
    for (const shelf of Object.values(this.shelves)) shelf.clear()
    this.dropSheets()
    for (const { material } of this.hearth?.casings.values() ?? []) material.dispose()
    for (const shapes of this.shapes.values()) shapes.then((all) => all.forEach(({ geometry }) => geometry.dispose()), () => {})
  }
}
