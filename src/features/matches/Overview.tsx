import {
  Backpack, ChevronDown, CircleX, Crosshair, EyeOff, Footprints, Hourglass, Info, type LucideIcon, Play, RefreshCw, Repeat2, ScanEye, Sparkles, Sun, Swords, ThumbsDown, ThumbsUp, TrendingDown, Trophy, UserRound, UsersRound, Zap,
} from 'lucide-react'
import { motion } from 'motion/react'
import { lazy, type ReactNode, Suspense, useMemo, useState } from 'react'
import type { Area } from '@/bindings/Area'
import type { MatchDetails } from '@/bindings/MatchDetails'
import type { MatchPlayer } from '@/bindings/MatchPlayer'
import type { MatchReport } from '@/bindings/MatchReport'
import type { MomentKind } from '@/bindings/MomentKind'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Display'
import { OrderedRow, Reveal, Rise } from '@/components/ui/Motion'
import { dayLabel } from '@/features/alerts/logic'
import { cx } from '@/lib/cx'
import { ClipMap } from './ClipMap'
import { Grades } from './Grades'
import { bestRound, type Clip, mistakesOf, notesOf, type Pattern, patternsOf, percent } from './highlights'
import { clock, deathsOf, decimal, killsOf, measured, secondOf, SIDE_NAMES, SIDE_TEXT, signed } from './model'

const WeaponIcon = lazy(() => import('./replay/hud/Hud').then((module) => ({ default: module.WeaponIcon })))
const Feed = lazy(() => import('./replay/hud/Hud').then((module) => ({ default: module.Feed })))

export type PlayClips = (kind: 'good' | 'bad', clips: readonly Clip[], at?: number) => void

const FIRST_ROWS = 4
const ICONS: Partial<Record<MomentKind, LucideIcon>> = {
  blindedByMate: EyeOff, reloadDeath: RefreshCw, lostAdvantage: TrendingDown, overpeek: ScanEye, untradedAlone: UserRound, openingDeath: Swords, movingShots: Footprints, slowReaction: Hourglass, highCrosshair: Crosshair,
  blindDeath: Sun, unusedUtility: Backpack, teamFlash: Zap, missedTrade: UsersRound,
}
const SHAPES: readonly (readonly string[])[] = [
  [],
  ['lg:col-span-4 lg:min-h-64'],
  ['lg:col-span-2 lg:min-h-64', 'lg:col-span-2'],
  ['lg:col-span-2 lg:min-h-64', '', ''],
  ['lg:col-span-2 lg:row-span-2', 'lg:col-span-2', '', ''],
  ['lg:col-span-2 lg:row-span-2', '', '', '', ''],
]
const CHANCE = 'So viel stieg die Chance, diese Runde zu gewinnen.'
const COST = 'Schätzung aus Spielerzahl, Bombe und Ausrüstung. Position und Zeit zählen nicht mit.'

const Heading = ({ title, hint, children }: { title: string; hint?: string; children?: ReactNode }) => (
  <div className="flex min-h-8 items-center gap-2">
    <h3 className="text-[15px] font-semibold">{title}</h3>
    {hint && (
      <span title={hint} className="text-dim">
        <Info className="size-3.5" aria-label={hint} />
      </span>
    )}
    <span className="ml-auto flex">{children}</span>
  </div>
)

