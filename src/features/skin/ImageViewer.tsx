import { Rotate3d, ZoomIn, ZoomOut } from 'lucide-react'
import { motion } from 'motion/react'
import { type KeyboardEvent, useRef, useState } from 'react'
import type { SkinVariant } from '@/bindings/SkinVariant'
import { Button } from '@/components/ui/Button'
import { ItemImage } from '@/components/ui/Display'
import { ActivePill, Independent } from '@/components/ui/Motion'
import { Dialog, DialogHeader } from '@/components/ui/Overlay'
import { cx } from '@/lib/cx'
import { wearNamed } from '@/lib/skins'

const ZOOM = 2.4

interface ViewerProps {
  title: string
  name: string
  imageUrl: string | null
  siblings: SkinVariant[]
  onSelect: (name: string) => void
  onOpenOwn: (() => void) | null
  onClose: () => void
}

export const ImageViewer = ({ open, ...props }: ViewerProps & { open: boolean }) => (
  <Dialog open={open} onClose={props.onClose} label={`Bild von ${props.name}`} className="w-[min(920px,94vw)]">
    <Viewer {...props} />
  </Dialog>
)

function Viewer({ title, name, imageUrl, siblings, onSelect, onOpenOwn, onClose }: ViewerProps) {
  const [zoomed, setZoomed] = useState(false)
  const frame = useRef<HTMLDivElement>(null)
  const dragged = useRef(false)
  const index = siblings.findIndex((variant) => variant.item.name === name)
  const wear = wearNamed(siblings[index]?.wear ?? null)
  const onKeyDown = (event: KeyboardEvent) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key]
    const next = step && siblings[index + step]
    if (!next) return
    event.preventDefault()
    onSelect(next.item.name)
  }
  return (
    <div onKeyDown={onKeyDown}>
      <DialogHeader title={wear ? `${title}, ${wear.name}` : title} onClose={onClose} />
      <div ref={frame} className="bg-canvas relative aspect-[4/3] max-h-[62vh] w-full overflow-hidden">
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
              <ItemImage src={imageUrl} size="full" className="size-full rounded-none! bg-transparent! [&_img]:p-6 max-md:[&_img]:p-2" />
            </motion.span>
          </Independent>
        </motion.button>
        <span aria-hidden className="bg-surface/90 text-soft pointer-events-none absolute right-3 bottom-3 flex size-8 items-center justify-center rounded-full [&_svg]:size-4">
          {zoomed ? <ZoomOut /> : <ZoomIn />}
        </span>
      </div>
      {siblings.length > 1 && (
        <div role="radiogroup" aria-label="Zustand im Bild" className="border-line grid auto-cols-fr grid-flow-col gap-1 border-t p-2">
          {siblings.map((variant) => {
            const active = variant.item.name === name
            const own = wearNamed(variant.wear)
            return (
              <motion.button
                key={variant.item.name}
                type="button"
                role="radio"
                aria-checked={active}
                aria-label={own?.name ?? variant.item.name}
                onClick={() => onSelect(variant.item.name)}
                whileTap={{ scale: 0.95 }}
                className={cx('relative flex min-w-0 flex-col items-center rounded-xl p-1.5', active ? 'text-ink' : 'text-dim hover:text-ink')}
              >
                {active && <ActivePill id="viewer-wear" value={name} radius={12} />}
                <ItemImage src={variant.item.imageUrl} className="relative h-16 w-full bg-transparent! max-md:h-12" />
                <span className="relative font-mono text-[11px]">{own?.short}</span>
              </motion.button>
            )
          })}
        </div>
      )}
      <div className="border-line flex flex-wrap items-center gap-x-4 gap-y-2 border-t px-4 py-2.5">
        <p className="text-dim min-w-52 flex-1 text-xs">Beispielbild von Steam. Es zeigt den Zustand grob in drei Stufen, nicht das einzelne Muster.</p>
        {onOpenOwn && (
          <Button variant="primary" onClick={onOpenOwn}>
            <Rotate3d className="size-4" aria-hidden /> Dein Exemplar in 3D
          </Button>
        )}
      </div>
    </div>
  )
}
