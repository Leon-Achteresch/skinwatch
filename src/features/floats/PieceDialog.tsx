import { ArrowUpRight } from 'lucide-react'
import { useState } from 'react'
import type { FloatPiece } from '@/bindings/FloatPiece'
import { Button } from '@/components/ui/Button'
import { Segmented } from '@/components/ui/Controls'
import { Badge, ItemImage } from '@/components/ui/Display'
import { Landing } from '@/components/ui/Flight'
import { Spinner } from '@/components/ui/Motion'
import { Dialog, DialogHeader } from '@/components/ui/Overlay'
import { SkinStage } from '@/features/skin/SkinStage'
import { decorOptions } from '@/features/tryon/model'
import { formatPayout } from '@/lib/format'
import { rarities } from './model'
import { Deal, exactFloat, StickerList } from './parts'

type View = 'solid' | 'photo'

const VIEWS: { value: View; label: string }[] = [
  { value: 'solid', label: '3D' },
  { value: 'photo', label: 'Foto von CSFloat' },
]

export const PieceDialog = ({ piece, onOpen, onClose }: { piece: FloatPiece | null; onOpen: (url: string) => void; onClose: () => void }) => (
  <Dialog open={piece !== null} onClose={onClose} label={`Exemplar von ${piece?.name ?? ''}`} className="w-[min(980px,96vw)]">
    {piece && <Details key={piece.id} piece={piece} onOpen={onOpen} onClose={onClose} />}
  </Dialog>
)

function Details({ piece, onOpen, onClose }: { piece: FloatPiece; onOpen: (url: string) => void; onClose: () => void }) {
  const { name, floatValue, paintSeed, photoUrl, imageUrl, priceCents, url } = piece
  const [view, setView] = useState<View>('solid')
  const [failed, setFailed] = useState<View[]>([])
  const possible = VIEWS.filter(({ value }) => !failed.includes(value) && (value === 'solid' || photoUrl !== null))
  const shown = possible.find(({ value }) => value === view)?.value ?? possible[0]?.value
  const fail = (broken: View) => setFailed((known) => [...known, broken])
  const picture = <ItemImage src={imageUrl} size="full" decor={piece} className="mx-auto size-full max-w-3xl bg-transparent! p-6 max-md:p-2" />
  return (
    <div className="flex flex-col">
      <DialogHeader title={name} onClose={onClose} />
      <div className="bg-canvas relative h-[min(52vh,460px)] max-md:h-[38vh]">
        <Landing className="size-full">
          {shown === 'solid' ? (
            <SkinStage
              name={name}
              options={{ float: String(floatValue), seed: String(paintSeed ?? 1), ...decorOptions(piece) }}
              label={`${name} in 3D, drehen mit A und D`}
              picture={picture}
              onError={() => fail('solid')}
              className="size-full"
            />
          ) : shown === 'photo' && photoUrl ? (
            <Photo src={photoUrl} name={name} onError={() => fail('photo')} />
          ) : (
            picture
          )}
        </Landing>
        {possible.length > 1 && (
          <div className="absolute top-3 right-3">
            <Segmented label="Ansicht" value={shown ?? 'solid'} options={possible} onChange={setView} />
          </div>
        )}
      </div>
      <div className="border-line flex flex-wrap items-start gap-x-8 gap-y-4 border-t p-4">
        <div className="min-w-0 flex-1 basis-72 space-y-3">
          <p className="money text-lg leading-6 font-semibold">Float {exactFloat(floatValue)}</p>
          <p className="flex flex-wrap gap-1.5">
            {paintSeed !== null && <Badge>Muster {paintSeed}</Badge>}
            {rarities(piece).map((text) => <Badge key={text} tone="accent">{text}</Badge>)}
          </p>
          <StickerList piece={piece} />
        </div>
        <div className="flex flex-col items-end gap-2 max-md:w-full max-md:flex-row max-md:items-center max-md:justify-between">
          <p className="money text-right max-md:text-left">
            <span className="block text-xl leading-7 font-semibold">{formatPayout(priceCents)}</span>
            <Deal piece={piece} />
          </p>
          <Button variant="primary" onClick={() => onOpen(url)}>
            Auf CSFloat öffnen <ArrowUpRight className="size-3.5" aria-hidden />
          </Button>
        </div>
      </div>
    </div>
  )
}

function Photo({ src, name, onError }: { src: string; name: string; onError: () => void }) {
  const [loaded, setLoaded] = useState(false)
  return (
    <>
      <img src={src} alt={`Foto von ${name}`} onLoad={() => setLoaded(true)} onError={onError} referrerPolicy="no-referrer" className="size-full object-contain p-6 max-md:p-2" />
      {!loaded && <Spinner className="absolute inset-0 m-auto size-5" />}
    </>
  )
}
