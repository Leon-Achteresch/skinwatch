import { Apple, Bell, Check, Download, type LucideIcon, PanelTop, Share, Smartphone, SquarePlus } from 'lucide-react'
import type { ReactNode } from 'react'
import { Button, buttonClass } from '@/components/ui/Button'
import { useInstall } from '@/lib/install'
import { Phone } from './Hero'
import { GITHUB, Halves, Section, Settle } from './parts'

const EXTRAS: { icon: LucideIcon; text: string }[] = [
  { icon: PanelTop, text: 'Dein Plan in der Menüleiste und als Widget' },
  { icon: Bell, text: 'Mitteilungen, auch wenn das Fenster zu ist' },
]

export const Devices = () => (
  <Section id="geraete" eyebrow="Geräte" title="Für Mac und Handy" text="Ein Konto, überall derselbe Stand. Im Browser läuft Skinwatch auf jedem Gerät.">
    <div className="grid gap-3 md:grid-cols-2 md:gap-4">
      <Device
        icon={Apple}
        title="App für den Mac"
        text="Für Macs mit Apple-Chip ab macOS 14."
        picture={
          <img
            src="/landing/menue.webp"
            alt="Der Tauschplan in der Menüleiste des Mac"
            width={360}
            height={480}
            loading="lazy"
            draggable={false}
            className="absolute top-10 left-1/2 w-[min(78%,20rem)] -translate-x-1/2 rounded-2xl shadow-2xl shadow-black ring-1 ring-white/15"
          />
        }
      >
        <ul className="space-y-2">
          {EXTRAS.map(({ icon: Icon, text }) => (
            <li key={text} className="flex items-center gap-2.5">
              <Icon className="text-accent size-4 shrink-0" aria-hidden />
              {text}
            </li>
          ))}
        </ul>
        <a href={`${GITHUB}/releases/latest`} target="_blank" rel="noopener" className={buttonClass('primary', 'mt-5 h-11 self-start px-5 text-[15px]')}>
          <Download className="size-4" aria-hidden />
          Mac-App laden
        </a>
      </Device>
      <Device
        icon={Smartphone}
        title="App fürs Handy"
        text="Ohne Store. Leg Skinwatch auf den Home-Bildschirm, dann startet es wie jede andere App."
        picture={<Phone className="absolute top-10 left-1/2 w-[min(62%,15rem)] -translate-x-1/2" />}
      >
        <PhoneSteps />
      </Device>
    </div>
  </Section>
)

function Device({ icon: Icon, title, text, picture, children }: {
  icon: LucideIcon
  title: string
  text: string
  picture: ReactNode
  children: ReactNode
}) {
  return (
    <Settle className="border-line bg-surface flex flex-col overflow-hidden rounded-3xl border">
      <div className="relative isolate h-72 overflow-hidden bg-black md:h-88">
        <Halves className="-z-10 opacity-80" />
        {picture}
      </div>
      <div className="flex flex-1 flex-col p-6 md:p-7">
        <h3 className="flex items-center gap-2.5 text-lg font-semibold tracking-tight">
          <Icon className="size-5" aria-hidden />
          {title}
        </h3>
        <p className="text-soft mt-1.5 mb-5 max-w-md text-[15px] leading-6 text-pretty">{text}</p>
        {children}
      </div>
    </Settle>
  )
}

const Key = ({ icon: Icon, children }: { icon?: LucideIcon; children: ReactNode }) => (
  <span className="border-line bg-raised text-ink inline-flex h-7 items-center gap-1.5 rounded-lg border px-2 text-[13px] font-medium whitespace-nowrap">
    {Icon && <Icon className="size-3.5" aria-hidden />}
    {children}
  </span>
)

function PhoneSteps() {
  const { way, installed, install } = useInstall()
  if (installed) {
    return (
      <p className="flex items-center gap-2 font-medium">
        <Check className="text-accent size-4" strokeWidth={3} aria-hidden />
        Schon installiert. Öffne Skinwatch über das Symbol.
      </p>
    )
  }
  if (way === 'prompt') {
    return (
      <Button variant="primary" onClick={() => void install()} className="h-11 self-start px-5 text-[15px]">
        <Download className="size-4" aria-hidden />
        Hier installieren
      </Button>
    )
  }
  return (
    <ul className="space-y-3">
      {way === 'safari' && (
        <Way device="Dieser Mac">
          <Key>Ablage</Key> <Key icon={SquarePlus}>Zum Dock hinzufügen</Key>
        </Way>
      )}
      <Way device="iPhone">
        <Key icon={Share}>Teilen</Key> <Key icon={SquarePlus}>Zum Home-Bildschirm</Key>
      </Way>
      {way !== 'ios' && (
        <Way device="Android">
          <Key>Menü</Key> <Key icon={Download}>App installieren</Key>
        </Way>
      )}
    </ul>
  )
}

const Way = ({ device, children }: { device: string; children: ReactNode }) => (
  <li className="flex flex-wrap items-center gap-1.5">
    <span className="text-soft w-22 max-[400px]:w-full">{device}</span>
    {children}
  </li>
)
