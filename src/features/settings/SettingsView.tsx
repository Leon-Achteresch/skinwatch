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
import { belongsToOwner, useAppState, useCommand } from '@/lib/queries'
import { version } from '../../../package.json'
import { Account } from './Account'
import { NotificationsRow } from './NotificationsRow'
import { RefreshInterval } from './RefreshInterval'
import { Row } from './Row'
import { Service } from './Service'
import { SteamAccountRow, SteamConnect } from './SteamConnect'
import { Updates } from './Updates'

export function SettingsView() {
  const { desktop } = usePlatform()
  const state = useAppState()
  const isOwner = belongsToOwner(state.data)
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
      {desktop && isOwner && (
        <Section title="Dienst">
          <Service />
        </Section>
      )}
      <Privacy isOwner={isOwner} />
      <p className="text-dim money text-center text-xs">Skinwatch {version}</p>
    </div>
  )
}

function EngineSettings({ state }: { state: AppState }) {
  const { desktop, native } = usePlatform()
  const update = useCommand('update_settings')
  const toast = useToast()
  const { account } = state
  const isOwner = belongsToOwner(state)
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
      {(isOwner || native) && (
        <Section title={isOwner ? 'Aktualisierung' : 'App'}>
          {isOwner && (
            <Row icon={Timer} label="Preise laden" hint="Abstand in Minuten">
              <RefreshInterval minutes={settings.refreshMinutes} onChange={(refreshMinutes) => save({ refreshMinutes })} />
            </Row>
          )}
          <NotificationsRow checked={settings.notifications} onChange={(notifications) => save({ notifications })} />
          {desktop && (
            <Row icon={Power} label="Beim Anmelden starten" hint="Läuft dann im Hintergrund mit">
              <Toggle label="Beim Anmelden starten" checked={settings.autostart} onChange={(autostart) => save({ autostart })} />
            </Row>
          )}
          {desktop && <Updates />}
        </Section>
      )}
    </>
  )
}

function Privacy({ isOwner }: { isOwner: boolean }) {
  return (
    <Section title="Datenschutz">
      <dl className="divide-line divide-y">
        <Fact icon={Boxes} what="Inventar, Listen und Preise" where={`Nur auf ${isOwner ? 'deinem Server' : 'dem Skinwatch-Server'} und deinen Geräten`} />
        {isOwner && <Fact icon={KeyRound} what="API-Schlüssel" where="Nur auf deinem Server" />}
        <Fact icon={IdCard} what="Steam" where="Nur SteamID, Name und Bild" />
        <Fact icon={ShieldCheck} what="Steam-Passwort" where="Sieht die App nie" />
        <Fact icon={LockKeyhole} what="Dein Passwort für Skinwatch" where="Speichert die App nie" />
      </dl>
    </Section>
  )
}

const Fact = ({ icon: Icon, what, where }: { icon: LucideIcon; what: string; where: string }) => (
  <div className="flex min-h-10 items-center justify-between gap-4 px-4 py-2">
    <dt className="flex items-center gap-2.5">
      <Icon className="text-dim size-4 shrink-0" aria-hidden />
      {what}
    </dt>
    <dd className="text-soft text-right">{where}</dd>
  </div>
)

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Rise>
      <h2 className="label-mono mb-2 px-1">{title}</h2>
      <Card className="divide-line divide-y">{children}</Card>
    </Rise>
  )
}
