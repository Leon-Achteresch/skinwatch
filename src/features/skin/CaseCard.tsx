import { PackageOpen } from 'lucide-react'
import type { CaseValue } from '@/bindings/CaseValue'
import { Card } from '@/components/ui/Display'
import { AnimatedMoney, Rise } from '@/components/ui/Motion'
import { cx } from '@/lib/cx'
import { formatMoney, formatSignedMoney } from '@/lib/format'

export function CaseCard({ value: { quantity, sellCents, keyCents, contentsCents } }: { value: CaseValue }) {
  const opening = contentsCents - keyCents
  const sellingWins = sellCents >= opening
  return (
    <Rise>
      <Card className="p-4">
        <h3 className="flex items-center gap-2 font-semibold">
          <PackageOpen className="text-soft size-4" aria-hidden /> Verkaufen oder öffnen?
        </h3>
        <dl className="mt-3 grid grid-cols-2 gap-2">
          <Way label="Verkaufen" cents={sellCents} note="sicher, pro Kiste" best={sellingWins} />
          <Way label="Öffnen" cents={opening} note="im Schnitt, mit Schlüssel" best={!sellingWins} />
        </dl>
        <p className="text-soft money mt-3">
          Ein Schlüssel kostet {formatMoney(keyCents)}. Der Inhalt bringt im Schnitt {formatMoney(contentsCents)}.
          {quantity > 1 && ` Deine ${quantity} Kisten bringen verkauft ${formatMoney(sellCents * quantity)}.`}
        </p>
        <p className="text-dim mt-1.5 text-[11px] leading-4">Durchschnitt, kein Versprechen. Öffnen ist Glücksspiel.</p>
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
