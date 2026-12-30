import { Color, type DataArrayTexture, type Material, MeshStandardMaterial, type MeshStandardMaterialParameters, ShaderChunk, Vector3, type WebGLProgramParametersWithUniforms } from 'three'
import { CALM, THING } from './build'
import { LIGHT_SCALE } from './light'
import { type Layer, LAYERS, type Mood } from './moods'
import { CLOUD, GRAIN_UNITS, MARK_UNITS, SURFACE_UNITS } from './surfaces'

export interface Air {
  uHorizon: { value: Color }
  uZenith: { value: Color }
  uSunWay: { value: Vector3 }
  uSunlight: { value: Color }
  uHaze: { value: number }
}

export const airOf = ({ horizon, zenith, sun, sunlight, haze }: Mood): Air => ({
  uHorizon: { value: new Color(...horizon) },
  uZenith: { value: new Color(...zenith) },
  uSunWay: { value: new Vector3(...sun) },
  uSunlight: { value: new Color(...sunlight) },
  uHaze: { value: haze },
})

export const AIR = /* glsl */ `
uniform vec3 uHorizon;
uniform vec3 uZenith;
uniform vec3 uSunWay;
uniform vec3 uSunlight;
uniform float uHaze;
vec3 skyAt(vec3 way) {
  vec3 sky = mix(uHorizon, uZenith, pow(max(way.z, 0.0), 0.55));
  float near = max(dot(way, uSunWay), 0.0);
  return sky + uSunlight * (pow(near, 6.0) * 0.03 + pow(near, 48.0) * 0.07);
}
vec3 hazed(vec3 light, vec3 away) {
  float far = length(away);
  vec3 way = away / max(far, 0.001);
  return mix(light, skyAt(normalize(vec3(way.xy, max(way.z, 0.04)))), 1.0 - exp(-far * uHaze));
}
`

export const inject = (source: string, from: string, to: string) => {
  if (!source.includes(from)) throw new Error(`shader part missing: ${from}`)
  return source.replace(from, to)
}

