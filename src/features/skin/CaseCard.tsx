import { PackageOpen } from 'lucide-react'
import type { CaseReturn } from '@/bindings/CaseReturn'
import { Fold } from '@/components/ui/Details'
import { Card } from '@/components/ui/Display'
import { AnimatedMoney, Rise } from '@/components/ui/Motion'
import { missingOnSteam, PriceBar } from '@/components/ui/PriceBar'
import { roiOf } from '@/features/cases/model'
import { ReturnBar } from '@/features/cases/ReturnBar'
import { cx } from '@/lib/cx'
import { formatMoney, formatShare, formatSignedMoney, formatTrend } from '@/lib/format'

const TIERS = ['Blau', 'Lila', 'Pink', 'Rot', 'Messer und Handschuhe']

export function CaseCard({ value }: { value: CaseReturn }) {
  const { quantity, caseCents, sellCents, keyCents, contentsCents, winChance, tiers, otherPrices } = value
  const opening = contentsCents - keyCents
  const sellingWins = sellCents >= opening
  const roi = roiOf(value)
  return (
    <Rise>
      <Card className="p-4">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <h3 className="flex flex-1 items-center gap-2 font-semibold whitespace-nowrap">
            <PackageOpen className="text-soft size-4" aria-hidden /> {quantity ? 'Verkaufen oder öffnen?' : 'Kaufen und öffnen?'}
          </h3>
          <PriceBar>
            <p>Durchschnitt, kein Versprechen. Öffnen ist Glücksspiel.</p>
            {otherPrices > 0 && <p>{missingOnSteam(otherPrices)}</p>}
          </PriceBar>
        </div>
        {quantity > 0 && (
          <dl className="mt-3 grid grid-cols-2 gap-2">
            <Way label="Verkaufen" cents={sellCents} note="sicher, pro Kiste" best={sellingWins} />
            <Way label="Öffnen" cents={opening} note="im Schnitt, mit Schlüssel" best={!sellingWins} />
          </dl>
        )}
        <p className="money mt-4 flex items-baseline justify-between gap-3">
          <span className="text-soft">Rendite beim Öffnen</span>
          <span className={cx('text-xl leading-6 font-semibold', roi > 0 && 'text-accent')}>{formatTrend(roi * 10_000)}</span>
        </p>
        <ReturnBar value={value} className="mt-2 h-2.5" />
        <p className="text-soft money mt-2">
          Gewinn gibt es bei {formatShare(winChance)} der Kisten.
          {quantity > 1 && ` Deine ${quantity} Kisten bringen verkauft ${formatMoney(sellCents * quantity)}.`}
        </p>
        <Fold label="Was ist drin?" className="border-line -mx-2 mt-3 -mb-2 border-t pt-2">
          <div className="px-2 pt-1 pb-2">
            <table className="money w-full">
              <thead className="label-mono">
                <tr className="text-right [&>th]:pb-1 [&>th]:font-normal">
                  <th scope="col" className="text-left">
                    Inhalt
                  </th>
                  <th scope="col">Chance</th>
                  <th scope="col">Im Schnitt</th>
                </tr>
              </thead>
              <tbody className="divide-line divide-y">
                {tiers.map(({ color, chance, averageCents }, place) => (
                  <tr key={color} className="text-right [&>*]:py-1.5">
                    <th scope="row" className="text-left font-normal">
                      <span className="flex items-center gap-2">
                        <span aria-hidden className="size-2.5 shrink-0 rounded-[3px]" style={{ backgroundColor: color }} />
                        {TIERS[place]}
                      </span>
                    </th>
                    <td className="text-soft">{formatShare(chance)}</td>
                    <td className="font-medium">{formatMoney(averageCents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="text-dim money mt-2 text-[11px] leading-4">
              Kiste {formatMoney(caseCents)} und Schlüssel {formatMoney(keyCents)}. Im Schnitt kommen {formatMoney(contentsCents)} zurück.
            </p>
          </div>
        </Fold>
      </Card>
    </Rise>
  )
}

const Way = ({ label, cents, note, best }: { label: string; cents: number; note: string; best: boolean }) => (
  <div className={cx('rounded-xl border p-3', best ? 'border-accent/60 bg-accent/5' : 'border-line')}>
    <dt className={cx('text-xs font-medium', best ? 'text-accent' : 'text-soft')}>{label}</dt>
    <dd className="money mt-1 text-lg leading-6 font-semibold">
      <AnimatedMoney cents={cents} format={formatSignedMoney} />
    </dd>
    <dd className="text-dim text-[11px] leading-4">{note}</dd>
  </div>
)
