import { BellRing, Check, LockKeyhole, LockKeyholeOpen, Tag, TrendingUp } from 'lucide-react'
import { AnimatePresence, motion, useInView } from 'motion/react'
import { type ReactNode, useRef, useState } from 'react'
import type { CatalogItem } from '@/bindings/CatalogItem'
import { ItemImage, ItemName } from '@/components/ui/Display'
import { Dots, useTilt } from '@/components/ui/Effects'
import { Scales } from '@/features/plan/Balance'
import { cx } from '@/lib/cx'
import { formatMoney, splitName } from '@/lib/format'
import { Section, Settle } from './parts'
import { ASIIMOV, BLAZE, GLOVES, KARAMBIT, NEO_NOIR, PRINTSTREAM, REDLINE } from './skins'

const ONCE = { once: true, amount: 0.5 } as const
const GROW = { type: 'spring', visualDuration: 0.9, bounce: 0.1 } as const

export const Features = () => (
  <Section
    id="funktionen"
    eyebrow="Funktionen"
    title="Ein Plan statt zwanzig offener Tabs"
    text="Jede Seite hat andere Preise und andere Gebühren. Skinwatch rechnet das für dich aus, für jeden einzelnen Skin."
  >
    <div className="grid gap-3 md:grid-cols-6 md:gap-4">
      <PlanTile />
      <FeeTile />
      <DepotTile />
      <LoadoutTile />
      <AlertTile />
      <LockTile />
    </div>
    <p className="text-dim mt-5 text-[13px]">Alle Preise auf dieser Seite sind Beispiele.</p>
  </Section>
)

function Tile({ title, text, className, children }: { title: string; text: string; className?: string; children: ReactNode }) {
  return (
    <Settle className={cx('border-line bg-surface relative isolate flex flex-col overflow-hidden rounded-3xl border', className)}>
      <div className="p-6 pb-0 md:p-7 md:pb-0">
        <h3 className="text-lg leading-6 font-semibold tracking-tight">{title}</h3>
        <p className="text-soft mt-1.5 max-w-md text-[15px] leading-6 text-pretty">{text}</p>
      </div>
      {children}
    </Settle>
  )
}

const TOTALS = [
  { label: 'Du bekommst', cents: 82_916 },
  { label: 'Du kaufst für', cents: 144_522 },
  { label: 'Du legst drauf', cents: 61_606, accent: true },
]

function PlanTile() {
  const scales = useRef<HTMLDivElement>(null)
  const seen = useInView(scales, ONCE)
  return (
    <Tile
      title="Dein Tauschplan"
      text="Sag, was weg soll und was du haben willst. Skinwatch findet für jeden Skin die beste Seite und rechnet aus, was du noch drauflegst."
      className="md:col-span-4"
    >
      <Dots className="text-accent -z-10 opacity-25 [mask-image:radial-gradient(60%_70%_at_50%_70%,#000,transparent)]" />
      <div ref={scales} className="flex min-h-56 flex-1 items-center justify-center md:min-h-72">
        <div className="min-[360px]:scale-[1.2] min-[430px]:scale-[1.35] md:scale-[1.95]">
          <Scales degrees={seen ? 7 : 0} left={[BLAZE, REDLINE, PRINTSTREAM]} right={[ASIIMOV, KARAMBIT]} />
        </div>
      </div>
      <dl className="border-line grid grid-cols-3 border-t">
        {TOTALS.map(({ label, cents, accent }) => (
          <div key={label} className="border-line flex flex-col justify-between not-first:border-l px-3 py-3.5 max-[360px]:px-2 md:px-7 md:py-4">
            <dt className="text-dim text-xs leading-4">{label}</dt>
            <dd className={cx('money mt-0.5 font-semibold tracking-tight max-[400px]:text-sm md:text-xl', accent && 'text-accent')}>{formatMoney(cents)}</dd>
          </div>
        ))}
      </dl>
    </Tile>
  )
}

const OFFERS = [
  { site: 'Seite A', price: 9_200, fee: 1_380 },
  { site: 'Seite B', price: 8_850, fee: 177, best: true },
]