export const FILL = '1.42'
export const SOLID = [0.03, 0.03, 0.034] as const
export const SUN_LINE = 'getSunLightInfo( sunLight, directLight );'
const TAPS = [[0.316, 0], [-0.404, 0.37], [0.062, -0.704], [0.509, 0.664], [-0.934, -0.165]] as const
const PCF = /shadow = \(\s*texture\( shadowMap, vec3\( shadowCoord\.xy \+ vogelDiskSample[^;]+\* 0\.2;/
export const SHADOWS = ShaderChunk.shadowmap_pars_fragment.replace(PCF, `
  vec2 turn = vec2(cos(phi), sin(phi));
  mat2 spin = mat2(turn.x, turn.y, -turn.y, turn.x);
  shadow = (${TAPS.map(([x, y]) => `texture(shadowMap, vec3(shadowCoord.xy + spin * vec2(${x.toFixed(3)}, ${y.toFixed(3)}) * radius, shadowCoord.z))`).join(' + ')}) * 0.2;`)
if (SHADOWS === ShaderChunk.shadowmap_pars_fragment) throw new Error('shader part missing: shadow taps')
const MAP_SHADOWS = inject(SHADOWS, 'vSunShadowWorldNormal * sunLightShadow.shadowNormalBias', 'vSunShadowWorldNormal * mix(3.2, sunLightShadow.shadowNormalBias, smoothstep(0.3, 0.7, abs(vSunShadowWorldNormal.z)))')

export interface MapLook {
  color: DataArrayTexture
  detail: DataArrayTexture
  air: Air
  reach: { value: number }
  cut: { value: number }
}

const layer = (name: Layer) => `${LAYERS.indexOf(name)}.0`
const isLayer = (...names: Layer[]) => `(${names.map((name) => `abs(vLayer - ${layer(name)}) < 0.5`).join(' || ')})`

const SURFACE = /* glsl */ `
  vec2 spot = vPlace / ${SURFACE_UNITS}.0;
  vec2 spanX = dFdx(spot);
  vec2 spanY = dFdy(spot);
  bool isTurned = ${isLayer('rooftiles')} && abs(vFacing.x) > abs(vFacing.y);
  if (isTurned) {
    spot = spot.yx;
    spanX = spanX.yx;
    spanY = spanY.yx;
  }
  float isWall = 1.0 - smoothstep(0.45, 0.75, abs(vFacing.z));
  float climb = length(vec2(dFdx(vAbove), dFdy(vAbove))) / max(length(vec2(dFdx(vSpot.z), dFdy(vSpot.z))), 0.0001);
  float height = mix(127.0, vAbove, isWall * smoothstep(0.6, 0.85, climb) * (1.0 - smoothstep(1.2, 1.6, climb)));
  vec4 marks = texture(uColor, vec3(vPlace / ${MARK_UNITS}.0, ${layer('grain')}));
  float wide = clamp(0.5 + (texture(uDetail, vec3(vPlace / 3900.0, 0.0)).a - ${CLOUD}) * 1.7, 0.0, 1.0);
  bool isPlaster = ${isLayer('plaster')};
  bool isWood = ${isLayer('boards')};
  bool isSheet = ${isLayer('metal', 'steel')};
  float isBased = mod(vStyle, 2.0);
  float isWorn = mod(floor(vStyle / 2.0), 2.0);
  float isRough = step(3.5, vStyle);
  vec4 paint;
  vec4 grain;
  if (isPlaster || ${isLayer('dirt', 'asphalt')}) {
    float pick = marks.a * 3.0;
    float part = fract(pick);
    vec2 one = sin(vec2(3.0, 7.0) * floor(pick));
    vec2 two = sin(vec2(3.0, 7.0) * (floor(pick) + 1.0));
    vec4 here = textureGrad(uColor, vec3(spot + one, vLayer), spanX, spanY);
    vec4 there = textureGrad(uColor, vec3(spot + two, vLayer), spanX, spanY);
    float share = smoothstep(0.2, 0.8, part - 0.1 * (dot(here.rgb, vec3(1.0)) - dot(there.rgb, vec3(1.0))));
    paint = mix(here, there, share);
    grain = mix(textureGrad(uDetail, vec3(spot + one, vLayer), spanX, spanY), textureGrad(uDetail, vec3(spot + two, vLayer), spanX, spanY), share);
  } else {
    paint = textureGrad(uColor, vec3(spot, vLayer), spanX, spanY);
    grain = textureGrad(uDetail, vec3(spot, vLayer), spanX, spanY);
  }
  vec3 tint = vTint;
  float relief = 1.0;
  if (isPlaster) {
    relief += isRough * 1.3;
    float band = isBased * isWall * (1.0 - smoothstep(39.0, 40.4, height + (marks.b - 0.5) * 3.0));
    tint = mix(tint, tint * vec3(0.68, 0.69, 0.73) + 0.006, band);
    tint *= 1.0 - 0.18 * isBased * isWall * smoothstep(38.0, 39.4, height) * (1.0 - smoothstep(40.6, 42.0, height));
  }
  vec3 surface = tint * paint.rgb;
  if (isPlaster) {
    float low = 1.0 - smoothstep(0.0, 60.0, height);
    float gone = isWall * smoothstep(0.0, 0.03, marks.r + low * 0.07 + (paint.a - 0.6) * 0.3 - mix(0.86, 0.72, isWorn));
    if (gone > 0.0) {
      float under = mix(${layer('bricks')}, ${layer('blocks')}, isRough);
      vec4 below = textureGrad(uColor, vec3(spot, under), spanX, spanY);
      vec3 shade = mix(mix(vec3(0.3, 0.19, 0.14), vTint * 0.6, 0.4), vTint * vec3(0.86, 0.8, 0.72), isRough);
      surface = mix(surface, shade * below.rgb, gone) * (1.0 - 0.35 * gone * (1.0 - gone) * 4.0);
      grain = mix(grain, textureGrad(uDetail, vec3(spot, under), spanX, spanY), gone);
      relief = mix(relief, 1.0, gone);
    }
  }
  surface *= (1.0 + (wide - 0.5) * 0.6 + (marks.b - 0.5) * 0.3) * mix(vec3(1.035, 1.0, 0.95), vec3(0.965, 1.0, 1.05), wide);
  float foot = isWall * (1.0 - smoothstep(0.0, 6.0 + 46.0 * marks.b, height)) * (isSheet || ${isLayer('tiles')} ? 0.4 : 1.0);
  surface *= mix(vec3(1.0), vec3(0.6, 0.55, 0.49), foot * 0.72);
  float streak = isWall * smoothstep(${CLOUD + 0.1}, ${CLOUD + 0.3}, texture(uDetail, vec3(vPlace.x / 1700.0, vPlace.y / 5200.0, 1.0)).a) * smoothstep(0.45, 0.7, marks.g) * (isWood ? 0.4 : 1.0);
  surface *= mix(vec3(1.0), vec3(0.86, 0.87, 0.88), streak);
  float close = 1.0 - smoothstep(30.0, 300.0, vViewPosition.z);
  float fineness = close * (isSheet ? 0.25 : ${isLayer('tiles')} ? 0.15 : isWood ? 0.7 : 1.0);
  vec4 micro = texture(uDetail, vec3(vPlace / ${GRAIN_UNITS}.0 * (isWood ? vec2(0.2, 1.0) : ${isLayer('metal')} ? vec2(1.0, 0.2) : vec2(1.0)), ${layer('grain')}));
  surface *= 1.0 + (micro.b - 0.5) * 0.55 * fineness;
  surface *= 1.0 - micro.a * 0.4 * fineness * smoothstep(0.45, 0.62, marks.g) * (isPlaster || ${isLayer('concrete', 'asphalt')} ? 1.0 : 0.0);
  diffuseColor.rgb = max(mix(vec3(dot(surface, vec3(0.3, 0.5, 0.2))), surface, 1.16), 0.0);
`

export function mapMaterial({ color, detail, air, reach, cut }: MapLook, isCut: boolean, hasShadows: boolean): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ side: isCut ? 2 : 0 })
  material.customProgramCacheKey = () => `map-${isCut}-${hasShadows}`
  material.onBeforeCompile = (shader: WebGLProgramParametersWithUniforms) => {
    Object.assign(shader.uniforms, air, { uColor: { value: color }, uDetail: { value: detail }, uReach: reach, uCut: cut })
    shader.vertexShader = `
      in float above;
      in vec4 skin;
      in vec4 light;
      out vec2 vPlace;
      out float vAbove;
      out vec4 vLit;
      out vec3 vSpot;
      out vec3 vFacing;
      flat out vec3 vTint;
      flat out float vLayer;
      flat out float vStyle;
      flat out float vCalm;
      ${inject(shader.vertexShader, '#include <begin_vertex>', `#include <begin_vertex>
        vPlace = uv;
        vAbove = above * 127.0;
        vLit = vec4(light.rgb * light.rgb * ${LIGHT_SCALE}.0, clamp((light.a * 255.0 - 1.0) / 254.0, 0.0, 1.0));
        vSpot = position;
        vFacing = normal;
        vTint = pow(skin.rgb, vec3(2.2));
        vec3 marked = mod(floor(skin.rgb * 255.0 + 0.5), 2.0);
        vStyle = marked.b + marked.g * 2.0 + marked.r * 4.0;
        vLayer = mod(floor(skin.a * 255.0 + 0.5), ${THING}.0);
        vCalm = step(${CALM}.0, mod(floor(skin.a * 255.0 + 0.5), ${CALM * 2}.0));`)}`
    let fragment = shader.fragmentShader
    fragment = inject(fragment, '#include <map_fragment>', `${isCut ? 'if (vSpot.z > uCut) discard;' : ''}${SURFACE}`)
    fragment = inject(fragment, '#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(grain.b - foot * 0.12, 0.0, 1.0);')
    fragment = inject(fragment, '#include <normal_fragment_maps>', `
      vec3 facing = normalize(vFacing);
      bool isLevel = abs(facing.z) > 0.7;
      vec3 across = isLevel ? vec3(1.0, 0.0, 0.0) : normalize(vec3(-facing.y, facing.x, 0.0));
      vec3 upward = isLevel ? vec3(0.0, 1.0, 0.0) : cross(facing, across);
      vec2 bump = (grain.rg - 0.5) * 2.0 * relief;
      if (isTurned) bump = bump.yx;
      bump += (micro.rg - 0.5) * 1.3 * fineness;
      vec3 leaning = normalize(facing + across * bump.x + upward * bump.y);
      normal = normalize((viewMatrix * vec4(leaning, 0.0)).xyz) * (gl_FrontFacing ? 1.0 : -1.0);
    `)
    const sunny = hasShadows ? 'mix(smoothstep(0.0, 0.1, vLit.a), vLit.a, smoothstep(uReach * 0.72, uReach * 0.94, vViewPosition.z))' : 'vLit.a'
    fragment = inject(fragment, '#include <shadowmap_pars_fragment>', MAP_SHADOWS)
    fragment = inject(fragment, '#include <lights_fragment_begin>', inject(ShaderChunk.lights_fragment_begin, SUN_LINE, `${SUN_LINE}
      float sunny = mix(${sunny}, vLit.a, vCalm);
      directLight.color *= sunny;
      directLight.visible = vCalm < 0.5 && sunny > 0.004 && vViewPosition.z < uReach * 0.94 && dot(geometryNormal, directLight.direction) > 0.0;`))
    fragment = inject(fragment, '#include <aomap_fragment>', `
      vec3 baked = ${isCut ? 'mix(vLit.rgb, vec3(0.72, 0.74, 0.8), 0.45)' : 'vLit.rgb'};
      float glow = dot(baked, vec3(0.3, 0.5, 0.2));
      float dim = 1.0 - smoothstep(0.04, 0.5, glow);
      baked = mix(baked, glow * mix(vec3(1.0), uZenith / max(dot(uZenith, vec3(0.3, 0.5, 0.2)), 0.02), 0.34), dim * 0.5) * clamp(1.0 + (bump.y * 0.5 + bump.x * 0.22) * (0.5 + dim), 0.55, 1.45);
      vec3 seen = normalize(vSpot - cameraPosition);
      float edge = 1.0 - clamp(-dot(seen, leaning), 0.0, 1.0);
      float smoothness = 1.0 - roughnessFactor;
      vec3 plain = material.diffuseColor;
      reflectedLight.indirectDiffuse = baked * plain * ${FILL};
      reflectedLight.indirectSpecular = skyAt(reflect(seen, leaning)) * (0.032 + smoothness * (0.02 + edge * edge * edge * edge * 0.6)) * min(1.0, dot(vLit.rgb, vec3(0.6)));
    `)
    fragment = inject(fragment, '#include <opaque_fragment>', `
      ${isCut ? `if (!gl_FrontFacing) outgoingLight = vec3(${SOLID.join(', ')});` : 'outgoingLight = hazed(outgoingLight, vSpot - cameraPosition);'}
      #include <opaque_fragment>`)
    shader.fragmentShader = `
      #undef USE_ENVMAP
      precision highp sampler2DArray;
      uniform sampler2DArray uColor;
      uniform sampler2DArray uDetail;
      uniform float uReach;
      uniform float uCut;
      in vec2 vPlace;
      in float vAbove;
      in vec4 vLit;
      in vec3 vSpot;
      in vec3 vFacing;
      flat in vec3 vTint;
      flat in float vLayer;
      flat in float vStyle;
      flat in float vCalm;
      ${AIR}
      ${fragment}`
  }
  return material
}

