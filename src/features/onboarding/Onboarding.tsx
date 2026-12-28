import { Timer } from 'lucide-react'
import { motion } from 'motion/react'
import { type ReactNode, useState } from 'react'
import type { AppState } from '@/bindings/AppState'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Display'
import { ErrorText } from '@/components/ui/Motion'
import { LogoParade } from '@/features/login/LogoParade'
import { useNews } from '@/features/news/News'
import { NotificationsRow } from '@/features/settings/NotificationsRow'
import { RefreshInterval } from '@/features/settings/RefreshInterval'
import { Row } from '@/features/settings/Row'
import { SteamAccountRow, SteamConnect } from '@/features/settings/SteamConnect'
import { errorMessage } from '@/lib/api'
import { belongsToOwner, useCommand } from '@/lib/queries'
import { ListSearch } from './ListSearch'

const STEPS = [
  { title: 'Verbinde dein Steam-Konto', text: 'Dann siehst du, was dein Inventar nach allen Gebühren wert ist.' },
  { title: 'Was willst du tauschen?', text: 'Markiere, was weg soll und was du haben willst. Mehr geht später.' },
]
const OWNER_STEPS = [
  ...STEPS,
  { title: 'Wie oft sollen wir schauen?', text: 'Wir laden die Preise in diesem Abstand und prüfen deine Zielpreise.' },
]

export function Onboarding({ state }: { state: AppState }) {
  const steps = belongsToOwner(state) ? OWNER_STEPS : STEPS
  const [step, setStep] = useState(0)
  const [direction, setDirection] = useState(0)
  const [draft, setDraft] = useState({
    refreshMinutes: state.settings.refreshMinutes,
    notifications: state.settings.notifications,
  })
  const finish = useCommand('update_settings')
  const { markRead } = useNews()
  const { title, text } = steps[step] ?? steps[0]!
  const go = (offset: number) => {
    setDirection(offset)
    setStep(step + offset)
  }
  const skipsSteam = step === 0 && !state.account

  return (
    <div className="flex h-full flex-col">
      <div data-tauri-drag-region className="h-11 shrink-0 max-md:h-[env(safe-area-inset-top)]" />
      <main className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-lg px-6 pt-[clamp(1.75rem,50vh-340px,14rem)] pb-7 max-md:px-4 max-md:pb-[max(1.25rem,env(safe-area-inset-bottom))]">
          <Progress steps={steps} step={step} />
          <motion.div key={step} initial={{ opacity: 0, x: direction * 28 }} animate={{ opacity: 1, x: 0 }}>
            <h1 className="mt-6 text-[28px] leading-tight font-semibold tracking-tight">{title}</h1>
            <p className="text-soft mt-2">{text}</p>
            <div className="mt-7 min-h-77 max-md:min-h-0">
              {step === 0 && (
                <>
                  {state.account ? (
                    <Panel>
                      <SteamAccountRow account={state.account} />
                    </Panel>
                  ) : (
                    <SteamConnect />
                  )}
                  <LogoParade className="mt-10" />
                </>
              )}
              {step === 1 && <ListSearch />}
              {step === 2 && (
                <Panel>
                  <Row icon={Timer} label="Preise laden" hint="Abstand in Minuten">
                    <RefreshInterval minutes={draft.refreshMinutes} onChange={(refreshMinutes) => setDraft({ ...draft, refreshMinutes })} />
                  </Row>
                  <NotificationsRow checked={draft.notifications} onChange={(notifications) => setDraft({ ...draft, notifications })} />
                </Panel>
              )}
            </div>
          </motion.div>
          {finish.isError && (
            <ErrorText className="mt-4 text-right text-alarm">Nicht gespeichert: {errorMessage(finish.error)}</ErrorText>
          )}
          <footer className="mt-7 flex items-center justify-between">
            {step > 0 ? (
              <Button variant="ghost" className="-ml-4" onClick={() => go(-1)}>
                Zurück
              </Button>
            ) : (
              <span />
            )}
            {step === steps.length - 1 ? (
              <Button
                variant="primary"
                busy={finish.isPending}
                onClick={() => {
                  markRead()
                  finish.mutate({ settings: { ...state.settings, ...draft, onboardingDone: true } })
                }}
              >
                Los geht’s
              </Button>
            ) : (
              <Button variant={skipsSteam ? 'secondary' : 'primary'} onClick={() => go(1)}>
                {skipsSteam ? 'Ohne Steam weiter' : 'Weiter'}
              </Button>
            )}
          </footer>
        </div>
      </main>
    </div>
  )
}

const Panel = ({ children }: { children: ReactNode }) => <Card className="divide-line w-full divide-y">{children}</Card>

function Progress({ steps, step }: { steps: typeof STEPS; step: number }) {
  return (
    <div className="flex items-center gap-4">
      <div
        role="progressbar"
        aria-label="Einrichtung"
        aria-valuemin={1}
        aria-valuemax={steps.length}
        aria-valuenow={step + 1}
        className="flex flex-1 gap-1.5"
      >
        {steps.map(({ title }, index) => (
          <span key={title} className="bg-active h-1 flex-1 overflow-hidden rounded-full">
            <motion.span
              className="bg-accent block h-full rounded-full"
              initial={{ width: 0 }}
              animate={{ width: index <= step ? '100%' : '0%' }}
            />
          </span>
        ))}
      </div>
      <span className="label-mono">
        Schritt {step + 1} von {steps.length}
      </span>
    </div>
  )
}
