import { ArrowBigUp, Check, Copy, FileUp, Footprints, Trophy } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useState } from 'react'
import type { GrenadeKind } from '@/bindings/GrenadeKind'
import type { Lineup } from '@/bindings/Lineup'
import type { MapStudy } from '@/bindings/MapStudy'
import type { MatchCard } from '@/bindings/MatchCard'
import type { MatchSide } from '@/bindings/MatchSide'
import type { PlaceUse } from '@/bindings/PlaceUse'
import { Button } from '@/components/ui/Button'
import { Segmented } from '@/components/ui/Controls'
import { Badge, Card, Skeleton } from '@/components/ui/Display'
import { ErrorText, OrderedRow, Rise } from '@/components/ui/Motion'
import { useToast } from '@/components/ui/Overlay'
import { ROW_BUTTON } from '@/features/alerts/logic'
import { errorMessage } from '@/lib/api'
import { cx } from '@/lib/cx'
import { useMapStudy, usePros } from '@/lib/queries'
import { GRENADE_FILL, Line } from './MapTab'
import { mapName } from './maps'
import { clock, decimal, GRENADES, placeName, SIDE_NAMES, SIDE_TEXT } from './model'
import { MapThumb, Radar } from './Radar'
import { Score } from './Score'

const round = (value: number) => Math.round(value * 100) / 100

export const practice = ({ from: [x, y, z], pitch, yaw }: Lineup) => `sv_cheats 1; setpos ${round(x)} ${round(y)} ${round(z)}; setang ${round(pitch)} ${round(yaw)} 0`

export function ProsPanel({ cards, onUpload, onOpen }: { cards: MatchCard[]; onUpload: () => void; onOpen: (id: string) => void }) {
  const { data: pros, error } = usePros()
  const [picked, setPicked] = useState<string | null>(null)
  const maps = pros?.maps.map(({ map }) => map) ?? []
  const last = cards.find(({ map, reference }) => !reference && maps.includes(map))?.map
  const map = picked ?? last ?? maps[0]
  const references = cards.filter(({ reference }) => reference)
  if (error) return <ErrorText className="text-warn">{errorMessage(error)}</ErrorText>
  if (!pros) return <Skeleton className="h-72 rounded-2xl!" />
  return (
    <>
      <ul className="scroll-row -mx-4 flex gap-2 px-4 md:mx-0 md:flex-wrap md:px-0" aria-label="Karte wählen">
        {maps.map((name) => (
          <li key={name} className="shrink-0">
            <motion.button
              type="button"
              aria-pressed={name === map}
              whileTap={{ scale: 0.95 }}
              onClick={() => setPicked(name)}
              className={cx('flex items-center gap-2 rounded-2xl border p-1.5 pr-3.5 font-medium', name === map ? 'border-accent bg-accent/10' : 'border-line bg-surface hover:border-idle')}
            >
              <MapThumb map={name} className="size-9" /> {mapName(name)}
            </motion.button>
          </li>
        ))}
      </ul>
      {map && <MapStudyView key={map} map={map} />}
      <section aria-labelledby="reference-title">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 id="reference-title" className="text-base font-semibold">
              Vergleichsspiele
            </h2>
            <p className="text-soft">Öffne eine Demo von einem Profispiel. Sie zählt nicht in deine Werte.</p>
          </div>
          <Button onClick={onUpload}>
            <FileUp className="size-4" aria-hidden /> Profi-Demo öffnen
          </Button>
        </div>
        <ul className="mt-3 space-y-2">
          {references.map((card) => (
            <li key={card.id} className="border-line bg-surface hover:border-idle relative flex items-center gap-3 rounded-2xl border p-3">
              <MapThumb map={card.map} className="size-10" />
              <button type="button" onClick={() => onOpen(card.id)} className={cx(ROW_BUTTON, 'truncate font-semibold')}>
                {card.title ?? mapName(card.map)}
              </button>
              <Score card={card} />
            </li>
          ))}
        </ul>
      </section>
      <p className="text-dim text-xs">
        Profiwerte aus {pros.matches} Karten von {pros.events.join(', ')}. Quelle: {pros.source}
      </p>
    </>
  )
}

