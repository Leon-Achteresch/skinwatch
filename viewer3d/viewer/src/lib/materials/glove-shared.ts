import * as THREE from 'three'
import { readData } from '../data/catalog'
import { GLOVE_SIZE } from '../limits'
import { comboId, loadCombo, type ComboInfo, type CompositeTable } from './composite'
import { disposeMaterial } from '../viewer/dispose'

export interface GloveProgram { table: CompositeTable; combo: ComboInfo; frag: string }

const CLOTH_SPECULAR = 0.25
const NORMAL_WRAPPERS: Record<string, string> = {
  g_tNormal: 'normalXY', g_tDetailNormal: 'normalXY', g_tDamageNormal: 'normalXY', g_tSurfaceNormal: 'normalWY', g_tSubstrateNormal: 'normalWY',
}
const NORMAL_GLSL = `vec2 hemiOct(vec3 c) {
  float x = c.r * 2.0 - 1.0, y = c.g * 2.0 - 1.0, z = max(c.b * 2.0 - 1.0, 0.0);
  float l = max(abs(x) + abs(y) + z, 0.000001);
  return vec2(x + y, x - y) / l * 0.5 + 0.50196078;
}
vec4 normalXY(vec4 t) { return vec4(hemiOct(t.rgb), t.ba); }
vec4 normalWY(vec4 t) { vec2 e = hemiOct(t.rgb); return vec4(t.r, e.y, t.b, e.x); }
`
const SAFE_NORMALIZE = 'vec3 safeNormalize(vec3 v) { float l = length(v); return l > 1e-12 ? v / l : vec3(0.0, 0.0, 1.0); }\n'

function gloveFragment(frag: string): string {
  const call = new RegExp(`\\b(?:texture|textureGrad|textureLod)\\((${Object.keys(NORMAL_WRAPPERS).join('|')})\\b`, 'g')
  let out = '', from = 0
  for (let match = call.exec(frag); match; match = call.exec(frag)) {
    let depth = 0, end = match.index + match[0].length - match[1]!.length - 1
    for (; end < frag.length; end++) {
      if (frag[end] === '(') depth++
      else if (frag[end] === ')' && --depth === 0) break
    }
    out += frag.slice(from, match.index) + `${NORMAL_WRAPPERS[match[1]!]}(${frag.slice(match.index, end + 1)})`
    from = end + 1
    call.lastIndex = from
  }
  return (out + frag.slice(from))
    .replace(/normalize\(cross\((dFdy\(\w+\)), (dFdx\(\w+\))\)\)/g, 'safeNormalize(cross($1, $2))')
    .replace('void main()', `${NORMAL_GLSL}${SAFE_NORMALIZE}\nvoid main()`)
}

const fragments = new Map<string, string>()

export async function loadGloveProgram(features: Record<string, number>): Promise<GloveProgram> {
  const table = await readData<CompositeTable>('shaders/customglove.json')
  const id = String(comboId(table, features))
  const { combo, frag } = await loadCombo('cg', id)
  if (!fragments.has(id)) fragments.set(id, gloveFragment(frag))
  return { table, combo, frag: fragments.get(id)! }
}

export const GLOVE_VS_TYPES: Record<string, string> = {
  g_vUvScale1: 'vec2', g_vUvOffset1: 'vec2', g_vUvScale2: 'vec2', g_vUvOffset2: 'vec2', g_vUvScale3: 'vec2', g_vUvOffset3: 'vec2',
  g_vUvScale4: 'vec2', g_vUvOffset4: 'vec2', g_vDamageTexCoordXform0: 'vec4', g_vDamageTexCoordXform1: 'vec4',
  g_vGrimeTexCoordXform0: 'vec4', g_vGrimeTexCoordXform1: 'vec4', g_vPatternTexCoordScale: 'vec2', g_bFlipFixup: 'int',
  g_fPatternNormalDistortion: 'float', g_vPatternTexCoordXform0: 'vec4', g_vPatternTexCoordXform1: 'vec4',
}

export const vsUniform = (name: string): string => 'vs_' + name

const OUTPUTS: Record<string, [string, string]> = {
  0: ['vec4', 'vec4(uv0, uv0)'],
  1: ['vec4', 'vec4(xf(flipped, g_vPatternTexCoordXform0, g_vPatternTexCoordXform1), vec2(g_fPatternNormalDistortion) * g_vPatternTexCoordScale)'],
  2: ['vec4', 'vec4(uv0 * g_vUvScale1 + g_vUvOffset1, uv0 * g_vUvScale2 + g_vUvOffset2)'],
  3: ['vec4', 'vec4(uv0 * g_vUvScale3 + g_vUvOffset3, uv0 * g_vUvScale4 + g_vUvOffset4)'],
  4: ['vec4', 'vec4(xf(uv0, g_vDamageTexCoordXform0, g_vDamageTexCoordXform1), xf(uv0, g_vGrimeTexCoordXform0, g_vGrimeTexCoordXform1))'],
  5: ['vec3', 'vec3(0.0, 0.0, 1.0)'],
  6: ['vec4', 'vec4(1.0, 0.0, 0.0, 1.0)'],
}

