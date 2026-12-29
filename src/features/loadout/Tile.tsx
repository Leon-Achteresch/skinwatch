import { motion } from 'motion/react'
import type { CatalogItem } from '@/bindings/CatalogItem'
import { OwnImage } from '@/features/inventory/OwnImage'
import { cx } from '@/lib/cx'
import { FADE_OUT, UNCROPPED } from './Silhouette'

export const TILE = 'border-line relative flex h-full w-full flex-col overflow-hidden rounded-2xl border p-2.5 text-left hover:border-idle'
export const LIFT = { initial: 'rest', animate: 'rest', whileHover: 'hover', whileTap: { scale: 0.96 } }

export const TileGlow = ({ color }: { color: string | null }) =>
  color && (
    <span aria-hidden className="absolute inset-0" style={{ color }}>
      <motion.span
        variants={{ rest: { opacity: 0.16 }, hover: { opacity: 0.34 } }}
        className="absolute inset-0 [background:radial-gradient(90%_70%_at_50%_100%,currentColor,transparent)]"
      />
      <span className="absolute inset-x-0 bottom-0 h-[3px] bg-current" />
    </span>
  )

export const TileImage = ({ item }: { item: CatalogItem }) => (
  <motion.span variants={{ rest: { scale: 1, y: 0 }, hover: { scale: 1.12, y: -2 } }} className="relative min-h-0 w-full flex-1">
    <OwnImage key={item.name} name={item.name} src={item.imageUrl} size="large" className={cx('absolute! inset-x-0 -top-0.5 -bottom-1.5 [--decor-bottom:0.5rem] bg-transparent!', UNCROPPED, item.category === 'Agent' && FADE_OUT)} />
  </motion.span>
)

export const SelectionFrame = ({ id }: { id: string }) => (
  <motion.span
    aria-hidden
    layoutId={id}
    layoutDependency={id}
    className="border-accent pointer-events-none absolute -inset-[3px] rounded-[19px] border-2"
    transition={{ type: 'spring', visualDuration: 0.35, bounce: 0.2 }}
  />
)