function MapStudyView({ map }: { map: string }) {
  const { data, error } = useMapStudy(map)
  if (error) return <ErrorText className="text-warn">{errorMessage(error)}</ErrorText>
  if (!data) return <Skeleton className="h-96 rounded-2xl!" />
  const { pro } = data
  if (!pro) return null
  const share = (value: number) => `${Math.round(value)} %`
  const facts: [string, string][] = [
    ['CT gewinnt', share(pro.ctRounds)],
    ['T gewinnt nach Bombe', share(pro.wonAfterPlant)],
    ['Runde nach erstem Kill', share(pro.wonAfterFirstKill)],
    ['Erster Kill nach', `${clock(pro.firstKillSecond)} min`],
    ['Bombe auf A', share(pro.siteA)],
    ['Granaten beider Teams pro Runde', decimal(pro.grenadesPerRound)],
  ]
  return (
    <>
      <dl className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
        {facts.map(([label, value], index) => (
          <Rise key={label} index={index} className="border-line bg-surface flex flex-col-reverse rounded-2xl border p-3.5">
            <dt className="text-dim text-[11px] leading-4">{label}</dt>
            <dd className="money text-xl font-semibold">{value}</dd>
          </Rise>
        ))}
      </dl>
      <Lineups study={data} />
      <Places study={data} />
    </>
  )
}

function Lineups({ study: { map, pro, known } }: { study: MapStudy }) {
  const [side, setSide] = useState<MatchSide>('t')
  const [kind, setKind] = useState<GrenadeKind | 'all'>('all')
  const [picked, setPicked] = useState<number | null>(null)
  const toast = useToast()
  const all = (pro?.lineups ?? []).map((lineup, index) => ({ lineup, index })).filter(({ lineup }) => lineup.side === side && (kind === 'all' || lineup.kind === kind))
  const active = all.find(({ index }) => index === picked) ?? all[0]
  const kinds = [...new Set((pro?.lineups ?? []).map((lineup) => lineup.kind))]
  const copy = (lineup: Lineup) =>
    navigator.clipboard.writeText(practice(lineup)).then(
      () => toast({ tone: 'info', text: 'Kopiert. Füg es in einem eigenen Spiel in die Konsole ein.' }),
      () => toast({ tone: 'error', text: 'Kopieren ging nicht.' }),
    )
  return (
    <section aria-labelledby="lineups-title">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="lineups-title" className="text-base font-semibold">
          Granaten, die Profis werfen
        </h2>
        <div className="flex flex-wrap gap-2">
          <span className="border-line inline-flex rounded-full border">
            <Segmented
              label="Seite"
              value={side}
              onChange={setSide}
              options={[
                { value: 't', label: 'T' },
                { value: 'ct', label: 'CT' },
              ]}
            />
          </span>
          <span className="border-line inline-flex rounded-full border">
            <Segmented label="Granate" value={kind} onChange={setKind} options={[{ value: 'all', label: 'Alle' }, ...kinds.map((value) => ({ value, label: GRENADES[value] }))]} />
          </span>
        </div>
      </div>
      <div className="mt-3 grid grid-cols-1 gap-5 lg:grid-cols-[1fr_1fr] lg:items-start">
        <Card className="p-3 lg:sticky lg:top-4">
          <Radar map={map} className="w-full">
            {(at) => (
              <AnimatePresence>
                {active && (
                  <motion.span key={active.index} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="absolute inset-0">
                    <Line from={at(active.lineup.from)} to={at(active.lineup.to)} />
                    <span className="bg-accent ring-canvas absolute -mt-2 -ml-2 size-4 rounded-full ring-2" style={at(active.lineup.from)} />
                    <motion.span
                      initial={{ scale: 0 }}
                      animate={{ scale: 1 }}
                      transition={{ delay: 0.25, type: 'spring', bounce: 0.5 }}
                      className={cx('absolute -mt-5 -ml-5 size-10 rounded-full opacity-70', GRENADE_FILL[active.lineup.kind])}
                      style={at(active.lineup.to)}
                    />
                  </motion.span>
                )}
                {all
                  .filter((one) => one !== active)
                  .map(({ lineup, index }) => (
                    <span key={index} aria-hidden className={cx('absolute -mt-1 -ml-1 size-2 rounded-full opacity-60', GRENADE_FILL[lineup.kind])} style={at(lineup.to)} />
                  ))}
              </AnimatePresence>
            )}
          </Radar>
          {active && (
            <div className="flex items-center gap-3 p-2 pt-4">
              <code className="bg-raised text-soft min-w-0 flex-1 truncate rounded-lg px-2.5 py-1.5 text-xs select-text">{practice(active.lineup)}</code>
              <Button variant="accent" onClick={() => void copy(active.lineup)}>
                <Copy className="size-4" aria-hidden /> Zum Üben
              </Button>
            </div>
          )}
        </Card>
        <ul className="space-y-2">
          {all.length === 0 && <li className="text-soft">Dafür gibt es hier keine gemeinsame Granate.</li>}
          {all.map(({ lineup, index }, place) => (
            <OrderedRow key={index} index={place}>
              <article className={cx('bg-surface hover:border-idle relative flex items-center gap-3 rounded-2xl border p-3', active?.index === index ? 'border-accent!' : 'border-line')}>
                <span aria-hidden className={cx('size-3 shrink-0 rounded-full', GRENADE_FILL[lineup.kind])} />
                <div className="min-w-0 flex-1">
                  <h3 className="font-semibold">
                    <button type="button" aria-pressed={active?.index === index} onClick={() => setPicked(index)} className={cx(ROW_BUTTON, 'text-left')}>
                      {GRENADES[lineup.kind]} auf {placeName(lineup.toPlace) || 'freie Fläche'}
                    </button>
                  </h3>
                  <p className="money text-dim text-xs">
                    von {placeName(lineup.fromPlace) || 'unterwegs'}, nach {clock(lineup.second)}, {lineup.players} Spieler, {Math.round(lineup.won)} % gewonnen
                  </p>
                </div>
                {lineup.jumps && <ArrowBigUp className="text-soft size-4" aria-label="im Sprung" />}
                {lineup.runs && <Footprints className="text-soft size-4" aria-label="im Laufen" />}
                {known.includes(index) && (
                  <Badge tone="accent">
                    <Check className="size-3" aria-hidden /> kannst du
                  </Badge>
                )}
              </article>
            </OrderedRow>
          ))}
        </ul>
      </div>
    </section>
  )
}

