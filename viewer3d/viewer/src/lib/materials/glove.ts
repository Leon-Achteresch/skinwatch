import * as THREE from 'three'
import { dataPath } from '../asset-layout'
import { readData, type GloveItem, type Params, type Side } from '../data/catalog'
import { classicGloveRolls, kitRollValues, valveRandom } from '../data/rng'
import { defaultOf, fallbackTexture, packLayers, uniformValue, type ExprContext, type LoadTexture } from './composite'
import type { Value } from './composite-expr'
import { GLOVE_VS_TYPES, GloveTargets, gloveVertexShader, loadGloveProgram, vsUniform, type GloveProgram } from './glove-shared'
import { disposeMaterial } from '../viewer/dispose'

type Averages = Record<string, number[]>

const LAYERED_FEATURES = ['F_BACKWARDS_COMPATIBILITY', 'F_ANISOTROPIC_GLOSS', 'F_TINT_ID']
const GREY = [0.5, 0.5, 0.5, 1]

const featuresOf = ({ params, material }: GloveItem) =>
  Object.fromEntries((material ? LAYERED_FEATURES : Object.keys(params).filter((name) => name.startsWith('F_'))).map((name) => [name, Number(params[name] ?? 0)]))
const linear = (x: number) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)

function transform(scale: number, degrees: number, [x = 0, y = 0]: number[]): [number[], number[]] {
  const angle = (degrees * 3.14159) / 180
  const c = Math.cos(angle), s = Math.sin(angle)
  const half = 0.5 / (scale || 1)
  const u = half * c + half * s
  const v = -u * s + half * c
  return [
    [c * scale, -s * scale, 0, scale * c * u - scale * s * v + x - 0.5],
    [s * scale, c * scale, 0, scale * s * u + scale * c * v + y - 0.5],
  ]
}

export class GloveFinish {
  readonly material: THREE.MeshPhysicalMaterial
  private readonly targets: GloveTargets
  private readonly program: THREE.RawShaderMaterial
  private readonly quad: THREE.Mesh
  private readonly camera = new THREE.Camera()
  private readonly params: Params
  private readonly leftAttr: boolean
  private overrides: Record<string, Value> = {}
  private rendered = ''