export function Overview({ details, shown, highlights, onShow, onPlay }: {
  details: MatchDetails
  shown: number | null
  highlights: readonly Clip[]
  onShow: (player: number) => void
  onPlay: PlayClips
}) {
  const { report, card } = details
  const mistakes = useMemo(() => (shown === null ? [] : mistakesOf(details, shown)), [details, shown])
  const patterns = useMemo(() => (shown === null ? [] : patternsOf(details, shown, mistakes)), [details, shown, mistakes])
  const selected = shown === null ? null : report.players[shown]
  const goal = patterns[0] ? null : (shown === card.me ? details.training?.focus[0] : undefined)
  return (
    <>
      {shown !== null && shown === card.me && <Summary details={details} />}
      <Highlights details={details} clips={highlights} player={shown} onPlay={onPlay} />
      {shown !== null && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-[1fr_20rem] lg:items-start">
          <div className="grid gap-4 max-lg:order-first empty:hidden lg:col-start-2 lg:row-start-1">
            {patterns[0] ? <Resolution text={patterns[0].better} pattern={patterns[0]} onPlay={onPlay} /> : goal && <Resolution text={goal.drills[0] ?? goal.label} />}
            {patterns.length > 0 && <Patterns patterns={patterns} onPlay={onPlay} />}
          </div>
          <Costs clips={mistakes} details={details} onPlay={onPlay} />
        </div>
      )}
      <Review details={details} onPlay={onPlay} />
      {(card.team === 1 ? [1, 0] : [0, 1]).map((team) => (
        <Scoreboard key={team} details={details} team={team} shown={shown} onShow={onShow} />
      ))}
      {selected && <PlayerCard details={details} player={selected} index={shown!} />}
    </>
  )
}

const proofOf = ({ measures }: Area, way: 1 | -1) => {
  const measure = measures.filter(({ value, score }) => value !== null && score !== null).sort((one, two) => way * (two.score! - one.score!))[0]
  return measure ? `${measure.label}: ${measured(measure.value, measure.unit)}, üblich ${measured(measure.usual, measure.unit)}` : null
}

function Summary({ details: { report, card, training } }: { details: MatchDetails }) {
  const [isOpen, setOpen] = useState(false)
  const known = (training?.areas ?? []).filter(({ score }) => score !== null).sort((one, two) => two.score! - one.score!)
  const [best, worst] = [known[0], known.at(-1)]
  const { impact } = report.players[card.me!]!.stats
  const rank = report.players.filter(({ stats }) => stats.impact > impact).length + 1
  const tiles = [
    ...(best && worst && best !== worst
      ? [
          { icon: ThumbsUp, tone: 'text-accent', label: 'Deine Stärke', value: best.label, text: proofOf(best, 1) },
          { icon: ThumbsDown, tone: 'text-warn', label: 'Deine Schwäche', value: worst.label, text: proofOf(worst, -1) },
        ]
      : []),
    { icon: Trophy, tone: impact < 0 ? 'text-warn' : 'text-accent', label: 'Deine Wirkung', value: `Platz ${rank} von ${report.players.length}`, text: `Siegchance pro Runde: ${signed(impact)} %` },
  ]
  return (
    <Card className="overflow-hidden">
      <dl className="bg-line grid grid-cols-2 gap-px md:flex">
        {tiles.map(({ icon: Icon, tone, label, value, text }) => (
          <div key={label} className="bg-surface flex min-w-0 flex-1 gap-3 p-4 max-md:flex-col max-md:gap-1.5 max-md:p-3.5">
            <Icon className={cx('mt-0.5 size-4.5 shrink-0', tone)} aria-hidden />
            <div className="min-w-0">
              <dt className="text-dim text-xs">{label}</dt>
              <dd className="mt-0.5">
                <span className={cx('block text-[17px] leading-6 font-semibold tracking-tight max-md:text-[15px] max-md:leading-5', tone)}>{value}</span>
                {text && <span className="money text-soft mt-0.5 block text-xs">{text}</span>}
              </dd>
            </div>
          </div>
        ))}
        {card.areas.length > 0 && (
          <div className="bg-surface flex items-center justify-center px-4 py-2.5 max-md:px-0">
            <Button variant="ghost" aria-expanded={isOpen} onClick={() => setOpen(!isOpen)}>
              Alle Noten <ChevronDown className={cx('size-4 transition-transform', isOpen && 'rotate-180')} aria-hidden />
            </Button>
          </div>
        )}
      </dl>
      <Reveal show={isOpen}>
        <div className="border-line border-t p-5">
          <Grades areas={card.areas} className="mx-auto max-w-150" />
        </div>
      </Reveal>
    </Card>
  )
}

