import { AtSign, ChevronRight, KeyRound, Link2, type LucideIcon, MonitorDown, Scale, Target, UserCheck, X } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useState } from 'react'
import type { ViewProps } from '@/App'
import { Button, IconButton } from '@/components/ui/Button'
import { Card } from '@/components/ui/Display'
import { Ring } from '@/components/ui/Effects'
import { ListRow, Rise, Tick } from '@/components/ui/Motion'
import { Dialog, DialogHeader } from '@/components/ui/Overlay'
import { AccountsDialog } from '@/features/markets/Accounts'
import { ProfileEditor } from '@/features/profile/ProfileEditor'
import { cx } from '@/lib/cx'
import { useInstall } from '@/lib/install'
import { useAccount, useAppState, useEntries, useProfile } from '@/lib/queries'
import { Nudge } from './Nudge'

const KEY = 'skinwatch.steps'
const SHOWN = 3

interface Step {
  icon: LucideIcon
  title: string
  text: string
  done: boolean
  run: () => void
}

export function FirstSteps({ goTo, openSearch, place }: ViewProps & { place: 'card' | 'pill' }) {
  const state = useAppState().data
  const entries = useEntries().data
  const profile = useProfile().data
  const account = useAccount().data
  const { installed, way } = useInstall()
  const [dismissed, setDismissed] = useState(false)
  const hidden = dismissed || localStorage.getItem(KEY) !== null
  const [editing, setEditing] = useState(false)
  const [ticking, setTicking] = useState(false)
  const [open, setOpen] = useState(false)
  if (!state || !entries || !profile || !account) return null

  const steps: Step[] = [
    { icon: Link2, title: 'Steam verbinden', text: 'Zeigt, was dein Inventar wert ist', done: state.account !== null, run: () => goTo('settings', 'steam') },
    { icon: UserCheck, title: 'Deine Konten ankreuzen', text: 'Seiten mit Konto kommen dann zuerst', done: state.markets.some(({ registered }) => registered), run: () => setTicking(true) },
    { icon: Scale, title: 'Einen Skin auf die Liste', text: 'Was willst du kaufen oder verkaufen?', done: entries.length > 0, run: openSearch },
    { icon: Target, title: 'Wunschpreis setzen', text: 'Du bekommst dann eine Mitteilung', done: entries.some(({ targetCents }) => targetCents !== null), run: () => goTo(entries.length ? 'plan' : 'alerts') },
    { icon: AtSign, title: 'Profil einrichten', text: 'Name, Bild und Lieblingsskin', done: !!profile.name || profile.favorite !== null, run: () => setEditing(true) },
    ...(account.selfService
      ? [{ icon: KeyRound, title: 'Konto absichern', text: 'Code, falls du dein Passwort vergisst', done: account.recoveryAt !== null, run: () => goTo('settings', 'security') }]
      : []),
    ...(way && !installed ? [{ icon: MonitorDown, title: 'Als App installieren', text: 'Mit eigenem Symbol und Mitteilungen', done: false, run: () => goTo('settings', 'app') }] : []),
  ]
  const done = steps.filter((step) => step.done).length
  const shown = !hidden && done < steps.length
  const hide = () => {
    localStorage.setItem(KEY, 'hidden')
    setDismissed(true)
  }
  const left = steps.length - done
  const summary = left === 1 ? 'Nur noch einer' : `Noch ${left} bis alles läuft`
  const isNew = state.account === null || !entries.length
  const progress = (
    <Ring value={done / steps.length} className="size-10">
      <span className="money text-[11px] font-semibold">
        {done}/{steps.length}
      </span>
    </Ring>
  )
  return (
    <>
      <AnimatePresence>
        {shown && isNew && place === 'card' && (
          <Rise key="steps" index={2} role="region" aria-label="Erste Schritte" className="max-desk:order-1" exit={{ opacity: 0, scale: 0.96 }}>
            <Card className="p-1.5">
              <header className="flex items-center gap-3 px-2.5 pt-2 pb-2.5">
                {progress}
                <div className="min-w-0 flex-1">
                  <h2 className="font-semibold">Erste Schritte</h2>
                  <p className="text-dim text-xs">{summary}</p>
                </div>
                <IconButton label="Erste Schritte ausblenden" onClick={hide}>
                  <X />
                </IconButton>
              </header>
              <ul>
                <AnimatePresence initial={false}>
                  {steps
                    .filter((step) => !step.done)
                    .slice(0, SHOWN)
                    .map((step) => (
                      <StepRow key={step.title} {...step} />
                    ))}
                </AnimatePresence>
              </ul>
            </Card>
          </Rise>
        )}
      </AnimatePresence>
      {shown && !isNew && place === 'pill' && (
        <Nudge
          onClick={() => setOpen(true)}
          icon={
            <Ring value={done / steps.length} className="size-5">
              <span className="sr-only">{`${done} von ${steps.length} geschafft, `}</span>
            </Ring>
          }
        >
          {left === 1 ? 'Noch ein Schritt' : `Noch ${left} Schritte`}
        </Nudge>
      )}
      <Dialog open={open} onClose={() => setOpen(false)} label="Erste Schritte" className="w-[min(440px,94vw)]">
        <DialogHeader title="Erste Schritte" onClose={() => setOpen(false)} />
        <div className="p-2">
          <div className="flex items-center gap-3 px-2.5 pt-2 pb-3">
            {progress}
            <p className="text-soft flex-1">{summary}</p>
            <Button
              variant="ghost"
              onClick={() => {
                setOpen(false)
                hide()
              }}
            >
              Ausblenden
            </Button>
          </div>
          <ul>
            {steps.map((step) => (
              <StepRow
                key={step.title}
                {...step}
                run={() => {
                  setOpen(false)
                  step.run()
                }}
              />
            ))}
          </ul>
        </div>
      </Dialog>
      <AccountsDialog open={ticking} onClose={() => setTicking(false)} />
      <ProfileEditor open={editing} onClose={() => setEditing(false)} />
    </>
  )
}

const StepRow = ({ icon: Icon, title, text, done, run }: Step) => (
  <ListRow>
    <motion.button
      type="button"
      disabled={done}
      onClick={run}
      whileTap={{ scale: 0.98 }}
      className="enabled:hover:bg-raised flex min-h-12 w-full items-center gap-3 rounded-xl px-2.5 py-1.5 text-left"
    >
      <span className={cx('flex size-8 shrink-0 items-center justify-center rounded-full', done ? 'bg-accent/15 text-accent' : 'bg-raised text-soft')}>
        {done ? <Tick className="size-4" /> : <Icon className="size-4" aria-hidden />}
      </span>
      <span className="min-w-0 flex-1">
        <span className={cx('block truncate font-medium', done && 'text-soft')}>
          {title}
          {done && <span className="sr-only">, geschafft</span>}
        </span>
        <span className="text-dim block truncate text-[11px] leading-4">{text}</span>
      </span>
      {!done && <ChevronRight className="text-dim size-4 shrink-0" aria-hidden />}
    </motion.button>
  </ListRow>
)
