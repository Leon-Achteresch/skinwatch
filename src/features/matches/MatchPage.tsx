import { ArrowLeft, Bot, CircleHelp, CircleX, Copy, Play, Sparkles, ThumbsUp, Trash2, UserRoundCheck } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { lazy, Suspense, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import type { ViewProps } from '@/App'
import type { MatchDetails } from '@/bindings/MatchDetails'
import type { MatchPlayer } from '@/bindings/MatchPlayer'
import { Button, IconButton } from '@/components/ui/Button'
import { Segmented } from '@/components/ui/Controls'
import { Badge, Card, EmptyState, Skeleton } from '@/components/ui/Display'
import { ErrorText, OrderedRow, Rise, Spinner } from '@/components/ui/Motion'
import { Dialog, DialogHeader, useToast } from '@/components/ui/Overlay'
import { dayLabel } from '@/features/alerts/logic'
import { errorMessage } from '@/lib/api'
import { cx } from '@/lib/cx'
import { useAccount, useCommand, useGame } from '@/lib/queries'
import { Grades } from './Grades'
import { MapTab } from './MapTab'
import { mapName } from './maps'
import { BUYS, clock, decimal, ENDS, type Scene, scenesOf, secondOf, SIDE_FILL, SIDE_NAMES, SIDE_TEXT, sideOf } from './model'
import { PlayerPicker } from './PlayerPicker'
import { MapThumb } from './Radar'
import type { Start } from './replay/ReplayView'
import { Score } from './Score'

const ReplayView = lazy(() => import('./replay/ReplayView').then((module) => ({ default: module.ReplayView })))

type Tab = 'overview' | 'scenes' | 'rounds' | 'map' | 'ai'

export function MatchPage({ id, start, onClose, goTo }: { id: string; start?: Start; onClose: () => void } & Pick<ViewProps, 'goTo'>) {
  const { data, error } = useGame(id)
  const [tab, setTab] = useState<Tab>('overview')
  const [replay, setReplay] = useState<Start | null>(start ?? null)
  const [removing, setRemoving] = useState(false)
  const [player, setPlayer] = useState<number | null | undefined>(undefined)
  const toast = useToast()
  const remove = useCommand('remove_match')
  if (!data) {
    return (
      <div className="mx-auto max-w-7xl space-y-4 p-5 max-md:p-4">
        <Button variant="ghost" className="-ml-2 px-2!" onClick={onClose}>
          <ArrowLeft className="size-4" aria-hidden /> Alle Matches
        </Button>
        {error ? <ErrorText className="text-warn">{errorMessage(error)}</ErrorText> : <Skeleton className="h-72 rounded-2xl!" />}
      </div>
    )
  }
  const { card } = data
  const shown = player === undefined ? card.me : player
  const watch = (at: Start) => (card.hasReplay ? setReplay(at) : toast({ tone: 'info', text: 'Für dieses Match gibt es keine 3D-Aufzeichnung mehr. Öffne die Demo noch einmal.' }))
  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-5 p-5 max-md:p-4">
      <header className="flex flex-wrap items-center gap-4">
        <IconButton label="Alle Matches" className="-ml-2" onClick={onClose}>
          <ArrowLeft />
        </IconButton>
        <MapThumb map={card.map} className="size-14" />
        <div className="min-w-0 flex-1 max-md:basis-2/5">
          <h2 className="text-xl leading-7 font-semibold tracking-tight">
            {card.title ?? mapName(card.map)} <Score card={card} />
          </h2>
          <p className="text-dim text-xs">
            {dayLabel(card.playedAt)}, {Math.round(card.seconds / 60)} Minuten
            {card.rank !== null && `, Rang ${card.rank}${card.rankChange ? ` (${card.rankChange > 0 ? '+' : ''}${card.rankChange})` : ''}`}
          </p>
        </div>
        <Button variant="accent" disabled={!card.hasReplay} onClick={() => watch({ round: 1, player: card.me ?? undefined })}>
          <Play className="size-4" aria-hidden /> In 3D ansehen
        </Button>
        <Button disabled={!card.hasReplay || card.me === null} onClick={() => watch({ round: 1, player: card.me ?? undefined, quiz: true })}>
          <CircleHelp className="size-4" aria-hidden /> Üben
        </Button>
        <IconButton label="Match löschen" onClick={() => setRemoving(true)}>
          <Trash2 />
        </IconButton>
      </header>
      {card.me === null && !card.reference && <WhoAmI details={data} />}
      <div className="scroll-row -mx-4 px-4 md:mx-0 md:px-0">
        <span className="border-line inline-flex shrink-0 rounded-full border whitespace-nowrap">
          <Segmented
            label="Ansicht"
            value={tab}
            onChange={setTab}
            options={[
              { value: 'overview', label: 'Überblick' },
              { value: 'scenes', label: 'Szenen' },
              { value: 'rounds', label: 'Runden' },
              { value: 'map', label: 'Karte' },
              { value: 'ai', label: 'KI-Trainer' },
            ]}
          />
        </span>
      </div>
      {tab === 'overview' && <Overview details={data} shown={shown} onShow={setPlayer} />}
      {tab === 'scenes' && <Scenes details={data} player={shown} onShow={setPlayer} onWatch={watch} />}
      {tab === 'rounds' && <Rounds details={data} onWatch={(round) => watch({ round, player: card.me ?? undefined })} />}
      {tab === 'map' && <MapTab details={data} player={shown} onShow={setPlayer} onWatch={watch} />}
      {tab === 'ai' && <AiReview details={data} goTo={goTo} onWatch={watch} />}
      {createPortal(
        <Suspense
          fallback={
            <div className="bg-canvas fixed inset-0 z-40 flex items-center justify-center">
              <Spinner className="text-accent size-6" />
            </div>
          }
        >
          <AnimatePresence>{replay && <ReplayView details={data} start={replay} onClose={() => setReplay(null)} />}</AnimatePresence>
        </Suspense>,
        document.body,
      )}
      <Dialog open={removing} onClose={() => setRemoving(false)} label="Match löschen" className="w-[420px]">
        <DialogHeader title="Match löschen?" onClose={() => setRemoving(false)} />
        <div className="space-y-4 p-4">
          <p className="text-soft">Auswertung, Notizen und 3D-Aufzeichnung sind dann weg. Mit der Demo kannst du das Match neu laden.</p>
          <div className="flex justify-end gap-2">
            <Button onClick={() => setRemoving(false)}>Behalten</Button>
            <Button
              variant="danger"
              busy={remove.isPending}
              onClick={() => remove.mutate({ id }, { onSuccess: onClose, onError: (problem) => toast({ tone: 'error', text: errorMessage(problem) }) })}
            >
              Löschen
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  )
}

