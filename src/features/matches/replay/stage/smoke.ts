import { AddEquation, BackSide, BoxGeometry, type Color, CustomBlending, Data3DTexture, DataUtils, HalfFloatType, LinearFilter, Mesh, NearestFilter, NoBlending, OneFactor, OneMinusSrcAlphaFactor, OrthographicCamera, type PerspectiveCamera, PlaneGeometry, RepeatWrapping, RGBAFormat, Scene, ShaderMaterial, type Texture, Vector3, Vector4, WebGL3DRenderTarget, type WebGLRenderer, WebGLRenderTarget, ZeroFactor } from 'three'
import type { Point3 } from '../world/rays'
import { AIR, type Air } from '../world/shading'
import { type Cloud, type Filling, finish, type LightAt } from './cloud'
import type { Behind } from './puffs'

export const HOLES = 14
const WOOL = 64
const GROWS = 26
const FADES = 150
const EXTRA = 26
const KEPT = 8

export interface Hole {
  from: Vector3
  to: Vector3
  wide: number
  open: number
}

export interface Puffed {
  cloud: Cloud
  tint: Color
  time: number
  left: number
  holes: readonly Hole[]
}

interface Body {
  mesh: Mesh<BoxGeometry, ShaderMaterial>
  volume: Data3DTexture
}

export const grownBy = (cloud: Cloud, time: number) => (cloud.reach + EXTRA) * (1 - Math.exp(-Math.max(0, time) / GROWS))
export const leftOf = (left: number) => Math.min(1, Math.max(0, left / FADES))

const WOOLLY = /* glsl */ `
  uniform float uLayer;
  in vec2 vAt;
  vec3 spotIn(vec3 cell, float cells) {
    vec3 at = mod(cell, cells);
    at = fract(at * vec3(0.1031, 0.1030, 0.0973) + 0.13);
    at += dot(at, at.yxz + 33.33);
    return fract((at.xxy + at.yxx) * at.zyx);
  }
  float billow(vec3 at, float cells) {
    vec3 spot = at * cells;
    vec3 cell = floor(spot);
    float near = 9.0;
    for (int x = -1; x < 2; x++) for (int y = -1; y < 2; y++) for (int z = -1; z < 2; z++) {
      vec3 other = cell + vec3(x, y, z);
      vec3 gap = other + spotIn(other, cells) - spot;
      near = min(near, dot(gap, gap));
    }
    return clamp(1.0 - sqrt(near), 0.0, 1.0);
  }
  void main() {
    vec3 at = vec3(vAt * 0.5 + 0.5, uLayer);
    float broad = billow(at, 4.0) * 0.6 + billow(at + 0.37, 8.0) * 0.4;
    float fine = billow(at + 0.71, 9.0) * 0.6 + billow(at + 0.19, 18.0) * 0.4;
    gl_FragColor = vec4(broad, fine, billow(at + 0.53, 3.0), 1.0);
  }`

