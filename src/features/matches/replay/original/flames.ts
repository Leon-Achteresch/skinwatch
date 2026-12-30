import { AddEquation, BufferAttribute, ClampToEdgeWrapping, CustomBlending, DataTexture, DataUtils, DoubleSide, DynamicDrawUsage, GLSL3, HalfFloatType, InstancedBufferAttribute, InstancedBufferGeometry, LinearFilter, Mesh, OneFactor, OneMinusSrcAlphaFactor, RawShaderMaterial, RGBAFormat, type Texture, ZeroFactor } from 'three'
import type { Behind, Rgb } from '../stage/puffs'
import type { Spark, Stop } from './fire'

const MOST = 400
const STEPS = 64
const GAMMA = 2.2
const PARTS = { center: 3, tail: 3, shape: 4, cut: 4, next: 4, head: 4, end: 4, kind: 4, limits: 4, flow: 4 } as const
type Part = keyof typeof PARTS

interface Bedding {
  most?: number
  ramps?: Texture | null
  away?: Texture | null
  isHot?: boolean
}

const mix = (from: number, to: number, part: number) => from + (to - from) * part

export function shadeAt(stops: readonly Stop[], at: number): Rgb {
  const next = stops.findIndex(([place]) => place > at)
  const [one, two] = next === 0 ? [stops[0]!, stops[0]!] : next < 0 ? [stops.at(-1)!, stops.at(-1)!] : [stops[next - 1]!, stops[next]!]
  const part = two[0] > one[0] ? (at - one[0]) / (two[0] - one[0]) : 0
  const tone = (axis: 1 | 2 | 3) => (mix(one[axis], two[axis], part) / 255) ** GAMMA
  return [tone(1), tone(2), tone(3)]
}

export function rampSheet(rows: readonly ((at: number) => Rgb)[]): DataTexture {
  const colors = rows.flatMap((shade) => Array.from({ length: STEPS }, (_, step) => [...shade(step / (STEPS - 1)), 1]))
  const texture = new DataTexture(Uint16Array.from(colors.flat(), DataUtils.toHalfFloat), STEPS, rows.length, RGBAFormat, HalfFloatType)
  return Object.assign(texture, { minFilter: LinearFilter, magFilter: LinearFilter, wrapS: ClampToEdgeWrapping, wrapT: ClampToEdgeWrapping, needsUpdate: true })
}

export class Flames {
  readonly mesh: Mesh<InstancedBufferGeometry, RawShaderMaterial>
  private readonly rows: Record<Part, Float32Array>
  private readonly shade = { value: [1, 1, 1] as Rgb }
  private readonly most: number
  private count = 0

