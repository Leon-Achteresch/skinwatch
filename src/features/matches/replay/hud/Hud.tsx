import { Bomb, ChevronLeft, ChevronRight, Cloud, Crosshair, EyeOff, Flame, HardHat, Heart, Link2, Shield, Skull, ThumbsUp, TrendingDown, TrendingUp, Wrench, Zap } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { memo, type ReactNode } from 'react'
import type { MatchKill } from '@/bindings/MatchKill'
import type { MatchReport } from '@/bindings/MatchReport'
import type { MatchRound } from '@/bindings/MatchRound'
import type { MatchSide } from '@/bindings/MatchSide'
import type { ShownSkin } from '@/bindings/ShownSkin'
import { ItemImage } from '@/components/ui/Display'
import { cx } from '@/lib/cx'
import { splitName } from '@/lib/format'
import { percent, type Verdict } from '../../highlights'
import { clock, ENDS, SIDE_FILL, SIDE_NAMES, SIDE_TEXT, sideOf, TICKS } from '../../model'
import { type Pose, UNKNOWN_RESERVE } from '../decode'
import { factsOf, heldOf } from '../stage/guns'
import { bagOf, iconOf } from './icons'

const ROUND_SECONDS = 115
export const FUSE_SECONDS = 40
const LOW = 25
export const PLACES = 5
const MONEY = new Intl.NumberFormat('de-DE')
const GUNS = new Set(['long', 'short', 'pistol', 'twin'])

export const Panel = ({ className, children }: { className?: string; children: ReactNode }) => <div className={cx('bg-canvas/78 rounded-2xl border border-white/8', className)}>{children}</div>

export function WeaponIcon({ weapon, className }: { weapon: string; className?: string }) {
  if (weapon === 'Feuer') return <Flame className="size-4" aria-label={weapon} />
  const icon = iconOf(weapon)
  if (!icon) return weapon === 'Umgebung' || weapon === 'Andere' ? <Skull className="size-3.5" aria-label={weapon} /> : <span className="text-soft text-[11px]">{weapon}</span>
  return <img src={icon.src} alt={weapon} draggable={false} width={icon.width} height={icon.height} className={cx('shrink-0 object-contain', className)} />
}

export function Squad({ report, team, poses, side, me, focus, isBuying, onChoose }: {
  report: MatchReport
  team: number
  poses: readonly (Pose | null)[]
  side: MatchSide
  me: number | null
  focus: number | null
  isBuying: boolean
  onChoose: (player: number) => void
}) {
  const members = squadOf(report, team)
  return (
    <ul aria-label={`Team ${SIDE_NAMES[side]}`} className="pointer-events-auto flex gap-1.5 max-md:max-w-38 max-md:min-w-0 max-md:flex-1 max-md:gap-0.5">
      {members.map((index, place) => {
        const { name } = report.players[index]!
        const pose = poses[index] ?? null
        const alive = !!pose?.alive
        const digit = place < PLACES ? (team * PLACES + place + 1) % 10 : null
        return (
          <li key={index} className="max-md:min-w-0 max-md:flex-1">
            <button
              type="button"
              aria-pressed={index === focus}
              aria-label={`${name}, ${alive ? `${pose.health} Leben, ${pose.weapon}` : 'ausgeschaltet'}`}
              title={digit === null ? name : `${name} (Taste ${digit})`}
              onClick={() => onChoose(index)}
              className="group flex w-16 flex-col items-center gap-0.5 max-xl:w-13 max-lg:w-11 max-md:w-full"
            >
              <span className={cx('relative flex h-9 w-full items-center justify-center overflow-hidden rounded-lg border max-md:h-8', index === focus ? 'border-accent' : 'border-white/10 group-hover:border-white/35', alive ? 'bg-canvas/78' : 'bg-canvas/50')}>
                <span aria-hidden className={cx('absolute inset-x-0 bottom-0 opacity-30 transition-[height] duration-200', SIDE_FILL[side])} style={{ height: `${alive ? pose.health : 0}%` }} />
                {alive ? (
                  <>
                    <span className="relative flex w-full justify-center px-1.5 pb-1.5 max-lg:hidden">
                      <WeaponIcon weapon={heldOf(pose)} className="h-3.5 w-full" />
                    </span>
                    <span aria-hidden className="relative text-xs font-semibold lg:hidden">
                      {name.trim().charAt(0).toUpperCase()}
                    </span>
                    <span className={cx('money absolute right-1 bottom-0 text-[10px] leading-3.5 font-semibold max-md:hidden', pose.health <= LOW && 'text-alarm')}>{pose.health}</span>
                    {pose.bomb && <Bomb className="text-warn absolute top-0.5 right-0.5 size-3" aria-hidden />}
                    {pose.kit && <Wrench className="text-info absolute top-0.5 right-0.5 size-2.5 max-md:hidden" aria-hidden />}
                  </>
                ) : (
                  <Skull className="text-dim size-3.5" aria-hidden />
                )}
                <span aria-hidden className="money text-dim absolute top-0 left-1 text-[9px] leading-3.5 max-lg:hidden">
                  {digit}
                </span>
              </span>
              <span className={cx('w-full truncate text-center text-[10px] leading-3 font-medium [text-shadow:0_1px_3px_#000] max-md:hidden', index === me ? 'text-accent' : alive ? 'text-ink' : 'text-dim')}>
                {isBuying && pose ? <span className="money">{MONEY.format(pose.money)} $</span> : name}
              </span>
            </button>
          </li>
        )
      })}
    </ul>
  )
}

