import { AdditiveBlending, BufferAttribute, DoubleSide, DynamicDrawUsage, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, ShaderMaterial, type Vector3 } from 'three'
import type { Rgb } from './puffs'

const MOST = 160

export class Beams {
  readonly mesh: Mesh<InstancedBufferGeometry, ShaderMaterial>
  private readonly from = new Float32Array(MOST * 4)
  private readonly to = new Float32Array(MOST * 4)
  private readonly tone = new Float32Array(MOST * 4)
  private count = 0

  constructor() {
    const geometry = new InstancedBufferGeometry()
    geometry.setAttribute('position', new BufferAttribute(new Float32Array([0, -1, 0, 1, -1, 0, 1, 1, 0, 0, 1, 0]), 3))
    geometry.setIndex([0, 1, 2, 0, 2, 3])
    geometry.setAttribute('from', new InstancedBufferAttribute(this.from, 4).setUsage(DynamicDrawUsage))
    geometry.setAttribute('to', new InstancedBufferAttribute(this.to, 4).setUsage(DynamicDrawUsage))
    geometry.setAttribute('tone', new InstancedBufferAttribute(this.tone, 4).setUsage(DynamicDrawUsage))
    geometry.instanceCount = 0
    this.mesh = new Mesh(geometry, new ShaderMaterial({
      transparent: true, depthWrite: false, side: DoubleSide, blending: AdditiveBlending,
      vertexShader: /* glsl */ `
        in vec4 from;
        in vec4 to;
        in vec4 tone;
        out vec2 vAt;
        out vec4 vTone;
        void main() {
          vec3 spot = mix(from.xyz, to.xyz, position.x);
          vec3 side = normalize(cross(to.xyz - from.xyz, spot - cameraPosition));
          float far = length(spot - cameraPosition);
          vAt = vec2(position.x, position.y);
          vTone = tone;
          gl_Position = projectionMatrix * viewMatrix * vec4(spot + side * position.y * max(from.w, far * to.w), 1.0);
        }`,
      fragmentShader: /* glsl */ `
        in vec2 vAt;
        in vec4 vTone;
        void main() {
          float across = 1.0 - abs(vAt.y);
          gl_FragColor = vec4(vTone.rgb, vTone.a * across * across * smoothstep(0.0, 0.5, vAt.x) * (1.0 - smoothstep(0.96, 1.0, vAt.x)));
        }`,
    }))
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 6
  }

  begin() {
    this.count = 0
  }

  add(from: Vector3, to: Vector3, width: number, least: number, [red, green, blue]: Rgb, alpha: number) {
    if (this.count >= MOST || alpha <= 0) return
    const at = this.count++ * 4
    this.from.set([from.x, from.y, from.z, width], at)
    this.to.set([to.x, to.y, to.z, least], at)
    this.tone.set([red, green, blue, alpha], at)
  }

  end() {
    this.mesh.geometry.instanceCount = this.count
    this.mesh.visible = this.count > 0
    for (const name of ['from', 'to', 'tone']) (this.mesh.geometry.getAttribute(name) as InstancedBufferAttribute).needsUpdate = true
  }

  dispose() {
    this.mesh.geometry.dispose()
    this.mesh.material.dispose()
  }
}
