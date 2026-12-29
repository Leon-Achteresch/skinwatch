import { ArrowDownRight, ArrowUpRight, ClipboardPaste, Coins, Ellipsis, LockOpen, Minus, PackageCheck, RefreshCw } from 'lucide-react'
import { motion } from 'motion/react'
import { type ReactNode, useMemo, useState } from 'react'
import type { Inventory } from '@/bindings/Inventory'
import { Button, IconButton } from '@/components/ui/Button'
import { Segmented } from '@/components/ui/Controls'
import { Card } from '@/components/ui/Display'
import { AnimatedMoney, Reveal, Rise, Spin } from '@/components/ui/Motion'
import { ICON_FACE, Popup, PopupAction } from '@/components/ui/Popup'
import { cx } from '@/lib/cx'
import { formatAgo, formatCount, formatMoney, formatRoundMoney, formatShare, formatSignedMoney, formatTrend, splitName } from '@/lib/format'
import { usePlatform } from '@/lib/platform'
import { useDepot } from '@/lib/queries'
import { type Balance, balanceOf, type DepotPoint } from './depot'
import { DepotChart } from './DepotChart'
import { countPieces, hiddenText } from './model'
import { OwnInventoryButton } from './OwnInventoryButton'
import { PrivacyButton } from './PrivacyButton'
import { PurchaseDialog } from './PurchaseDialog'
import { dayName, useDepotCurve } from './useDepotCurve'

const RANGES = [
  { value: '30', label: '30 Tage' },
  { value: '90', label: '90 Tage' },
  { value: '365', label: '1 Jahr' },
] as const
type Range = (typeof RANGES)[number]['value']

const NOTEWORTHY_CENTS = 100

