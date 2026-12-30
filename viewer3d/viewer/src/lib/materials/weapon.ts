import * as THREE from 'three'
import type { Paint, RollPlan } from '../data/catalog'
import { kitRollValues } from '../data/rng'
import type { WeaponComposite } from './composite'
import { gameNormalScale } from './normal-map'
import { addedUniforms, disposeMaterial } from '../viewer/dispose'

const DECLARATIONS = `#include <common>
uniform float uPearl; uniform float uIrid; uniform float uIridScale; uniform float uIridStrength; uniform float uIridHue;
uniform float uGlitter; uniform float uGlitterScale; uniform float uGlitterSpread; uniform float uGlitterBalance;
uniform sampler2D uGlitterNormal;
const vec3 LUMA = vec3(0.2125, 0.7154, 0.0721);
vec3 gGlitter = vec3(0.0);
float compositeValue(float l) { return l <= 0.0031308 ? l * 12.92 : 1.055 * pow(l, 1.0 / 2.4) - 0.055; }
vec4 finite(vec4 v) { return clamp(mix(v, vec4(0.0), vec4(greaterThan(floatBitsToUint(v) & uvec4(0x7fffffffu), uvec4(0x7f800000u)))), 0.0, 1.0); }`

const PAINT = `
diffuseColor.rgb = finite(texture2D(map, vMapUv)).rgb;
vec4 finish = finite(texture2D(roughnessMap, vRoughnessMapUv));
float effect = compositeValue(finish.z);`

const EFFECTS = `#include <normal_fragment_maps>
if (uPearl != 0.0) {
  float angle = uPearl * (1.0 - dot(normalize(vViewPosition), normal)) * effect;
  vec3 a = diffuseColor.rgb, k = vec3(0.57735);
  float top = max(a.r, max(a.g, a.b));
  float saturation = top == 0.0 ? 0.0 : (top - min(a.r, min(a.g, a.b))) / top;
  vec3 turned = a * cos(angle) + cross(k, a) * sin(angle) + k * dot(k, a) * (1.0 - cos(angle));
  diffuseColor.rgb = mix(vec3(dot(a, LUMA)), turned, pow(saturation, 0.125));
}
float glitter = effect * min(1.0, uGlitter);
if (glitter > 0.0) {
  vec3 V = normalize(vViewPosition);
  vec2 at = vMapUv * 1.75 * uGlitterScale;
  vec4 flake = texelFetch(uGlitterNormal, ivec2(fract(at) * vec2(textureSize(uGlitterNormal, 0))), 0);
  vec3 flakeNormal = normalize(flake.xyz * 2.0 - 1.0);
  vec3 tilt = flakeNormal * flakeNormal.z;
  vec3 facing = normal;
  #ifdef USE_NORMALMAP_TANGENTSPACE
    facing = normalize(normal + tbn * vec3(tilt.xy, 0.0));
  #endif
  vec3 wave = sin(reflect(V, facing) * mix(12.0, 5.6, uGlitterSpread));
  float edge = mix(0.99, 0.8, uGlitterSpread), gain = 1.0 / (1.0 - edge);
  vec3 high = max(vec3(0.0), wave - edge) * gain;
  vec3 low = max(vec3(0.0), -wave - edge) * gain;
  vec3 c = vec3(pow(dot(clamp(-wave, 0.0, 1.0), LUMA), 4.0)) + vec3(dot(clamp(0.15 - wave, 0.0, 1.0), LUMA) * max(0.0, uGlitterBalance))
    + (high + pow(high.yzx + low * max(0.0, -uGlitterBalance), vec3(4.0 - 3.5 * max(0.0, uGlitterSpread)))) * 4.0 * max(0.0, 1.0 - uGlitterBalance);
  gGlitter = (c * 0.05 + c * normalize(max(vec3(0.0003), diffuseColor.rgb)) * 1.06 * 0.95) * flake.a * max(0.0, dot(V, normal)) * uGlitter * effect;
  float amount = glitter * flake.a * abs(1.0 - tilt.z);
  diffuseColor.rgb *= mix(1.0 + amount * 2.5, 1.0, smoothstep(0.0, 0.8, dot(diffuseColor.rgb, LUMA)));
  roughnessFactor *= 1.0 - amount * 0.25;
  metalnessFactor = max(metalnessFactor, amount * 0.5 * glitter);
}`

