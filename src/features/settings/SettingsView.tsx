import { TriangleAlert } from 'lucide-react'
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
import { PhoneAccess } from './PhoneAccess'
import { NotificationsRow } from './NotificationsRow'
import { RefreshInterval } from './RefreshInterval'
import { Row } from './Row'
import { ServerConnection } from './ServerConnection'
import { SteamAccountRow, SteamConnect } from './SteamConnect'

export function SettingsView() {
  const { home, local } = usePlatform()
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
      {!home && (
        <Section title="Server">
          <ServerConnection />
        </Section>
      )}
      {!home && (
        <Section title={local ? 'Handy' : 'Geräte'}>
          <PhoneAccess />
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
        <Row label="Preise laden" hint="Abstand in Minuten">
          <RefreshInterval minutes={settings.refreshMinutes} onChange={(refreshMinutes) => save({ refreshMinutes })} />
        </Row>
        <NotificationsRow checked={settings.notifications} onChange={(notifications) => save({ notifications })} />
        {desktop && (
          <Row label="Beim Anmelden starten" hint="Läuft dann im Hintergrund mit">
            <Toggle label="Beim Anmelden starten" checked={settings.autostart} onChange={(autostart) => save({ autostart })} />
          </Row>
        )}
      </Section>
    </>
  )
}

function Privacy() {
  const { local, home } = usePlatform()
  const place = home ? 'Nur auf deinem Computer' : 'Nur auf deinem Server'
  const facts = [
    ['Inventar, Listen und Preise', local ? 'Nur auf diesem Gerät' : place],
    ['API-Schlüssel', local ? 'Im Schlüsselbund des Systems' : place],
    ['Steam', 'Nur SteamID, Name und Bild'],
    ['Steam-Passwort', 'Sieht die App nie'],
    ...(local || home ? [] : [['Dein Passwort für Skinwatch', 'Wird nirgends gespeichert']]),
  ]
  return (
    <Section title="Datenschutz">
      <dl className="divide-line divide-y">
        {facts.map(([what, where]) => (
          <div key={what} className="flex min-h-10 items-center justify-between gap-4 px-4 py-2">
            <dt>{what}</dt>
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