export const squadOf = ({ players }: MatchReport, team: number) => players.flatMap((player, index) => (player.team === team ? [index] : []))

export function Scoreboard({ round, count, score, tick, isPlanted, children }: { round: MatchRound; count: number; score: readonly [number, number]; tick: number; isPlanted: boolean; children: ReactNode }) {
  const since = (tick - round.live) / TICKS
  const isBuying = since < 0
  const fuse = isPlanted ? Math.max(0, FUSE_SECONDS - (tick - round.planted!) / TICKS) : null
  const left = fuse ?? (isBuying ? -since : Math.max(0, ROUND_SECONDS - since))
  const isOver = tick >= round.end
  return (
    <Panel className="flex w-36 shrink-0 flex-col items-center px-3 pt-1.5 pb-2 max-md:w-24 max-md:px-2">
      <div className="money flex w-full items-center justify-between text-xl leading-6 font-semibold max-md:text-base">
        <span className={SIDE_TEXT[round.sides[0]]}>{score[0]}</span>
        <span role="timer" className={cx('flex items-center gap-1 text-lg max-md:text-sm', fuse !== null && 'text-bad')}>
          {fuse !== null && <Bomb className="size-4 max-md:size-3" aria-label="Bombe gelegt" />}
          {isOver ? 'Ende' : fuse === null ? clock(Math.floor(left)) : Math.ceil(left)}
        </span>
        <span className={SIDE_TEXT[round.sides[1]]}>{score[1]}</span>
      </div>
      {fuse === null ? (
        <p className="text-dim text-[10px] leading-3.5">{isBuying ? 'Kaufzeit' : `Runde ${round.number} von ${count}`}</p>
      ) : (
        <div className="bg-active mt-1 mb-1 h-1 w-full overflow-hidden rounded-full">
          <span className="bg-bad block h-full rounded-full" style={{ width: `${(left / FUSE_SECONDS) * 100}%` }} />
        </div>
      )}
      {children}
    </Panel>
  )
}

export const Chance = ({ value, sides }: { value: number; sides: MatchRound['sides'] }) => {
  const first = sides[0] === 't' ? value : 1 - value
  return (
    <div role="img" aria-label={`Siegchance T ${Math.round(value * 100)} Prozent`} title="Wer die Runde wahrscheinlich gewinnt" className="money mt-1 flex w-full items-center gap-1.5 text-[10px] leading-3">
      <span className={SIDE_TEXT[sides[0]]}>{Math.round(first * 100)}</span>
      <span className={cx('flex h-1 flex-1 overflow-hidden rounded-full', SIDE_FILL[sides[1]])}>
        <span className={cx('border-canvas block h-full border-r-2 transition-[width] duration-300', SIDE_FILL[sides[0]])} style={{ width: `${first * 100}%` }} />
      </span>
      <span className={SIDE_TEXT[sides[1]]}>{Math.round((1 - first) * 100)}</span>
    </div>
  )
}

