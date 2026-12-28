import { Shield, Swords } from 'lucide-react'
import { motion } from 'motion/react'
import { useId } from 'react'
import type { Team } from '@/bindings/Team'
import { ActivePill } from '@/components/ui/Motion'
import { cx } from '@/lib/cx'
import { otherTeam, TEAMS } from './slots'

export const SIDES = {
  t: { icon: Swords, text: 'text-[#f2c078] light:text-[#8a5200]', dot: 'bg-[#e8a33d]', pill: 'bg-[#e8a33d]/20!', glow: '[background:radial-gradient(60%_100%_at_62%_0%,#e8a33d,transparent)]' },
  ct: { icon: Shield, text: 'text-[#8fbcff] light:text-[#1d5fc4]', dot: 'bg-[#5b9bff]', pill: 'bg-[#3b82f6]/25!', glow: '[background:radial-gradient(60%_100%_at_62%_0%,#3b82f6,transparent)]' },
}

export function SideSwitch({ value, filled, total, onChange }: {
  value: Team
  filled: Record<Team, number>
  total: number
  onChange: (team: Team) => void
}) {
  const pillId = useId()
  return (
    <div
      role="radiogroup"
      aria-label="Seite"
      onKeyDown={(event) => {
        if (!event.key.startsWith('Arrow')) return
        event.preventDefault()
        onChange(otherTeam(value))
        event.currentTarget.querySelector<HTMLElement>('[aria-checked="false"]')?.focus()
      }}
      className="border-line bg-surface flex rounded-full border p-1"
    >
      {TEAMS.map(({ value: team, label }) => {
        const active = team === value
        const { icon: Icon, text, pill } = SIDES[team]
        return (
          <button
            key={team}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={`${label}, ${filled[team]} von ${total} Plätzen belegt`}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(team)}
            className={cx('touch:h-11 relative flex h-7 flex-1 items-center justify-center gap-2 rounded-full px-3.5 font-medium whitespace-nowrap', active ? text : 'text-dim hover:text-ink')}
          >
            {active && <ActivePill id={pillId} value={value} className={pill} />}
            <motion.span
              key={String(active)}
              initial={active ? { rotate: -25, scale: 0.7 } : false}
              animate={{ rotate: 0, scale: 1 }}
              transition={{ type: 'spring', visualDuration: 0.4, bounce: 0.55 }}
              className="relative"
            >
              <Icon className="size-4" aria-hidden />
            </motion.span>
            <span className="relative">{label}</span>
            <span className="money relative text-xs opacity-70">{filled[team]}</span>
          </button>
        )
      })}
    </div>
  )
}

export const SideGlow = ({ team }: { team: Team }) =>
  TEAMS.map(({ value }) => (
    <motion.span
      key={value}
      aria-hidden
      initial={false}
      animate={{ opacity: value === team ? 0.13 : 0 }}
      transition={{ duration: 0.5 }}
      className={cx('pointer-events-none absolute inset-x-0 top-0 -z-10 h-72', SIDES[value].glow)}
    />
  ))

export function SideName({ team }: { team: Team }) {
  const { icon: Icon, text } = SIDES[team]
  return (
    <span className={cx('flex shrink-0 items-center gap-1.5 font-medium', text)}>
      <Icon className="size-3.5" aria-hidden />
      <span className="max-md:sr-only">{TEAMS.find(({ value }) => value === team)!.label}</span>
    </span>
  )
}

export const BothSides = () => (
  <span title="Auf beiden Seiten" className="flex shrink-0 gap-0.5">
    {TEAMS.map(({ value }) => (
      <span key={value} aria-hidden className={cx('size-1.5 rounded-full', SIDES[value].dot)} />
    ))}
  </span>
)
