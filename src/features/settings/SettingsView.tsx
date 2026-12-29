import { AppWindow, BellRing, Bot, ChevronLeft, ChevronRight, CircleUserRound, Database, Gamepad2, LifeBuoy, type LucideIcon, Palette, Server, ShieldCheck } from 'lucide-react'
import { motion } from 'motion/react'
import { type ComponentType, useEffect, useRef, useState } from 'react'
import type { SettingsSection, ViewProps } from '@/App'
import { Button } from '@/components/ui/Button'
import { ActivePill, Rise } from '@/components/ui/Motion'
import { Help } from '@/features/help/Help'
import { Avatar } from '@/features/profile/Avatar'
import { useMe } from '@/features/profile/useMe'
import { cx } from '@/lib/cx'
import { useMedia } from '@/lib/media'
import { openLayer } from '@/lib/navigation'
import { usePlatform } from '@/lib/platform'
import { belongsToOwner, useAccount, useAppState, useLegal } from '@/lib/queries'
import { useTheme } from '@/lib/theme'
import { Account } from './Account'
import { Ai } from './Ai'
import { AppSettings } from './AppSettings'
import { Data } from './Data'
import { Look, THEME_LABELS } from './Look'
import { Notifications } from './Notifications'
import { Operator } from './Operator'
import { Dot, Group, LinkRow } from './Row'
import { Security } from './Security'
import { Steam } from './Steam'

export interface SectionProps extends Pick<ViewProps, 'goTo'> {
  show: (section?: SettingsSection) => void
}

interface Section {
  id: SettingsSection
  label: string
  text: string
  icon: LucideIcon
  content: ComponentType<SectionProps>
  Mark?: ComponentType
  Value?: ComponentType
}

const Unfinished = () => <Dot label="Hier fehlt noch etwas" className="bg-warn relative" />

function CodeMark() {
  const account = useAccount().data
  return account?.selfService && !account.recoveryAt && <Unfinished />
}

function LegalMark() {
  const legal = useLegal().data
  return legal && !(legal.operator && legal.hosting) && <Unfinished />
}

const Connections = () => useAccount().data?.devices.filter(({ ai }) => ai).length || null
const SteamName = () => useAppState().data?.account?.name
const Theme = () => THEME_LABELS[useTheme()]

function Loudness() {
  const settings = useAppState().data?.settings
  return settings && (settings.notifications ? 'An' : 'Aus')
}

const SECTIONS: Section[][] = [
  [
    { id: 'account', label: 'Konto', text: 'Dein Profil, deine E-Mail und Abmelden', icon: CircleUserRound, content: Account },
    { id: 'security', label: 'Sicherheit', text: 'Passwort, Wiederherstellung und deine Geräte', icon: ShieldCheck, content: Security, Mark: CodeMark },
    { id: 'steam', label: 'Steam', text: 'Daher kommt dein Inventar', icon: Gamepad2, content: Steam, Value: SteamName },
    { id: 'ai', label: 'KI-Zugang', text: 'Claude, Codex und Co. bauen für dich Loadouts und Trade-Ups', icon: Bot, content: Ai, Value: Connections },
  ],
  [
    { id: 'notifications', label: 'Mitteilungen', text: 'Worüber du Bescheid bekommst und wo', icon: BellRing, content: Notifications, Value: Loudness },
    { id: 'look', label: 'Aussehen', text: 'Gilt nur für dieses Gerät', icon: Palette, content: Look, Value: Theme },
    { id: 'app', label: 'App', text: 'Wie Skinwatch auf diesem Gerät läuft', icon: AppWindow, content: AppSettings },
  ],
  [
    { id: 'data', label: 'Daten', text: 'Was gespeichert ist und wie du es mitnimmst oder löschst', icon: Database, content: Data },
    { id: 'help', label: 'Hilfe', text: 'Antworten, Neuigkeiten und Fehler melden', icon: LifeBuoy, content: Help },
    { id: 'operator', label: 'Betreiber', text: 'Pflichtangaben für deinen Server', icon: Server, content: Operator, Mark: LegalMark },
  ],
]

