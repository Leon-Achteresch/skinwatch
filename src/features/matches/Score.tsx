import type { MatchCard } from '@/bindings/MatchCard'
import { cx } from '@/lib/cx'
import { outcomeOf, ownScore } from './model'

export const OUTCOMES = {
  won: { text: 'Gewonnen', tone: 'text-accent', bar: 'bg-accent' },
  lost: { text: 'Verloren', tone: 'text-warn', bar: 'bg-warn' },
  draw: { text: 'Unentschieden', tone: 'text-soft', bar: 'bg-idle' },
}

export function Score({ card }: { card: MatchCard }) {
  const [own, other] = ownScore(card)
  const outcome = outcomeOf(card)
  return (
    <span className={cx('money', outcome && OUTCOMES[outcome].tone)}>
      {own}:{other}
    </span>
  )
}