export function DepotHeader({ inventory, reloading, onReload, onImport, openItem }: {
  inventory: Inventory
  reloading: boolean
  onReload: () => void
  onImport: () => void
  openItem: (name: string) => void
}) {
  const { items, totalBestCents, hiddenCount, fetchedAt } = inventory
  const depot = useDepot().data
  const { desktop } = usePlatform()
  const [range, setRange] = useState<Range>('30')
  const [editing, setEditing] = useState(false)
  const balance = useMemo(() => balanceOf(items), [items])
  const recordedDays = depot?.days.length ?? 0
  const ranges = RANGES.filter((_, index) => index === 0 || recordedDays > Number(RANGES[index - 1]!.value))
  const { shown, picker, picked, point } = useDepotCurve(totalBestCents, ranges.length > 1 ? Number(range) : null)
  const unpriced = countPieces(items.filter((owned) => owned.marketable && owned.bestSellCents === null))
  const isPriced = !items.length || items.some((owned) => owned.bestSellCents !== null)
  const pieces = countPieces(items)
  const facts = [
    fetchedAt !== null && `Stand ${formatAgo(fetchedAt)}`,
    `${formatCount(pieces)} ${pieces === 1 ? 'Item' : 'Items'}`,
    unpriced > 0 && `${formatCount(unpriced)} ohne Preis`,
  ].filter(Boolean)
  const gone = depot?.gone ?? []
  const guessed = shown.some(({ estimated }) => estimated)

  return (
    <Rise className="px-5 pt-5 pb-3 max-md:px-4 max-md:pt-4" role="region" aria-label="Dein Depot">
      <Card className="overflow-hidden">
        <div className="relative flex max-desk:flex-col">
          <div className="relative z-10 flex w-[19rem] shrink-0 flex-col justify-center py-4 pl-5 max-desk:w-full max-desk:pr-5 max-desk:pb-0">
            <p className="label-mono flex h-4 items-center gap-0.5">
              {picked ? dayName(picked) : 'Dein Depot'}
              {picked?.estimated && ' · geschätzt'}
              <PrivacyButton />
            </p>
            <p className="money own-money mt-1.5 text-4xl leading-11 font-semibold tracking-tight max-md:text-3xl max-md:leading-9">
              {!isPriced ? 'unbekannt' : <AnimatedMoney cents={picked ? picked.cents : totalBestCents} rolls />}
            </p>
            <p className="mt-2 flex h-6 items-center gap-1.5">
              <Movements point={point} isToday={!picked} started={recordedDays > 1} />
            </p>
            <p className="text-dim money mt-2.5 text-[11px] leading-4" title="Alle Beträge nach Gebühren">
              {facts.join(' · ')}
            </p>
          </div>
          <div className="relative min-w-0 flex-1">
            {shown.length > 1 && isPriced ? <DepotChart points={shown} picker={picker} /> : <div className="desk:h-36" />}
            <div className="desk:right-22 absolute top-3 right-3 flex items-center gap-2 max-desk:top-1">
              {guessed && <span className="text-dim text-[11px]">gestrichelt = geschätzt</span>}
              {ranges.length > 1 && <Segmented label="Zeitraum" value={range} onChange={setRange} options={ranges.map((option) => ({ ...option }))} />}
            </div>
          </div>
          <div className="absolute top-3.5 right-3 z-20 flex items-center gap-0.5 max-desk:top-2 max-desk:right-1.5">
            <IconButton label="Inventar neu laden" onClick={onReload} disabled={reloading} aria-busy={reloading}>
              <Spin active={reloading}>
                <RefreshCw />
              </Spin>
            </IconButton>
            <Popup label="Mehr zum Inventar" title="Mehr" face={<Ellipsis aria-hidden />} faceClass={ICON_FACE} className="w-64 p-1.5!">
              {(close) => (
                <>
                  {!hiddenCount && (desktop ? (
                    <OwnInventoryButton look="action" onDone={close} />
                  ) : (
                    <PopupAction icon={<LockOpen aria-hidden />} onClick={() => { close(); onImport() }}>
                      Gesperrte Skins holen
                    </PopupAction>
                  ))}
                  <PopupAction icon={<ClipboardPaste aria-hidden />} onClick={() => { close(); onImport() }}>
                    Inventar selbst importieren
                  </PopupAction>
                  <PopupAction icon={<Coins aria-hidden />} onClick={() => { close(); setEditing(true) }}>
                    Kaufpreise eintragen
                  </PopupAction>
                </>
              )}
            </Popup>
          </div>
        </div>
        <Reveal show={hiddenCount > 0}>
          <Strip icon={<LockOpen className="text-soft size-4 shrink-0" aria-hidden />} text={hiddenText(hiddenCount)}>
            {desktop ? (
              <OwnInventoryButton look="short" variant="secondary" className="px-3!" />
            ) : (
              <Button className="px-3!" aria-label="Gesperrte Skins holen" onClick={onImport}>
                <span className="max-md:hidden">Gesperrte Skins holen</span>
                <span className="md:hidden">Holen</span>
              </Button>
            )}
          </Strip>
        </Reveal>
        <Reveal show={gone.length > 0}>
          <Strip
            icon={<PackageCheck className="text-warn size-4 shrink-0" aria-hidden />}
            text={
              <>
                {gone.length === 1 ? `${splitName(gone[0]!.item.name).title} ist nicht mehr da.` : `${gone.length} Skins sind nicht mehr da.`}
                <span className="text-soft"> Verkauft?</span>
              </>
            }
          >
            <Button className="px-3!" onClick={() => setEditing(true)}>
              Eintragen
            </Button>
          </Strip>
        </Reveal>
        {items.length > 0 && (
          <ul className="border-line divide-line grid border-t max-[359px]:divide-y min-[360px]:grid-cols-3 min-[360px]:divide-x">
            <InstantTile balance={balance} />
            <GainTile balance={balance} onEdit={() => setEditing(true)} />
            <LargestTile balance={balance} openItem={openItem} />
          </ul>
        )}
      </Card>
      <PurchaseDialog open={editing} items={items} gone={gone} settledCents={depot?.settledCents ?? null} onClose={() => setEditing(false)} />
    </Rise>
  )
}

const Strip = ({ icon, text, children }: { icon: ReactNode; text: ReactNode; children: ReactNode }) => (
  <div className="border-line flex items-center gap-2.5 border-t py-1.5 pr-3 pl-5 max-md:pl-4">
    {icon}
    <p className="money min-w-0 flex-1">{text}</p>
    {children}
  </div>
)

function Movements({ point, isToday, started }: { point: DepotPoint | undefined; isToday: boolean; started: boolean }) {
  if (!point || point.movedCents === null) {
    return isToday && point && !started ? <span className="text-soft">Dein Verlauf startet heute.</span> : null
  }
  const added = point.addedCents ?? 0
  return (
    <>
      <Movement cents={point.movedCents} label={isToday ? 'heute' : 'durch Preise'} />
      {Math.abs(added) >= NOTEWORTHY_CENTS && (
        <span className="text-soft money own-money text-[11px]">
          {formatSignedMoney(added)} {added > 0 ? 'neue Skins' : 'abgegeben'}
        </span>
      )}
    </>
  )
}

