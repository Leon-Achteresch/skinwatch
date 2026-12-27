import { ImageOff } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import type { CatalogItem } from '@/bindings/CatalogItem'
import { cx } from '@/lib/cx'
import { splitName } from '@/lib/format'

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
    <span
      title={title}
      className={cx('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] leading-4 font-medium whitespace-nowrap', TONES[tone])}
    >
      {children}
    </span>
  )
}

const DOTS = { good: 'bg-good', warn: 'bg-warn', bad: 'bg-bad', idle: 'bg-neutral-600', busy: 'bg-info animate-pulse' }

export function StatusDot({ tone }: { tone: keyof typeof DOTS }) {
  return <span aria-hidden className={cx('size-1.5 shrink-0 rounded-full', DOTS[tone])} />
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="border-line text-dim rounded border px-1 font-mono text-[10px] leading-4">{children}</kbd>
}

export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cx('bg-raised animate-pulse rounded-lg', className)} />
}

export function EmptyState({ icon, title, text, children }: {
  icon: ReactNode
  title: string
  text: string
  children?: ReactNode
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 px-6 py-12 text-center">
      <div className="border-line bg-raised text-soft flex size-10 items-center justify-center rounded-full border [&_svg]:size-5">
        {icon}
      </div>
      <div className="max-w-sm">
        <h2 className="text-sm font-semibold">{title}</h2>
        <p className="text-soft mt-1">{text}</p>
      </div>
      {children}
    </div>
  )
}

export function ItemImage({ src, className }: { src: string | null; className?: string }) {
  const [failed, setFailed] = useState<string | null>(null)
  if (!src || failed === src) {
    return (
      <span className={cx('bg-raised text-dim flex shrink-0 items-center justify-center rounded-lg', className)}>
        <ImageOff className="size-4" aria-hidden />
      </span>
    )
  }
  return (
    <span className={cx('bg-raised flex shrink-0 items-center justify-center rounded-lg', className)}>
      <img
        src={src}
        alt=""
        loading="lazy"
        draggable={false}
        onError={() => setFailed(src)}
        className="size-full object-contain p-1"
      />
    </span>
  )
}

export function ItemName({ item: { name, rarityColor, category } }: { item: CatalogItem }) {
  const { title, subtitle, wear } = splitName(name)
  return (
    <span className="flex min-w-0 flex-col" title={name}>
      <span className="truncate font-medium">{title}</span>
      <span className="text-dim flex min-w-0 items-center gap-1.5 text-[11px] leading-4">
        {rarityColor && (
          <span aria-hidden className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: rarityColor }} />
        )}
        <span className="truncate">{subtitle ?? category}</span>
        {wear && <span className="font-mono">{wear}</span>}
      </span>
    </span>
  )
}

const MARKET_COLORS = ['#3b5b8c', '#6b4f8c', '#3f7a6b', '#8c5a3b', '#7a3f55', '#4f6b3f', '#3f6f8c', '#8c7a3b']

export function MarketMark({ id, name, className }: { id: string; name: string; className?: string }) {
  let hash = 0
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  return (
    <span
      aria-hidden
      className={cx('flex size-5 shrink-0 items-center justify-center rounded-md text-[10px] font-semibold text-white', className)}
      style={{ backgroundColor: MARKET_COLORS[hash % MARKET_COLORS.length] }}
    >
      {name.slice(0, 1).toUpperCase()}
    </span>
  )
}
