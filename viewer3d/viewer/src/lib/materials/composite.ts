import * as THREE from 'three'
import { addressOf, VIEWER_DATA } from '../asset-layout'
import { readData, type Params, type PassInputs } from '../data/catalog'
import { COMPOSITE_SIZE } from '../limits'
import { evalExpr, vec, type ExprContext, type Instr, type Value } from './composite-expr'
import { disposeMaterial } from '../viewer/dispose'

export type { ExprContext }
export type Wrap = [THREE.Wrapping, THREE.Wrapping]
export type LoadTexture = (path: string, srgb: boolean, wrap?: Wrap) => Promise<THREE.Texture>
type Once = (key: string, make: () => Promise<THREE.Texture>) => Promise<THREE.Texture>

export interface Finish { size: number; compact: boolean }

interface ShaderVar { default?: number[]; expr?: Instr[]; srgb?: boolean; elements?: number }
export interface ComboInfo { uniforms: [string, string][]; textures: string[]; inputs: Record<string, string>; packs?: Record<string, string[]>; sets?: string[] }
export interface CompositeTable {
  sets?: string[]
  features: string[]
  static: string[]
  ps: Record<string, ShaderVar>
  vs: Record<string, ShaderVar>
}

const COMBO_HEADER = '// combo '
const combos = new Map<string, Promise<{ combo: ComboInfo; frag: string }>>()

export function loadCombo(prefix: string, id: string): Promise<{ combo: ComboInfo; frag: string }> {
  const file = `shaders/${prefix}_${id}.frag.glsl`
  let entry = combos.get(file)
  if (!entry) {
    entry = fetch(addressOf(VIEWER_DATA + file)).then(async (response) => {
      if (!response.ok) throw new Error(`${file}: HTTP ${response.status}`)
      const text = await response.text()
      const end = text.indexOf('\n')
      return { combo: JSON.parse(text.slice(COMBO_HEADER.length, end)) as ComboInfo, frag: text.slice(end + 1) }
    })
    entry.catch(() => combos.delete(file))
    combos.set(file, entry)
  }
  return entry
}

export function defaultOf({ ps, vs }: CompositeTable, name: string): Value {
  const known = ps[name]?.default ? ps[name] : vs[name]!
  const elements = ps[name]?.elements ?? vs[name]?.elements ?? 1
  if (!known?.default) return 0
  return elements > 1 ? known.default.slice(0, elements) : known.default[0]!
}

export function comboId(table: CompositeTable, features: Record<string, number>): number {
  const RANGE: Record<string, number> = { S_PAINT_STYLE: 9 }
  let id = 0, stride = 1
  for (const s of table.static) {
    id += (features['F_' + s.slice(2)] ?? 0) * stride
    stride *= RANGE[s] ?? 2
  }
  return id
}

class CompositePass {
  readonly target: THREE.WebGLRenderTarget
  private readonly material: THREE.RawShaderMaterial
  private readonly quad: THREE.Mesh

  static async create(renderer: THREE.WebGLRenderer, table: CompositeTable, inputs: PassInputs, loadTexture: LoadTexture, once: Once, finish: Finish): Promise<CompositePass> {
    const features = Object.fromEntries(Object.entries(inputs.params).filter(([k]) => k.startsWith('F_')).map(([k, v]) => [k, Number(v)]))
    const { combo, frag } = await loadCombo('cw', String(comboId(table, features)))
    const textures: Record<string, THREE.Texture> = {}
    const load = async (name: string) => {
      const path = inputs.textures[name]!
      if (!path) return fallbackTexture(name)
      const style = Number(inputs.params.F_PAINT_STYLE ?? 0)
      const srgb = name === 'g_tPattern' ? style >= 6 : table.ps[name]?.srgb ?? false
      const wrap = wrapOf(name, inputs.params)
      return once([name, path, srgb, wrap].join(), () => loadTexture(path, srgb, wrap))
    }
    const disposers: (() => void)[] = []
    await Promise.all(combo.textures.map(async (name) => {
      const layers = combo.packs?.[name]
      if (!layers) { textures[name] = await load(name); return }
      textures[name] = await once([name, ...layers.map((layer) => inputs.textures[layer]!)].join(), async () => {
        const packed = packLayers(renderer, await Promise.all(layers.map(load)))
        disposers.push(packed.dispose)
        return packed.texture
      })
    }))
    const pass = new CompositePass(renderer, table, combo, frag, inputs, textures, finish, disposers)
    await renderer.compileAsync(pass.quad, new THREE.Camera())
    return pass
  }