function Highlights({ details: { report, card }, clips, player, onPlay }: { details: MatchDetails; clips: readonly Clip[]; player: number | null; onPlay: PlayClips }) {
  if (!clips.length) {
    const best = player === null ? null : bestRound(report, player)
    return (
      <Card className="flex items-center gap-3 p-4">
        <Trophy className="text-dim size-5 shrink-0" aria-hidden />
        <p className="text-soft">
          Kein Highlight in diesem Match.{best && best.kills > 0 && ` ${player === card.me ? 'Deine beste' : 'Beste'} Runde: Runde ${best.number} mit ${killsOf(best.kills)}.`}
        </p>
      </Card>
    )
  }
  const shapes = SHAPES[clips.length]!
  return (
    <section>
      <Heading title="Highlights">
        <Button variant="ghost" className="-mr-3" onClick={() => onPlay('good', clips)}>
          <Play className="size-4" aria-hidden /> Alle ansehen
        </Button>
      </Heading>
      <ul className="scroll-row mt-2 flex snap-x gap-3 max-lg:-mx-4 max-lg:scroll-px-4 max-lg:px-4 lg:grid lg:grid-cols-4">
        {clips.map((clip, index) => (
          <li key={`${clip.player}-${clip.round}-${clip.tick}`} className={cx('flex max-lg:w-72 max-lg:shrink-0 max-lg:snap-start', shapes[index])}>
            <Rise index={index} className="flex w-full">
              <HighlightCard clip={clip} report={report} name={player === null ? report.players[clip.player]!.name : null} isBig={index === 0} onPlay={() => onPlay('good', clips, index)} />
            </Rise>
          </li>
        ))}
      </ul>
    </section>
  )
}

function HighlightCard({ clip, report, name, isBig, onPlay }: { clip: Clip; report: MatchReport; name: string | null; isBig: boolean; onPlay: () => void }) {
  return (
    <motion.article whileHover="hover" data-theme="dark" className="border-line text-ink hover:border-accent/60 relative isolate flex min-h-44 w-full flex-col max-lg:min-h-48 justify-between overflow-hidden rounded-2xl border p-3.5 transition-colors">
      <ClipMap map={report.map} kills={clip.kills} look={isBig ? 'big' : 'card'} className="absolute inset-0 -z-10 size-full" />
      <span aria-hidden className="from-canvas via-canvas/75 absolute inset-x-0 bottom-0 -z-10 h-3/4 bg-linear-to-t to-transparent" />
      <div className="flex items-start justify-between gap-2">
        <span className="bg-canvas/85 rounded-full px-2.5 py-1 text-[11px] leading-4 font-medium">
          Runde {clip.round}
          <span className={clip.isWon ? 'text-accent' : 'text-dim'}>, {clip.isWon ? 'gewonnen' : 'verloren'}</span>
        </span>
        <Suspense fallback={null}>
          {clip.weapon && (
            <span className={cx('bg-canvas/85 flex h-6 items-center rounded-full px-2.5', isBig && 'lg:hidden')}>
              <WeaponIcon weapon={clip.weapon} className="h-3.5 w-auto" />
            </span>
          )}
          {isBig && (
            <span className="max-lg:hidden">
              <Feed kills={clip.kills} report={report} focus={null} />
            </span>
          )}
        </Suspense>
      </div>
      <div className="flex items-end gap-3">
        <div className="min-w-0 flex-1">
          {name && <p className="text-soft truncate text-xs">{name}</p>}
          <h4 className={cx('font-semibold tracking-tight', isBig ? 'text-xl leading-7' : 'text-[15px]')}>
            <button type="button" onClick={onPlay} className="text-left after:absolute after:inset-0">
              {clip.title}
            </button>
          </h4>
          <p className="text-soft text-xs">{clip.fact}</p>
          {clip.change !== null && (
            <p title={CHANCE} className={cx('money text-accent mt-1 font-semibold', isBig ? 'text-base' : 'text-xs')}>
              {percent(clip.change)} Siegchance
            </p>
          )}
        </div>
        <motion.span variants={{ hover: { scale: 1.12 } }} className={cx('bg-accent text-on-accent flex shrink-0 items-center justify-center rounded-full', isBig ? 'size-11' : 'size-8')}>
          <Play className={cx('fill-current', isBig ? 'size-5' : 'size-3.5')} aria-hidden />
        </motion.span>
      </div>
    </motion.article>
  )
}

