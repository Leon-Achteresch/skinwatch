import { animate, AnimatePresence, motion, type MotionValue, useMotionValue, useReducedMotion, useTransform } from 'motion/react'
import { useEffect } from 'react'
import type { CatalogItem } from '@/bindings/CatalogItem'
import type { Plan } from '@/bindings/Plan'
import type { Side } from '@/bindings/Side'
import { ItemImage } from '@/components/ui/Display'
import { AnimatedMoney } from '@/components/ui/Motion'
import { OwnImage } from '@/features/inventory/OwnImage'
import { cx } from '@/lib/cx'

const HALF_BEAM = 84
const MOST_DEGREES = 11
const SHOWN = 3
const SETTLE = { type: 'spring', stiffness: 70, damping: 7 } as const
const NUDGE = 90

function piecesOf(plan: Plan, side: Side): { items: CatalogItem[]; pieces: number } {
  const steps = plan.steps.filter((step) => step.side === side)
  return {
    items: [...new Map(steps.map(({ item }) => [item.name, item])).values()],
    pieces: steps.reduce((sum, { quantity }) => sum + quantity, 0),
  }
}

export function Balance({ plan, earnedCents, spentCents }: { plan: Plan; earnedCents: number; spentCents: number }) {
  const most = Math.max(earnedCents, spentCents)
  const degrees = most > 0 ? ((Math.max(0, spentCents) - Math.max(0, earnedCents)) / most) * MOST_DEGREES : 0
  const sell = piecesOf(plan, 'sell')
  const buy = piecesOf(plan, 'buy')
  return (
    <div className="grid grid-cols-2 items-center gap-x-5 gap-y-2 @[32.5rem]:grid-cols-[minmax(0,1fr)_256px_minmax(0,1fr)]">
      <Scales owned degrees={degrees} left={sell.items} right={buy.items} className="col-span-2 @[32.5rem]:col-span-1 @[32.5rem]:col-start-2 @[32.5rem]:row-start-1" />
      <Amount label="Erlös nach Gebühren" cents={earnedCents} pieces={sell.pieces} accent className="@[32.5rem]:text-right" />
      <Amount label="Kosten der Käufe" cents={spentCents} pieces={buy.pieces} className="text-right @[32.5rem]:col-start-3 @[32.5rem]:text-left" />
    </div>
  )
}

export function Scales({ degrees = 0, left = [], right = [], owned = false, className }: {
  degrees?: number
  owned?: boolean
  left?: CatalogItem[]
  right?: CatalogItem[]
  className?: string
}) {
  const reduced = useReducedMotion()
  const lean = useMotionValue(0)

  useEffect(() => {
    if (reduced) return lean.set(degrees)
    const settling = animate(lean, degrees, SETTLE)
    return () => settling.stop()
  }, [lean, degrees, reduced])

  return (
    <div
      aria-hidden
      onPointerEnter={() => {
        if (!reduced) animate(lean, degrees, { ...SETTLE, velocity: degrees > 0 ? -NUDGE : NUDGE })
      }}
      className={cx('relative mx-auto h-27 w-64', className)}
    >
      <span className="absolute top-2 bottom-0 left-1/2 w-0.5 -translate-x-1/2 rounded-full bg-idle" />
      <span className="absolute bottom-0 left-1/2 h-1 w-14 -translate-x-1/2 rounded-full bg-idle" />
      <motion.span style={{ rotate: lean }} className="absolute top-[7px] left-1/2 -ml-[84px] h-0.5 w-[168px] rounded-full bg-dim" />
      <span className="bg-accent absolute top-1 left-1/2 size-2 -translate-x-1/2 rounded-full" />
      <Pan lean={lean} direction={-1} owned={owned} items={left} className="left-1" />
      <Pan lean={lean} direction={1} items={right} className="right-1" />
    </div>
  )
}

function Pan({ lean, direction, items, owned = false, className }: { lean: MotionValue<number>; direction: 1 | -1; items: CatalogItem[]; owned?: boolean; className: string }) {
  const Picture = owned ? OwnImage : ItemImage
  const y = useTransform(lean, (degrees) => Math.sin((degrees * Math.PI) / 180) * HALF_BEAM * direction)
  return (
    <motion.span style={{ y }} className={cx('absolute top-2 flex h-20 w-20 flex-col justify-end', className)}>
      <svg viewBox="0 0 80 72" fill="none" className="absolute inset-x-0 top-0 h-18 w-20 stroke-idle">
        <path d="M40 0 5 72M40 0l35 72" />
      </svg>
      <span className="relative flex items-end justify-center -space-x-7">
        <AnimatePresence initial={false}>
          {items.slice(0, SHOWN).map((item) => (
            <motion.span
              key={item.name}
              initial={{ y: -30, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: -16, opacity: 0 }}
              transition={{ type: 'spring', visualDuration: 0.4, bounce: 0.45 }}
              className="flex drop-shadow-[0_3px_3px_rgb(0_0_0/0.6)]"
            >
              <Picture name={item.name} src={item.imageUrl} className="h-10 w-13 bg-transparent! [&_img]:p-0!" />
            </motion.span>
          ))}
        </AnimatePresence>
      </span>
      <span className="relative h-2 w-20 shrink-0 rounded-b-full bg-mute" />
    </motion.span>
  )
}

function Amount({ label, cents, pieces, accent, className }: { label: string; cents: number; pieces: number; accent?: boolean; className: string }) {
  return (
    <div className={cx('min-w-0 whitespace-nowrap', className)}>
      <p className="text-dim text-[11px] leading-4">{label}</p>
      <p className={cx('money text-lg leading-6 font-semibold tracking-tight', accent && cents > 0 && 'text-accent')}>
        <AnimatedMoney cents={cents} />
      </p>
      <p className="text-dim money text-[11px] leading-4">{pieces === 1 ? '1 Skin' : `${pieces} Skins`}</p>
    </div>
  )
}