  private constructor(renderer: THREE.WebGLRenderer, private readonly table: CompositeTable, private readonly combo: ComboInfo,
    frag: string, private readonly inputs: PassInputs, textures: Record<string, THREE.Texture>, { size, compact }: Finish, private readonly disposers: (() => void)[] = []) {
    const uniforms: Record<string, THREE.IUniform> = {}
    for (const [name] of combo.uniforms) uniforms[name] = { value: null }
    for (const name of combo.textures) uniforms[name] = { value: textures[name]! }
    for (const name of VS_UNIFORMS) uniforms[name] = { value: null }
    this.material = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3, vertexShader: vertexShader(combo.inputs), fragmentShader: frag, uniforms,
      depthTest: false, depthWrite: false,
    })
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material)
    this.quad.frustumCulled = false
    this.target = new THREE.WebGLRenderTarget(size, size, {
      ...(compact ? { colorSpace: THREE.SRGBColorSpace } : { type: THREE.HalfFloatType }), generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter,
      wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, depthBuffer: false,
    })
    this.target.texture.anisotropy = renderer.capabilities.getMaxAnisotropy()
  }

  render(renderer: THREE.WebGLRenderer, camera: THREE.Camera, overrides: Record<string, Value>, roughnessMode: number): void {
    const u = this.material.uniforms
    const ctx = this.context(overrides)
    for (const [name, type] of this.combo.uniforms) u[name]!.value = uniformValue(this.table.ps[name]!, name, type, ctx)
    for (const name of VS_UNIFORMS) u[name]!.value = uniformValue(this.table.vs[name]!, name, VS_TYPES[name]!, ctx)
    if (u.bRoughnessMode) u.bRoughnessMode.value = roughnessMode
    renderer.setRenderTarget(this.target)
    renderer.render(this.quad, camera)
  }

  settle(): void {
    disposeMaterial(this.material)
    this.quad.geometry.dispose()
    for (const d of this.disposers) d()
  }

  dispose(): void {
    this.settle()
    this.target.dispose()
  }

  private context(overrides: Record<string, Value>): ExprContext {
    const p = this.inputs.params
    const param = (name: string): Value => {
      if (name in overrides) return overrides[name]!
      const v = p[name]!
      if (typeof v === 'number') return v
      if (typeof v === 'boolean') return +v
      if (Array.isArray(v)) return v
      return defaultOf(this.table, name)
    }
    return { param, ext: (name) => param(name), feature: (i) => Number(p[this.table.features[i]!] ?? 0) }
  }
}

export function uniformValue(v: ShaderVar | undefined, name: string, type: string, ctx: ExprContext): unknown {
  const value = v?.expr ? evalExpr(v.expr, ctx) : ctx.param(name)
  const a = vec(value)
  switch (type) {
    case 'int': case 'bool': return Math.round(a[0] ?? 0)
    case 'float': return a[0] ?? 0
    case 'vec2': return new THREE.Vector2(a[0] ?? 0, a[1] ?? 0)
    case 'vec3': return new THREE.Vector3(a[0] ?? 0, a[1] ?? 0, a[2] ?? 0)
    case 'vec4': return new THREE.Vector4(a[0] ?? 0, a[1] ?? 0, a[2] ?? 0, a[3] ?? 0)
    case 'ivec2': case 'bvec2': return new THREE.Vector2(Math.round(a[0] ?? 0), Math.round(a[1] ?? 0))
    case 'ivec3': case 'bvec3': return new THREE.Vector3(Math.round(a[0] ?? 0), Math.round(a[1] ?? 0), Math.round(a[2] ?? 0))
    case 'ivec4': case 'bvec4': return new THREE.Vector4(Math.round(a[0] ?? 0), Math.round(a[1] ?? 0), Math.round(a[2] ?? 0), Math.round(a[3] ?? 0))
    case 'mat4': return new THREE.Matrix4().fromArray(a.length === 16 ? a : [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])
    default: return a[0] ?? 0
  }
}

