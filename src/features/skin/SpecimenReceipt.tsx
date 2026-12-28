import { ArrowUpRight, Sparkles, TriangleAlert } from 'lucide-react'
import { motion } from 'motion/react'
import type { InventoryItem } from '@/bindings/InventoryItem'
import { Button } from '@/components/ui/Button'
import { Skeleton } from '@/components/ui/Display'
import { Burst } from '@/components/ui/Effects'
import { AnimatedMoney } from '@/components/ui/Motion'
import { errorMessage } from '@/lib/api'
import { splitName } from '@/lib/format'
import { useSpecimen } from '@/lib/insights'
import { isAtLeast, receiptOf, specimenQuery } from './specimen'

const BLUE_LIST = 'https://csdb.gg/blue-gem/'
const NEEDS_AN_EXPERT = /^(Case Hardened|Heat Treated|Marble Fade)$/
const SPARKS = ['#b8f03c', '#ffffff', '#f5a524']

export function SpecimenReceipt({ owned, onOpen }: { owned: InventoryItem; onOpen: (url: string) => void }) {
  const specimen = useSpecimen(specimenQuery(owned, true))
  const { data } = specimen
  if (specimen.isError) {
    return (
      <p role="alert" className="text-soft flex items-center gap-2 py-1">
        <span className="min-w-0 flex-1">{errorMessage(specimen.error)}</span>
        <Button variant="ghost" onClick={() => void specimen.refetch()}>
          Erneut versuchen
        </Button>
      </p>
    )
  }
  if (!data) return <Skeleton className="h-32 rounded-xl" />
  return (
    <div className="border-line bg-canvas relative rounded-xl border px-3.5 py-3">
      <dl>
        {receiptOf(data, owned, true).map(({ label, note, amount }, index) => (
          <motion.div
            key={label}
            className="py-1"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0, transition: { delay: index * 0.09 } }}
          >
            <div className="flex items-baseline gap-2">
              <dt>{label}</dt>
              <span aria-hidden className="border-line min-w-4 flex-1 border-b border-dotted" />
              <dd className="money font-medium">{amount}</dd>
            </div>
            {note && <dd className="text-dim text-[11px] leading-4">{note}</dd>}
          </motion.div>
        ))}
        {data.valueCents !== null && (
          <div className="border-line relative mt-2 flex items-baseline gap-2 border-t border-dashed pt-2.5">
            <dt className="flex-1 font-semibold">Dein Exemplar, {isAtLeast(data) ? 'mindestens' : 'geschätzt'}</dt>
            <dd className={data.worthMore ? 'text-accent money text-[17px] font-semibold' : 'money text-[17px] font-semibold'}>
              <AnimatedMoney cents={data.valueCents} />
            </dd>
            {data.worthMore && <Burst colors={SPARKS} reach={70} />}
          </div>
        )}
      </dl>
      {data.worthMore && (
        <p className="bg-warn/10 text-warn mt-3 flex items-start gap-2 rounded-lg px-3 py-2">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          Nicht zum Normalpreis verkaufen. Vergleich vorher ähnliche Angebote.
        </p>
      )}
      {NEEDS_AN_EXPERT.test(splitName(owned.item.name).title) && (
        <p className="text-soft mt-3 flex flex-wrap items-center gap-2">
          <Sparkles className="text-warn size-4 shrink-0" aria-hidden />
          <span className="min-w-0 flex-1 basis-40">Seltene Muster können hier viel mehr wert sein. Schau vorher nach.</span>
          <Button className="px-3!" onClick={() => onOpen(BLUE_LIST)}>
            Liste öffnen <ArrowUpRight className="size-3.5" aria-hidden />
          </Button>
        </p>
      )}
    </div>
  )
}
