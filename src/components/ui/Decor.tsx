import { Tag } from 'lucide-react'
import { motion } from 'motion/react'
import type { ShownSticker } from '@/bindings/ShownSticker'
import { cx } from '@/lib/cx'
import { Independent } from './Motion'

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

const Picture = ({ src, faded, place }: { src: string | null; faded?: boolean; place: number }) =>
  src && (
    <motion.img
      src={src}
      alt=""
      loading="lazy"
      draggable={false}
      initial={{ scale: 1.7, rotate: 14, opacity: 0 }}
      animate={{ scale: 1, rotate: 0, opacity: faded ? 0.55 : 1 }}
      transition={{ type: 'spring', visualDuration: 0.3, bounce: 0.35, delay: 0.12 + place * 0.05 }}
      className="aspect-square w-[clamp(15px,7cqw+11px,64px)] min-w-0 shrink object-cover drop-shadow-[0_1px_1.5px_rgb(0_0_0/0.85)] [&:not(:first-child)]:-ml-[1.5cqw]"
    />
  )

export function Decor({ on: { stickers = [], charm, charmImageUrl = null, nameTag } }: { on: Decorated }) {
  const hasPictures = stickers.some(({ imageUrl }) => imageUrl) || (charm && charmImageUrl)
  return (
    <span aria-hidden className="[container-type:size] pointer-events-none absolute inset-x-0 top-0 bottom-(--decor-bottom,0px)">
      {hasPictures && <span className="absolute inset-x-0 bottom-0 h-[min(50%,7rem)] bg-linear-to-t from-black/45 to-transparent light:from-black/15 in-[.bg-transparent\!]:hidden" />}
      <span className="relative flex size-full flex-col items-start justify-end gap-[2cqw] overflow-hidden p-[clamp(1px,2.5cqw,14px)]">
        {nameTag && (
          <>
            <NameTag text={nameTag} className="[@container_(max-width:119px)_or_(max-height:79px)]:hidden" />
            <span className="absolute top-0.5 left-0.5 rounded-[3px] bg-black p-0.5 text-white [@container_(min-width:120px)_and_(min-height:80px)]:hidden">
              <Tag className="size-2" />
            </span>
          </>
        )}
        <Independent>
          <span className="flex max-w-full items-end">
            {stickers.slice(0, MOST).map(({ imageUrl, scraped }, index) => (
              <Picture key={index} src={imageUrl} faded={scraped} place={index} />
            ))}
            {charm && <Picture src={charmImageUrl} place={stickers.length} />}
          </span>
        </Independent>
      </span>
    </span>
  )
}