export class WeaponComposite {
  private readonly camera = new THREE.Camera()

  static async create(renderer: THREE.WebGLRenderer, passes: Record<'color' | 'rough', PassInputs>, loadTexture: LoadTexture, finish: Finish = { size: COMPOSITE_SIZE, compact: false }): Promise<WeaponComposite> {
    const table = await readData<CompositeTable>('shaders/customweapon.json')
    const made = new Map<string, Promise<THREE.Texture>>()
    const once: Once = (key, make) => {
      if (!made.has(key)) made.set(key, make())
      return made.get(key)!
    }
    const pass = (inputs: PassInputs) => CompositePass.create(renderer, table, inputs, loadTexture, once, finish)
    const [color, rough] = await Promise.all([pass(passes.color), pass(passes.rough)])
    return new WeaponComposite(renderer, color, rough)
  }

  private constructor(private readonly renderer: THREE.WebGLRenderer, private readonly colorPass: CompositePass,
    private readonly roughPass: CompositePass) {}

  get color(): THREE.WebGLRenderTarget { return this.colorPass.target }
  get rough(): THREE.WebGLRenderTarget { return this.roughPass.target }

  update(overrides: Record<string, Value>): void {
    const previous = this.renderer.getRenderTarget()
    this.colorPass.render(this.renderer, this.camera, overrides, 0)
    this.roughPass.render(this.renderer, this.camera, overrides, 1)
    this.renderer.setRenderTarget(previous)
  }

  settle(): void {
    this.colorPass.settle()
    this.roughPass.settle()
  }

  dispose(): void {
    this.colorPass.dispose()
    this.roughPass.dispose()
  }
}

const COPY_VERT = `
in vec3 position;
out vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`

const COPY_FRAG = `
precision highp float;
uniform sampler2D uSrc;
in vec2 vUv;
out vec4 oColor;
void main() { oColor = texture(uSrc, vUv); }`

const source: THREE.IUniform<THREE.Texture | null> = { value: null }
const copy = new THREE.RawShaderMaterial({
  glslVersion: THREE.GLSL3, vertexShader: COPY_VERT, fragmentShader: COPY_FRAG, depthTest: false, depthWrite: false,
  uniforms: { uSrc: source },
})
const copyQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), copy)
const copyCamera = new THREE.Camera()

function moveInto(target: THREE.WebGLRenderTarget, renderer: THREE.WebGLRenderer, layers: THREE.Texture[]): void {
  const previous = renderer.getRenderTarget()
  layers.forEach((layer, i) => {
    source.value = layer
    renderer.setRenderTarget(target, i)
    renderer.render(copyQuad, copyCamera)
  })
  source.value = null
  renderer.setRenderTarget(previous)
  for (const layer of layers) layer.dispose()
}

export function shrink(renderer: THREE.WebGLRenderer, picture: THREE.Texture, size: number): THREE.Texture {
  const { wrapS, wrapT, anisotropy } = picture
  const { width, height } = picture.image as { width: number; height: number }
  const colorSpace = picture.colorSpace as THREE.ColorSpace
  const scale = size / Math.max(width, height)
  const target = new THREE.WebGLRenderTarget(Math.round(width * scale), Math.round(height * scale), {
    generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, wrapS, wrapT, colorSpace, anisotropy, depthBuffer: false,
  })
  Object.assign(picture, { generateMipmaps: false, minFilter: THREE.LinearFilter })
  moveInto(target, renderer, [picture])
  target.texture.addEventListener('dispose', () => target.dispose())
  return target.texture
}

