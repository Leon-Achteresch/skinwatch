import { ArrowRight, Boxes } from 'lucide-react'
import { type ReactNode, useMemo } from 'react'
import type { ViewProps } from '@/App'
import type { Inventory } from '@/bindings/Inventory'
import { Button } from '@/components/ui/Button'
import { Card, ItemImage, MarketMark, Skeleton } from '@/components/ui/Display'
import { Dots } from '@/components/ui/Effects'
import { AnimatedMoney, Rise } from '@/components/ui/Motion'
import { balanceOf } from '@/features/inventory/depot'
import { DepotChart } from '@/features/inventory/DepotChart'
import { Movement } from '@/features/inventory/DepotHeader'
import { countPieces, stackValue } from '@/features/inventory/model'
import { PrivacyButton } from '@/features/inventory/PrivacyButton'
import { dayName, useDepotCurve } from '@/features/inventory/useDepotCurve'
import { cx } from '@/lib/cx'
import { formatCount, formatMoney, formatRoundMoney, formatSignedMoney } from '@/lib/format'
import { useAppState, useInventory } from '@/lib/queries'

const DAYS = 30
const STACK = ['-rotate-6', 'rotate-3', '-rotate-2']

export function DepotCard({ goTo }: Pick<ViewProps, 'goTo'>) {
  const account = useAppState().data?.account
  const { data, isError } = useInventory(!!account)
  if (account === null) return <ConnectCard onConnect={() => goTo('settings', 'steam')} />
  if (data?.items.length) return <Depot inventory={data} onOpen={() => goTo('inventory')} />
  if (data || isError) return <NoItems failed={isError} onOpen={() => goTo('inventory')} />
  return (
    <div role="status" aria-label="Dein Depot wird geladen">
      <Skeleton className="h-52 rounded-2xl!" />
    </div>
  )
}

function Depot({ inventory: { items, totalBestCents }, onOpen }: { inventory: Inventory; onOpen: () => void }) {
  const { shown, picker, picked, point } = useDepotCurve(totalBestCents, DAYS)
  const balance = useMemo(() => balanceOf(items), [items])
  const top = useMemo(() => [...items].sort((a, b) => (stackValue(b) ?? 0) - (stackValue(a) ?? 0)).slice(0, STACK.length), [items])
  const isPriced = items.some(({ bestSellCents }) => bestSellCents !== null)
  const facts = [
    { label: 'Skins', value: formatCount(countPieces(items)), tone: 'text-ink' },
    { label: 'Sofort weg für', value: balance.instantCents ? `≈ ${formatRoundMoney(balance.instantCents)}` : null, tone: 'own-money' },
    { label: 'Dein Gewinn', value: balance.gainCents === null ? null : formatSignedMoney(balance.gainCents), tone: cx('own-money', (balance.gainCents ?? 0) < 0 ? 'text-warn' : 'text-accent') },
  ].filter(({ value }) => value !== null)
  return (
    <Rise index={1} role="region" aria-label="Dein Depot">
      <Card className="overflow-hidden">
        <div className="flex items-start gap-3 px-5 pt-4 max-md:px-4">
          <div className="min-w-0 flex-1">
            <p className="label-mono flex h-4 items-center gap-0.5">
              {picked ? dayName(picked) : 'Dein Depot'}
              {picked?.estimated && ' · geschätzt'}
              <PrivacyButton />
            </p>
            <p className="money own-money mt-1 truncate text-[34px] leading-10 font-semibold tracking-tight max-md:text-3xl">
              {!isPriced ? 'unbekannt' : picked ? formatMoney(picked.cents) : <AnimatedMoney cents={totalBestCents} rolls />}
            </p>
            <p className="mt-1.5 flex h-6 items-center gap-1.5">
              {typeof point?.movedCents === 'number' ? (
                <Movement cents={point.movedCents} label={picked ? 'durch Preise' : 'heute'} />
              ) : (
                <span className="text-soft">{picked ? 'So viel war es etwa wert.' : 'Nach allen Gebühren'}</span>
              )}
            </p>
          </div>
          <span aria-hidden className="flex shrink-0 -space-x-6 pt-1 max-md:-space-x-7 max-[359px]:hidden">
            {top.map(({ assetId, item, ...owned }, index) => (
              <span key={assetId} className={cx('border-line bg-raised h-15 w-18 overflow-hidden rounded-xl border shadow-lg shadow-black/20 max-md:h-12 max-md:w-14', STACK[index])}>
                <ItemImage src={item.imageUrl} glow={item.rarityColor} decor={owned} className="size-full rounded-none!" />
              </span>
            ))}
          </span>
        </div>
        {shown.length > 1 && isPriced ? (
          <div className="-mt-6">
            <DepotChart points={shown} picker={picker} />
          </div>
        ) : (
          <div className="h-5" />
        )}
        <div className="border-line flex items-center gap-6 border-t py-2.5 pr-3 pl-5 max-md:gap-4 max-md:pl-4">
          <dl className="scroll-row flex min-w-0 flex-1 gap-6 max-md:gap-4">
            {facts.map(({ label, value, tone }) => (
              <div key={label} className="flex shrink-0 flex-col-reverse max-[359px]:nth-3:hidden">
                <dt className="text-dim text-[11px] leading-4">{label}</dt>
                <dd className={cx('money leading-5 font-semibold', tone)}>{value}</dd>
              </div>
            ))}
          </dl>
          <Button onClick={onOpen}>
            Inventar
            <ArrowRight className="size-3.5" aria-hidden />
          </Button>
        </div>
      </Card>
    </Rise>
  )
}

const Hero = ({ title, text, children }: { title: string; text: string; children: ReactNode }) => (
  <Rise index={1}>
    <Card className="relative isolate overflow-hidden px-6 py-7 max-md:px-5">
      <Dots className="text-accent -z-10 opacity-30 [mask-image:radial-gradient(70%_120%_at_90%_10%,#000,transparent)]" />
      <Boxes className="text-accent size-7" aria-hidden />
      <h2 className="mt-3 text-xl leading-7 font-semibold tracking-tight">{title}</h2>
      <p className="text-soft mt-1 mb-4 max-w-md">{text}</p>
      {children}
    </Card>
  </Rise>
)

const ConnectCard = ({ onConnect }: { onConnect: () => void }) => (
  <Hero title="Was ist dein Inventar wert?" text="Verbinde Steam. Dann siehst du für jeden Skin, was nach allen Gebühren übrig bleibt.">
    <Button variant="primary" onClick={onConnect}>
      <MarketMark id="steam" name="Steam" className="-ml-1.5" />
      Steam verbinden
    </Button>
  </Hero>
)

const NoItems = ({ failed, onOpen }: { failed: boolean; onOpen: () => void }) => (
  <Hero
    title={failed ? 'Dein Inventar fehlt gerade' : 'Dein Inventar ist leer'}
    text={failed ? 'Steam hat es nicht herausgegeben. Im Inventar steht, woran es liegt.' : 'Sobald Skins da sind, siehst du hier, was sie wert sind.'}
  >
    <Button variant="primary" onClick={onOpen}>
      Zum Inventar
    </Button>
  </Hero>
)