export const Jump = ({ change }: { change: number }) => (
  <motion.p
    role="status"
    title="So hat sich die Siegchance gerade geändert"
    initial={{ opacity: 0, y: -10, scale: 0.8 }}
    animate={{ opacity: 1, y: 0, scale: 1 }}
    exit={{ opacity: 0, transition: { duration: 0.15 } }}
    className={cx('money text-canvas flex h-7 items-center gap-1.5 rounded-full pr-3 pl-2.5 text-sm font-semibold [&_svg]:size-4', change > 0 ? 'bg-accent' : 'bg-warn')}
  >
    {change > 0 ? <TrendingUp aria-hidden /> : <TrendingDown aria-hidden />} {percent(change)} <span className="font-medium max-md:sr-only">Siegchance</span>
  </motion.p>
)

interface Kills {
  kills: readonly MatchKill[]
  report: MatchReport
  focus: number | null
}

const isSame = (one: Kills, two: Kills) => one.focus === two.focus && one.report === two.report && one.kills.length === two.kills.length && one.kills.every((kill, index) => kill === two.kills[index])

export const Feed = memo(function Feed({ kills, report, focus }: Kills) {
  const nameOf = (round: number, player: number) => <span className={cx('max-w-30 truncate font-semibold max-md:max-w-18', SIDE_TEXT[sideOf(report, round, player)])}>{report.players[player]!.name}</span>
  return (
    <ul aria-label="Ausgeschaltet" className="flex flex-col items-end gap-1">
      <AnimatePresence initial={false}>
        {kills.map((kill) => (
          <motion.li
            key={`${kill.tick}-${kill.victim}`}
            layout
            initial={{ opacity: 0, x: 24 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 12 }}
            className={cx('bg-canvas/80 flex h-7 items-center gap-1.5 rounded-lg border px-2 text-xs max-md:h-6 max-md:text-[11px]', focus !== null && (kill.killer === focus || kill.victim === focus) ? 'border-accent/70' : 'border-transparent')}
          >
            {kill.killer !== null && kill.killer !== kill.victim && nameOf(kill.round, kill.killer)}
            {kill.assister !== null && (
              <span className="text-dim flex items-center gap-1 max-md:hidden">
                + {kill.flashAssist && <Zap className="size-3" aria-label="mit Blendgranate" />}
                {nameOf(kill.round, kill.assister)}
              </span>
            )}
            {kill.blind && <EyeOff className="text-soft size-3" aria-label="geblendet" />}
            <WeaponIcon weapon={kill.weapon} className="h-3.5 w-auto max-w-14" />
            {kill.smoke && <Cloud className="text-soft size-3" aria-label="durch Rauch" />}
            {kill.wallbang && <Link2 className="text-soft size-3" aria-label="durch die Wand" />}
            {kill.headshot && <Crosshair className="text-bad size-3.5" aria-label="Kopftreffer" />}
            {nameOf(kill.round, kill.victim)}
          </motion.li>
        ))}
      </AnimatePresence>
    </ul>
  )
}, isSame)

function Meter({ icon, value, label, isBig, isLow }: { icon: ReactNode; value: number; label: string; isBig?: boolean; isLow?: boolean }) {
  return (
    <div role="img" aria-label={`${value} ${label}`} className={cx('space-y-1', isBig ? 'w-24 max-md:w-17' : 'w-16 max-md:w-12')}>
      <p className={cx('money flex items-center gap-1.5 leading-none font-semibold', isBig ? 'text-3xl max-md:text-xl' : 'text-xl max-md:text-base', isLow && 'text-bad')}>
        <span className={cx('[&_svg]:size-4 max-md:[&_svg]:size-3.5', isLow ? 'text-bad' : 'text-soft')}>{icon}</span>
        {value}
      </p>
      <div className="h-1 overflow-hidden rounded-full bg-white/15">
        <span className={cx('block h-full rounded-full transition-[width] duration-200', isLow ? 'bg-bad' : isBig ? 'bg-accent' : 'bg-soft')} style={{ width: `${Math.min(100, value)}%` }} />
      </div>
    </div>
  )
}