function Places({ study: { places, pro, matches } }: { study: MapStudy }) {
  const [side, setSide] = useState<MatchSide>('ct')
  const share = (all: PlaceUse[], place: string) => {
    const mine = all.filter((use) => use.side === side)
    const total = mine.reduce((sum, { time }) => sum + time, 0)
    const use = mine.find((one) => one.place === place)
    return { time: use && total ? (100 * use.time) / total : 0, kills: use?.kills ?? 0, deaths: use?.deaths ?? 0 }
  }
  const rows = (pro?.places ?? [])
    .filter((use) => use.side === side && use.place)
    .map(({ place }) => ({ place, pros: share(pro!.places, place), me: share(places, place) }))
    .sort((one, two) => two.pros.time - one.pros.time)
    .slice(0, 10)
  const most = Math.max(1, ...rows.flatMap(({ pros, me }) => [pros.time, me.time]))
  return (
    <section aria-labelledby="places-title">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="places-title" className="text-base font-semibold">
            Wo du stehst und wo Profis stehen
          </h2>
          <p className="text-soft flex flex-wrap gap-x-4">
            <span className="flex items-center gap-1.5">
              <Trophy className="text-accent size-3.5" aria-hidden /> Profis
            </span>
            <span>{matches ? `Du, aus ${matches} ${matches === 1 ? 'Match' : 'Matches'}` : 'Du hast hier noch kein Match geladen.'}</span>
          </p>
        </div>
        <span className="border-line inline-flex rounded-full border">
          <Segmented
            label="Seite"
            value={side}
            onChange={setSide}
            options={[
              { value: 'ct', label: 'CT' },
              { value: 't', label: 'T' },
            ]}
          />
        </span>
      </div>
      <Card className="mt-3 p-5">
        <ul className="space-y-3">
          {rows.map(({ place, pros, me }) => (
            <li key={place} className="grid grid-cols-[7rem_1fr] items-center gap-3 md:grid-cols-[10rem_1fr_9rem]">
              <span className={cx('truncate font-medium', SIDE_TEXT[side])} title={`${placeName(place)}, ${SIDE_NAMES[side]}`}>
                {placeName(place)}
              </span>
              <span className="space-y-1" aria-label={`Profis ${decimal(pros.time)} % der Zeit, du ${decimal(me.time)} %`}>
                <Bar width={pros.time / most} tone="bg-accent" text={`${decimal(pros.time)} %`} />
                {matches > 0 && <Bar width={me.time / most} tone="bg-soft" text={`${decimal(me.time)} %`} />}
              </span>
              <span className="money text-dim text-right text-xs max-md:hidden">{matches > 0 && `du ${me.kills} Kills, ${me.deaths} Tode`}</span>
            </li>
          ))}
        </ul>
      </Card>
    </section>
  )
}

const Bar = ({ width, tone, text }: { width: number; tone: string; text: string }) => (
  <span aria-hidden className="flex items-center gap-2">
    <motion.span initial={{ width: 0 }} animate={{ width: `${width * 80}%` }} className={cx('h-1.5 min-w-0.5 rounded-full', tone)} />
    <span className="money text-dim text-[11px]">{text}</span>
  </span>
)