export interface Around {
  uAbove: { value: Color }
  uBelow: { value: Color }
  uSunny: { value: number }
}

export const newAround = (): Around => ({ uAbove: { value: new Color(0.8, 0.8, 0.8) }, uBelow: { value: new Color(0.3, 0.3, 0.3) }, uSunny: { value: 1 } })

export const NOISE = /* glsl */ `
float hashed(vec3 at) {
  at = fract(at * vec3(0.1031, 0.103, 0.0973));
  at += dot(at, at.yxz + 33.33);
  return fract((at.x + at.y) * at.z);
}
float noised(vec3 at) {
  vec3 cell = floor(at);
  vec3 part = fract(at);
  part = part * part * (3.0 - 2.0 * part);
  return mix(
    mix(mix(hashed(cell), hashed(cell + vec3(1, 0, 0)), part.x), mix(hashed(cell + vec3(0, 1, 0)), hashed(cell + vec3(1, 1, 0)), part.x), part.y),
    mix(mix(hashed(cell + vec3(0, 0, 1)), hashed(cell + vec3(1, 0, 1)), part.x), mix(hashed(cell + vec3(0, 1, 1)), hashed(cell + vec3(1, 1, 1)), part.x), part.y),
    part.z);
}
`

export interface Dyes {
  uDyes: { value: Color[] }
}

