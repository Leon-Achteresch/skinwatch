import type { LoadoutSlot } from '@/bindings/LoadoutSlot'
import { ItemImage } from '@/components/ui/Display'
import { cx } from '@/lib/cx'
import type { ImageSize } from '@/lib/images'
import { silhouetteUrl } from './silhouettes'

export const FADE_OUT = '[mask-image:linear-gradient(#000_72%,transparent)]'
export const UNCROPPED = '[container-type:size] [&>img]:h-auto! [&>img]:w-[min(100cqw,133cqh)]!'

export function Silhouette({ slot, size, className }: { slot: Pick<LoadoutSlot, 'team' | 'group' | 'weapon'>; size?: ImageSize; className?: string }) {
  const url = silhouetteUrl(slot)
  return url ? <ImageSilhouette src={url} size={size} className={className} /> : <Headphones className={className} />
}

export const ImageSilhouette = ({ src, size = 'large', className }: { src: string; size?: ImageSize; className?: string }) => (
  <ItemImage src={src} size={size} className={cx('bg-transparent! [&_img]:brightness-0 [&_img]:invert light:[&_img]:invert-0 [&_svg]:hidden', UNCROPPED, className)} />
)

const Headphones = ({ className }: { className?: string }) => (
  <span className={cx('flex shrink-0 items-center justify-center text-ink', className)}>
    <svg viewBox="0 0 64 56" fill="currentColor" aria-hidden className="h-[78%] -rotate-12">
      <path d="M10 33v-4a22 22 0 0 1 44 0v4h-5v-4a17 17 0 0 0-34 0v4z" />
      <rect x="7" y="29" width="13" height="21" rx="6" />
      <rect x="44" y="29" width="13" height="21" rx="6" />
    </svg>
  </span>
)