const FeeTile = () => (
  <Tile
    title="Preise nach Gebühren"
    text="Der höchste Preis ist nicht immer der beste. Du siehst, was wirklich bei dir ankommt."
    className="md:col-span-2"
  >
    <div className="flex flex-1 flex-col justify-end gap-5 p-6 pt-7 md:p-7">
      <div className="flex items-center gap-3">
        <ItemImage src={ASIIMOV.imageUrl} glow={ASIIMOV.rarityColor} className="h-12 w-16" />
        <ItemName item={ASIIMOV} />
      </div>
      {OFFERS.map(({ site, price, fee, best }) => (
        <div key={site}>
          <div className="flex items-baseline justify-between gap-3">
            <span className={cx('flex items-center gap-1.5 font-medium', !best && 'text-soft')}>
              {site}
              {best && <Check className="text-accent size-4 self-center" strokeWidth={3} role="img" aria-label="besser" />}
            </span>
            <span className={cx('money text-lg font-semibold tracking-tight', best ? 'text-accent' : 'text-soft')}>{formatMoney(price - fee)}</span>
          </div>
          <div aria-hidden className="mt-1.5 flex h-2.5 gap-0.5" style={{ width: `${(price / 9_200) * 100}%` }}>
            <motion.span
              className={cx('h-full rounded-l-full', best ? 'bg-accent' : 'bg-idle')}
              initial={{ width: '100%' }}
              whileInView={{ width: `${(1 - fee / price) * 100}%` }}
              viewport={ONCE}
              transition={{ ...GROW, delay: 0.3 }}
            />
            <span className="text-bad h-full min-w-0 flex-1 rounded-r-full [background:repeating-linear-gradient(-45deg,currentColor_0_2px,transparent_2px_5px)]" />
          </div>
          <p className="text-dim money mt-1.5 text-xs">
            {formatMoney(price)} minus {formatMoney(fee)} Gebühr
          </p>
        </div>
      ))}
    </div>
  </Tile>
)

const CURVE = 'M0 104C38 100 58 108 92 96S150 84 178 88s38-40 66-44 46 12 72 4 34-30 84-36'

const DepotTile = () => (
  <Tile title="Dein Inventar als Depot" text="Was ist es wert, was hat sich bewegt und wie viel Gewinn steckt drin." className="md:col-span-2">
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-6 pt-6 md:px-7">
      <p className="money text-3xl font-semibold tracking-tight">{formatMoney(510_506)}</p>
      <p className="bg-accent/10 text-accent money flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium">
        <TrendingUp className="size-3.5" aria-hidden /> {formatMoney(21_321)} Gewinn
      </p>
    </div>
    <svg viewBox="0 0 400 140" preserveAspectRatio="none" className="mt-auto h-36 w-full md:h-40" fill="none" aria-hidden>
      <linearGradient id="depot" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" className="[stop-color:var(--color-accent)]" stopOpacity="0.28" />
        <stop offset="1" className="[stop-color:var(--color-accent)]" stopOpacity="0" />
      </linearGradient>
      <path d={`${CURVE}V140H0Z`} fill="url(#depot)" />
      <motion.path
        d={CURVE}
        strokeWidth={2.5}
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
        className="stroke-accent"
      />
    </svg>
  </Tile>
)

const RACK = [NEO_NOIR, KARAMBIT, GLOVES, PRINTSTREAM, BLAZE]

function LoadoutTile() {
  const [shown, setShown] = useState<CatalogItem>(NEO_NOIR)
  const { style, ...pointer } = useTilt(18)
  return (
    <Tile
      title="Loadout planen, in 3D anprobieren"
      text="Stell dir deine Ausrüstung zusammen, sieh was sie kostet und dreh die Skins in 3D."
      className="md:col-span-4"
    >
      <div {...pointer} className="relative flex-1">
        <span aria-hidden style={{ color: shown.rarityColor! }} className="absolute inset-0 -z-10">
          <span className="absolute inset-0 opacity-35 transition-colors [background:radial-gradient(closest-side,currentColor,transparent)]" />
          <Dots className="opacity-40 [mask-image:radial-gradient(60%_60%_at_50%_54%,#000,transparent)]" />
        </span>
        <div className="relative mx-auto h-60 max-w-lg md:h-72">
          <AnimatePresence initial={false}>
            <motion.div
              key={shown.name}
              initial={{ opacity: 0, x: 80, rotate: 8, scale: 0.8 }}
              animate={{ opacity: 1, x: 0, rotate: 0, scale: 1 }}
              exit={{ opacity: 0, x: -80, rotate: -6, scale: 0.9 }}
              transition={{ type: 'spring', visualDuration: 0.42, bounce: 0.3, opacity: { duration: 0.18 } }}
              className="absolute inset-0"
            >
              <motion.img
                style={style}
                src={shown.imageUrl!}
                alt={shown.name}
                width={512}
                height={384}
                draggable={false}
                className="size-full object-contain drop-shadow-[0_20px_22px_rgb(0_0_0/0.4)]"
              />
            </motion.div>
          </AnimatePresence>
        </div>
      </div>
      <div role="group" aria-label="Skin zeigen" className="grid grid-cols-5 gap-2 p-4 pt-0 md:gap-2.5 md:p-5 md:pt-0">
        {RACK.map((item) => (
          <button
            key={item.name}
            type="button"
            aria-pressed={item === shown}
            aria-label={splitName(item.name).title}
            onClick={() => setShown(item)}
            className="border-line bg-raised hover:border-idle aria-pressed:border-accent relative h-14 overflow-hidden rounded-xl border p-1 md:h-16"
          >
            <span aria-hidden style={{ color: item.rarityColor }} className="absolute inset-0 opacity-20 [background:radial-gradient(90%_70%_at_50%_100%,currentColor,transparent)]" />
            <img src={item.imageUrl} alt="" width={512} height={384} draggable={false} className="relative size-full object-contain" />
          </button>
        ))}
      </div>
    </Tile>
  )
}

