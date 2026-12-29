import { Hand } from 'lucide-react'
import { useRef, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Segmented } from '@/components/ui/Controls'
import { ItemImage } from '@/components/ui/Display'
import { skinParts } from '@/features/loadout/slots'
import { SkinStage, type StageHandle } from '@/features/skin/SkinStage'
import { cx } from '@/lib/cx'
import { floatOf, type Look, sceneOf } from './model'
import type { Worn } from './TryOnView'

const LOOKS: { value: Look; label: string }[] = [
  { value: 'hand', label: 'Hand' },
  { value: 'agent', label: 'Agent' },
  { value: 'alone', label: 'Einzeln' },
]

interface StageProps {
  chosen: Worn
  held: Worn
  gloves: Worn
  agent: Worn
  covered?: boolean
}

const shown = ({ piece, skin }: Worn) => ({ ...piece, float: floatOf(piece, skin?.details ?? null) })

export function Stage({ chosen, held, gloves, agent, covered }: StageProps) {
  const viewer = useRef<StageHandle>(null)
  const [look, setLook] = useState<Look>('hand')
  const [live, setLive] = useState(false)
  const alone = look === 'alone'
  const main = alone ? chosen : held
  const { name, options } = sceneOf(look, shown(main), shown(gloves), agent.piece.name)
  const { title } = skinParts(main.piece.name)
  const picture = alone ? <Picture worn={chosen} className="block size-full p-6" /> : <Pictures held={held} gloves={gloves} agent={agent} />
  return (
    <div className="desk:min-h-0 desk:flex-1 bg-sidebar max-desk:sticky max-desk:top-0 max-desk:z-20 max-desk:aspect-[3/2] max-desk:max-h-[50vh] relative">
      <div className={cx('absolute inset-0', look === 'agent' && 'max-md:top-12')}>
        {covered ? (
          picture
        ) : (
          <SkinStage
            ref={viewer}
            name={name}
            options={options}
            label={look === 'hand' ? `${title} in 3D` : `${title} in 3D, drehen mit A und D`}
            picture={picture}
            className="size-full"
            onReady={setLive}
          />
        )}
      </div>
      <div className="pointer-events-none absolute inset-x-4 top-4 flex items-start justify-between gap-3 max-md:top-3">
        <div className="min-w-0">
          <h2 className="truncate text-xl leading-7 font-semibold tracking-tight max-md:text-base max-md:leading-5">{title}</h2>
          {!alone && <p className="text-soft truncate max-md:text-xs">mit {skinParts(gloves.piece.name).title}</p>}
        </div>
        {(live || look !== 'hand') && (
          <div className="pointer-events-auto shrink-0">
            <Segmented label="Ansicht" value={look} options={LOOKS} onChange={setLook} />
          </div>
        )}
      </div>
      {live && look === 'hand' && (
        <Button className="absolute! right-4 bottom-4 px-3!" onClick={() => viewer.current?.inspect()}>
          <Hand className="size-3.5" aria-hidden /> Inspizieren
        </Button>
      )}
    </div>
  )
}

const Pictures = ({ held, gloves, agent }: Pick<StageProps, 'held' | 'gloves' | 'agent'>) => (
  <div className="absolute inset-0 grid grid-cols-[1fr_1.8fr_1fr] items-end gap-2 p-6 max-md:p-3">
    <Picture worn={agent} className="h-4/5" />
    <Picture worn={held} className="h-full" />
    <Picture worn={gloves} className="h-3/5" />
  </div>
)

const Picture = ({ worn: { current, piece }, className }: { worn: Worn; className: string }) => (
  <span className={cx('min-w-0', className)}>
    <ItemImage key={current.item.imageUrl} src={current.item.imageUrl} size="full" decor={piece} className="size-full bg-transparent!" />
  </span>
)
