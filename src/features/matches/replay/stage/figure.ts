import { Bone, CanvasTexture, CircleGeometry, GreaterDepth, Group, type Material, Matrix4, Mesh, MeshBasicMaterial, RingGeometry, type Scene, Skeleton, SkinnedMesh, Sprite, SpriteMaterial, SRGBColorSpace, Vector3 } from 'three'
import { Actor } from '../original/actor'
import type { Outside } from '../original/cast'
import { type Air, type Around, inWorld, newAround, newDyes, thingMaterial } from '../world/shading'
import { bodyOf, BONES, type BoneName, dye, FORE, type Outfit, REST } from './body'
import { factsOf, type GunLook, modelOf } from './guns'
import { dress, type Posture } from './posture'
import { joined } from './sculpt'
import { type Steel, steelMaterial } from './steel'

export const SIDE_COLORS = { t: '#f5a524', ct: '#60a5fa' } as const
export const ME = '#b8f03c'
const FOE = '#ff5a4d'
const ORDER = { ghost: 1, body: 2 } as const
const LABEL = 30
export const OVERHEAD = 15
const RING = 11
const AIM = { least: 46, most: 420, body: 1.5 }
const LIFT = [1.2, 0.07] as const
const wrist = new Vector3()

const whole = new Map<string, ReturnType<typeof joined>>()

function gunOf(name: string) {
  let geometry = whole.get(name)
  if (!geometry) {
    const { body, mag, slide } = modelOf(name)
    geometry = joined([body, mag, slide].filter((part) => part !== null))
    geometry.computeBoundingBox()
    whole.set(name, geometry)
  }
  return geometry
}

function nameSprite(name: string, color: string): { label: Sprite; half: number } {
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
  return { label: sprite, half: (Math.min(490, paint.measureText(name).width) / 96) * (LABEL / 2) }
}

export interface Holding {
  name: string
  look: GunLook | null
  gloves: GunLook | null
}

export interface Showing {
  isAlive: boolean
  isUnseen: boolean
  hasLabel: boolean
  hasRing: boolean
  isFocused: boolean
  isFoe: boolean
  isGhost: boolean
  unit: number
  away: number
  yaw: number
}

let ring: CanvasTexture | null = null

function aimSprite(): Sprite {
  if (!ring) {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 256
    const paint = canvas.getContext('2d')!
    paint.translate(128, 128)
    for (const [color, width] of [['rgba(16,16,18,0.55)', 20], ['#fff', 10]] as const) {
      paint.strokeStyle = color
      paint.lineWidth = width
      paint.lineCap = 'round'
      for (let quarter = 0; quarter < 4; quarter++) {
        paint.beginPath()
        paint.arc(0, 0, 112, (quarter * Math.PI) / 2 + 0.3, ((quarter + 1) * Math.PI) / 2 - 0.3)
        paint.stroke()
      }
    }
    ring = new CanvasTexture(canvas)
    ring.colorSpace = SRGBColorSpace
  }
  const sprite = new Sprite(new SpriteMaterial({ map: ring, color: FOE, transparent: true, depthTest: false, sizeAttenuation: false, toneMapped: false }))
  sprite.material.color.multiplyScalar(1.7)
  sprite.renderOrder = 9
  return sprite
}

export class Figure {
  readonly root = new Group()
  readonly near: Around = newAround()
  private readonly around: Around = newAround()
  readonly label: Sprite
  readonly half: number
  clear = 0
  isFoe = false
  rise = 0
  private readonly aim = aimSprite()
  private readonly gun: Mesh
  private readonly second: Mesh
  private readonly steel: Steel
  private readonly dyes = newDyes()
  private readonly body: SkinnedMesh
  private readonly ghost: SkinnedMesh
  private readonly ring = new Group()
  private readonly signs = new Group()
  private readonly paints: MeshBasicMaterial[]
  private readonly bones: Record<BoneName, Bone>
  private readonly tint: MeshBasicMaterial
  private readonly material: Material
  private readonly actor: Actor

  constructor(scene: Scene, front: Scene, air: Air, name: string, private readonly isMe: boolean) {
    const bones = BONES.map(() => new Bone())
    for (const bone of bones) bone.matrixAutoUpdate = bone.matrixWorldAutoUpdate = false
    this.bones = Object.fromEntries(BONES.map((bone, index) => [bone, bones[index]!])) as Record<BoneName, Bone>
    const skeleton = new Skeleton(bones, BONES.map((bone) => REST[bone].clone().invert()))
    this.material = thingMaterial({}, air, this.around, this.dyes)
    this.steel = steelMaterial(air, this.around, false)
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
    const held = () => {
      const mesh = new Mesh(undefined, this.steel.material)
      mesh.castShadow = mesh.receiveShadow = true
      mesh.matrixAutoUpdate = mesh.frustumCulled = false
      mesh.renderOrder = ORDER.body
      return mesh
    }
    this.gun = held()
    this.second = held()
    this.body.renderOrder = ORDER.body
    const { label, half } = nameSprite(name, isMe ? ME : '#f5f5f5')
    this.label = label
    this.half = half
    const flat = { transparent: true, depthTest: false, depthWrite: false, toneMapped: false }
    this.paints = [new MeshBasicMaterial({ ...flat, opacity: 0.95 }), new MeshBasicMaterial({ ...flat, opacity: 0.22 })]
    const [line, sight] = [new Mesh(new RingGeometry(17, 21, 40), this.paints[0]), new Mesh(new CircleGeometry(92, 24, -0.42, 0.84), this.paints[1])]
    line.renderOrder = 4
    sight.renderOrder = 3
    this.ring.add(line, sight)
    this.actor = new Actor((material) => inWorld(material, air, this.around, false), this.tint, ORDER)
    this.root.add(this.body, this.ghost, this.gun, this.second, this.actor.root)
    this.signs.add(this.label, this.ring, this.aim)
    scene.add(this.root)
    front.add(this.signs)
  }

