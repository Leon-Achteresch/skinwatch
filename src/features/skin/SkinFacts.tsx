import { ArrowUpRight, ExternalLink, PackageOpen, Ruler } from 'lucide-react'
import { motion } from 'motion/react'
import { useState } from 'react'
import type { Comparison } from '@/bindings/Comparison'
import type { InventoryItem } from '@/bindings/InventoryItem'
import type { Skin } from '@/bindings/Skin'
import type { SkinSource } from '@/bindings/SkinSource'
import type { SkinVariant } from '@/bindings/SkinVariant'
import { Button } from '@/components/ui/Button'
import { DetailRow } from '@/components/ui/Details'
import { Badge, Card, ItemImage, MarketMark } from '@/components/ui/Display'
import { Rise } from '@/components/ui/Motion'
import { formatFloat } from '@/features/inventory/model'
import { OwnPieceDialog } from '@/features/inventory/OwnPieceDialog'
import { Gain } from '@/features/inventory/PaidInput'
import { formatPayout } from '@/lib/format'
import { possibleFloats, wearNamed, WEARS } from '@/lib/skins'
import { patternOf } from './pattern'
import { useWorthMore } from './specimen'
import { WearScale } from './WearScale'

const short = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 3 })

const listOf = new Intl.ListFormat('de-DE', { type: 'conjunction' })

export function WearDetails({ details, current, title, owned }: {
  details: NonNullable<Skin['details']>
  current: SkinVariant
  title: string
  owned: InventoryItem[]
}) {
  const wear = wearNamed(current.wear)
  const range = wear && possibleFloats(wear, details)
  const missing = WEARS.filter((candidate) => !possibleFloats(candidate, details)).map(({ name }) => name)
  const pattern = patternOf(title)
  return (
    <DetailRow
      icon={<Ruler />}
      label="Zustand und Muster"
      value={[range && `Float ${short.format(range.from)} bis ${short.format(range.to)}`, pattern.matters && 'Muster zählt für den Preis'].filter(Boolean).join(' · ') || undefined}
    >
      <WearScale
        limits={details}
        wear={current.wear}
        marks={owned.flatMap(({ assetId, floatValue }) => (floatValue === null ? [] : [{ id: assetId, value: floatValue }]))}
      />
      <dl className="mt-3 space-y-4">
        {wear && range && (
          <div>
            <dt className="font-medium">
              {wear.name}: Float {short.format(range.from)} bis {short.format(range.to)}
            </dt>
            <dd className="text-soft">
              Der Float ist die Abnutzung. Kleiner heißt sauberer. Er ändert sich nie.
              {missing.length > 0 && ` ${listOf.format(missing)} gibt es hier nicht.`}
            </dd>
          </div>
        )}
        <div>
          <dt className="flex items-center gap-2 font-medium">
            Muster {pattern.matters && <Badge tone="accent">Zählt für den Preis</Badge>}
          </dt>
          <dd className="text-soft">{pattern.text}</dd>
        </div>
      </dl>
    </DetailRow>
  )
}

export function OwnedCard({ owned, openItem, onShowPlan }: { owned: InventoryItem[]; openItem: (name: string) => void; onShowPlan: () => void }) {
  const [viewing, setViewing] = useState<string | null>(null)
  return (
    <Card className="p-1.5">
      <h3 className="px-2.5 pt-2.5 pb-1.5 font-semibold">{owned.length === 1 ? 'Dein Exemplar' : 'Deine Exemplare'}</h3>
      <ul>
        {owned.map((copy) => (
          <OwnedRow key={copy.assetId} copy={copy} onView={() => setViewing(copy.assetId)} />
        ))}
      </ul>
      <OwnPieceDialog items={owned} stock={owned} assetId={viewing} onChange={setViewing} openItem={openItem} onShowPlan={onShowPlan} />
    </Card>
  )
}