export const Vitals = ({ pose }: { pose: Pose }) => (
  <Panel className="flex items-end gap-4 px-4 py-3 max-md:gap-2.5 max-md:px-2.5 max-md:py-2">
    <Meter icon={<Heart aria-hidden />} value={pose.health} label="Leben" isBig isLow={pose.health <= LOW} />
    <Meter icon={pose.helmet ? <HardHat aria-hidden /> : <Shield aria-hidden />} value={pose.armor} label={pose.helmet ? 'Rüstung mit Helm' : 'Rüstung'} />
    <span className="money text-accent text-sm leading-none font-semibold max-md:hidden">{MONEY.format(pose.money)} $</span>
  </Panel>
)

export function Arms({ pose, skin, onOpen }: { pose: Pose; skin: ShownSkin | null; onOpen: () => void }) {
  const facts = factsOf(pose.weapon)
  const { main, pistol, grenades } = bagOf(pose.load)
  const reserve = pose.reserve === UNKNOWN_RESERVE ? facts.spare : pose.reserve
  const hasAmmo = pose.ammo !== null && GUNS.has(facts.hold)
  const others = [main, pistol].filter((name): name is string => name !== null && name !== pose.weapon)
  return (
    <Panel className="relative flex items-end gap-4 px-4 py-3 max-md:gap-2.5 max-md:px-2.5 max-md:py-2">
      <div className="flex flex-col items-end gap-1.5">
        <span className="flex h-3.5 items-center gap-2 opacity-60 max-md:hidden">
          {others.map((name) => (
            <WeaponIcon key={name} weapon={name} className="h-3 w-auto" />
          ))}
        </span>
        <span className="flex h-4 items-center gap-1.5">
          {grenades.map((name, slot) => (
            <span key={slot} className={cx(name === pose.weapon ? 'opacity-100' : 'opacity-60')}>
              <WeaponIcon weapon={name} className="h-4 w-auto" />
            </span>
          ))}
          {pose.bomb && <Bomb className="text-warn size-4" aria-label="trägt die Bombe" />}
          {pose.kit && <Wrench className="text-info size-3.5" aria-label="hat ein Entschärfungskit" />}
        </span>
      </div>
      {skin && (
        <button type="button" title={`${skin.item.name} ansehen (I)`} aria-label={`${skin.item.name} ansehen`} onClick={onOpen} className="pointer-events-auto -my-1 after:absolute after:inset-0 max-md:hidden">
          <ItemImage src={skin.item.imageUrl} glow={skin.item.rarityColor} className="h-13 w-22 bg-transparent!" />
        </button>
      )}
      <div className="flex min-w-22 flex-col items-end gap-1.5 max-md:min-w-14">
        <span className={cx('flex', skin && 'md:hidden')}>
          <WeaponIcon weapon={heldOf(pose)} className="h-5 w-auto max-md:h-3.5" />
        </span>
        {hasAmmo ? (
          <p role="img" className="money leading-none font-semibold whitespace-nowrap" aria-label={`${pose.ammo} Schuss${reserve === null ? '' : `, ${reserve} in Reserve`}`}>
            <span className={cx('text-3xl max-md:text-xl', pose.ammo! <= 5 && 'text-bad')}>{pose.ammo}</span>
            {reserve !== null && <span className="text-dim text-base max-md:text-xs"> / {reserve}</span>}
          </p>
        ) : (
          !skin && <p className="text-soft text-xs leading-4">{pose.weapon}</p>
        )}
        {skin && (
          <p className="flex max-w-36 items-center gap-1.5 text-xs leading-4 max-md:max-w-22 max-md:text-[10px]">
            <span aria-hidden className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: skin.item.rarityColor ?? undefined }} />
            <span className="truncate">{splitName(skin.item.name).title}</span>
          </p>
        )}
      </div>
    </Panel>
  )
}

