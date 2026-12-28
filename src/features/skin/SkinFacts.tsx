import { Rotate3d } from 'lucide-react'
import type { InventoryItem } from '@/bindings/InventoryItem'
import type { Skin } from '@/bindings/Skin'
import type { SkinSource } from '@/bindings/SkinSource'
import type { SkinVariant } from '@/bindings/SkinVariant'
import { Button } from '@/components/ui/Button'
import { Badge, Card, ItemImage } from '@/components/ui/Display'
import { formatFloat } from '@/features/inventory/model'
import { formatMoney } from '@/lib/format'
import { possibleFloats, viewerUrl, wearNamed, WEARS } from '@/lib/skins'
import { patternOf } from './pattern'
import { WearScale } from './WearScale'

const short = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 3 })

const listOf = new Intl.ListFormat('de-DE', { type: 'conjunction' })

export function WearCard({ details, current, title, owned }: {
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
    <Card className="p-4">
      <h3 className="font-semibold">Zustand und Muster</h3>
      <div className="mt-3">
        <WearScale
          limits={details}
          wear={current.wear}
          marks={owned.flatMap(({ assetId, floatValue }) => (floatValue === null ? [] : [{ id: assetId, value: floatValue }]))}
        />
      </div>
      <dl className="mt-2 space-y-3">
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
    </Card>
  )
}

export function OwnedCard({ owned, onOpen }: { owned: InventoryItem[]; onOpen: (url: string) => void }) {
  return (
    <Card>
      <h3 className="px-4 pt-4 pb-2 font-semibold">{owned.length === 1 ? 'Dein Exemplar' : 'Deine Exemplare'}</h3>
      <ul className="divide-line divide-y">
        {owned.map(({ assetId, item, quantity, floatValue, paintSeed, inspectUrl, bestSellCents }) => (
          <li key={assetId} className="flex items-center gap-3 px-4 py-2.5">
            <ItemImage src={item.imageUrl} className="h-11 w-14" />
            <div className="min-w-0 flex-1">
              <p className="money font-medium">{floatValue === null ? `${quantity} Stück` : `Float ${formatFloat(floatValue)}`}</p>
              <p className="text-dim money text-[11px] leading-4">
                {[item.name.includes('StatTrak') && 'StatTrak™', item.name.startsWith('Souvenir') && 'Souvenir', wearNamed(item.name.match(/\(([^()]+)\)$/)?.[1] ?? null)?.name, paintSeed !== null && `Muster ${paintSeed}`]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            </div>
            {bestSellCents !== null && <span className="money font-medium">{formatMoney(bestSellCents)}</span>}
            {inspectUrl && (
              <Button className="px-2.5!" aria-label="In 3D ansehen" title="Genau dein Muster in 3D auf Skinport" onClick={() => onOpen(viewerUrl(inspectUrl))}>
                <Rotate3d className="size-4" aria-hidden /> 3D
              </Button>
            )}
          </li>
        ))}
      </ul>
    </Card>
  )
}

const SHOWN_SOURCES = 4

export function OriginCard({ details }: { details: NonNullable<Skin['details']> }) {
  const sources: [string, SkinSource[]][] = [
    ['Kollektion', details.collections],
    ['Kisten', details.crates],
  ]
  const filled = sources.filter(([, list]) => list.length > 0)
  if (!filled.length) return null
  return (
    <Card className="p-4">
      <h3 className="font-semibold">Herkunft</h3>
      {filled.map(([label, list]) => (
        <div key={label} className="mt-3">
          <p className="label-mono mb-1.5">{label}</p>
          <ul className="space-y-1.5">
            {list.slice(0, SHOWN_SOURCES).map(({ name, imageUrl }) => (
              <li key={name} className="flex items-center gap-2.5">
                <ItemImage src={imageUrl} className="size-8" />
                <span className="min-w-0 flex-1 truncate" title={name}>
                  {name}
                </span>
              </li>
            ))}
          </ul>
          {list.length > SHOWN_SOURCES && <p className="text-dim mt-1.5 text-xs">und {list.length - SHOWN_SOURCES} weitere</p>}
        </div>
      ))}
    </Card>
  )
}
