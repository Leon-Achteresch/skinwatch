import { Boxes, type LucideIcon, Scale, UserRoundPlus } from 'lucide-react'
import { Section, Settle } from './parts'

const STEPS: { icon: LucideIcon; title: string; text: string; color: string }[] = [
  { icon: UserRoundPlus, title: 'Konto anlegen', text: 'E-Mail und Passwort, mehr nicht. Du bist sofort drin.', color: '#4b69ff' },
  { icon: Boxes, title: 'Skins eintragen', text: 'Lade dein Inventar über dein Steam-Profil oder such dir einzelne Skins aus.', color: '#d32ce6' },
  { icon: Scale, title: 'Plan abarbeiten', text: 'Du siehst Schritt für Schritt, was du wo verkaufst und kaufst, mit Link zur Seite.', color: '#eb4b4b' },
]

export const Steps = () => (
  <Section id="schritte" eyebrow="So geht's" title="In drei Schritten zum besten Tausch">
    <ol className="grid gap-3 md:grid-cols-3 md:gap-4">
      {STEPS.map(({ icon: Icon, title, text, color }, index) => (
        <li key={title}>
          <Settle delay={index * 0.08} className="border-line bg-surface relative isolate h-full overflow-hidden rounded-3xl border p-6 pb-8 md:p-7 md:pb-10">
            <span aria-hidden style={{ color }} className="absolute inset-0 -z-10">
              <span className="absolute inset-0 opacity-20 [background:radial-gradient(90%_70%_at_50%_100%,currentColor,transparent)]" />
              <span className="absolute inset-x-0 bottom-0 h-1 bg-current" />
            </span>
            <div className="flex items-center justify-between">
              <span className="border-line bg-raised flex size-12 items-center justify-center rounded-2xl border">
                <Icon className="size-5.5" aria-hidden />
              </span>
              <span aria-hidden className="text-dim/50 font-mono text-5xl leading-none tracking-tighter">
                {index + 1}
              </span>
            </div>
            <h3 className="mt-14 text-lg font-semibold tracking-tight md:mt-20">{title}</h3>
            <p className="text-soft mt-1.5 text-[15px] leading-6 text-pretty">{text}</p>
          </Settle>
        </li>
      ))}
    </ol>
  </Section>
)