export const newDyes = (): Dyes => ({ uDyes: { value: Array.from({ length: 4 }, () => new Color(1, 1, 1)) } })

export function thingMaterial(parameters: MeshStandardMaterialParameters, air: Air, around: Around, dyes = newDyes()): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ vertexColors: true, ...parameters })
  material.customProgramCacheKey = () => 'thing'
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, air, around, dyes)
    shader.vertexShader = `
      in vec2 finish;
      out vec2 vFinish;
      out vec3 vSpot;
      out vec3 vOwn;
      ${inject(shader.vertexShader, '#include <project_vertex>', `#include <project_vertex>
        vSpot = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vOwn = position;
        vFinish = finish;`)}`
    let fragment = shader.fragmentShader
    fragment = inject(fragment, '#include <color_fragment>', `#include <color_fragment>
      float slot = floor(vFinish.x * 0.5);
      float rough = vFinish.x - slot * 2.0;
      float blot = noised(vOwn * 1.7) * 0.6 + noised(vOwn * 6.3) * 0.4;
      float fibre = noised(vOwn * vec3(0.7, 11.0, 11.0));
      float isWood = (1.0 - step(0.06, vFinish.y)) * (1.0 - step(0.47, rough)) * step(vColor.b * 1.6, vColor.r);
      float isCloth = step(0.8, rough);
      float weave = isCloth * noised(vOwn * vec3(26.0, 26.0, 5.0)) * (1.0 - smoothstep(0.35, 1.1, length(fwidth(vOwn)) * 26.0));
      if (slot > 1.5) diffuseColor.rgb *= uDyes[1];
      else if (slot > 0.5) diffuseColor.rgb *= mix(mix(uDyes[0], uDyes[2], smoothstep(0.5, 0.56, noised(vOwn * 0.9 + 3.0))), uDyes[3], smoothstep(0.6, 0.65, noised(vOwn * 1.4 + 11.0)));
      diffuseColor.rgb *= mix(0.86 + 0.24 * blot, 0.62 + 0.62 * fibre, isWood) * (1.0 + (weave - 0.5 * isCloth) * 0.12);`)
    fragment = inject(fragment, '#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(rough + (blot - 0.5) * 0.22, 0.04, 1.0);')
    fragment = inject(fragment, '#include <metalnessmap_fragment>', 'float metalnessFactor = vFinish.y;')
    fragment = inject(fragment, '#include <normal_fragment_maps>', `
      float folds = isCloth * (noised(vOwn * vec3(0.5, 0.85, 0.85) + 3.1) * 0.44 + noised(vOwn * vec3(1.1, 1.9, 1.9)) * 0.09) + weave * 0.008 + (1.0 - isCloth) * step(0.2, rough) * blot * 0.008;
      vec3 sideX = dFdx(vViewPosition);
      vec3 sideY = dFdy(vViewPosition);
      vec3 crossX = cross(sideY, normal);
      vec3 crossY = cross(normal, sideX);
      float area = dot(sideX, crossX);
      vec3 lean = sign(area) * (dFdx(folds) * crossX + dFdy(folds) * crossY);
      normal = normalize(abs(area) * normal + lean);
    `)
    fragment = inject(fragment, '#include <shadowmap_pars_fragment>', SHADOWS)
    fragment = inject(fragment, '#include <lights_fragment_begin>', lightsOf(false))
    fragment = inject(fragment, '#include <aomap_fragment>', `
      float upright = inverseTransformDirection(normal, viewMatrix).z * 0.5 + 0.5;
      vec3 around = mix(uBelow, uAbove, upright) * ${FILL};
      reflectedLight.indirectDiffuse = around * material.diffuseContribution;
      float rim = 1.0 - clamp(dot(normal, geometryViewDir), 0.0, 1.0);
      reflectedLight.indirectSpecular = reflectedLight.indirectSpecular * clamp(dot(around, vec3(0.6)), 0.08, 1.0) + around * rim * rim * rim * mix(0.05, 0.1, isCloth);
    `)
    fragment = inject(fragment, '#include <opaque_fragment>', 'outgoingLight = hazed(outgoingLight, vSpot - cameraPosition);\n#include <opaque_fragment>')
    shader.fragmentShader = `
      uniform vec3 uAbove;
      uniform vec3 uBelow;
      uniform float uSunny;
      uniform vec3 uDyes[4];
      in vec2 vFinish;
      in vec3 vSpot;
      in vec3 vOwn;
      ${AIR}
      ${NOISE}
      ${fragment}`
  }
  return material
}