function Costs({ clips, details: { report }, onPlay }: { clips: readonly Clip[]; details: MatchDetails; onPlay: PlayClips }) {
  const [isAll, setAll] = useState(false)
  if (!clips.length) {
    return (
      <Card className="flex items-center gap-3 p-4">
        <ThumbsUp className="text-accent size-5 shrink-0" aria-hidden />
        <p className="text-soft">Hier hat Skinwatch keinen klaren Fehler gefunden.</p>
      </Card>
    )
  }
  const row = (clip: Clip, index: number) => (
    <OrderedRow key={`${clip.round}-${clip.tick}-${clip.title}`} index={index}>
      <CostRow clip={clip} map={report.map} time={clock(secondOf(report.rounds[clip.round - 1]!, clip.tick))} onPlay={() => onPlay('bad', clips, index)} />
    </OrderedRow>
  )
  const more = clips.length - FIRST_ROWS
  return (
    <section className="min-w-0">
      <Heading title="Das hat gekostet" hint={COST}>
        <Button variant="ghost" className="-mr-3" onClick={() => onPlay('bad', clips)}>
          <Play className="size-4" aria-hidden /> Alle ansehen
        </Button>
      </Heading>
      <ul className="mt-2 space-y-2">{clips.slice(0, FIRST_ROWS).map(row)}</ul>
      {more > 0 && (
        <>
          <Reveal show={isAll}>
            <ul className="space-y-2 pt-2">{clips.slice(FIRST_ROWS).map((clip, index) => row(clip, index + FIRST_ROWS))}</ul>
          </Reveal>
          <Button variant="ghost" aria-expanded={isAll} className="mt-2 w-full" onClick={() => setAll(!isAll)}>
            {isAll ? 'Weniger zeigen' : `${more} weitere zeigen`} <ChevronDown className={cx('size-4 transition-transform', isAll && 'rotate-180')} aria-hidden />
          </Button>
        </>
      )}
    </section>
  )
}

function CostRow({ clip, map, time, onPlay }: { clip: Clip; map: string; time: string; onPlay: () => void }) {
  const Icon = (clip.reason && ICONS[clip.reason]) ?? CircleX
  return (
    <motion.article whileHover="hover" className="border-line bg-surface hover:border-idle relative flex items-center gap-3.5 rounded-2xl border p-2.5 pr-4">
      <span data-theme="dark" className="relative block h-19 w-28 shrink-0 overflow-hidden rounded-xl max-sm:w-20">
        {clip.kills.length ? <ClipMap map={map} kills={clip.kills} look="thumb" className="size-full" /> : <span className="bg-raised block size-full" />}
        <span className={cx('text-warn absolute flex items-center justify-center', clip.kills.length ? 'bg-canvas/85 top-1.5 left-1.5 size-6 rounded-lg' : 'inset-0')}>
          <Icon className={clip.kills.length ? 'size-3.5' : 'size-6'} aria-hidden />
        </span>
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <h4 className="min-w-0 flex-1 font-semibold">
            <button type="button" onClick={onPlay} className="text-left after:absolute after:inset-0">
              {clip.title}
            </button>
          </h4>
          {clip.change !== null && (
            <span className="money text-warn shrink-0 font-semibold">
              {percent(clip.change, false)} <span className="text-dim text-xs font-normal max-sm:sr-only">Siegchance</span>
            </span>
          )}
        </div>
        <p className="money text-dim text-xs">
          Runde {clip.round}, {time}
          {clip.fact && `, ${clip.fact}`}
        </p>
        <p className="mt-1">{clip.better}</p>
        {clip.also.length > 0 && <p className="text-dim mt-0.5 text-xs">Dazu: {clip.also.join(', ')}</p>}
      </div>
      <motion.span variants={{ hover: { scale: 1.15, x: 2 } }} className="text-dim max-sm:hidden">
        <Play className="size-4" aria-hidden />
      </motion.span>
    </motion.article>
  )
}

