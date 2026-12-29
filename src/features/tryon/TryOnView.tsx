import { ArrowUpRight } from 'lucide-react'
import { motion } from 'motion/react'
import { useEffect, useState } from 'react'
import type { ViewProps } from '@/App'
import type { Skin } from '@/bindings/Skin'
import type { SkinVariant } from '@/bindings/SkinVariant'
import { Button } from '@/components/ui/Button'
import { ItemImage } from '@/components/ui/Display'
import { ActivePill, AnimatedMoney } from '@/components/ui/Motion'
import { skinParts } from '@/features/loadout/slots'
import { cx } from '@/lib/cx'
import { formatRoundMoney } from '@/lib/format'
import { useSkin } from '@/lib/queries'
import { Browser } from './Browser'
import { Look } from './Look'
import { type Outfit, type Piece, readOutfit, rememberOutfit, type Spot, SPOTS } from './model'
import { Stage } from './Stage'

export interface Worn {
  piece: Piece
  skin: Skin | undefined
  current: SkinVariant
}

function useWorn(piece: Piece): Worn {
  const { data } = useSkin(piece.name)
  const found = data?.variants.find(({ item }) => item.name === piece.name)
  const unknown = { name: piece.name, imageUrl: null, category: null, rarityColor: null }
  return {
    piece,
    skin: found && data,
    current: found ?? { item: unknown, wear: null, edition: 'normal', phase: null, buy: null },
  }
}

export function TryOnView({ openItem, covered }: ViewProps) {
  const [outfit, setOutfit] = useState(readOutfit)
  const [spot, setSpot] = useState<Spot>(outfit.held)
  const { pieces, held } = outfit
  const worn: Record<Spot, Worn> = {
    weapon: useWorn(pieces.weapon),
    knife: useWorn(pieces.knife),
    gloves: useWorn(pieces.gloves),
    agent: useWorn(pieces.agent),
  }
  useEffect(() => rememberOutfit(outfit), [outfit])

  const change = (update: (outfit: Outfit) => Outfit) => setOutfit(update)
  const show = (next: Spot) => {
    setSpot(next)
    if (next === 'weapon' || next === 'knife') change((current) => ({ ...current, held: next }))
  }
  const wear = (piece: Piece) => change((current) => ({ ...current, pieces: { ...current.pieces, [spot]: piece } }))
  const { skin, current, piece } = worn[spot]
  const places = [worn[held], worn.gloves, worn.agent]
  const prices = places.flatMap(({ current }) => current.buy?.lowCents ?? [])
  return (
    <div className="desk:h-full desk:flex-row flex flex-col">
      <section aria-label="Vorschau" className="max-desk:contents desk:min-h-0 flex min-w-0 flex-1 flex-col">
        <Stage chosen={worn[spot]} held={worn[held]} gloves={worn.gloves} agent={worn.agent} covered={covered} />
        <div className="border-line space-y-4 border-t p-4">
          <div role="radiogroup" aria-label="Was willst du wechseln?" className="grid grid-cols-4 gap-2">
            {SPOTS.map(({ id, label }) => (
              <Place key={id} id={id} label={label} worn={worn[id]} active={id === spot} onClick={() => show(id)} />
            ))}
          </div>
          <div className="flex flex-wrap items-start gap-x-8 gap-y-4">
            <div className="min-w-[min(260px,100%)] flex-1">
              {skin && <Look piece={piece} current={current} skin={skin} onChange={wear} />}
            </div>
            <div className="flex items-end justify-between gap-4 max-md:w-full">
              <div>
                <p className="text-soft">Zusammen ab</p>
                <p className="money text-2xl leading-8 font-semibold tracking-tight">
                  {prices.length ? <AnimatedMoney cents={prices.reduce((total, cents) => total + cents)} /> : '–'}
                </p>
                {prices.length < places.length && <p className="text-dim text-xs">Nicht jeder Preis ist bekannt</p>}
              </div>
              <Button onClick={() => openItem(piece.name)}>
                Angebote <ArrowUpRight className="size-3.5" aria-hidden />
              </Button>
            </div>
          </div>
        </div>
      </section>
      <aside aria-label="Skins" className="border-line desk:w-[380px] desk:shrink-0 desk:border-l flex min-h-0 flex-col max-desk:border-t">
        <Browser key={spot} spot={spot} piece={piece} beside={places.filter((place) => place !== worn[spot] && place !== worn.agent).map((place) => place.piece.name)} onPick={wear} />
      </aside>
    </div>
  )
}

function Place({ id, label, worn: { current, piece }, active, onClick }: {
  id: Spot
  label: string
  worn: Worn
  active: boolean
  onClick: () => void
}) {
  const { title, subtitle, wear } = skinParts(piece.name)
  const { item, buy } = current
  return (
    <motion.button
      type="button"
      role="radio"
      aria-checked={active}
      aria-label={`${label}: ${piece.name}`}
      onClick={onClick}
      whileTap={{ scale: 0.98 }}
      className={cx('border-line relative flex min-w-0 flex-col rounded-2xl border p-2.5 text-left', active ? 'text-ink' : 'hover:border-idle')}
    >
      {active && <ActivePill id="tryon-place" value={id} radius={15} />}
      <span className="text-dim relative text-[11px] leading-4">{label}</span>
      <ItemImage key={item.imageUrl} src={item.imageUrl} size="large" decor={piece} className="relative h-14 w-full bg-transparent! max-md:h-11" />
      <span className="relative mt-1 w-full truncate font-medium max-md:text-xs">{title}</span>
      <span className="text-dim relative w-full truncate text-[11px] leading-4 max-md:hidden">{[subtitle, wear].filter(Boolean).join(' · ')}</span>
      <span className="money relative text-[11px] leading-4">{buy ? formatRoundMoney(buy.lowCents) : '–'}</span>
    </motion.button>
  )
}
