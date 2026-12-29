import { Check, ThumbsDown, ThumbsUp } from 'lucide-react'
import { motion } from 'motion/react'
import type { LookPiece } from '@/bindings/LookPiece'
import { TextInput } from '@/components/ui/Controls'
import { Badge, ItemImage } from '@/components/ui/Display'
import { ActivePill, Reveal, Rise } from '@/components/ui/Motion'
import { skinParts } from '@/features/loadout/slots'
import { cx } from '@/lib/cx'
import { formatRoundMoney } from '@/lib/format'
import type { Place, Verdict, Verdicts } from './model'

export const MAX_COMMENT = 600
const POP = { type: 'spring', visualDuration: 0.35, bounce: 0.55 } as const

export function PlaceChoices({ place, index, shown, verdicts, onShow, onJudge }: {
  place: Place
  index: number
  shown: LookPiece
  verdicts: Verdicts
  onShow: (piece: LookPiece) => void
  onJudge: (name: string, verdict: Verdict) => void
}) {
  const several = place.pieces.length > 1
  return (
    <Rise index={index} role="group" aria-label={place.id}>
      <h3 className="mb-1.5 flex items-baseline gap-2 px-1">
        <span className="label-mono">{place.id}</span>
        {several && <span className="text-accent text-[11px]">Such dir eins aus</span>}
      </h3>
      <ul className="space-y-1.5">
        {place.pieces.map((piece) => (
          <Choice
            key={piece.item.name}
            piece={piece}
            place={place.id}
            active={several && piece === shown}
            verdict={verdicts[piece.item.name]!}
            onShow={() => onShow(piece)}
            onJudge={(verdict) => onJudge(piece.item.name, verdict)}
          />
        ))}
      </ul>
    </Rise>
  )
}

function Choice({ piece, place, active, verdict, onShow, onJudge }: {
  piece: LookPiece
  place: string
  active: boolean
  verdict: Verdict
  onShow: () => void
  onJudge: (verdict: Verdict) => void
}) {
  const { item, buy, owned, stickers } = piece
  const { title, subtitle, wear } = skinParts(item.name)
  return (
    <li className={cx('relative rounded-2xl border', active ? 'border-accent/60' : 'border-line bg-surface', verdict.liked === false && 'bg-canvas')}>
      {active && <ActivePill id={`choice-${place}`} value={item.name} radius={15} className="bg-accent/5" />}
      <div className="relative flex items-center gap-2 p-2">
        <motion.button
          type="button"
          onClick={onShow}
          whileTap={{ scale: 0.98 }}
          aria-label={`${item.name} ansehen`}
          className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
        >
          <motion.span animate={{ opacity: verdict.liked === false ? 0.4 : 1, scale: verdict.liked ? 1.06 : 1 }} transition={POP} className="shrink-0">
            <ItemImage src={item.imageUrl} size="large" decor={{ stickers }} className="h-14 w-20 bg-transparent!" />
          </motion.span>
          <span className="min-w-0">
            <span className="block truncate font-medium">{title}</span>
            <span className="text-dim block truncate text-[11px] leading-4">{[subtitle, wear].filter(Boolean).join(' · ')}</span>
            <span className="mt-0.5 flex items-center gap-1.5 text-xs">
              {owned ? (
                <Badge tone="accent">
                  <Check className="size-3" aria-hidden /> Deins
                </Badge>
              ) : buy ? (
                <span className="money">ab {formatRoundMoney(buy.lowCents)}</span>
              ) : (
                <span className="text-dim">Preis unbekannt</span>
              )}
            </span>
          </span>
        </motion.button>
        <Thumbs name={item.name} verdict={verdict} onJudge={onJudge} />
      </div>
      <Reveal show={verdict.liked !== null}>
        <div className="px-2 pb-2">
          <TextInput
            aria-label={`Kommentar zu ${title}`}
            placeholder={verdict.liked ? 'Was gefällt dir daran?' : 'Was stört dich?'}
            maxLength={MAX_COMMENT}
            value={verdict.comment}
            onChange={(event) => onJudge({ ...verdict, comment: event.target.value })}
          />
        </div>
      </Reveal>
    </li>
  )
}

export function Thumbs({ name, verdict, onJudge }: { name: string; verdict: Verdict; onJudge: (verdict: Verdict) => void }) {
  const judge = (liked: boolean) => onJudge({ ...verdict, liked: verdict.liked === liked ? null : liked })
  return (
    <span className="flex shrink-0 gap-1">
      <Thumb label={`${name} gefällt mir`} active={verdict.liked === true} good onClick={() => judge(true)} />
      <Thumb label={`${name} gefällt mir nicht`} active={verdict.liked === false} onClick={() => judge(false)} />
    </span>
  )
}

function Thumb({ label, active, good = false, onClick }: { label: string; active: boolean; good?: boolean; onClick: () => void }) {
  const Icon = good ? ThumbsUp : ThumbsDown
  return (
    <motion.button
      type="button"
      aria-label={label}
      aria-pressed={active}
      title={label}
      onClick={onClick}
      whileHover={{ y: good ? -2 : 2 }}
      whileTap={{ scale: 0.8 }}
      className={cx(
        'inline-flex size-8 items-center justify-center rounded-full touch:size-11 [&_svg]:size-4',
        !active && 'bg-raised text-soft hover:text-ink',
        active && (good ? 'bg-accent text-on-accent' : 'bg-bad/20 text-alarm'),
      )}
    >
      <motion.span key={String(active)} className="flex" initial={active ? { scale: 0.4, rotate: good ? -35 : 35 } : false} animate={{ scale: 1, rotate: 0 }} transition={POP}>
        <Icon aria-hidden />
      </motion.span>
    </motion.button>
  )
}