  constructor(private readonly names: readonly string[], sheets: readonly Texture[], behind: Behind, { most = MOST, ramps = null, away = null, isHot = false }: Bedding = {}) {
    this.most = most
    const geometry = new InstancedBufferGeometry()
    geometry.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3))
    geometry.setIndex([0, 1, 2, 0, 2, 3])
    this.rows = Object.fromEntries(Object.entries(PARTS).map(([name, size]) => [name, new Float32Array(most * size)])) as Record<Part, Float32Array>
    for (const [name, size] of Object.entries(PARTS)) geometry.setAttribute(name, new InstancedBufferAttribute(this.rows[name as Part], size).setUsage(DynamicDrawUsage))
    geometry.instanceCount = 0
    this.mesh = new Mesh(geometry, new RawShaderMaterial({
      glslVersion: GLSL3, transparent: true, depthWrite: false, depthTest: !away, side: DoubleSide,
      blending: CustomBlending, blendEquation: AddEquation, blendSrc: OneFactor, blendDst: OneMinusSrcAlphaFactor, blendSrcAlpha: away ? OneFactor : ZeroFactor, blendDstAlpha: OneMinusSrcAlphaFactor,
      uniforms: { ...behind, uSheets: { value: sheets }, uShade: this.shade, ...(ramps && { uRamps: { value: ramps } }), ...(away && { uAway: { value: away } }) },
      vertexShader: /* glsl */ `
        precision highp float;
        uniform mat4 viewMatrix;
        uniform mat4 projectionMatrix;
        uniform vec3 cameraPosition;
        in vec3 position;
        in vec3 center;
        in vec3 tail;
        in vec4 shape;
        in vec4 cut;
        in vec4 next;
        in vec4 head;
        in vec4 end;
        in vec4 kind;
        in vec4 limits;
        in vec4 flow;
        out vec4 vAt;
        out vec4 vTone;
        out float vFar;
        out float vEdge;
        flat out vec4 vKind;
        flat out float vWhich;
        flat out float vSoft;
        void main() {
          float along = position.y * 0.5 + 0.5;
          bool isTrail = dot(tail, tail) > 0.0;
          float wide = isTrail ? mix(shape.x, shape.y, along) : shape.x;
          float ratio = wide / distance(center, cameraPosition);
          float left = limits.w > 0.0 ? 1.0 - clamp((ratio - limits.z) / (limits.w - limits.z), 0.0, 1.0) : 1.0;
          wide *= clamp(ratio, limits.x, limits.y > 0.0 ? limits.y : 1e3) / max(ratio, 1e-6) * (1.0 + kind.z * 0.3);
          vec3 spot;
          vec2 at;
          if (isTrail) {
            vec3 middle = center + tail * along;
            spot = middle + normalize(cross(tail, flow.z > 0.5 ? vec3(0.0, 0.0, -1.0) : middle - cameraPosition)) * position.x * wide;
            at = vec2(position.x * 0.5 + 0.5, along * flow.x + flow.y);
          } else {
            float c = cos(shape.z);
            float s = sin(shape.z);
            vec2 turned = vec2(c * position.x - s * position.y, s * position.x + c * position.y) * wide;
            spot = center + vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]) * turned.x + vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]) * turned.y;
            at = vec2(position.x * 0.5 + 0.5, 0.5 - position.y * 0.5);
          }
          vec4 view = viewMatrix * vec4(spot, 1.0);
          vAt = vec4(mix(cut.xy, cut.zw, at), mix(next.xy, next.zw, at));
          vEdge = at.y;
          vTone = vec4(mix(head.rgb, end.rgb, isTrail ? along : 0.0), head.a * left);
          vKind = kind;
          vWhich = shape.w;
          vFar = -view.z;
          vSoft = flow.w > 0.0 ? flow.w : max(1.0, shape.x * 0.7);
          gl_Position = projectionMatrix * view;
        }`,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform sampler2D uSheets[${sheets.length}];
        uniform highp sampler2D uDepth;
        uniform vec4 uLens;
        uniform float uIsSoft;
        uniform vec3 uShade;${ramps ? '\n        uniform sampler2D uRamps;' : ''}${away ? '\n        uniform sampler2D uAway;' : ''}
        in vec4 vAt;
        in vec4 vTone;
        in float vFar;
        in float vEdge;
        flat in vec4 vKind;
        flat in float vWhich;
        flat in float vSoft;
        out vec4 color;
        vec4 sheet(int which, vec2 at, vec2 dx, vec2 dy) {
          ${sheets.map((_, index) => `if (which == ${index}) return textureGrad(uSheets[${index}], at, dx, dy);`).join('\n          ')}
          return vec4(0.0);
        }
        void main() {
          int which = int(vWhich + 0.5);
          float blur = 1.0 + vKind.z * 7.0;
          vec4 one = sheet(which, vAt.xy, dFdx(vAt.xy) * blur, dFdy(vAt.xy) * blur);
          vec4 two = sheet(which, vAt.zw, dFdx(vAt.zw) * blur, dFdy(vAt.zw) * blur);
          vec4 paint = mix(one, two, vKind.x);${ramps ? `
          if (vKind.w > 0.0) paint.rgb = texture(uRamps, vec2(sqrt(dot(paint.rgb, vec3(0.2126, 0.7152, 0.0722))), vKind.w)).rgb;` : ''}
          float alpha = paint.a * vTone.a;
          if (uIsSoft > 0.5) {
            float wall = ${away ? 'texelFetch(uAway, ivec2(gl_FragCoord.xy), 0).g' : 'uLens.z * uLens.w / (uLens.w - texelFetch(uDepth, ivec2(gl_FragCoord.xy), 0).x * (uLens.w - uLens.z))'};
            alpha *= clamp((wall - vFar) / vSoft, 0.0, 1.0);
          }
          if (alpha < 0.002 || vEdge < 0.0 || vEdge > 1.0) discard;
          vec3 light = paint.rgb * vTone.rgb * mix(uShade, vec3(1.0), vKind.y);${isHot ? '\n          if (vKind.w > 0.0) light /= 1.0 + light;' : ''}
          color = vec4(light * alpha, alpha * (1.0 - vKind.y));
        }`,
    }))
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 6
  }

  begin(shade: Rgb) {
    this.count = 0
    this.shade.value = shade
  }

  add({ at, tail, head, end, turn, sheet, cut, next, blend, color, last, alpha, isAdded, isGlow, limits, flow, ramp = 0, soft = 0, veil = 0, isFlat = false }: Spark) {
    const which = this.names.indexOf(sheet)
    if (this.count >= this.most || which < 0 || alpha < 0.002) return
    const index = this.count++
    const { rows } = this
    at.toArray(rows.center, index * 3)
    rows.tail.set([tail?.x ?? 0, tail?.y ?? 0, tail?.z ?? 0], index * 3)
    rows.shape.set([head, end, turn, which], index * 4)
    rows.cut.set(cut, index * 4)
    rows.next.set(next, index * 4)
    rows.head.set([...color, alpha], index * 4)
    rows.end.set([...last, 0], index * 4)
    rows.kind.set([blend, isAdded ? 1 - veil : 0, isGlow ? 1 : 0, ramp], index * 4)
    rows.limits.set(limits, index * 4)
    rows.flow.set([...flow, isFlat ? 1 : 0, soft], index * 4)
  }

  end() {
    const { geometry } = this.mesh
    geometry.instanceCount = this.count
    this.mesh.visible = this.count > 0
    for (const [name, size] of Object.entries(PARTS)) {
      const attribute = geometry.getAttribute(name) as InstancedBufferAttribute
      attribute.clearUpdateRanges()
      attribute.addUpdateRange(0, this.count * size)
      attribute.needsUpdate = true
    }
  }

  dispose() {
    this.mesh.geometry.dispose()
    this.mesh.material.dispose()
  }
}