export function SettingsView({ section, goTo }: Pick<ViewProps, 'section' | 'goTo'>) {
  const compact = useMedia('(max-width: 959.98px)')
  const { desktop, device } = usePlatform()
  const isOwner = belongsToOwner(useAppState().data)
  const [shown, setShown] = useState(section)
  const show = (next?: SettingsSection) => {
    setShown(next)
    if (compact) goTo('settings', next)
  }
  const isUseful = ({ id }: Section) => isOwner || (id === 'app' ? desktop || device === 'browser' : id !== 'operator')
  const groups = SECTIONS.map((group) => group.filter(isUseful))
  const current = groups.flat().find(({ id }) => id === shown) ?? (compact ? undefined : groups[0]![0])
  useBackLayer(compact && current !== undefined, show)

  if (compact) return current ? <Page key={current.id} section={current} show={show} goTo={goTo} onBack={() => show()} /> : <Overview groups={groups} show={show} />
  return (
    <div className="flex h-full">
      <nav aria-label="Bereiche" className="border-line w-52 shrink-0 space-y-4 overflow-y-auto border-r p-3">
        {groups.map((group) => (
          <div key={group[0]!.id} className="space-y-0.5">
            {group.map(({ id, label, icon: Icon, Mark }) => (
              <motion.button
                key={id}
                type="button"
                aria-current={id === current?.id ? 'page' : undefined}
                onClick={() => show(id)}
                whileTap={{ scale: 0.98 }}
                className={cx(
                  'relative flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 text-left font-medium touch:h-11',
                  id === current?.id ? 'text-ink' : 'text-soft hover:bg-surface hover:text-ink',
                )}
              >
                {id === current?.id && <ActivePill id="settings" value={id} radius={8} />}
                <Icon className="relative size-4" aria-hidden />
                <span className="relative flex-1">{label}</span>
                {Mark && <Mark />}
              </motion.button>
            ))}
          </div>
        ))}
      </nav>
      <div key={current!.id} className="min-w-0 flex-1 overflow-y-auto">
        <Page section={current!} show={show} goTo={goTo} />
      </div>
    </div>
  )
}

function useBackLayer(open: boolean, close: () => void) {
  const latest = useRef(close)
  useEffect(() => {
    latest.current = close
  })
  useEffect(() => (open ? openLayer(() => latest.current()) : undefined), [open])
}

function Overview({ groups, show }: { groups: Section[][] } & Pick<SectionProps, 'show'>) {
  const me = useMe()
  return (
    <nav aria-label="Bereiche" className="mx-auto max-w-2xl space-y-4 p-4">
      <Rise>
        <motion.button
          type="button"
          onClick={() => show('account')}
          whileTap={{ scale: 0.98 }}
          className="border-line bg-surface flex w-full items-center gap-3.5 rounded-2xl border p-4 text-left"
        >
          <Avatar name={me.name} picture={me.picture} isSkin={me.isSkin} glow={me.profile?.favorite?.rarityColor} className="size-14" />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-base font-semibold">{me.name}</span>
            <span className="text-dim block truncate text-xs">Konto, Profil und E-Mail</span>
          </span>
          <ChevronRight className="text-dim size-4 shrink-0" aria-hidden />
        </motion.button>
      </Rise>
      {groups.map((group, index) => (
        <Group key={group[0]!.id} index={index + 1}>
          {group
            .filter(({ id }) => id !== 'account')
            .map(({ id, label, icon, Mark, Value }) => (
              <LinkRow
                key={id}
                icon={icon}
                label={label}
                extra={
                  <>
                    {Value && (
                      <span className="text-dim max-w-36 truncate">
                        <Value />
                      </span>
                    )}
                    {Mark && <Mark />}
                  </>
                }
                onClick={() => show(id)}
              />
            ))}
        </Group>
      ))}
    </nav>
  )
}

function Page({ section: { label, text, content: Content }, onBack, ...links }: { section: Section; onBack?: () => void } & SectionProps) {
  const heading = useRef<HTMLHeadingElement>(null)
  const isPage = onBack !== undefined
  useEffect(() => {
    if (isPage) heading.current?.focus({ preventScroll: true })
  }, [isPage])
  return (
    <div className="mx-auto max-w-2xl space-y-6 px-6 py-7 max-desk:p-4 max-desk:pb-8">
      <header>
        {onBack && (
          <Button variant="ghost" className="-ml-3 px-3! max-md:hidden" onClick={onBack}>
            <ChevronLeft className="size-4" aria-hidden />
            Alle Einstellungen
          </Button>
        )}
        <h2 ref={heading} tabIndex={-1} className="text-xl font-semibold tracking-tight outline-none">
          {label}
        </h2>
        <p className="text-soft mt-0.5">{text}</p>
      </header>
      <Content {...links} />
    </div>
  )
}
