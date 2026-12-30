import { Color, CustomBlending, MeshStandardMaterial, OneFactor, ShaderChunk, Vector2, ZeroFactor } from 'three'
import { AIR, type Air, type Around } from '../world/shading'

export interface SkinLook {
  name: string
  colors: readonly string[]
  wear: number
  seed: number
}

export const FAMILIES = ['stripes', 'bands', 'camo', 'fade', 'panels', 'swirl'] as const
export type Family = (typeof FAMILIES)[number]

const WORDS: readonly (readonly [Family, RegExp])[] = [
  ['fade', /fade|sunset|amber|gradient|blaze|nitro|toxic|acid/],
  ['swirl', /doppler|marble|hardened|damascus|ultraviolet|galaxy|nebula|water|wave|oxide|rust|stained|patina|smoke|cloud|storm|lore|autotronic/],
  ['camo', /camo|ddpat|forest|safari|boreal|digital|jungle|woodland|desert|urban|night|mesh|predator|scorched|moss|sand|dune|leaf|ivy|wild|army/],
  ['stripes', /line|stripe|carbon|racing|slipstream|speed|neon|rider|pinstripe|cable|wire|tiger|tooth/],
  ['bands', /slash|tape|hazard|caution|zebra|chevron|vulcan|shred|claw|kami|ribbon|bolt|flash|lightning/],
  ['panels', /asiimov|panel|tone|guardian|block|cyrex|mecha|prototype|frontside|neo|point|decimator|printstream|elite|player|basilisk|atomic/],
]

export function familyOf(name: string, seed: number, isBlade: boolean): Family {
  const plain = name.toLowerCase()
  for (const [family, words] of WORDS) if (words.test(plain)) return family
  return isBlade ? 'fade' : FAMILIES[Math.floor(Math.abs(seed)) % FAMILIES.length]!
}

const GLOSS: Record<Family, readonly [rough: number, metal: number]> = { stripes: [0.3, 0.7], bands: [0.42, 0.25], camo: [0.6, 0.05], fade: [0.24, 0.85], panels: [0.36, 0.3], swirl: [0.26, 0.8] }
const SLOTS = 6

const inject = (source: string, from: string, to: string) => {
  if (!source.includes(from)) throw new Error(`shader part missing: ${from}`)
  return source.replace(from, to)
}

const FILL = '1.42'
const SUN_LINE = 'getSunLightInfo( sunLight, directLight );'
const LAST_LIGHT = '#if defined( RE_IndirectDiffuse )'