const MARCH = /* glsl */ `
  precision highp sampler3D;
  uniform sampler3D uVolume;
  uniform sampler3D uWool;
  uniform sampler2D uAway;
  uniform vec3 uFirst;
  uniform float uSpan;
  uniform vec3 uLow;
  uniform vec3 uHigh;
  uniform vec3 uTint;
  uniform vec3 uAmbient;
  uniform vec3 uAhead;
  uniform float uReach;
  uniform float uLeft;
  uniform float uTime;
  uniform int uCount;
  uniform vec4 uHoles[${HOLES * 2}];
  in vec3 vSpot;
  ${AIR}
  float insideAt(vec3 at, float far, out float puff) {
    vec4 wool = texture(uWool, at * 0.0056 + vec3(uTime * 0.00011, uTime * -0.00007, uTime * -0.00026));
    vec4 fluff = texture(uWool, at * 0.0131 + vec3(uTime * -0.00019, uTime * 0.00013, uTime * -0.0004));
    puff = wool.r * 0.62 + fluff.g * 0.38;
    float inside = uReach - far - (1.0 - puff) * 66.0 + 12.0 - (1.0 - uLeft) * 74.0;
    for (int hole = 0; hole < uCount; hole++) {
      vec4 from = uHoles[hole * 2];
      vec4 to = uHoles[hole * 2 + 1];
      vec3 way = to.xyz - from.xyz;
      vec3 gap = at - from.xyz;
      float away = length(gap - way * clamp(dot(gap, way) / max(dot(way, way), 0.001), 0.0, 1.0));
      inside -= to.w * 260.0 * (1.0 - smoothstep(from.w * 0.35, from.w * 1.7, away + (puff - 0.55) * from.w * 1.6));
    }
    return inside;
  }
  void main() {
    vec3 way = normalize(vSpot - cameraPosition);
    vec3 one = (uLow - cameraPosition) / way;
    vec3 two = (uHigh - cameraPosition) / way;
    vec3 near = min(one, two);
    vec3 last = max(one, two);
    float from = max(max(near.x, max(near.y, near.z)), 1.0);
    float to = min(last.x, min(last.y, last.z));
    to = min(to, texelFetch(uAway, ivec2(gl_FragCoord.xy), 0).g / max(dot(way, uAhead), 0.05));
    if (to <= from) discard;
    vec3 light = vec3(0.0);
    float through = 1.0;
    float middle = 0.0;
    float at = from;
    for (int step_ = 0; step_ < 64; step_++) {
      if (at >= to) break;
      vec3 spot = cameraPosition + way * at;
      vec4 cell = texture(uVolume, (spot - uFirst) / uSpan);
      float puff;
      float inside = insideAt(spot, cell.r, puff);
      float long_ = min(clamp(-inside * 0.7, 6.0, 34.0), to - at);
      if (inside > 0.0) {
        long_ = min(7.0, to - at);
        vec3 lit = spot + normalize(uSunWay * cell.b + vec3(0.0, 0.0, 0.7)) * 20.0;
        float other;
        float further = insideAt(lit, texture(uVolume, (lit - uFirst) / uSpan).r, other);
        float facing = clamp(0.5 + (inside - further) / 52.0, 0.0, 1.0);
        float curl = 0.68 + 0.5 * smoothstep(0.34, 0.78, puff);
        vec3 shine = (uAmbient * cell.g * mix(1.22, 1.92, facing) + uSunlight * cell.b * mix(0.07, 0.2, facing)) * curl;
        float gone = exp(-long_ * 0.066 * smoothstep(0.0, 18.0, inside) * (0.35 + 0.65 * uLeft));
        float seen = through * (1.0 - gone);
        light += seen * shine;
        middle += seen * at;
        through *= gone;
        if (through < 0.012) break;
      }
      at += long_;
    }
    float solid = 1.0 - through;
    if (solid < 0.004) discard;
    solid = min(1.0, solid * 1.012);
    vec3 color = hazed(light / (1.0 - through) * uTint, way * (middle / (1.0 - through)));
    gl_FragColor = vec4(color * solid, solid);
  }`

const LAY = /* glsl */ `
  uniform sampler2D uSmoke;
  uniform sampler2D uAway;
  uniform highp sampler2D uDepth;
  uniform vec4 uLens;
  void main() {
    vec2 at = gl_FragCoord.xy * vec2(textureSize(uSmoke, 0)) / vec2(textureSize(uDepth, 0)) - 0.5;
    ivec2 low = ivec2(floor(at));
    vec2 part = at - vec2(low);
    ivec2 last = textureSize(uSmoke, 0) - 1;
    float here = uLens.z * uLens.w / (uLens.w - texelFetch(uDepth, ivec2(gl_FragCoord.xy), 0).x * (uLens.w - uLens.z));
    vec4 sum = vec4(0.0);
    float all = 0.0;
    for (int x = 0; x < 2; x++) for (int y = 0; y < 2; y++) {
      ivec2 spot = clamp(low + ivec2(x, y), ivec2(0), last);
      float share = (x == 0 ? 1.0 - part.x : part.x) * (y == 0 ? 1.0 - part.y : part.y) + 0.001;
      share /= 0.01 + abs(texelFetch(uAway, spot, 0).g - here) / (here * 0.05 + 2.0);
      sum += texelFetch(uSmoke, spot, 0) * share;
      all += share;
    }
    sum /= all;
    if (sum.a < 0.003) discard;
    gl_FragColor = sum;
  }`

const CORNERS = 'out vec2 vAt; void main() { vAt = position.xy; gl_Position = vec4(position.xy, 0.0, 1.0); }'
const OVER = { blending: CustomBlending, blendEquation: AddEquation, blendSrc: OneFactor, blendDst: OneMinusSrcAlphaFactor } as const

