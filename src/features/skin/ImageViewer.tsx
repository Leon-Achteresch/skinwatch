import { ZoomIn, ZoomOut } from 'lucide-react'
import { motion } from 'motion/react'
import { type KeyboardEvent, useRef, useState } from 'react'
import type { Skin } from '@/bindings/Skin'
import type { SkinVariant } from '@/bindings/SkinVariant'
import type { Decorated } from '@/components/ui/Decor'
import { Badge, ItemImage } from '@/components/ui/Display'
import { Landing } from '@/components/ui/Flight'
import { ActivePill, Independent } from '@/components/ui/Motion'
import { Dialog, DialogHeader } from '@/components/ui/Overlay'
import { Look } from '@/features/tryon/Look'
import { decorOptions, floatOf, type Piece, pieceOf } from '@/features/tryon/model'
import { cx } from '@/lib/cx'
import { wearNamed } from '@/lib/skins'
import { SkinStage } from './SkinStage'

const ZOOM = 2.4

interface ViewerProps {
  title: string
  piece: Piece
  skin: Skin | undefined
  current: SkinVariant
  siblings: SkinVariant[]
  solid: boolean
  own: boolean
  onChange: (piece: Piece) => void
  onClose: () => void
}

export const ImageViewer = ({ piece, ...props }: Omit<ViewerProps, 'piece'> & { piece: Piece | null }) => (
  <Dialog
    open={piece !== null}
    onClose={props.onClose}
    label={`Bild von ${props.current.item.name}`}
    className={props.solid ? 'h-[90%] w-[96vw]' : 'w-[min(920px,94vw)]'}
  >
    {piece && <Viewer piece={piece} {...props} />}
  </Dialog>
)

function Viewer({ title, piece, skin, current, siblings, solid, own, onChange, onClose }: ViewerProps) {
  const [failed, setFailed] = useState(false)
  const { imageUrl, name } = current.item
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.target instanceof HTMLInputElement) return
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key]
    const next = step && siblings[siblings.findIndex((variant) => variant.item.name === name) + step]
    if (!next) return
    event.preventDefault()
    onChange(pieceOf(next.item.name, null, piece.seed))
  }
  return (
    <div onKeyDown={onKeyDown} className="flex h-full flex-col">
      <DialogHeader title={name} onClose={onClose}>
        {own && <Badge tone="accent">Dein Exemplar</Badge>}
      </DialogHeader>
      {solid && !failed ? (
        <>
          <Landing className="bg-canvas min-h-0 flex-1">
            <SkinStage
              name={piece.name}
              options={{ float: String(floatOf(piece, skin?.details ?? null)), seed: String(piece.seed), ...decorOptions(piece) }}
              label={`${title} in 3D, drehen mit A und D`}
              picture={<ItemImage src={imageUrl} size="full" decor={piece} className="mx-auto size-full max-w-4xl bg-transparent! p-6 max-md:p-2" />}
              onError={() => setFailed(true)}
              className="size-full"
            />
          </Landing>
          {skin?.details && (
            <div className="border-line border-t px-4 py-3">
              <Look piece={piece} current={current} skin={{ ...skin, variants: siblings }} onChange={onChange} />
            </div>
          )}
        </>
      ) : (
        <>
          <Landing className={cx('w-full', solid ? 'min-h-0 flex-1' : 'aspect-[4/3] max-h-[62vh]')}>
            <Picture name={name} imageUrl={imageUrl} decor={piece} className="size-full" />
          </Landing>
          {siblings.length > 1 && (
            <div role="radiogroup" aria-label="Zustand im Bild" className="border-line grid auto-cols-fr grid-flow-col gap-1 border-t p-2">
              {siblings.map((variant) => {
                const active = variant.item.name === name
                const { name: label, short } = wearNamed(variant.wear) ?? { name: variant.item.name, short: '' }
                return (
                  <motion.button
                    key={variant.item.name}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    aria-label={label}
                    onClick={() => onChange(pieceOf(variant.item.name, null, piece.seed))}
                    whileTap={{ scale: 0.95 }}
                    className={cx('relative flex min-w-0 flex-col items-center rounded-xl p-1.5', active ? 'text-ink' : 'text-dim hover:text-ink')}
                  >
                    {active && <ActivePill id="viewer-wear" value={name} radius={12} />}
                    <ItemImage src={variant.item.imageUrl} className="relative h-16 w-full bg-transparent! max-md:h-12" />
                    <span className="relative font-mono text-[11px]">{short}</span>
                  </motion.button>
                )
              })}
            </div>
          )}
          <p className="text-dim border-line border-t px-4 py-2.5 text-xs">
            {solid && 'Die 3D-Ansicht ist gerade nicht erreichbar. '}
            Beispielbild von Steam. Es zeigt den Zustand grob in drei Stufen, nicht das einzelne Muster.
          </p>
        </>
      )}
    </div>
  )
}

function Picture({ name, imageUrl, decor, className }: { name: string; imageUrl: string | null; decor: Decorated; className: string }) {
  const [zoomed, setZoomed] = useState(false)
  const frame = useRef<HTMLDivElement>(null)
  const dragged = useRef(false)
  return (
    <div ref={frame} className={cx('bg-canvas relative overflow-hidden', className)}>
      <motion.button
        type="button"
        aria-label={zoomed ? 'Bild verkleinern' : 'Bild heranholen'}
        aria-pressed={zoomed}
        onPointerDown={() => (dragged.current = false)}
        onDragStart={() => (dragged.current = true)}
        onClick={({ detail }) => {
          if (detail === 0 || !dragged.current) setZoomed(!zoomed)
        }}
        drag={zoomed}
        dragConstraints={frame}
        dragElastic={0.08}
        animate={zoomed ? { scale: ZOOM } : { scale: 1, x: 0, y: 0 }}
        className={cx('absolute inset-0 flex items-center justify-center', zoomed ? 'cursor-grab! active:cursor-grabbing!' : 'cursor-zoom-in!')}
      >
        <Independent>
          <motion.span key={name} initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="absolute inset-0 flex">
            <ItemImage src={imageUrl} size="full" decor={decor} className="mx-auto size-full max-w-4xl rounded-none! bg-transparent! [&>img]:p-6 max-md:[&>img]:p-2" />
          </motion.span>
        </Independent>
      </motion.button>
      <span aria-hidden className="bg-surface/90 text-soft pointer-events-none absolute right-3 bottom-3 flex size-8 items-center justify-center rounded-full [&_svg]:size-4">
        {zoomed ? <ZoomOut /> : <ZoomIn />}
      </span>
    </div>
  )
}