  show(posture: Posture, outfit: Omit<Outfit, 'isMe'>, { name, look, gloves }: Holding, { isAlive, isUnseen, hasLabel, hasRing, isFocused, isFoe, isGhost, unit, away, yaw }: Showing, outside: Outside | null = null) {
    this.root.visible = this.signs.visible = true
    const geometry = bodyOf({ ...outfit, isMe: this.isMe })
    this.body.geometry = this.ghost.geometry = geometry
    dress(this.bones, posture)
    for (const side of ['R', 'L'] as const) this.bones[`hand${side}`].matrixWorld.setPosition(wrist.set(FORE, 0, 0).applyMatrix4(this.bones[`fore${side}`].matrixWorld))
    for (const side of ['uAbove', 'uBelow'] as const) this.around[side].value.copy(this.near[side].value).multiplyScalar(LIFT[0]).addScalar(LIFT[1])
    this.around.uSunny.value = this.near.uSunny.value
    dye(this.dyes, outfit.side, gloves)
    const { hold } = factsOf(name)
    const gun = gunOf(name)
    const { min, max } = gun.boundingBox!
    this.steel.dress(look, min.x, max.x, hold === 'knife')
    this.gun.geometry = this.second.geometry = gun
    this.gun.matrix.copy(posture.gun)
    this.second.visible = hold === 'twin'
    if (this.second.visible) this.second.matrix.copy(posture.gun).setPosition(wrist.set(3, 0.2, 1.05).applyMatrix4(posture.hands[1]))
    this.gun.matrixWorldNeedsUpdate = this.second.matrixWorldNeedsUpdate = true
    this.body.visible = this.gun.visible = !outside
    if (outside) this.second.visible = false
    if (outside) this.actor.show(outside.body, outside.gun, outside.limbs, outside.names, outside.world, outside.at, { isUnseen, isGhost: isGhost && isAlive, isSilenced: outside.isSilenced, isPlain: outside.isPlain })
    else this.actor.hide()
    for (const material of [this.material, this.steel.material]) material.colorWrite = material.depthWrite = !isUnseen
    const color = isFoe ? FOE : this.isMe ? ME : SIDE_COLORS[outfit.side]
    this.isFoe = isFoe
    this.label.material.color.set(isFoe ? '#ffd8d2' : '#fff')
    this.tint.color.set(color)
    this.ghost.visible = isGhost && isAlive && !outside
    this.label.visible = hasLabel && isAlive
    this.label.position.copy(posture.at.head).z += OVERHEAD
    const wide = Math.max(AIM.least, (AIM.body * posture.at.head.distanceTo(posture.at.ankleL)) / (unit * away))
    this.aim.visible = isFoe && wide < AIM.most
    this.rise = this.aim.visible ? wide / 2 : 0
    if (this.aim.visible) this.aim.position.copy(this.label.position.copy(posture.at.pelvis).lerp(posture.at.chest, 0.4))
    this.aim.scale.setScalar(wide * unit)
    this.aim.material.opacity = Math.min(1, (AIM.most - wide) / 80)
    this.label.scale.set((LABEL * unit * 512) / 96, LABEL * unit, 1)
    this.ring.visible = hasRing && isAlive
    for (const paint of this.paints) paint.color.set(color)
    this.ring.position.copy(posture.at.pelvis).z = Math.min(posture.at.ankleL.z, posture.at.ankleR.z) - 2
    this.ring.rotation.z = yaw
    this.ring.scale.setScalar(Math.max(1, (unit * away * RING) / 21) * (isFocused ? 1.35 : 1))
  }

  raise(lift: number) {
    this.label.center.y = 0.1 - lift / LABEL
    this.label.material.opacity = this.clear
  }

  hide() {
    this.root.visible = this.signs.visible = false
  }

  dispose() {
    this.label.material.map?.dispose()
    this.label.material.dispose()
    for (const paint of this.paints) paint.dispose()
    this.material.dispose()
    this.steel.material.dispose()
    this.tint.dispose()
    this.aim.material.dispose()
    this.body.skeleton.dispose()
    this.actor.dispose()
  }
}
