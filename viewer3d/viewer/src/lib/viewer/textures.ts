import * as THREE from 'three'
import { EXRLoader } from 'three/addons/loaders/EXRLoader.js'
import { addressOf } from '../asset-layout'
import { COMPOSITE_SIZE } from '../limits'
import { fallbackTexture, shrink, type Wrap } from '../materials/composite'

type Picture = ImageBitmap | HTMLImageElement

export interface Strip { width: number; height: number; data: ImageBitmap | Float32Array<ArrayBuffer> }

export interface Pictures {
  load: (url: string, largest: number) => Promise<Strip[]>
  turn: (strip: Strip) => Promise<void>
}

const BITMAP_OPTIONS: ImageBitmapOptions = { imageOrientation: 'none', premultiplyAlpha: 'none', colorSpaceConversion: 'none' }

const PROBE_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP438DAAAAFgQGAX/d3agAAAABJRU5ErkJggg=='

let bitmapCheck: Promise<boolean> | null = null

function bitmapsKeepAlpha(): Promise<boolean> {
  bitmapCheck ??= (async () => {
    let gl: WebGL2RenderingContext | null = null
    try {
      const bytes = Uint8Array.from(atob(PROBE_PNG), (c) => c.charCodeAt(0))
      const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }), BITMAP_OPTIONS)
      gl = document.createElement('canvas').getContext('webgl2')
      if (!gl) return true
      gl.bindTexture(gl.TEXTURE_2D, gl.createTexture())
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
      gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bitmap)
      bitmap.close()
      const fb = gl.createFramebuffer()
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb)
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, gl.getParameter(gl.TEXTURE_BINDING_2D), 0)
      const px = new Uint8Array(4)
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px)
      return px[0]! > 200 && px[1]! > 100
    } catch {
      return true
    } finally {
      gl?.getExtension('WEBGL_lose_context')?.loseContext()
    }
  })()
  return bitmapCheck
}

export class TextureSource {
  private readonly bitmaps = typeof createImageBitmap === 'function'
    ? new THREE.ImageBitmapLoader().setCrossOrigin('anonymous').setOptions(BITMAP_OPTIONS)
    : null
  private readonly images = new THREE.ImageLoader().setCrossOrigin('anonymous')
  private readonly decoding = new Map<string, { picture: Promise<Picture>; users: number }>()

  constructor(private readonly renderer: THREE.WebGLRenderer, private readonly disposables: (() => void)[], private readonly stale: () => boolean, private readonly largest = COMPOSITE_SIZE, private readonly pictures: Pictures | null = null) {}

  async load(path: string, srgb: boolean, [wrapS, wrapT]: Wrap = [THREE.RepeatWrapping, THREE.RepeatWrapping]): Promise<THREE.Texture> {
    const { pictures } = this
    const textureOf = (picture?: Picture) => {
      const t = new THREE.Texture(picture, undefined, wrapS, wrapT)
      t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace
      t.anisotropy = this.renderer.capabilities.getMaxAnisotropy()
      return t
    }
    const show = (picture: Picture) => this.upload(textureOf(picture))
    if (pictures) return this.fill(await pictures.load(addressOf(path.replace(/\.png$/, '.webp')), this.largest), pictures, textureOf())
    return this.withPicture(path.replace(/\.png$/, '.webp'), show)
      .catch((error) => { if (!path.endsWith('.png')) throw error; return this.withPicture(path, show) })
      .catch(() => { throw new Error('Missing ' + path) })
  }

  private async withPicture(url: string, show: (picture: Picture) => THREE.Texture): Promise<THREE.Texture> {
    if (this.stale()) return fallbackTexture('')
    const entry = this.decoding.get(url) ?? { picture: this.decode(url), users: 0 }
    this.decoding.set(url, entry)
    entry.users++
    try {
      const picture = await entry.picture
      return this.stale() ? fallbackTexture('') : show(picture)
    } finally {
      if (!--entry.users) {
        this.decoding.delete(url)
        entry.picture.then((picture) => { if ('close' in picture) picture.close() }, () => {})
      }
    }
  }

  private async fill(strips: Strip[], { turn }: Pictures, t: THREE.Texture): Promise<THREE.Texture> {
    t.image = { width: strips[0]!.width, height: strips.reduce((sum, { height }) => sum + height, 0) }
    t.flipY = t.source.dataReady = false
    t.needsUpdate = true
    this.disposables.push(() => t.dispose())
    const hasSteps = t.generateMipmaps
    let top = 0
    for (const strip of strips) {
      const { width, height, data } = strip
      await turn(strip)
      if (!this.stale()) {
        if (!top) this.renderer.initTexture(t)
        t.generateMipmaps = hasSteps && strip === strips.at(-1)
        this.renderer.copyTextureToTexture(data instanceof Float32Array ? new THREE.DataTexture(data, width, height) : new THREE.Texture(data), t, null, new THREE.Vector2(0, top))
      }
      top += height
      if ('close' in data) data.close()
    }
    return t
  }

  private async decode(url: string): Promise<Picture> {
    return this.bitmaps && (await bitmapsKeepAlpha()) ? this.bitmaps.loadAsync(url) : this.images.loadAsync(url)
  }

  private upload(t: THREE.Texture): THREE.Texture {
    const { width, height } = t.image as Picture
    t.flipY = false
    t.needsUpdate = true
    const tooLarge = Math.max(width, height) > this.largest
    const kept = tooLarge ? shrink(this.renderer, t, this.largest) : t
    if (!tooLarge) this.renderer.initTexture(t)
    t.image = { width, height }
    this.disposables.push(() => kept.dispose())
    return kept
  }

  async exr(path: string): Promise<THREE.Texture> {
    if (this.stale()) return fallbackTexture('')
    if (this.pictures) {
      const t = new THREE.DataTexture(null, 1, 1, THREE.RGBAFormat, THREE.FloatType)
      t.minFilter = t.magFilter = THREE.LinearFilter
      return this.fill(await this.pictures.load(addressOf(path), this.largest), this.pictures, t)
    }
    const t = await new EXRLoader().setDataType(THREE.FloatType).loadAsync(path).catch(() => { throw new Error('Missing ' + path) })
    const { data, height } = t.image as unknown as { data: Float32Array; height: number }
    const row = data.length / height
    const tmp = new Float32Array(row)
    for (let y = 0; y < height >> 1; y++) {
      const a = y * row, b = (height - 1 - y) * row
      tmp.set(data.subarray(a, a + row))
      data.copyWithin(a, b, b + row)
      data.set(tmp, b)
    }
    t.colorSpace = THREE.NoColorSpace
    return this.upload(t)
  }
}