const NEWS = [
  { icon: BellRing, skin: ASIIMOV, title: 'Ziel erreicht', text: `AWP Asiimov für ${formatMoney(9_331)}`, when: 'Jetzt' },
  { icon: Tag, skin: BLAZE, title: '13 % günstiger', text: `Desert Eagle Blaze für ${formatMoney(55_080)}`, when: 'Vor 4 Min.' },
  { icon: LockKeyholeOpen, skin: PRINTSTREAM, title: 'Wieder frei', text: 'M4A1-S Printstream', when: 'Vor 1 Std.' },
]

const AlertTile = () => (
  <Tile
    title="Alarme und Schnäppchen"
    text="Setz deinen Wunschpreis. Skinwatch sagt Bescheid, auf dem Mac, im Browser und auf dem Handy."
    className="md:col-span-3"
  >
    <ul className="flex flex-1 flex-col justify-center gap-2 p-4 pt-7 md:p-6">
      {NEWS.map(({ icon: Icon, skin, title, text, when }, index) => (
        <motion.li
          key={title}
          initial={{ x: 0, scale: 1 - index * 0.03 }}
          whileInView={{ x: [index % 2 ? -36 : 36, 0] }}
          viewport={ONCE}
          transition={{ type: 'spring', visualDuration: 0.6, bounce: 0.3, delay: 0.1 + index * 0.12 }}
          className="border-line bg-raised flex items-center gap-3 rounded-2xl border p-2.5 pr-4"
        >
          <ItemImage src={skin.imageUrl} glow={skin.rarityColor} className="h-11 w-14 rounded-xl!" />
          <div className="min-w-0 flex-1">
            <p className="flex items-center gap-1.5 font-semibold">
              <Icon className="text-accent size-3.5 shrink-0" aria-hidden />
              {title}
            </p>
            <p className="text-soft text-[13px] leading-5">{text}</p>
          </div>
          <span className="text-dim shrink-0 text-xs max-[400px]:hidden">{when}</span>
        </motion.li>
      ))}
    </ul>
  </Tile>
)

const DAYS = 7
const DONE = 5

const LockTile = () => (
  <Tile
    title="Handelssperren im Blick"
    text="Frisch gekaufte Skins sind erst einmal gesperrt. Skinwatch zählt die Tage und sagt dir, wann sie frei sind."
    className="md:col-span-3"
  >
    <div className="flex flex-1 flex-col justify-end gap-5 p-6 md:p-7">
      <img src={PRINTSTREAM.imageUrl} alt="" width={512} height={384} draggable={false} className="mx-auto h-36 w-auto object-contain drop-shadow-[0_14px_16px_rgb(0_0_0/0.35)] md:h-44" />
      <motion.div initial="rest" whileInView="run" viewport={ONCE} transition={{ staggerChildren: 0.14 }} className="flex items-center gap-1.5" aria-hidden>
        {Array.from({ length: DAYS }, (_, day) => (
          <span key={day} className="bg-active h-2.5 flex-1 overflow-hidden rounded-full">
            {day < DONE && (
              <motion.span variants={{ rest: { scaleX: 0 }, run: { scaleX: 1 } }} className="bg-accent block h-full origin-left rounded-full" />
            )}
          </span>
        ))}
        <span className="border-line bg-raised ml-1 flex size-9 shrink-0 items-center justify-center rounded-full border">
          <LockKeyhole className="size-4" />
        </span>
      </motion.div>
      <p className="-mt-2 flex justify-between text-[13px]">
        <span className="font-medium">Noch 2 Tage</span>
        <span className="text-dim">Freitag, 17:26 Uhr</span>
      </p>
    </div>
  </Tile>
)