export class Smokes {
  readonly sheet: Mesh<PlaneGeometry, ShaderMaterial>
  private readonly scene = new Scene()
  private readonly bodies = new Map<Cloud, Body>()
  private readonly works = new WeakMap<Cloud, Generator<void, Filling>>()
  private readonly target = new WebGLRenderTarget(1, 1, { type: HalfFloatType, depthBuffer: false, minFilter: NearestFilter, magFilter: NearestFilter })
  private readonly wool = new WebGL3DRenderTarget(WOOL, WOOL, WOOL, { depthBuffer: false, minFilter: LinearFilter, magFilter: LinearFilter })
  private readonly shape = new BoxGeometry(1, 1, 1)
  private readonly ahead = { value: new Vector3() }
  private readonly model: ShaderMaterial
  private guest: Mesh | null = null
  private hasWool = false

  constructor(private readonly renderer: WebGLRenderer, private readonly air: Air, private readonly away: WebGLRenderTarget, behind: Behind) {
    for (const wrap of ['wrapS', 'wrapT', 'wrapR'] as const) this.wool.texture[wrap] = RepeatWrapping
    this.sheet = new Mesh(new PlaneGeometry(2, 2), new ShaderMaterial({
      transparent: true, depthTest: false, depthWrite: false, toneMapped: false, ...OVER, blendSrcAlpha: ZeroFactor, blendDstAlpha: OneMinusSrcAlphaFactor,
      uniforms: { uSmoke: { value: this.target.texture }, uAway: { value: away.texture }, uDepth: behind.uDepth, uLens: behind.uLens }, vertexShader: CORNERS, fragmentShader: LAY,
    }))
    this.sheet.frustumCulled = false
    this.sheet.renderOrder = 4
    this.sheet.visible = false
    this.model = this.marching(null)
    const model = new Mesh(this.shape, this.model)
    model.visible = false
    this.scene.add(model)
    renderer.domElement.addEventListener('webglcontextrestored', this.forget)
  }

  get depth() {
    return this.away.texture
  }

  host(guest: Mesh | null) {
    if (this.guest) this.scene.remove(this.guest)
    this.guest = guest
    if (guest) this.scene.add(guest)
  }

  private readonly forget = () => {
    this.hasWool = false
  }

  private marching(cloud: Cloud | null, volume: Data3DTexture | null = null, tint: Point3 = [1, 1, 1]) {
    const { low, bounds, side, size } = cloud ?? { low: [0, 0, 0] as Point3, bounds: { low: [0, 0, 0] as Point3, high: [1, 1, 1] as Point3 }, side: 1, size: 1 }
    const uniforms: Record<string, { value: unknown }> = {
      ...this.air, uVolume: { value: volume }, uWool: { value: this.wool.texture as Texture }, uAway: { value: this.away.texture },
      uFirst: { value: new Vector3(...low).subScalar(size / 2) }, uSpan: { value: side * size }, uLow: { value: new Vector3(...bounds.low) }, uHigh: { value: new Vector3(...bounds.high) },
      uTint: { value: null }, uAmbient: { value: new Vector3(...tint) }, uAhead: this.ahead, uReach: { value: 0 }, uLeft: { value: 1 }, uTime: { value: 0 }, uCount: { value: 0 }, uHoles: { value: Array.from({ length: HOLES * 2 }, () => new Vector4()) },
    }
    return new ShaderMaterial({
      side: BackSide, transparent: true, depthTest: false, depthWrite: false, toneMapped: false, ...OVER, uniforms,
      vertexShader: 'out vec3 vSpot; void main() { vec4 at = modelMatrix * vec4(position, 1.0); vSpot = at.xyz; gl_Position = projectionMatrix * viewMatrix * at; }', fragmentShader: MARCH,
    })
  }

  warm(camera: PerspectiveCamera) {
    if (!this.hasWool) this.spin()
    this.renderer.setRenderTarget(this.target)
    this.renderer.compile(this.scene, camera)
    this.renderer.setRenderTarget(null)
  }

  private spin() {
    this.hasWool = true
    const { renderer } = this
    const material = new ShaderMaterial({ depthTest: false, depthWrite: false, toneMapped: false, blending: NoBlending, uniforms: { uLayer: { value: 0 } }, vertexShader: CORNERS, fragmentShader: WOOLLY })
    const quad = new Mesh(new PlaneGeometry(2, 2), material)
    quad.frustumCulled = false
    const [scene, camera] = [new Scene().add(quad), new OrthographicCamera(-1, 1, 1, -1, 0, 1)]
    for (let layer = 0; layer < WOOL; layer++) {
      material.uniforms.uLayer!.value = (layer + 0.5) / WOOL
      renderer.setRenderTarget(this.wool, layer)
      renderer.render(scene, camera)
    }
    renderer.setRenderTarget(null)
    quad.geometry.dispose()
    material.dispose()
  }

