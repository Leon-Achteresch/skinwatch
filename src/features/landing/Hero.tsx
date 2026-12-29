import { ArrowUpRight, LockKeyhole } from 'lucide-react'
import { motion, useScroll, useTransform } from 'motion/react'
import { useRef } from 'react'
import type { CatalogItem } from '@/bindings/CatalogItem'
import { Button, buttonClass } from '@/components/ui/Button'
import { Dots } from '@/components/ui/Effects'
import { Rise } from '@/components/ui/Motion'
import { cx } from '@/lib/cx'
import { GITHUB, Halves, jump, WIDTH } from './parts'
import { BLAZE, KARAMBIT, NEO_NOIR } from './skins'

export function Hero({ onStart }: { onStart: () => void }) {
  return (
    <div className={cx(WIDTH, 'pt-12 text-center md:pt-18')}>
      <Rise>
        <a
          href={GITHUB}
          target="_blank"
          rel="noopener"
          className="border-line bg-surface text-soft hover:border-idle hover:text-ink inline-flex h-8 items-center gap-2 rounded-full border pr-3 pl-1 text-[13px] font-medium touch:h-11 touch:pl-2"
        >
          <span className="bg-accent text-on-accent rounded-full px-2.5 py-0.5 text-xs font-semibold">Kostenlos</span>
          Mit offenem Quellcode
          <ArrowUpRight className="text-dim size-3.5" aria-hidden />
        </a>
      </Rise>
      <Rise index={2}>
        <h1 className="mx-auto mt-6 text-[clamp(2.375rem,11.6vw,3.5rem)] leading-[0.98] font-semibold tracking-[-0.05em] text-balance md:text-[clamp(3.75rem,7.4vw,5.75rem)]">
          Tausch deine Skins <br className="max-md:hidden" />
          und zahl <span className="text-accent">weniger</span> drauf
        </h1>
      </Rise>
      <Rise index={4}>
        <p className="text-soft mx-auto mt-6 max-w-xl text-base leading-7 text-pretty md:text-lg md:leading-8">
          Skinwatch vergleicht CS2-Preise auf über 20 Marktplätzen, rechnet alle Gebühren ein und sagt dir, wo du verkaufst und wo du kaufst.
        </p>
      </Rise>
      <Rise index={6} className="mt-8 flex flex-wrap justify-center gap-2.5">
        <Button variant="primary" onClick={onStart} className="h-12 px-6 text-[15px] touch:h-12">
          Kostenlos starten
        </Button>
        <a href="#schritte" onClick={jump} className={buttonClass('secondary', 'border-line h-12 border px-6 text-[15px] touch:h-12')}>
          So geht's
        </a>
      </Rise>
      <Rise index={7}>
        <p className="text-dim mt-4 text-[13px]">E-Mail und Passwort reichen. Kein Steam-Login nötig.</p>
      </Rise>
      <Stage />
    </div>
  )
}

function Stage() {
  const stage = useRef<HTMLDivElement>(null)
  const { scrollYProgress } = useScroll({ target: stage, offset: ['start end', 'end start'] })
  return (
    <motion.div
      ref={stage}
      initial={{ opacity: 0, y: 40, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ type: 'spring', visualDuration: 0.8, bounce: 0.12, delay: 0.2 }}
      className="relative mt-16"
    >
      <div className="relative isolate h-[clamp(25rem,118vw,34rem)] overflow-hidden rounded-[28px] bg-black ring-1 ring-white/10 md:h-[clamp(28rem,52vw,40rem)] md:rounded-[40px]">
        <Halves className="-z-10" />
        <Dots className="text-accent -z-10 opacity-25 [mask-image:radial-gradient(60%_60%_at_50%_0%,#000,transparent)]" />
        <Window />
        <Phone className="absolute top-10 left-1/2 w-[min(66%,17rem)] -translate-x-1/2 md:top-auto md:right-6 md:-bottom-28 md:left-auto md:w-[22%] md:translate-x-0" />
        <span className="absolute inset-x-0 bottom-0 h-24 bg-linear-to-t from-black/70 to-transparent" />
      </div>
      <Floating skin={KARAMBIT} progress={scrollYProgress} drift={-24} className="-top-10 -left-9 w-32 -rotate-12 md:-top-20 md:-left-16 md:w-72" />
      <Floating skin={BLAZE} progress={scrollYProgress} drift={26} className="top-24 -right-8 w-32 rotate-12 md:-top-10 md:-right-14 md:w-60" />
      <Floating skin={NEO_NOIR} progress={scrollYProgress} drift={30} className="bottom-4 -left-10 w-52 -rotate-6 md:-bottom-14 md:-left-20 md:w-[27rem]" />
      <p className="label-mono absolute right-4 -bottom-8 md:right-8">Bilder mit Beispieldaten</p>
    </motion.div>
  )
}

function Window() {
  return (
    <div className="absolute top-14 left-1/2 w-[88%] -translate-x-1/2 overflow-hidden rounded-t-2xl bg-black ring-1 ring-white/15 max-md:hidden">
      <div className="relative flex h-10 items-center justify-center bg-white/8" aria-hidden>
        <span className="absolute left-4 flex gap-2">
          <span className="bg-bad size-3 rounded-full" />
          <span className="bg-warn size-3 rounded-full" />
          <span className="bg-good size-3 rounded-full" />
        </span>
        <span className="flex h-6 items-center gap-1.5 rounded-full bg-white/8 px-4 text-xs text-white/60">
          <LockKeyhole className="size-3" />
          {location.host}
        </span>
      </div>
      <img
        src="/landing/start.webp"
        alt="Das Dashboard von Skinwatch mit Depotwert, Tauschplan, Schnäppchen, beobachteten Skins und Trade-Ups"
        width={1280}
        height={800}
        draggable={false}
        className="block w-full"
      />
    </div>
  )
}

export const Phone = ({ className }: { className?: string }) => (
  <div className={cx('rounded-[2.4rem] bg-black p-2 pt-7 shadow-2xl shadow-black ring-1 ring-white/20', className)}>
    <span aria-hidden className="absolute top-2.5 left-1/2 h-3 w-14 -translate-x-1/2 rounded-full bg-white/12" />
    <img
      src="/landing/handy.webp"
      alt="Skinwatch auf dem Handy"
      width={390}
      height={844}
      draggable={false}
      className="block h-auto w-full rounded-t-lg rounded-b-[1.95rem]"
    />
  </div>
)

function Floating({ skin, progress, drift, className }: {
  skin: CatalogItem
  progress: ReturnType<typeof useScroll>['scrollYProgress']
  drift: number
  className: string
}) {
  const y = useTransform(progress, [0, 1], [`${-drift}%`, `${drift}%`])
  return (
    <motion.span aria-hidden style={{ y }} className={cx('pointer-events-none absolute', className)}>
      <motion.img
        src={skin.imageUrl!}
        alt=""
        width={512}
        height={384}
        draggable={false}
        animate={{ y: [0, -10, 0], rotate: [0, 2, 0] }}
        transition={{ duration: 6 + Math.abs(drift) / 12, ease: 'easeInOut', repeat: Infinity }}
        className="block h-auto w-full drop-shadow-[0_24px_28px_rgb(0_0_0/0.55)]"
      />
    </motion.span>
  )
}
