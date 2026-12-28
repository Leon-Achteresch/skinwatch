import * as THREE from 'three'

type Triple = [number, number, number]

const ROOM: Triple = [24, 14, 24]
const WALL = 0.22
const PANELS: { size: [number, number]; at: Triple; glow: number }[] = [
  { size: [12, 8], at: [0, 6.8, 0], glow: 4 },
  { size: [4, 6], at: [11.8, 3.5, 5], glow: 6 },
  { size: [2, 9], at: [11.8, 0, -8], glow: 4 },
  { size: [4, 6], at: [-11.8, 3.5, -5], glow: 6 },
  { size: [2, 9], at: [-11.8, 0, 8], glow: 4 },
]

const glowing = (glow: number, side: THREE.Side = THREE.DoubleSide) => new THREE.MeshBasicMaterial({ color: new THREE.Color().setScalar(glow), side })

export function studioLight(renderer: THREE.WebGLRenderer): THREE.Texture {
  const scene = new THREE.Scene()
  scene.add(new THREE.Mesh(new THREE.BoxGeometry(...ROOM), glowing(WALL, THREE.BackSide)))
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(ROOM[0], ROOM[2]), glowing(0.05))
  floor.position.y = -ROOM[1] / 2 + 0.1
  floor.rotation.x = Math.PI / 2
  scene.add(floor)
  for (const { size, at, glow } of PANELS) {
    const panel = new THREE.Mesh(new THREE.PlaneGeometry(...size), glowing(glow))
    panel.position.set(...at)
    panel.lookAt(0, 0, 0)
    scene.add(panel)
  }
  const generator = new THREE.PMREMGenerator(renderer)
  const { texture } = generator.fromScene(scene, 0.02)
  generator.dispose()
  scene.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) return
    node.geometry.dispose()
    node.material.dispose()
  })
  return texture
}
