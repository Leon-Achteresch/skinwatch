import { ArrowDown, ArrowUp, BookOpen, Dumbbell, Play, Target, TrendingUp } from 'lucide-react'
import { motion } from 'motion/react'
import { useState } from 'react'
import type { ViewProps } from '@/App'
import type { Area } from '@/bindings/Area'
import type { Focus } from '@/bindings/Focus'
import type { MatchCard } from '@/bindings/MatchCard'
import type { Measure } from '@/bindings/Measure'
import { Button } from '@/components/ui/Button'
import { Card, EmptyState, Skeleton } from '@/components/ui/Display'
import { ErrorText, Rise } from '@/components/ui/Motion'
import { dayLabel, ROW_BUTTON } from '@/features/alerts/logic'
import { errorMessage } from '@/lib/api'
import { cx } from '@/lib/cx'
import { useKnowledge, useTraining } from '@/lib/queries'
import { Grades } from './Grades'
import { mapName } from './maps'
import { measured, overall, toneOf } from './model'
import type { Start } from './replay/ReplayView'

export function TrainingPanel({ cards, onOpen }: { cards: MatchCard[]; onOpen: (id: string, start?: Start) => void } & Pick<ViewProps, 'goTo'>) {
  const own = cards.filter(({ reference, me }) => !reference && me !== null)
  const maps = [...new Set(own.map(({ map }) => map))]
  const [map, setMap] = useState<string | null>(null)
  const { data, error } = useTraining(map)
  const practice = own.find((card) => card.hasReplay && (map === null || card.map === map))
  if (error && !data) return <ErrorText className="text-warn">{errorMessage(error)}</ErrorText>
  if (!data) return <Skeleton className="h-72 rounded-2xl!" />
  return (
    <>
      {data.matches === 0 ? (
        <EmptyState icon={<Dumbbell />} title="Dein Trainingsplan wartet auf ein Match" text="Lade eine Demo und wähle aus, wer du bist. Dann siehst du, was dir am meisten bringt." />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <select aria-label="Karte" value={map ?? ''} onChange={(event) => setMap(event.target.value || null)} className="border-line bg-surface h-8 rounded-full border px-3 touch:h-11">
              <option value="">Alle Karten</option>
              {maps.map((name) => (
                <option key={name} value={name}>
                  {mapName(name)}
                </option>
              ))}
            </select>
            <p className="text-dim flex-1 text-xs">
              Aus {data.matches} {data.matches === 1 ? 'Match' : 'Matches'}
            </p>
            {practice && (
              <Button variant="accent" onClick={() => onOpen(practice.id, { round: 1, player: practice.me!, quiz: true })}>
                <Play className="size-4" aria-hidden /> Eigene Fehler üben
              </Button>
            )}
          </div>
          <div className="grid gap-5 lg:grid-cols-[2fr_1fr]">
            <Card className="p-5">
              <h2 className="mb-4 font-semibold">Deine Noten</h2>
              <Grades areas={data.areas} />
            </Card>
            <Trend cards={own.filter((card) => map === null || card.map === map)} />
          </div>
          {data.focus.length > 0 && (
            <section aria-labelledby="focus-title">
              <h2 id="focus-title" className="flex items-center gap-2 text-base font-semibold">
                <Target className="text-accent size-4.5" aria-hidden /> Daran arbeitest du jetzt
              </h2>
              <ol className="mt-3 grid gap-3 lg:grid-cols-3">
                {data.focus.map((focus, index) => (
                  <li key={focus.id} className="flex">
                    <Rise index={index} className="flex w-full">
                      <FocusCard focus={focus} place={index + 1} cards={cards} onOpen={onOpen} />
                    </Rise>
                  </li>
                ))}
              </ol>
            </section>
          )}
          <section aria-labelledby="measures-title">
            <h2 id="measures-title" className="text-base font-semibold">
              Du im Vergleich
            </h2>
            <p className="text-soft flex flex-wrap items-center gap-x-4">
              <span className="flex items-center gap-1.5">
                <span className="bg-ink h-3 w-0.5" aria-hidden /> üblicher Wert
              </span>
              <span className="flex items-center gap-1.5">
                <span className="bg-accent size-2 rounded-full" aria-hidden /> Profis
              </span>
            </p>
            <div className="mt-3 grid gap-3 lg:grid-cols-2">
              {data.areas.map((area) => (
                <AreaCard key={area.category} area={area} />
              ))}
            </div>
          </section>
        </>
      )}
      <Knowledge />
    </>
  )
}

function Trend({ cards }: { cards: MatchCard[] }) {
  const points = cards
    .slice(0, 12)
    .reverse()
    .map((card) => ({ card, grade: overall(card.areas) ?? 0 }))
  return (
    <Card className="flex flex-col p-5">
      <h2 className="flex items-center gap-2 font-semibold">
        <TrendingUp className="text-accent size-4" aria-hidden /> Verlauf
      </h2>
      <ol className="mt-3 flex min-h-24 flex-1 items-end gap-1.5">
        {points.map(({ card, grade }, index) => (
          <li key={card.id} title={`${mapName(card.map)}, ${dayLabel(card.playedAt)}: ${Math.round(grade)}`} className="flex h-full min-w-0 flex-1 flex-col justify-end">
            <span className="money text-dim text-center text-[11px]">{Math.round(grade)}</span>
            <motion.span
              initial={{ height: 0 }}
              animate={{ height: `${Math.max(4, grade * 0.8)}%` }}
              transition={{ delay: index * 0.03, type: 'spring', bounce: 0.25 }}
              className={cx('rounded-md', index === points.length - 1 ? 'bg-accent' : 'bg-active')}
            />
          </li>
        ))}
      </ol>
    </Card>
  )
}

