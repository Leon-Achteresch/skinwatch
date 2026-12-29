import { ReceiptText, Rotate3d } from 'lucide-react'
import { useId, useState } from 'react'
import type { InventoryItem } from '@/bindings/InventoryItem'
import type { Skin } from '@/bindings/Skin'
import type { SkinSource } from '@/bindings/SkinSource'
import type { SkinVariant } from '@/bindings/SkinVariant'
import { Button } from '@/components/ui/Button'
import { NameTag } from '@/components/ui/Decor'
import { Badge, Card, ItemImage } from '@/components/ui/Display'
import { Reveal } from '@/components/ui/Motion'
import { formatFloat } from '@/features/inventory/model'
import { Gain, PaidInput } from '@/features/inventory/PaidInput'
import { ownPiece, type Piece } from '@/features/tryon/model'
import { formatPayout } from '@/lib/format'
import { useSpecimen } from '@/lib/insights'
import { possibleFloats, wearNamed, WEARS } from '@/lib/skins'
import { patternOf } from './pattern'
import { specimenQuery } from './specimen'
import { SpecimenReceipt } from './SpecimenReceipt'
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

interface OwnedProps {
  onView: ((piece: Piece) => void) | null
  onOpen: (url: string) => void
}

export const OwnedCard = ({ owned, ...props }: OwnedProps & { owned: InventoryItem[] }) => (
  <Card>
    <h3 className="px-4 pt-4 pb-2 font-semibold">{owned.length === 1 ? 'Dein Exemplar' : 'Deine Exemplare'}</h3>
    <ul className="divide-line divide-y">
      {owned.map((copy) => (
        <OwnedRow key={copy.assetId} copy={copy} {...props} />
      ))}
    </ul>
  </Card>
)

const stickersText = (stickers: InventoryItem['stickers']) => {
  const scraped = stickers.filter((sticker) => sticker.scraped).length
  return `${stickers.length} Sticker${scraped ? `, ${scraped} verkratzt` : ''}`
}

function OwnedRow({ copy, onView, onOpen }: OwnedProps & { copy: InventoryItem }) {
  const { item, quantity, floatValue, paintSeed, bestSellCents, stickers, marketable } = copy
  const [open, setOpen] = useState(false)
  const id = useId()
  const isSpecial = floatValue !== null && marketable
  const guess = useSpecimen(specimenQuery(copy, false), isSpecial).data
  const facts = [
    item.name.includes('StatTrak') && 'StatTrak™',
    item.name.startsWith('Souvenir') && 'Souvenir',
    wearNamed(item.name.match(/\(([^()]+)\)$/)?.[1] ?? null)?.name,
    paintSeed !== null && `Muster ${paintSeed}`,
  ]
  return (
    <li className="px-4 py-2.5">
      <div className="flex items-center gap-3">
        <ItemImage src={item.imageUrl} glow={item.rarityColor} decor={copy} className="h-14 w-18" />
        <div className="min-w-0 flex-1">
          <p className="money font-medium">{floatValue === null ? `${quantity} Stück` : `Float ${formatFloat(floatValue)}`}</p>
          <p className="text-dim money text-[11px] leading-4">{facts.filter(Boolean).join(' · ')}</p>
          {copy.nameTag && <NameTag text={copy.nameTag} className="mt-0.5" />}
          {stickers.length > 0 && (
            <p className="text-dim truncate text-[11px] leading-4" title={stickers.map(({ name }) => name).join('\n')}>
              {stickersText(stickers)}
            </p>
          )}
        </div>
        {bestSellCents !== null && (
          <span className="money text-right font-medium">
            {formatPayout(bestSellCents)}
            {quantity > 1 && <span className="text-dim block text-[11px] leading-4 font-normal">je Stück</span>}
          </span>
        )}
      </div>
      {marketable && (
        <div className="mt-2 flex items-center gap-2">
          <span className="text-soft">Bezahlt</span>
          <div className="w-28">
            <PaidInput owned={copy} />
          </div>
          <span className="ml-auto">
            <Gain owned={copy} />
          </span>
        </div>
      )}
      {floatValue !== null && (onView || isSpecial) && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {isSpecial && (
            <Button className="px-3!" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(!open)}>
              <ReceiptText className="size-3.5" aria-hidden /> {open ? 'Zuklappen' : 'Wert prüfen'}
            </Button>
          )}
          {onView && (
            <Button className="px-3!" aria-label="In 3D ansehen" title="Genau dein Muster in 3D" onClick={() => onView(ownPiece(copy))}>
              <Rotate3d className="size-4" aria-hidden /> 3D
            </Button>
          )}
          {guess?.worthMore && !open && <Badge tone="accent">Vermutlich mehr wert</Badge>}
        </div>
      )}
      <Reveal show={open}>
        <div id={id} className="pt-2.5">
          <SpecimenReceipt owned={copy} onOpen={onOpen} />
        </div>
      </Reveal>
    </li>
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
