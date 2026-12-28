import { ImageOff } from 'lucide-react'
import { motion } from 'motion/react'
import { type ReactNode, useState } from 'react'
import type { CatalogItem } from '@/bindings/CatalogItem'
import { cx } from '@/lib/cx'
import { formatMoney, splitName } from '@/lib/format'
import { type ImageSize, imageSources, isPadded } from '@/lib/images'
import { marketLogo } from '@/lib/logos'
import { Independent } from './Motion'

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <section className={cx('border-line bg-surface rounded-2xl border', className)}>{children}</section>
}

const TONES = {
  neutral: 'bg-raised text-soft',
  accent: 'bg-accent/10 text-accent',
  warn: 'bg-warn/10 text-warn',
  bad: 'bg-bad/15 text-red-300',
}

export function Badge({ tone = 'neutral', children, title }: {
  tone?: keyof typeof TONES
  children: ReactNode
  title?: string
}) {
  return (
    <motion.span
      title={title}
      initial={{ opacity: 0, scale: 0.85 }}
      animate={{ opacity: 1, scale: 1 }}
      className={cx('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] leading-4 font-medium whitespace-nowrap', TONES[tone])}
    >
      {children}
    </motion.span>
  )
}

const DOTS = { good: 'bg-good', warn: 'bg-warn', bad: 'bg-bad', idle: 'bg-neutral-600', busy: 'bg-info' }
const PULSE = { duration: 1.6, ease: 'easeInOut', repeat: Infinity } as const

export function StatusDot({ tone }: { tone: keyof typeof DOTS }) {
  return (
    <Independent>
      <motion.span
        key={tone}
        aria-hidden
        className={cx('size-1.5 shrink-0 rounded-full', DOTS[tone])}
        initial={{ scale: 0.4 }}
        animate={tone === 'busy' ? { scale: 1, opacity: [1, 0.35, 1] } : { scale: 1 }}
        transition={{ opacity: PULSE }}
      />
    </Independent>
  )
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="border-line text-dim rounded border px-1 font-mono text-[10px] leading-4">{children}</kbd>
}

export function Skeleton({ className }: { className?: string }) {
  return (
    <Independent>
      <motion.div
        aria-hidden
        className={cx('bg-raised rounded-lg', className)}
        animate={{ opacity: [1, 0.45, 1] }}
        transition={PULSE}
      />
    </Independent>
  )
}

export function EmptyState({ icon, title, text, children }: {
  icon: ReactNode
  title: string
  text: string
  children?: ReactNode
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      className="flex flex-col items-center justify-center gap-3 px-6 py-12 text-center"
    >
      <motion.div
        initial={{ scale: 0.6 }}
        animate={{ scale: 1 }}
        transition={{ type: 'spring', visualDuration: 0.4, bounce: 0.4 }}
        className="border-line bg-raised text-soft flex size-10 items-center justify-center rounded-full border [&_svg]:size-5"
      >
        {icon}
      </motion.div>
      <div className="max-w-sm">
        <h2 className="text-sm font-semibold">{title}</h2>
        <p className="text-soft mt-1">{text}</p>
      </div>
      {children}
    </motion.div>
  )
}

export function ItemImage({ src, size = 'small', className }: { src: string | null; size?: ImageSize; className?: string }) {
  const [failed, setFailed] = useState<string[]>([])
  const [loaded, setLoaded] = useState<string | null>(null)
  const source = src ? imageSources(src, size).find((candidate) => !failed.includes(candidate)) : undefined
  if (!source) {
    return (
      <span className={cx('bg-raised text-dim flex shrink-0 items-center justify-center rounded-lg', className)}>
        <ImageOff className="size-4" aria-hidden />
      </span>
    )
  }
  return (
    <span className={cx('bg-raised flex shrink-0 items-center justify-center rounded-lg', className)}>
      <Independent>
        <motion.img
          src={source}
          alt=""
          loading="lazy"
          draggable={false}
          onLoad={() => setLoaded(source)}
          onError={() => setFailed([...failed, source])}
          initial={{ opacity: 0, scale: 0.85 }}
          animate={loaded === source ? { opacity: 1, scale: 1 } : undefined}
          className={isPadded(source) ? 'aspect-[4/3] h-full max-w-full object-cover p-0.5' : 'size-full object-contain p-0.5'}
        />
      </Independent>
    </span>
  )
}

export function ItemName({ item: { name, rarityColor, category }, wearless = false }: { item: CatalogItem; wearless?: boolean }) {
  const { title, subtitle, wear } = splitName(name)
  return (
    <span className="flex min-w-0 flex-col" title={wearless ? undefined : name}>
      <span className="truncate font-medium">{title}</span>
      <span className="text-dim flex min-w-0 items-center gap-1.5 text-[11px] leading-4">
        {rarityColor && (
          <span aria-hidden className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: rarityColor }} />
        )}
        <span className="truncate">{subtitle ?? category}</span>
        {wear && !wearless && <span className="font-mono">{wear}</span>}
      </span>
    </span>
  )
}

export const PriceRange = ({ lowCents, highCents }: { lowCents: number; highCents: number }) =>
  lowCents === highCents ? (
    formatMoney(lowCents)
  ) : (
    <>
      <span className="sr-only">von </span>
      {formatMoney(lowCents)}
      <span className="text-dim font-normal"> bis </span>
      {formatMoney(highCents)}
    </>
  )

export function MarketMark({ id, name, className }: { id: string; name: string; className?: string }) {
  const logo = marketLogo(id)
  return (
    <span
      aria-hidden
      className={cx('bg-active flex size-5 shrink-0 items-center justify-center overflow-hidden rounded-md text-[10px] font-semibold', className)}
    >
      {logo ? <img src={logo} alt="" draggable={false} className="size-full object-contain" /> : name.slice(0, 1).toUpperCase()}
    </span>
  )
}

export const SMALL_MARK = 'size-3.5! rounded-[3px]! text-[8px]!'

export const MarketName = ({ id, name, className }: { id: string | undefined; name: string; className?: string }) => (
  <span className={cx('inline-flex max-w-full min-w-0 items-center gap-1', className)}>
    <MarketMark id={id ?? ''} name={name} className={SMALL_MARK} />
    <span className="truncate">{name}</span>
  </span>
)
