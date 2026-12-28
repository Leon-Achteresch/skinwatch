import { Check, Dock, type LucideIcon, PanelTop, Power, Share, SquarePlus, Timer } from 'lucide-react'
import type { AppState } from '@/bindings/AppState'
import { Button } from '@/components/ui/Button'
import { Toggle } from '@/components/ui/Controls'
import { Badge } from '@/components/ui/Display'
import { type Install, useInstall } from '@/lib/install'
import { usePlatform } from '@/lib/platform'
import { belongsToOwner, useAppState } from '@/lib/queries'
import { Loaded } from './Loaded'
import { RefreshInterval } from './RefreshInterval'
import { Group, Row, RowIcon } from './Row'
import { Service } from './Service'
import { Updates } from './Updates'
import { useSettings } from './useSettings'

const STEPS: Partial<Record<NonNullable<Install['way']>, { icon: LucideIcon; text: string }[]>> = {
  ios: [
    { icon: Share, text: 'Tippe auf „Teilen“. Manchmal steckt es hinter den drei Punkten.' },
    { icon: SquarePlus, text: 'Wähle „Zum Home-Bildschirm“.' },
    { icon: Check, text: 'Tippe auf „Hinzufügen“.' },
  ],
  safari: [
    { icon: PanelTop, text: 'Klick oben in der Menüleiste auf „Ablage“.' },
    { icon: Dock, text: 'Wähle „Zum Dock hinzufügen“.' },
  ],
}

export function AppSettings() {
  const { desktop, native } = usePlatform()
  const state = useAppState()
  return (
    <>
      {!native && <InstallCard />}
      {(desktop || belongsToOwner(state.data)) && <Loaded query={state}>{(loaded) => <Running state={loaded} />}</Loaded>}
    </>
  )
}

function InstallCard() {
  const { installed, way, install } = useInstall()
  const steps = way && STEPS[way]
  return (
    <Group>
      <div className="flex items-center gap-4 p-4 max-md:flex-wrap">
        <img src="/icon-192.png" alt="" draggable={false} className="size-14 shrink-0 rounded-2xl" />
        <div className="min-w-0 flex-1 basis-44">
          <p className="font-semibold">Skinwatch als App</p>
          <p className="text-dim text-xs">
            {installed
              ? 'Liegt auf diesem Gerät'
              : way
                ? 'Mit eigenem Symbol und ohne Browserleiste'
                : 'Dein Browser bietet es hier nicht an. Mit Chrome, Edge oder Safari klappt es, außer Skinwatch liegt schon auf deinem Gerät.'}
          </p>
        </div>
        {installed && <Badge tone="accent">Installiert</Badge>}
        {way === 'prompt' && (
          <Button variant="primary" onClick={() => void install()}>
            Installieren
          </Button>
        )}
      </div>
      {steps && (
        <ol aria-label="So legst du Skinwatch ab" className="space-y-3 p-4">
          {steps.map(({ icon, text }, index) => (
            <li key={text} className="flex items-center gap-3">
              <RowIcon icon={icon} />
              <span className="min-w-0 flex-1">
                <span className="text-dim money mr-2">{index + 1}</span>
                {text}
              </span>
            </li>
          ))}
        </ol>
      )}
    </Group>
  )
}

function Running({ state }: { state: AppState }) {
  const { desktop } = usePlatform()
  const { settings, save } = useSettings(state)
  return (
    <>
      {desktop && (
        <Group>
          <Updates />
          <Row icon={Power} label="Beim Anmelden starten" hint="Läuft dann im Hintergrund mit">
            <Toggle label="Beim Anmelden starten" checked={settings.autostart} onChange={(autostart) => save({ autostart })} />
          </Row>
        </Group>
      )}
      {belongsToOwner(state) && (
        <Group title="Preise" index={1}>
          <Row icon={Timer} label="Preise laden" hint="Abstand in Minuten">
            <RefreshInterval minutes={settings.refreshMinutes} onChange={(refreshMinutes) => save({ refreshMinutes })} />
          </Row>
          {desktop && <Service />}
        </Group>
      )}
    </>
  )
}
