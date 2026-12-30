import { AddEquation, BufferAttribute, type Camera, CustomBlending, type DataArrayTexture, DoubleSide, DynamicDrawUsage, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, OneFactor, OneMinusSrcAlphaFactor, ShaderMaterial, type Texture, Vector3, Vector4, ZeroFactor } from 'three'
import { AIR, type Air } from '../world/shading'

const MOST = 3_000

export const KIND = { smoke: 0, flame: 1, glow: 2, star: 3, dust: 4, blaze: 5 } as const
export type Kind = keyof typeof KIND
export type Rgb = readonly [number, number, number]

export interface Behind {
  uDepth: { value: Texture | null }
  uLens: { value: Vector4 }
  uIsSoft: { value: number }
}

export const nothingBehind = (): Behind => ({ uDepth: { value: null }, uLens: { value: new Vector4() }, uIsSoft: { value: 0 } })

export const chance = (seed: number) => {
  const value = Math.sin(seed * 127.1 + 311.7) * 43_758.5453
  return value - Math.floor(value)
}

export class Puffs {
  readonly mesh: Mesh<InstancedBufferGeometry, ShaderMaterial>
  private readonly center: Float32Array
  private readonly shape: Float32Array
  private readonly tone: Float32Array
  private readonly sorted: [Float32Array, Float32Array, Float32Array]
  private readonly depths: Float32Array
  private readonly order: number[] = []
  private count = 0
  private readonly ahead = new Vector3()
  private readonly time = { value: 0 }