function OwnedRow({ copy, onView }: { copy: InventoryItem; onView: () => void }) {
  const { item, assetId, quantity, marketable, floatValue, paintSeed, bestSellCents } = copy
  const isSpecial = useWorthMore(marketable && floatValue !== null ? copy : undefined)
  const what = floatValue === null ? `${quantity} Stück` : `Float ${formatFloat(floatValue)}`
  const facts = [
    item.name.includes('StatTrak') && 'StatTrak™',
    item.name.startsWith('Souvenir') && 'Souvenir',
    wearNamed(item.name.match(/\(([^()]+)\)$/)?.[1] ?? null)?.name,
    paintSeed !== null && `Muster ${paintSeed}`,
  ]
  return (
    <li data-piece={assetId}>
      <motion.button
        type="button"
        onClick={onView}
        whileTap={{ scale: 0.985 }}
        className="hover:bg-raised flex w-full items-center gap-3 rounded-xl p-2.5 text-left"
      >
        <span className="sr-only">Ansehen: </span>
        <ItemImage src={item.imageUrl} glow={item.rarityColor} decor={copy} className="h-14 w-18" />
        <span className="min-w-0 flex-1">
          <span className="money block font-medium">{what}</span>
          <span className="text-dim money block truncate text-[11px] leading-4">{facts.filter(Boolean).join(' · ')}</span>
          {isSpecial && <Badge tone="accent">Vermutlich mehr wert</Badge>}
        </span>
        <span className="money text-right">
          {bestSellCents !== null && <span className="block font-medium">{formatPayout(bestSellCents)}</span>}
          {bestSellCents !== null && quantity > 1 && <span className="text-dim block text-[11px] leading-4">je Stück</span>}
          <Gain owned={copy} />
        </span>
      </motion.button>
    </li>
  )
}

const STAGGERED = 9

export function OriginDetails({ details }: { details: NonNullable<Skin['details']> }) {
  const sources: [string, SkinSource[]][] = [
    ['Kollektion', details.collections],
    ['Kisten', details.crates],
  ]
  const filled = sources.filter(([, list]) => list.length > 0)
  const all = filled.flatMap(([, list]) => list)
  if (!all.length) return null
  return (
    <DetailRow icon={<PackageOpen />} label="Herkunft" value={all.length > 1 ? `${all[0]!.name} und ${all.length - 1} weitere` : all[0]!.name}>
      <div className="space-y-5">
        {filled.map(([label, list]) => (
          <section key={label} aria-label={label}>
            <p className="label-mono mb-2">{label}</p>
            <ul className="grid grid-cols-2 gap-2 md:grid-cols-3">
              {list.map(({ name, imageUrl }, index) => (
                <Rise key={name} index={Math.min(index, STAGGERED)} role="listitem" className="border-line flex min-w-0 flex-col items-center gap-2 rounded-xl border p-3 text-center">
                  <ItemImage src={imageUrl} className="h-16 w-full bg-transparent!" />
                  <span className="w-full truncate text-xs" title={name}>
                    {name}
                  </span>
                </Rise>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </DetailRow>
  )
}

export const LinkDetails = ({ links, onOpen }: { links: Comparison['links']; onOpen: (url: string) => void }) => (
  <DetailRow icon={<ExternalLink />} label="Selbst nachsehen" value={links.length === 1 ? `${links[0]!.marketName} zeigt uns keine Preise` : `${links.length} Seiten, die uns keine Preise zeigen`}>
    <ul className="grid grid-cols-2 gap-2">
      {links.map((link) => (
        <li key={link.marketId}>
          <Button className="w-full px-3!" onClick={() => onOpen(link.url)}>
            <MarketMark id={link.marketId} name={link.marketName} className="size-4!" />
            <span className="min-w-0 flex-1 truncate text-left">{link.marketName}</span>
            <ArrowUpRight className="text-dim size-3.5" aria-hidden />
          </Button>
        </li>
      ))}
    </ul>
  </DetailRow>
)
