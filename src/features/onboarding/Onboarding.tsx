import { type ReactNode, useState } from 'react'
import type { AppState } from '@/bindings/AppState'
import { Button } from '@/components/ui/Button'
import { Toggle } from '@/components/ui/Controls'
import { Card } from '@/components/ui/Display'
import { ConnectDialog } from '@/features/pairing/ConnectDialog'
import { RefreshInterval } from '@/features/settings/RefreshInterval'
import { Row } from '@/features/settings/Row'
import { SteamAccountRow, SteamConnect } from '@/features/settings/SteamConnect'
import { errorMessage } from '@/lib/api'
import { cx } from '@/lib/cx'
import { usePlatform } from '@/lib/platform'
import { useCommand } from '@/lib/queries'
import { ListSearch } from './ListSearch'

const STEPS = [
  { title: 'Verbinde dein Steam-Konto', text: 'Dann siehst du, was dein Inventar nach allen Gebühren wert ist.' },
  { title: 'Was willst du tauschen?', text: 'Markiere, was weg soll und was du haben willst. Mehr geht später.' },
  { title: 'Wie oft sollen wir schauen?', text: 'Wir laden die Preise und melden uns, wenn dein Zielpreis erreicht ist.' },
]
const LAST = STEPS.length - 1

export function Onboarding({ state }: { state: AppState }) {
  const { local } = usePlatform()
  const [step, setStep] = useState(0)
  const [connecting, setConnecting] = useState(false)
  const [draft, setDraft] = useState({
    refreshMinutes: state.settings.refreshMinutes,
    notifications: state.settings.notifications,
  })
  const finish = useCommand('update_settings')
  const { title, text } = STEPS[step] ?? STEPS[0]!
  const skipsSteam = step === 0 && !state.account

  return (
    <div className="flex h-full flex-col">
      <div data-tauri-drag-region className="h-11 shrink-0 max-md:h-[env(safe-area-inset-top)]" />
      <main className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-lg px-6 pt-[clamp(1.75rem,50vh-340px,14rem)] pb-7 max-md:px-4 max-md:pb-[max(1.25rem,env(safe-area-inset-bottom))]">
          <Progress step={step} />
          <h1 className="mt-6 text-[28px] leading-tight font-semibold tracking-tight">{title}</h1>
          <p className="text-soft mt-2">{text}</p>
          <div key={step} className="animate-rise mt-7 min-h-77 max-md:min-h-0">
            {step === 0 && (state.account ? <Panel><SteamAccountRow account={state.account} /></Panel> : <SteamConnect />)}
            {step === 1 && <ListSearch catalogLoading={state.lastRefreshAt === null} />}
            {step === LAST && (
              <Panel>
                <Row label="Preise laden" hint="Abstand in Minuten">
                  <RefreshInterval
                    minutes={draft.refreshMinutes}
                    onChange={(refreshMinutes) => setDraft({ ...draft, refreshMinutes })}
                  />
                </Row>
                <Row label="Mitteilungen" hint="Wenn ein Zielpreis erreicht ist">
                  <Toggle
                    label="Mitteilungen"
                    checked={draft.notifications}
                    onChange={(notifications) => setDraft({ ...draft, notifications })}
                  />
                </Row>
              </Panel>
            )}
          </div>
          {finish.isError && (
            <p role="alert" className="mt-4 text-right text-red-300">
              Nicht gespeichert: {errorMessage(finish.error)}
            </p>
          )}
          <footer className="mt-7 flex items-center justify-between">
            {step > 0 ? (
              <Button variant="ghost" className="-ml-4" onClick={() => setStep(step - 1)}>
                Zurück
              </Button>
            ) : local ? (
              <Button variant="ghost" className="-ml-4" onClick={() => setConnecting(true)}>
                Ich habe einen Server
              </Button>
            ) : (
              <span />
            )}
            {step === LAST ? (
              <Button
                variant="primary"
                busy={finish.isPending}
                onClick={() => finish.mutate({ settings: { ...state.settings, ...draft, onboardingDone: true } })}
              >
                Los geht’s
              </Button>
            ) : (
              <Button variant={skipsSteam ? 'secondary' : 'primary'} onClick={() => setStep(step + 1)}>
                {skipsSteam ? 'Ohne Steam weiter' : 'Weiter'}
              </Button>
            )}
          </footer>
          <ConnectDialog link={connecting ? '' : null} onClose={() => setConnecting(false)} />
        </div>
      </main>
    </div>
  )
}

const Panel = ({ children }: { children: ReactNode }) => (
  <Card className="divide-line w-full divide-y">{children}</Card>
)

function Progress({ step }: { step: number }) {
  return (
    <div className="flex items-center gap-4">
      <div
        role="progressbar"
        aria-label="Einrichtung"
        aria-valuemin={1}
        aria-valuemax={STEPS.length}
        aria-valuenow={step + 1}
        className="flex flex-1 gap-1.5"
      >
        {STEPS.map(({ title }, index) => (
          <span key={title} className={cx('h-1 flex-1 rounded-full', index <= step ? 'bg-accent' : 'bg-active')} />
        ))}
      </div>
      <span className="label-mono">
        Schritt {step + 1} von {STEPS.length}
      </span>
    </div>
  )
}