  constructor(air: Air, detail: { value: DataArrayTexture | null }, private readonly most = MOST, isSolid = true, behind = nothingBehind()) {
    this.center = new Float32Array(most * 3)
    this.shape = new Float32Array(most * 4)
    this.tone = new Float32Array(most * 4)
    this.sorted = [new Float32Array(most * 3), new Float32Array(most * 4), new Float32Array(most * 4)]
    this.depths = new Float32Array(most)
    const geometry = new InstancedBufferGeometry()
    geometry.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3))
    geometry.setIndex([0, 1, 2, 0, 2, 3])
    for (const [index, [name, size]] of ([['center', 3], ['shape', 4], ['tone', 4]] as const).entries()) {
      geometry.setAttribute(name, new InstancedBufferAttribute(this.sorted[index]!, size).setUsage(DynamicDrawUsage))
    }
    geometry.instanceCount = 0
    this.mesh = new Mesh(geometry, new ShaderMaterial({
      transparent: true, depthWrite: false, depthTest: isSolid, side: DoubleSide, blending: CustomBlending, blendEquation: AddEquation, blendSrc: OneFactor, blendDst: OneMinusSrcAlphaFactor, blendSrcAlpha: ZeroFactor, blendDstAlpha: OneMinusSrcAlphaFactor,
      uniforms: { ...air, ...behind, uDetail: detail, uTime: this.time },
      vertexShader: /* glsl */ `
        in vec3 center;
        in vec4 shape;
        in vec4 tone;
        out vec2 vAt;
        out vec4 vTone;
        out vec3 vSpot;
        out vec3 vRight;
        out vec3 vUp;
        out float vFar;
        flat out float vSoft;
        flat out float vKind;
        flat out float vSeed;
        void main() {
          float size = shape.x;
          float c = cos(shape.y);
          float s = sin(shape.y);
          vAt = position.xy;
          vKind = shape.z;
          vSeed = shape.w;
          vRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
          vUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
          if (abs(vKind - 1.0) < 0.5) vUp = normalize(vec3(0.0, 0.0, 1.0) + vUp * 0.25);
          vec2 turned = vec2(c * vAt.x - s * vAt.y, s * vAt.x + c * vAt.y);
          vec3 right = vRight;
          vec3 up = vUp;
          vRight = right * c + up * s;
          vUp = up * c - right * s;
          vSpot = center + (right * turned.x + up * turned.y) * size;
          vec4 view = viewMatrix * vec4(vSpot, 1.0);
          float near = -(viewMatrix * vec4(center, 1.0)).z;
          vTone = tone;
          if (vKind < 0.5 || vKind > 3.5) vTone.a *= smoothstep(size * 0.25, size * 1.25, near);
          view.z += min(size * 0.35, near * 0.3);
          vFar = -view.z;
          vSoft = size * 0.7;
          gl_Position = projectionMatrix * view;
        }`,
      fragmentShader: /* glsl */ `
        precision highp sampler2DArray;
        uniform sampler2DArray uDetail;
        uniform highp sampler2D uDepth;
        uniform vec4 uLens;
        uniform float uIsSoft;
        uniform float uTime;
        in vec2 vAt;
        in vec4 vTone;
        in vec3 vSpot;
        in vec3 vRight;
        in vec3 vUp;
        in float vFar;
        flat in float vSoft;
        flat in float vKind;
        flat in float vSeed;
        ${AIR}
        float wool(vec2 at, float layer) { return texture(uDetail, vec3(at, layer)).a; }
        void main() {
          float far = length(vAt);
          vec3 light = vTone.rgb;
          float alpha = 0.0;
          float solid = 1.0;
          if (vKind < 0.5 || vKind > 3.5 && vKind < 4.5) {
            vec2 at = vAt * 0.13 + vec2(vSeed * 7.3, vSeed * 3.1);
            float cloud = wool(at, 0.0) * 0.55 + wool(at * 2.9 + uTime * 0.002, 1.0) * 0.3 + wool(at * 6.1, 2.0) * 0.15;
            float round = far + (0.5 - cloud) * 1.25;
            alpha = (1.0 - smoothstep(0.34, 0.92, round)) * vTone.a;
            vec3 bulge = normalize(vRight * vAt.x + vUp * vAt.y + cross(vRight, vUp) * 0.75 + (cloud - 0.5) * 1.1);
            float sunny = clamp(dot(bulge, uSunWay) * 0.3 + 0.5, 0.0, 1.0);
            light = vTone.rgb * (mix(uHorizon, uZenith, 0.35) * (0.6 + 0.13 * bulge.z) + uSunlight * sunny * 0.24) * (0.74 + cloud * 0.46);
          } else if (vKind < 1.5) {
            vec2 at = vAt * 0.5 + 0.5;
            float slow = wool(vec2(at.x * 0.9 + vSeed * 7.0, at.y * 0.5 - uTime * 0.013 + vSeed * 3.0), 0.0);
            float quick = wool(vec2(at.x * 2.1 - vSeed * 5.0, at.y * 1.0 - uTime * 0.03), 1.0);
            float rough = 0.5 + (slow * 0.6 + quick * 0.4 - 0.5) * 1.8;
            float wide = 0.95 * pow(1.0 - at.y, 0.62) * smoothstep(-0.1, 0.24, at.y);
            float soft = 1.0 - smoothstep(0.0, 1.0, abs(vAt.x + (slow - 0.5) * 2.2 * at.y) / max(wide, 0.02));
            float heat = clamp(soft * 1.75 - (1.0 - rough) * (0.75 + at.y * 0.95), 0.0, 1.0);
            alpha = smoothstep(0.0, 0.42, heat) * vTone.a;
            light = mix(vec3(1.1, 0.12, 0.012), mix(vec3(2.5, 0.62, 0.06), vec3(4.2, 2.0, 0.42), smoothstep(0.55, 1.0, heat)), smoothstep(0.06, 0.55, heat)) * vTone.rgb;
            solid = 0.82;
          } else if (vKind < 2.5) {
            alpha = pow(max(0.0, 1.0 - far), 2.4) * vTone.a;
            solid = 0.0;
          } else if (vKind < 3.5) {
            float angle = atan(vAt.y, vAt.x);
            float spikes = 0.32 + 0.34 * pow(abs(cos(angle * 2.5 + vSeed * 6.0)), 5.0) + 0.24 * pow(abs(cos(angle * 3.5 + vSeed * 17.0)), 9.0);
            alpha = (1.0 - smoothstep(spikes * 0.35, spikes, far)) * vTone.a;
            light = mix(vTone.rgb, vec3(6.0, 5.2, 3.8), 1.0 - smoothstep(0.0, 0.3, far));
            solid = 0.0;
          } else {
            vec2 at = vAt * 0.17 + vec2(vSeed * 7.3, vSeed * 3.1);
            float cloud = wool(at, 0.0) * 0.5 + wool(at * 2.6 + uTime * 0.0015, 1.0) * 0.32 + wool(at * 5.7, 2.0) * 0.18;
            float round = far + (0.5 - cloud) * 1.5;
            alpha = (1.0 - smoothstep(0.4, 0.92, round)) * vTone.a;
            vec3 bulge = normalize(vRight * vAt.x + vUp * vAt.y + cross(vRight, vUp) * 0.75 + (cloud - 0.5) * 1.6);
            float sunny = clamp(dot(bulge, uSunWay) * 0.3 + 0.5, 0.0, 1.0);
            vec3 soot = vec3(vTone.g, vTone.g * 0.95, vTone.g * 0.9) * (mix(uHorizon, uZenith, 0.35) * (0.6 + 0.13 * bulge.z) + uSunlight * sunny * 0.24) * (0.6 + cloud * 0.7);
            float heat = clamp(vTone.r * 1.75 - 0.3 - (cloud - 0.5) * 2.6 - far * 0.35, 0.0, 1.0);
            vec3 fire = mix(vec3(0.62, 0.07, 0.01), mix(vec3(2.2, 0.58, 0.06), vec3(4.6, 2.7, 0.8), smoothstep(0.5, 1.0, heat)), smoothstep(0.05, 0.55, heat));
            light = mix(soot, fire, smoothstep(0.0, 0.3, heat));
          }
          if (uIsSoft > 0.5) {
            float wall = uLens.z * uLens.w / (uLens.w - texelFetch(uDepth, ivec2(gl_FragCoord.xy), 0).x * (uLens.w - uLens.z));
            alpha *= clamp((wall - vFar) / vSoft, 0.0, 1.0);
          }
          if (alpha < 0.0004) discard;
          if (solid > 0.9) light = hazed(light, vSpot - cameraPosition);
          gl_FragColor = vec4(light, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          gl_FragColor = vec4(gl_FragColor.rgb * alpha, alpha * solid);
        }`,
    }))
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 5
  }

  begin(tick: number) {
    this.count = 0
    this.time.value = tick
  }

  add(kind: Kind, x: number, y: number, z: number, size: number, turn: number, [red, green, blue]: Rgb, alpha: number, seed: number) {
    if (this.count >= this.most || alpha <= 0.003) return
    const at = this.count++
    this.center[at * 3] = x
    this.center[at * 3 + 1] = y
    this.center[at * 3 + 2] = z
    this.shape[at * 4] = size
    this.shape[at * 4 + 1] = turn
    this.shape[at * 4 + 2] = KIND[kind]
    this.shape[at * 4 + 3] = seed
    this.tone[at * 4] = red
    this.tone[at * 4 + 1] = green
    this.tone[at * 4 + 2] = blue
    this.tone[at * 4 + 3] = alpha
  }

  veil(clearTo: (x: number, y: number, z: number) => number) {
    const { center, tone } = this
    for (let at = 0; at < this.count; at++) tone[at * 4 + 3]! *= clearTo(center[at * 3]!, center[at * 3 + 1]!, center[at * 3 + 2]!)
  }

  end(camera: Camera) {
    const { center, shape, tone, depths, order, sorted, count } = this
    camera.getWorldDirection(this.ahead)
    order.length = count
    for (let at = 0; at < count; at++) {
      depths[at] = center[at * 3]! * this.ahead.x + center[at * 3 + 1]! * this.ahead.y + center[at * 3 + 2]! * this.ahead.z
      order[at] = at
    }
    order.sort((one, two) => depths[two]! - depths[one]!)
    for (let to = 0; to < count; to++) {
      const from = order[to]!
      for (let axis = 0; axis < 3; axis++) sorted[0][to * 3 + axis] = center[from * 3 + axis]!
      for (let axis = 0; axis < 4; axis++) {
        sorted[1][to * 4 + axis] = shape[from * 4 + axis]!
        sorted[2][to * 4 + axis] = tone[from * 4 + axis]!
      }
    }
    const { geometry } = this.mesh
    geometry.instanceCount = count
    this.mesh.visible = count > 0
    for (const [name, size] of [['center', 3], ['shape', 4], ['tone', 4]] as const) {
      const attribute = geometry.getAttribute(name) as InstancedBufferAttribute
      attribute.clearUpdateRanges()
      attribute.addUpdateRange(0, count * size)
      attribute.needsUpdate = true
    }
  }

  dispose() {
    this.mesh.geometry.dispose()
    this.mesh.material.dispose()
  }
}
