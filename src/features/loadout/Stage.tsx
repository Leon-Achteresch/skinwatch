import { ChevronLeft, ChevronRight, Plus, Repeat2, Store, Trash2 } from 'lucide-react'
import { motion } from 'motion/react'
import type { InventoryItem } from '@/bindings/InventoryItem'
import type { LoadoutSlot } from '@/bindings/LoadoutSlot'
import { Button, IconButton } from '@/components/ui/Button'
import { Badge } from '@/components/ui/Display'
import { Burst } from '@/components/ui/Effects'
import { AnimatedMoney } from '@/components/ui/Motion'
import { rarityName } from '@/features/compare/rarity'
import { WearScale } from '@/features/skin/WearScale'
import { useSkin } from '@/lib/queries'
import { possibleFloats, wearNamed } from '@/lib/skins'
import type { Choice } from './model'
import { Backdrop, PriceStatus, Showcase } from './Showcase'
import { BothSides } from './SideSwitch'
import { skinParts, slotName } from './slots'

const ANY_FLOAT = { minFloat: 0, maxFloat: 1 }
const float = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

interface StageProps {
  slot: LoadoutSlot
  choice: Choice | undefined
  both: boolean
  pieces: InventoryItem[]
  burst: number | null
  saving: boolean
  onPick: () => void
  onStep: ((direction: 1 | -1) => void) | null
  onOffers: (name: string) => void
  onRemove: () => void
}

export function Stage(props: StageProps) {
  const { slot, choice, both, burst, onStep } = props
  const name = slotName(slot)
  const color = choice?.item.rarityColor ?? null
  return (
    <section aria-label="Ausgewählter Platz" className="border-line bg-surface relative flex min-h-[340px] flex-1 flex-col overflow-hidden rounded-2xl border">
      <Backdrop color={color} />
      <header className="relative z-10 flex min-h-7 items-center gap-2 px-4 pt-4">
        <span className="text-soft font-medium">{name}</span>
        {both && (
          <span className="text-dim flex items-center gap-1.5 text-xs">
            <BothSides /> Beide Seiten
          </span>
        )}
        {onStep && (
          <span className="-my-1 -mr-2 ml-auto flex">
            <IconButton label="Vorheriger Skin" onClick={() => onStep(-1)}>
              <ChevronLeft />
            </IconButton>
            <IconButton label="Nächster Skin" onClick={() => onStep(1)}>
              <ChevronRight />
            </IconButton>
          </span>
        )}
      </header>
      <div className="@container relative min-h-28 flex-1 max-md:min-h-36">
        {choice && (
          <span
            aria-hidden
            className="absolute inset-0 flex items-center justify-center overflow-hidden leading-none font-extrabold tracking-[-0.06em] whitespace-nowrap text-ink/[0.045]"
            style={{ fontSize: `${Math.min(34, 150 / name.length)}cqw` }}
          >
            {name}
          </span>
        )}
        <Showcase id={choice?.item.name ?? name} imageUrl={choice?.item.imageUrl ?? null} slot={slot} className="absolute inset-x-3 -top-5 -bottom-6 [--decor-bottom:1.75rem]" />
        {burst !== null && <Burst key={burst} colors={[color ?? '#b8f03c', '#ffffff', '#b8f03c']} reach={150} />}
      </div>
      {choice ? <Filled key={choice.item.name} {...props} choice={choice} /> : <Empty onPick={props.onPick} />}
    </section>
  )
}

const Empty = ({ onPick }: { onPick: () => void }) => (
  <div className="relative space-y-3 p-4 text-center">
    <div>
      <h2 className="text-lg font-semibold tracking-tight">Noch nichts ausgewählt</h2>
      <p className="text-soft">Such dir etwas Schönes für diesen Platz aus.</p>
    </div>
    <Button variant="primary" className="w-full" onClick={onPick}>
      <Plus className="size-4" aria-hidden /> Skin wählen
    </Button>
  </div>
)

function Filled({ choice, pieces, saving, onPick, onOffers, onRemove }: StageProps & { choice: Choice }) {
  const { item, buy } = choice
  const { title } = skinParts(item.name)
  const rarity = rarityName(item)
  const { data } = useSkin(item.name)
  const wear = wearNamed(item.name.match(/\(([^()]+)\)$/)?.[1] ?? null)
  const details = data?.variants.some((variant) => variant.item.name === item.name) ? data.details : null
  const limits = details ?? ANY_FLOAT
  const range = wear && possibleFloats(wear, limits)
  const floats = pieces.flatMap(({ assetId, item: { name }, floatValue }) =>
    name === item.name && floatValue !== null ? [{ id: assetId, value: floatValue }] : [],
  )
  return (
    <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="relative space-y-3 p-4 pt-1">
      <div>
        <div className="flex items-end justify-between gap-4">
          <h2 className="min-w-0 text-[26px] leading-8 font-semibold tracking-tight max-md:text-[22px] max-md:leading-7">{title}</h2>
          <p className="money shrink-0 text-xl leading-8 font-semibold tracking-tight">
            {buy ? <AnimatedMoney cents={buy.lowCents} /> : <span className="text-soft text-[13px] font-medium">Preis unbekannt</span>}
          </p>
        </div>
        <PriceStatus {...choice} />
      </div>
      {(wear || rarity) && (
        <div>
          <p className="mb-2 flex items-center gap-2">
            {rarity && (
              <Badge>
                <span aria-hidden className="size-1.5 rounded-full" style={{ backgroundColor: item.rarityColor ?? undefined }} />
                {rarity}
              </Badge>
            )}
            <span className="text-soft flex-1">{wear?.name}</span>
            {range && (
              <span className="money text-dim">
                Float {float.format(range.from)} bis {float.format(range.to)}
              </span>
            )}
          </p>
          {wear && <WearScale limits={limits} wear={wear.name} marks={floats} />}
        </div>
      )}
      <div className="flex gap-2 max-[359px]:flex-wrap">
        <Button variant="primary" className="flex-1 px-2! max-[359px]:basis-full" onClick={onPick}>
          <Repeat2 className="size-4" aria-hidden /> Skin wechseln
        </Button>
        <Button className="flex-1 px-2!" onClick={() => onOffers(item.name)}>
          <Store className="size-4" aria-hidden /> Alle Angebote
        </Button>
        <IconButton label={`${title} herausnehmen`} disabled={saving} className="bg-raised size-8! touch:size-11!" onClick={onRemove}>
          <Trash2 />
        </IconButton>
      </div>
    </motion.div>
  )
}
