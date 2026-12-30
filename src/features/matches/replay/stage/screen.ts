import { AdditiveBlending, type Camera, DepthTexture, HalfFloatType, LinearFilter, Mesh, NearestFilter, NoBlending, NoToneMapping, OrthographicCamera, type PerspectiveCamera, PlaneGeometry, RGFormat, Scene, ShaderMaterial, type Texture, UnsignedByteType, UnsignedIntType, Vector2, Vector3, Vector4, type WebGLRenderer, WebGLRenderTarget } from 'three'
import type { Mark } from '../crosshair'
import type { Behind } from './puffs'

const CORNERS = 'out vec2 vAt; void main() { vAt = position.xy; gl_Position = vec4(position.xy, 0.0, 1.0); }'
const SMOOTHING = { coarse: 4, fine: 2 } as const
const SHARPENED = 0.8
const GLOWS = 4
const GLOW_PART = 4
const LEAST_LENS = 0.0001
export const HITS = 4

const SHADE = /* glsl */ `
  uniform sampler2D uDepth;
  uniform vec4 uLens;
  uniform vec2 uMiddle;
  in vec2 vAt;
  vec3 spot(ivec2 at) {
    ivec2 size = textureSize(uDepth, 0);
    float far = uLens.z * uLens.w / (uLens.w - texelFetch(uDepth, clamp(at, ivec2(0), size - 1), 0).x * (uLens.w - uLens.z));
    return vec3((uMiddle + ((vec2(at) + 0.5) / vec2(size) * 2.0 - 1.0) * uLens.xy) * far, -far);
  }
  void main() {
    vec2 size = vec2(textureSize(uDepth, 0));
    ivec2 mid = ivec2((vAt * 0.5 + 0.5) * size + 0.01);
    vec3 here = spot(mid);
    float far = -here.z;
    if (far > 1600.0) {
      gl_FragColor = vec4(1.0, far, 0.0, 1.0);
      return;
    }
    vec3 right = spot(mid + ivec2(1, 0)) - here;
    vec3 left = here - spot(mid - ivec2(1, 0));
    vec3 up = spot(mid + ivec2(0, 1)) - here;
    vec3 down = here - spot(mid - ivec2(0, 1));
    vec3 normal = normalize(cross(abs(right.z) < abs(left.z) ? right : left, abs(up.z) < abs(down.z) ? up : down));
    float reach = min(13.0 / (far * uLens.y), 0.16);
    ivec2 cell = ivec2(gl_FragCoord.xy) & 3;
    float spin = float(cell.x * 4 + cell.y) * 0.392699;
    float shade = 0.0;
    for (int tap = 0; tap < 8; tap++) {
      float turn = spin + float(tap) * 2.39996;
      vec2 off = vec2(cos(turn) * uLens.y / uLens.x, sin(turn)) * sqrt((float(tap) + 0.5) / 8.0) * reach * size;
      vec3 gap = spot(mid + ivec2(round(off))) - here;
      float long_ = max(length(gap), 0.01);
      shade += max(dot(normal, gap) / long_ - 0.1, 0.0) * (1.0 - smoothstep(16.0, 42.0, long_));
    }
    float light = 1.0 - clamp(shade * 0.24, 0.0, 1.0);
    gl_FragColor = vec4(mix(light, 1.0, smoothstep(900.0, 1600.0, far)), far, 0.0, 1.0);
  }`

const SOFTEN = /* glsl */ `
  uniform sampler2D uFrom;
  void main() {
    ivec2 at = ivec2(gl_FragCoord.xy);
    ivec2 last = textureSize(uFrom, 0) - 1;
    float here = texelFetch(uFrom, at, 0).g;
    float sum = 0.0;
    float all = 0.0;
    for (int x = -2; x < 2; x++) for (int y = -2; y < 2; y++) {
      vec2 near = texelFetch(uFrom, clamp(at + ivec2(x, y), ivec2(0), last), 0).rg;
      float weight = max(0.001, 1.0 - abs(near.g - here) / (here * 0.02 + 2.0));
      sum += near.r * weight;
      all += weight;
    }
    gl_FragColor = vec4(sum / all, here, 0.0, 1.0);
  }`