function WhoAmI({ details: { card, report } }: { details: MatchDetails }) {
  const choose = useCommand('set_match_player')
  return (
    <Rise>
      <Card className="border-accent/40! p-4">
        <h3 className="flex items-center gap-2 font-semibold">
          <UserRoundCheck className="text-accent size-4" aria-hidden /> Wer bist du?
        </h3>
        <ul className="mt-3 flex flex-wrap gap-2">
          {report.players.map(({ name, steamId }, index) => (
            <li key={steamId}>
              <Button disabled={choose.isPending} onClick={() => choose.mutate({ id: card.id, player: index })}>
                {name}
              </Button>
            </li>
          ))}
        </ul>
      </Card>
    </Rise>
  )
}

function Overview({ details, shown, onShow }: { details: MatchDetails; shown: number | null; onShow: (player: number) => void }) {
  const { report, card } = details
  const selected = shown === null ? null : report.players[shown]
  return (
    <>
      {card.areas.length > 0 && (
        <Card className="p-5">
          <h3 className="mb-4 font-semibold">Deine Noten</h3>
          <Grades areas={card.areas} className="mx-auto max-w-150" />
        </Card>
      )}
      <WinChance details={details} />
      {(card.team === 1 ? [1, 0] : [0, 1]).map((team) => (
        <Scoreboard key={team} details={details} team={team} shown={shown} onShow={onShow} />
      ))}
      {selected && <PlayerCard details={details} player={selected} index={shown!} />}
    </>
  )
}

