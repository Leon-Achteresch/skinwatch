import { useState } from 'react'
import type { ShownSkin } from '@/bindings/ShownSkin'
import { ItemImage, ItemName } from '@/components/ui/Display'
import { Dialog, DialogHeader } from '@/components/ui/Overlay'
import { exactFloat, FloatBar } from '@/features/floats/parts'
import { SkinStage } from '@/features/skin/SkinStage'
import { cx } from '@/lib/cx'
import type { Skin } from '../decode'

export type Shelf = ReadonlyMap<Skin, ShownSkin>

export function SkinsDialog({ open, owner, skins, first, shelf, onClose }: { open: boolean; owner: string; skins: readonly Skin[]; first: Skin | null; shelf: Shelf; onClose: () => void }) {
  return (
    <Dialog open={open} onClose={onClose} label={`Skins von ${owner}`} className="w-[720px]">
      <DialogHeader title={`Skins von ${owner}`} onClose={onClose} />
      <Rack skins={skins} first={first} shelf={shelf} />
    </Dialog>
  )
}

function Rack({ skins, first, shelf }: { skins: readonly Skin[]; first: Skin | null; shelf: Shelf }) {
  const [chosen, setChosen] = useState(first && shelf.has(first) ? first : skins[0])
  const shown = chosen && shelf.get(chosen)
  if (!chosen || !shown) return null
  const { item } = shown
  return (
    <>
      <div className="bg-canvas relative h-[min(46vh,380px)] max-md:h-[34vh]">
        <SkinStage
          name={item.name}
          options={{ float: String(chosen.wear), seed: String(chosen.seed) }}
          label={`${item.name} in 3D, drehen mit A und D`}
          picture={<ItemImage src={item.imageUrl} size="large" glow={item.rarityColor} className="size-full bg-transparent!" />}
          className="size-full"
        />
      </div>
      <div className="space-y-4 p-4">
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
          <ItemName item={item} />
          <dl className="money flex items-center gap-6 text-xs">
            <div className="w-32">
              <dt className="text-dim">Float</dt>
              <dd className="mb-1.5 font-medium">{exactFloat(chosen.wear)}</dd>
              <FloatBar value={chosen.wear} />
            </div>
            <div className="self-start">
              <dt className="text-dim">Muster</dt>
              <dd className="font-medium">{chosen.seed}</dd>
            </div>
          </dl>
        </div>
        <ul className="scroll-row -mx-4 flex gap-2 px-4">
          {skins.map((skin) => {
            const { item: other } = shelf.get(skin)!
            return (
              <li key={`${skin.item}-${skin.paint}-${skin.seed}-${skin.wear}`} className="shrink-0">
                <button type="button" aria-pressed={skin === chosen} title={other.name} onClick={() => setChosen(skin)} className={cx('block rounded-xl border', skin === chosen ? 'border-accent' : 'border-line hover:border-idle')}>
                  <ItemImage src={other.imageUrl} glow={other.rarityColor} className="h-14 w-20 rounded-xl!" />
                </button>
              </li>
            )
          })}
        </ul>
      </div>
    </>
  )
}