const NARROW = /* glsl */ `
  uniform sampler2D uFrom;
  uniform float uIsFirst;
  in vec2 vAt;
  vec3 bright(vec2 uv) {
    vec3 light = min(texture(uFrom, uv).rgb, vec3(24.0));
    if (uIsFirst < 0.5) return light;
    float most = max(light.r, max(light.g, light.b));
    float soft = clamp(most - 1.0, 0.0, 1.2);
    return light * max(soft * soft / 2.4, most - 1.6) / max(most, 0.001) / (1.0 + most * 0.25);
  }
  void main() {
    vec2 uv = vAt * 0.5 + 0.5;
    vec2 dot_ = 1.0 / vec2(textureSize(uFrom, 0));
    gl_FragColor = vec4((bright(uv + dot_) + bright(uv - dot_) + bright(uv + vec2(dot_.x, -dot_.y)) + bright(uv + vec2(-dot_.x, dot_.y))) * 0.25, 1.0);
  }`

const WIDEN = /* glsl */ `
  uniform sampler2D uFrom;
  in vec2 vAt;
  void main() {
    vec2 uv = vAt * 0.5 + 0.5;
    vec2 dot_ = 1.0 / vec2(textureSize(uFrom, 0));
    vec3 light = texture(uFrom, uv).rgb * 0.25;
    for (int x = -1; x < 2; x += 2) for (int y = -1; y < 2; y += 2) light += texture(uFrom, uv + dot_ * vec2(x, y)).rgb * 0.0625;
    for (int side = -1; side < 2; side += 2) light += (texture(uFrom, uv + dot_ * vec2(side, 0)).rgb + texture(uFrom, uv + dot_ * vec2(0, side)).rgb) * 0.125;
    gl_FragColor = vec4(light, 1.0);
  }`

