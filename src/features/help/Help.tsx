import { Bot, Bug, ChevronDown, ExternalLink, EyeOff, FileText, HandCoins, Hourglass, KeyRound, type LucideIcon, PackageOpen, Percent, RadioTower, Scale, SearchX, Sparkles } from 'lucide-react'
import { motion } from 'motion/react'
import { type ReactNode, useId, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Kbd } from '@/components/ui/Display'
import { Reveal } from '@/components/ui/Motion'
import { useToast } from '@/components/ui/Overlay'
import { guessDeviceName } from '@/features/login/deviceName'
import { NewsDialog, useNews } from '@/features/news/News'
import { Dot, Group, LinkRow } from '@/features/settings/Row'
import type { SectionProps } from '@/features/settings/SettingsView'
import { errorMessage } from '@/lib/api'
import { useMedia } from '@/lib/media'
import { getPlatform, shortcut } from '@/lib/platform'
import { belongsToOwner, useAccount, useAppState, useCommand } from '@/lib/queries'
import { version } from '../../../package.json'

const ISSUES = 'https://github.com/Leon-Achteresch/skinwatch/issues/new'
const STEAM_PRIVACY = 'https://steamcommunity.com/my/edit/settings'

const SHORTCUTS = [
  { label: 'Suchen', keys: shortcut('K') },
  { label: 'Preise neu laden', keys: shortcut('R') },
  { label: 'Zu den Bereichen springen', keys: `${shortcut('1')} bis ${shortcut('9')}` },
  { label: 'Einstellungen', keys: shortcut(',') },
]

function reportUrl() {
  const where = `Skinwatch ${version}, ${guessDeviceName()}, ${getPlatform().native ? 'App' : 'Browser'}`
  const body = `Was ist passiert?\n\n\nWas hast du erwartet?\n\n\n${where}`
  return `${ISSUES}?${new URLSearchParams({ title: 'Fehler: ', body })}`
}