export function packLayers(renderer: THREE.WebGLRenderer, layers: THREE.Texture[]): { texture: THREE.Texture; dispose: () => void } {
  const sizes = layers.map((l) => l.image as { width: number; height: number })
  const width = Math.max(...sizes.map((s) => s.width)), height = Math.max(...sizes.map((s) => s.height))
  const srgb = layers.some((l) => l.colorSpace === THREE.SRGBColorSpace)
  const target = new THREE.WebGLArrayRenderTarget(width, height, layers.length, {
    generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping,
    colorSpace: srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace,
  })
  target.texture.wrapS = target.texture.wrapT = THREE.RepeatWrapping
  moveInto(target, renderer, layers)
  return { texture: target.texture, dispose: () => target.dispose() }
}

const VS_TYPES: Record<string, string> = {
  g_vPatternTexCoordXform0: 'vec4', g_vPatternTexCoordXform1: 'vec4', g_vWearTexCoordXform0: 'vec4', g_vWearTexCoordXform1: 'vec4',
  g_vGrungeTexCoordXform0: 'vec4', g_vGrungeTexCoordXform1: 'vec4', g_vOverlayTexCoordXform0: 'vec4', g_vOverlayTexCoordXform1: 'vec4',
  g_bOverlayUsesUniqueUVs: 'int', g_bOverlayUsesPatternUVs: 'int',
}
const VS_UNIFORMS = Object.keys(VS_TYPES)

function vertexShader(inputs: Record<string, string>): string {
  const outs: Record<number, [string, string]> = {
    0: ['vec4', 'vec4(1.0)'],
    1: ['vec4', 'vec4(uv, xf(uv, g_vPatternTexCoordXform0, g_vPatternTexCoordXform1))'],
    2: ['vec4', 'vec4(xf(uv, g_vWearTexCoordXform0, g_vWearTexCoordXform1), xf(uv, g_vGrungeTexCoordXform0, g_vGrungeTexCoordXform1))'],
    3: ['vec2', `g_bOverlayUsesPatternUVs != 0
      ? (g_bOverlayUsesUniqueUVs != 0 ? xf(uv, g_vOverlayTexCoordXform0, g_vOverlayTexCoordXform1) : xf(uv, g_vPatternTexCoordXform0, g_vPatternTexCoordXform1))
      : uv`],
  }
  const decl = Object.entries(inputs).map(([loc, name]) => `out ${outs[+loc]![0]} ${name};`).join('\n')
  const body = Object.entries(inputs).map(([loc, name]) => `  ${name} = ${outs[+loc]![1]};`).join('\n')
  return `precision highp float;
precision highp int;
in vec3 position;
in vec2 uv;
${VS_UNIFORMS.map((n) => `uniform ${VS_TYPES[n]!} ${n};`).join('\n')}
${decl}
vec2 xf(vec2 p, vec4 x0, vec4 x1) { return vec2(dot(p, x0.xy) + x0.w, dot(p, x1.xy) + x1.w); }
void main() {
${body}
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`
}

function wrapOf(name: string, params: Params): Wrap | undefined {
  if (name === 'g_tPattern') return [addressMode(params.g_nPatternTextureHorizontalSampling), addressMode(params.g_nPatternTextureVerticalSampling)]
  return name.endsWith('ColorRamp') ? [THREE.ClampToEdgeWrapping, THREE.ClampToEdgeWrapping] : undefined
}

function addressMode(v: unknown): THREE.Wrapping {
  switch (Number(v ?? 0)) {
    case 1: case 4: return THREE.MirroredRepeatWrapping
    case 2: case 3: return THREE.ClampToEdgeWrapping
    default: return THREE.RepeatWrapping
  }
}

export function fallbackTexture(name: string): THREE.Texture {
  const rgba = /Normal/.test(name) ? [128, 128, 255, 255] : /Mask|Overlay|Pearlescence|PaintMetalness/.test(name) ? [0, 0, 0, 0] : [255, 255, 255, 255]
  const t = new THREE.DataTexture(new Uint8Array(rgba), 1, 1)
  t.needsUpdate = true
  return t
}
