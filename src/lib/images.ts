export type ImageSize = 'small' | 'large' | 'full'

const SUFFIX = { small: '/128fx128f', large: '/360fx360f' }

export const isPadded = (source: string) => /\/\d+fx\d+f$/.test(source)

export function imageSources(src: string, size: ImageSize): string[] {
  const original = src.replace(/(\.steamstatic\.com\/economy\/image\/[^/]+)\/\d+fx\d+f$/, '$1')
  if (size === 'full' || !/\.steamstatic\.com\/economy\/image\/[^/]+$/.test(original)) return [original]
  return [original + SUFFIX[size], original]
}
