import { BackSide, type DataArrayTexture, IcosahedronGeometry, Mesh, ShaderMaterial } from 'three'
import type { Mood } from './moods'
import { AIR, type Air } from './shading'

const RADIUS = 20_000

export function newSky(mood: Mood, air: Air, detail: { value: DataArrayTexture | null }, time: { value: number }): Mesh<IcosahedronGeometry, ShaderMaterial> {
  const material = new ShaderMaterial({
    side: BackSide,
    depthWrite: false,
    uniforms: { ...air, uDetail: detail, uTime: time, uClouds: { value: mood.clouds } },
    vertexShader: /* glsl */ `
      out vec3 vWay;
      void main() {
        vWay = position;
        gl_Position = projectionMatrix * viewMatrix * vec4(position + cameraPosition, 1.0);
        gl_Position.z = gl_Position.w * 0.99999;
      }`,
    fragmentShader: /* glsl */ `
      precision highp sampler2DArray;
      uniform sampler2DArray uDetail;
      uniform float uTime;
      uniform float uClouds;
      in vec3 vWay;
      ${AIR}
      float puffy(vec2 at) {
        return texture(uDetail, vec3(at * 0.09, 0.0)).a * 0.46 + texture(uDetail, vec3(at.yx * 0.27 + 0.3, 1.0)).a * 0.3;
      }
      void main() {
        vec3 way = normalize(vWay);
        vec3 light = skyAt(way);
        float near = max(dot(way, uSunWay), 0.0);
        light += uSunlight * (smoothstep(0.99965, 0.9998, near) * 9.0 + pow(near, 900.0) * 0.7);
        vec3 grid = way * 170.0;
        float luck = fract(sin(dot(floor(grid), vec3(12.9898, 78.233, 37.719))) * 43758.5453);
        float star = step(0.994, luck) * smoothstep(0.32, 0.0, length(fract(grid) - 0.5)) * (0.25 + 0.75 * fract(luck * 977.0));
        light += star * smoothstep(0.02, 0.3, way.z) * (1.0 - smoothstep(0.05, 0.2, uZenith.g));
        if (way.z > 0.01) {
          vec2 at = way.xy / (way.z + 0.16) * 1.9 + uTime * vec2(0.004, 0.0025);
          float mass = puffy(at);
          float fine = texture(uDetail, vec3(at * 0.8, 2.0)).a * 0.16 + texture(uDetail, vec3(at.yx * 2.4, 3.0)).a * 0.08;
          float thick = 0.5 + (mass + fine - 0.5) * 2.6;
          float edge = 0.78 - uClouds * 0.72;
          float cover = smoothstep(edge, edge + 0.34, thick);
          float bright = clamp(0.66 + (mass - puffy(at + uSunWay.xy * 0.12)) * 6.2 - (thick - edge) * 0.35, 0.0, 1.0);
          vec3 body = mix(uHorizon * 0.72, vec3(1.0) * dot(uSunlight, vec3(0.36)) + uSunlight * 0.1, bright);
          body += uSunlight * pow(near, 14.0) * 0.35 * (1.0 - cover * 0.6);
          light = mix(light, body, cover * smoothstep(0.01, 0.2, way.z) * 0.92);
        } else {
          light = mix(light, uHorizon * vec3(0.27, 0.25, 0.22), smoothstep(0.0, 0.3, -way.z));
        }
        float turn = atan(way.y, way.x) / 6.2832;
        float far = 0.012 + textureLod(uDetail, vec3(turn * 3.0, 0.31, 0.0), 0.0).a * 0.075 + textureLod(uDetail, vec3(turn * 11.0, 0.67, 1.0), 0.0).a * 0.018;
        float close = -0.012 + textureLod(uDetail, vec3(turn * 5.0 + 0.4, 0.83, 2.0), 0.0).a * 0.07 + textureLod(uDetail, vec3(turn * 23.0, 0.12, 3.0), 0.0).a * 0.014;
        vec3 mist = skyAt(normalize(vec3(way.xy, 0.03)));
        float glare = 1.0 + pow(near, 5.0) * 0.5;
        float above = smoothstep(-0.035, -0.004, way.z);
        light = mix(light, mix(mist, uZenith * 0.75 + uHorizon * 0.12, 0.3) * glare, smoothstep(0.004, -0.004, way.z - far) * above);
        light = mix(light, mix(mist, uZenith * 0.5 + uHorizon * vec3(0.1, 0.13, 0.09), 0.5) * glare, smoothstep(0.004, -0.004, way.z - close) * above);
        gl_FragColor = vec4(light, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  })
  const sky = new Mesh(new IcosahedronGeometry(RADIUS, 3), material)
  sky.frustumCulled = false
  sky.renderOrder = 3
  return sky
}