function Resolution({ text, pattern, onPlay }: { text: string; pattern?: Pattern; onPlay?: PlayClips }) {
  return (
    <Rise>
      <section className="bg-accent text-on-accent rounded-2xl p-5">
        <h3 className="text-xs font-medium opacity-70">Dein Vorsatz fürs nächste Match</h3>
        <p className="mt-1.5 text-lg leading-6 font-semibold tracking-tight">{text}</p>
        {pattern && onPlay && (
          <Button className="bg-on-accent! mt-4 text-white! hover:opacity-85" onClick={() => onPlay('bad', pattern.clips)}>
            <Play className="size-4" aria-hidden /> Die {pattern.count} Szenen dazu
          </Button>
        )}
      </section>
    </Rise>
  )
}

const Patterns = ({ patterns, onPlay }: { patterns: readonly Pattern[]; onPlay: PlayClips }) => (
  <Card className="p-4">
    <h3 className="flex items-center gap-2 font-semibold">
      <Repeat2 className="text-warn size-4" aria-hidden /> Das wiederholt sich
    </h3>
    <ul className="mt-2 -mb-1">
      {patterns.map(({ reason, title, count, change, clips }) => (
        <li key={reason} className="border-line hover:text-ink relative flex items-center gap-3 border-t py-2.5 first:border-t-0">
          <span className="money text-warn w-8 text-lg font-semibold">{count}×</span>
          <span className="min-w-0 flex-1">
            <button type="button" onClick={() => onPlay('bad', clips)} className="block text-left font-medium after:absolute after:inset-0">
              {title}
            </button>
            {change !== null && <span className="money text-dim block text-xs">kostete zusammen ≈ {decimal(Math.abs(change))} {decimal(Math.abs(change)) === '1' ? 'Runde' : 'Runden'}</span>}
          </span>
          <Play className="text-dim size-3.5" aria-hidden />
        </li>
      ))}
    </ul>
  </Card>
)

function Review({ details, onPlay }: { details: MatchDetails; onPlay: PlayClips }) {
  const { review, report } = details
  const notes = useMemo(() => notesOf(details), [details])
  if (!review) return null
  return (
    <Card className="p-5">
      <h3 className="flex flex-wrap items-center gap-x-2 text-[15px] font-semibold">
        <Sparkles className="text-accent size-4" aria-hidden /> Das sagt dein KI-Trainer
        <span className="text-dim text-xs font-normal">
          {review.author ?? 'KI'}, {dayLabel(review.at)}
        </span>
      </h3>
      <p className="mt-2 max-w-prose text-[15px] leading-6 select-text">{review.summary}</p>
      {review.drills.length > 0 && (
        <ul className="mt-3 space-y-1.5">
          {review.drills.map((drill) => (
            <li key={drill} className="flex gap-2">
              <span className="bg-accent mt-2 size-1.5 shrink-0 rounded-full" aria-hidden /> {drill}
            </li>
          ))}
        </ul>
      )}
      {notes.length > 0 && (
        <ol className="border-line mt-4 grid gap-x-6 border-t pt-2 md:grid-cols-2">
          {notes.map((note) => {
            const same = notes.filter(({ good }) => good === note.good)
            return (
              <li key={`${note.round}-${note.tick}-${note.title}`} className="hover:bg-raised relative -mx-2 flex gap-3 rounded-xl px-2 py-2.5">
                {note.good ? <ThumbsUp className="text-accent mt-0.5 size-4 shrink-0" aria-label="Stark" /> : <CircleX className="text-warn mt-0.5 size-4 shrink-0" aria-label="Fehler" />}
                <div className="min-w-0 flex-1">
                  <h4 className="font-semibold">
                    <button type="button" className="text-left after:absolute after:inset-0" onClick={() => onPlay(note.good ? 'good' : 'bad', same, same.indexOf(note))}>
                      {note.title}
                    </button>{' '}
                    <span className="money text-dim text-xs font-normal">
                      Runde {note.round}, {clock(secondOf(report.rounds[note.round - 1]!, note.tick))}
                    </span>
                  </h4>
                  <p className="text-soft mt-0.5">{note.text}</p>
                  {note.better && <p className="mt-0.5">{note.better}</p>}
                </div>
                <Play className="text-dim size-3.5 self-center" aria-hidden />
              </li>
            )
          })}
        </ol>
      )}
    </Card>
  )
}

