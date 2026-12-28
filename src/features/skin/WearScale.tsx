import { motion } from 'motion/react'
import { Independent } from '@/components/ui/Motion'
import { cx } from '@/lib/cx'
import { possibleFloats, WEARS } from '@/lib/skins'

const percent = (value: number) => `${value * 100}%`

interface Mark {
  id: string
  value: number
}

export function WearScale({ limits, wear, marks }: {
  limits: { minFloat: number; maxFloat: number }
  wear: string | null
  marks: Mark[]
}) {
  return (
    <div aria-hidden className="relative pb-5">
      <div className="relative h-2">
        {WEARS.map((candidate) => {
          const possible = possibleFloats(candidate, limits)
          return (
            <span
              key={candidate.name}
              className="absolute inset-y-0 border-r-2 border-surface last:border-r-0"
              style={{ left: percent(candidate.from), width: percent(candidate.to - candidate.from) }}
            >
              <span className="bg-active absolute inset-0" />
              {possible && (
                <motion.span
                  className="absolute inset-y-0"
                  initial={false}
                  animate={{ backgroundColor: candidate.name === wear ? 'var(--color-accent)' : 'var(--color-mute)' }}
                  style={{
                    left: percent((possible.from - candidate.from) / (candidate.to - candidate.from)),
                    width: percent((possible.to - possible.from) / (candidate.to - candidate.from)),
                  }}
                />
              )}
              <span
                className={cx(
                  'absolute top-3.5 left-0 font-mono text-[10px] leading-4',
                  candidate.name === wear ? 'text-ink' : 'text-dim',
                )}
              >
                {candidate.short}
              </span>
            </span>
          )
        })}
        <Independent>
          {marks.map(({ id, value }) => (
            <motion.span
              key={id}
              initial={{ opacity: 0, scaleY: 0 }}
              animate={{ opacity: 1, scaleY: 1 }}
              className="absolute -inset-y-1 -ml-0.5 w-1 rounded-full border border-black bg-white"
              style={{ left: percent(value) }}
            />
          ))}
        </Independent>
      </div>
    </div>
  )
}