const NOISE = /* glsl */ `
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

const SKIN = /* glsl */ `
vec3 tintAt(float slot) {
  return uTint[int(mod(floor(slot), uCount))];
}
vec3 blendAt(float along) {
  float slot = clamp(along, 0.0, 0.9999) * (uCount - 1.0);
  return mix(uTint[int(floor(slot))], uTint[int(min(floor(slot) + 1.0, uCount - 1.0))], smoothstep(0.15, 0.85, fract(slot)));
}
vec3 skinAt(vec3 own, float zone) {
  float along = clamp((own.x - uSpan.x) / max(uSpan.y - uSpan.x, 0.01), 0.0, 1.0);
  vec3 moved = own + vec3(uSeed * 0.37, uSeed * 0.11, uSeed * 0.23);
  float second = step(1.5, zone);
  if (uKind < 0.5) {
    float rows = own.z * 1.15 + uSeed * 0.07;
    float row = fract(rows);
    vec3 paint = mix(uTint[0], tintAt(1.0) * 0.55, second * 0.85);
    paint = mix(paint, tintAt(1.0), (1.0 - second) * smoothstep(0.0, 0.03, row - 0.42) * (1.0 - smoothstep(0.0, 0.03, row - 0.56)));
    paint = mix(paint, tintAt(2.0), smoothstep(0.0, 0.02, row - 0.64) * (1.0 - smoothstep(0.0, 0.02, row - 0.69)));
    return paint * (0.9 + 0.2 * noised(vec3(own.x * 0.4, own.yz * 14.0)));
  }
  if (uKind < 1.5) {
    float lanes = (own.x * 0.34 + own.z * 0.5 + own.y * 0.1) + uSeed * 0.13;
    float edge = fract(lanes);
    float wide = fwidth(lanes) * 1.5 + 0.02;
    return mix(tintAt(floor(lanes) + uCount), tintAt(floor(lanes) + 1.0 + uCount), smoothstep(1.0 - wide, 1.0, edge));
  }
  if (uKind < 2.5) {
    float big = noised(moved * 0.42) * 0.62 + noised(moved * 1.1 + 7.0) * 0.38;
    float small = noised(moved * 0.9 + 19.0);
    vec3 paint = mix(uTint[0], tintAt(1.0), smoothstep(0.47, 0.5, big));
    paint = mix(paint, tintAt(2.0), smoothstep(0.6, 0.63, small));
    return mix(paint, tintAt(3.0), smoothstep(0.66, 0.69, big) * step(3.5, uCount));
  }
  if (uKind < 3.5) return blendAt(along * 1.08 - 0.04 + own.z * 0.02 + (noised(moved * 0.5) - 0.5) * 0.12);
  if (uKind < 4.5) {
    vec3 paint = mix(uTint[0], tintAt(1.0), second);
    float cell = floor(own.x / 4.2 + uSeed * 0.31);
    float cut = fract(own.x / 4.2 + uSeed * 0.31 + own.z * 0.14 * (hashed(vec3(cell, 3.0, 1.0)) - 0.5));
    paint = mix(paint, tintAt(2.0), step(0.62, hashed(vec3(cell, 1.0, 7.0))) * step(0.12, cut) * (1.0 - second));
    paint *= 1.0 - 0.75 * (1.0 - smoothstep(0.0, 0.035, abs(cut - 0.06)));
    return mix(paint, tintAt(3.0), step(3.5, uCount) * step(0.9, fract(own.z * 0.5 + 0.3)) * (1.0 - second));
  }
  vec3 warped = moved * 0.3 + vec3(noised(moved * 0.36), noised(moved * 0.36 + 9.0), noised(moved * 0.36 + 4.0)) * 1.5;
  return blendAt(fract(noised(warped) * 1.9 + noised(warped * 2.3) * 0.5));
}
`

export interface Steel {
  material: MeshStandardMaterial
  dress: (look: SkinLook | null, from: number, to: number, isBlade: boolean) => void
}

export function steelMaterial(air: Air, around: Around): Steel {
  const skin = {
    uSkin: { value: 0 },
    uTint: { value: Array.from({ length: SLOTS }, () => new Color(0.5, 0.5, 0.5)) },
    uCount: { value: 1 },
    uWear: { value: 0 },
    uSeed: { value: 0 },
    uKind: { value: 0 },
    uSpan: { value: new Vector2(0, 1) },
    uGloss: { value: new Vector2(0.4, 0.3) },
  }
  const material = new MeshStandardMaterial({ vertexColors: true, blending: CustomBlending, blendSrc: OneFactor, blendDst: ZeroFactor, blendSrcAlpha: ZeroFactor, blendDstAlpha: ZeroFactor })
  material.customProgramCacheKey = () => 'steel'
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, air, around, skin)
    shader.vertexShader = `
      in vec2 finish;
      in float paint;
      out vec2 vFinish;
      out float vPaint;
      out vec3 vSpot;
      out vec3 vOwn;
      ${inject(shader.vertexShader, '#include <project_vertex>', `#include <project_vertex>
        vSpot = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vOwn = position;
        vPaint = paint;
        vFinish = finish;`)}`
    let fragment = shader.fragmentShader
    fragment = inject(fragment, '#include <color_fragment>', `#include <color_fragment>
      float blot = noised(vOwn * 1.7) * 0.6 + noised(vOwn * 6.3) * 0.4;
      float fibre = noised(vOwn * vec3(0.7, 11.0, 11.0)) * 0.7 + noised(vOwn * vec3(2.0, 34.0, 34.0)) * 0.3;
      float isWood = (1.0 - step(0.06, vFinish.y)) * (1.0 - step(0.47, vFinish.x)) * step(vColor.b * 1.6, vColor.r);
      float isMetal = step(0.5, vFinish.y);
      float isPolymer = (1.0 - isMetal) * (1.0 - isWood) * step(0.55, vFinish.x) * (1.0 - step(0.85, vFinish.x));
      vec3 lie = normalize(cross(dFdx(vOwn), dFdy(vOwn)));
      float brushed = mix(noised(vOwn * vec3(2.4, 70.0, 70.0)) * 0.8 + noised(vOwn * vec3(9.0, 30.0, 30.0)) * 0.2, 0.5, abs(lie.x) * 0.9);
      float stipple = smoothstep(0.3, 0.7, noised(vOwn * 64.0)) * (1.0 - smoothstep(0.35, 1.1, length(fwidth(vOwn)) * 64.0));
      vec3 facing = normalize(vNormal);
      float bend = length(fwidth(facing)) / max(length(fwidth(vViewPosition)), 0.0004);
      float ridge = smoothstep(2.2, 9.0, bend);
      float scuff = noised(vOwn * 4.3) * 0.6 + noised(vOwn * 19.0) * 0.4;
      diffuseColor.rgb *= mix(mix(0.86 + 0.24 * blot, 0.95 + 0.08 * blot, isMetal), 0.5 + 0.8 * fibre, isWood);
      diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 1.25 + 0.01, isMetal * (1.0 - smoothstep(0.08, 0.3, dot(diffuseColor.rgb, vec3(0.333)))));
      diffuseColor.rgb *= 1.0 + isMetal * (brushed - 0.5) * 0.14 - isPolymer * stipple * 0.05;
      float rubbed = ridge * (0.3 + 0.7 * scuff);
      diffuseColor.rgb = mix(diffuseColor.rgb, mix(diffuseColor.rgb * 1.7 + 0.035, vec3(0.6, 0.61, 0.63), isMetal * 0.6), rubbed * (isMetal * 0.75 + isPolymer * 0.4 + isWood * 0.25));
      float roughHere = vFinish.x - isMetal * rubbed * 0.16 + isPolymer * (stipple - 0.5) * 0.05;
      float metalHere = vFinish.y * mix(0.6, 1.0, smoothstep(0.08, 0.3, dot(vColor.rgb, vec3(0.333))));
      float coated = 0.0;
      if (uSkin > 0.5 && vPaint > 0.5) {
        float scratch = ridge * 0.85 + scuff * 0.55 + noised(vOwn * 1.3 + uSeed) * 0.3 + noised(vOwn * vec3(1.5, 40.0, 40.0) + uSeed) * 0.12;
        float limit = mix(1.86, 0.62, pow(uWear, 0.62));
        coated = 1.0 - smoothstep(limit - 0.05, limit + 0.05, scratch);
        vec3 under = mix(diffuseColor.rgb, vec3(0.34, 0.345, 0.36) * (0.8 + 0.4 * brushed), 0.75 * (1.0 - isWood));
        vec3 coat = skinAt(vOwn, vPaint) * (0.94 + 0.12 * blot) * (1.0 - uWear * 0.22 * scuff);
        diffuseColor.rgb = mix(under, coat, coated);
        roughHere = mix(mix(roughHere, 0.42, 1.0 - isWood), uGloss.x + uWear * 0.18, coated);
        metalHere = mix(mix(metalHere, 0.9, 1.0 - isWood), uGloss.y, coated);
      }`)
    fragment = inject(fragment, '#include <lights_physical_fragment>', `#include <lights_physical_fragment>
      material.specularColorBlended = max(material.specularColorBlended, vec3(0.11) * isMetal * (1.0 - coated));`)
    fragment = inject(fragment, '#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(roughHere + (blot - 0.5) * 0.16, 0.05, 1.0);')
    fragment = inject(fragment, '#include <metalnessmap_fragment>', 'float metalnessFactor = metalHere;')
    fragment = inject(fragment, '#include <normal_fragment_maps>', `
      float relief = (1.0 - coated) * (isPolymer * stipple * 0.004 + isMetal * brushed * 0.003 + isWood * fibre * 0.012) + blot * 0.006;
      vec3 sideX = dFdx(vViewPosition);
      vec3 sideY = dFdy(vViewPosition);
      vec3 crossX = cross(sideY, normal);
      vec3 crossY = cross(normal, sideX);
      float area = dot(sideX, crossX);
      vec3 lean = sign(area) * (dFdx(relief) * crossX + dFdy(relief) * crossY);
      normal = normalize(abs(area) * normal + lean);
    `)
    fragment = inject(fragment, '#include <lights_fragment_begin>', inject(inject(ShaderChunk.lights_fragment_begin, SUN_LINE, `${SUN_LINE} directLight.color *= uSunny;`), LAST_LIGHT, `
      IncidentLight keyLight;
      keyLight.direction = normalize(vec3(-0.52, 0.66, 0.54));
      keyLight.color = (mix(uBelow, uAbove, 0.7) * 2.5 + 0.045) * (1.0 - 0.45 * uSunny * step(0.5, float(NUM_SUN_LIGHTS)));
      keyLight.visible = true;
      RE_Direct(keyLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight);
      ${LAST_LIGHT}`))
    fragment = inject(fragment, '#include <aomap_fragment>', `
      float upright = inverseTransformDirection(normal, viewMatrix).z * 0.5 + 0.5;
      vec3 around = mix(uBelow, uAbove, upright) * ${FILL};
      reflectedLight.indirectDiffuse = around * material.diffuseContribution;
      reflectedLight.indirectSpecular *= clamp(dot(around, vec3(0.6)), 0.1, 1.0);
      float rim = pow(1.0 - clamp(dot(normal, geometryViewDir), 0.0, 1.0), 2.4);
      float skyward = inverseTransformDirection(reflect(-geometryViewDir, normal), viewMatrix).z * 0.5 + 0.5;
      reflectedLight.indirectSpecular += mix(uBelow, uAbove, skyward) * (0.025 + 0.2 * rim) * (1.0 - roughnessFactor * 0.75) * mix(0.4, 1.0, metalnessFactor);
    `)
    fragment = inject(fragment, '#include <opaque_fragment>', 'outgoingLight = hazed(outgoingLight, vSpot - cameraPosition);\n#include <opaque_fragment>')
    shader.fragmentShader = `
      uniform vec3 uAbove;
      uniform vec3 uBelow;
      uniform float uSunny;
      uniform float uSkin;
      uniform vec3 uTint[${SLOTS}];
      uniform float uCount;
      uniform float uWear;
      uniform float uSeed;
      uniform float uKind;
      uniform vec2 uSpan;
      uniform vec2 uGloss;
      in vec2 vFinish;
      in float vPaint;
      in vec3 vSpot;
      in vec3 vOwn;
      ${AIR}
      ${NOISE}
      ${SKIN}
      ${fragment}`
  }
  let worn: SkinLook | null = null
  return {
    material,
    dress(look, from, to, isBlade) {
      skin.uSpan.value.set(from, to)
      if (look === worn) return
      worn = look
      skin.uSkin.value = look?.colors.length ? 1 : 0
      if (!look?.colors.length) return
      const family = familyOf(look.name, look.seed, isBlade)
      const count = Math.min(SLOTS, look.colors.length)
      skin.uTint.value.forEach((tint, slot) => tint.set(look.colors[slot % count]!))
      skin.uCount.value = count
      skin.uWear.value = Math.max(0, Math.min(1, look.wear))
      skin.uSeed.value = look.seed % 97
      skin.uKind.value = FAMILIES.indexOf(family)
      skin.uGloss.value.set(...GLOSS[family])
    },
  }
}