export function Help({ show, goTo }: SectionProps) {
  const isOwner = belongsToOwner(useAppState().data)
  const selfService = useAccount().data?.selfService
  const hasKeyboard = !useMedia('(pointer: coarse)')
  const { fresh } = useNews()
  const [reading, setReading] = useState(false)
  const toast = useToast()
  const onError = (error: unknown) => toast({ tone: 'error', text: errorMessage(error) })
  const openUrl = useCommand('open_url')
  const openPage = useCommand('open_page')
  return (
    <>
      <Group title="Häufige Fragen">
        <Question icon={Percent} text="Sind die Gebühren schon abgezogen?">
          Ja. Beim Verkaufen siehst du, was nach allen Gebühren bei dir ankommt. Beim Kaufen ist die Gebühr fürs Einzahlen schon drin. Verkaufspreise
          sind Schätzungen, der Markt ändert sich ständig.
          <Answer onClick={() => goTo('markets')}>Alle Gebühren ansehen</Answer>
        </Question>
        <Question icon={HandCoins} text="Was heißt „von bis“ im Inventar?">
          Der erste Preis ist vorsichtig gerechnet, dafür verkaufst du schnell. „Bis“ ist der höchste glaubwürdige Preis, wenn du warten kannst. Einen Käufer
          garantiert er nicht. Der Depotwert rechnet mit dem vorsichtigen Preis.
        </Question>
        <Question icon={SearchX} text="Warum fehlt bei einer Seite der Preis?">
          Meistens gibt es dort gerade kein Angebot. Einige Seiten fragt Skinwatch erst ab, wenn der Skin auf deiner Liste steht. Unter „Marktplätze“
          siehst du auch, ob eine Seite aus oder gestört ist{isOwner ? ' und welcher noch ein Schlüssel fehlt' : ''}.
        </Question>
        <Question icon={EyeOff} text="Warum sehe ich mein Inventar nicht?">
          Bei Steam müssen „Mein Profil“ und „Inventar“ auf „Öffentlich“ stehen. Stell das um und lade dein Inventar hier neu.
          <Answer onClick={() => openUrl.mutate({ url: STEAM_PRIVACY }, { onError })}>
            Bei Steam ändern
            <ExternalLink className="size-3.5" aria-hidden />
          </Answer>
        </Question>
        <Question icon={Hourglass} text="Was ist eine Handelssperre?">
          Nach einem Kauf oder Tausch kannst du einen Skin 7 Tage lang nicht weitergeben. In dieser Zeit zeigt Steam ihn nur dir. Im Inventar holst du
          ihn mit „Gesperrte Skins holen“ dazu, danach siehst du ihn auf allen Geräten. Die Mac-App macht das allein, im Browser kopierst du zwei Seiten. Frisch getauschte Kisten stehen auf der zweiten.
          <Answer onClick={() => goTo('alerts', 'locks')}>Sehen, wann etwas frei wird</Answer>
        </Question>
        <Question icon={HandCoins} text="Kauft oder verkauft Skinwatch für mich?">
          Nein. Skinwatch rechnet und vergleicht nur. Handeln tust du selbst auf der Seite, die du aussuchst. Dein Steam-Passwort sieht Skinwatch nie.
        </Question>
        <Question icon={PackageOpen} text="Wie rechnet Skinwatch Kisten und Trade-Ups?">
          Zuerst mit Steam: Durchschnitt der letzten Verkäufe, beim Verkaufen minus Steams Gebühr. Kennt Steam keinen Preis oder liegt er weit über allen
          anderen Marktplätzen, zählt der beste andere. Mit „Alle Märkte“ rechnest du ohne Steam-Durchschnitt.
          <Answer onClick={() => goTo('cases')}>Kisten vergleichen</Answer>
        </Question>
        <Question icon={Bot} text="Was darf meine KI, wenn ich sie verbinde?">
          Sie sieht dein Inventar, deine Listen und alle Preise. Loadouts, Trade-Ups und beobachtete Skins kann sie anlegen und löschen. Kaufen, verkaufen
          oder dein Konto ändern kann sie nicht. Trennen kannst du sie jederzeit.
          <Answer onClick={() => show('ai')}>KI verbinden</Answer>
        </Question>
        <Question icon={KeyRound} text="Was, wenn ich mein Passwort vergesse?">
          Skinwatch verschickt keine E-Mails. {selfService ? 'Du kommst dann nur mit deinem Wiederherstellungscode wieder rein.' : 'Frag dann den Betreiber deines Servers.'}
          {selfService && <Answer onClick={() => show('security')}>Code erstellen</Answer>}
        </Question>
        {isOwner && (
          <Question icon={RadioTower} text="Was macht der Dienst auf meinem Computer?">
            Einige Seiten lassen deinen Server nicht an ihre Preise. Dein Computer holt sie im Hintergrund und schickt sie an den Server. Ausschalten kannst
            du das am Computer in den Einstellungen unter „App“.
          </Question>
        )}
      </Group>
      {hasKeyboard && (
        <Group title="Tastenkürzel" index={1}>
          <dl className="grid grid-cols-2 gap-x-8 gap-y-2.5 p-4 max-desk:grid-cols-1">
            {SHORTCUTS.map(({ label, keys }) => (
              <div key={label} className="flex items-center justify-between gap-3">
                <dt className="text-soft">{label}</dt>
                <dd>
                  <Kbd>{keys}</Kbd>
                </dd>
              </div>
            ))}
          </dl>
        </Group>
      )}
      <Group title="Über Skinwatch" index={2} note={<span className="money">Skinwatch {version}</span>}>
        <LinkRow
          icon={Sparkles}
          label="Neuigkeiten"
          hint="Was mit den letzten Updates dazukam"
          extra={fresh && <Dot label="Neu" className="bg-accent" />}
          onClick={() => setReading(true)}
        />
        <LinkRow
          leaves
          icon={Bug}
          label="Fehler melden"
          hint="Auf GitHub, dafür brauchst du dort ein Konto"
          onClick={() => openUrl.mutate({ url: reportUrl() }, { onError })}
        />
        <LinkRow leaves icon={Scale} label="Impressum" onClick={() => openPage.mutate({ page: 'impressum' }, { onError })} />
        <LinkRow leaves icon={FileText} label="Datenschutz" onClick={() => openPage.mutate({ page: 'datenschutz' }, { onError })} />
      </Group>
      <NewsDialog open={reading} onClose={() => setReading(false)} />
    </>
  )
}

function Question({ icon: Icon, text, children }: { icon: LucideIcon; text: string; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  return (
    <div>
      <h4>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen(!open)}
          className="flex min-h-12 w-full items-center gap-3 px-4 py-2 text-left font-medium -outline-offset-2"
        >
          <Icon className="text-dim size-4 shrink-0" aria-hidden />
          <span className="min-w-0 flex-1">{text}</span>
          <motion.span aria-hidden initial={false} animate={{ rotate: open ? 180 : 0 }} className="text-dim shrink-0">
            <ChevronDown className="size-4" />
          </motion.span>
        </button>
      </h4>
      <div id={id}>
        <Reveal show={open}>
          <div className="text-soft pr-4 pb-4 pl-11 leading-relaxed">{children}</div>
        </Reveal>
      </div>
    </div>
  )
}

const Answer = ({ onClick, children }: { onClick: () => void; children: ReactNode }) => (
  <span className="mt-3 block">
    <Button onClick={onClick}>{children}</Button>
  </span>
)
