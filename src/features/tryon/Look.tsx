import { Shuffle } from 'lucide-react'
import type { Skin } from '@/bindings/Skin'
import type { SkinVariant } from '@/bindings/SkinVariant'
import { IconButton } from '@/components/ui/Button'
import { TextInput } from '@/components/ui/Controls'
import { EditionPicker, PhasePicker } from '@/features/skin/Pickers'
import { WearScale } from '@/features/skin/WearScale'
import { floatOf, MAX_SEED, type Piece, withFloat } from './model'

const formatFloat = (value: number) => value.toLocaleString('de', { minimumFractionDigits: 3, maximumFractionDigits: 3 })

export function Look({ piece, current, skin, onChange }: {
  piece: Piece
  current: SkinVariant
  skin: Skin
  onChange: (piece: Piece) => void
}) {
  const { variants, details } = skin
  const float = floatOf(piece, details)
  const rename = (name: string) => onChange({ ...piece, name })
  const hasEditions = variants.some(({ edition }) => edition !== current.edition)
  const hasPhases = variants.some(({ edition, phase }) => edition === current.edition && phase !== current.phase)
  return (
    <div className="space-y-3">
      {hasEditions && <EditionPicker variants={variants} current={current} onSelect={rename} />}
      {hasPhases && <PhasePicker variants={variants} current={current} onSelect={rename} />}
      {details && current.wear && (
        <div className="flex items-start gap-5">
          <div className="min-w-0 flex-1">
            <p className="mb-2 flex justify-between gap-2">
              <span className="text-soft">Abnutzung</span>
              <span className="font-mono text-xs">{formatFloat(float)}</span>
            </p>
            <div className="has-focus-visible:outline-accent relative rounded has-focus-visible:outline-2 has-focus-visible:outline-offset-4">
              <WearScale limits={details} wear={current.wear} marks={[{ id: 'chosen', value: float }]} />
              <input
                type="range"
                aria-label="Abnutzung"
                aria-valuetext={`${formatFloat(float)}, ${current.wear}`}
                min={0}
                max={1}
                step={0.001}
                value={float}
                onChange={(event) => onChange(withFloat(piece, current, variants, details, Number(event.target.value)))}
                className="touch:-top-4 touch:h-11 absolute inset-x-0 -top-2 h-7 w-full appearance-none opacity-0 [&::-webkit-slider-thumb]:h-7 [&::-webkit-slider-thumb]:w-px [&::-webkit-slider-thumb]:appearance-none"
              />
            </div>
          </div>
          <div className="shrink-0">
            <p className="text-soft mb-1.5">Muster</p>
            <div className="flex items-center gap-1">
              <TextInput
                key={piece.seed}
                aria-label="Muster"
                className="money w-16!"
                inputMode="numeric"
                defaultValue={piece.seed}
                onBlur={(event) => {
                  const text = event.target.value.trim()
                  const seed = Math.round(Number(text))
                  if (text && seed >= 0 && seed <= MAX_SEED) onChange({ ...piece, seed })
                  else event.target.value = String(piece.seed)
                }}
                onKeyDown={(event) => event.key === 'Enter' && event.currentTarget.blur()}
              />
              <IconButton label="Zufälliges Muster" onClick={() => onChange({ ...piece, seed: 1 + Math.floor(Math.random() * MAX_SEED) })}>
                <Shuffle />
              </IconButton>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