  begin() {
    for (const { mesh } of this.bodies.values()) mesh.visible = false
    this.sheet.visible = false
  }

  private workOn(cloud: Cloud, lightAt: LightAt, sun: Point3) {
    let work = this.works.get(cloud)
    if (!work) this.works.set(cloud, (work = cloud.filling(lightAt, sun)))
    return work
  }

  brew(cloud: Cloud, lightAt: LightAt, sun: Point3) {
    if (this.bodies.has(cloud)) return
    const step = this.workOn(cloud, lightAt, sun).next()
    if (step.done) this.raise(cloud, step.value)
  }

  prepare(cloud: Cloud, lightAt: LightAt, sun: Point3): Body {
    return this.bodies.get(cloud) ?? this.raise(cloud, finish(this.workOn(cloud, lightAt, sun)))
  }

  private raise(cloud: Cloud, { data, tint }: Filling): Body {
    this.works.delete(cloud)
    const { side, bounds } = cloud
    const volume = new Data3DTexture(Uint16Array.from(data, DataUtils.toHalfFloat), side, side, side)
    Object.assign(volume, { format: RGBAFormat, type: HalfFloatType, minFilter: LinearFilter, magFilter: LinearFilter, needsUpdate: true })
    const mesh = new Mesh(this.shape, this.marching(cloud, volume, tint))
    mesh.frustumCulled = mesh.visible = false
    const [from, to] = [new Vector3(...bounds.low), new Vector3(...bounds.high)]
    mesh.position.copy(from).add(to).multiplyScalar(0.5)
    mesh.scale.copy(to).sub(from)
    this.scene.add(mesh)
    const body = { mesh, volume }
    this.bodies.set(cloud, body)
    if (this.bodies.size > KEPT) this.drop([...this.bodies].find(([, { mesh: old }]) => !old.visible && old !== mesh)?.[0])
    return body
  }

  show({ mesh }: Body, { cloud, tint, time, left, holes }: Puffed, tick: number) {
    const { uniforms } = mesh.material
    uniforms.uTint!.value = tint
    uniforms.uReach!.value = grownBy(cloud, time)
    uniforms.uLeft!.value = leftOf(left)
    uniforms.uTime!.value = tick
    uniforms.uCount!.value = Math.min(HOLES, holes.length)
    const spots = uniforms.uHoles!.value as Vector4[]
    for (const [index, { from, to, wide, open }] of holes.slice(0, HOLES).entries()) {
      spots[index * 2]!.set(from.x, from.y, from.z, wide)
      spots[index * 2 + 1]!.set(to.x, to.y, to.z, open)
    }
    mesh.visible = this.sheet.visible = true
  }

  draw(camera: PerspectiveCamera, back: WebGLRenderTarget) {
    if (this.guest?.visible) this.sheet.visible = true
    if (!this.sheet.visible) return
    if (!this.hasWool) this.spin()
    const { renderer, target, away } = this
    if (target.width !== away.width || target.height !== away.height) target.setSize(away.width, away.height)
    camera.getWorldDirection(this.ahead.value)
    const [clearing, alpha] = [renderer.autoClear, renderer.getClearAlpha()]
    renderer.autoClear = true
    renderer.setClearAlpha(0)
    renderer.setRenderTarget(target)
    renderer.render(this.scene, camera)
    renderer.setClearAlpha(alpha)
    renderer.autoClear = clearing
    renderer.setRenderTarget(back)
  }

  private drop(cloud: Cloud | undefined) {
    const body = cloud && this.bodies.get(cloud)
    if (!body) return
    this.scene.remove(body.mesh)
    body.mesh.material.dispose()
    body.volume.dispose()
    this.bodies.delete(cloud)
  }

  clear() {
    for (const cloud of [...this.bodies.keys()]) this.drop(cloud)
  }

  dispose() {
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.forget)
    this.clear()
    this.model.dispose()
    this.shape.dispose()
    this.sheet.geometry.dispose()
    this.sheet.material.dispose()
    this.target.dispose()
    this.wool.dispose()
  }
}
