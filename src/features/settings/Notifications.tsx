import { BellOff, BellRing, LockKeyholeOpen, type LucideIcon, MonitorSmartphone, Send, Smartphone, Tag, Target } from 'lucide-react'
import type { AlertKind } from '@/bindings/AlertKind'
import type { AppState } from '@/bindings/AppState'
import { Button } from '@/components/ui/Button'
import { Toggle } from '@/components/ui/Controls'
import { Reveal } from '@/components/ui/Motion'
import { useToast } from '@/components/ui/Overlay'
import { errorMessage } from '@/lib/api'
import { usePlatform } from '@/lib/platform'
import { type Push, usePush } from '@/lib/push'
import { useAppState, useCommand } from '@/lib/queries'
import { Loaded } from './Loaded'
import { Group, Row } from './Row'
import type { SectionProps } from './SettingsView'
import { useSettings } from './useSettings'

const KINDS: { kind: AlertKind; icon: LucideIcon; label: string; hint: string }[] = [
  { kind: 'goal', icon: Target, label: 'Ziele', hint: 'Dein Wunschpreis ist erreicht' },
  { kind: 'bargain', icon: Tag, label: 'Schnäppchen', hint: 'Ein Skin von deiner Kaufliste ist gerade auffällig günstig' },
  { kind: 'locksOpen', icon: LockKeyholeOpen, label: 'Freie Skins', hint: 'Eine Handelssperre ist vorbei' },
]

const PROBLEMS: Record<NonNullable<Push['problem']>, { label: string; hint: string }> = {
  unsupported: { label: 'Geht in diesem Browser nicht', hint: 'In Chrome, Edge, Firefox und Safari klappt es.' },
  install: { label: 'Dafür fehlt noch ein Schritt', hint: 'Leg Skinwatch auf deinen Home-Bildschirm, dann kommen sie auch hier an.' },
  denied: { label: 'Im Browser gesperrt', hint: 'Erlaube Mitteilungen in den Einstellungen dieser Seite und lade sie dann neu.' },
}

export const Notifications = ({ show }: Pick<SectionProps, 'show'>) => <Loaded query={useAppState()}>{(state) => <Choices state={state} show={show} />}</Loaded>

function Choices({ state, show }: { state: AppState } & Pick<SectionProps, 'show'>) {
  const { desktop, native } = usePlatform()
  const { settings, save } = useSettings(state)
  const muted = settings.muted ?? []
  return (
    <div>
      <Group>
        <Row icon={BellRing} label="Mitteilungen erlauben" hint={desktop ? 'Kommen, solange Skinwatch läuft' : 'Für alle Geräte in deinem Konto'}>
          <Toggle label="Mitteilungen erlauben" checked={settings.notifications} onChange={(notifications) => save({ notifications })} />
        </Row>
      </Group>
      <Reveal show={settings.notifications} className="-mx-1 px-1">
        <div className="space-y-6 pt-6">
          {!desktop && (
            <Group title="Auf diesem Gerät" index={1}>
              {native ? (
                <Row
                  icon={Smartphone}
                  label="iPhone-App"
                  hint="Sie zeigt noch keine Mitteilungen. Leg Skinwatch in Safari auf den Home-Bildschirm, dann kommen sie auch hier an."
                />
              ) : (
                <ThisBrowser show={show} />
              )}
            </Group>
          )}
          <Group title="Worüber" index={2} note="Unter „Alarme“ steht immer alles, auch was hier aus ist.">
            {KINDS.map(({ kind, icon, label, hint }) => (
              <Row key={kind} icon={icon} label={label} hint={hint}>
                <Toggle
                  label={label}
                  checked={!muted.includes(kind)}
                  onChange={(wanted) => save({ muted: wanted ? muted.filter((other) => other !== kind) : [...muted, kind] })}
                />
              </Row>
            ))}
          </Group>
        </div>
      </Reveal>
    </div>
  )
}

function ThisBrowser({ show }: Pick<SectionProps, 'show'>) {
  const { problem, enabled, busy, enable, disable } = usePush()
  const test = useCommand('push_test')
  const toast = useToast()
  const showError = (error: unknown) => toast({ tone: 'error', text: errorMessage(error) })
  if (problem) {
    return (
      <Row icon={BellOff} {...PROBLEMS[problem]}>
        {problem === 'install' && <Button onClick={() => show('app')}>So geht’s</Button>}
      </Row>
    )
  }
  return (
    <>
      <Row icon={MonitorSmartphone} label="Hier Bescheid geben" hint="Auch wenn Skinwatch zu ist">
        <Toggle label="Hier Bescheid geben" checked={enabled} disabled={busy} onChange={(wanted) => void (wanted ? enable() : disable()).catch(showError)} />
      </Row>
      {enabled && (
        <Row icon={Send} label="Klappt es?" hint="Schick dir eine Mitteilung zum Ausprobieren">
          <Button
            busy={test.isPending}
            onClick={() => test.mutate(undefined, { onSuccess: () => toast({ tone: 'info', text: 'Ist unterwegs' }), onError: showError })}
          >
            Testen
          </Button>
        </Row>
      )}
    </>
  )
}