function WinChance({ details: { report, card } }: { details: MatchDetails }) {
  const points = report.rounds.map(({ score }, index) => ({ x: ((index + 1) / report.rounds.length) * 100, lead: card.team === 1 ? score[1] - score[0] : score[0] - score[1] }))
  const most = Math.max(4, ...points.map(({ lead }) => Math.abs(lead)))
  return (
    <Card className="p-5">
      <h3 className="font-semibold">Verlauf</h3>
      <p className="text-dim text-xs">{card.team === null ? 'Oben führt Team 1, unten Team 2.' : 'Oben führt dein Team, unten der Gegner.'} Jeder Balken ist eine Runde.</p>
      <div role="img" aria-label={`Endstand ${report.score[0]} zu ${report.score[1]}`} className="border-line relative mt-3 flex h-28 items-center gap-0.5">
        <span className="bg-line absolute inset-x-0 top-1/2 h-px" />
        {points.map(({ x, lead }, index) => {
          const round = report.rounds[index]!
          const up = lead >= 0
          return (
            <span key={x} className="relative h-full flex-1" title={`Runde ${index + 1}, ${round.score[0]}:${round.score[1]}`}>
              <motion.span
                initial={{ height: 0 }}
                animate={{ height: `${Math.max(3, (Math.abs(lead) / most) * 48)}%` }}
                transition={{ delay: index * 0.015 }}
                className={cx('absolute inset-x-0 rounded-sm', up ? 'bottom-1/2' : 'top-1/2', SIDE_FILL[round.winner])}
              />
            </span>
          )
        })}
      </div>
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
  { label: 'Wirkung', title: 'Wie viel Siegchance du pro 100 Runden gebracht hast', of: ({ stats }) => `${stats.impact > 0 ? '+' : ''}${decimal(stats.impact)}` },
]

function Scoreboard({ details: { report, card }, team, shown, onShow }: { details: MatchDetails; team: number; shown: number | null; onShow: (player: number) => void }) {
  const rows = report.players.flatMap((player, index) => (player.team === team ? [{ player, index }] : [])).sort((one, two) => two.player.stats.impact - one.player.stats.impact)
  return (
    <Card className="overflow-x-auto">
      <table className="money w-full">
        <caption className="px-4 pt-3.5 pb-1 text-left font-semibold">
          {card.team === null ? `Team ${team + 1}` : card.team === team ? 'Dein Team' : 'Gegner'}: {report.score[team]}
        </caption>
        <thead>
          <tr className="text-dim text-[11px]">
            <th scope="col" className="px-4 py-1.5 text-left font-normal">
              Spieler
            </th>
            {COLUMNS.map(({ label, title, wide }) => (
              <th key={label} scope="col" title={title} className={cx('px-2 py-1.5 text-right font-normal last:pr-4', wide && 'max-md:hidden')}>
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ player, index }) => (
            <tr key={player.steamId} className={cx('border-line hover:bg-raised relative border-t', index === shown && 'bg-raised')}>
              <th scope="row" className="max-w-40 px-4 py-2 text-left font-medium">
                <button type="button" onClick={() => onShow(index)} className={cx('block w-full truncate text-left after:absolute after:inset-0', index === card.me && 'text-accent')}>
                  {player.name}
                </button>
              </th>
              {COLUMNS.map(({ label, of, wide }) => (
                <td key={label} className={cx('px-2 py-2 text-right last:pr-4', wide && 'max-md:hidden')}>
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
                {player.sides[place]!.kills} Kills, {player.sides[place]!.deaths} Tode, {decimal(player.sides[place]!.adr)} Schaden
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
                    {weapon.kills} Kills, {weapon.damage} Schaden{weapon.shots > 0 && `, ${Math.round((100 * weapon.hits) / weapon.shots)} % Treffer`}
                  </span>
                </li>
              ))}
          </ul>
        </Card>
      </div>
    </Rise>
  )
}

const FILTERS = [
  { value: 'bad', label: 'Fehler' },
  { value: 'good', label: 'Stark' },
  { value: 'all', label: 'Alle' },
] as const

function Scenes({ details, player, onShow, onWatch }: { details: MatchDetails; player: number | null; onShow: (player: number | null) => void; onWatch: (start: Start) => void }) {
  const [filter, setFilter] = useState<(typeof FILTERS)[number]['value']>('bad')
  const all = useMemo(() => scenesOf(details, player), [details, player])
  const shown = all.filter(({ good }) => filter === 'all' || good === (filter === 'good'))
  const mistakes = all.filter(({ good }) => !good).map(({ title }) => title)
  const kinds = [...new Set(mistakes)].map((title) => ({ title, count: mistakes.filter((other) => other === title).length })).sort((one, two) => two.count - one.count)
  return (
    <div className="grid gap-5 lg:grid-cols-[1fr_18rem] lg:items-start">
      <div className="space-y-3">
        <div className="flex flex-wrap gap-2">
          <span className="border-line inline-flex rounded-full border">
            <Segmented label="Welche Szenen" value={filter} onChange={setFilter} options={[...FILTERS]} />
          </span>
          <PlayerPicker details={details} value={player} onChange={onShow} all />
        </div>
        {shown.length === 0 && <EmptyState icon={<ThumbsUp />} title="Hier ist nichts" text="In diesem Match hat Skinwatch dazu keine Szene gefunden." />}
        <ul className="space-y-2">
          {shown.map((scene, index) => (
            <OrderedRow key={`${scene.round}-${scene.tick}-${scene.title}-${scene.player}`} index={index}>
              <SceneRow scene={scene} details={details} showName={player === null} onWatch={() => onWatch({ round: scene.round, tick: scene.tick, player: scene.player })} />
            </OrderedRow>
          ))}
        </ul>
      </div>
      {kinds.length > 0 && (
        <Card className="p-4 max-lg:order-first">
          <h3 className="font-semibold">Am häufigsten</h3>
          <ol className="mt-2 space-y-2">
            {kinds.slice(0, 5).map(({ title, count }) => (
              <li key={title}>
                <span className="flex justify-between gap-2">
                  {title} <span className="money text-warn font-semibold">{count}×</span>
                </span>
                <span aria-hidden className="bg-raised mt-1 block h-1 overflow-hidden rounded-full">
                  <motion.span className="bg-warn block h-full" initial={{ width: 0 }} animate={{ width: `${(count / kinds[0]!.count) * 100}%` }} />
                </span>
              </li>
            ))}
          </ol>
        </Card>
      )}
    </div>
  )
}

function SceneRow({ scene, details: { report }, showName, onWatch }: { scene: Scene; details: MatchDetails; showName: boolean; onWatch: () => void }) {
  const round = report.rounds[scene.round - 1]!
  const side = sideOf(report, scene.round, scene.player)
  return (
    <motion.article whileHover="hover" className="border-line bg-surface hover:border-idle relative flex gap-3 rounded-2xl border p-3.5">
      <span className={cx('mt-0.5 flex [&_svg]:size-4.5', scene.good || scene.fromAi ? 'text-accent' : 'text-warn')} aria-hidden>
        {scene.fromAi ? <Sparkles /> : scene.good ? <ThumbsUp /> : <CircleX />}
      </span>
      <div className="min-w-0 flex-1">
        <h4 className="font-semibold">
          <button type="button" onClick={onWatch} className="text-left after:absolute after:inset-0">
            {scene.title}
          </button>
        </h4>
        <p className="text-soft mt-0.5">{scene.better ?? scene.text}</p>
        <p className="money text-dim mt-1.5 text-xs">
          <span className={SIDE_TEXT[side]}>{SIDE_NAMES[side]}</span>, Runde {scene.round}, {clock(secondOf(round, scene.tick))}
          {scene.place && `, ${scene.place}`}
          {showName && `, ${report.players[scene.player]!.name}`}
        </p>
      </div>
      <motion.span variants={{ hover: { scale: 1.15, x: 2 } }} className="text-dim self-center">
        <Play className="size-4" aria-hidden />
      </motion.span>
    </motion.article>
  )
}

function Rounds({ details: { report, card }, onWatch }: { details: MatchDetails; onWatch: (round: number) => void }) {
  return (
    <ol className="space-y-2">
      {report.rounds.map((round, index) => {
        const mine = round.players.find(({ player }) => player === card.me)
        const value = (team: number) => round.players.filter(({ player }) => report.players[player]!.team === team).reduce((sum, { equipment }) => sum + equipment, 0)
        const [one, two] = [value(0), value(1)]
        const team = card.team ?? 0
        const kills = report.kills.filter((kill) => kill.round === round.number)
        return (
          <OrderedRow key={round.number} index={index}>
            <article className="border-line bg-surface hover:border-idle relative grid grid-cols-[2.5rem_1fr_auto] items-center gap-3 rounded-2xl border p-3 md:grid-cols-[2.5rem_16rem_1fr_10rem_8rem] max-md:gap-y-2">
              <span className="money text-lg font-semibold">
                <button type="button" aria-label={`Runde ${round.number} in 3D ansehen`} onClick={() => onWatch(round.number)} className="after:absolute after:inset-0">
                  {round.number}
                </button>
              </span>
              <div className="min-w-0">
                <p className={cx('font-medium', SIDE_TEXT[round.winner])}>
                  {SIDE_NAMES[round.winner]} gewinnt {card.team !== null && round.sides[team] === round.winner && <Badge tone="accent">dein Team</Badge>}
                </p>
                <p className="text-dim truncate text-xs">
                  {ENDS[round.reason]}
                  {round.site && `, Bombe auf ${round.site}`}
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
                      (kill.killer === card.me || kill.victim === card.me) && card.me !== null && 'ring-accent ring-2',
                    )}
                  />
                ))}
              </div>
              <div className="max-md:hidden" title={`Ausrüstung ${one} $ gegen ${two} $`}>
                <span aria-hidden className="flex h-1.5 overflow-hidden rounded-full">
                  <span className={SIDE_FILL[round.sides[0]]} style={{ width: `${(one / Math.max(1, one + two)) * 100}%` }} />
                  <span className={cx('flex-1', SIDE_FILL[round.sides[1]])} />
                </span>
                <span className="money text-dim flex justify-between text-[11px]">
                  <span>{one} $</span>
                  <span>{two} $</span>
                </span>
              </div>
              <div className="money text-right text-xs">
                <p className="font-semibold">
                  {round.score[0]}:{round.score[1]}
                </p>
                {mine && (
                  <p className="text-dim">
                    {BUYS[mine.buy]}, {mine.kills} {mine.kills === 1 ? 'Kill' : 'Kills'}
                  </p>
                )}
              </div>
            </article>
          </OrderedRow>
        )
      })}
    </ol>
  )
}