const COLUMNS: { label: string; title: string; of: (player: MatchPlayer) => string; wide?: boolean }[] = [
  { label: 'K', title: 'Kills', of: ({ stats }) => String(stats.kills) },
  { label: 'T', title: 'Tode', of: ({ stats }) => String(stats.deaths) },
  { label: 'A', title: 'Vorlagen', of: ({ stats }) => String(stats.assists) },
  { label: 'Schaden', title: 'Schaden pro Runde', of: ({ stats }) => decimal(stats.adr) },
  { label: 'Beitrag', title: 'Runden mit Kill, Vorlage, Überleben oder gerächtem Tod', of: ({ stats }) => `${Math.round(stats.kast)} %` },
  { label: 'Kopf', title: 'Kills mit Kopftreffer', wide: true, of: ({ stats }) => (stats.kills ? `${Math.round((100 * stats.headshots) / stats.kills)} %` : '–') },
  { label: 'Erste', title: 'Erste Zweikämpfe gewonnen und verloren', wide: true, of: ({ stats }) => `${stats.openingKills}:${stats.openingDeaths}` },
  { label: 'Allein', title: 'Gewonnene Alleingänge', wide: true, of: ({ stats }) => `${stats.clutchesWon}/${stats.clutches}` },
  { label: 'Wirkung', title: 'So viel Prozent Siegchance brachte der Spieler pro Runde', of: ({ stats }) => signed(stats.impact) },
]