  constructor(private readonly item: GloveItem, private readonly side: Side, private readonly shader: GloveProgram, textures: Record<string, THREE.Texture>,
    private readonly averages: Averages, private readonly disposers: (() => void)[], size?: number) {
    this.params = item.params
    this.leftAttr = item.leftAttrSides.includes(side)
    const { combo } = shader
    const uniforms: Record<string, THREE.IUniform> = { uUvOffset: { value: new THREE.Vector2(!item.material && side === 'right' ? -1 : 0, 0) } }
    for (const [name] of combo.uniforms) uniforms[name] = { value: null }
    for (const name of combo.textures) uniforms[name] = { value: textures[name]! }
    for (const name of Object.keys(GLOVE_VS_TYPES)) uniforms[vsUniform(name)] = { value: null }
    this.program = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3, vertexShader: gloveVertexShader(combo.inputs), fragmentShader: shader.frag, uniforms, depthTest: false, depthWrite: false,
    })
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.program)
    this.quad.frustumCulled = false
    this.targets = new GloveTargets(item.material ? Number(item.material.g_flSheenScale ?? 1) : this.number('g_flSheenScale'), size)
    this.material = this.targets.material
  }

  prepare(renderer: THREE.WebGLRenderer): Promise<unknown> {
    return renderer.compileAsync(new THREE.Mesh(this.quad.geometry, [this.program, this.targets.resolve]), this.camera)
  }

  update(renderer: THREE.WebGLRenderer, float: number, seed: number): void {
    const wanted = `${float}/${seed}`
    if (wanted === this.rendered) return
    this.rendered = wanted
    const layered = !!this.item.material
    this.overrides = layered ? this.layeredRolls(Math.max(0, float), seed) : this.classicRolls(Math.max(0, float), seed)
    const { table, combo } = this.shader
    const { uniforms } = this.program
    const context: ExprContext = {
      param: this.param, ext: this.param, feature: (i) => Number(this.params[table.features[i]!] ?? 0),
      textureAverage: (name) => this.averages[dataPath(this.item.textures[name] ?? '')] ?? GREY,
    }
    for (const [name, type] of combo.uniforms) uniforms[name]!.value = uniformValue(!layered && name in this.overrides ? undefined : table.ps[name]!, name, type, context)
    for (const [name, type] of Object.entries(GLOVE_VS_TYPES)) uniforms[vsUniform(name)]!.value = uniformValue(table.vs[name]!, name, type, context)
    this.targets.render(renderer, this.quad, this.program, this.camera)
  }

  settle(): void {
    disposeMaterial(this.program)
    this.quad.geometry.dispose()
    for (const dispose of this.disposers) dispose()
  }

  dispose(): void {
    this.targets.dispose()
    this.settle()
  }

  private readonly param = (name: string): Value => {
    if (name in this.overrides) return this.overrides[name]!
    if (name.startsWith('g_t')) return name
    const { material } = this.item
    if (name === 'g_bFlipFixup' && !material) return Number(this.flip)
    if (name === 'g_bFlipFixup' && this.leftAttr) return 0
    const given = this.params[name]!
    if (typeof given === 'number' || typeof given === 'boolean') return Number(given)
    if (!Array.isArray(given)) return defaultOf(this.shader.table, name)
    if (!material) return [...given, 0, 0, 0, 0].slice(0, 4)
    return /^g_vColorTint\d$/.test(name) ? given.map((x, i) => (i < 3 ? linear(x) : x)) : given
  }

  private get flip(): boolean {
    return this.leftAttr !== !!this.params.g_bFlipFixup
  }

  private number(name: string): number {
    const given = this.params[name] ?? this.shader.table.ps[name]?.default ?? 0
    return Number(Array.isArray(given) ? given[0]! : given)
  }

  private classicRolls(float: number, seed: number): Record<string, Value> {
    const right = this.side === 'right'
    const [pattern, [turn = 0], grunge, [grungeTurn = 0]] = classicGloveRolls(right ? seed + 1 : seed, this.item.rollPlan)
    const [x, y] = transform(this.number('g_fPatternTexCoordScale'), this.flip ? -turn : turn, pattern)
    const shift = right ? (this.flip ? -1 : 1) : 0
    const sign = right ? -1 : 1
    const [turnX, turnY] = transform(1, this.flip ? turn : -turn, [0, 0])
    const [grungeX, grungeY] = transform(this.number('g_fGrungeTexCoordScale'), grungeTurn, grunge)
    const [grungeTurnX, grungeTurnY] = transform(1, -grungeTurn, [0, 0])
    return {
      g_fWearProgress: float ** Number(this.params.g_fWearExponent ?? 1),
      g_vPatternTexCoordXform0: [sign * x[0]!, sign * x[1]!, 0, sign * (x[3]! + shift * x[0]!)],
      g_vPatternTexCoordXform1: [y[0]!, y[1]!, 0, y[3]! + shift * y[0]!],
      g_vPatternTexRotationXform0: turnX, g_vPatternTexRotationXform1: turnY,
      g_vGrungeTexCoordXform0: grungeX, g_vGrungeTexCoordXform1: grungeY,
      g_vGrungeTexRotationXform0: grungeTurnX, g_vGrungeTexRotationXform1: grungeTurnY,
    }
  }

  private layeredRolls(float: number, seed: number): Record<string, Value> {
    const plan = this.item.rollPlan
    const wear = { g_flWearAmount: float, g_fWearProgress: float }
    if (!plan.groups.length) return { ...wear, ...kitRollValues(this.side === 'right' ? seed + 1 : seed, plan) }
    const known: Record<string, string | undefined> = { 'material_seed.seed_offset': this.side === 'right' ? '1' : '0', 'handedness.left': this.leftAttr ? '1' : '0' }
    const active = plan.groups.filter(({ when }) => when.every(({ container, var: name, value, not }) => {
      const actual = known[`${container}.${name}`] ?? plan.flags[name]
      return (actual === value) !== not
    }))
    return Object.assign(wear, ...active.map(({ seed: source, vars }) => {
      const random = valveRandom(source === 'g_nRandomSeedAlt' ? seed + 1 : seed)
      return Object.fromEntries(vars.map((spec) => {
        const [name = '', parts = 'x'] = spec.split('.')
        const roll = plan.rolls.find((each) => each.var === name)
        const values = Array.from(parts, (_, i) => {
          const rolled = random(roll?.min?.[i] ?? 0, roll?.max?.[i] ?? 1)
          return !roll || roll.fixed || !roll.min ? plan.fixed[name]?.[i] ?? 0 : rolled
        })
        return [name, values.length === 1 ? values[0] : values]
      }))
    }))
  }
}

export async function gloveFinishes(renderer: THREE.WebGLRenderer, item: GloveItem, load: LoadTexture, size?: number): Promise<Record<Side, GloveFinish>> {
  const [shader, averages] = await Promise.all([loadGloveProgram(featuresOf(item)), item.material ? readData<Averages>('texture_average.json') : {}])
  const { table, combo } = shader
  const plainPattern = !item.material && Number(item.params.g_nPatternMode ?? 0) >= 2
  const texture = (name: string) =>
    (item.textures[name] ? load(item.textures[name], (table.ps[name]?.srgb ?? false) && !(plainPattern && name === 'g_tPattern')) : fallbackTexture(name))
  const sets = combo.sets ?? table.sets ?? []
  const disposers: (() => void)[] = []
  const textures = Object.fromEntries(await Promise.all(combo.textures.map(async (name) => {
    if (!sets.includes(name)) return [name, await texture(name)]
    const packed = packLayers(renderer, await Promise.all([1, 2, 3, 4].map((i) => texture(name + i))))
    disposers.push(packed.dispose)
    return [name, packed.texture]
  })))
  const left = new GloveFinish(item, 'left', shader, textures, averages, disposers, size)
  const right = new GloveFinish(item, 'right', shader, textures, averages, [], size)
  await Promise.all([left.prepare(renderer), right.prepare(renderer)])
  return { left, right }
}