function AiReview({ details: { review, card, report }, goTo, onWatch }: { details: MatchDetails; onWatch: (start: Start) => void } & Pick<ViewProps, 'goTo'>) {
  const toast = useToast()
  const devices = useAccount().data?.devices
  const isConnected = devices?.some(({ ai }) => ai)
  const name = `${mapName(card.map)} ${card.score[0]}:${card.score[1]}`
  const ideas = [
    { title: 'Ganzes Match auswerten', text: `Sei mein CS2-Trainer. Werte in Skinwatch mein Match ${name} (id ${card.id}) aus, vergleich mich mit den Profis und speicher deine Auswertung.` },
    { title: 'Warum verloren?', text: `Welche 3 Runden haben mein Match ${name} (id ${card.id}) in Skinwatch entschieden, und was hätte ich dort anders machen sollen?` },
    { title: 'Muster finden', text: 'Such in Skinwatch in allen meinen Matches nach Orten und Situationen, in denen ich immer wieder sterbe. Gib mir einen Trainingsplan für diese Woche.' },
    { title: 'Granaten lernen', text: `Zeig mir aus Skinwatch 3 Granaten, die Profis auf ${mapName(card.map)} werfen und ich noch nicht, mit Befehl zum Üben.` },
  ]
  const copy = (text: string) =>
    navigator.clipboard.writeText(text).then(
      () => toast({ tone: 'info', text: 'Kopiert. Füg es bei deiner KI ein.' }),
      () => toast({ tone: 'error', text: 'Kopieren ging nicht. Tipp den Satz selbst ab.' }),
    )
  return (
    <div className="space-y-5">
      {review && (
        <Rise>
          <Card className="p-5">
            <p className="label-mono flex items-center gap-1.5">
              <Sparkles className="text-accent size-3" aria-hidden /> {review.author ?? 'KI'}, {dayLabel(review.at)}
            </p>
            <p className="mt-2 text-[15px] leading-6 select-text">{review.summary}</p>
            {review.drills.length > 0 && (
              <ul className="mt-4 space-y-1.5">
                {review.drills.map((drill) => (
                  <li key={drill} className="flex gap-2">
                    <span className="bg-accent mt-2 size-1.5 shrink-0 rounded-full" aria-hidden /> {drill}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </Rise>
      )}
      {review && (
        <ol className="space-y-2">
          {review.notes.map((note, index) => {
            const round = report.rounds[note.round - 1]
            return (
              <OrderedRow key={`${note.round}-${note.second}-${note.title}`} index={index}>
                <article className="border-line bg-surface hover:border-idle relative flex gap-3 rounded-2xl border p-3.5">
                  <span className="money text-dim w-16 shrink-0 text-xs">
                    Runde {note.round}
                    <br />
                    {clock(note.second)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <h4 className="flex items-center gap-1.5 font-semibold">
                      {note.good ? <ThumbsUp className="text-accent size-3.5" aria-label="Stark" /> : <CircleX className="text-warn size-3.5" aria-label="Fehler" />}
                      <button
                        type="button"
                        className="text-left after:absolute after:inset-0"
                        onClick={() => round && onWatch({ round: note.round, tick: round.live + note.second * 64, player: card.me ?? undefined })}
                      >
                        {note.title}
                      </button>
                    </h4>
                    <p className="text-soft mt-0.5">{note.text}</p>
                    {note.better && <p className="mt-1">{note.better}</p>}
                  </div>
                  <Play className="text-dim size-4 self-center" aria-hidden />
                </article>
              </OrderedRow>
            )
          })}
        </ol>
      )}
      <section aria-labelledby="ask-title">
        <h3 id="ask-title" className="flex items-center gap-2 font-semibold">
          <Bot className="text-accent size-4" aria-hidden /> {review ? 'Weiter fragen' : 'Lass deine KI dein Match ansehen'}
        </h3>
        <p className="text-soft mt-0.5">Kopier einen Satz in Claude, Codex oder Cursor. Die Notizen erscheinen hier und in der 3D-Ansicht.</p>
        <ul className="mt-3 grid gap-2 md:grid-cols-2">
          {ideas.map(({ title, text }, index) => (
            <li key={title} className="flex">
              <Rise index={index} className="flex w-full">
                <motion.button type="button" whileTap={{ scale: 0.98 }} onClick={() => void copy(text)} className="border-line bg-surface hover:border-idle flex w-full flex-col gap-1 rounded-2xl border p-3.5 text-left">
                  <span className="flex w-full items-center gap-2 font-semibold">
                    <Sparkles className="text-accent size-3.5" aria-hidden />
                    <span className="flex-1">{title}</span>
                    <Copy className="text-dim size-3.5" aria-label="Kopieren" />
                  </span>
                  <span className="text-soft text-xs">{text}</span>
                </motion.button>
              </Rise>
            </li>
          ))}
        </ul>
        {devices && !isConnected && (
          <Button variant="accent" className="mt-4" onClick={() => goTo('settings', 'ai')}>
            <Bot className="size-4" aria-hidden /> KI verbinden
          </Button>
        )}
      </section>
    </div>
  )
}
