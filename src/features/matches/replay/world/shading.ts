import { Color, type DataArrayTexture, MeshStandardMaterial, type MeshStandardMaterialParameters, ShaderChunk, Vector3, type WebGLProgramParametersWithUniforms } from 'three'
import { THING } from './build'
import { LIGHT_SCALE } from './light'
import { LAYERS, type Mood } from './moods'
import { GRIT_LAYER, SURFACE_UNITS } from './surfaces'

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
export const SUN_LINE = 'getSunLightInfo( sunLight, directLight );'
const TAPS = [[0.316, 0], [-0.404, 0.37], [0.062, -0.704], [0.509, 0.664], [-0.934, -0.165]] as const
const PCF = /shadow = \(\s*texture\( shadowMap, vec3\( shadowCoord\.xy \+ vogelDiskSample[^;]+\* 0\.2;/
export const SHADOWS = ShaderChunk.shadowmap_pars_fragment.replace(PCF, `
  vec2 turn = vec2(cos(phi), sin(phi));
  mat2 spin = mat2(turn.x, turn.y, -turn.y, turn.x);
  shadow = (${TAPS.map(([x, y]) => `texture(shadowMap, vec3(shadowCoord.xy + spin * vec2(${x.toFixed(3)}, ${y.toFixed(3)}) * radius, shadowCoord.z))`).join(' + ')}) * 0.2;`)
if (SHADOWS === ShaderChunk.shadowmap_pars_fragment) throw new Error('shader part missing: shadow taps')

export interface MapLook {
  color: DataArrayTexture
  detail: DataArrayTexture
  air: Air
  reach: { value: number }
  cut: { value: number }
}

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
      ${inject(shader.vertexShader, '#include <begin_vertex>', `#include <begin_vertex>
        vPlace = uv;
        vAbove = above * 127.0;
        vLit = vec4(light.rgb * light.rgb * ${LIGHT_SCALE}.0, clamp((light.a * 255.0 - 1.0) / 254.0, 0.0, 1.0));
        vSpot = position;
        vFacing = normal;
        vTint = pow(skin.rgb, vec3(2.2));
        vLayer = mod(floor(skin.a * 255.0 + 0.5), ${THING}.0);`)}`
    let fragment = shader.fragmentShader
    fragment = inject(fragment, '#include <map_fragment>', `
      ${isCut ? 'if (vSpot.z > uCut) discard;' : ''}
      vec2 spot = vPlace / ${SURFACE_UNITS}.0;
      vec4 paint = texture(uColor, vec3(spot, vLayer));
      vec4 grain = texture(uDetail, vec3(spot, vLayer));
      float wide = texture(uDetail, vec3(vPlace / 1430.0, 0.0)).a;
      float patches = texture(uDetail, vec3(vPlace.yx / 420.0 + 0.37, 1.0)).a;
      float isWall = 1.0 - smoothstep(0.45, 0.75, abs(vFacing.z));
      vec3 tint = vTint;
      if (vLayer < 0.5) {
        float band = isWall * (1.0 - smoothstep(43.0, 44.5, vAbove + (patches - 0.5) * 3.0));
        tint = mix(tint, tint * vec3(0.62, 0.6, 0.66), band * 0.8);
        tint *= 1.0 - 0.45 * isWall * smoothstep(42.0, 43.4, vAbove) * (1.0 - smoothstep(45.0, 46.4, vAbove));
      }
      diffuseColor.rgb = tint * paint.rgb * (0.66 + 0.42 * wide + 0.24 * patches);
      float foot = isWall * (1.0 - smoothstep(0.0, 14.0 + 46.0 * patches, vAbove));
      diffuseColor.rgb *= mix(vec3(1.0), vec3(0.62, 0.55, 0.47), foot * 0.75);
      bool isWood = abs(vLayer - ${LAYERS.indexOf('boards')}.0) < 0.5;
      float grit = texture(uDetail, vec3(vPlace * (isWood ? vec2(0.009, 0.052) : vec2(0.036)), ${GRIT_LAYER}.0)).a - 0.5;
      diffuseColor.rgb *= 1.0 + grit * (vLayer > ${LAYERS.indexOf('metal')}.0 - 0.5 ? 0.18 : 0.44) * (1.0 - smoothstep(90.0, 420.0, vViewPosition.z));
      float stain = isWall * smoothstep(0.52, 0.66, texture(uDetail, vec3(vPlace.x / 210.0, vPlace.y / 1900.0, 2.0)).a);
      diffuseColor.rgb *= 1.0 - 0.14 * stain;
    `)
    fragment = inject(fragment, '#include <roughnessmap_fragment>', 'float roughnessFactor = grain.b;')
    fragment = inject(fragment, '#include <normal_fragment_maps>', `
      vec3 facing = normalize(vFacing);
      bool isLevel = abs(facing.z) > 0.7;
      vec3 across = isLevel ? vec3(1.0, 0.0, 0.0) : normalize(vec3(-facing.y, facing.x, 0.0));
      vec3 upward = isLevel ? vec3(0.0, 1.0, 0.0) : cross(facing, across);
      vec2 bump = (grain.rg - 0.5) * 2.0;
      vec3 leaning = normalize(facing + across * bump.x + upward * bump.y);
      normal = normalize((viewMatrix * vec4(leaning, 0.0)).xyz) * (gl_FrontFacing ? 1.0 : -1.0);
    `)
    const sunny = hasShadows ? 'mix(smoothstep(0.0, 0.1, vLit.a), vLit.a, smoothstep(uReach * 0.72, uReach * 0.94, vViewPosition.z))' : 'vLit.a'
    fragment = inject(fragment, '#include <shadowmap_pars_fragment>', SHADOWS)
    fragment = inject(fragment, '#include <lights_fragment_begin>', inject(ShaderChunk.lights_fragment_begin, SUN_LINE, `${SUN_LINE}
      float sunny = ${sunny};
      directLight.color *= sunny;
      directLight.visible = sunny > 0.004 && vViewPosition.z < uReach * 0.94 && dot(geometryNormal, directLight.direction) > 0.0;`))
    fragment = inject(fragment, '#include <aomap_fragment>', `
      vec3 baked = ${isCut ? 'mix(vLit.rgb, vec3(0.72, 0.74, 0.8), 0.45)' : 'vLit.rgb'};
      vec3 seen = normalize(vSpot - cameraPosition);
      float edge = 1.0 - clamp(-dot(seen, leaning), 0.0, 1.0);
      float smoothness = 1.0 - roughnessFactor;
      reflectedLight.indirectDiffuse = baked * material.diffuseColor * ${FILL};
      reflectedLight.indirectSpecular = skyAt(reflect(seen, leaning)) * (0.032 + smoothness * (0.02 + edge * edge * edge * edge * 0.6)) * min(1.0, dot(vLit.rgb, vec3(0.6)));
    `)
    fragment = inject(fragment, '#include <opaque_fragment>', `
      ${isCut ? 'if (!gl_FrontFacing) outgoingLight = vec3(0.03, 0.03, 0.034);' : 'outgoingLight = hazed(outgoingLight, vSpot - cameraPosition);'}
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
    fragment = inject(fragment, '#include <lights_fragment_begin>', inject(ShaderChunk.lights_fragment_begin, SUN_LINE, `${SUN_LINE} directLight.color *= uSunny;`))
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
