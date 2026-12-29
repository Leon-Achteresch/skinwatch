import { motion } from 'motion/react'
import { useState } from 'react'
import type { GrenadeKind } from '@/bindings/GrenadeKind'
import type { MatchDetails } from '@/bindings/MatchDetails'
import { Segmented } from '@/components/ui/Controls'
import { Card } from '@/components/ui/Display'
import { cx } from '@/lib/cx'
import { useMapPlace } from './maps'
import { clock, GRENADES, secondOf, sideOf } from './model'
import { PlayerPicker } from './PlayerPicker'
import { Radar } from './Radar'
import type { Start } from './replay/ReplayView'

type Layer = 'deaths' | 'kills' | 'grenades'

export const GRENADE_FILL: Record<GrenadeKind, string> = { smoke: 'bg-soft', flash: 'bg-ink', he: 'bg-accent', fire: 'bg-warn', decoy: 'bg-idle' }

interface Dot {
  key: string
  at: readonly number[]
  from: readonly number[] | null
  round: number
  tick: number
  player: number
  title: string
  tone: string
}

export function MapTab({ details, player, onShow, onWatch }: { details: MatchDetails; player: number | null; onShow: (player: number | null) => void; onWatch: (start: Start) => void }) {
  const { report } = details
  const below = useMapPlace(report.map)?.below ?? null
  const [layer, setLayer] = useState<Layer>('deaths')
  const [side, setSide] = useState<'all' | 't' | 'ct'>('all')
  const [level, setLevel] = useState<'upper' | 'lower'>('upper')
  const time = (round: number, tick: number) => `Runde ${round}, ${clock(secondOf(report.rounds[round - 1]!, tick))}`
  const dots: Dot[] =
    layer === 'grenades'
      ? report.grenades.map((grenade, index) => ({
          key: `g${index}`,
          at: grenade.to,
          from: grenade.from,
          round: grenade.round,
          tick: grenade.tick,
          player: grenade.player,
          title: `${GRENADES[grenade.kind]} von ${report.players[grenade.player]!.name}, ${time(grenade.round, grenade.tick)}`,
          tone: GRENADE_FILL[grenade.kind],
        }))
      : report.kills.flatMap((kill, index): Dot[] => {
          const who = layer === 'kills' ? kill.killer : kill.victim
          const at = layer === 'kills' ? kill.from : kill.at
          if (who === null || !at) return []
          const killer = kill.killer === null ? 'Umgebung' : report.players[kill.killer]!.name
          return [
            {
              key: `k${index}`,
              at,
              from: layer === 'kills' ? kill.at : kill.from,
              round: kill.round,
              tick: kill.tick,
              player: who,
              title: `${killer} tötet ${report.players[kill.victim]!.name} mit ${kill.weapon}, ${time(kill.round, kill.tick)}`,
              tone: layer === 'kills' ? 'bg-accent' : 'bg-warn',
            },
          ]
        })
  const shown = dots.filter(
    (dot) =>
      (player === null || dot.player === player) &&
      (side === 'all' || sideOf(report, dot.round, dot.player) === side) &&
      (below === null || dot.at[2]! < below === (level === 'lower')),
  )
  const [active, setActive] = useState<string | null>(null)
  const focused = shown.find(({ key }) => key === active)
  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-[1fr_18rem] lg:items-start">
      <Card className="p-3">
        <Radar map={below !== null && level === 'lower' ? `${report.map}_lower` : report.map} className="mx-auto w-full max-w-[min(100%,75vh)]">
          {(at) => (
            <>
              {focused?.from && <Line from={at(focused.from)} to={at(focused.at)} />}
              {shown.map((dot, index) => (
                <motion.button
                  key={dot.key}
                  type="button"
                  aria-label={`${dot.title}, in 3D ansehen`}
                  title={dot.title}
                  initial={{ scale: 0, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  whileHover={{ scale: 1.7 }}
                  transition={{ delay: Math.min(index * 0.006, 0.4) }}
                  onHoverStart={() => setActive(dot.key)}
                  onHoverEnd={() => setActive(null)}
                  onFocus={() => setActive(dot.key)}
                  onBlur={() => setActive(null)}
                  onClick={() => onWatch({ round: dot.round, tick: dot.tick, player: dot.player })}
                  className={cx('ring-canvas absolute -mt-1.5 -ml-1.5 size-3 rounded-full ring-2', dot.tone)}
                  style={at(dot.at)}
                />
              ))}
            </>
          )}
        </Radar>
      </Card>
      <Card className="space-y-4 p-4 max-lg:order-first">
        <PlayerPicker details={details} value={player} onChange={onShow} all />
        <span className="border-line flex w-fit rounded-full border">
          <Segmented
            label="Was zeigen"
            value={layer}
            onChange={setLayer}
            options={[
              { value: 'deaths', label: 'Tode' },
              { value: 'kills', label: 'Kills' },
              { value: 'grenades', label: 'Granaten' },
            ]}
          />
        </span>
        <span className="border-line flex w-fit rounded-full border">
          <Segmented
            label="Seite"
            value={side}
            onChange={setSide}
            options={[
              { value: 'all', label: 'Beide' },
              { value: 't', label: 'T' },
              { value: 'ct', label: 'CT' },
            ]}
          />
        </span>
        {below !== null && (
          <span className="border-line flex w-fit rounded-full border">
            <Segmented
              label="Ebene"
              value={level}
              onChange={setLevel}
              options={[
                { value: 'upper', label: 'Oben' },
                { value: 'lower', label: 'Unten' },
              ]}
            />
          </span>
        )}
        <p className="text-soft">{focused?.title ?? 'Tipp auf einen Punkt, um die Szene in 3D zu sehen.'}</p>
        {layer === 'grenades' && (
          <ul className="grid grid-cols-2 gap-1.5 text-xs">
            {(Object.keys(GRENADES) as GrenadeKind[]).map((kind) => (
              <li key={kind} className="flex items-center gap-2">
                <span className={cx('size-2.5 rounded-full', GRENADE_FILL[kind])} aria-hidden /> {GRENADES[kind]}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  )
}

export const Line = ({ from, to }: { from: { left: string; top: string }; to: { left: string; top: string } }) => (
  <svg aria-hidden className="text-ink pointer-events-none absolute inset-0 size-full">
    <motion.line initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} x1={from.left} y1={from.top} x2={to.left} y2={to.top} stroke="currentColor" strokeWidth={1.5} strokeDasharray="4 4" />
  </svg>
)