export function Movement({ cents, label }: { cents: number; label: string }) {
  const Icon = cents > 0 ? ArrowUpRight : cents < 0 ? ArrowDownRight : Minus
  return (
    <span
      className={cx(
        'money inline-flex h-6 items-center gap-1 rounded-full pr-2.5 pl-1.5 text-xs font-medium',
        cents > 0 ? 'bg-accent/12 text-accent' : cents < 0 ? 'bg-warn/12 text-warn' : 'bg-raised text-soft',
      )}
    >
      <Icon className="size-3.5" aria-hidden />
      <span className="own-money">{formatSignedMoney(cents)}</span>
      <span className="font-normal opacity-80">{label}</span>
    </span>
  )
}

function Tile({ label, value, extra, caveat, tone, own, note, onClick, hint }: {
  label: string
  value: string
  extra?: ReactNode
  caveat?: string | false
  tone?: string
  own?: boolean
  note: string
  onClick?: () => void
  hint?: string
}) {
  const content = (
    <>
      <span className="text-dim block truncate text-[11px] leading-4">{label}</span>
      <span className={cx('money flex min-w-0 items-center gap-x-1.5', caveat && 'max-desk:flex-wrap')}>
        <span className={cx('truncate text-[15px] leading-6 font-semibold max-md:text-sm', own && 'own-money', tone)}>{value}</span>
        <span className="contents max-md:hidden">{extra}</span>
        {caveat && <span className="text-dim shrink-0 text-[11px] leading-4 max-desk:w-full">{caveat}</span>}
      </span>
      <span className="sr-only">{note}</span>
    </>
  )
  const layout = 'block h-full w-full px-5 py-2.5 text-left max-md:px-3'
  return (
    <li className="min-w-0">
      {onClick ? (
        <motion.button type="button" title={[note, hint].filter(Boolean).join('. ')} onClick={onClick} whileTap={{ scale: 0.98 }} className={cx(layout, 'hover:bg-raised/60 transition-colors')}>
          {content}
        </motion.button>
      ) : (
        <div className={layout} title={own ? undefined : note}>
          {content}
        </div>
      )}
    </li>
  )
}

function InstantTile({ balance: { instantCents, patientCents, withoutBuyer } }: { balance: Balance }) {
  const less = `${formatMoney(patientCents - instantCents)} weniger als mit Geduld`
  return (
    <Tile
      label="Sofort verkaufen"
      value={instantCents ? `≈ ${formatRoundMoney(instantCents)}` : 'unbekannt'}
      own={!!instantCents}
      caveat={!!instantCents && withoutBuyer > 0 && `${formatCount(withoutBuyer)} ohne Käufer`}
      note={instantCents ? less : 'Kein Sofortkäufer bekannt'}
    />
  )
}

function GainTile({ balance, onEdit }: { balance: Balance; onEdit: () => void }) {
  const { gainCents, paidCents, withPrice, sellable } = balance
  const trend = gainCents !== null && paidCents > 0 ? formatTrend(Math.round((gainCents / paidCents) * 10_000)) : null
  return (
    <Tile
      label="Dein Gewinn"
      value={gainCents === null ? 'Eintragen' : formatSignedMoney(gainCents)}
      tone={gainCents === null ? undefined : gainCents < 0 ? 'text-warn' : 'text-accent'}
      own={gainCents !== null}
      extra={trend && <span className={cx('own-money text-[11px]', gainCents! < 0 ? 'text-warn' : 'text-accent')}>{trend}</span>}
      note={gainCents === null ? 'Was hast du bezahlt?' : `${formatCount(withPrice)} von ${formatCount(sellable)} eingetragen`}
      onClick={onEdit}
      hint="Kaufpreise ansehen und eintragen"
    />
  )
}

function LargestTile({ balance: { largest }, openItem }: { balance: Balance; openItem: (name: string) => void }) {
  if (!largest) return <Tile label="Größter Posten" value="unbekannt" note="Preise fehlen noch" />
  const { title, subtitle } = splitName(largest.item.name)
  return (
    <Tile
      label="Größter Posten"
      value={title}
      extra={<span className="text-dim shrink-0 text-[11px]">{formatShare(largest.share)}</span>}
      note={[title, subtitle].filter(Boolean).join(' · ')}
      onClick={() => openItem(largest.item.name)}
    />
  )
}