const SPECULAR = THREE.ShaderChunk.lights_physical_fragment.includes('specularColorBlended') ? 'material.specularColorBlended' : 'material.specularColor'

const IRIDESCENCE = `#include <lights_physical_fragment>
if (uIrid > 0.5) {
  vec3 V = normalize(vViewPosition);
  float h = fract((dot(V, normalize(vNormal)) + dot(V, vec3(0.0, 0.0, -1.0))) * uIridScale + uIridHue) * 6.0;
  float sector = floor(h), f = h - sector, g = 1.0 - f;
  vec3 hue = sector == 0.0 ? vec3(1.0, f, 0.0) : sector == 1.0 ? vec3(g, 1.0, 0.0) : sector == 2.0 ? vec3(0.0, 1.0, f)
    : sector == 3.0 ? vec3(0.0, g, 1.0) : sector == 4.0 ? vec3(f, 0.0, 1.0) : vec3(1.0, 0.0, g);
  vec3 before = ${SPECULAR};
  float light = dot(before, LUMA);
  vec3 tone = normalize(max(hue, vec3(0.001)));
  vec3 shifted = tone * min(light / dot(tone, LUMA), 3.0 * light * max(hue.r, max(hue.g, hue.b)));
  ${SPECULAR} = clamp(mix(before, shifted, uIridStrength * effect), 0.0, 1.0);
}`

export class WeaponFinish {
  readonly material: THREE.MeshPhysicalMaterial
  private rendered = ''

  constructor({ material: params }: Paint, private readonly plan: RollPlan, private readonly composite: WeaponComposite, normalMap: THREE.Texture | null, glitterNormal: THREE.Texture | null) {
    const value = (name: string, other: number) => {
      const given = params[name]!
      return typeof given === 'number' || typeof given === 'boolean' ? Number(given) : other
    }
    const uniforms = Object.fromEntries(Object.entries({
      uPearl: value('g_flPearlescentScale', 0),
      uIrid: value('F_IRIDESCENCE', 0),
      uIridScale: value('g_flIridescentScale', 2),
      uIridStrength: value('g_flIridescentStrength', 0.75),
      uIridHue: value('g_flIridescentHueShift', 0.5),
      uGlitter: value('F_GLITTER', 0) ? value('g_fGlitterIntensity', 0) : 0,
      uGlitterScale: value('g_fGlitterScale', 10) * value('g_flUvScale1', 1),
      uGlitterSpread: value('g_fGlitterRainbowSpread', 0),
      uGlitterBalance: value('g_fGlitterRainbowBalance', 0.25),
      uGlitterNormal: glitterNormal,
    }).map(([name, given]) => [name, { value: given }]))
    this.material = new THREE.MeshPhysicalMaterial({
      map: composite.color.texture, roughnessMap: composite.rough.texture, metalnessMap: composite.rough.texture,
      normalMap, normalScale: gameNormalScale(), specularIntensity: 0.5, roughness: 1, metalness: 1,
    })
    addedUniforms(this.material, uniforms)
    this.material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, uniforms)
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', DECLARATIONS)
        .replace('#include <map_fragment>', PAINT)
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = compositeValue(finish.x);')
        .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = compositeValue(finish.y);')
        .replace('#include <normal_fragment_maps>', EFFECTS)
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += gGlitter * 0.8;')
        .replace('#include <lights_physical_fragment>', IRIDESCENCE)
    }
  }

  update(_renderer: THREE.WebGLRenderer, float: number, seed: number): void {
    const wanted = `${float}/${seed}`
    if (wanted === this.rendered) return
    this.rendered = wanted
    this.composite.update({ g_flWearAmount: float, g_nRandomSeed: seed, ...kitRollValues(seed, this.plan) })
  }

  settle(): void {
    this.composite.settle()
  }

  dispose(): void {
    disposeMaterial(this.material)
    this.composite.dispose()
  }
}
