import { FloatType } from 'three'
import { EXRLoader } from 'three/addons/loaders/EXRLoader.js'
import type { Strip } from 'viewer/lib/viewer/textures'
import { floatsOf, rowsOf } from './strips'

const AS_STORED: ImageBitmapOptions = { imageOrientation: 'none', premultiplyAlpha: 'none', colorSpaceConversion: 'none' }

async function pictureOf(file: Blob, largest: number) {
  const picture = await createImageBitmap(file, AS_STORED)
  const share = largest / Math.max(picture.width, picture.height)
  if (share >= 1) return picture
  const smaller = await createImageBitmap(picture, { ...AS_STORED, resizeWidth: Math.round(picture.width * share), resizeHeight: Math.round(picture.height * share), resizeQuality: 'medium' })
  picture.close()
  return smaller
}

async function cut(picture: ImageBitmap): Promise<Strip[]> {
  const { width, height } = picture
  const rows = rowsOf(width)
  if (height <= rows) return [{ width, height, data: picture }]
  const strips = await Promise.all(Array.from({ length: Math.ceil(height / rows) }, async (_, strip) => {
    const tall = Math.min(rows, height - strip * rows)
    return { width, height: tall, data: await createImageBitmap(picture, 0, strip * rows, width, tall, AS_STORED) }
  }))
  picture.close()
  return strips
}

async function stripsOf(file: Blob, url: string, largest: number): Promise<Strip[]> {
  if (!/\.exr(\?|$)/.test(url)) return cut(await pictureOf(file, largest))
  const { data, width, height } = new EXRLoader().setDataType(FloatType).parse(await file.arrayBuffer())
  return floatsOf(data as Float32Array, width!, height!, largest)
}

self.onmessage = async ({ data: { id, file, url, largest } }: MessageEvent<{ id: number; file: Blob; url: string; largest: number }>) => {
  try {
    const strips = await stripsOf(file, url, largest)
    self.postMessage({ id, strips }, { transfer: strips.map(({ data }) => (data instanceof ImageBitmap ? data : data.buffer)) })
  } catch (error) {
    self.postMessage({ id, error: String(error) })
  }
}