function FocusCard({ focus, place, cards, onOpen }: { focus: Focus; place: number; cards: MatchCard[]; onOpen: (id: string, start?: Start) => void }) {
  const Arrow = focus.lowerIsBetter ? ArrowDown : ArrowUp
  return (
    <article className="border-line bg-surface relative flex w-full flex-col overflow-hidden rounded-2xl border p-4">
      <span aria-hidden className="money text-raised absolute -top-4 right-2 text-8xl font-bold">
        {place}
      </span>
      <h3 className="relative pr-14 font-semibold">{focus.label}</h3>
      <p className="money relative mt-2 flex items-baseline gap-2">
        <span className="text-warn text-2xl font-semibold">{measured(focus.value, focus.unit)}</span>
        <span className="text-accent flex items-center gap-1 font-medium">
          <Arrow className="size-3.5" aria-label="Ziel" /> {measured(focus.goal, focus.unit)}
        </span>
      </p>
      <p className="text-soft relative mt-2">{focus.why}</p>
      <ul className="mt-3 space-y-1.5">
        {focus.drills.map((drill) => (
          <li key={drill} className="flex gap-2">
            <Dumbbell className="text-accent mt-0.5 size-3.5 shrink-0" aria-hidden /> {drill}
          </li>
        ))}
      </ul>
      {focus.examples.length > 0 && (
        <div className="mt-auto flex flex-wrap gap-1.5 pt-4">
          {focus.examples.slice(0, 3).map((example) => {
            const card = cards.find(({ id }) => id === example.matchId)
            return (
              card && (
                <Button key={`${example.matchId}-${example.tick}`} className="px-3!" onClick={() => onOpen(card.id, card.hasReplay ? { round: example.round, tick: example.tick, player: card.me ?? undefined } : undefined)}>
                  <Play className="size-3.5" aria-hidden /> {mapName(card.map)}, Runde {example.round}
                </Button>
              )
            )
          })}
        </div>
      )}
    </article>
  )
}

function AreaCard({ area: { label, score, measures } }: { area: Area }) {
  return (
    <Card className="p-4">
      <h3 className="flex justify-between font-semibold">
        {label} <span className={cx('money', toneOf(score))}>{score === null ? '–' : Math.round(score)}</span>
      </h3>
      <ul className="mt-3 space-y-3.5">
        {measures.map((measure) => (
          <MeasureRow key={measure.id} measure={measure} />
        ))}
      </ul>
    </Card>
  )
}

function MeasureRow({ measure: { label, explained, unit, value, usual, pro, score } }: { measure: Measure }) {
  const known = [value, usual, pro].filter((one) => one !== null)
  const most = Math.max(...known.map(Math.abs), 0.001) * 1.15
  const least = Math.min(0, ...known) < 0 ? -most : 0
  const at = (one: number) => `${((one - least) / (most - least)) * 100}%`
  return (
    <li title={explained}>
      <p className="flex justify-between gap-3">
        <span>{label}</span>
        <span className={cx('money font-semibold', toneOf(score))}>{measured(value, unit)}</span>
      </p>
      <span aria-hidden className="bg-raised relative mt-1.5 block h-1.5 rounded-full">
        {value !== null && (
          <motion.span
            initial={{ width: 0 }}
            animate={{ width: `${(Math.abs(value) / (most - least)) * 100}%` }}
            className="bg-idle absolute inset-y-0 rounded-full"
            style={{ left: at(Math.min(0, value)) }}
          />
        )}
        <span className="bg-ink absolute -top-0.75 h-3 w-0.5" style={{ left: at(usual) }} />
        {pro !== null && <span className="bg-accent ring-surface absolute -top-0.5 -ml-1.25 size-2.5 rounded-full ring-2" style={{ left: at(pro) }} />}
      </span>
      <p className="money text-dim mt-1 text-[11px]">
        üblich {measured(usual, unit)}
        {pro !== null && `, Profis ${measured(pro, unit)}`}
      </p>
    </li>
  )
}

function Knowledge() {
  const { data } = useKnowledge()
  const [open, setOpen] = useState<string | null>(null)
  if (!data) return null
  return (
    <section aria-labelledby="knowledge-title">
      <h2 id="knowledge-title" className="flex items-center gap-2 text-base font-semibold">
        <BookOpen className="text-accent size-4.5" aria-hidden /> Wissen
      </h2>
      <ul className="mt-3 grid gap-2 md:grid-cols-2 lg:grid-cols-3 lg:items-start">
        {data.map(({ id, title, text, points }) => {
          const isOpen = open === id
          return (
            <motion.li layout key={id} className="border-line bg-surface hover:border-idle relative rounded-2xl border p-4">
              <h3 className="font-semibold">
                <button type="button" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : id)} className={ROW_BUTTON}>
                  {title}
                </button>
              </h3>
              <p className="text-soft mt-1">{text}</p>
              {isOpen && (
                <motion.ul initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="mt-3 space-y-1.5">
                  {points.map((point) => (
                    <li key={point} className="flex gap-2">
                      <span className="bg-accent mt-2 size-1.5 shrink-0 rounded-full" aria-hidden /> {point}
                    </li>
                  ))}
                </motion.ul>
              )}
            </motion.li>
          )
        })}
      </ul>
    </section>
  )
}