export function gloveVertexShader(inputs: Record<string, string>): string {
  const used = Object.entries(inputs).map(([location, name]) => ({ name, type: OUTPUTS[location]![0], value: OUTPUTS[location]![1] }))
  return `precision highp float;
precision highp int;
in vec3 position;
in vec2 uv;
uniform vec2 uUvOffset;
${Object.entries(GLOVE_VS_TYPES).map(([name, type]) => `uniform ${type} ${vsUniform(name)};\n#define ${name} ${vsUniform(name)}`).join('\n')}
${used.map(({ name, type }) => `out ${type} ${name};`).join('\n')}
vec2 xf(vec2 p, vec4 x0, vec4 x1) { return vec2(dot(p, x0.xy) + x0.w, dot(p, x1.xy) + x1.w); }
void main() {
  vec2 uv0 = uv + uUvOffset;
  vec2 flipped = g_bFlipFixup != 0 ? vec2(-uv0.x, uv0.y) : uv0;
${used.map(({ name, value }) => `  ${name} = ${value};`).join('\n')}
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`
}

const QUAD = `in vec3 position;
in vec2 uv;
out vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`

const RESOLVE = `precision highp float;
uniform sampler2D uAlbedo; uniform sampler2D uNormal; uniform sampler2D uMetal; uniform sampler2D uAo;
in vec2 vUv;
layout(location = 0) out vec4 oAlbedo;
layout(location = 1) out vec4 oNormal;
layout(location = 2) out vec4 oOrm;
layout(location = 3) out vec4 oCloth;
float cv(float l) { return l <= 0.0031308 ? l * 12.92 : 1.055 * pow(l, 1.0 / 2.4) - 0.055; }
void main() {
  vec3 albedo = texture(uAlbedo, vUv).rgb;
  vec4 n = texture(uNormal, vUv);
  float a = cv(n.x) * 2.0 - 1.0, b = cv(n.y) * 2.0 - 1.0;
  vec2 p = vec2(a + b, a - b) * 0.5;
  vec3 nn = normalize(vec3(p, 1.0 - abs(p.x) - abs(p.y)));
  vec4 m = texture(uMetal, vUv);
  float cloth = clamp(cv(m.z), 0.0, 1.0);
  oAlbedo = vec4(albedo, 1.0);
  oNormal = vec4(vec3(nn.x, -nn.y, nn.z) * 0.5 + 0.5, 1.0);
  oOrm = vec4(cv(texture(uAo, vUv).x), cv(n.z), cv(m.y), 1.0);
  oCloth = vec4(albedo * cloth, 1.0 - ${(1 - CLOTH_SPECULAR).toFixed(2)} * cloth);
}`

export class GloveTargets {
  private static readonly scratch = new Map<number, THREE.WebGLRenderTarget[]>()
  readonly material: THREE.MeshPhysicalMaterial
  private readonly target: THREE.WebGLRenderTarget
  private readonly resolve: THREE.RawShaderMaterial

  private static modes(size: number): THREE.WebGLRenderTarget[] {
    const known = GloveTargets.scratch.get(size)
    if (known) return known
    const made = Array.from({ length: 4 }, () => new THREE.WebGLRenderTarget(size, size, {
      type: THREE.HalfFloatType, depthBuffer: false, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping,
    }))
    GloveTargets.scratch.set(size, made)
    return made
  }

  static releaseScratch(): void {
    for (const targets of GloveTargets.scratch.values()) for (const target of targets) target.dispose()
  }

  constructor(sheenScale: number, private readonly size = GLOVE_SIZE) {
    const names = ['uAlbedo', 'uNormal', 'uMetal', 'uAo']
    const uniforms = Object.fromEntries(GloveTargets.modes(size).map(({ texture }, mode) => [names[mode], { value: texture }]))
    this.resolve = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3, vertexShader: QUAD, fragmentShader: RESOLVE, depthTest: false, depthWrite: false, uniforms,
    })
    this.target = new THREE.WebGLRenderTarget(size, size, {
      count: 4, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping,
    })
    for (const texture of this.target.textures) Object.assign(texture, { wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, colorSpace: THREE.NoColorSpace })
    const [map, normalMap, orm, cloth] = this.target.textures
    map!.colorSpace = THREE.SRGBColorSpace
    this.material = new THREE.MeshPhysicalMaterial({
      map, normalMap, aoMap: orm, roughnessMap: orm, metalnessMap: orm, roughness: 1, metalness: 1,
      sheen: 1, sheenColor: new THREE.Color().setScalar(Math.min(1, sheenScale * 0.5)), sheenColorMap: cloth, sheenRoughness: 0.6, specularIntensityMap: cloth,
    })
  }

  render(renderer: THREE.WebGLRenderer, quad: THREE.Mesh, program: THREE.RawShaderMaterial, camera: THREE.Camera): void {
    const previous = renderer.getRenderTarget()
    quad.material = program
    GloveTargets.modes(this.size).forEach((target, mode) => {
      program.uniforms.g_nOutputMode!.value = mode
      renderer.setRenderTarget(target)
      renderer.render(quad, camera)
    })
    quad.material = this.resolve
    renderer.setRenderTarget(this.target)
    renderer.render(quad, camera)
    renderer.setRenderTarget(previous)
  }

  dispose(): void {
    disposeMaterial(this.material)
    this.resolve.dispose()
    this.target.dispose()
  }
}
