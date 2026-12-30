import { type Camera, Frustum, type Light, Matrix4, PerspectiveCamera, Vector3 } from 'three'
import { SunLightShadow } from 'three/addons/lights/SunLightShadow.js'

const PARTS = [0, 1] as const
const WIDER = 1.08
const NOWHERE = new Frustum()
NOWHERE.planes[0]!.constant = -Infinity
const widening = new Matrix4().makeScale(1 / WIDER, 1 / WIDER, 1)

export class Shade extends SunLightShadow {
  private readonly drawn = PARTS.map(() => ({ matrix: new Matrix4(), middle: new Vector3(), reach: 0 }))
  private readonly wide = new PerspectiveCamera()
  private readonly way = new Vector3()
  private readonly gap = new Vector3()
  private isNew: boolean[] = [true, true]
  private isOld = true
  private turn = 0

  renew() {
    this.isOld = true
  }

  override getFrustum(part = 0) {
    return this.isNew[part] ? super.getFrustum(part) : NOWHERE
  }

  private covers(part: 0 | 1) {
    const { middle, reach } = this.drawn[part]!
    const { position, right } = this.getCamera(part)
    return this.gap.copy(position).sub(middle).projectOnPlane(this.way).length() + right <= reach
  }

  override updateMatrices(light: Light, camera?: Camera) {
    super.updateMatrices(light, camera)
    if (!(camera instanceof PerspectiveCamera)) return
    this.way.setFromMatrixPosition(light.matrixWorld).normalize()
    this.turn = 1 - this.turn
    this.isNew = PARTS.map((part) => this.isOld || part === this.turn || !this.covers(part))
    this.isOld = false
    this.wide.copy(camera)
    this.wide.projectionMatrix.premultiply(widening)
    this.wide.projectionMatrixInverse.copy(this.wide.projectionMatrix).invert()
    super.updateMatrices(light, this.wide)
    for (const part of PARTS) {
      const drawn = this.drawn[part]!
      if (this.isNew[part]) {
        const { position, right } = this.getCamera(part)
        drawn.matrix.copy(this.getMatrix(part))
        drawn.middle.copy(position)
        drawn.reach = right
      } else this.getMatrix(part).copy(drawn.matrix)
    }
    const { map, mapSize } = this
    if (!map) return
    map.scissorTest = this.isNew.includes(false)
    map.scissor.set(this.turn * mapSize.x, 0, mapSize.x, mapSize.y)
  }
}
