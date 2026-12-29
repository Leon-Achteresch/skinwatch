import { CustomBlending, Mesh, OneFactor, OneMinusSrcAlphaFactor, OrthographicCamera, PlaneGeometry, Scene, ShaderMaterial, Vector2, Vector4, type WebGLRenderer } from 'three'

export class Screen {
  private readonly scene = new Scene()
  private readonly camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1)
  private readonly material: ShaderMaterial
  readonly look = {
    uSize: { value: new Vector2(1, 1) },
    uFlash: { value: 0 },
    uScope: { value: 0 },
    uSight: { value: 0 },
    uGap: { value: 5 },
    uHurt: { value: new Vector4(0, 0, 0, 0) },
    uGrey: { value: 0 },
    uEdge: { value: 0 },
    uDead: { value: 0 },
  }

  constructor() {
    this.material = new ShaderMaterial({
      transparent: true, depthTest: false, depthWrite: false, toneMapped: false,
      blending: CustomBlending, blendSrc: OneFactor, blendDst: OneMinusSrcAlphaFactor,
      uniforms: this.look,
      vertexShader: 'out vec2 vAt; void main() { vAt = position.xy; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: /* glsl */ `
        uniform vec2 uSize;
        uniform float uFlash;
        uniform float uScope;
        uniform float uSight;
        uniform float uGap;
        uniform vec4 uHurt;
        uniform float uGrey;
        uniform float uEdge;
        uniform float uDead;
        in vec2 vAt;
        vec4 over(vec4 under, vec3 color, float alpha) {
          return vec4(color * alpha + under.rgb * (1.0 - alpha), alpha + under.a * (1.0 - alpha));
        }
        float bar(vec2 at, vec2 middle, vec2 half_) {
          vec2 away = abs(at - middle) - half_;
          return 1.0 - smoothstep(-0.5, 0.5, max(away.x, away.y));
        }
        void main() {
          vec2 at = vAt * uSize * 0.5;
          float unit = uSize.y / 900.0;
          vec4 color = vec4(0.0);
          color = over(color, vec3(0.62, 0.64, 0.66), uGrey);
          float far = length(vAt * vec2(0.86, 1.0));
          color = over(color, vec3(0.0), uEdge * smoothstep(0.55, 1.5, far) * 0.55);
          if (uScope > 0.5) {
            float round = length(at) / (uSize.y * 0.5);
            float hole = uScope > 1.5 ? 0.62 : 0.93;
            float ring = smoothstep(hole - 0.004, hole + 0.004, round);
            float shade = smoothstep(hole - 0.22, hole, round) * 0.55;
            float line = 0.0;
            if (uScope < 1.5) {
              line = max(bar(at, vec2(0.0), vec2(uSize.y, 0.6 * unit)), bar(at, vec2(0.0), vec2(0.6 * unit, uSize.y)));
              line = max(line, bar(abs(at), vec2(uSize.y * 0.36, 0.0), vec2(uSize.y * 0.13, 2.4 * unit)));
              line = max(line, bar(at, vec2(0.0, -uSize.y * 0.36), vec2(2.4 * unit, uSize.y * 0.13)));
            }
            color = over(color, vec3(0.0), max(shade, line * 0.92));
            color = over(color, vec3(0.012, 0.013, 0.016), ring * (uScope > 1.5 ? 0.94 : 1.0));
            color = over(color, vec3(0.72, 0.94, 0.24), (1.0 - smoothstep(1.4 * unit, 2.4 * unit, length(at))) * 0.95);
            if (uScope > 1.5) color = over(color, vec3(0.72, 0.94, 0.24), (smoothstep(25.0 * unit, 26.0 * unit, length(at)) - smoothstep(27.0 * unit, 28.0 * unit, length(at))) * 0.75);
          }
          if (uSight > 0.0) {
            float thick = max(1.0, 1.15 * unit);
            float reach = 5.5 * unit;
            float gap = uGap * unit + reach;
            float cross_ = max(bar(abs(at), vec2(gap, 0.0), vec2(reach, thick)), bar(abs(at), vec2(0.0, gap), vec2(thick, reach)));
            float rim = max(bar(abs(at), vec2(gap, 0.0), vec2(reach + 1.0, thick + 1.0)), bar(abs(at), vec2(0.0, gap), vec2(thick + 1.0, reach + 1.0)));
            color = over(color, vec3(0.02), rim * 0.62 * uSight);
            color = over(color, vec3(0.72, 0.94, 0.24), cross_ * uSight);
          }
          vec4 hurt = uHurt;
          float side = max(max(hurt.x * smoothstep(0.35, 1.05, vAt.y), hurt.y * smoothstep(0.35, 1.05, vAt.x)), max(hurt.z * smoothstep(0.35, 1.05, -vAt.y), hurt.w * smoothstep(0.35, 1.05, -vAt.x)));
          color = over(color, vec3(0.72, 0.06, 0.04), clamp(side, 0.0, 0.8));
          color = over(color, vec3(0.1, 0.11, 0.13), uDead * (0.28 + 0.4 * smoothstep(0.5, 1.4, far)));
          color = over(color, vec3(1.0), uFlash);
          gl_FragColor = color;
        }`,
    })
    const quad = new Mesh(new PlaneGeometry(2, 2), this.material)
    quad.frustumCulled = false
    this.scene.add(quad)
  }

  render(renderer: WebGLRenderer) {
    renderer.getDrawingBufferSize(this.look.uSize.value)
    renderer.render(this.scene, this.camera)
  }

  dispose() {
    this.material.dispose()
  }
}