const LAST_LIGHT = '#if defined( RE_IndirectDiffuse )'
const KEY_LIGHT = `
  IncidentLight keyLight;
  keyLight.direction = normalize(vec3(-0.52, 0.66, 0.54));
  keyLight.color = (mix(uBelow, uAbove, 0.7) * 2.5 + 0.045) * (1.0 - 0.45 * uSunny * step(0.5, float(NUM_SUN_LIGHTS)));
  keyLight.visible = true;
  RE_Direct(keyLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight);
  ${LAST_LIGHT}`
export const lightsOf = (isClose: boolean) => {
  const lights = inject(ShaderChunk.lights_fragment_begin, SUN_LINE, `${SUN_LINE} directLight.color *= uSunny;`)
  return isClose ? inject(lights, LAST_LIGHT, KEY_LIGHT) : lights
}

export function inWorld<T extends Material>(material: T, air: Air, around: Around, isClose: boolean): T {
  const [paint, key] = [material.onBeforeCompile, material.customProgramCacheKey()]
  material.customProgramCacheKey = () => `${key}-${isClose}`
  material.onBeforeCompile = (shader, renderer) => {
    paint.call(material, shader, renderer)
    Object.assign(shader.uniforms, air, around)
    shader.vertexShader = `
      out vec3 vSpot;
      ${inject(shader.vertexShader, '#include <project_vertex>', `#include <project_vertex>
        vSpot = (modelMatrix * vec4(transformed, 1.0)).xyz;`)}`
    let fragment = shader.fragmentShader
    fragment = inject(fragment, '#include <shadowmap_pars_fragment>', SHADOWS)
    fragment = inject(fragment, '#include <lights_fragment_begin>', lightsOf(isClose))
    fragment = inject(fragment, '#include <aomap_fragment>', `
      float open = 1.0;
      #ifdef USE_AOMAP
        open = texture2D(aoMap, vAoMapUv).r;
      #endif
      float upright = inverseTransformDirection(normal, viewMatrix).z * 0.5 + 0.5;
      vec3 around = mix(uBelow, uAbove, upright) * ${FILL};
      reflectedLight.indirectDiffuse = around * material.diffuseContribution * open;
      reflectedLight.indirectSpecular *= clamp(dot(around, vec3(0.6)), 0.08, 1.0) * open;
    `)
    fragment = inject(fragment, '#include <opaque_fragment>', 'outgoingLight = hazed(outgoingLight, vSpot - cameraPosition);\n#include <opaque_fragment>')
    shader.fragmentShader = `
      uniform vec3 uAbove;
      uniform vec3 uBelow;
      uniform float uSunny;
      in vec3 vSpot;
      ${AIR}
      ${fragment}`
  }
  return material
}
