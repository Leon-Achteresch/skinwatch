import type { AreaScore } from '@/bindings/AreaScore'
import { Ring } from '@/components/ui/Effects'
import { cx } from '@/lib/cx'
import { AREAS, toneOf } from './model'

export const Grades = ({ areas, className }: { areas: AreaScore[]; className?: string }) => (
  <ul className={cx('flex gap-3', className)}>
    {areas.map(({ category, score }) => (
      <li key={category} className="flex min-w-0 flex-1 flex-col items-center gap-1.5">
        <Ring value={(score ?? 0) / 100} className="size-13">
          <span className={cx('money text-sm font-semibold', toneOf(score))}>{score === null ? '–' : Math.round(score)}</span>
        </Ring>
        <span className="text-dim max-w-full truncate text-[11px] leading-4">{AREAS[category]}</span>
      </li>
    ))}
  </ul>
)
