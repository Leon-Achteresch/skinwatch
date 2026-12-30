import { ArrowLeftRight, Bomb, Play, ThumbsUp, TrendingDown } from 'lucide-react'
import { motion } from 'motion/react'
import type { MatchDetails } from '@/bindings/MatchDetails'
import type { MatchRound } from '@/bindings/MatchRound'
import { Badge, Card } from '@/components/ui/Display'
import { OrderedRow } from '@/components/ui/Motion'
import { cx } from '@/lib/cx'
import { verdictOf } from './highlights'
import { BUYS, ENDS, SIDE_FILL, SIDE_NAMES, SIDE_TEXT, sideOf } from './model'

export function Rounds({ details, player, onWatch }: { details: MatchDetails; player: number | null; onWatch: (round: number) => void }) {
  return (
    <>
      <Course details={details} />
      <ol className="space-y-2">
        {details.report.rounds.map((round, index) => (
          <OrderedRow key={round.number} index={index}>
            <RoundRow details={details} round={round} player={player} onWatch={() => onWatch(round.number)} />
          </OrderedRow>
        ))}
      </ol>
    </>
  )
}

function Course({ details: { report, card } }: { details: MatchDetails }) {
  const points = report.rounds.map(({ score, number }) => ({ number, lead: card.team === 1 ? score[1] - score[0] : score[0] - score[1] }))
  const most = Math.max(4, ...points.map(({ lead }) => Math.abs(lead)))
  return (
    <Card className="p-5">
      <h3 className="font-semibold">Verlauf</h3>
      <p className="text-dim text-xs">{card.team === null ? 'Oben führt Team 1, unten Team 2.' : 'Oben führt dein Team, unten der Gegner.'} Jeder Balken ist eine Runde.</p>
      <div role="img" aria-label={`Endstand ${report.score[0]} zu ${report.score[1]}`} className="relative mt-3 flex h-28 items-center gap-0.5">
        <span className="bg-line absolute inset-x-0 top-1/2 h-px" />
        {points.map(({ number, lead }, index) => {
          const round = report.rounds[index]!
          return (
            <span key={number} className="relative h-full flex-1" title={`Runde ${number}, ${round.score[0]}:${round.score[1]}`}>
              <motion.span
                initial={{ height: 0 }}
                animate={{ height: `${Math.max(3, (Math.abs(lead) / most) * 48)}%` }}
                transition={{ delay: index * 0.015 }}
                className={cx('absolute inset-x-0 rounded-sm', lead >= 0 ? 'bottom-1/2' : 'top-1/2', SIDE_FILL[round.winner])}
              />
            </span>
          )
        })}
      </div>
    </Card>
  )
}

function RoundRow({ details: { report, card }, round, player, onWatch }: { details: MatchDetails; round: MatchRound; player: number | null; onWatch: () => void }) {
  const own = round.players.find((each) => each.player === player)
  const team = player === null ? null : report.players[player]!.team
  const isWon = team === null ? null : round.sides[team] === round.winner
  const value = (of: number) => round.players.filter((each) => report.players[each.player]!.team === of).reduce((sum, { equipment }) => sum + equipment, 0)
  const [one, two] = [value(0), value(1)]
  const kills = report.kills.filter((kill) => kill.round === round.number)
  const verdict = verdictOf(report, round, player)
  const isMe = player === card.me
  return (
    <article className="border-line bg-surface hover:border-idle relative grid grid-cols-[2.5rem_1fr_auto] items-center gap-3 overflow-hidden rounded-2xl border p-3 pl-4 max-md:gap-y-2 md:grid-cols-[2.5rem_1fr_12rem_8rem_8.5rem]">
      <span aria-hidden className={cx('absolute inset-y-0 left-0 w-1', isWon === null ? SIDE_FILL[round.winner] : isWon ? 'bg-accent' : 'bg-idle')} />
      <span className="money text-lg font-semibold">
        <button type="button" aria-label={`Runde ${round.number} in 3D ansehen`} onClick={onWatch} className="after:absolute after:inset-0">
          {round.number}
        </button>
      </span>
      <div className="min-w-0">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-medium">
          {isWon === null ? <span className={SIDE_TEXT[round.winner]}>{SIDE_NAMES[round.winner]} gewinnt</span> : isWon ? 'Gewonnen' : <span className="text-dim">Verloren</span>}
          {verdict.own === 'carried' && (
            <Badge tone="accent">
              <ThumbsUp className="size-3" aria-hidden /> {isMe ? 'Du hast getragen' : 'Hat getragen'}
            </Badge>
          )}
          {verdict.own === 'cost' && (
            <Badge tone="warn">
              <TrendingDown className="size-3" aria-hidden /> Hat gekostet
            </Badge>
          )}
          {verdict.isTurned && (
            <Badge title="Der Sieger lag schon klar hinten.">
              <ArrowLeftRight className="size-3" aria-hidden /> Gedreht
            </Badge>
          )}
        </p>
        <p className="money text-soft text-xs">
          {verdict.text}
          {verdict.by && isMe && <span className={verdict.by === 'me' ? 'text-accent' : 'text-warn'}>, {verdict.by === 'me' ? 'durch dich' : 'an dir'}</span>}
        </p>
      </div>
      <div className="flex flex-wrap gap-1 max-md:order-last max-md:col-span-3" aria-label={`${kills.length} Kills`}>
        {kills.map((kill) => (
          <span
            key={`${kill.tick}-${kill.victim}`}
            title={`${kill.killer === null ? 'Umgebung' : report.players[kill.killer]!.name} tötet ${report.players[kill.victim]!.name}, ${kill.weapon}`}
            className={cx(
              'size-3 rounded-full',
              kill.killer === null ? 'bg-idle' : SIDE_FILL[sideOf(report, round.number, kill.killer)],
              player !== null && (kill.killer === player || kill.victim === player) && 'ring-surface outline-ink ring-1 outline-2',
            )}
          />
        ))}
      </div>
      <div className="max-md:hidden" title={`Ausrüstung ${one} $ gegen ${two} $`}>
        <span aria-hidden className="flex h-1.5 overflow-hidden rounded-full">
          <span className={SIDE_FILL[round.sides[0]]} style={{ width: `${(one / Math.max(1, one + two)) * 100}%` }} />
          <span className={cx('flex-1', SIDE_FILL[round.sides[1]])} />
        </span>
        <span className="money text-dim mt-0.5 flex justify-between text-[11px]">
          <span>{one} $</span>
          <span>{two} $</span>
        </span>
      </div>
      <div className="money flex items-center justify-end gap-3 text-right text-xs">
        <div>
          <p className="flex items-center justify-end gap-1 font-semibold">
            {round.site && <Bomb className="text-dim size-3" aria-label={`Bombe auf ${round.site}`} />}
            {round.score[0]}:{round.score[1]}
          </p>
          <p className="text-dim whitespace-nowrap">{own ? `${BUYS[own.buy]}, ${own.kills} ${own.kills === 1 ? 'Kill' : 'Kills'}` : ENDS[round.reason]}</p>
        </div>
        <Play className="text-dim size-3.5 shrink-0 max-md:hidden" aria-hidden />
      </div>
    </article>
  )
}