export function NamePlate({ name, side, isMe, kills, deaths, isDead, onStep }: { name: string; side: MatchSide; isMe: boolean; kills: number; deaths: number; isDead: boolean; onStep: (way: 1 | -1) => void }) {
  return (
    <Panel className="pointer-events-auto flex h-10 min-w-0 items-center gap-1 px-1 max-md:h-11">
      <button type="button" aria-label="Voriger Spieler" onClick={() => onStep(-1)} className="text-dim hover:text-ink flex size-8 shrink-0 items-center justify-center">
        <ChevronLeft className="size-4" aria-hidden />
      </button>
      <span aria-hidden className={cx('size-2 shrink-0 rounded-full', SIDE_FILL[side])} />
      <span className={cx('min-w-0 truncate px-0.5 font-semibold', isMe && 'text-accent')}>{name}</span>
      {isDead && <Skull className="text-dim size-3.5 shrink-0" aria-label="ausgeschaltet" />}
      <span className="money text-dim shrink-0 text-xs max-md:hidden" title="Kills und Tode in diesem Match">
        {kills} / {deaths}
      </span>
      <button type="button" aria-label="Nächster Spieler" onClick={() => onStep(1)} className="text-dim hover:text-ink flex size-8 shrink-0 items-center justify-center">
        <ChevronRight className="size-4" aria-hidden />
      </button>
    </Panel>
  )
}

export const Banner = ({ round, verdict, isMe, onNext }: { round: MatchRound; verdict: Verdict; isMe: boolean; onNext?: () => void }) => (
  <motion.div initial={{ opacity: 0, y: -18, scale: 0.94 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -10 }} role="status" className="max-w-full px-3">
    <Panel className="flex items-center gap-3 py-2.5 pr-3 pl-5 max-md:py-2 max-md:pl-3.5">
      <span aria-hidden className={cx('h-9 w-1 shrink-0 rounded-full', SIDE_FILL[round.winner])} />
      <span className="min-w-0">
        <b className={cx('block text-base leading-5 font-semibold', SIDE_TEXT[round.winner])}>{SIDE_NAMES[round.winner]} gewinnt die Runde</b>
        <span className="text-soft block text-xs leading-4">{verdict.tick === null ? ENDS[round.reason] : verdict.text}</span>
      </span>
      {verdict.own && (
        <span className={cx('flex shrink-0 items-center gap-1 rounded-full px-2 py-1 text-[11px] leading-4 font-medium max-md:hidden', verdict.own === 'carried' ? 'bg-accent/12 text-accent' : 'bg-warn/12 text-warn')}>
          {verdict.own === 'carried' ? <ThumbsUp className="size-3" aria-hidden /> : <TrendingDown className="size-3" aria-hidden />}
          {verdict.own === 'cost' ? 'Hat gekostet' : isMe ? 'Du hast getragen' : 'Hat getragen'}
        </span>
      )}
      {onNext && (
        <button type="button" onClick={onNext} className="bg-ink text-canvas pointer-events-auto flex h-8 shrink-0 items-center gap-1 rounded-full pr-2.5 pl-3.5 text-xs font-medium touch:h-11">
          Nächste Runde <ChevronRight className="size-3.5" aria-hidden />
        </button>
      )}
    </Panel>
  </motion.div>
)

export const Defusing = ({ name, part }: { name: string; part: number }) => (
  <Panel className="w-60 px-4 py-2.5">
    <p className="flex items-center gap-2 text-xs font-medium">
      <Wrench className="text-info size-3.5" aria-hidden /> <span className="truncate">{name} entschärft</span>
    </p>
    <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-white/15">
      <span className="bg-info block h-full rounded-full transition-[width] duration-100" style={{ width: `${Math.min(1, part) * 100}%` }} />
    </div>
  </Panel>
)