const FINISH = /* glsl */ `
  #define HITS ${HITS}
  uniform sampler2D uWorld;
  uniform sampler2D uShade;
  uniform sampler2D uGlow;
  uniform float uShading;
  uniform float uGlowing;
  uniform float uGrade;
  uniform float uGrain;
  uniform vec2 uSize;
  uniform float uSharp;
  uniform float uFlash;
  uniform float uScope;
  uniform float uBlur;
  uniform float uSight;
  uniform vec4 uMark;
  uniform vec4 uMarkExtra;
  uniform vec4 uMarkTint;
  uniform vec4 uMarkRim;
  uniform vec4 uHits[HITS];
  uniform float uGrey;
  uniform float uDead;
  uniform vec3 uView;
  uniform vec2 uAim;
  in vec2 vAt;
  float speck(uvec2 at) {
    uint mixed = at.x * 1664525u + at.y * 1013904223u;
    mixed = (mixed ^ (mixed >> 16)) * 2246822519u;
    mixed = (mixed ^ (mixed >> 13)) * 3266489917u;
    return float(mixed >> 8) / 16777215.0;
  }
  float box(vec2 at, vec2 low, vec2 high, float grow) {
    vec2 inside = step(low - grow, at) * step(at, high + grow);
    return inside.x * inside.y;
  }
  float marked(vec2 at, float grow) {
    float gap = uMark.x;
    float reach = uMark.x + uMark.y;
    float thick = uMark.z * 0.5;
    float shape = uMark.w;
    float mark = uMarkExtra.x * box(at, vec2(-thick), vec2(thick), grow);
    if (shape < 0.5) {
      mark = max(mark, box(abs(at), vec2(gap, 0.0), vec2(reach, thick), grow));
      mark = max(mark, box(abs(at), vec2(0.0, gap), vec2(thick, reach), grow) * (1.0 - uMarkExtra.y * step(0.0, at.y)));
    } else if (shape < 1.5) {
      mark = max(mark, 1.0 - smoothstep(-0.5 / uView.z, 0.5 / uView.z, abs(length(at) - gap - uMark.y * 0.5) - thick - grow));
    } else if (shape > 2.5) {
      vec2 off = abs(at);
      float far = max(off.x, off.y);
      float near = min(off.x, off.y);
      float half_ = shape < 3.5 ? gap + uMark.y * 0.5 : reach;
      float line = step(half_ - uMark.z - grow, far) * step(far, half_ + grow);
      mark = max(mark, shape < 3.5 ? line : line * step(half_ - max(uMark.z, uMark.y * 0.5) - grow, near));
    }
    return mark;
  }
  vec3 even(vec2 uv) {
    vec3 light = max(texture(uWorld, uv).rgb, vec3(0.0));
    return sqrt(light / (1.0 + max(light.r, max(light.g, light.b))));
  }
  vec3 crisp(vec2 uv) {
    vec2 dot_ = 1.0 / uSize;
    vec3 mid = even(uv);
    vec3 up = even(uv + vec2(0.0, dot_.y));
    vec3 down = even(uv - vec2(0.0, dot_.y));
    vec3 right = even(uv + vec2(dot_.x, 0.0));
    vec3 left = even(uv - vec2(dot_.x, 0.0));
    vec3 low = min(min(up, down), min(left, right));
    vec3 high = max(max(up, down), max(left, right));
    vec3 room = max(-min(low, mid) / (4.0 * high + 0.0001), (1.0 - max(high, mid)) / (4.0 * low - 4.0001));
    float lobe = clamp(max(room.r, max(room.g, room.b)), -0.1875, 0.0) * uSharp;
    vec3 light = (lobe * (up + down + left + right) + mid) / (4.0 * lobe + 1.0);
    light *= light;
    return light / max(1.0 - max(light.r, max(light.g, light.b)), 0.002);
  }
  void main() {
    vec2 uv = vAt * 0.5 + 0.5;
    vec4 seen = texture(uWorld, uv);
    vec3 light = uSharp > 0.0 ? crisp(uv) : seen.rgb;
    float strong = dot(light, vec3(0.2126, 0.7152, 0.0722));
    light *= mix(1.0, texture(uShade, uv).r, uShading * clamp(seen.a, 0.0, 1.0) * (1.0 - smoothstep(0.6, 2.0, strong)));
    light += texture(uGlow, uv).rgb * uGlowing;
    gl_FragColor = vec4(light, 1.0);
    #include <tonemapping_fragment>
    vec3 color = clamp(gl_FragColor.rgb, 0.0, 1.0);
    float middle = dot(color, vec3(0.2126, 0.7152, 0.0722));
    vec3 graded = pow(color / 0.18, vec3(1.06)) * 0.18;
    graded = max(mix(vec3(dot(graded, vec3(0.2126, 0.7152, 0.0722))), graded, 1.08), 0.0);
    graded *= mix(vec3(0.96, 1.0, 1.06), vec3(1.04, 1.0, 0.94), smoothstep(0.02, 0.6, middle));
    color = mix(color, graded, uGrade);
    float far = length(vAt * vec2(0.86, 1.0));
    color *= 1.0 - uGrade * 0.18 * smoothstep(0.35, 1.4, far);
    gl_FragColor.rgb = color;
    #include <colorspace_fragment>
    color = gl_FragColor.rgb;
    color += (speck(uvec2(gl_FragCoord.xy) + uint(uGrain * 4096.0)) - 0.5) / 160.0;

    vec2 moved = floor((uView.xy - uAim) * uSize * 0.5 * uView.z + 0.5) / uView.z;
    vec2 at = (gl_FragCoord.xy - uSize * 0.5) / uView.z + moved;
    float unit = uSize.y / 900.0;
    color = mix(color, vec3(0.62, 0.64, 0.66), uGrey);
    if (uScope > 1.5) {
      float round = length(at) / (uSize.y * 0.5);
      color = mix(color, vec3(0.0), smoothstep(0.4, 0.62, round) * 0.55);
      color = mix(color, vec3(0.012, 0.013, 0.016), smoothstep(0.62 - 0.004 / uView.z, 0.62 + 0.004 / uView.z, round) * 0.94);
      color = mix(color, vec3(1.0, 0.22, 0.1), (1.0 - smoothstep(1.4 * unit, 2.4 * unit, length(at))) * 0.95);
      color = mix(color, vec3(1.0, 0.22, 0.1), (smoothstep(25.0 * unit, 26.0 * unit, length(at)) - smoothstep(27.0 * unit, 28.0 * unit, length(at))) * 0.75);
    } else if (uScope > 0.5) {
      float round = length(at) / (uSize.y * 0.5);
      vec2 near = 1.0 - smoothstep(vec2(0.0), vec2(0.7 * unit + 0.5 / uView.z + uBlur * uSize.y * 0.035), abs(at));
      near *= mix(0.95, 0.5, smoothstep(0.0, 0.3, uBlur));
      color *= (1.0 - near.x) * (1.0 - near.y);
      color *= 1.0 - smoothstep(0.35, 0.8, round) * 0.2;
      color *= 1.0 - smoothstep(0.76, 0.85, round);
    }
    if (uSight > 0.0) {
      vec2 spot = at + uSize * 0.5 - floor(uSize * 0.5) - uMarkExtra.z;
      if (uMarkExtra.w > 0.0) color = mix(color, uMarkRim.rgb, marked(spot, uMarkExtra.w) * uMarkRim.a * uSight);
      color = mix(color, uMarkTint.rgb, marked(spot, 0.0) * uMarkTint.a * uSight);
    }
    float reach = length(at) / uSize.y;
    float ache = 0.0;
    for (int hit = 0; hit < HITS; hit++) {
      vec4 from = uHits[hit];
      if (from.z <= 0.0) continue;
      float turn = from.w > 3.0 ? 0.0 : acos(clamp(dot(at / max(length(at), 0.001), from.xy), -1.0, 1.0)) / from.w;
      float thick = (from.w > 3.0 ? 0.004 : 0.0135) * sqrt(max(0.0, 1.0 - turn * turn));
      float line = 1.0 - smoothstep(thick - 0.0016, thick + 0.0016, abs(reach - 0.185 - thick * 0.5));
      float glow = exp(-abs(reach - 0.185) * 34.0) * (1.0 - smoothstep(0.2, 1.15, turn)) * 0.34;
      ache = max(ache, max(line * step(0.0005, thick), glow) * from.z);
    }
    color = mix(color, vec3(0.88, 0.075, 0.05), clamp(ache, 0.0, 0.94));
    color = mix(color, vec3(0.1, 0.11, 0.13), uDead * (0.28 + 0.4 * smoothstep(0.5, 1.4, far)));
    color = mix(color, vec3(1.0), uFlash);
    gl_FragColor = vec4(color, 1.0);
  }`

