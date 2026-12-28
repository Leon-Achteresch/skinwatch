import { Plus } from 'lucide-react'
import type { ReactNode } from 'react'
import { PageLink } from '@/features/legal/PageLink'
import { Section } from './parts'

const QUESTIONS: { question: string; answer: ReactNode }[] = [
  {
    question: 'Was kostet Skinwatch?',
    answer: 'Nichts. Es gibt kein Abo und keine Werbung. Gebühren zahlst du nur bei den Marktplätzen, auf denen du handelst, und die sind im Plan schon eingerechnet.',
  },
  {
    question: 'Kauft oder verkauft Skinwatch für mich?',
    answer: 'Nein. Skinwatch zeigt dir den besten Weg und den Link dorthin. Handeln tust immer nur du.',
  },
  {
    question: 'Braucht ihr mein Steam-Passwort?',
    answer: 'Nein. Im Browser reicht der Link zu deinem öffentlichen Steam-Profil. In der Mac-App kannst du dich direkt bei Steam anmelden, dein Passwort bekommt Skinwatch auch dort nicht.',
  },
  {
    question: 'Woher kommen die Preise?',
    answer: 'Von den Marktplätzen selbst und aus öffentlichen Preislisten. In der App siehst du, wie alt sie sind. Ein Angebot kann trotzdem schon weg sein, wenn du es öffnest.',
  },
  {
    question: 'Warum zeigt Skinwatch weniger als der Marktplatz?',
    answer: 'Weil die Gebühren schon abgezogen sind. Du siehst, was am Ende bei dir ankommt.',
  },
  {
    question: 'Läuft Skinwatch auf Windows und auf dem iPhone?',
    answer: 'Ja, im Browser. Auf dem iPhone legst du es auf den Home-Bildschirm, dann verhält es sich wie eine App. Ein eigenes Programm gibt es bisher für den Mac.',
  },
  {
    question: 'Warum warnt mein Mac beim ersten Start?',
    answer: 'Weil die App nicht von Apple geprüft ist. Öffne die Systemeinstellungen, dann „Datenschutz & Sicherheit“, und klick auf „Dennoch öffnen“. Das ist nur einmal nötig.',
  },
  {
    question: 'Was passiert mit meinen Daten?',
    answer: (
      <>
        Sie liegen in deinem Konto auf dem Server, ohne Werbung und ohne Tracking. Mitnehmen und löschen kannst du sie selbst in den Einstellungen.
        Alles Weitere steht in der{' '}
        <PageLink page="datenschutz" className="text-ink underline underline-offset-3">
          Datenschutzerklärung
        </PageLink>
        .
      </>
    ),
  },
]

export const Questions = () => (
  <Section id="fragen" eyebrow="Häufige Fragen" title="Kurz gefragt" center>
    <div className="border-line mx-auto max-w-3xl border-t">
      {QUESTIONS.map(({ question, answer }) => (
        <details key={question} name="fragen" className="group border-line border-b">
          <summary className="hover:text-ink flex min-h-16 cursor-pointer list-none items-center gap-4 py-4 text-base font-medium md:text-lg [&::-webkit-details-marker]:hidden">
            <span className="flex-1">{question}</span>
            <Plus className="text-dim size-5 shrink-0 transition-transform duration-200 group-open:rotate-45" aria-hidden />
          </summary>
          <p className="text-soft max-w-2xl pb-6 text-[15px] leading-6 text-pretty">{answer}</p>
        </details>
      ))}
    </div>
  </Section>
)
