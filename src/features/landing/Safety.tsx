import { ArrowUpRight, Boxes, Check, Code, CreditCard, Hand, KeyRound, List, type LucideIcon, Mail, ShieldCheck, Trash2, X } from 'lucide-react'
import { buttonClass } from '@/components/ui/Button'
import { cx } from '@/lib/cx'
import { GITHUB, Section, Settle } from './parts'

const SEEN: { icon: LucideIcon; text: string }[] = [
  { icon: Mail, text: 'Deine E-Mail' },
  { icon: Boxes, text: 'Dein Steam-Name und dein Inventar, wenn du es verbindest' },
  { icon: List, text: 'Deine Listen, Ziele und Loadouts' },
]

const HIDDEN: { icon: LucideIcon; text: string }[] = [
  { icon: KeyRound, text: 'Dein Steam-Passwort' },
  { icon: ShieldCheck, text: 'Deine Codes aus Steam Guard' },
  { icon: CreditCard, text: 'Dein Guthaben und deine Zahlungsdaten' },
]

const PROMISES: { icon: LucideIcon; title: string; text: string }[] = [
  { icon: Hand, title: 'Handelt nie selbst', text: 'Skinwatch rechnet und verlinkt. Jeden Kauf und jeden Verkauf machst du selbst.' },
  { icon: Code, title: 'Nichts versteckt', text: 'Der ganze Quellcode liegt offen auf GitHub. Jeder kann nachsehen, was Skinwatch tut.' },
  { icon: Trash2, title: 'Jederzeit weg', text: 'Du kannst deine Daten mitnehmen und dein Konto selbst löschen, ohne jemanden zu fragen.' },
]

export const Safety = () => (
  <Section id="sicherheit" eyebrow="Sicherheit" title="Dein Steam-Passwort bleibt bei Steam">
    <div className="grid gap-3 md:grid-cols-2 md:gap-4">
      <Sight title="Das sieht Skinwatch" rows={SEEN} />
      <Sight title="Das sieht Skinwatch nie" rows={HIDDEN} never />
    </div>
    <ul className="mt-10 grid gap-8 md:mt-14 md:grid-cols-3">
      {PROMISES.map(({ icon: Icon, title, text }) => (
        <li key={title}>
          <Icon className="text-accent size-5" aria-hidden />
          <h3 className="mt-3 text-base font-semibold tracking-tight">{title}</h3>
          <p className="text-soft mt-1 text-[15px] leading-6 text-pretty">{text}</p>
        </li>
      ))}
    </ul>
    <a href={GITHUB} target="_blank" rel="noopener" className={buttonClass('secondary', 'border-line mt-8 h-11 border px-5 text-[15px]')}>
      Quellcode ansehen
      <ArrowUpRight className="size-4" aria-hidden />
    </a>
  </Section>
)

function Sight({ title, rows, never }: { title: string; rows: typeof SEEN; never?: boolean }) {
  const Mark = never ? X : Check
  return (
    <Settle className={cx('rounded-3xl border p-6 md:p-7', never ? 'border-idle border-dashed' : 'border-line bg-surface')}>
      <h3 className="text-lg font-semibold tracking-tight">{title}</h3>
      <ul className="mt-5 space-y-3">
        {rows.map(({ icon: Icon, text }) => (
          <li key={text} className={cx('flex items-center gap-3 text-[15px]', never && 'text-soft')}>
            <span className={cx('flex size-10 shrink-0 items-center justify-center rounded-xl', never ? 'border-line border' : 'bg-raised')}>
              <Icon className="size-4.5" aria-hidden />
            </span>
            <span className="min-w-0 flex-1 leading-5">{text}</span>
            <Mark className={cx('size-4.5 shrink-0', never ? 'text-bad' : 'text-accent')} strokeWidth={2.5} aria-hidden />
          </li>
        ))}
      </ul>
    </Settle>
  )
}