const plain = (fragmentShader: string, uniforms: ShaderMaterial['uniforms']) =>
  new ShaderMaterial({ depthTest: false, depthWrite: false, toneMapped: false, blending: NoBlending, uniforms, vertexShader: CORNERS, fragmentShader })

interface Buffers {
  __webglFramebuffer: WebGLFramebuffer
  __webglMultisampledFramebuffer?: WebGLFramebuffer
}

export class Screen {
  readonly look = {
    uWorld: { value: null as Texture | null },
    uShade: { value: null as Texture | null },
    uGlow: { value: null as Texture | null },
    uShading: { value: 0 },
    uGlowing: { value: 0 },
    uGrade: { value: 1 },
    uGrain: { value: 0 },
    uSize: { value: new Vector2(1, 1) },
    uSharp: { value: 0 },
    uFlash: { value: 0 },
    uScope: { value: 0 },
    uBlur: { value: 0 },
    uSight: { value: 0 },
    uMark: { value: new Vector4() },
    uMarkExtra: { value: new Vector4() },
    uMarkTint: { value: new Vector4() },
    uMarkRim: { value: new Vector4() },
    uHits: { value: Array.from({ length: HITS }, () => new Vector4()) },
    uGrey: { value: 0 },
    uDead: { value: 0 },
    uView: { value: new Vector3(0, 0, 1) },
    uAim: { value: new Vector2() },
  }
  readonly world: WebGLRenderTarget
  readonly behind: Behind = { uDepth: { value: null }, uLens: { value: new Vector4() }, uIsSoft: { value: 0 } }
  hasExtras = true
  private needsDepth = false
  private isAdding = false
  private readonly scene = new Scene()
  private readonly camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1)
  private readonly quad: Mesh<PlaneGeometry, ShaderMaterial>
  private readonly finish: ShaderMaterial
  private readonly shade: ShaderMaterial | null
  private readonly soften: ShaderMaterial | null
  private readonly narrow = plain(NARROW, { uFrom: { value: null }, uIsFirst: { value: 0 } })
  private readonly widen = plain(WIDEN, { uFrom: { value: null } })
  private readonly shades: WebGLRenderTarget[] = []
  private readonly glows: WebGLRenderTarget[]

  constructor(private readonly renderer: WebGLRenderer, hasDepth: boolean) {
    const canGlow = renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float')
    const type = canGlow ? HalfFloatType : UnsignedByteType
    this.world = new WebGLRenderTarget(1, 1, { type, samples: SMOOTHING.coarse, minFilter: LinearFilter, magFilter: LinearFilter, resolveDepthBuffer: false })
    this.glows = canGlow ? Array.from({ length: GLOWS }, () => new WebGLRenderTarget(1, 1, { type, depthBuffer: false })) : []
    if (hasDepth && canGlow) {
      this.world.depthTexture = new DepthTexture(1, 1, UnsignedIntType)
      this.shades = [NearestFilter, LinearFilter].map((filter) => new WebGLRenderTarget(1, 1, { type, format: RGFormat, depthBuffer: false, minFilter: filter, magFilter: filter }))
      this.behind.uDepth.value = this.world.depthTexture
      this.shade = plain(SHADE, { uDepth: this.behind.uDepth, uLens: this.behind.uLens, uMiddle: { value: new Vector2() } })
      this.soften = plain(SOFTEN, { uFrom: { value: this.shades[0]!.texture } })
    } else this.shade = this.soften = null
    this.finish = plain(FINISH, this.look)
    this.finish.toneMapped = true
    this.look.uWorld.value = this.world.texture
    this.widen.blending = AdditiveBlending
    this.quad = new Mesh(new PlaneGeometry(2, 2), this.finish)
    this.quad.frustumCulled = false
    this.scene.add(this.quad)
    const { shadowMap } = renderer
    const cast = shadowMap.render.bind(shadowMap)
    shadowMap.render = (...all) => {
      cast(...all)
      if (this.isAdding) this.world.samples = 0
    }
  }

  resize(width: number, height: number, isFine: boolean) {
    const [wide, tall] = [Math.max(1, Math.round(width)), Math.max(1, Math.round(height))]
    const samples = isFine ? SMOOTHING.fine : SMOOTHING.coarse
    if (this.world.samples !== samples) {
      this.world.samples = samples
      this.world.dispose()
    }
    this.world.setSize(wide, tall)
    this.look.uSharp.value = wide < this.look.uSize.value.x ? SHARPENED : 0
    for (const shade of this.shades) shade.setSize(Math.ceil(wide / 2), Math.ceil(tall / 2))
    for (const [level, glow] of this.glows.entries()) glow.setSize(Math.max(1, Math.ceil(wide / (GLOW_PART << level))), Math.max(1, Math.ceil(tall / (GLOW_PART << level))))
  }

  mark({ gap, length, thickness, shape, rim, dot, isT, color, rimColor }: Mark) {
    const { uMark, uMarkExtra, uMarkTint, uMarkRim } = this.look
    uMark.value.set(gap, length, thickness, shape)
    uMarkExtra.value.set(dot ? 1 : 0, isT ? 1 : 0, thickness % 2 ? 0.5 : 0, rim)
    uMarkTint.value.set(...color)
    uMarkRim.value.set(...rimColor)
  }

  private pass(material: ShaderMaterial, target: WebGLRenderTarget | null, from?: WebGLRenderTarget) {
    if (from) material.uniforms.uFrom!.value = from.texture
    this.quad.material = material
    this.renderer.setRenderTarget(target)
    this.renderer.render(this.scene, this.camera)
  }

  get isDeep() {
    return this.hasExtras && this.shade !== null
  }

  get away() {
    return this.shades[1] ?? null
  }

  begin(hasDepth: boolean) {
    this.needsDepth = this.isDeep && hasDepth
    this.renderer.setRenderTarget(this.world)
  }

  add(scene: Scene, camera: Camera) {
    const { samples } = this.world
    this.isAdding = true
    try {
      this.renderer.render(scene, camera)
    } finally {
      this.isAdding = false
      this.world.samples = samples
    }
  }

  private settle(isDepth: boolean) {
    const { renderer, world } = this
    const { state } = renderer
    const gl = renderer.getContext() as WebGL2RenderingContext
    const { __webglFramebuffer: whole, __webglMultisampledFramebuffer: sampled } = renderer.properties.get(world) as Buffers
    if (!sampled) return
    state.bindFramebuffer(gl.READ_FRAMEBUFFER, sampled)
    state.bindFramebuffer(gl.DRAW_FRAMEBUFFER, whole)
    if (!isDepth) gl.invalidateFramebuffer(gl.READ_FRAMEBUFFER, [gl.DEPTH_ATTACHMENT])
    gl.blitFramebuffer(0, 0, world.width, world.height, 0, 0, world.width, world.height, isDepth ? gl.DEPTH_BUFFER_BIT : gl.COLOR_BUFFER_BIT, gl.NEAREST)
    state.bindFramebuffer(gl.READ_FRAMEBUFFER, null)
    state.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null)
  }

  darken({ fov, aspect, near, far, view }: PerspectiveCamera, shading: number) {
    const { uIsSoft, uLens } = this.behind
    this.look.uShading.value = uIsSoft.value = 0
    if (!this.shade || !this.soften || !this.needsDepth) return
    this.settle(true)
    const [first, second] = this.shades as [WebGLRenderTarget, WebGLRenderTarget]
    const tall = Math.max(LEAST_LENS, Math.tan((fov * Math.PI) / 360))
    const zoom = view?.enabled ? view.fullHeight / view.height : 1
    uLens.value.set((tall * aspect) / zoom, tall / zoom, near, far)
    const middle = this.shade.uniforms.uMiddle!.value as Vector2
    if (view?.enabled) middle.set((((view.offsetX + view.width / 2) / view.fullWidth) * 2 - 1) * tall * aspect, (1 - ((view.offsetY + view.height / 2) / view.fullHeight) * 2) * tall)
    else middle.set(0, 0)
    uIsSoft.value = 1
    this.pass(this.shade, first)
    this.pass(this.soften, second, first)
    this.look.uShade.value = second.texture
    this.look.uShading.value = shading
    this.renderer.setRenderTarget(this.world)
  }

  end() {
    const { renderer, glows, look } = this
    this.settle(false)
    look.uGlowing.value = 0
    if (this.hasExtras && glows.length) {
      const mapping = renderer.toneMapping
      renderer.toneMapping = NoToneMapping
      for (const [level, glow] of glows.entries()) {
        this.narrow.uniforms.uIsFirst!.value = level ? 0 : 1
        this.pass(this.narrow, glow, level ? glows[level - 1]! : this.world)
      }
      renderer.autoClear = false
      for (let level = glows.length - 1; level > 0; level--) this.pass(this.widen, glows[level - 1]!, glows[level]!)
      renderer.toneMapping = mapping
      look.uGlow.value = glows[0]!.texture
      look.uGlowing.value = 0.1
    }
    renderer.autoClear = false
    this.pass(this.finish, null)
  }

  dispose() {
    this.quad.geometry.dispose()
    for (const material of [this.finish, this.shade, this.soften, this.narrow, this.widen]) material?.dispose()
    for (const target of [this.world, ...this.shades, ...this.glows]) target.dispose()
    this.world.depthTexture?.dispose()
  }
}
