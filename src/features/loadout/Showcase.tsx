import { CircleCheck } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import type { LoadoutSlot } from '@/bindings/LoadoutSlot'
import { MarketName } from '@/components/ui/Display'
import { Dots, useTilt } from '@/components/ui/Effects'
import { OwnImage } from '@/features/inventory/OwnImage'
import { cx } from '@/lib/cx'
import type { Choice } from './model'
import { FADE_OUT, Silhouette, UNCROPPED } from './Silhouette'

const LONG_GUN = '[container-type:size] [&>img]:h-auto! [&>img]:w-[min(100cqw,180cqh)]!'

export function Backdrop({ color }: { color: string | null }) {
  return (
    <span aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
      <AnimatePresence initial={false}>
        <motion.span
          key={color ?? 'none'}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.4 }}
          className="absolute inset-0"
          style={{ color: color ?? '#8a8a90' }}
        >
          <span className="absolute inset-0 [background:radial-gradient(64%_56%_at_50%_36%,currentColor,transparent)] opacity-30" />
          <Dots className="[mask-image:radial-gradient(76%_64%_at_50%_36%,#000,transparent)] opacity-35" />
        </motion.span>
      </AnimatePresence>
    </span>
  )
}

export function Showcase({ id, name, imageUrl, slot, className }: { id: string; name?: string; imageUrl: string | null; slot: LoadoutSlot; className: string }) {
  const { style, ...pointer } = useTilt(16)
  return (
    <div {...pointer} className={className}>
      <AnimatePresence>
        <motion.span
          key={id}
          initial={{ opacity: 0, x: 70, rotate: 7, scale: 0.84 }}
          animate={{ opacity: 1, x: 0, rotate: 0, scale: 1 }}
          exit={{ opacity: 0, x: -70, rotate: -5, scale: 0.9 }}
          transition={{ type: 'spring', visualDuration: 0.42, bounce: 0.3, opacity: { duration: 0.18 } }}
          className="absolute inset-0"
        >
          <motion.span style={style} className="flex size-full">
            {imageUrl ? (
              <OwnImage
                name={name ?? id}
                src={imageUrl}
                size="full"
                className={cx('size-full bg-transparent!', slot.group === 'agent' && FADE_OUT, slot.group === 'rifle' ? LONG_GUN : UNCROPPED)}
              />
            ) : (
              <Silhouette size="full" slot={slot} className="size-full opacity-20" />
            )}
          </motion.span>
        </motion.span>
      </AnimatePresence>
    </div>
  )
}

export const PriceStatus = ({ buy, owned }: Pick<Choice, 'buy' | 'owned'>) =>
  owned ? (
    <p className="text-accent flex items-center gap-1.5 font-medium">
      <CircleCheck className="size-4 shrink-0" aria-hidden /> Hast du schon, kostet dich nichts extra
    </p>
  ) : (
    <p className="text-soft flex items-center gap-1.5">
      {buy ? (
        <>
          Am günstigsten auf <MarketName id={buy.lowMarketId} name={buy.lowMarketName} />
        </>
      ) : (
        'Gerade gibt es kein sicheres Angebot'
      )}
    </p>
  )
