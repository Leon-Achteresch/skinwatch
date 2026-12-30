import { Bone, CanvasTexture, CircleGeometry, GreaterDepth, Group, type Material, Matrix4, Mesh, MeshBasicMaterial, RingGeometry, type Scene, Skeleton, SkinnedMesh, Sprite, SpriteMaterial, SRGBColorSpace, Vector3 } from 'three'
import { type Air, type Around, newAround, thingMaterial } from '../world/shading'
import { bodyOf, BONES, type BoneName, FORE, type Outfit, REST } from './body'
import { modelOf } from './guns'
import { dress, type Posture } from './posture'
import { joined } from './sculpt'

export const SIDE_COLORS = { t: '#f5a524', ct: '#60a5fa' } as const
export const ME = '#b8f03c'
const ORDER = { ghost: 1, body: 2 } as const
const LABEL = 30
const RING = 11
const wrist = new Vector3()

const whole = new Map<string, ReturnType<typeof joined>>()

function gunOf(name: string) {
  let geometry = whole.get(name)
  if (!geometry) {
    const { body, mag, slide } = modelOf(name)
    geometry = joined([body, mag, slide].filter((part) => part !== null))
    whole.set(name, geometry)
  }
  return geometry
}

function nameSprite(name: string, color: string): Sprite {
  const canvas = document.createElement('canvas')
  canvas.width = 512
  canvas.height = 96
  const paint = canvas.getContext('2d')!
  paint.font = '600 52px "Inter Variable", system-ui, sans-serif'
  paint.textAlign = 'center'
  paint.textBaseline = 'middle'
  paint.lineWidth = 12
  paint.lineJoin = 'round'
  paint.strokeStyle = 'rgba(16,16,18,0.85)'
  paint.strokeText(name, 256, 48, 490)
  paint.fillStyle = color
  paint.fillText(name, 256, 48, 490)
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  const sprite = new Sprite(new SpriteMaterial({ map: texture, transparent: true, depthTest: false, sizeAttenuation: false, toneMapped: false }))
  sprite.renderOrder = 10
  return sprite
}

export interface Showing {
  isAlive: boolean
  hasLabel: boolean
  hasRing: boolean
  isFocused: boolean
  isGhost: boolean
  unit: number
  away: number
  yaw: number
}

export class Figure {
  readonly root = new Group()
  readonly around: Around = newAround()
  readonly label: Sprite
  readonly gun: Mesh
  private readonly body: SkinnedMesh
  private readonly ghost: SkinnedMesh
  private readonly ring = new Group()
  private readonly signs = new Group()
  private readonly paints: MeshBasicMaterial[]
  private readonly bones: Record<BoneName, Bone>
  private readonly tint: MeshBasicMaterial
  readonly material: Material

  constructor(scene: Scene, front: Scene, air: Air, name: string, private readonly isMe: boolean) {
    const bones = BONES.map(() => new Bone())
    for (const bone of bones) bone.matrixAutoUpdate = bone.matrixWorldAutoUpdate = false
    this.bones = Object.fromEntries(BONES.map((bone, index) => [bone, bones[index]!])) as Record<BoneName, Bone>
    const skeleton = new Skeleton(bones, BONES.map((bone) => REST[bone].clone().invert()))
    this.material = thingMaterial({}, air, this.around)
    this.tint = new MeshBasicMaterial({ depthFunc: GreaterDepth, depthWrite: false, toneMapped: false })
    const skinned = (material: Material) => {
      const mesh = new SkinnedMesh(bodyOf({ side: 't', isMe, helmet: true }), material)
      mesh.bindMode = 'detached'
      mesh.bind(skeleton, new Matrix4())
      mesh.frustumCulled = false
      mesh.matrixAutoUpdate = false
      return mesh
    }
    this.body = skinned(this.material)
    this.body.castShadow = this.body.receiveShadow = true
    this.ghost = skinned(this.tint)
    this.ghost.renderOrder = ORDER.ghost
    this.ghost.visible = false
    this.gun = new Mesh(undefined, this.material)
    this.gun.castShadow = this.gun.receiveShadow = true
    this.gun.matrixAutoUpdate = false
    this.gun.frustumCulled = false
    this.body.renderOrder = this.gun.renderOrder = ORDER.body
    this.label = nameSprite(name, isMe ? ME : '#f5f5f5')
    const flat = { transparent: true, depthTest: false, depthWrite: false, toneMapped: false }
    this.paints = [new MeshBasicMaterial({ ...flat, opacity: 0.95 }), new MeshBasicMaterial({ ...flat, opacity: 0.22 })]
    const [line, sight] = [new Mesh(new RingGeometry(17, 21, 40), this.paints[0]), new Mesh(new CircleGeometry(92, 24, -0.42, 0.84), this.paints[1])]
    line.renderOrder = 4
    sight.renderOrder = 3
    this.ring.add(line, sight)
    this.root.add(this.body, this.ghost, this.gun)
    this.signs.add(this.label, this.ring)
    scene.add(this.root)
    front.add(this.signs)
  }

  show(posture: Posture, outfit: Omit<Outfit, 'isMe'>, weapon: string, { isAlive, hasLabel, hasRing, isFocused, isGhost, unit, away, yaw }: Showing) {
    this.root.visible = this.signs.visible = true
    const geometry = bodyOf({ ...outfit, isMe: this.isMe })
    this.body.geometry = this.ghost.geometry = geometry
    dress(this.bones, posture)
    for (const side of ['R', 'L'] as const) this.bones[`hand${side}`].matrixWorld.setPosition(wrist.set(FORE, 0, 0).applyMatrix4(this.bones[`fore${side}`].matrixWorld))
    this.gun.geometry = gunOf(weapon)
    this.gun.matrix.copy(posture.gun)
    this.gun.matrixWorldNeedsUpdate = true
    const color = this.isMe ? ME : SIDE_COLORS[outfit.side]
    this.tint.color.set(color)
    this.ghost.visible = isGhost && isAlive
    this.label.visible = hasLabel && isAlive
    this.label.position.copy(posture.at.head).z += 15
    this.label.scale.set((LABEL * unit * 512) / 96, LABEL * unit, 1)
    this.label.center.y = 0.1
    this.ring.visible = hasRing && isAlive
    for (const paint of this.paints) paint.color.set(color)
    this.ring.position.copy(posture.at.pelvis).z = Math.min(posture.at.ankleL.z, posture.at.ankleR.z) - 2
    this.ring.rotation.z = yaw
    this.ring.scale.setScalar(Math.max(1, (unit * away * RING) / 21) * (isFocused ? 1.35 : 1))
  }

  hide() {
    this.root.visible = this.signs.visible = false
  }

  dispose() {
    this.label.material.map?.dispose()
    this.label.material.dispose()
    for (const paint of this.paints) paint.dispose()
    this.material.dispose()
    this.tint.dispose()
    this.body.skeleton.dispose()
  }
}
