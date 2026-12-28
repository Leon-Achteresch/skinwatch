import { Boxes, IdCard, KeyRound, LockKeyhole, type LucideIcon, Power, ShieldCheck, Timer, TriangleAlert } from 'lucide-react'
import type { ReactNode } from 'react'
import type { AppState } from '@/bindings/AppState'
import type { Settings } from '@/bindings/Settings'
import { Button } from '@/components/ui/Button'
import { Toggle } from '@/components/ui/Controls'
import { Card, EmptyState, Skeleton } from '@/components/ui/Display'
import { Rise } from '@/components/ui/Motion'
import { useToast } from '@/components/ui/Overlay'
import { errorMessage } from '@/lib/api'
import { usePlatform } from '@/lib/platform'
import { useAppState, useCommand } from '@/lib/queries'
import { version } from '../../../package.json'
import { Account } from './Account'
import { NotificationsRow } from './NotificationsRow'
import { RefreshInterval } from './RefreshInterval'
import { Row } from './Row'
import { Service } from './Service'
import { SteamAccountRow, SteamConnect } from './SteamConnect'

export function SettingsView() {
  const { desktop } = usePlatform()
  const state = useAppState()
  return (
    <div className="mx-auto max-w-2xl space-y-7 px-5 py-7 max-md:px-4 max-md:py-5">
      {state.data ? (
        <EngineSettings state={state.data} />
      ) : state.isError ? (
        <Card>
          <EmptyState icon={<TriangleAlert />} title="Einstellungen nicht geladen" text={errorMessage(state.error)}>
            <Button variant="primary" busy={state.isFetching} onClick={() => void state.refetch()}>
              Neu laden
            </Button>
          </EmptyState>
        </Card>
      ) : (
        <div role="status" aria-label="Einstellungen werden geladen" className="space-y-7">
          <Skeleton className="h-20 rounded-2xl!" />
          <Skeleton className="h-44 rounded-2xl!" />
        </div>
      )}
      <Section title="Konto">
        <Account />
      </Section>
      {desktop && (
        <Section title="Dienst">
          <Service />
        </Section>
      )}
      <Privacy />
      <p className="text-dim money text-center text-xs">Skinwatch {version}</p>
    </div>
  )
}

function EngineSettings({ state }: { state: AppState }) {
  const { desktop } = usePlatform()
  const update = useCommand('update_settings')
  const toast = useToast()
  const { account } = state
  const settings = update.isPending ? update.variables.settings : state.settings
  const save = (patch: Partial<Settings>) =>
    update.mutate(
      { settings: { ...settings, ...patch } },
      { onError: (error) => toast({ tone: 'error', text: `Nicht gespeichert: ${errorMessage(error)}` }) },
    )
  return (
    <>
      <Section title="Steam">
        {account ? (
          <SteamAccountRow account={account} />
        ) : (
          <div className="mx-auto max-w-sm p-5">
            <SteamConnect />
          </div>
        )}
      </Section>
      <Section title="Aktualisierung">
        <Row icon={Timer} label="Preise laden" hint="Abstand in Minuten">
          <RefreshInterval minutes={settings.refreshMinutes} onChange={(refreshMinutes) => save({ refreshMinutes })} />
        </Row>
        <NotificationsRow checked={settings.notifications} onChange={(notifications) => save({ notifications })} />
        {desktop && (
          <Row icon={Power} label="Beim Anmelden starten" hint="Läuft dann im Hintergrund mit">
            <Toggle label="Beim Anmelden starten" checked={settings.autostart} onChange={(autostart) => save({ autostart })} />
          </Row>
        )}
      </Section>
    </>
  )
}

const FACTS: [LucideIcon, string, string][] = [
  [Boxes, 'Inventar, Listen und Preise', 'Nur auf deinem Server und deinen Geräten'],
  [KeyRound, 'API-Schlüssel', 'Nur auf deinem Server'],
  [IdCard, 'Steam', 'Nur SteamID, Name und Bild'],
  [ShieldCheck, 'Steam-Passwort', 'Sieht die App nie'],
  [LockKeyhole, 'Dein Passwort für Skinwatch', 'Speichert die App nie'],
]

function Privacy() {
  return (
    <Section title="Datenschutz">
      <dl className="divide-line divide-y">
        {FACTS.map(([Icon, what, where]) => (
          <div key={what} className="flex min-h-10 items-center justify-between gap-4 px-4 py-2">
            <dt className="flex items-center gap-2.5">
              <Icon className="text-dim size-4 shrink-0" aria-hidden />
              {what}
            </dt>
            <dd className="text-soft text-right">{where}</dd>
          </div>
        ))}
      </dl>
    </Section>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Rise>
      <h2 className="label-mono mb-2 px-1">{title}</h2>
      <Card className="divide-line divide-y">{children}</Card>
    </Rise>
  )
}
