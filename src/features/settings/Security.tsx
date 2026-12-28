import { KeyRound, Laptop, LogOut, type LucideIcon, RotateCcwKey, Smartphone } from 'lucide-react'
import { AnimatePresence } from 'motion/react'
import { type ReactNode, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Badge } from '@/components/ui/Display'
import { ListRow } from '@/components/ui/Motion'
import { useToast } from '@/components/ui/Overlay'
import { type Account, type Device, errorMessage } from '@/lib/api'
import { formatAgo } from '@/lib/format'
import { useAccount, useCommand } from '@/lib/queries'
import { Loaded } from './Loaded'
import { PasswordDialog } from './PasswordDialog'
import { RecoveryDialog } from './RecoveryDialog'
import { Group, Row } from './Row'

const day = new Intl.DateTimeFormat('de-DE', { dateStyle: 'medium' })

export const Security = () => <Loaded query={useAccount()}>{(account) => <Protection account={account} />}</Loaded>

function Protection({ account: { devices, selfService, recoveryAt } }: { account: Account }) {
  const [opened, setOpened] = useState<'password' | 'recovery' | null>(null)
  const close = () => setOpened(null)
  return (
    <>
      <Group>
        <Row icon={KeyRound} label="Passwort" hint="Ändere es, wenn jemand es kennen könnte">
          <Button onClick={() => setOpened('password')}>Ändern</Button>
        </Row>
        {selfService && (
          <Row
            icon={RotateCcwKey}
            label="Wiederherstellungscode"
            hint={
              recoveryAt ? (
                `Erstellt am ${day.format(recoveryAt)}`
              ) : (
                <span className="text-warn">Fehlt noch. Ohne ihn kommst du nicht mehr rein, wenn du dein Passwort vergisst.</span>
              )
            }
          >
            <Button variant={recoveryAt ? 'secondary' : 'primary'} onClick={() => setOpened('recovery')}>
              {recoveryAt ? 'Erneuern' : 'Erstellen'}
            </Button>
          </Row>
        )}
      </Group>
      <Devices devices={devices} />
      <PasswordDialog open={opened === 'password'} onClose={close} />
      <RecoveryDialog open={opened === 'recovery'} onClose={close} />
    </>
  )
}

const iconOf = (name: string) => (/iphone|ipad|android/i.test(name) ? Smartphone : Laptop)

function Devices({ devices }: { devices: Device[] }) {
  const current = devices.find((device) => device.current)
  const others = devices.filter((device) => !device.current).toSorted((a, b) => b.lastSeenAt - a.lastSeenAt)
  const signOutOthers = useCommand('sign_out_others')
  return (
    <Group title="Angemeldete Geräte" index={1} note="Kennst du ein Gerät nicht? Melde es ab und ändere dein Passwort.">
      <ul aria-label="Angemeldete Geräte" className="divide-line divide-y">
        {current && (
          <li>
            <Row icon={iconOf(current.name)} label={current.name} hint={`Angemeldet seit ${day.format(current.createdAt)}`}>
              <Badge tone="accent">Dieses Gerät</Badge>
            </Row>
          </li>
        )}
        <AnimatePresence initial={false}>
          {others.map((device) => (
            <OtherDevice key={device.id} device={device} />
          ))}
        </AnimatePresence>
      </ul>
      {others.length > 0 && (
        <SignOutRow
          icon={LogOut}
          label="Alle anderen Geräte"
          hint="Nur dieses hier bleibt angemeldet"
          name="Überall sonst abmelden"
          busy={signOutOthers.isPending}
          done="Alle anderen Geräte sind abgemeldet"
          signOut={() => signOutOthers.mutateAsync(undefined)}
        />
      )}
    </Group>
  )
}

function OtherDevice({ device: { id, name, lastSeenAt } }: { device: Device }) {
  const remove = useCommand('remove_device')
  return (
    <ListRow>
      <SignOutRow
        icon={iconOf(name)}
        label={name}
        hint={`Zuletzt aktiv: ${formatAgo(lastSeenAt)}`}
        name={`${name} abmelden`}
        busy={remove.isPending}
        done={`${name} ist abgemeldet`}
        signOut={() => remove.mutateAsync({ id })}
      />
    </ListRow>
  )
}

function SignOutRow({ icon, label, hint, name, busy, done, signOut }: {
  icon: LucideIcon
  label: string
  hint: ReactNode
  name: string
  busy: boolean
  done: string
  signOut: () => Promise<unknown>
}) {
  const toast = useToast()
  const [confirming, setConfirming] = useState(false)
  const confirm = () =>
    signOut().then(
      () => toast({ tone: 'info', text: done }),
      (error) => toast({ tone: 'error', text: `Nicht abgemeldet: ${errorMessage(error)}` }),
    )
  return (
    <Row icon={icon} label={label} hint={confirming ? 'Dort braucht man danach wieder dein Passwort' : hint}>
      {confirming ? (
        <div className="flex gap-2">
          <Button autoFocus variant="ghost" onClick={() => setConfirming(false)}>
            Abbrechen
          </Button>
          <Button variant="danger" busy={busy} onClick={() => void confirm()}>
            Abmelden
          </Button>
        </div>
      ) : (
        <Button aria-label={name} onClick={() => setConfirming(true)}>
          Abmelden
        </Button>
      )}
    </Row>
  )
}
