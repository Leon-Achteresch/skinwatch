import { Tag } from 'lucide-react'
import type { ShownSticker } from '@/bindings/ShownSticker'
import { cx } from '@/lib/cx'

export interface Decorated {
  stickers?: ShownSticker[]
  charm?: string | null
  charmImageUrl?: string | null
  nameTag?: string | null
}

const MOST = 5

export const isDecorated = ({ stickers, charm, nameTag }: Decorated) => Boolean(stickers?.length || charm || nameTag)

export const NameTag = ({ text, className }: { text: string; className?: string }) => (
  <span
    title={`Namensschild: ${text}`}
    className={cx('inline-flex max-w-full min-w-0 items-center gap-1 rounded-[3px] border border-white/20 bg-black px-1.5 text-[10px] leading-4 font-medium text-[#f1f1f1]', className)}
  >
    <span className="sr-only">Namensschild </span>
    <span aria-hidden className="size-1 shrink-0 rounded-full bg-white/50" />
    <span className="truncate">{text}</span>
  </span>
)

const Picture = ({ src, faded }: { src: string | null; faded?: boolean }) =>
  src && (
    <img
      src={src}
      alt=""
      loading="lazy"
      draggable={false}
      className={cx('aspect-[4/3] w-[clamp(14px,9cqw+6px,60px)] min-w-0 shrink object-contain drop-shadow-[0_1px_1px_rgb(0_0_0/0.7)]', faded && 'opacity-60')}
    />
  )

export function Decor({ on: { stickers = [], charm, charmImageUrl = null, nameTag } }: { on: Decorated }) {
  return (
    <span aria-hidden className="[container-type:size] pointer-events-none absolute inset-x-0 top-0 bottom-(--decor-bottom,0px)">
      <span className="flex size-full flex-col items-start justify-end gap-[2cqw] overflow-hidden p-[clamp(1px,3cqw,14px)]">
        {nameTag && (
          <>
            <NameTag text={nameTag} className="[@container_(max-width:119px)_or_(max-height:79px)]:hidden" />
            <span className="absolute top-0.5 left-0.5 rounded-[3px] bg-black p-0.5 text-white [@container_(min-width:120px)_and_(min-height:80px)]:hidden">
              <Tag className="size-2" />
            </span>
          </>
        )}
        <span className="flex max-w-full items-end">
          {stickers.slice(0, MOST).map(({ imageUrl, scraped }, index) => (
            <Picture key={index} src={imageUrl} faded={scraped} />
          ))}
          {charm && <Picture src={charmImageUrl} />}
        </span>
      </span>
    </span>
  )
}