function Scoreboard({ details: { report, card }, team, shown, onShow }: { details: MatchDetails; team: number; shown: number | null; onShow: (player: number) => void }) {
  const rows = report.players.flatMap((player, index) => (player.team === team ? [{ player, index }] : [])).sort((one, two) => two.player.stats.impact - one.player.stats.impact)
  return (
    <Card className="overflow-x-auto">
      <table className="money w-full table-fixed">
        <caption className="px-4 pt-3.5 pb-1 text-left font-semibold">
          {card.team === null ? `Team ${team + 1}` : card.team === team ? 'Dein Team' : 'Gegner'}: {report.score[team]}
        </caption>
        <thead>
          <tr className="text-dim text-[11px]">
            <th scope="col" className="px-4 py-1.5 text-left font-normal">
              Spieler
            </th>
            {COLUMNS.map(({ label, title, wide }) => (
              <th key={label} scope="col" title={title} className={cx('px-1 py-1.5 text-right font-normal md:px-2 md:last:w-23 md:last:pr-4', label.length === 1 ? 'w-8 md:w-14' : 'w-13 md:w-21', wide && 'max-md:hidden')}>
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ player, index }) => (
            <tr key={player.steamId} className={cx('border-line hover:bg-raised relative border-t', index === shown && 'bg-raised')}>
              <th scope="row" className="px-4 py-2 text-left font-medium max-md:pr-1">
                <button type="button" onClick={() => onShow(index)} className={cx('block w-full truncate text-left after:absolute after:inset-0', index === card.me && 'text-accent')}>
                  {player.name}
                </button>
              </th>
              {COLUMNS.map(({ label, of, wide }) => (
                <td key={label} className={cx('px-1 py-2 text-right whitespace-nowrap md:px-2 md:last:pr-4', wide && 'max-md:hidden')}>
                  {of(player)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  )
}

function PlayerCard({ details: { report }, player, index }: { details: MatchDetails; player: MatchPlayer; index: number }) {
  const { stats } = player
  const facts: [string, string][] = [
    ['Fadenkreuz-Abstand', stats.crosshairDegrees === null ? '–' : `${decimal(stats.crosshairDegrees)}°`],
    ['Zeit bis zum Treffer', stats.timeToDamageMs === null ? '–' : `${Math.round(stats.timeToDamageMs)} ms`],
    ['Treffer mit Gegner im Blick', stats.accuracySpotted === null ? '–' : `${decimal(stats.accuracySpotted)} %`],
    ['Stehend geschossen', stats.counterStrafing === null ? '–' : `${decimal(stats.counterStrafing)} %`],
    ['Treffer im Dauerfeuer', stats.sprayAccuracy === null ? '–' : `${decimal(stats.sprayAccuracy)} %`],
    ['Kopftreffer', stats.headAccuracy === null ? '–' : `${decimal(stats.headAccuracy)} %`],
    ['Geblendete Gegner', `${stats.enemiesFlashed} mit ${stats.flashes} Würfen`],
    ['Granatenschaden', String(stats.heDamage + stats.fireDamage)],
    ['Mitspieler gerächt', `${stats.tradeKills} von ${stats.tradeChances}`],
    ['Tode gerächt', `${stats.tradedDeaths} von ${stats.deaths}`],
    ['3 oder mehr Kills', String(stats.multiKills[1] + stats.multiKills[2] + stats.multiKills[3])],
    ['Ungenutzte Granaten', `${Math.round(stats.utilityLost)} $ pro Tod`],
  ]
  const duels = report.players.flatMap((other, place) => {
    if (other.team === player.team) return []
    const won = report.kills.filter(({ killer, victim }) => killer === index && victim === place).length
    const lost = report.kills.filter(({ killer, victim }) => killer === place && victim === index).length
    return [{ name: other.name, won, lost }]
  })
  const most = Math.max(1, ...duels.map(({ won, lost }) => Math.max(won, lost)))
  return (
    <Rise key={index} className="grid gap-5 lg:grid-cols-[3fr_2fr]">
      <Card className="p-5">
        <h3 className="font-semibold">{player.name} im Detail</h3>
        <dl className="money mt-3 grid grid-cols-2 gap-x-6 gap-y-3 md:grid-cols-3">
          {facts.map(([label, value]) => (
            <div key={label} className="flex flex-col-reverse">
              <dt className="text-dim text-[11px] leading-4">{label}</dt>
              <dd className="font-medium">{value}</dd>
            </div>
          ))}
        </dl>
        <div className="mt-4 grid grid-cols-2 gap-3">
          {(['t', 'ct'] as const).map((side, place) => (
            <div key={side} className="border-line rounded-xl border p-3">
              <p className={cx('font-semibold', SIDE_TEXT[side])}>{SIDE_NAMES[side]}</p>
              <p className="money text-soft text-xs">
                {killsOf(player.sides[place]!.kills)}, {deathsOf(player.sides[place]!.deaths)}, {decimal(player.sides[place]!.adr)} Schaden
              </p>
            </div>
          ))}
        </div>
      </Card>
      <div className="space-y-5">
        <Card className="p-5">
          <h3 className="font-semibold">Wer gegen wen</h3>
          <ul className="money mt-3 space-y-2">
            {duels.map(({ name, won, lost }) => (
              <li key={name} className="grid grid-cols-[1fr_auto_1fr] items-center gap-2" aria-label={`${name}: ${won} gewonnen, ${lost} verloren`}>
                <span className="flex items-center justify-end gap-2">
                  {won}
                  <span className="bg-accent h-1.5 rounded-full" style={{ width: `${(won / most) * 60}%` }} />
                </span>
                <span className="w-24 truncate text-center text-xs">{name}</span>
                <span className="flex items-center gap-2">
                  <span className="bg-warn h-1.5 rounded-full" style={{ width: `${(lost / most) * 60}%` }} />
                  {lost}
                </span>
              </li>
            ))}
          </ul>
        </Card>
        <Card className="p-5">
          <h3 className="font-semibold">Waffen</h3>
          <ul className="money mt-2 space-y-1.5">
            {[...player.weapons]
              .sort((one, two) => two.kills - one.kills || two.damage - one.damage)
              .slice(0, 5)
              .map((weapon) => (
                <li key={weapon.name} className="flex justify-between gap-3">
                  <span className="truncate">{weapon.name}</span>
                  <span className="text-soft text-xs">
                    {killsOf(weapon.kills)}, {weapon.damage} Schaden{weapon.shots > 0 && `, ${Math.round((100 * weapon.hits) / weapon.shots)} % Treffer`}
                  </span>
                </li>
              ))}
          </ul>
        </Card>
      </div>
    </Rise>
  )
}
